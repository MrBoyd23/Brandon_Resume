// Starts the backend with dummy settings and probes it the way production will be probed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { finish, isMain, result } from './report.mjs';

async function probe(check, url, expectation) {
  try {
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(5000) });
    const body = await res.text();
    return result(check, expectation(res, body), `HTTP ${res.status} ${body.slice(0, 120)}`);
  } catch (err) {
    return result(check, false, `${err.name}: ${err.cause?.code || err.message}`);
  }
}

const jsonStatus = value => (res, body) =>
  res.status === 200 && (res.headers.get('content-type') || '').includes('json') && body.includes(`"status":"${value}"`);

export function smoke(base) {
  return Promise.all([
    probe('health-live', `${base}/api/health/live`, jsonStatus('ok')),
    probe('health-ready', `${base}/api/health/ready`, jsonStatus('ready')),
    probe('qr-redirect', `${base}/q/card`, res => res.status === 302),
  ]);
}

async function main() {
  const { REQUIRED_ENV } = createRequire(import.meta.url)('../../server/app');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'resume-smoke-'));
  const port = 5400 + Math.floor(Math.random() * 500);
  const env = {
    PATH: process.env.PATH,
    SERVER_PORT: String(port),
    QR_DB_PATH: path.join(dir, 'qr.db'),
    ...Object.fromEntries(REQUIRED_ENV.map(name => [name, 'ci-dummy-value'])),
  };
  let output = '';
  const server = spawn(process.execPath, ['server/server.js'], { env });
  server.stdout.on('data', d => (output += d));
  server.stderr.on('data', d => (output += d));
  const base = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; i < 50 && server.exitCode === null && !output.includes('listening'); i += 1) {
      await new Promise(r => setTimeout(r, 200));
    }
    const results = await smoke(base);
    if (results.some(r => r.status === 'fail')) results.push(result('server-output', false, output.slice(-1500)));
    finish('Server smoke test', results);
  } finally {
    server.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

if (isMain(import.meta.url)) {
  main().catch(err => finish('Server smoke test', [result('server-smoke', false, `${err.name}: ${err.stack}`)]));
}
