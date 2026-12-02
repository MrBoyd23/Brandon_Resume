// @vitest-environment node
const { startApp, FULL_ENV } = require('./test-helpers');

let ctx;
afterEach(async () => { await ctx?.close(); ctx = null; });
const env = { ...FULL_ENV, ALLOWED_ORIGINS: 'https://resume.example.test, https://other.test' };
const call = (origin, method = 'GET') => fetch(`${ctx.base}/api/health/live`, { method, headers: { Origin: origin } });

test('a listed origin may read the API', async () => {
  ctx = await startApp({ env });
  const res = await call('https://resume.example.test');
  expect(res.headers.get('access-control-allow-origin')).toBe('https://resume.example.test');
  expect(res.headers.get('vary')).toMatch(/origin/i);
});

test('preflight is answered for a listed origin', async () => {
  ctx = await startApp({ env });
  const res = await call('https://other.test', 'OPTIONS');
  expect(res.status).toBe(204);
  expect(res.headers.get('access-control-allow-headers')).toMatch(/content-type/i);
});

test.each([['an unlisted origin', env], ['no allowlist', FULL_ENV]])('%s gets no CORS header', async (_n, e) => {
  ctx = await startApp({ env: e });
  expect((await call('https://evil.test')).headers.get('access-control-allow-origin')).toBeNull();
});
