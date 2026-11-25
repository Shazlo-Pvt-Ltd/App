#!/usr/bin/env bash
# ios-run.sh APP_PATH: boot an iPhone simulator, install the Debug .app, record the screen and
# run the Maestro flows. Run from the repository root.
set -uo pipefail
app_path=$1
out="${E2E_OUT:?}"

# The newest iOS runtime's "iPhone 16" (any iPhone if that model is missing).
udid=$(xcrun simctl list devices available --json | python3 -c '
import json, sys
devices = json.load(sys.stdin)["devices"]
def version(runtime):
    return [int(p) for p in runtime.rsplit("iOS-", 1)[-1].split("-") if p.isdigit()]
runtimes = sorted((r for r in devices if "iOS" in r), key=version, reverse=True)
for wanted in ("iPhone 16", "iPhone"):
    for runtime in runtimes:
        for device in devices[runtime]:
            if device["name"].startswith(wanted) and device.get("isAvailable", True):
                print(device["udid"]); sys.exit(0)
sys.exit("no iPhone simulator found")
') || exit 1
echo "Simulator: $(xcrun simctl list devices | grep "$udid")"
xcrun simctl boot "$udid" 2>/dev/null || true
xcrun simctl bootstatus "$udid" -b || exit 1
xcrun simctl install "$udid" "$app_path" || exit 1

mkdir -p "$out/video"
xcrun simctl io "$udid" recordVideo --codec=h264 --force "$out/video/ios.mp4" > /dev/null 2>&1 &
recorder_pid=$!
# The simulator log for the app, for crashes that happen before React Native shows anything.
xcrun simctl spawn "$udid" log stream --level info --style compact \
  --predicate 'process == "app"' > "$out/simulator.log" 2>&1 &
log_pid=$!

bash .github/scripts/e2e/run-maestro.sh --device "$udid"
status=$?

kill -INT "$recorder_pid" 2>/dev/null || true
wait "$recorder_pid" 2>/dev/null || true
kill "$log_pid" 2>/dev/null || true
exit "$status"
