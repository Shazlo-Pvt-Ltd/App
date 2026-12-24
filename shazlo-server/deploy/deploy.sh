#!/usr/bin/env bash
# Deploy one version of Core on the VM, or go back to an earlier one. Run it in the folder that
# holds the compose file and .env (docs/runbooks/deploy.md):
#
#   ./deploy.sh <tag>      the commit the image was built from
#
# The migrations run first, on their own. If they fail, nothing has been touched and the running
# version keeps serving. `docker compose up` alone does not give that: it takes the old containers
# away before it finds out that the migrations failed.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

tag="${1:-}"
if [ $# -ne 1 ] || [ "$tag" = "latest" ] || ! [[ "$tag" =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]*$ ]]; then
  echo "usage: ./deploy.sh <tag>   (the commit to deploy, never \"latest\")" >&2
  exit 64
fi
export IMAGE_TAG="$tag"
export COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"

# Two deploys at once would replace each other's containers.
exec 9>.deploy.lock
flock -n 9 || { echo "another deploy is running" >&2; exit 75; }

# Compose does not notice that a file it mounts has changed. As a label it does, and replaces the
# container.
checksum() { sha256sum "$1" | cut -c1-16; }
CADDY_CONFIG="$(checksum Caddyfile)"
REDIS_STATE_CONFIG="$(checksum redis-state.conf)"
REDIS_CACHE_CONFIG="$(checksum redis-cache.conf)"
COLLECTOR_CONFIG="$(checksum otel-collector.yaml)"
export CADDY_CONFIG REDIS_STATE_CONFIG REDIS_CACHE_CONFIG COLLECTOR_CONFIG

previous="$(tail -n 1 releases.log 2>/dev/null | cut -d' ' -f2 || true)"
back() {
  if [ -n "$previous" ] && [ "$previous" != "$tag" ]; then
    echo "To go back: ./deploy.sh $previous" >&2
  fi
}

echo "== Migrations ($tag)"
# --no-deps: nothing else is started or replaced yet.
if ! docker compose run --rm --no-deps -T migrate; then
  echo "The migrations failed. Nothing was replaced: ${previous:-the running version} keeps serving." >&2
  exit 1
fi

echo "== Starting $tag"
# web alone first. For everything together, compose takes web away, runs the migrations again and
# only then starts the new one; requests would wait all that time, or fail.
if ! docker compose up -d --no-deps --wait --wait-timeout 180 web ||
  ! docker compose up -d --wait --wait-timeout 180 --remove-orphans; then
  docker compose ps --all >&2
  echo "$tag did not become healthy." >&2
  back
  exit 1
fi

# The healthcheck only says that web answers. /readyz also asks Postgres and Redis.
if ! docker compose exec -T web python - <<'PY'
import os
import urllib.request

headers = {"Host": os.environ["DJANGO_ALLOWED_HOSTS"].split(",")[0], "X-Forwarded-Proto": "https"}
request = urllib.request.Request("http://localhost:8000/readyz", headers=headers)
print(urllib.request.urlopen(request, timeout=10).read().decode())
PY
then
  echo "$tag is running but not ready." >&2
  back
  exit 1
fi

# Only web has a healthcheck. Docker starts a process that crashes again and again, and in between
# it counts as running, so look twice: nothing may have stopped or been started again.
processes() {
  docker compose ps --all --quiet | xargs docker inspect --format \
    '{{index .Config.Labels "com.docker.compose.service"}} {{.State.Status}} {{.RestartCount}}' |
    grep -v '^migrate ' | sort
}
echo "== Watching the other processes"
before="$(processes)"
sleep "${WATCH_SECONDS:-20}"
crashing="$({ comm -13 <(echo "$before") <(processes); processes | grep -v ' running '; } |
  cut -d' ' -f1 | sort -u || true)"
if [ -n "$crashing" ]; then
  for service in $crashing; do
    echo "$service keeps crashing. The end of its log:" >&2
    docker compose logs --no-color --tail=20 "$service" >&2
  done
  back
  exit 1
fi

echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $tag" >>releases.log
echo "== $tag is live${previous:+ (before: $previous)}"
