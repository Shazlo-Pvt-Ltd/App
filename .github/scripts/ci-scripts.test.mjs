// Tests for npm-audit-gate.mjs and eslint-ratchet.mjs. No dependencies: `node --test .github/scripts/`
// (SCRIPT_DIR lets the same file run against a modified copy of the scripts.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DIR = process.env.SCRIPT_DIR ?? import.meta.dirname;
const TMP = mkdtempSync(join(tmpdir(), 'ci-scripts-'));
const BASE_ENV = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot };
const UNWRITABLE = join(TMP, 'no-such-dir', 'summary.md');
let seq = 0;

function run(script, { input, args = [], env = {} }) {
  const summary = join(TMP, `summary-${++seq}.md`);
  const r = spawnSync(process.execPath, [join(DIR, script), ...args], {
    input, cwd: TMP, encoding: 'utf8', maxBuffer: 1 << 28, env: { ...BASE_ENV, GITHUB_STEP_SUMMARY: summary, ...env },
  });
  let written = '';
  try { written = readFileSync(summary, 'utf8'); } catch { /* the script did not write one */ }
  return { code: r.status, out: r.stdout, summary: written };
}
const lines = out => out.split('\n');
// A workflow command smuggled in by the data: the marker PWNED right after a `::command::` at the start of a line.
const injected = out => lines(out).filter(l => /^\s*::[A-Za-z-]+(\s[^:]*)?::PWNED/.test(l));

// ---------------------------------------------------------------------------- npm-audit-gate
const source = readFileSync(join(DIR, 'npm-audit-gate.mjs'), 'utf8');
const KNOWN = [...source.matchAll(/id: '(GHSA-[^']+)',\s*package: '([^']+)',\s*severity: '([^']+)'/g)].map(m => ({ id: m[1], pkg: m[2], severity: m[3] }));
const url = id => `https://github.com/advisories/${id}`;
const adv = (o = {}) => ({ source: 1, name: 'newpkg', title: 'a title', url: url('GHSA-zzzz-yyyy-xxxx'), severity: 'high', range: '<1', ...o });
const knownAdv = (k, o = {}) => adv({ name: k.pkg, url: url(k.id), severity: k.severity, ...o });
const entry = via => ({ via });
// What npm audit reports today: exactly the advisories KNOWN accepts, plus `extra` packages.
const audit = (extra = {}, mutate) => {
  const vulnerabilities = {};
  KNOWN.forEach((k, i) => { vulnerabilities[`known${i}`] = entry([knownAdv(k)]); });
  Object.assign(vulnerabilities, extra);
  const r = { auditReportVersion: 2, vulnerabilities, metadata: { vulnerabilities: { total: Object.keys(vulnerabilities).length } } };
  mutate?.(r);
  return r;
};
const gate = (input, env) => run('npm-audit-gate.mjs', { input: typeof input === 'string' ? input : JSON.stringify(input), env });

test('both scripts turn a field of an unexpected type into exit 2 with one clean line, never a stack trace', () => {
  const odd = { toString: 1 }; // String(odd) throws a TypeError
  const cases = [
    ['npm-audit-gate.mjs', JSON.stringify(audit({ newpkg: entry([adv({ title: odd })]) })), {}],
    ['npm-audit-gate.mjs', JSON.stringify(audit({ newpkg: entry([adv({ severity: odd })]) })), {}],
  ];
  for (const [script, input, env] of cases) {
    const r = run(script, { input, env });
    assert.equal(r.code, 2, script);
    assert.match(r.out, /^::error::Unexpected report content \(TypeError\)/m);
  }
  const report = JSON.stringify([{ filePath: join(TMP, 'a.js'), errorCount: 1, messages: [{ severity: 2, ruleId: 'x', message: odd, line: 1, column: 1 }] }]);
  const file = join(TMP, 'odd-eslint.json');
  writeFileSync(file, report);
  const r = run('eslint-ratchet.mjs', { args: [file], env: { MAX_ERRORS: '5' } });
  assert.equal(r.code, 2);
  assert.match(r.out, /^::error::Unexpected report content \(TypeError\)/m);
});

test('KNOWN is readable from the script (the fixtures below depend on it)', () => assert.ok(KNOWN.length > 0));

