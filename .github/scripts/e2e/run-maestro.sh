#!/usr/bin/env bash
# run-maestro.sh [MAESTRO OPTIONS...]: run every flow in app/.maestro against the device that
# is up, writing the JUnit report, screenshots and Maestro's debug output into $E2E_OUT.
# Exits with Maestro's status.
set -uo pipefail
out="${E2E_OUT:?}"
mkdir -p "$out/screenshots" "$out/maestro"
# takeScreenshot writes next to the working directory.
cd "$out/screenshots"
maestro test "$GITHUB_WORKSPACE/app/.maestro" \
  --format junit --output "$out/maestro-report.xml" \
  --test-output-dir "$out/maestro" \
  --debug-output "$out/maestro" --flatten-debug-output \
  -e API_URL=http://localhost:8000 \
  "$@"
