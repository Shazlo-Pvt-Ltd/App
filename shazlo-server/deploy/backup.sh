#!/usr/bin/env bash
# Back up Core's database: dump it, check the dump and copy it off this machine. Run every night by
# cron, together with restore-test.sh, and by hand before anything risky (docs/runbooks/backup.md):
#
#   ./backup.sh            dump and copy to the bucket
#   ./backup.sh --local    only a dump in backups/, which is not a backup: it dies with this machine
#
# .env.backup says how to connect (PGHOST, PGUSER...) and where to copy to (BACKUP_*).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
umask 077  # the dump holds names, phone numbers and addresses

local_only=false
case "${1:-}" in
  "") ;;
  --local) local_only=true ;;
  *) echo "usage: ./backup.sh [--local]" >&2; exit 64 ;;
esac

export COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
# `backup` and `web` are only named here, never replaced, so any tag will do.
IMAGE_TAG="${IMAGE_TAG:-$(tail -n 1 releases.log 2>/dev/null | cut -d' ' -f2 || true)}"
export IMAGE_TAG="${IMAGE_TAG:-none}"

exec 9>.backup.lock
flock -n 9 || { echo "another backup is running" >&2; exit 75; }

# One line of an env file. Read, never run: a password may hold anything.
setting() { sed -n "s/^$2=//p" "$1" 2>/dev/null | tail -n 1; }
database="$(setting .env.backup PGDATABASE)"
bucket="$(setting .env.backup BACKUP_BUCKET_URL)"
key_id="$(setting .env.backup BACKUP_ACCESS_KEY_ID)"
key="$(setting .env.backup BACKUP_SECRET_ACCESS_KEY)"
region="$(setting .env.backup BACKUP_REGION)"
if [ -z "$database" ] || { ! $local_only && [ -z "${bucket:+${key_id:+$key}}" ]; }; then
  echo "PGDATABASE or one of the BACKUP_ settings is missing in .env.backup" >&2
  exit 78
fi

mkdir -p backups
name="$database-$(date -u +%Y%m%dT%H%M%SZ).dump"
partial="backups/.$name.partial"
trap 'rm -f "$partial"' EXIT

echo "== Dumping $database"
docker compose run --rm --no-deps -T backup pg_dump --format=custom >"$partial"

# A dump that broke off has no table of contents, and one without the orders is of no use.
# Not `... | grep -q`: that stops reading at the first match, which the command before it reports
# as an error.
contents="$(docker compose run --rm --no-deps -T backup pg_restore --list <"$partial")"
if [[ "$contents" != *" TABLE DATA public orders_order "* ]]; then
  echo "the dump is not complete" >&2
  exit 1
fi
mv "$partial" "backups/$name"
echo "backups/$name, $(du -h "backups/$name" | cut -f1)"

# Three stay here for a quick restore. The bucket's own lifecycle rule removes old ones there.
find backups -name "$database-*.dump" -type f | sort | head -n -3 | xargs -r rm --

$local_only && exit 0

# The keys go to curl on its standard input, so that they are never in the list of processes.
s3() {
  printf 'user = "%s:%s"\n' "$key_id" "$key" |
    curl --silent --show-error --fail --retry 3 --retry-all-errors --connect-timeout 20 \
      --aws-sigv4 "aws:amz:${region:-auto}:s3" --config - "$@"
}

echo "== Copying it to the bucket"
s3 --upload-file "backups/$name" "$bucket/$name"
# What arrived must be what was sent: for an upload in one piece the ETag is its MD5.
arrived="$(s3 --head "$bucket/$name" | tr -d '"\r' | awk 'tolower($1) == "etag:" {print $2}')"
if [ "$arrived" != "$(md5sum "backups/$name" | cut -d' ' -f1)" ]; then
  echo "the copy in the bucket is not the same as backups/$name" >&2
  exit 1
fi
echo "== Backed up"
