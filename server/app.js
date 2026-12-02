const express = require('express');
const crypto = require('crypto');
const { qrRouter } = require('./routes/qr');
const { proxyRouter } = require('./routes/proxy');
const { contactRouter } = require('./routes/contact');
const { report } = require('./lib/report');

const REQUIRED_ENV = [
  'QR_IP_SALT', 'WEATHER_API_KEY', 'TMDB_ACCESS_TOKEN', 'RECAPTCHA_SECRET_KEY',
  'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'CONTACT_RECIPIENT',
];

function createApp({ env, db, fetchImpl, sendMail, log }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');

  app.use((req, res, next) => {
    const supplied = req.headers['x-request-id'];
    req.id = /^[\w-]{1,64}$/.test(supplied || '') ? supplied : crypto.randomUUID();
    res.set('X-Request-Id', req.id);
    const started = Date.now();
    res.on('finish', () => {
      if (req.path.includes('/health/')) return;
      log('info', 'request', {
        request_id: req.id, method: req.method, path: req.path,
        status: res.statusCode, duration_ms: Date.now() - started,
      });
    });
    next();
  });
  // The public site may be served from another host; only listed origins may call the API from a browser.
  const origins = (env.ALLOWED_ORIGINS || '').split(',').map(o => o.trim()).filter(Boolean);
  app.use('/api', (req, res, next) => {
    res.vary('Origin');
    if (!origins.includes(req.headers.origin)) return next();
    res.set('Access-Control-Allow-Origin', req.headers.origin);
    if (req.method !== 'OPTIONS') return next();
    res.set({ 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type' });
    return res.sendStatus(204);
  });
  app.use(express.json({ limit: '16kb' }));

  app.get(['/health/live', '/api/health/live'], (req, res) => res.json({ status: 'ok' }));
  app.get(['/health/ready', '/api/health/ready'], (req, res) => {
    const missing = REQUIRED_ENV.filter(name => !env[name]);
    if (missing.length) return res.status(503).json({ status: 'not_ready', missing });
    try {
      db.prepare('SELECT 1').get();
    } catch (err) {
      log('error', 'database not ready', { request_id: req.id, error_type: err.name, stack: err.stack });
      return res.status(503).json({ status: 'not_ready', missing: [] });
    }
    return res.json({ status: 'ready' });
  });

  app.use(qrRouter({ env, db, log }));
  app.use(proxyRouter({ env, fetchImpl, log }));
  app.use(contactRouter({ env, fetchImpl, sendMail, log }));

  app.use((req, res) => res.status(404).json({ error: 'Not found', request_id: req.id }));

  // Body-parser errors carry their own 4xx status; everything else is a 500.
  app.use((err, req, res, next) => {
    const status = err.status >= 400 && err.status < 500 ? err.status : 500;
    log('error', err.message, {
      request_id: req.id, method: req.method, path: req.path,
      error_type: err.name, stack: err.stack,
    });
    if (status === 500) {
      report(env, fetchImpl, err.message, {
        error_type: err.name, traceback: err.stack,
        context: { endpoint: req.path, method: req.method },
      });
    }
    res.status(status).json({ error: status === 500 ? 'Internal server error' : 'Invalid request', request_id: req.id });
  });

  return app;
}

module.exports = { createApp, REQUIRED_ENV };
