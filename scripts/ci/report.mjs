// Shared result logging for the CI checks: one JSON line per check, plus the run summary.
import fs from 'node:fs';

export function formatLine({ check, status, detail = '' }) {
  return JSON.stringify({
    timestamp: new Date().toISOString(),
    level: status === 'fail' ? 'error' : 'info',
    service: 'resume',
    check,
    status,
    detail,
  });
}

/** Prints every result, writes the GitHub step summary and sets a failing exit code. */
export function finish(title, results) {
  for (const result of results) {
    (result.status === 'fail' ? process.stderr : process.stdout).write(`${formatLine(result)}\n`);
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    const rows = results.map(r => `| ${r.check} | ${r.status} | ${String(r.detail).replace(/\|/g, '/')} |`);
    fs.appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `## ${title}\n\n| Check | Status | Detail |\n|---|---|---|\n${rows.join('\n')}\n`
    );
  }
  if (!results.length || results.some(r => r.status === 'fail')) process.exitCode = 1;
}

export const result = (check, ok, detail = '') => ({ check, status: ok ? 'pass' : 'fail', detail });

export function isMain(url) {
  return process.argv[1] && url.endsWith(process.argv[1].replace(/\\/g, '/'));
}
