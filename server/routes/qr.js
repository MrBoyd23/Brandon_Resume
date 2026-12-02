const express = require('express');
const crypto = require('crypto');
const Database = require('better-sqlite3');

function openDb(file) {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.exec(`
  CREATE TABLE IF NOT EXISTS qr_target (
    slug        TEXT PRIMARY KEY,
    destination TEXT NOT NULL,
    label       TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS qr_scan (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    slug        TEXT    NOT NULL,
    scanned_at  TEXT    NOT NULL DEFAULT (datetime('now')),
    ip_hash     TEXT,
    user_agent  TEXT,
    referer     TEXT,
    is_bot      INTEGER NOT NULL DEFAULT 0,
    country     TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_qr_scan_slug ON qr_scan(slug);
  CREATE INDEX IF NOT EXISTS idx_qr_scan_time ON qr_scan(scanned_at);
`);
  const seed = db.prepare('INSERT OR IGNORE INTO qr_target (slug, destination, label) VALUES (?, ?, ?)');
  seed.run('linkedin', 'https://www.linkedin.com/in/brandonaboyd/', 'LinkedIn profile');
  seed.run('card', 'https://resume.brandonaboyd.com/', 'Business card');
  return db;
}

const BOT_MARKERS = /bot|crawl|spider|slurp|wget|curl|python|java|go-http|httpclient|fetch|headless|phantom|puppeteer|lighthouse|pagespeed|pingdom|uptimerobot|slackbot|discordbot|facebookexternalhit|twitterbot|whatsapp|linkedinbot|telegrambot|preview/i;

function sameToken(given, expected) {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function qrRouter({ env, db, log }) {
  const router = express.Router();
  const targetLookup = db.prepare('SELECT destination FROM qr_target WHERE slug = ?');
  const scanInsert = db.prepare(
    'INSERT INTO qr_scan (slug, ip_hash, user_agent, referer, is_bot, country) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const hashIP = ip =>
    ip ? crypto.createHash('sha256').update(ip + (env.QR_IP_SALT || '')).digest('hex').slice(0, 16) : null;

  router.get('/q/:slug', (req, res) => {
    const { slug } = req.params;
    const row = targetLookup.get(slug);
    if (!row) return res.status(404).json({ error: 'Unknown QR code' });
    try {
      const ua = (req.headers['user-agent'] || '').slice(0, 512);
      const ref = (req.headers.referer || '').slice(0, 512);
      // Without a salt the IP hash is guessable, so store none.
      const ipHash = env.QR_IP_SALT ? hashIP(req.clientIp) : null;
      scanInsert.run(slug, ipHash, ua, ref, BOT_MARKERS.test(ua) ? 1 : 0, req.headers['cf-ipcountry'] || null);
    } catch (err) {
      log('error', 'QR scan log failed', { request_id: req.id, error_type: err.name, stack: err.stack });
    }
    res.set('Cache-Control', 'no-store');
    return res.redirect(302, row.destination);
  });

  router.get('/api/qr/stats', (req, res) => {
    const given = (req.headers.authorization || '').replace(/^Bearer /, '');
    if (!env.QR_STATS_TOKEN || !sameToken(given, env.QR_STATS_TOKEN)) {
      return res.status(401).json({ error: 'Unauthorized', request_id: req.id });
    }
    const targets = db.prepare('SELECT slug, destination, label, created_at FROM qr_target').all();
    const summary = db.prepare(`
      SELECT slug,
             COUNT(*) AS total_scans,
             SUM(CASE WHEN is_bot = 0 THEN 1 ELSE 0 END) AS human_scans,
             SUM(CASE WHEN is_bot = 1 THEN 1 ELSE 0 END) AS bot_scans,
             MAX(scanned_at) AS last_scan
      FROM qr_scan GROUP BY slug
    `).all();
    return res.json({ targets, summary });
  });

  return router;
}

module.exports = { openDb, qrRouter };
