#!/usr/bin/env bash
# Smoke test of the production image, run with the production compose file.
#
# The unit tests never build the image or start gunicorn, Celery or beat, so a broken
# Dockerfile, settings that refuse to load, a failing healthcheck or a task no worker can run
# would all pass them. This starts web, both workers, beat and Caddy from docker-compose.prod.yml
# (plus a throwaway Postgres with the roles of db-roles.sql, since production uses a managed one)
# and checks that:
#   - the migrate job passes `check --deploy` with production settings, migrates an empty database
#     as the schema's owner and leaves nothing over; the app's own role cannot change the schema,
#     and no running process can see the owner's password;
#   - the web healthcheck in the compose file passes (compose waits for it);
#   - /readyz reaches Postgres and Redis, GraphQL runs a persisted query through gunicorn and
#     refuses query text and an oversized body, and plain http is redirected to https;
#   - the signed internal API accepts a signed call and refuses a replay, a signature made for
#     another route, a wrong secret and a wrong sender (through gunicorn, with production settings);
#   - Caddy serves it over TLS and never passes on a call to the internal API;
#   - both workers answer, and every beat task runs once on a real worker and succeeds;
#   - a deploy whose migrations fail stops there, and the running version keeps serving;
#   - every process is still running at the end.
#
# Usage, from shazlo-server/ after building the image:
#   docker build -f deploy/Dockerfile -t shazlo-server:smoke .
#   IMAGE=shazlo-server IMAGE_TAG=smoke deploy/smoke-test.sh
#
# Nothing in the checkout is written: the compose files and .env live in a temporary folder,
# and the containers and volumes are removed at the end.
set -euo pipefail

: "${IMAGE:?set IMAGE (and IMAGE_TAG), e.g. IMAGE=shazlo-server IMAGE_TAG=smoke}"
export IMAGE IMAGE_TAG="${IMAGE_TAG:-latest}"

deploy_dir="$(cd "$(dirname "$0")" && pwd)"
work="$(mktemp -d)"
project="shazlo-smoke-$$"
host="api.shazlo.test"

cp "$deploy_dir/docker-compose.prod.yml" "$deploy_dir/redis-state.conf" \
  "$deploy_dir/redis-cache.conf" "$deploy_dir/Caddyfile" "$deploy_dir/db-roles.sql" \
  "$deploy_dir/deploy.sh" "$deploy_dir/otel-collector.yaml" \
  "$deploy_dir/backup.sh" "$deploy_dir/restore.sh" "$deploy_dir/restore-test.sh" "$work/"

# Stands in for the Cloudflare origin certificate.
mkdir "$work/certs"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=$host" \
  -addext "subjectAltName=DNS:$host" \
  -keyout "$work/certs/origin-key.pem" -out "$work/certs/origin.pem" 2>/dev/null

# Stands in for Authenticated Origin Pulls (docs/production-runbook.md, section 4): our own
# authority, and the client certificate Cloudflare would present. And one from a stranger.
client_certificate() { # authority's files, then the client's
  openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=$1 authority" \
    -keyout "$work/$1.key" -out "$2" 2>/dev/null
  openssl req -newkey rsa:2048 -nodes -subj "/CN=$1 client" \
    -keyout "$work/$1-client.key" -out "$work/$1-client.csr" 2>/dev/null
  printf 'basicConstraints=CA:FALSE\nextendedKeyUsage=clientAuth\n' >"$work/$1-client.ext"
  openssl x509 -req -days 1 -in "$work/$1-client.csr" -CA "$2" -CAkey "$work/$1.key" \
    -CAcreateserial -extfile "$work/$1-client.ext" -out "$work/$1-client.crt" 2>/dev/null
  cat "$work/$1-client.crt" "$work/$1-client.key"
}
cloudflare_client="$(client_certificate cloudflare "$work/certs/cloudflare-client-ca.pem")"
stranger_client="$(client_certificate stranger "$work/stranger-ca.pem")"

migrate_password="smoke-migrate-$(openssl rand -hex 8)"
echo "DATABASE_URL=postgres://core_migrate:$migrate_password@postgres:5432/shazlo_core" \
  >"$work/.env.migrate"

