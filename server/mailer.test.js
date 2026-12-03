// @vitest-environment node
const { transportOptions } = require('./lib/mailer');

const env = { SMTP_HOST: 'mail.test', SMTP_USER: 'u', SMTP_PASS: 'p' };

test('465 uses TLS from the start', () => {
  expect(transportOptions({ ...env, SMTP_PORT: '465' })).toMatchObject({ port: 465, secure: true, requireTLS: false });
  expect(transportOptions(env)).toMatchObject({ port: 465, secure: true });
});

test('any other port must upgrade to TLS before sending', () => {
  expect(transportOptions({ ...env, SMTP_PORT: '587' })).toMatchObject({ port: 587, secure: false, requireTLS: true });
});

test('waits long enough for a slow mail server', () => {
  expect(transportOptions(env)).toMatchObject({ connectionTimeout: 45000, greetingTimeout: 45000, socketTimeout: 45000 });
});
