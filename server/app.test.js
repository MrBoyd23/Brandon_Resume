// @vitest-environment node
const { startApp, FULL_ENV } = require('./test-helpers');

let ctx;
afterEach(async () => { await ctx?.close(); ctx = null; });
const get = (path, init = {}) => fetch(ctx.base + path, { redirect: 'manual', ...init });

test.each(['/health/live', '/api/health/live'])('%s reports ok', async path => {
  ctx = await startApp();
  const res = await get(path);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ status: 'ok' });
});

test('ready is 200 with a full environment', async () => {
  ctx = await startApp();
  const res = await get('/api/health/ready');
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ status: 'ready' });
});

test('ready is 503 and names the missing variables only', async () => {
  ctx = await startApp({ env: { ...FULL_ENV, SMTP_PASS: '', QR_IP_SALT: undefined } });
  const res = await get('/health/ready');
  expect(res.status).toBe(503);
  const body = await res.json();
  expect(body.status).toBe('not_ready');
  expect(body.missing.sort()).toEqual(['QR_IP_SALT', 'SMTP_PASS']);
});

test('a known QR slug redirects and records one scan', async () => {
  ctx = await startApp();
  const res = await get('/q/card');
  expect(res.status).toBe(302);
  expect(res.headers.get('location')).toBe('https://resume.brandonaboyd.com/');
  expect(ctx.db.prepare('SELECT COUNT(*) AS n FROM qr_scan').get().n).toBe(1);
});

test('an unknown QR slug is 404', async () => {
  ctx = await startApp();
  expect((await get('/q/nope')).status).toBe(404);
});

test('stats require the bearer token', async () => {
  ctx = await startApp();
  expect((await get('/api/qr/stats')).status).toBe(401);
  const ok = await get('/api/qr/stats', { headers: { Authorization: 'Bearer stats-token-123456' } });
  expect(ok.status).toBe(200);
});

test('stats stay closed when no token is configured', async () => {
  ctx = await startApp({ env: { ...FULL_ENV, QR_STATS_TOKEN: undefined } });
  const res = await get('/api/qr/stats', { headers: { Authorization: 'Bearer ' } });
  expect(res.status).toBe(401);
});

test('a safe request id is echoed and an unsafe one replaced', async () => {
  ctx = await startApp();
  const good = await get('/health/live', { headers: { 'X-Request-Id': 'abc-123' } });
  expect(good.headers.get('x-request-id')).toBe('abc-123');
  const bad = await get('/health/live', { headers: { 'X-Request-Id': 'a b<script>' } });
  expect(bad.headers.get('x-request-id')).toMatch(/^[\w-]{1,64}$/);
});

test('the old resume PDF route is gone', async () => {
  ctx = await startApp();
  expect((await get('/api/resume')).status).toBe(404);
});
