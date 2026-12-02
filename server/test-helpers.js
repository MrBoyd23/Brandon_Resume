const { createApp } = require('./app');
const { openDb } = require('./routes/qr');

const FULL_ENV = {
  QR_IP_SALT: 'test-salt', QR_STATS_TOKEN: 'stats-token-123456',
  WEATHER_API_KEY: 'weather-secret-key', TMDB_ACCESS_TOKEN: 'tmdb-secret-token',
  RECAPTCHA_SECRET_KEY: 'captcha-secret', SMTP_HOST: 'smtp.test', SMTP_PORT: '465',
  SMTP_USER: 'sender@test.dev', SMTP_PASS: 'smtp-secret', CONTACT_RECIPIENT: 'me@test.dev',
};

async function startApp(overrides = {}) {
  const lines = [];
  const db = openDb(':memory:');
  const app = createApp({
    env: FULL_ENV,
    db,
    fetchImpl: async () => { throw new Error('unexpected fetch'); },
    sendMail: async () => { throw new Error('unexpected mail'); },
    log: (level, message, fields) => lines.push({ level, message, ...fields }),
    ...overrides,
  });
  const server = await new Promise(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, db, lines, close: () => new Promise(r => server.close(r)) };
}

module.exports = { startApp, FULL_ENV };