cat >"$work/.env" <<EOF
DJANGO_SECRET_KEY=$(openssl rand -hex 32)
DJANGO_ALLOWED_HOSTS=$host
ENVIRONMENT=smoke
DATABASE_URL=postgres://core_app:smoke-app@postgres:5432/shazlo_core
DOMAIN=$host
REDIS_STATE_URL=redis://redis-state:6379/0
REDIS_CACHE_URL=redis://redis-cache:6379/0
CELERY_BROKER_URL=redis://redis-state:6379/1
FIREBASE_PROJECT_ID=smoke-test
FIREBASE_PROJECT_NUMBER=0
CLIENT_IP_HEADER=REMOTE_ADDR
# The tests call Caddy from inside the network. One step below uses the real list.
ORIGIN_ALLOWED_RANGES=private_ranges
INTERNAL_HMAC_SECRET_INBOUND=$(openssl rand -hex 32)
INTERNAL_HMAC_SECRET_OUTBOUND=$(openssl rand -hex 32)
VENDOR_PUBLISHING_KEYS=k1=$(openssl rand -hex 32)
OTEL_ENABLED=false
WEB_CONCURRENCY=2
# Production requires the real embedding model to be configured. The database is empty, so
# nothing is ever sent to this address.
USE_MODAL=true
MODAL_EMBED_URL=https://127.0.0.1:9/never-called
EOF

cat >"$work/.env.backup" <<'EOF'
PGHOST=postgres
PGUSER=backup_ro
PGPASSWORD=smoke-ro
PGDATABASE=shazlo_core
EOF
cat >"$work/.env.restore" <<'EOF'
PGHOST=postgres
PGUSER=postgres
PGPASSWORD=smoke
PGDATABASE=shazlo_core
EOF

# The same Postgres as the backup tools, whatever version they are pinned to.
postgres_image="$(sed -n 's/^    image: \(pgvector\/.*\)$/\1/p' "$deploy_dir/docker-compose.prod.yml")"
sed "s|POSTGRES_IMAGE|${postgres_image:?}|" >"$work/docker-compose.smoke.yml" <<'EOF'
services:
  postgres:
    image: POSTGRES_IMAGE
    environment:
      POSTGRES_PASSWORD: smoke
      POSTGRES_DB: shazlo_core
    healthcheck:
      # Over TCP: on first start the image runs a temporary server on the Unix socket only while
      # it creates the database, then restarts. A socket check passes against that temporary
      # server and lets migrations start while it shuts down.
      test: ["CMD", "pg_isready", "-h", "127.0.0.1", "-U", "postgres", "-d", "shazlo_core"]
      interval: 2s
      timeout: 3s
      retries: 30
      # initdb on first start has taken minutes on a loaded machine. Failures in the first
      # 120 s do not count towards the retries.
      start_period: 120s
  caddy:
    ports: !reset []  # reached from inside the network, so nothing on this machine is taken
EOF

# deploy.sh uses the same project and files, through the environment.
export COMPOSE_PROJECT_NAME="$project"
export COMPOSE_FILE="$work/docker-compose.prod.yml:$work/docker-compose.smoke.yml"
compose() { docker compose "$@"; }

step() { printf '\n== %s\n' "$*"; }

cleanup() {
  local status=$?
  if [ "$status" -ne 0 ]; then
    step "FAILED (exit $status): logs"
    compose logs --no-color --tail=150 || true
  fi
  compose down -v --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$work"
  exit "$status"
}
trap cleanup EXIT

step "Postgres and Redis"
compose up -d --wait postgres redis-state redis-cache
compose exec -T postgres psql -q -v ON_ERROR_STOP=1 -U postgres -d shazlo_core \
  -v core_migrate_pw="'$migrate_password'" -v core_app_pw="'smoke-app'" -v backup_ro_pw="'smoke-ro'" \
  <"$work/db-roles.sql"

step "Deploy with deploy.sh (it waits for the web healthcheck)"
"$work/deploy.sh" "$IMAGE_TAG"
compose exec -T web python manage.py migrate --check
if "$work/deploy.sh" latest 2>/dev/null; then echo "deploy.sh took \"latest\"" >&2; exit 1; fi

step "The app's own database role reads and writes data and nothing more"
compose exec -T web python - <<'PY'
import os

import psycopg

