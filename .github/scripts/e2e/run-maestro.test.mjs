// Tests for run-maestro.sh and summary.py with a stand-in for Maestro:
// `node --test .github/scripts/e2e/`. No phone, no dependencies.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DIR = import.meta.dirname;

// flows: { name: shell code the stand-in runs for that flow }
function runFlows(flows, { limit = 2, args = [] } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'maestro-'));
  const [bin, out, dir] = ['bin', 'out', 'app/.maestro'].map(d => join(root, d));
  for (const d of [bin, out, dir]) mkdirSync(d, { recursive: true });
  writeFileSync(join(dir, 'config.yaml'), 'flows: ["*.yaml"]\n');
  for (const [name, code] of Object.entries(flows)) writeFileSync(join(dir, `${name}.yaml`), code);
  const stub = (name, body) => { writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}`); chmodSync(join(bin, name), 0o755); };
  stub('maestro', `
flow=$2; name=$(basename "$flow" .yaml)
echo "$*" >> "${root}/calls"
while [ $# -gt 0 ]; do [ "$1" = --output ] && report=$2; shift; done
pass() { echo "<testsuites><testsuite><testcase name='$name' time='1.5'/></testsuite></testsuites>" > "$report"; }
fail() { echo "<testsuites><testsuite><testcase name='$name' time='2'><failure>Element not found: Id matching regex: x | y</failure></testcase></testsuite></testsuites>" > "$report"; exit 1; }
. "$flow"`);
  stub('jstack', 'echo "\\"main\\" #1"; echo "  at maestro.drivers.AndroidDriver.launchApp"');
  stub('adb', `case "$*" in
*"dumpsys window"*) echo "  mCurrentFocus=Window{1 u0 com.shazlo.mobile}";;
*"top -b"*) echo "98% surfaceflinger";;
*uiautomator*) echo '<node index="0" text="Liked Pick C" /><node text="" /><node text="Add to bag" />UI hierarchy dumped';;
*logcat*)
  echo "I/ReactNativeJS( 12): Current Index=0,translateX=411"
  echo "I/ReactNativeJS( 12): $(printf '9%.0s' $(seq 900))"
  echo "I/Other( 1): noise";;
