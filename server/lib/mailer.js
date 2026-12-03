// SMTP settings for the contact form. The mail server has taken more than 30 s to finish the TLS
// handshake, so the waits are long (keep the nginx timeout for /api/contact above them). Any port
// other than 465 must upgrade to TLS before the password or message is sent.
const MAIL_TIMEOUT = 45000;

function transportOptions(env) {
  const port = Number(env.SMTP_PORT) || 465;
  return {
    host: env.SMTP_HOST,
    port,
    secure: port === 465,
    requireTLS: port !== 465,
    connectionTimeout: MAIL_TIMEOUT,
    greetingTimeout: MAIL_TIMEOUT,
    socketTimeout: MAIL_TIMEOUT,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
  };
}

module.exports = { transportOptions };
