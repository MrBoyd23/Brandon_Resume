const { rateLimit, ipKeyGenerator } = require('express-rate-limit');

// Keyed on req.ip (what the local nginx saw; nginx resolves Cloudflare), IPv6 grouped by subnet.
// Client-supplied headers are never trusted here.
function limiter(limit, windowMs) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: req => ipKeyGenerator(req.ip),
    handler: (req, res) => res.status(429).json({ error: 'Too many requests', request_id: req.id }),
    validate: { trustProxy: false, xForwardedForHeader: false },
  });
}

module.exports = { limiter };