test('audit gate: input that is not a usable report exits 2', () => {
  const bad = ['', '  \n', 'npm ERR! x', 'null', '[]', '42', '{}', '{"error":{"code":"ENOAUDIT"}}', '{"error":"boom"}',
    audit({}, r => { r.auditReportVersion = 1; }), audit({}, r => { r.auditReportVersion = 3; }), audit({}, r => { r.auditReportVersion = '2'; }),
    audit({}, r => { r.vulnerabilities = Object.values(r.vulnerabilities); }), audit({}, r => { r.vulnerabilities = null; }),
    { ...audit(), error: { code: 'X' } },
    { auditReportVersion: 2, vulnerabilities: {}, metadata: { vulnerabilities: { total: 0 } } }, // nothing reported, not even KNOWN
    { auditReportVersion: 2, vulnerabilities: {}, metadata: { vulnerabilities: { total: 5 } } }, // a count with no advisories
    { auditReportVersion: 2, vulnerabilities: { a: entry(['b']), b: entry(['a']) }, metadata: {} }, // only package names
  ];
  for (const input of bad) assert.equal(gate(input).code, 2, typeof input === 'string' ? input : JSON.stringify(input).slice(0, 80));
  assert.match(gate(bad[bad.length - 2]).out, /format has changed/); // a count with no advisories is reported as a format change
});

test('audit gate: exactly the known advisories pass; moderate, low and info never fail', () => {
  const r = gate(audit());
  assert.equal(r.code, 0);
  assert.doesNotMatch(r.out, /::(error|notice)::/);
  const extra = Object.fromEntries(['moderate', 'low', 'info', 'MODERATE', 'Low'].map((s, i) => [`p${i}`, entry([adv({ name: `p${i}`, url: url(`GHSA-aaaa-aaaa-aaa${i}`), severity: s })])]));
  assert.equal(gate(audit(extra)).code, 0);
});

test('audit gate: a new high or critical advisory fails, whatever the spelling', () => {
  for (const severity of ['high', 'critical', 'HIGH', 'Critical', 'severe', '', null, 7, { a: 1 }, ' high', undefined]) {
    const r = gate(audit({ newpkg: entry([adv({ severity })]) }));
    assert.equal(r.code, 1, `severity ${JSON.stringify(severity)}`);
    assert.match(r.out, /::error::.* advisory GHSA-zzzz-yyyy-xxxx in newpkg/);
  }
});

test('audit gate: the allow-list matches id and package and caps the severity', () => {
  const k = KNOWN[0];
  const withK = (via, key = 'x') => gate(audit({ [key]: entry(via) }));
  assert.equal(withK([knownAdv(k, { name: 'other-pkg' })], 'other-pkg').code, 1, 'known id on another package');
  assert.equal(withK([adv({ name: k.pkg, url: url('GHSA-nnnn-nnnn-nnnn') })], k.pkg).code, 1, 'known package, new id');
  assert.equal(withK([knownAdv(k, { url: undefined, source: 1118 })], k.pkg).code, 1, 'known advisory without a url');
  assert.equal(withK([knownAdv(k, { severity: 'critical' })], k.pkg).code, 1, 'known advisory re-rated');
  assert.match(withK([knownAdv(k, { severity: 'critical' })], k.pkg).out, /re-rated from/);
  assert.equal(withK([knownAdv(k, { severity: 'catastrophic' })], k.pkg).code, 1, 'known advisory, unknown severity');
  assert.equal(withK([knownAdv(k, { severity: undefined })], k.pkg).code, 1, 'known advisory, no severity');
  assert.equal(withK([knownAdv(k, { severity: 'moderate' })], k.pkg).code, 0, 'known advisory downgraded');
  assert.equal(withK([knownAdv(k, { severity: k.severity.toUpperCase() })], k.pkg).code, 0, 'known advisory, upper case severity');
  assert.equal(withK([knownAdv(k, { url: url(k.id.toUpperCase()) + '/?x=1' })], k.pkg).code, 0, 'known advisory, upper case id in the url');
  assert.equal(withK([knownAdv(k)], 'duplicate').code, 0, 'the same advisory twice');
  // The same GHSA reported for an unlisted package must not hide behind the listed one, in either order.
  const other = entry([knownAdv(k, { name: 'other-pkg' })]);
  const a = audit(); const first = { ...a.vulnerabilities };
  assert.equal(gate({ ...a, vulnerabilities: { ...first, other } }).code, 1);
  assert.equal(gate({ ...a, vulnerabilities: { other, ...first } }).code, 1);
});

