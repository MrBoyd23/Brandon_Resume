// @vitest-environment node
import { createRequire } from 'module';
import { smoke } from './server-smoke.mjs';

const { startApp, FULL_ENV } = createRequire(import.meta.url)('../../server/test-helpers');
let ctx;
afterEach(async () => { await ctx?.close(); ctx = null; });

test('a fully configured server passes every probe', async () => {
  ctx = await startApp();
  expect((await smoke(ctx.base)).map(r => r.status)).toEqual(['pass', 'pass', 'pass']);
});

test('a server missing settings fails the readiness probe', async () => {
  ctx = await startApp({ env: { ...FULL_ENV, SMTP_PASS: '' } });
  const failed = (await smoke(ctx.base)).filter(r => r.status === 'fail');
  expect(failed.map(r => r.check)).toEqual(['health-ready']);
});

test('an unreachable server fails rather than throwing', async () => {
  expect((await smoke('http://127.0.0.1:1')).every(r => r.status === 'fail')).toBe(true);
});
