// @vitest-environment node
const { startApp, FULL_ENV } = require('./test-helpers');

let ctx;
afterEach(async () => { await ctx?.close(); ctx = null; });

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
function fakeUpstream(reply = () => json({ results: [1] })) {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url: new URL(url), init }); return reply(url); };
  return { calls, fetchImpl };
}
const get = path => fetch(ctx.base + path);

test.each([
  ['/api/tmdb/movie/top_rated', '/3/movie/top_rated', {}],
  ['/api/tmdb/tv/top_rated', '/3/tv/top_rated', {}],
  ['/api/tmdb/person/popular', '/3/person/popular', {}],
  ['/api/tmdb/search/movie?query=alien', '/3/search/movie', { query: 'alien' }],
  ['/api/tmdb/search/tv?query=lost', '/3/search/tv', { query: 'lost' }],
  ['/api/tmdb/search/person?query=weaver', '/3/search/person', { query: 'weaver' }],
  ['/api/tmdb/movie/348', '/3/movie/348', { append_to_response: 'release_dates,credits' }],
  ['/api/tmdb/tv/4607', '/3/tv/4607', { append_to_response: 'content_ratings,credits' }],
  ['/api/tmdb/person/10205/combined_credits', '/3/person/10205/combined_credits', {}],
])('%s maps to the expected upstream request', async (route, upstreamPath, params) => {
  const up = fakeUpstream();
  ctx = await startApp({ fetchImpl: up.fetchImpl });
  const res = await get(route);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ results: [1] });
  expect(up.calls[0].url.origin).toBe('https://api.themoviedb.org');
  expect(up.calls[0].url.pathname).toBe(upstreamPath);
  expect(Object.fromEntries(up.calls[0].url.searchParams)).toEqual(params);
  expect(up.calls[0].init.headers.Authorization).toBe(`Bearer ${FULL_ENV.TMDB_ACCESS_TOKEN}`);
});

test('an unlisted TMDB path is 404 and never reaches upstream', async () => {
  const up = fakeUpstream();
  ctx = await startApp({ fetchImpl: up.fetchImpl });
  expect((await get('/api/tmdb/account')).status).toBe(404);
  expect(up.calls).toHaveLength(0);
});

test.each([
  '/api/tmdb/movie/abc', '/api/tmdb/movie/12345678901',
  '/api/tmdb/search/movie', '/api/tmdb/search/movie?query=',
  `/api/tmdb/search/movie?query=${'a'.repeat(101)}`,
  '/api/tmdb/search/movie?query=a&query=b',
])('%s is rejected', async route => {
  const up = fakeUpstream();
  ctx = await startApp({ fetchImpl: up.fetchImpl });
  expect((await get(route)).status).toBe(400);
  expect(up.calls).toHaveLength(0);
});

test('hostile search text stays a single query value', async () => {
  const up = fakeUpstream();
  ctx = await startApp({ fetchImpl: up.fetchImpl });
  await get('/api/tmdb/search/movie?query=a%26api_key%3Dx%23../');
  expect(up.calls[0].url.pathname).toBe('/3/search/movie');
  expect([...up.calls[0].url.searchParams.keys()]).toEqual(['query']);
  expect(up.calls[0].url.searchParams.get('query')).toBe('a&api_key=x#../');
});

test('a repeated request is served from cache', async () => {
  const up = fakeUpstream();
  ctx = await startApp({ fetchImpl: up.fetchImpl });
  await get('/api/tmdb/movie/top_rated');
  await get('/api/tmdb/movie/top_rated');
  expect(up.calls).toHaveLength(1);
});

test.each([
  ['an upstream 500', () => json({ secret: 'x' }, 500)],
  ['a thrown timeout', url => { throw new Error(`timeout fetching ${url}`); }],
])('%s gives 502, is not cached and leaks nothing', async (_name, reply) => {
  const up = fakeUpstream(reply);
  ctx = await startApp({ fetchImpl: up.fetchImpl });
  const res = await get('/api/weather');
  expect(res.status).toBe(502);
  const seen = (await res.text()) + JSON.stringify(ctx.lines);
  expect(seen).not.toContain(FULL_ENV.WEATHER_API_KEY);
  expect(seen).not.toContain('visualcrossing.com');
  const before = up.calls.length;
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 31000 });
  await get('/api/weather');
  vi.useRealTimers();
  expect(up.calls.length).toBeGreaterThan(before);
});