// GHSA-m9gg-hp2v-232j was accepted only while app/ could not move off grpc-js 1.9. The override in
// app/package.json fixes it, so a lockfile that falls back to an old grpc-js must fail the job.
test('audit gate: the grpc-js advisory fixed in app/ is no longer accepted', () => {
  const grpc = adv({ name: '@grpc/grpc-js', url: url('GHSA-m9gg-hp2v-232j') });
  assert.equal(gate(audit({ '@grpc/grpc-js': entry([grpc]) })).code, 1);
});

test('audit gate: one advisory reported twice keeps the highest severity, in either order', () => {
  const lowHigh = { a: entry([adv({ severity: 'low' })]), b: entry([adv({ severity: 'high' })]) };
  const highLow = { a: entry([adv({ severity: 'high' })]), b: entry([adv({ severity: 'low' })]) };
  assert.equal(gate(audit(lowHigh)).code, 1);
  assert.equal(gate(audit(highLow)).code, 1);
});

test('audit gate: via entries that are package names or junk are skipped, objects are read', () => {
  assert.equal(gate(audit({ chain: entry(['image-size', null, 3]) })).code, 0);
  assert.equal(gate(audit({ chain: entry(['image-size', null, 3, adv({ severity: 'critical' })]) })).code, 1);
  assert.equal(gate(audit({ chain: { via: adv({ severity: 'critical' }) } })).code > 0, true, 'via that is not a list must not pass');
  assert.equal(gate(audit({ chain: { severity: 'critical' } })).code > 0, true, 'no via at all must not pass');
});

test('audit gate: an allow-listed advisory that is gone prints a notice (exit 0)', { skip: KNOWN.length < 2 }, () => {
  const [gone, ...rest] = KNOWN;
  const r = gate({ auditReportVersion: 2, vulnerabilities: Object.fromEntries(rest.map((k, i) => [`k${i}`, entry([knownAdv(k)])])), metadata: {} });
  assert.equal(r.code, 0);
  assert.match(r.out, new RegExp(`::notice::${gone.id} in ${gone.pkg.replace(/[/@]/g, '.')} is no longer reported`));
});

test('audit gate: annotations and the job summary are capped, the count is not', () => {
  const many = (n, severity) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`p${i}`, entry([adv({ name: `p${i}`, severity, url: url(`GHSA-${String(i).padStart(4, '0').replace(/\d/g, c => 'abcdefghij'[c])}-aaaa-aaaa`) })])]));
  const r = gate(audit(many(25, 'high')));
  assert.equal(r.code, 1);
  assert.equal(lines(r.out).filter(l => l.startsWith('::error::')).length, 20);
  assert.match(r.out, /25 blocking advisories/);
  const s = gate(audit(many(250, 'moderate')));
  assert.equal(s.code, 0);
  assert.equal(lines(s.summary).filter(l => l.startsWith('| ')).length, 1 + 200, 'a header row plus 200 advisories');
  assert.match(s.summary, /more rows are in the job log/);
});

test('audit gate: report text cannot start a workflow command or break the table', () => {
  const payload = 'x\n::error::PWNED';
  const fields = [{ title: payload }, { title: 'x\r::error::PWNED' }, { title: 'x\u2028::error::PWNED' }, { range: payload }, { severity: payload }, { name: payload },
    { url: undefined, source: payload }, { url: `https://x.test/${payload}` }, { url: 'https://x.test/\n::stop-commands::PWNED' }];
  for (const f of fields) {
    const r = gate(audit({ k: entry([adv(f)]) }));
    assert.equal(r.code, 1);
    assert.deepEqual(injected(r.out), [], JSON.stringify(f));
    assert.deepEqual(injected(r.summary), [], `summary ${JSON.stringify(f)}`);
  }
  assert.deepEqual(injected(gate(audit({ ['k\n::error::PWNED']: entry([adv({ name: undefined })]) })).out), []);
  assert.deepEqual(injected(gate('x\n::error::PWNED\n').out), [], 'JSON.parse error message echoes the input');
  const t = gate(audit({ k: entry([adv({ title: 'a | b `c` | d' })]) }));
  assert.ok(t.out.includes('a \\| b `c` \\| d'), 'a pipe in a title is escaped');
  assert.match(gate(audit({ k: entry([adv({ title: 'a 100% sure' })]) })).out, /::error::high advisory .*100%25 sure/);
  assert.ok(!gate(audit({ k: entry([adv({ url: 'javascript:alert(1)' })]) })).out.includes('](javascript:'));
});