with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as connection:
    assert connection.execute("SELECT current_user").fetchone() == ("core_app",)
    connection.execute("SELECT count(*) FROM orders_order")
    for statement in ("DROP TABLE orders_order", "CREATE TABLE extra (id int)"):
        try:
            connection.execute(statement)
        except psycopg.errors.InsufficientPrivilege:
            continue
        raise SystemExit(f"core_app was allowed to {statement}")
print("core_app cannot change the schema")
PY
for service in web worker worker-embeddings beat; do
  environment="$(compose exec -T "$service" env)"
  if [[ "$environment" == *"$migrate_password"* ]]; then
    echo "$service can read the schema owner's password" >&2
    exit 1
  fi
done

step "HTTP through gunicorn"
compose exec -T web python - <<'PY'
import hashlib
import http.client
import json
import os

host = os.environ["DJANGO_ALLOWED_HOSTS"].split(",")[0]


def call(path, body=None, proto="https"):
    conn = http.client.HTTPConnection("localhost", 8000, timeout=10)
    headers = {"Host": host, "X-Forwarded-Proto": proto, "Content-Type": "application/json"}
    conn.request("POST" if body else "GET", path, body=body, headers=headers)
    response = conn.getresponse()
    return response.status, response.getheader("Location"), response.read()


status, _, body = call("/readyz")
assert status == 200, (status, body)
assert json.loads(body) == {"status": "ok", "postgres": "ok", "redis_state": "ok"}, body

# Production runs only persisted queries, sent by id as the app sends them
# (shazlo/api/persisted_documents/core.json holds this one).
document = "query ServerVersion { serverVersion }"
persisted = {"version": 1, "sha256Hash": "sha256:" + hashlib.sha256(document.encode()).hexdigest()}
status, _, body = call("/graphql", json.dumps({"extensions": {"persistedQuery": persisted}}))
assert status == 200, (status, body)
assert json.loads(body)["data"]["serverVersion"], body

status, _, body = call("/graphql", json.dumps({"query": "{ serverVersion }"}))
assert status == 200, (status, body)
assert json.loads(body)["errors"][0]["extensions"]["code"] == "persisted_query_required", body

status, _, body = call("/graphql", " " * (64 * 1024 + 1))
assert status == 413, (status, body)
assert json.loads(body)["errors"][0]["extensions"]["code"] == "payload_too_large", body

status, location, _ = call("/healthz", proto="http")
assert status == 301 and location == f"https://{host}/healthz", (status, location)
print("readyz ok, graphql persisted only and size limited, http redirected to https")
PY

step "Signed internal API through gunicorn (production settings, shared replay store)"
# The door the vendor-admin service will use. It signs with the same module Core verifies with
# (shazlo.core.signing), so this proves the settings, the replay store in Redis and the routes
# work in the real image, not that two copies of the scheme agree: that is test_signing.py's job.
compose exec -T web python - <<'PY'
import http.client
import json
import os
import secrets
import time

from shazlo.core.signing import SignedRequest, sign

host = os.environ["DJANGO_ALLOWED_HOSTS"].split(",")[0]
secret = os.environ["INTERNAL_HMAC_SECRET_INBOUND"]


def call(method, path, *, nonce=None, signed_path=None, secret=secret, service="vendor"):
    stamp = int(time.time())
    nonce = nonce or secrets.token_urlsafe(24)
    request = SignedRequest(method, signed_path or path, "", b"", service, "", "", nonce)
    headers = {
        "Host": host,
        "X-Forwarded-Proto": "https",
        "X-Service": service,
        "X-Timestamp": str(stamp),
        "X-Nonce": nonce,
        "X-Signature": sign(secret, stamp, request),
    }
    conn = http.client.HTTPConnection("localhost", 8000, timeout=10)
    conn.request(method, path, headers=headers)
    response = conn.getresponse()
    return response.status, response.read()


status, body = call("GET", "/internal/v1/ping")
assert status == 200 and json.loads(body) == {"service": "core"}, (status, body)

# The same request again, same nonce: a replay.
nonce = secrets.token_urlsafe(24)
assert call("GET", "/internal/v1/versions", nonce=nonce)[0] == 200
status, body = call("GET", "/internal/v1/versions", nonce=nonce)
assert status == 401, ("a replayed nonce was accepted", status, body)

# A signature made for one route does not open another.
status, body = call("GET", "/internal/v1/versions", signed_path="/internal/v1/ping")
assert status == 401, ("a signature for /ping opened /versions", status, body)

