// Reads an ESLint JSON report (path in argv[2]) and fails when it has more errors than
// MAX_ERRORS, or when any file could not be parsed. app/ had 94 lint errors when CI was added,
// so `npm run lint` cannot simply be required to pass; this keeps the count from growing.
// Warnings are counted but never fail.
//
// Exit codes: 0 pass, 1 too many errors or a parse error, 2 bad input or configuration.
//
// When you fix errors, lower MAX_ERRORS in .github/workflows/app-ci.yml to the new count.

import { appendFileSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';

const out = [];
const ERROR_LIST = 500; // errors printed in full when the job fails; the count covers all of them

function finish(code) {
  // process.exitCode, not process.exit(): exiting straight after a large write to a pipe drops
  // the rest of the output on Linux.
  process.stdout.write(out.join('\n') + '\n');
  process.exitCode = code;
}
function fail(message) {
  out.push(`::error::${annotation(message)}`);
  finish(2);
}
function annotation(text) {
  return String(text ?? '').replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}
// One line per message: a newline inside an ESLint message must not start a new log line.
const oneLine = text => String(text ?? '').replace(/\s+/g, ' ').trim();

function main() {
  if (!/^\d{1,9}$/.test(process.env.MAX_ERRORS ?? '')) {
    return fail('MAX_ERRORS must be set to a whole number.');
  }
  const max = Number(process.env.MAX_ERRORS);

  let results;
  try {
    results = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  } catch (error) {
    return fail(`Could not read the ESLint report ${process.argv[2] ?? '(no path given)'}: ${error.message}`);
  }
  if (!Array.isArray(results) || !results.every(f => f && typeof f.filePath === 'string' && Array.isArray(f.messages))) {
    return fail('Not an ESLint JSON report (expected an array of { filePath, messages }).');
  }

  // Count from the messages, which is what gets listed; errorCount must agree with them.
  let errors = 0;
  let warnings = 0;
  const byRule = new Map();
  const errorLines = [];
  const parseErrors = [];
  for (const file of results) {
    const path = oneLine(relative(process.cwd(), file.filePath));
    const fileErrors = file.messages.filter(m => m?.severity === 2);
    if (typeof file.errorCount === 'number' && file.errorCount !== fileErrors.length) {
      return fail(`${path}: errorCount is ${file.errorCount} but ${fileErrors.length} messages are errors. The report is inconsistent.`);
    }
    errors += fileErrors.length;
    warnings += file.messages.filter(m => m?.severity === 1).length;
    for (const m of fileErrors) {
      const rule = m.fatal ? 'parse error' : oneLine(m.ruleId ?? '(no rule)');
      byRule.set(rule, (byRule.get(rule) ?? 0) + 1);
      const line = `- ${path}:${oneLine(m.line ?? '?')}:${oneLine(m.column ?? '?')} ${rule}: ${oneLine(m.message)}`;
      errorLines.push(line);
      if (m.fatal) parseErrors.push(line);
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
  out.push(...summary);
  if (process.env.GITHUB_STEP_SUMMARY) {
    try {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary.join('\n') + '\n');
    } catch (error) {
      out.push(`::warning::Could not write the job summary: ${annotation(error.message)}`);
    }
  }

  // A file that does not parse reports one error instead of all of its real ones, which would
  // lower the count: never accept it.
  if (parseErrors.length) {
    out.push('', 'Files ESLint could not parse:', ...parseErrors);
    out.push(`::error::${parseErrors.length} file(s) could not be parsed, which hides their other errors. Fix the syntax.`);
    return finish(1);
  }
  if (errors > max) {
    out.push('', `All errors${errorLines.length > ERROR_LIST ? ` (first ${ERROR_LIST})` : ''}:`, ...errorLines.slice(0, ERROR_LIST));
    out.push(`::error::ESLint reports ${errors} errors, more than the limit of ${max}. Fix the new ones (the list is above).`);
    return finish(1);
  }
  if (errors < max) {
    out.push(`::notice::ESLint reports ${errors} errors, fewer than the limit of ${max}: lower MAX_ERRORS in .github/workflows/app-ci.yml to ${errors}.`);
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
