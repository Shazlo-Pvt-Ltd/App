#!/usr/bin/env bash
# Runs inside reactivecircus/android-emulator-runner once the emulator has booted: install the
# debug APK, route the app's localhost:8081 (Metro) and :8000 (test API) to the runner, record
# the screen and logcat, run the Maestro flows. Run from the repository root.
set -uo pipefail
out="${E2E_OUT:?}"
apk="${APK:-app/android/app/build/outputs/apk/debug/app-debug.apk}"

adb wait-for-device
adb install -r -g "$apk" || exit 1
adb reverse tcp:8081 tcp:8081
adb reverse tcp:8000 tcp:8000
adb logcat -c || true
adb logcat -v time > "$out/logcat.txt" 2>&1 &
logcat_pid=$!

# screenrecord stops after 3 minutes, so record in parts until the flows are done.
touch "$out/.recording"
(
  part=0
  while [ -f "$out/.recording" ]; do
    part=$((part + 1))
    adb shell screenrecord --size 540x1200 --bit-rate 1500000 --time-limit 175 \
      "/sdcard/e2e-$(printf '%02d' "$part").mp4" >/dev/null 2>&1 || sleep 2
  done
) &
recorder_pid=$!

bash .github/scripts/e2e/run-maestro.sh
status=$?

rm -f "$out/.recording"
adb shell pkill -INT screenrecord >/dev/null 2>&1 || true
wait "$recorder_pid" 2>/dev/null || true
sleep 2
mkdir -p "$out/video"
for file in $(adb shell 'ls /sdcard/e2e-*.mp4' 2>/dev/null | tr -d '\r'); do
  adb pull "$file" "$out/video/" >/dev/null 2>&1 || true
done
kill "$logcat_pid" 2>/dev/null || true
exit "$status"