# A wrong secret, and the wrong sender.
assert call("GET", "/internal/v1/ping", secret="x" * 40)[0] == 401
assert call("GET", "/internal/v1/ping", service="core")[0] == 401
print("signed ping ok, replay refused, wrong route refused, wrong secret refused")
PY

step "Through Caddy"
compose exec -T -e CLOUDFLARE_CLIENT="$cloudflare_client" web python - <<'PY'
import http.client
import json
import os
import socket
import ssl
import tempfile
import time

host = os.environ["DJANGO_ALLOWED_HOSTS"].split(",")[0]
context = ssl.create_default_context()
context.check_hostname, context.verify_mode = False, ssl.CERT_NONE  # made for this run
with tempfile.NamedTemporaryFile("w") as file:
    file.write(os.environ["CLOUDFLARE_CLIENT"])
    file.flush()
    context.load_cert_chain(file.name)


def call(method, target, body=""):
    raw = socket.create_connection(("caddy", 443), timeout=10)
    conn = http.client.HTTPConnection(host)
    conn.sock = context.wrap_socket(raw, server_hostname=host)
    conn.putrequest(method, target, skip_host=True)  # the target exactly as written
    conn.putheader("Host", host)
    conn.putheader("Content-Type", "application/json")
    conn.putheader("Content-Length", str(len(body)))
    conn.endheaders(body.encode())
    response = conn.getresponse()
    return response.status, response.read()


status = 0
for _ in range(30):
    try:
        status, _ = call("GET", "/healthz")
        break
    except OSError:
        time.sleep(1)
assert status == 200, status

# However the internal API's address is written, the call must not reach it: Core answers an
# unsigned one with a 401, everything else ends in a 404.
for target in (
    "/internal", "/internal/", "/internal/v1/ping", "/INTERNAL/v1/ping", "/%69nternal/v1/ping",
    "//internal/v1/ping", "/./internal/v1/ping", "/healthz/../internal/v1/ping",
    "/healthz/%2e%2e/internal/v1/ping", "/internal%2fv1/ping", "/internal/v1/ping?x=/graphql",
):
    for method in ("GET", "POST"):
        status, body = call(method, target)
        assert status == 404, (method, target, status, body)

status, body = call("POST", "/graphql", " " * (64 * 1024 + 1))
assert status == 413 and json.loads(body)["errors"], ("Core's own refusal", status, body)
print("TLS ok, internal API closed, body limit answers in GraphQL")
PY

step "No request is lost when the web processes restart"
# As each one does by itself after some thousands of requests (gunicorn's max_requests).
compose run --rm --no-deps -T -e CLOUDFLARE_CLIENT="$cloudflare_client" --entrypoint python \
  migrate - <<'PY' &
import http.client
import os
import socket
import ssl
import tempfile
import threading
import time
from collections import Counter

host = os.environ["DJANGO_ALLOWED_HOSTS"].split(",")[0]
context = ssl._create_unverified_context()  # this test's own self-made certificate
with tempfile.NamedTemporaryFile("w") as file:
    file.write(os.environ["CLOUDFLARE_CLIENT"])
    file.flush()
    context.load_cert_chain(file.name)
end = time.monotonic() + 12
answers = Counter()


def knock():
    while time.monotonic() < end:
        connection = http.client.HTTPSConnection(host, timeout=20)
        raw = socket.create_connection(("caddy", 443), timeout=10)
        connection.sock = context.wrap_socket(raw, server_hostname=host)
        for _ in range(50):
            connection.request("POST", "/graphql", "{}", {"Content-Type": "application/json"})
            response = connection.getresponse()
            response.read()
            answers[response.status] += 1
        connection.close()


threads = [threading.Thread(target=knock) for _ in range(8)]
[thread.start() for thread in threads]
[thread.join() for thread in threads]
print(dict(answers))
assert set(answers) == {200} and answers[200] > 100, answers
PY
knocking=$!
for _ in 1 2 3; do
  sleep 4
  compose exec -T web sh -c 'kill -HUP 1'
done
wait "$knocking"

step "The collector accepts its configuration"
compose run --rm --no-deps -T -e OTEL_BACKEND_ENDPOINT=http://127.0.0.1:9 otel-collector \
  validate --config=/etc/otelcol/config.yaml

