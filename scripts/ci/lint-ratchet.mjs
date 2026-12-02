// Fails when CSS lint errors or unformatted files rise above the recorded baseline.
// Lower the numbers in .github/lint-baseline.json whenever the debt shrinks.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { finish, isMain, result } from './report.mjs';

export function compare(baseline, actual) {
  return ['css', 'format'].map(key => {
    const now = actual[key];
    const ok = Number.isInteger(now) && now <= baseline[key];
    return result(`lint-${key}`, ok, `now ${now ?? 'unmeasured'}, baseline ${baseline[key]}`);
  });
}

function run(args) {
  return spawnSync('npx', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
}

function countCss() {
  const out = run(['stylelint', 'src/**/*.css', '--formatter', 'json']);
  const text = `${out.stdout}${out.stderr}`;
  const start = text.indexOf('[{');
  if (start < 0) throw new Error(`stylelint gave no report (exit ${out.status}): ${text.slice(0, 300)}`);
  return JSON.parse(text.slice(start)).reduce((sum, file) => sum + file.warnings.length, 0);
}

function countFormat() {
  const out = run(['prettier', '--list-different', 'src/**/*.{js,jsx,css,json}']);
  // 0 = all formatted, 1 = some differ; anything else is a Prettier failure.
  if (out.status !== 0 && out.status !== 1) throw new Error(`prettier failed: ${out.stderr.slice(0, 300)}`);
  return out.stdout.split('\n').filter(Boolean).length;
}

if (isMain(import.meta.url)) {
  try {
    const baseline = JSON.parse(fs.readFileSync('.github/lint-baseline.json', 'utf8'));
    finish('Lint ratchet', compare(baseline, { css: countCss(), format: countFormat() }));
  } catch (err) {
    finish('Lint ratchet', [result('lint', false, `${err.name}: ${err.stack}`)]);
  }
}
