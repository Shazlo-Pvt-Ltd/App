// Reads `npm audit --json` on stdin and fails when it reports a high or critical advisory that is
// not in KNOWN below. Moderate and low advisories are reported but never fail the job.
//
// Each KNOWN entry says why the advisory cannot be fixed yet. Remove an entry once the fix lands:
// the script prints a notice when an entry is no longer reported.

import { appendFileSync, readFileSync } from 'node:fs';

const KNOWN = {
  'GHSA-m9gg-hp2v-232j':
    '@grpc/grpc-js < 1.13.6: every firebase 12.x pins @firebase/firestore to grpc-js ~1.9. ' +
    'Node-only; the Firebase JS SDK is not in the app bundle.',
  'GHSA-w3rx-r6r6-pgpr':
    'image-size <= 2.0.2: metro up to 0.87 (React Native 0.80 uses 0.82) requires image-size ^1. ' +
    'Needs a React Native upgrade onto metro 0.88+. Only reads our own assets at build time.',
  'GHSA-5p2g-fcmc-qvqq': 'image-size <= 2.0.2: same as GHSA-w3rx-r6r6-pgpr.',
};
const FAILING = new Set(['critical', 'high']);
const ORDER = ['critical', 'high', 'moderate', 'low', 'info'];

const report = JSON.parse(readFileSync(0, 'utf8'));
if (report.error || !report.vulnerabilities) {
  console.error('npm audit did not return a report:', JSON.stringify(report.error ?? report).slice(0, 500));
  process.exit(2);
}

// One row per advisory. `via` holds advisory objects for the vulnerable package itself and
// package names for the packages that only depend on it.
const advisories = new Map();
for (const vuln of Object.values(report.vulnerabilities)) {
  for (const via of vuln.via) {
    if (typeof via !== 'object') continue;
    const id = via.url.split('/').pop();
    advisories.set(id, { id, severity: via.severity, name: via.name, range: via.range, title: via.title });
  }
}
const rows = [...advisories.values()].sort(
  (a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity) || a.name.localeCompare(b.name),
);
const blocking = rows.filter(r => FAILING.has(r.severity) && !KNOWN[r.id]);
const stale = Object.keys(KNOWN).filter(id => !advisories.has(id));

const lines = [
  '### npm audit',
  '',
  rows.length ? '| Severity | Package | Advisory | Status |' : 'No advisories.',
  ...(rows.length ? ['|---|---|---|---|'] : []),
  ...rows.map(r => {
    const status = KNOWN[r.id] ? `known: ${KNOWN[r.id]}` : FAILING.has(r.severity) ? '**new: fails the job**' : 'reported only';
    return `| ${r.severity} | \`${r.name}\` ${r.range} | [${r.id}](https://github.com/advisories/${r.id}) ${r.title} | ${status} |`;
  }),
];
console.log(lines.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');

for (const id of stale) console.log(`::notice::${id} is no longer reported by npm audit: remove it from KNOWN in .github/scripts/npm-audit-gate.mjs`);
for (const r of blocking) console.log(`::error::${r.severity} advisory ${r.id} in ${r.name} ${r.range}: ${r.title}`);
if (blocking.length) {
  console.log(`\n${blocking.length} new high or critical advisor${blocking.length === 1 ? 'y' : 'ies'}. Update the package (npm update <name>, or an override in app/package.json), or, if it cannot be fixed yet, add it to KNOWN with the reason.`);
  process.exit(1);
}
