import { afterEach, expect, test, vi } from 'vitest';
import { apiGet, apiPost, apiUrl } from './api';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const reply = (body, status = 200, type = 'application/json') =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status, headers: { 'Content-Type': type } })));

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
