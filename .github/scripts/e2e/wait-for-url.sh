#!/usr/bin/env bash
# wait-for-url.sh URL SECONDS [LOG]: poll URL until it answers 2xx. On timeout, print the end
# of LOG (the server's output) and fail. macOS has no `timeout`, hence the loop.
set -uo pipefail
url=$1 seconds=$2 log=${3:-}
for ((i = 0; i < seconds; i += 3)); do
  if curl --fail --silent --max-time 5 "$url" >/dev/null; then
    echo "$url answered after ${i}s."
    exit 0
  fi
  sleep 3
done
echo "::error::$url did not answer within ${seconds}s."
if [ -n "$log" ] && [ -f "$log" ]; then tail -n 80 "$log"; fi
exit 1
