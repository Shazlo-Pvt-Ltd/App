// Reads an ESLint JSON report (path in argv[2]) and fails when it has more errors than
// MAX_ERRORS. app/ had 94 lint errors when CI was added, so `npm run lint` cannot simply be
// required to pass; this keeps the count from growing. Warnings are counted but never fail.
//
// When you fix errors, lower MAX_ERRORS in .github/workflows/app-ci.yml to the new count.

import { appendFileSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';

if (!/^\d+$/.test(process.env.MAX_ERRORS ?? '')) {
  console.error('MAX_ERRORS must be set to a whole number');
  process.exit(2);
}
const max = Number(process.env.MAX_ERRORS);
const results = JSON.parse(readFileSync(process.argv[2], 'utf8'));

let errors = 0;
let warnings = 0;
const byRule = new Map();
const errorLines = [];
for (const file of results) {
  errors += file.errorCount;
  warnings += file.warningCount;
  for (const m of file.messages) {
    if (m.severity !== 2) continue;
    const rule = m.ruleId ?? 'parse error';
    byRule.set(rule, (byRule.get(rule) ?? 0) + 1);
    errorLines.push(`${relative(process.cwd(), file.filePath)}:${m.line}:${m.column} ${rule}: ${m.message}`);
  }
}

const summary = [
  '### ESLint',
  '',
  `${errors} errors (limit ${max}), ${warnings} warnings.`,
  '',
  '| Rule | Errors |',
  '|---|---|',
  ...[...byRule].sort((a, b) => b[1] - a[1]).map(([rule, n]) => `| \`${rule}\` | ${n} |`),
];
console.log(summary.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary.join('\n') + '\n');

if (errors > max) {
  console.log('\nAll errors:\n' + errorLines.join('\n'));
  console.log(`::error::ESLint reports ${errors} errors, more than the limit of ${max}. Fix the new ones (the full list is above).`);
  process.exit(1);
}
if (errors < max) {
  console.log(`::notice::ESLint reports ${errors} errors, fewer than the limit of ${max}: lower MAX_ERRORS in .github/workflows/app-ci.yml to ${errors}.`);
}
