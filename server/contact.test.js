// @vitest-environment node
const { startApp, FULL_ENV } = require('./test-helpers');

let ctx;
afterEach(async () => { await ctx?.close(); ctx = null; });

const VALID = {
  name: 'Ada', email: 'ada@example.com', phone: '', subject: 'Hello',
  message: 'A message', inquiryType: 'Technical', captchaToken: 'token',
};

async function start({ captcha = { success: true }, captchaStatus = 200, sendMail, env } = {}) {
  const sent = [];
  const calls = [];
  ctx = await startApp({
    ...(env ? { env } : {}),
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify(captcha), { status: captchaStatus });
    },
    sendMail: sendMail || (async mail => { sent.push(mail); }),
  });
  return { sent, calls };
}

const post = body => fetch(`${ctx.base}/api/contact`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

test('a valid message is verified and mailed once', async () => {
  const { sent, calls } = await start();
  const res = await post(VALID);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
  expect(sent).toHaveLength(1);
  expect(sent[0].to).toBe(FULL_ENV.CONTACT_RECIPIENT);
  expect(sent[0].replyTo).toBe('ada@example.com');
  expect(calls[0].url).toBe('https://www.google.com/recaptcha/api/siteverify');
  expect(calls[0].init.body.get('response')).toBe('token');
});

test.each([
  ['missing name', { name: '' }],
  ['long name', { name: 'a'.repeat(101) }],
  ['bad email', { email: 'nope' }],
  ['long phone', { phone: '1'.repeat(31) }],
  ['long subject', { subject: 's'.repeat(151) }],
  ['empty message', { message: '' }],
  ['long message', { message: 'm'.repeat(1201) }],
  ['unknown inquiry type', { inquiryType: 'Spam' }],
  ['non-string field', { name: ['a'] }],
  ['missing captcha token', { captchaToken: '' }],
  ['header injection in name', { name: 'a\r\nBcc: x@y.z' }],
  ['header injection in subject', { subject: 'a\nBcc: x@y.z' }],
  ['header injection in email', { email: 'a@b.co\r\nBcc: x@y.z' }],
])('%s is rejected without sending', async (_name, change) => {
  const { sent } = await start();
  expect((await post({ ...VALID, ...change })).status).toBe(400);
  expect(sent).toHaveLength(0);
});

test('a multi-line message is allowed', async () => {
  const { sent } = await start();
  expect((await post({ ...VALID, message: 'one\ntwo' })).status).toBe(200);
  expect(sent).toHaveLength(1);
});

test('a failed captcha sends nothing', async () => {
  const { sent } = await start({ captcha: { success: false } });
  expect((await post(VALID)).status).toBe(400);
  expect(sent).toHaveLength(0);
});

test('a captcha service error is 502 and sends nothing', async () => {
  const { sent } = await start({ captchaStatus: 500 });
  expect((await post(VALID)).status).toBe(502);
  expect(sent).toHaveLength(0);
});

test('a mail failure is reported, not hidden', async () => {
  const env = { ...FULL_ENV, DATATRACKER_URL: 'http://dt.test/api/ingest', DATATRACKER_TOKEN: 'dt-token' };
  const { calls } = await start({ env, sendMail: async () => { throw new Error('smtp down'); } });
  const res = await post(VALID);
  expect(res.status).toBe(500);
  expect((await res.json()).ok).toBeUndefined();
  expect(calls.some(c => c.url === env.DATATRACKER_URL)).toBe(true);
});

test('missing mail settings give 503', async () => {
  await start({ env: { ...FULL_ENV, SMTP_PASS: '' } });
  expect((await post(VALID)).status).toBe(503);
});

test('the sixth message in an hour is limited', async () => {
  await start();
  for (let i = 0; i < 5; i += 1) expect((await post(VALID)).status).toBe(200);
  expect((await post(VALID)).status).toBe(429);
});

test('malformed JSON is 400', async () => {
  await start();
  const res = await fetch(`${ctx.base}/api/contact`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' });
  expect(res.status).toBe(400);
});

test('a mail timeout says so and is logged', async () => {
  await start({ sendMail: async () => { throw Object.assign(new Error('Greeting never received'), { code: 'ETIMEDOUT' }); } });
  const res = await post(VALID);
  expect(res.status).toBe(504);
  expect((await res.json()).error).toMatch(/took too long/i);
  expect(ctx.lines.some(l => l.level === 'error' && l.message === 'Sending contact mail timed out')).toBe(true);
});
