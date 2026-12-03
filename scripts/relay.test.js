// @vitest-environment node
// public/relay.php under PHP's built-in server, with the upstream calls and secrets file replaced.
import { spawn } from 'child_process';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-'));
const calls = path.join(dir, 'calls.log');
const secrets = path.join(dir, 'resume-secrets.php');
const KEY = 'test-weather-key';
const TOKEN = 'test-tmdb-token';
const writeSecrets = (weather, token) =>
  fs.writeFileSync(secrets, `<?php return ['WEATHER_API_KEY' => '${weather}', 'TMDB_ACCESS_TOKEN' => '${token}'];`);

fs.writeFileSync(path.join(dir, 'stub.php'), `<?php
function relay_secrets_path() { return '${secrets}'; }
function relay_fetch($url, $headers, $timeout) {
    file_put_contents('${calls}', json_encode([$url, $headers]) . "\\n", FILE_APPEND);
    if (strpos($url, 'query=boom') !== false) { return [500, 'upstream said ' . $url]; }
    if (strpos($url, 'visualcrossing') !== false) { return [200, '{"timezone":"America/Phoenix","days":[{"temp":70,"icon":"rain","extra":1}]}']; }
    return [200, '{"results":[]}'];
}
`);

let server;
let base;
let log = '';
const freePort = () => new Promise(resolve => {
  const probe = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});

beforeAll(async () => {
  writeSecrets(KEY, TOKEN);
  const port = await freePort();
  base = `http://127.0.0.1:${port}/relay.php`;
  server = spawn('php', ['-d', `auto_prepend_file=${path.join(dir, 'stub.php')}`, '-S', `127.0.0.1:${port}`, '-t', path.join(root, 'public')]);
  server.stderr.on('data', chunk => { log += chunk; });
  await new Promise((resolve, reject) => {
    server.on('error', () => reject(new Error('PHP is required for the relay tests')));
    server.stderr.once('data', resolve);
  });
});
afterAll(() => { server?.kill(); fs.rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => {
  fs.rmSync(calls, { force: true });
  fs.rmSync(path.join(dir, 'resume-relay-cache'), { recursive: true, force: true });
  writeSecrets(KEY, TOKEN);
});

const get = async (query, init) => {
  const res = await fetch(`${base}?${query}`, init);
  return { status: res.status, type: res.headers.get('content-type'), body: await res.text() };
};
const upstream = () => (fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse) : []);

test('health is ready when the secrets file is complete', async () => {
  expect(await get('path=/health')).toMatchObject({ status: 200, body: '{"status":"ready"}' });
});

test.each([[KEY, ''], ['', TOKEN]])('health is not ready with a missing value', async (weather, token) => {
  writeSecrets(weather, token);
  expect(await get('path=/health')).toMatchObject({ status: 503, body: '{"status":"not_ready"}' });
});

test('answers 503 when the secrets file is absent', async () => {
  fs.rmSync(secrets);
  expect((await get('path=/weather')).status).toBe(503);
  expect(upstream()).toEqual([]);
});

// A hand-made key file can be wrong; PHP would print a file with no opening tag straight to the visitor.
test.each([
  ['has no opening tag', `return ['WEATHER_API_KEY' => '${KEY}'];`],
  ['does not parse', `<?php return ['WEATHER_API_KEY' => '${KEY}'`],
  ['prints text first', `${KEY}<?php return [];`],
])('reveals nothing when the secrets file %s', async (_, content) => {
  fs.writeFileSync(secrets, content);
  for (const route of ['/health', '/weather']) {
    const res = await get(`path=${route}`);
    expect(res.status).toBe(503);
    expect(res.type).toContain('application/json');
    expect(res.body).not.toContain(KEY);
  }
});

test('returns weather in the backend shape and keeps the key out of the reply', async () => {
  const res = await get('path=/weather');
  const { cities } = JSON.parse(res.body);
  expect(cities).toHaveLength(5);
  expect(cities[0]).toEqual({ display: 'Phoenix', state: 'AZ', timezone: 'America/Phoenix', temp: 70, icon: 'rain' });
  expect(res.body).not.toContain(KEY);
  expect(upstream()[0][0]).toContain(`key=${KEY}`);
});

test.each([
  ['/tmdb/movie/top_rated', '/movie/top_rated'],
  ['/tmdb/tv/top_rated', '/tv/top_rated'],
  ['/tmdb/person/popular', '/person/popular'],
  ['/tmdb/movie/42', '/movie/42?append_to_response=release_dates%2Ccredits'],
  ['/tmdb/tv/42', '/tv/42?append_to_response=content_ratings%2Ccredits'],
  ['/tmdb/person/42/combined_credits', '/person/42/combined_credits'],
])('allows %s', async (route, expected) => {
  expect((await get(`path=${route}`)).status).toBe(200);
  const [[url, headers]] = upstream();
  expect(url).toBe(`https://api.themoviedb.org/3${expected}`);
  expect(headers).toContain(`Authorization: Bearer ${TOKEN}`);
});

test('encodes the search text so it cannot change the upstream request', async () => {
  await get('path=/tmdb/search/movie&query=a%26page%3D9');
  expect(upstream()[0][0]).toBe('https://api.themoviedb.org/3/search/movie?query=a%26page%3D9');
});

test.each([
  'path=/tmdb/account', 'path=/tmdb/movie/42/../../account', 'path=/tmdb/movie/abc', 'path=/tmdb/movie/12345678901',
  'path=/tmdb/movie/42%0A', 'path=/tmdb/search/movie', `path=/tmdb/search/movie&query=${'a'.repeat(101)}`,
  'path=/tmdb/search/movie&query[]=a', 'path[]=/weather', '',
])('refuses %s without calling upstream', async query => {
  expect([400, 404]).toContain((await get(query)).status);
  expect(upstream()).toEqual([]);
});

test('allows GET only', async () => {
  expect((await get('path=/weather', { method: 'POST' })).status).toBe(405);
});

test('caches a successful answer', async () => {
  await get('path=/tmdb/tv/top_rated');
  await get('path=/tmdb/tv/top_rated');
  expect(upstream()).toHaveLength(1);
});

test('hides upstream failures, logs no secret and backs off', async () => {
  const first = await get('path=/tmdb/search/tv&query=boom');
  const second = await get('path=/tmdb/search/tv&query=boom');
  expect([first.status, second.status]).toEqual([502, 502]);
  expect(JSON.parse(first.body)).toMatchObject({ error: 'Upstream service unavailable' });
  expect(first.body).not.toMatch(/themoviedb|token/);
  expect(upstream()).toHaveLength(1);
  expect(log).toContain('resume-relay');
  expect(log).not.toContain(TOKEN);
});

test('limits how often weather can be asked for', async () => {
  const statuses = [];
  for (let i = 0; i < 61; i += 1) statuses.push((await get('path=/weather')).status);
  expect(statuses[59]).toBe(200);
  expect(statuses[60]).toBe(429);
});

test('the template holds no values', () => {
  const template = fs.readFileSync(path.join(root, 'public/resume-secrets.example.php'), 'utf8');
  expect(template).toMatch(/'WEATHER_API_KEY' => ''/);
  expect(template).toMatch(/'TMDB_ACCESS_TOKEN' => ''/);
});