step "A backup restores into an empty server"
compose exec -T postgres psql -q -U postgres -d shazlo_core -c "
  INSERT INTO users_serviceablepincode (id, created_at, updated_at, pincode, area, is_active)
  VALUES (gen_random_uuid(), now(), now(), '302001', 'Written before the backup', true)"
if "$work/backup.sh" 2>/dev/null; then echo "a backup without a bucket passed" >&2; exit 1; fi
"$work/backup.sh" --local
"$work/restore-test.sh" "$(ls "$work"/backups/*.dump)" | tee "$work/restore.log"
grep -q "1 serviceable pincodes" "$work/restore.log"
restore() { # what `curl` answers for the bucket, then the arguments
  mkdir -p "$work/bin"
  printf '#!/usr/bin/env bash\ncat >/dev/null\n%s\n' "$1" >"$work/bin/curl"
  chmod +x "$work/bin/curl"
  PATH="$work/bin:$PATH" "$work/restore.sh" "${@:2}" >"$work/restore.log" 2>&1
}
fails_with() { # exit status, a line of its output, then as for restore
  local status=0
  restore "${@:3}" || status=$?
  if [ "$status" != "$1" ] || ! grep -q "$2" "$work/restore.log"; then
    cat "$work/restore.log" >&2
    echo "expected exit $1 and \"$2\", got exit $status" >&2
    exit 1
  fi
}
dump="$(ls "$work"/backups/*.dump)"
sum="$(sha256sum "$dump")"
fails_with 78 "BACKUP_BUCKET_URL is missing" 'exit 1' latest
echo "BACKUP_BUCKET_URL=https://bucket.test/core" >>"$work/.env.backup"
fails_with 1 "the bucket holds no backup of shazlo_core" 'echo "<ListBucketResult/>"' latest
fails_with 22 "the bucket did not answer" 'exit 22' latest
# The newest in the bucket is one that is still here: neither fetched nor written over.
fails_with 1 "that database is not empty" "echo '<Key>$(basename "$dump")</Key>'" latest
[ "$(sha256sum "$dump")" = "$sum" ] || { echo "restore.sh wrote over a good local dump" >&2; exit 1; }
# The nightly restore test asks for the bucket's copy even so, and the local dump stays as it was.
fetch_log="$work/fetched"
RESTORE_FETCH=1 fails_with 1 "that database is not empty" "case \"\$*\" in
  *list-type*) echo '<Key>$(basename "$dump")</Key>' ;;
  *) while [ \"\$1\" != --output ]; do shift; done; echo copy >\"\$2\"; touch '$fetch_log' ;;
esac" latest
[ -e "$fetch_log" ] || { echo "restore.sh did not fetch the bucket's copy" >&2; exit 1; }
[ "$(sha256sum "$dump")" = "$sum" ] || { echo "restore.sh wrote over a good local dump" >&2; exit 1; }
# One that breaks off on the way leaves nothing that looks like a backup.
# shellcheck disable=SC2016  # for the made-up curl to expand
fails_with 18 "Fetching shazlo_core-29991231T000000Z.dump" 'case "$*" in
  *list-type*) echo "<Key>shazlo_core-29991231T000000Z.dump</Key>" ;;
  *) while [ "$1" != --output ]; do shift; done; echo half >"$2"; exit 18 ;;
esac' latest
[ "$(ls "$work"/backups)" = "$(basename "$dump")" ] || { ls -a "$work/backups" >&2; exit 1; }
sed -i.keep '/^PGDATABASE=/d' "$work/.env.restore"
fails_with 78 "PGDATABASE is missing" 'exit 1' "$dump"
mv "$work/.env.restore.keep" "$work/.env.restore"
if "$work/restore.sh" "$(ls "$work"/backups/*.dump)" 2>"$work/refused.log"; then
  echo "restore.sh wrote over a database that is in use" >&2
  exit 1
fi
grep "not empty" "$work/refused.log"

step "Both workers answer"
# Only a worker already connected to the broker hears a ping, and web being healthy says
# nothing about the workers: on a loaded machine one has connected a minute after starting.
for _ in $(seq 1 12); do
  pong="$(compose exec -T worker celery -A config inspect ping --timeout 5 || true)"
  printf '%s\n' "$pong" | grep -q "2 nodes online" && break
done
printf '%s\n' "$pong"
printf '%s\n' "$pong" | grep -q "2 nodes online"

