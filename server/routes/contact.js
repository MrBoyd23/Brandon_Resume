const express = require('express');
const { limiter } = require('../lib/limit');
const { report } = require('../lib/report');

const INQUIRY_TYPES = ['Praise Submission', 'Technical', 'Resume Inquiry', 'General Request'];
const FIELDS = { name: [1, 100], email: [3, 254], phone: [0, 30], subject: [0, 150], message: [1, 1200] };
const REQUIRED_ENV = ['RECAPTCHA_SECRET_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'CONTACT_RECIPIENT'];

function validate(body = {}) {
  const clean = {};
  for (const [field, [min, max]] of Object.entries(FIELDS)) {
    const value = body[field] ?? '';
    if (typeof value !== 'string' || value.trim().length < min || value.length > max) return null;
    // Only the message may span lines; anything else could end up in a mail header.
    if (field !== 'message' && /[\r\n]/.test(value)) return null;
    clean[field] = value.trim();
  }
  if (!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(clean.email)) return null;
  if (!INQUIRY_TYPES.includes(body.inquiryType)) return null;
  if (typeof body.captchaToken !== 'string' || !body.captchaToken || body.captchaToken.length > 4096) return null;
  return { ...clean, inquiryType: body.inquiryType, captchaToken: body.captchaToken };
}

function contactRouter({ env, fetchImpl, sendMail, log }) {
  const router = express.Router();

  router.post('/api/contact', limiter(5, 60 * 60 * 1000), async (req, res) => {
    const fail = (status, error) => res.status(status).json({ error, request_id: req.id });
    const broke = (message, err) => {
      log('error', message, { request_id: req.id, error_type: err.name, stack: err.stack });
      report(env, fetchImpl, `${message}: ${err.message}`, {
        error_type: err.name, traceback: err.stack,
        context: { endpoint: '/api/contact', method: 'POST' },
      });
    };

    if (REQUIRED_ENV.some(name => !env[name])) return fail(503, 'Contact form is not configured');
    const data = validate(req.body);
    if (!data) return fail(400, 'Please check the form fields');

    try {
      const check = await fetchImpl('https://www.google.com/recaptcha/api/siteverify', {
        method: 'POST',
        body: new URLSearchParams({ secret: env.RECAPTCHA_SECRET_KEY, response: data.captchaToken }),
        signal: AbortSignal.timeout(8000),
      });
      if (!check.ok) throw new Error(`siteverify status ${check.status}`);
      if (!(await check.json()).success) return fail(400, 'CAPTCHA verification failed');
    } catch (err) {
      broke('CAPTCHA check failed', err);
      return fail(502, 'CAPTCHA service unavailable');
    }

    try {
      await sendMail({
        from: `"Contact Form" <${env.SMTP_USER}>`,
        to: env.CONTACT_RECIPIENT,
        replyTo: data.email,
        subject: `New ${data.inquiryType} Inquiry from ${data.name}`,
        text: `Name: ${data.name}\nEmail: ${data.email}\nPhone: ${data.phone}\nSubject: ${data.subject}\n\nMessage:\n${data.message}`,
      });
    } catch (err) {
      if (err.code === 'ETIMEDOUT') {
        broke('Sending contact mail timed out', err);
        return fail(504, 'The mail server took too long to answer');
      }
      broke('Sending contact mail failed', err);
      return fail(500, 'Failed to send message');
    }
    return res.json({ ok: true });
  });

  return router;
}

module.exports = { contactRouter };
