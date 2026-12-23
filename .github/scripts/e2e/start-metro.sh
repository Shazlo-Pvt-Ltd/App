#!/usr/bin/env bash
# start-metro.sh PLATFORM: start Metro for a debug build that talks to the test API, build the
# PLATFORM bundle once (so the app's first launch does not wait for it) and check that it
# points at the test API, not production. Run from the repository root.
set -euo pipefail
platform=$1
out="${E2E_OUT:?}"
cd app
SHAZLO_TEST_API_URL="${SHAZLO_TEST_API_URL:?}" nohup ./node_modules/.bin/react-native start \
  --reset-cache --port 8081 > "$out/metro.log" 2>&1 &
bash ../.github/scripts/e2e/wait-for-url.sh http://localhost:8081/status 180 "$out/metro.log"

bundle="${RUNNER_TEMP:-/tmp}/index.$platform.bundle"
curl --fail --silent --show-error --max-time 900 \
  "http://localhost:8081/index.bundle?platform=$platform&dev=true&minify=false" -o "$bundle"
# The quotes match the string babel.config.js writes in, not the example in a comment.
if ! grep -qF "\"$SHAZLO_TEST_API_URL\"" "$bundle"; then
  echo "::error::The $platform bundle does not contain $SHAZLO_TEST_API_URL: the app would call production."
  exit 1
fi
echo "The $platform bundle points at $SHAZLO_TEST_API_URL ($(wc -c < "$bundle") bytes)."
