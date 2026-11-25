#!/usr/bin/env bash
# Start the legacy API with seed data (backend/backend/devicetest/serve.sh) in the background.
# Python and its requirements must already be installed. Run from the repository root.
set -euo pipefail
out="${E2E_OUT:?}"
mkdir -p "$out/emails"
export DEVICE_TEST_EMAIL_DIR="$out/emails"
nohup bash backend/backend/devicetest/serve.sh > "$out/api.log" 2>&1 &
echo "Test API starting (log: api.log in the e2e artifact)."
