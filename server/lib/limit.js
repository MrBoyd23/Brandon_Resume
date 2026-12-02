const { rateLimit, ipKeyGenerator } = require('express-rate-limit');

// Keyed on the visitor's address (Cloudflare header first), IPv6 grouped by subnet.
function limiter(limit, windowMs) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: req => ipKeyGenerator(req.clientIp || req.ip),
    handler: (req, res) => res.status(429).json({ error: 'Too many requests', request_id: req.id }),
    validate: { trustProxy: false, xForwardedForHeader: false },
  });
}

module.exports = { limiter };
