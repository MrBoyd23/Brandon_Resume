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
const MAIL = {
  RECAPTCHA_SECRET_KEY: 'test-captcha-secret', SMTP_HOST: 'mail.example.test', SMTP_PORT: '465',
  SMTP_USER: 'site@example.test', SMTP_PASS: 'test-mail-password', CONTACT_RECIPIENT: 'owner@example.test',
};
const mailLog = path.join(dir, 'mail.log');
const writeSecrets = (weather, token, mail = MAIL) => {
  const entries = Object.entries({ WEATHER_API_KEY: weather, TMDB_ACCESS_TOKEN: token, ...mail });
  fs.writeFileSync(secrets, `<?php return [${entries.map(([k, v]) => `'${k}' => '${v}'`).join(', ')}];`);
};

fs.writeFileSync(path.join(dir, 'stub.php'), `<?php
function relay_secrets_path() { return '${secrets}'; }
function relay_fetch($url, $headers, $timeout) {
    file_put_contents('${calls}', json_encode([$url, $headers]) . "\\n", FILE_APPEND);
    if (strpos($url, 'query=boom') !== false) { return [500, 'upstream said ' . $url]; }
    if (strpos($url, 'visualcrossing') !== false) { return [200, '{"timezone":"America/Phoenix","days":[{"temp":70,"icon":"rain","extra":1}]}']; }
    return [200, '{"results":[]}'];
}
function relay_verify_captcha($secret, $token) {
    if ($token === 'down') { return [0, '']; }
    return [200, json_encode(['success' => $token === 'good' && $secret === 'test-captcha-secret'])];
}
function relay_send_mail($config, $message) {
    if (strpos($message, 'Subject: ') === false) { return 'no subject'; }
    file_put_contents('${mailLog}', json_encode([$config['CONTACT_RECIPIENT'], $message]) . "\\n", FILE_APPEND);
    if (strpos($config['SMTP_USER'], 'slow') === 0) { return 'smtp error 28'; }
    return strpos($config['SMTP_USER'], 'broken') === 0 ? 'smtp status 535' : null;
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
  fs.rmSync(mailLog, { force: true });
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

test.each([
  ['key_file_not_found', () => fs.rmSync(secrets)],
  ['key_file_does_not_load', () => fs.writeFileSync(secrets, '<?php return [')],
  ['key_file_incomplete', () => writeSecrets(KEY, TOKEN, {})],
])('health names the problem %s without paths or values', async (reason, arrange) => {
  arrange();
  const res = await get('path=/health');
  expect(res.status).toBe(503);
  expect(JSON.parse(res.body)).toMatchObject({ status: 'not_ready', reason });
  expect(res.body).not.toMatch(new RegExp(`${KEY}|${TOKEN}|resume-secrets|/`));
});

test.each([[KEY, ''], ['', TOKEN]])('health is not ready with a missing value', async (weather, token) => {
  writeSecrets(weather, token);
  expect((await get('path=/health')).status).toBe(503);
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
  for (const name of ['WEATHER_API_KEY', 'TMDB_ACCESS_TOKEN', 'RECAPTCHA_SECRET_KEY', 'SMTP_PASS', 'CONTACT_RECIPIENT']) {
    expect(template).toMatch(new RegExp(`'${name}' => ''`));
  }
});

const form = {
  name: 'Ada Lovelace', email: 'ada@example.com', phone: '', subject: 'Hello', message: 'Line one\n.\nLine three',
  inquiryType: 'General Request', captchaToken: 'good',
};
const post = (body, type = 'application/json') =>
  get('path=/contact', { method: 'POST', headers: { 'Content-Type': type }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const mails = () => (fs.existsSync(mailLog) ? fs.readFileSync(mailLog, 'utf8').trim().split('\n').map(JSON.parse) : []);
const decoded = message => Buffer.from(message.split('\r\n\r\n')[1], 'base64').toString();

test('sends the contact mail after the captcha passes', async () => {
  expect(await post(form)).toMatchObject({ status: 200, body: '{"ok":true}' });
  const [[to, message]] = mails();
  expect(to).toBe('owner@example.test');
  const [head] = message.split('\r\n\r\n');
  expect(head).toContain('From: "Contact Form" <site@example.test>');
  expect(head).toContain('Reply-To: <ada@example.com>');
  expect(decoded(message)).toContain('Name: Ada Lovelace');
  expect(decoded(message)).toContain('Line one\n.\nLine three');
});

test.each([
  { name: '' }, { name: 'a\r\nBcc: x@example.com' }, { subject: 'a\nb' }, { email: 'a@b' }, { email: 'a@b.co>,x@y.co' },
  { message: 'm'.repeat(1201) }, { inquiryType: 'Spam' }, { captchaToken: '' }, { name: ['a'] },
])('refuses an invalid form: %j', async change => {
  expect((await post({ ...form, ...change })).status).toBe(400);
  expect(mails()).toEqual([]);
});

test('a name cannot add mail headers', async () => {
  await post({ ...form, name: 'Zoë "the" <x@y.co>' });
  const [head] = mails()[0][1].split('\r\n\r\n');
  expect(head).not.toContain('x@y.co');
});

test('refuses a failed captcha', async () => {
  expect((await post({ ...form, captchaToken: 'bad' })).status).toBe(400);
  expect(mails()).toEqual([]);
});

test('reports an unreachable captcha service', async () => {
  expect((await post({ ...form, captchaToken: 'down' })).status).toBe(502);
  expect(mails()).toEqual([]);
});

test('reports a failed send and logs no secret or message', async () => {
  writeSecrets(KEY, TOKEN, { ...MAIL, SMTP_USER: 'broken@example.test' });
  expect((await post(form)).status).toBe(500);
  expect(log).toContain('smtp status 535');
  expect(log).not.toMatch(/test-mail-password|test-captcha-secret|Ada Lovelace/);
});

test('says so when the mail server is too slow', async () => {
  writeSecrets(KEY, TOKEN, { ...MAIL, SMTP_USER: 'slow@example.test' });
  const res = await post(form);
  expect(res.status).toBe(504);
  expect(JSON.parse(res.body).error).toMatch(/took too long/i);
  expect(log).toContain('smtp error 28');
});

test('is unavailable until the mail settings are filled in', async () => {
  writeSecrets(KEY, TOKEN, {});
  expect((await post(form)).status).toBe(503);
});

test.each([['text/plain'], ['application/x-www-form-urlencoded']])('refuses a %s post, which another site could forge', async type => {
  expect((await post(form, type)).status).toBe(415);
  expect(mails()).toEqual([]);
});

test('refuses an oversized body and reading the contact route', async () => {
  expect((await post(`{"x":"${'a'.repeat(20000)}"}`)).status).toBe(413);
  expect((await get('path=/contact')).status).toBe(405);
});

test('limits how much mail one address can send', async () => {
  const statuses = [];
  for (let i = 0; i < 6; i += 1) statuses.push((await post(form)).status);
  expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
});

test('failed attempts do not use up the mail allowance', async () => {
  for (let i = 0; i < 8; i += 1) await post({ ...form, captchaToken: 'bad' });
  expect((await post(form)).status).toBe(200);
});
