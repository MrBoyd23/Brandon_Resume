// @vitest-environment node
import { compare } from './lint-ratchet.mjs';

const base = { css: 40, format: 74 };

test('equal or lower counts pass', () => {
  expect(compare(base, { css: 40, format: 70 }).every(r => r.status === 'pass')).toBe(true);
});

test.each([{ css: 41, format: 74 }, { css: 40, format: 75 }])('a higher count fails: %o', now => {
  expect(compare(base, now).filter(r => r.status === 'fail')).toHaveLength(1);
});

test('a count that could not be measured fails', () => {
  expect(compare(base, { css: undefined, format: 74 })[0].status).toBe('fail');
});
