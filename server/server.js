/**
 * server/server.js — Express backend entry point (npm run server).
 *
 * In production the variables come from systemd's EnvironmentFile
 * (/etc/resume/resume.env). Locally they come from the gitignored .env.
 * See .env.example for the full list.
 */
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const nodemailer = require('nodemailer');
const { createApp } = require('./app');
const { openDb } = require('./routes/qr');
const { log } = require('./lib/log');

const env = process.env;
const port = Number(env.SERVER_PORT) || 5000;

function sendMail(options) {
  const smtpPort = Number(env.SMTP_PORT) || 465;
  return nodemailer
    .createTransport({
      host: env.SMTP_HOST,
      port: smtpPort,
      secure: smtpPort === 465,
      auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    })
    .sendMail(options);
}

if (env.DATATRACKER_URL && env.DATATRACKER_TOKEN) {
  const heartbeatUrl = env.DATATRACKER_URL.replace(/\/ingest$/, '/heartbeat');
  setInterval(() => {
    fetch(heartbeatUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.DATATRACKER_TOKEN}` },
      body: JSON.stringify({ site: 'resume' }),
    }).catch(() => {});
  }, 300000);
}

const db = openDb(env.QR_DB_PATH || path.resolve(__dirname, 'qr.db'));
createApp({ env, db, fetchImpl: fetch, sendMail, log }).listen(port, '127.0.0.1', () => {
  log('info', `listening on 127.0.0.1:${port}`);
});