step "Every beat task runs once on a real worker"
tasks="$(compose exec -T worker python -c \
  "import django; django.setup(); from django.conf import settings; print(' '.join(sorted({e['task'] for e in settings.CELERY_BEAT_SCHEDULE.values()})))" \
  | tr -d '\r')"
[ -n "$tasks" ] || { echo "no beat tasks found" >&2; exit 1; }
ids=()
for task in $tasks; do
  id="$(compose exec -T worker celery -A config call "$task" | tr -d '\r' | tail -n 1)"
  echo "sent $task ($id)"
  ids+=("$id")
done

# Each task run writes one JSON log line with its id and outcome (config/celery.py). The
# parser runs inside the worker image, so the host needs no Python. Exit 0: all succeeded,
# 1: some still running, 2: one failed or retried.
outcomes='
import json, sys
wanted = set(sys.argv[1:])
seen = {}
for line in sys.stdin:
    try:
        record = json.loads(line)
    except ValueError:
        continue
    if isinstance(record, dict) and record.get("task_id") in wanted:
        seen[record["task_id"]] = (record.get("task"), record.get("outcome"))
for task, outcome in sorted(seen.values()):
    print(f"  {task}: {outcome}")
if any(outcome != "succeeded" for _, outcome in seen.values()):
    sys.exit(2)
sys.exit(0 if wanted <= seen.keys() else 1)
'
finished=""
for _ in $(seq 1 60); do
  rc=0
  report="$(compose logs --no-color --no-log-prefix worker worker-embeddings \
    | compose exec -T worker python -c "$outcomes" "${ids[@]}")" || rc=$?
  if [ "$rc" -eq 0 ]; then finished=yes; break; fi
  if [ "$rc" -eq 2 ]; then printf '%s\n' "$report"; echo "a beat task failed" >&2; exit 1; fi
  sleep 2
done
printf '%s\n' "$report"
[ -n "$finished" ] || { echo "beat tasks did not all finish within 2 minutes" >&2; exit 1; }

step "A deploy whose migrations fail leaves the running version serving"
before="$(compose ps -q web)"
cp "$work/.env.migrate" "$work/.env.migrate.good"
sed -i 's/core_migrate:[^@]*@/core_migrate:wrong@/' "$work/.env.migrate"
# WEB_MEMORY stands for "something about web changed", so that compose would replace it.
if WEB_MEMORY=900m "$work/deploy.sh" "$IMAGE_TAG" >"$work/failed-deploy.log" 2>&1; then
  cat "$work/failed-deploy.log"
  echo "the deploy went through although its migrations failed" >&2
  exit 1
fi
tail -n 1 "$work/failed-deploy.log"
[ "$(compose ps -q web)" = "$before" ] || { echo "web was replaced" >&2; exit 1; }
[ "$(docker inspect -f '{{.State.Health.Status}}' "$before")" = "healthy" ]
mv "$work/.env.migrate.good" "$work/.env.migrate"

step "Only Cloudflare gets past Caddy, and a changed Caddyfile is used after a deploy"
# As an editor or scp replaces a file: a new one under the old name.
sed 's/@internal 404/@internal 410/' "$work/Caddyfile" >"$work/Caddyfile.new"
mv "$work/Caddyfile.new" "$work/Caddyfile"
ORIGIN_ALLOWED_RANGES='' "$work/deploy.sh" "$IMAGE_TAG" 2>&1 | tail -n 1
compose exec -T -e CLOUDFLARE_CLIENT="$cloudflare_client" -e STRANGER_CLIENT="$stranger_client" web python - <<'PY'
import http.client
import os
import socket
import ssl
import tempfile

host = os.environ["DJANGO_ALLOWED_HOSTS"].split(",")[0]


def presenting(variable):
    context = ssl._create_unverified_context()  # this test's own self-made server certificate
    if variable:
        with tempfile.NamedTemporaryFile("w") as file:
            file.write(os.environ[variable])
            file.flush()
            context.load_cert_chain(file.name)
    return context


def call(method, target, headers, context):
    connection = http.client.HTTPSConnection(host, timeout=10)
    raw = socket.create_connection(("caddy", 443), timeout=10)
    connection.sock = context.wrap_socket(raw, server_hostname=host)
    connection.request(method, target, "{}", {"Content-Type": "application/json", **headers})
    return connection.getresponse().status