test('audit gate: an unwritable job summary is a warning, never a different exit code', () => {
  const env = { GITHUB_STEP_SUMMARY: UNWRITABLE };
  for (const [input, code] of [[audit(), 0], [audit({ k: entry([adv()]) }), 1]]) {
    const r = gate(input, env);
    assert.equal(r.code, code);
    assert.match(r.out, /::warning::Could not write the job summary/);
  }
});

// ---------------------------------------------------------------------------- eslint-ratchet
const msg = (o = {}) => ({ ruleId: 'no-unused-vars', severity: 2, message: 'x is unused', line: 1, column: 1, ...o });
const errs = (n, o = {}) => Array.from({ length: n }, (_, i) => msg({ line: i + 1, ...o }));
const file = (name, messages, o = {}) => ({ filePath: join(TMP, name), messages, errorCount: messages.filter(m => m?.severity === 2).length, warningCount: 0, ...o });
function ratchet(report, max, { raw, args, env } = {}) {
  const path = join(TMP, `report-${++seq}.json`);
  writeFileSync(path, raw ?? JSON.stringify(report));
  return run('eslint-ratchet.mjs', { args: args ?? [path], env: { ...(max === undefined ? {} : { MAX_ERRORS: max }), ...env } });
}

test('ratchet: errors above the limit fail, at or below pass, below prints a notice', () => {
  const at = ratchet([file('a.js', errs(94))], '94');
  assert.equal(at.code, 0);
  assert.doesNotMatch(at.out, /::(notice|error)::/);
  const over = ratchet([file('a.js', errs(95))], '94');
  assert.equal(over.code, 1);
  assert.match(over.out, /::error::ESLint reports 95 errors, more than the limit of 94/);
  const under = ratchet([file('a.js', errs(93))], '94');
  assert.equal(under.code, 0);
  assert.match(under.out, /::notice::ESLint reports 93 errors, fewer than the limit of 94: .* to 93\./);
  assert.equal(ratchet([file('a.js', [])], '0').code, 0);
  assert.equal(ratchet([file('a.js', errs(1))], '0').code, 1);
  assert.equal(ratchet([file('a.js', errs(50)), file('b.js', errs(45))], '94').code, 1, 'errors add up across files');
  assert.equal(ratchet([file('a.js', errs(50)), file('b.js', errs(44))], '94').code, 0);
});

test('ratchet: warnings are counted but never fail; suppressed messages are not errors', () => {
  const r = ratchet([file('a.js', Array.from({ length: 500 }, () => msg({ severity: 1 })))], '0');
  assert.equal(r.code, 0);
  assert.match(r.out, /0 errors \(limit 0\), 500 warnings/);
  assert.equal(ratchet([file('a.js', [...errs(94), ...errs(50, { severity: 1 })])], '94').code, 0);
  assert.equal(ratchet([file('a.js', [], { suppressedMessages: errs(100) })], '0').code, 0);
});

test('ratchet: a file ESLint cannot parse fails even when the count is under the limit', () => {
  const fatal = msg({ ruleId: null, fatal: true, message: 'Parsing error' });
  for (const files of [[file('a.js', [fatal])], [file('a.js', [fatal]), file('b.js', errs(3))], [file('a.js', [...errs(93), fatal])]]) {
    const r = ratchet(files, '94');
    assert.equal(r.code, 1);
    assert.match(r.out, /could not be parsed/);
  }
});

