// Reads `npm audit --json` (npm 7+, auditReportVersion 2) on stdin and fails when it reports a
// high or critical advisory that KNOWN below does not accept. Moderate and low advisories are
// reported but never fail the job.
//
// Exit codes: 0 pass, 1 a blocking advisory, 2 the input is not a usable audit report.
//
// A KNOWN entry accepts one advisory in one package, up to the severity it was accepted at, and
// says why it cannot be fixed yet. Remove it once the fix lands: the script prints a notice when
// an entry is no longer reported.

import { appendFileSync, readFileSync } from 'node:fs';

const KNOWN = [
  {
    id: 'GHSA-m9gg-hp2v-232j',
    package: '@grpc/grpc-js',
    severity: 'high',
    reason:
      'needs grpc-js 1.13.6, but every firebase 12.x pins @firebase/firestore to grpc-js ~1.9. ' +
      'Node-only: the Firebase JS SDK is not in the app bundle.',
  },
  {
    id: 'GHSA-w3rx-r6r6-pgpr',
    package: 'image-size',
    severity: 'high',
    reason:
      'fixed only in image-size 2.x; metro up to 0.87 (React Native 0.80 uses 0.82) requires ^1. ' +
      'Needs a React Native upgrade onto metro 0.88+. Only reads our own assets at build time.',
  },
  {
    id: 'GHSA-5p2g-fcmc-qvqq',
    package: 'image-size',
    severity: 'high',
    reason: 'same as GHSA-w3rx-r6r6-pgpr.',
  },
];

// Anything else, including a severity npm has never used, blocks.
const NON_BLOCKING = ['info', 'low', 'moderate'];
const RANK = ['info', 'low', 'moderate', 'high', 'critical'];
const rank = severity => (RANK.includes(severity) ? RANK.indexOf(severity) : RANK.length);
const SUMMARY_ROWS = 200; // GitHub caps a job summary at 1 MiB.
const ANNOTATIONS = 20; // GitHub shows only the first few annotations of a step anyway.

const out = [];
const fail = message => {
  out.push(`::error::${annotation(message)}`);
  finish(2);
};

// Text from the report goes into a markdown table and into the log, where a line starting with
// `::` would be a workflow command: keep every cell on one line and escape the table separator.
function cell(text) {
  return String(text ?? '').replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim();
}
function annotation(text) {
  return String(text ?? '').replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

function finish(code) {
  // process.exitCode, not process.exit(): exiting straight after a large write to a pipe drops
  // the rest of the output on Linux.
  process.stdout.write(out.join('\n') + '\n');
  process.exitCode = code;
}

function main() {
  let report;
  try {
    report = JSON.parse(readFileSync(0, 'utf8'));
  } catch (error) {
    return fail(`npm audit did not produce JSON: ${error.message}`);
  }
  if (report?.error) {
    return fail(`npm audit failed: ${JSON.stringify(report.error).slice(0, 500)}`);
  }
  const vulnerabilities = report?.vulnerabilities;
  if (report?.auditReportVersion !== 2 || !vulnerabilities || typeof vulnerabilities !== 'object' || Array.isArray(vulnerabilities)) {
    return fail('Not an npm 7+ audit report (expected auditReportVersion 2 and a vulnerabilities object).');
  }

  // One row per advisory and package. `via` holds advisory objects for the vulnerable package
  // itself and package names for the packages that only depend on it.
  const rows = new Map();
  for (const [vulnName, vuln] of Object.entries(vulnerabilities)) {
    if (!Array.isArray(vuln?.via)) return fail(`Unexpected audit entry for ${vulnName}: via is not a list.`);
    for (const via of vuln.via) {
      if (!via || typeof via !== 'object') continue;
      const url = typeof via.url === 'string' ? via.url : '';
      const ghsa = /GHSA(?:-[0-9a-z]{4}){3}/i.exec(url)?.[0];
      const id = ghsa ? `GHSA${ghsa.slice(4).toLowerCase()}` : cell(`npm-advisory-${via.source ?? 'unknown'}`);
      const name = String(via.name ?? vulnName);
      const severity = String(via.severity ?? 'unknown').toLowerCase();
      const key = `${id} ${name}`;
      const previous = rows.get(key);
      if (!previous || rank(severity) > rank(previous.severity)) {
        rows.set(key, { id, name, severity, range: via.range, title: via.title, url: /^https:\/\/[^\s()<>]+$/.test(url) ? url : '' });
      }
    }
  }

  const total = Number(report.metadata?.vulnerabilities?.total ?? 0);
  if (rows.size === 0 && (total > 0 || KNOWN.length > 0)) {
    return fail(
      total > 0
        ? `npm audit counts ${total} vulnerable packages but lists no advisories: the report format has changed.`
        : 'npm audit reported no advisories, not even the known ones below. It probably did not check (offline, or another registry). If they really are all fixed, empty KNOWN in .github/scripts/npm-audit-gate.mjs.',
    );
  }

  const known = row => KNOWN.find(k => k.id === row.id && k.package === row.name);
  const sorted = [...rows.values()].sort((a, b) => rank(b.severity) - rank(a.severity) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const statusOf = row => {
    const entry = known(row);
    if (entry && rank(row.severity) <= rank(entry.severity)) return { blocking: false, text: `known: ${entry.reason}` };
    if (entry) return { blocking: true, text: `**re-rated from ${entry.severity}: fails the job**` };
    if (NON_BLOCKING.includes(row.severity)) return { blocking: false, text: 'reported only' };
    return { blocking: true, text: '**new: fails the job**' };
  };

  const table = sorted.map(row => {
    const status = statusOf(row);
    const advisory = row.url ? `[${row.id}](${row.url})` : row.id;
    return { row, status, line: `| ${cell(row.severity)} | \`${cell(row.name)}\` ${cell(row.range)} | ${advisory} ${cell(row.title)} | ${cell(status.text)} |` };
  });
  const header = ['### npm audit', '', '| Severity | Package | Advisory | Status |', '|---|---|---|---|'];
  out.push(...header, ...table.map(t => t.line));

  const summary = [...header, ...table.slice(0, SUMMARY_ROWS).map(t => t.line)];
  if (table.length > SUMMARY_ROWS) summary.push('', `${table.length - SUMMARY_ROWS} more rows are in the job log.`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    try {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary.join('\n') + '\n');
    } catch (error) {
      out.push(`::warning::Could not write the job summary: ${annotation(error.message)}`);
    }
  }

  for (const entry of KNOWN) {
    if (!rows.has(`${entry.id} ${entry.package}`)) {
      out.push(`::notice::${entry.id} in ${entry.package} is no longer reported: remove it from KNOWN in .github/scripts/npm-audit-gate.mjs`);
    }
  }

  const blocking = table.filter(t => t.status.blocking);
  for (const { row } of blocking.slice(0, ANNOTATIONS)) {
    out.push(`::error::${annotation(`${row.severity} advisory ${row.id} in ${row.name} ${row.range ?? ''}: ${cell(row.title)}`)}`);
  }
  if (blocking.length) {
    out.push(
      '',
      `${blocking.length} blocking advisor${blocking.length === 1 ? 'y' : 'ies'}. Update the package (npm update <name>, or an override in app/package.json), or, if it cannot be fixed yet, add it to KNOWN with the reason.`,
    );
    return finish(1);
  }
  return finish(0);
}

try {
  main();
} catch (error) {
  // A field of a type this script did not expect (an object where text belongs, say): refuse the
  // input the way every other unusable input is refused, with exit code 2 and one clean line.
  fail(`Unexpected report content (${error?.name ?? 'Error'}): treated as unusable input.`);
}