test('weather returns the five cities in order', async () => {
  const up = fakeUpstream(() => json({ timezone: 'tz', days: [{ tempmax: 9, tempmin: 1, temp: 5, conditions: 'Clear', icon: 'clear-day' }] }));
  ctx = await startApp({ fetchImpl: up.fetchImpl });
  const body = await (await get('/api/weather')).json();
  expect(body.cities.map(c => c.display)).toEqual(['Phoenix', 'Los Angeles', 'Houston', 'Chicago', 'New York']);
  expect(body.cities[0]).toEqual({ display: 'Phoenix', state: 'AZ', timezone: 'tz', tempmax: 9, tempmin: 1, temp: 5, conditions: 'Clear', icon: 'clear-day' });
});

test.each([
  ['/api/weather', 'WEATHER_API_KEY'],
  ['/api/tmdb/movie/top_rated', 'TMDB_ACCESS_TOKEN'],
])('%s is 503 without its key', async (route, name) => {
  ctx = await startApp({ env: { ...FULL_ENV, [name]: '' } });
  expect((await get(route)).status).toBe(503);
});

test('the 61st weather call in a window is limited', async () => {
  const up = fakeUpstream(() => json({ days: [{}] }));
  ctx = await startApp({ fetchImpl: up.fetchImpl });
  for (let i = 0; i < 60; i += 1) expect((await get('/api/weather')).status).toBe(200);
  expect((await get('/api/weather')).status).toBe(429);
});

test('a spoofed CF-Connecting-IP does not open a new rate bucket', async () => {
  const up = fakeUpstream(() => json({ days: [{}] }));
  ctx = await startApp({ fetchImpl: up.fetchImpl });
  const call = i => fetch(`${ctx.base}/api/weather`, { headers: { 'CF-Connecting-IP': `203.0.113.${i}` } });
  for (let i = 0; i < 60; i += 1) await call(i);
  expect((await call(99)).status).toBe(429);
});

test('a failing upstream is not retried on every request', async () => {
  const up = fakeUpstream(() => json({}, 429));
  ctx = await startApp({ fetchImpl: up.fetchImpl });
  expect((await get('/api/tmdb/movie/top_rated')).status).toBe(502);
  expect((await get('/api/tmdb/movie/top_rated')).status).toBe(502);
  expect(up.calls).toHaveLength(1);
});

test('simultaneous requests share one upstream call', async () => {
  const up = fakeUpstream(async () => { await new Promise(r => setTimeout(r, 50)); return json({ results: [] }); });
  ctx = await startApp({ fetchImpl: up.fetchImpl });
  await Promise.all([get('/api/tmdb/tv/top_rated'), get('/api/tmdb/tv/top_rated')]);
  expect(up.calls).toHaveLength(1);
});

test('weather cities are requested one at a time', async () => {
  let active = 0;
  let peak = 0;
  const up = fakeUpstream(async () => {
    peak = Math.max(peak, ++active);
    await new Promise(r => setTimeout(r, 10));
    active -= 1;
    return json({ days: [{}] });
  });
  ctx = await startApp({ fetchImpl: up.fetchImpl });
  await get('/api/weather');
  expect(up.calls).toHaveLength(5);
  expect(peak).toBe(1);
});

test('the weather lookup gives up before the web server does', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  let calls = 0;
  const up = fakeUpstream(() => {
    calls += 1;
    vi.setSystemTime(Date.now() + 9000);
    return json({ days: [{}] });
  });
  ctx = await startApp({ fetchImpl: up.fetchImpl });
  const res = await get('/api/weather');
  vi.useRealTimers();
  expect(res.status).toBe(502);
  expect(calls).toBeLessThan(5);
});