esac`);
  const r = spawnSync('bash', [join(DIR, 'run-maestro.sh'), ...args], {
    encoding: 'utf8', timeout: 60_000, cwd: root,
    env: { PATH: `${bin}:${process.env.PATH}`, HOME: root, GITHUB_WORKSPACE: root, E2E_OUT: out, FLOW_LIMIT_SECONDS: String(limit) },
  });
  const summary = join(root, 'summary.md');
  const s = spawnSync('python3', [join(DIR, 'summary.py'), 'Android', join(out, 'reports')], {
    encoding: 'utf8', env: { PATH: process.env.PATH, GITHUB_STEP_SUMMARY: summary },
  });
  return {
    code: r.status, text: r.stdout + r.stderr, root, out,
    calls: existsSync(join(root, 'calls')) ? readFileSync(join(root, 'calls'), 'utf8').trim().split('\n') : [],
    summary: s.stdout, summaryCode: s.status,
  };
}

test('every flow runs on its own and config.yaml is not one', () => {
  const r = runFlows({ a: 'pass', b: 'pass' }, { args: ['--device', 'X1'] });
  assert.equal(r.code, 0, r.text);
  assert.equal(r.calls.length, 2);
  assert.match(r.calls[0], /^test \S+\/a\.yaml .*--device X1/);
  assert.deepEqual(readdirSync(join(r.out, 'reports')).sort(), ['a.xml', 'b.xml']);
  assert.match(r.summary, /\| a \| ✅ passed \| 2s \|\n\| b \| ✅ passed/);
});

test('a flow that fails does not hide the others, and the run fails', () => {
  const r = runFlows({ a: 'fail', b: 'pass' });
  assert.equal(r.code, 1);
  assert.equal(r.calls.length, 2);
  assert.match(r.summary, /\| a \| ❌ Element not found: Id matching regex: x \/ y \|/);
  assert.match(r.summary, /\| b \| ✅/);
});

test('a flow that fails says what was on the screen and what the app wrote', () => {
  const r = runFlows({ a: 'fail', b: 'pass' });
  assert.match(r.text, /What the phone shows\nLiked Pick C\nAdd to bag\n/);
  assert.match(r.text, /ReactNativeJS.*Current Index=0,translateX=411/);
  assert.doesNotMatch(r.text, /noise/);
  assert.ok(Math.max(...r.text.split('\n').map(line => line.length)) <= 300, 'a line of the log is cut');
  assert.equal(r.text.match(/What the phone shows/g).length, 1, 'nothing about the flow that passed');
});

test('an app that went away says so, whenever in the flow that was', () => {
  const line = text => `echo '12-24 21:02:18.9 ${text}' >> "$E2E_OUT/logcat.txt"`;
  const flow = [
    line('I/ActivityManager(  500): Start proc 4242:com.shazlo.mobile/u0a190'),
    line('F/libc    ( 4242): Fatal signal 11 (SIGSEGV), code 1 in tid 4300 (mqt_v_js)'),
    line('F/DEBUG   ( 4301): #00 pc 0001 libhermes.so'),
    line('I/ActivityManager(  500): Process com.shazlo.mobile (pid 4242) has died: fg  TOP'),
    line('I/ActivityManager(  500): Process com.google.android.gms (pid 77) has died'),
    'for i in $(seq 5000); do echo "12-24 21:03:00.0 D/Noise( 1): $i"; done >> "$E2E_OUT/logcat.txt"',
    'fail',
  ].join('\n');
  const r = runFlows({ a: `${line('F/libc    ( 1): from the flow before')}\npass`, b: flow });
  assert.match(r.text, /Start proc 4242:com\.shazlo/);
  assert.match(r.text, /Fatal signal 11/);
  assert.match(r.text, /#00 pc 0001 libhermes/);
  assert.match(r.text, /com\.shazlo\.mobile \(pid 4242\) has died/);
  assert.doesNotMatch(r.text, /Noise|android\.gms|from the flow before/);
});

test('a flow that hangs is stopped at the limit, says where it hung, and the next one runs', () => {
  const started = Date.now();
  const r = runFlows({ a: 'exec sleep 300', b: 'pass' });
  assert.equal(r.code, 1);
  assert.ok(Date.now() - started < 30_000);
  assert.match(r.text, /::error::a did not finish within 2 seconds/);
  assert.match(r.text, /AndroidDriver\.launchApp/); // what Maestro was doing
  assert.match(r.text, /mCurrentFocus=.*com\.shazlo\.mobile/); // what the phone was showing
  assert.match(r.text, /How busy the runner is[^]*load average/);
  assert.match(r.text, /How busy the phone is[^]*98% surfaceflinger/);
  assert.match(r.summary, /\| a \| ❌ did not finish within 2 seconds/);
  assert.match(r.summary, /\| b \| ✅/);
});

test('one that ignores being asked to stop is killed', () => {
  const r = runFlows({ a: "trap '' TERM; while true; do sleep 1; done" }, { limit: 1 });
  assert.equal(r.code, 1);
  assert.match(r.summary, /\| a \| ❌ did not finish/);
});

test('after two that hang the rest are not tried: the phone or the app is broken', () => {
  const hang = 'exec sleep 300';
  const r = runFlows({ a: hang, b: hang, c: 'pass' }, { limit: 1 });
  assert.equal(r.code, 1);
  assert.equal(r.calls.length, 2);
  assert.match(r.summary, /\| c \| ❌ not run/);
  assert.match(r.text, /^0 of 3 flows passed\.$/m); // the one that was not run did not pass
});

test('a crash without a report still shows up', () => {
  const r = runFlows({ a: 'exit 3', b: 'pass' });
  assert.equal(r.code, 1);
  assert.match(r.summary, /\| a \| ❌ Maestro stopped with status 3 and no report/);
});

test('no flows at all is a failure', () => {
  assert.equal(runFlows({}).code, 1);
});

test('the summary without any report says that nothing ran', () => {
  const s = spawnSync('python3', [join(DIR, 'summary.py'), 'T', join(tmpdir(), 'no-such-dir')], { encoding: 'utf8' });
  assert.equal(s.status, 0);
  assert.match(s.stdout, /did not run/);
});
