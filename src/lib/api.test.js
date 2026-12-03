import { afterEach, expect, test, vi } from 'vitest';
import { apiGet, apiPost, apiUrl } from './api';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
const reply = (body, status = 200, type = 'application/json') =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(body, { status, headers: { 'Content-Type': type } }))
  );

test('resolves parsed JSON', async () => {
  reply('{"a":1}');
  await expect(apiGet('/api/weather')).resolves.toEqual({ a: 1 });
});

test('rejects the SPA fallback page even with status 200', async () => {
  reply('<!doctype html>', 200, 'text/html');
  await expect(apiGet('/api/weather')).rejects.toThrow();
});

test('rejects an error status', async () => {
  reply('{"error":"x"}', 500);
  await expect(apiGet('/api/weather')).rejects.toThrow();
});

test('posts JSON', async () => {
  reply('{"ok":true}');
  await apiPost('/api/contact', { name: 'a' });
  const [url, init] = fetch.mock.calls[0];
  expect(url).toBe('/api/contact');
  expect(init.method).toBe('POST');
  expect(JSON.parse(init.body)).toEqual({ name: 'a' });
});

test('prefixes a configured API host', () => {
  vi.stubEnv('REACT_APP_API_BASE', 'https://api.example.test/');
  expect(apiUrl('/api/weather')).toBe('https://api.example.test/api/weather');
});

// The public host has no backend: /api answers with the app's HTML, and relay.php serves instead.
const hosts = (relay) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url) =>
      url.startsWith('/relay.php')
        ? relay()
        : new Response('<!doctype html>', { status: 200, headers: { 'Content-Type': 'text/html' } })
    )
  );
const json = (body, status = 200) =>
  new Response(body, { status, headers: { 'Content-Type': 'application/json' } });

test('falls back to the relay when the host has no backend', async () => {
  hosts(() => json('{"cities":[]}'));
  await expect(apiGet('/api/weather')).resolves.toEqual({ cities: [] });
  expect(fetch.mock.calls[1][0]).toBe('/relay.php?path=%2Fweather');
});

test('keeps the query when using the relay', async () => {
  hosts(() => json('{}'));
  await apiGet('/api/tmdb/search/tv?query=a%26b');
  expect(fetch.mock.calls[1][0]).toBe('/relay.php?path=%2Ftmdb%2Fsearch%2Ftv&query=a%26b');
});

test('rejects when the relay fails too', async () => {
  hosts(() => json('{"error":"x"}', 502));
  await expect(apiGet('/api/weather')).rejects.toThrow();
});

test('does not use the relay when the backend answers with an error', async () => {
  reply('{"error":"x"}', 502);
  await expect(apiGet('/api/weather')).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('sends the contact form through the relay when the host has no backend', async () => {
  hosts(() => json('{"ok":true}'));
  await expect(apiPost('/api/contact', { name: 'a' })).resolves.toEqual({ ok: true });
  const [url, init] = fetch.mock.calls[1];
  expect(url).toBe('/relay.php?path=%2Fcontact');
  expect(init.method).toBe('POST');
  expect(JSON.parse(init.body)).toEqual({ name: 'a' });
});

test('does not send a message twice when the backend answers with an error', async () => {
  reply('{"error":"x"}', 500);
  await expect(apiPost('/api/contact', {})).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(1);
});

// A gateway error page means the backend may still be sending; retrying could send it twice.
test.each([502, 504])('does not retry the contact form after a %i gateway page', async (status) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('<html>', { status, headers: { 'Content-Type': 'text/html' } }))
  );
  await expect(apiPost('/api/contact', {})).rejects.toMatchObject({ status });
  expect(fetch).toHaveBeenCalledTimes(1);
});
