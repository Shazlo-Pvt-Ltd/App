#!/usr/bin/env bash
# Runs inside reactivecircus/android-emulator-runner once the emulator has booted: install the
# debug APK, route the app's localhost:8081 (Metro) and :8000 (test API) to the runner, record
# logcat (and the screen, with E2E_VIDEO=true), run the Maestro flows. Run from the repository root.
#
# The runner has two CPUs and no GPU: the emulator draws every frame in software. Anything that
# keeps it drawing leaves nothing for Maestro, which then needs a minute to read one screen.
set -uo pipefail
out="${E2E_OUT:?}"
apk="${APK:-app/android/app/build/outputs/apk/debug/app-debug.apk}"

adb wait-for-device
adb install -r -g "$apk" || exit 1
adb reverse tcp:8081 tcp:8081
adb reverse tcp:8000 tcp:8000
# The same layout as the pixel_6 profile (411 x 914 dp) with less than half the pixels to draw.
adb shell wm size 720x1600
adb shell wm density 280
# A phone that has just booted is still busy with itself.
for _ in $(seq 24); do
  load="$(adb shell cat /proc/loadavg | cut -d. -f1)"
  if [ "${load:-9}" -lt 3 ]; then break; fi
  sleep 5
done
echo "The phone's load before the first flow: $(adb shell cat /proc/loadavg)"
# A busy emulator's own apps stop responding now and then, and the system's dialog about it covers
# the app under test ("Pixel Launcher isn't responding" once failed every flow). Hide those dialogs
# and clear one already up. A crash or hang of our app still fails its flow and is in the log.
adb shell settings put global hide_error_dialogs 1
adb shell am force-stop com.google.android.apps.nexuslauncher || true
adb logcat -c || true
adb logcat -v time > "$out/logcat.txt" 2>&1 &
logcat_pid=$!

# Off unless asked for: encoding the video costs the phone about a CPU.
# screenrecord stops after 3 minutes, so record in parts until the flows are done.
recorder_pid=
if [ "${E2E_VIDEO:-false}" = true ]; then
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
fi

bash .github/scripts/e2e/run-maestro.sh
status=$?

if [ -n "$recorder_pid" ]; then
  rm -f "$out/.recording"
  adb shell pkill -INT screenrecord >/dev/null 2>&1 || true
  wait "$recorder_pid" 2>/dev/null || true
  sleep 2
  mkdir -p "$out/video"
  for file in $(adb shell 'ls /sdcard/e2e-*.mp4' 2>/dev/null | tr -d '\r'); do
    adb pull "$file" "$out/video/" >/dev/null 2>&1 || true
  done
fi
kill "$logcat_pid" 2>/dev/null || true
exit "$status"
