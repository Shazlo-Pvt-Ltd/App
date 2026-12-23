#!/usr/bin/env bash
# Smoke test of the production image, run with the production compose file.
#
# The unit tests never build the image or start gunicorn, Celery or beat, so a broken
# Dockerfile, settings that refuse to load, a failing healthcheck or a task no worker can run
# would all pass them. This starts web, both workers and beat from docker-compose.prod.yml
# (plus a throwaway Postgres, since production uses a managed one) and checks that:
#   - the image passes `check --deploy` with production settings;
#   - migrations apply to an empty database and none are left over;
#   - the web healthcheck in the compose file passes (compose waits for it);
#   - /readyz reaches Postgres and Redis, GraphQL runs a persisted query through gunicorn and
#     refuses query text and an oversized body, and plain http is redirected to https;
#   - the signed internal API accepts a signed call and refuses a replay, a signature made for
#     another route, a wrong secret and a wrong sender (through gunicorn, with production settings);
#   - both workers answer, and every beat task runs once on a real worker and succeeds;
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
  "$deploy_dir/redis-cache.conf" "$work/"

cat >"$work/.env" <<EOF
DJANGO_SECRET_KEY=$(openssl rand -hex 32)
DJANGO_ALLOWED_HOSTS=$host
ENVIRONMENT=smoke
DATABASE_URL=postgres://shazlo:smoke@postgres:5432/shazlo
REDIS_STATE_URL=redis://redis-state:6379/0
REDIS_CACHE_URL=redis://redis-cache:6379/0
CELERY_BROKER_URL=redis://redis-state:6379/1
FIREBASE_PROJECT_ID=smoke-test
FIREBASE_PROJECT_NUMBER=0
CLIENT_IP_HEADER=REMOTE_ADDR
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

cat >"$work/docker-compose.smoke.yml" <<'EOF'
services:
  postgres:
    image: pgvector/pgvector:pg17
    environment:
      POSTGRES_USER: shazlo
      POSTGRES_PASSWORD: smoke
      POSTGRES_DB: shazlo
    healthcheck:
      # Over TCP: on first start the image runs a temporary server on the Unix socket only while
      # it creates the database, then restarts. A socket check passes against that temporary
      # server and lets migrations start while it shuts down.
      test: ["CMD", "pg_isready", "-h", "127.0.0.1", "-U", "shazlo", "-d", "shazlo"]
      interval: 2s
      timeout: 3s
      retries: 30
      # initdb on first start has taken minutes on a loaded machine. Failures in the first
      # 120 s do not count towards the retries.
      start_period: 120s
EOF

compose() {
  docker compose -p "$project" \
    -f "$work/docker-compose.prod.yml" -f "$work/docker-compose.smoke.yml" "$@"
}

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

step "check --deploy with production settings"
compose run --rm --no-deps -T web python manage.py check --deploy --fail-level WARNING

step "Migrations on an empty database"
compose run --rm --no-deps -T web python manage.py migrate --noinput
compose run --rm --no-deps -T web python manage.py migrate --check

step "web, workers and beat (compose waits for the web healthcheck)"
compose up -d --wait --wait-timeout 180 web worker worker-embeddings beat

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

step "Every process is still running and never restarted"
sleep 10  # give a crash loop time to show
running="$(compose ps --status running --services | sort | tr '\n' ' ')"
echo "running: $running"
for service in web worker worker-embeddings beat redis-state redis-cache postgres; do
  case " $running " in
    *" $service "*) ;;
    *) echo "$service is not running" >&2; exit 1 ;;
  esac
  restarts="$(docker inspect -f '{{.RestartCount}}' "$(compose ps -q "$service")")"
  if [ "$restarts" != "0" ]; then echo "$service restarted $restarts times" >&2; exit 1; fi
done
compose logs --no-color beat | grep -q "beat: Starting"
if compose logs --no-color beat | grep -q "beat raised exception"; then
  echo "beat raised an exception" >&2
  exit 1
fi

step "Smoke test passed"
