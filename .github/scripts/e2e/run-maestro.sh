#!/usr/bin/env bash
# run-maestro.sh [MAESTRO OPTIONS...]: run the flows in app/.maestro against the device that is
# up, one at a time, and exit 1 if any did not pass. $E2E_OUT gets a JUnit report for each flow in
# reports/, screenshots, and Maestro's own output.
#
# Maestro has no time limit of its own: one flow that hung used to hold the job until GitHub
# cancelled it after 80 minutes, with nothing to say why. A flow gets FLOW_LIMIT_SECONDS here. At
# the limit it is stopped, and the job log shows what Maestro and the phone were doing.
set -uo pipefail
out="${E2E_OUT:?}"
limit="${FLOW_LIMIT_SECONDS:-420}"
mkdir -p "$out/screenshots" "$out/maestro" "$out/reports"
# takeScreenshot writes next to the working directory.
cd "$out/screenshots" || exit 1

report_failure() { # FLOW MESSAGE SECONDS
  printf '<testsuites><testsuite><testcase name="%s" time="%s"><failure message="%s"/></testcase></testsuite></testsuites>\n' \
    "$1" "$3" "$2" > "$out/reports/$1.xml"
}

# Everything here may fail or hang itself, so each gets a few seconds. macOS has no `timeout`.
briefly() {
  "$@" 2>&1 &
  local pid=$!
  for _ in $(seq 20); do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done
  kill -KILL "$pid" 2>/dev/null
  wait "$pid" 2>/dev/null
}

say_where_it_is() { # PID FLOW
  echo "--- What Maestro is doing"
  briefly jstack "$1" | grep -A 45 -E '^"(main|DefaultDispatcher|pool|grpc)' | grep -E '^"|maestro\.|dadb\.|okhttp|grpc\.' | head -60
  echo "--- The end of its log"
  find "$out/maestro/$2" -name '*.log' -exec tail -n 40 {} \; 2>/dev/null
  echo "--- How busy the runner is"
  uptime
  if command -v free >/dev/null; then
    free -m
    ps -eo pcpu,pmem,comm --sort=-pcpu | head -8
  else
    ps -Ao pcpu,pmem,comm -r | head -8 # macOS sorts by CPU with -r
  fi
  if command -v adb >/dev/null; then
    echo "--- How busy the phone is"
    briefly adb shell top -b -n 1 -m 10 | head -20
    briefly adb shell dumpsys gfxinfo com.shazlo.mobile | grep -E 'Total frames|Janky|percentile' | head -8
    echo "--- What the phone shows"
    briefly adb shell dumpsys window | grep -E 'mCurrentFocus|mFocusedApp' | head -4
    briefly adb shell dumpsys activity processes | grep -iE 'ANR|not responding|crash' | head -10
    briefly adb exec-out screencap -p > "$out/screenshots/$2-hung.png"
    echo "--- The app's log"
    briefly adb logcat -d -t 400 | grep -E 'ReactNative|AndroidRuntime|ActivityManager|maestro|FATAL|ANR' | tail -40
  fi
}

# For a flow that failed: the job log then says why, without the screenshots.
say_what_it_saw() { # FLOW LINES_LOGGED_BEFORE_IT
  echo "--- The end of Maestro's log"
  find "$out/maestro/$1" -name '*.log' -exec tail -n 25 {} \; 2>/dev/null | cut -c1-300
  if command -v adb >/dev/null; then
    echo "--- What the phone shows"
    briefly adb exec-out uiautomator dump /dev/tty | grep -oE 'text="[^"]+"' | sed -E 's/^text="(.*)"$/\1/' | cut -c1-120 | head -40
    echo "--- The app's log"
    briefly adb logcat -d -t 2000 | grep -E 'ReactNativeJS|AndroidRuntime' | cut -c1-240 | tail -40
    # android-run.sh writes everything the phone logs to this file.
    if [ -f "$out/logcat.txt" ]; then
      echo "--- When the app started, stopped or crashed"
      tail -n "+$(($2 + 1))" "$out/logcat.txt" |
        grep -E '(ActivityManager|ActivityTaskManager|lowmemorykiller).*com\.shazlo|F/libc|F/DEBUG|FATAL EXCEPTION|E/AndroidRuntime' |
        cut -c1-240 | tail -60
      echo "--- What the app said"
      grep -E 'ReactNativeJS' "$out/logcat.txt" | grep -iE 'message|error|warn|swipe|vector' | cut -c1-240 | tail -20
    fi
  fi
  # Whether a tap or swipe got as far as a request.
  if [ -f "$out/api.log" ]; then
    echo "--- What the test API was asked"
    grep -E '"(GET|POST|PUT|DELETE) /v1' "$out/api.log" | grep -v getimage | cut -c1-200 | tail -20
  fi
}

failed=0 hung=0 ran=0
for flow in "$GITHUB_WORKSPACE"/app/.maestro/*.yaml; do
  name="$(basename "$flow" .yaml)"
  if [ "$name" = config ] || [ ! -f "$flow" ]; then continue; fi
  ran=$((ran + 1))
  if [ "$hung" -ge 2 ]; then
    failed=$((failed + 1))
    report_failure "$name" "not run: two flows hung before it" 0
    continue
  fi
  echo "== $name"
  started=$SECONDS
  logged=0
  if [ -f "$out/logcat.txt" ]; then logged="$(wc -l < "$out/logcat.txt")"; fi
  maestro test "$flow" \
    --format junit --output "$out/reports/$name.xml" \
    --test-output-dir "$out/maestro/$name" \
    --debug-output "$out/maestro/$name" --flatten-debug-output \
    -e API_URL=http://localhost:8000 \
    "$@" &
  pid=$!
  while kill -0 "$pid" 2>/dev/null && [ $((SECONDS - started)) -lt "$limit" ]; do sleep 1; done
  if kill -0 "$pid" 2>/dev/null; then
    hung=$((hung + 1))
    echo "::error::$name did not finish within $limit seconds."
    say_where_it_is "$pid" "$name"
    kill -TERM "$pid" 2>/dev/null
    for _ in 1 2 3 4 5; do kill -0 "$pid" 2>/dev/null || break; sleep 1; done
    kill -KILL "$pid" 2>/dev/null
    wait "$pid" 2>/dev/null
    failed=$((failed + 1))
    report_failure "$name" "did not finish within $limit seconds" "$limit"
    continue
  fi
  wait "$pid"
  status=$?
  if [ "$status" -ne 0 ]; then
    failed=$((failed + 1))
    [ -s "$out/reports/$name.xml" ] ||
      report_failure "$name" "Maestro stopped with status $status and no report" "$((SECONDS - started))"
    say_what_it_saw "$name" "$logged"
  fi
done

if [ "$ran" -eq 0 ]; then echo "::error::There are no flows in app/.maestro."; exit 1; fi
echo "$((ran - failed)) of $ran flows passed."
[ "$failed" -eq 0 ]
