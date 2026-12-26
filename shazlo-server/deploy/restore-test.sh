#!/usr/bin/env bash
# Prove that a backup can be restored: into a Postgres of its own that is thrown away afterwards.
# Nothing in use is touched. Run by cron after every backup, and in CI (docs/runbooks/backup.md):
#
#   ./restore-test.sh                      the newest one in the bucket. Tells the monitoring that
#                                          there is a good backup
#   ./restore-test.sh backups/<file>.dump
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
umask 077

export COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
IMAGE_TAG="${IMAGE_TAG:-$(tail -n 1 releases.log 2>/dev/null | cut -d' ' -f2 || true)}"
export IMAGE_TAG="${IMAGE_TAG:?set IMAGE_TAG to the version that is running}"

work="$(mktemp -d)"
password="$(head -c 24 /dev/urandom | base64 | tr -dc A-Za-z0-9)"
name="restore-test-$$"
cleanup() {
  docker rm -f -v "$name" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

started=$SECONDS
echo "== A new Postgres"
printf 'PGHOST=%s\nPGUSER=postgres\nPGPASSWORD=%s\nPGDATABASE=shazlo_core\n' "$name" "$password" \
  >"$work/target.env"
printf 'POSTGRES_PASSWORD=%s\nPOSTGRES_DB=shazlo_core\n' "$password" >"$work/server.env"
docker compose run -d --no-deps --name "$name" --env-from-file "$work/server.env" \
  backup docker-entrypoint.sh postgres >/dev/null
for _ in $(seq 60); do
  # Over TCP: the image first runs a temporary server that listens on a socket only.
  docker exec "$name" pg_isready -q -h 127.0.0.1 -U postgres -d shazlo_core && break
  sleep 1
done
docker exec -i "$name" psql -Xq -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d shazlo_core \
  -v core_migrate_pw="'$password'" -v core_app_pw="'$password'" -v backup_ro_pw="'$password'" \
  <db-roles.sql

RESTORE_FETCH=1 RESTORE_ENV="$work/target.env" ./restore.sh "${1:-latest}" | tee "$work/restore.log"

echo "== Core works with it"
django() {
  local role="$1"
  shift
  printf 'DATABASE_URL=postgres://%s:%s@%s:5432/shazlo_core\n' "$role" "$password" "$name" \
    >"$work/django.env"
  docker compose run --rm --no-deps -T --env-from-file "$work/django.env" migrate "$@"
}
# As a deploy would: the backup may be from before the last migrations.
django core_migrate python manage.py migrate --noinput --verbosity 0
django core_app python - <<'PY'
import django

django.setup()
from shazlo.catalog.models import CatalogItem
from shazlo.orders.models import Order
from shazlo.users.models import ServiceablePincode, User

for name, model in (
    ("people", User),
    ("products", CatalogItem),
    ("orders", Order),
    ("serviceable pincodes", ServiceablePincode),
):
    newest = model.objects.order_by("-created_at").values_list("created_at", flat=True).first()
    print(f"{model.objects.count()} {name}, the newest from {newest or 'never'}")
PY

if [ $# -eq 0 ]; then
  # The BackupMissing alert rings when this is over a day old (shazlo/api/monitoring.py). It is the
  # time of the backup, which is in its name: ...-20270131T203000Z.dump
  made="$(sed -n 's/^== Restoring .*-\([0-9]*\)T\([0-9][0-9]\)\([0-9][0-9]\)\([0-9][0-9]\)Z\.dump$/\1 \2:\3:\4/p' \
    "$work/restore.log")"
  docker compose exec -T redis-state \
    redis-cli SET ops:backup:last_success "$(date -u -d "${made:?no time in the name}" +%s)" >/dev/null
fi
echo "== This backup is good. It took $((SECONDS - started)) seconds"
