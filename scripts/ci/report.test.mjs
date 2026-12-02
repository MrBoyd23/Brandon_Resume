// @vitest-environment node
import { formatLine } from './report.mjs';

test('a result is one JSON line with the standard fields', () => {
  const line = formatLine({ check: 'x', status: 'fail', detail: 'why' });
  expect(line).not.toContain('\n');
  expect(JSON.parse(line)).toMatchObject({ level: 'error', service: 'resume', check: 'x', status: 'fail', detail: 'why' });
  expect(JSON.parse(line).timestamp).toMatch(/^\d{4}-/);
});