cloudflare = presenting("CLOUDFLARE_CLIENT")
faked = [{}] + [{name: "173.245.48.1"} for name in ("CF-Connecting-IP", "X-Forwarded-For")]
for headers in faked:
    for target in ("/graphql", "/admin/", "/healthz", "/readyz/../graphql", "/webhooks/razorpay"):
        assert call("POST", target, headers, cloudflare) == 403, (target, headers)
assert call("GET", "/internal/v1/ping", {}, cloudflare) == 410, "the old Caddyfile is still in use"

# Without Cloudflare's certificate there is no answer at all, whatever the headers say.
for stranger in (presenting(None), presenting("STRANGER_CLIENT")):
    try:
        status = call("GET", "/readyz", {"CF-Connecting-IP": "173.245.48.1"}, stranger)
    except OSError:  # includes ssl.SSLError
        pass
    else:
        raise AssertionError(f"a caller without Cloudflare's certificate got {status}")

# The collector's two checks need no certificate: readiness on its own port, and the date of the
# origin certificate, which the handshake shows before the client's is asked for.
collector = http.client.HTTPConnection("caddy", 8081, timeout=10)
collector.request("GET", "/readyz")
answer = collector.getresponse()
assert answer.status == 200, (answer.status, answer.read())
answer.read()
collector.request("GET", "/admin/")
assert collector.getresponse().status == 404
with presenting(None).wrap_socket(
    socket.create_connection(("caddy", 443), timeout=10), server_hostname=host
) as handshake:
    assert handshake.getpeercert(binary_form=True)
print("refused without Cloudflare's certificate; the collector's checks answer")
PY

step "The next deploy replaces web, and says what to go back to"
WEB_MEMORY=900m "$work/deploy.sh" "$IMAGE_TAG" 2>&1 | tail -n 1
[ "$(docker inspect -f '{{.HostConfig.Memory}}' "$(compose ps -q web)")" = "$((900 * 1024 * 1024))" ]
[ "$(wc -l <"$work/releases.log")" = 3 ]
# compose runs the migrations again before it starts the rest. If web is only replaced after that,
# nothing serves in the meantime.
started() { date -d "$(docker inspect -f '{{.State.StartedAt}}' "$(compose ps -aq "$1")")" +%s%N; }
[ "$(started web)" -lt "$(started migrate)" ] || { echo "web was away during the migrations" >&2; exit 1; }

step "A deploy with a worker that keeps crashing fails, and says so"
cat >"$work/crash.yml" <<'EOF2'
services:
  worker: { command: ["sh", "-c", "sleep 2; exit 1"] }
EOF2
if COMPOSE_FILE="$COMPOSE_FILE:$work/crash.yml" WEB_MEMORY=900m "$work/deploy.sh" "$IMAGE_TAG" \
  >"$work/crash.log" 2>&1; then
  tail -n 3 "$work/crash.log"
  echo "the deploy went through although the worker keeps crashing" >&2
  exit 1
fi
grep -q '^worker keeps crashing' "$work/crash.log" || { tail -n 20 "$work/crash.log" >&2; exit 1; }
[ "$(wc -l <"$work/releases.log")" = 3 ]
WEB_MEMORY=900m "$work/deploy.sh" "$IMAGE_TAG" 2>&1 | tail -n 1

step "Every process is still running and never restarted"
sleep 10  # give a crash loop time to show
running="$(compose ps --status running --services | sort | tr '\n' ' ')"
echo "running: $running"
for service in web worker worker-embeddings beat redis-state redis-cache caddy postgres; do
  case " $running " in
    *" $service "*) ;;
    *) echo "$service is not running" >&2; exit 1 ;;
  esac
  restarts="$(docker inspect -f '{{.RestartCount}}' "$(compose ps -q "$service")")"
  if [ "$restarts" != "0" ]; then echo "$service restarted $restarts times" >&2; exit 1; fi
done
compose ps -q | xargs docker stats --no-stream --format 'table {{.Name}}\t{{.MemUsage}}\t{{.PIDs}}'
beat_log="$(compose logs --no-color beat)"
[[ "$beat_log" == *"beat: Starting"* ]]
if [[ "$beat_log" == *"beat raised exception"* ]]; then
  echo "beat raised an exception" >&2
  exit 1
fi

step "Smoke test passed"
