#!/usr/bin/env bash
# Put a backup into an empty database (docs/runbooks/backup.md, "Restore"):
#
#   ./restore.sh backups/<file>.dump
#   ./restore.sh latest                  the newest one in the bucket
#
# .env.restore says where to: PGHOST, PGUSER (a superuser), PGPASSWORD, PGDATABASE. It is a file of
# its own, to be deleted afterwards, so that nothing on this machine can write over the database in
# use by accident. db-roles.sql must have run there first.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
umask 077

[ $# -eq 1 ] || { echo "usage: ./restore.sh <file>|latest" >&2; exit 64; }
target="${RESTORE_ENV:-.env.restore}"
[ -f "$target" ] || { echo "$target is missing: it says which database to restore into" >&2; exit 78; }

export COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
IMAGE_TAG="${IMAGE_TAG:-$(tail -n 1 releases.log 2>/dev/null | cut -d' ' -f2 || true)}"
export IMAGE_TAG="${IMAGE_TAG:-none}"

# One line of .env.backup. Read, never run: a password may hold anything.
setting() { sed -n "s/^$1=//p" .env.backup | tail -n 1; }

file="$1"
if [ "$file" = latest ]; then
  database="$(setting PGDATABASE)"
  bucket="$(setting BACKUP_BUCKET_URL)"
  region="$(setting BACKUP_REGION)"
  s3() {
    printf 'user = "%s:%s"\n' "$(setting BACKUP_ACCESS_KEY_ID)" "$(setting BACKUP_SECRET_ACCESS_KEY)" |
      curl --silent --show-error --fail --retry 3 --connect-timeout 20 \
        --aws-sigv4 "aws:amz:${region:-auto}:s3" --config - "$@"
  }
  # The names end in the time, so the last one in the alphabet is the newest.
  newest="$(s3 "$bucket?list-type=2&prefix=$database-" |
    grep -o "<Key>[^<]*</Key>" | sed 's/<[^>]*>//g' | sort | tail -n 1)"
  [ -n "$newest" ] || { echo "the bucket holds no backup of $database" >&2; exit 1; }
  mkdir -p backups
  file="backups/$newest"
  echo "== Fetching $newest"
  s3 --output "$file" "$bucket/$newest"
fi
[ -s "$file" ] || { echo "$file does not exist or is empty" >&2; exit 66; }

in_target() { BACKUP_ENV="$target" docker compose run --rm --no-deps -T backup "$@"; }

tables="$(in_target psql -XAt -c "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")"
if [ "$tables" != 0 ]; then
  echo "that database is not empty ($tables tables). Restore into a new one." >&2
  exit 1
fi

echo "== Restoring $file"
# All or nothing, and it stops at the first error.
# shellcheck disable=SC2016  # $PGDATABASE is the one inside the container
in_target sh -c 'exec pg_restore --exit-on-error --single-transaction --dbname="$PGDATABASE"' <"$file"
in_target psql -Xq -c ANALYZE
# Orders placed after the backup are gone from here, but their customers have the numbers.
in_target psql -XAtq -c \
  "SELECT 'the next order number is ' || setval('order_number_seq', last_value + 1000) + 1
   FROM order_number_seq"
echo "== Restored"