test('ratchet: a report that is not usable exits 2', () => {
  const bad = ['', '[{"filePath":"/a.js","messages":[{"ruleId":"x","sev', 'Oops! Something went wrong', '\ufeff[]', 'null', '{"results":[]}', '"x"', '3', '[1]', '[null]',
    '[{"messages":[]}]', '[{"filePath":"/a.js"}]', '[{"filePath":"/a.js","messages":{}}]', '[{"filePath":5,"messages":[]}]',
    JSON.stringify([file('a.js', []), { filePath: 1, messages: [] }]),
    JSON.stringify([file('a.js', errs(95), { errorCount: 0 })]), JSON.stringify([file('a.js', errs(5), { errorCount: 95 })])];
  for (const raw of bad) assert.equal(ratchet(null, '94', { raw }).code, 2, raw.slice(0, 60));
  assert.match(ratchet([file('a.js', errs(95), { errorCount: 0 })], '94').out, /inconsistent/);
  assert.equal(ratchet([file('a.js', errs(95), { errorCount: undefined })], '94').code, 1, 'without errorCount the messages are counted');
  assert.equal(ratchet([{ filePath: join(TMP, 'a.js'), messages: [null, 7, 'x'], errorCount: 0 }], '94').code, 0);
  assert.equal(ratchet([file('a.js', [msg({ severity: '2' }), msg({ severity: 0 }), msg({ severity: 3 })], { errorCount: undefined })], '0').code, 0);
  assert.equal(ratchet([], '94').code, 0, 'an empty list is valid');
});

test('ratchet: the report path must be given, readable, and is the first argument', () => {
  assert.equal(ratchet(null, '3', { args: [] }).code, 2);
  assert.equal(ratchet(null, '3', { args: [join(TMP, 'missing.json')] }).code, 2);
  assert.equal(ratchet(null, '3', { args: [TMP] }).code, 2);
  const path = join(TMP, 'ok.json');
  writeFileSync(path, JSON.stringify([file('a.js', errs(3))]));
  assert.equal(run('eslint-ratchet.mjs', { args: [path, join(TMP, 'missing.json')], env: { MAX_ERRORS: '3' } }).code, 0);
});

test('ratchet: MAX_ERRORS must be a whole number of at most nine digits', () => {
  const report = [file('a.js', errs(3))];
  for (const max of [undefined, '', ' ', 'abc', '-1', '+3', '3.0', '1e3', '0x10', '3\n', '\n3', ' 3', '3 ', '3\r', '\u0663', 'Infinity', 'NaN', '1000000000', '99999999999999999999'])
    assert.equal(ratchet(report, max).code, 2, JSON.stringify(max));
  assert.equal(ratchet(report, '03').code, 0);
  assert.equal(ratchet(report, '999999999').code, 0);
  assert.equal(ratchet(report, '2').code, 1);
});

test('ratchet: the error list is capped at 500 lines, the count is not', () => {
  const r = ratchet([file('a.js', errs(600))], '94');
  assert.equal(r.code, 1);
  assert.match(r.out, /first 500/);
  assert.match(r.out, /ESLint reports 600 errors/);
  assert.equal(lines(r.out).filter(l => /a\.js:\d+:1 no-unused-vars/.test(l)).length, 500);
});

test('ratchet: report text cannot start a workflow command', () => {
  const payload = 'x\n::error::PWNED';
  const cases = [
    [file('a.js', [msg({ message: payload })]), 1], [file('a.js', [msg({ message: 'x\r::error::PWNED' })]), 1], [file('a.js', [msg({ message: 'x\u2028::error::PWNED' })]), 1],
    [file('a.js', [msg({ ruleId: null, fatal: true, message: payload })]), 1], [file('a.js', [msg({ ruleId: payload })]), 1], [file('a.js', [msg({ line: payload })]), 1],
    [file(payload + '.js', errs(1)), 1], [file('::error::PWNED.js', errs(1)), 1], [file(payload + '.js', errs(2), { errorCount: 0 }), 2],
  ];
  for (const [f, code] of cases) {
    const r = ratchet([f], '0');
    assert.equal(r.code, code);
    assert.deepEqual(injected(r.out), [], JSON.stringify(f).slice(0, 100));
  }
  assert.deepEqual(injected(ratchet(null, '94', { args: [payload] }).out), [], 'report path in the read error');
  assert.match(ratchet([file('50%.js', errs(2), { errorCount: 0 })], '0').out, /50%25\.js/);
});

test('ratchet: an unwritable job summary is a warning, never a different exit code', () => {
  const r = ratchet([file('a.js', errs(3))], '3', { env: { GITHUB_STEP_SUMMARY: UNWRITABLE } });
  assert.equal(r.code, 0);
  assert.match(r.out, /::warning::Could not write the job summary/);
});
