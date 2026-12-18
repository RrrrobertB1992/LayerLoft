const rateLimit = require('express-rate-limit');

/**
 * In-memory store for IP addresses that have exceeded failed login thresholds
 */
const blockedIPsStore = new Map(); // ip -> { attempts, blockedAt, expiresAt }

function trackFailedLogin(ip) {
  const now = Date.now();
  const entry = blockedIPsStore.get(ip) || { attempts: 0, blockedAt: null, expiresAt: null };
  entry.attempts += 1;
  if (entry.attempts >= 3) {
    entry.blockedAt = new Date().toISOString();
    entry.expiresAt = new Date(now + 15 * 60 * 1000).toISOString();
  }
  blockedIPsStore.set(ip, entry);
}

function getBlockedIPs() {
  const now = Date.now();
  const list = [];
  for (const [ip, info] of blockedIPsStore.entries()) {
    if (info.expiresAt && new Date(info.expiresAt).getTime() > now) {
      list.push({ ip, attempts: info.attempts, blockedAt: info.blockedAt, expiresAt: info.expiresAt });
    }
  }
  return list;
}

function unblockIP(ip) {
  return blockedIPsStore.delete(ip);
}

// The browser tests (NODE_ENV=test, see tests/e2e/support/server.js) click through
// every page from one address in a few minutes, so they get a much higher limit.
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: process.env.NODE_ENV === 'test' ? 100000 : 1000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' },
  validate: { xForwardedForHeader: false }
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts, please try again after 15 minutes.' },
  validate: { xForwardedForHeader: false }
});

// Showing a saved API key or password (master admin only, with their password).
// Only refused tries count (a wrong password, or not the master admin), so 10 of
// them lock it for 15 minutes.
const revealLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
  requestWasSuccessful: (req, res) => res.statusCode !== 401 && res.statusCode !== 403,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many tries to show a saved key. Try again in 15 minutes.' },
  validate: { xForwardedForHeader: false }
});

const heavyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many resource-intensive requests, please try again later.' },
  validate: { xForwardedForHeader: false }
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  handler: (req, res) => {
    trackFailedLogin(req.ip || req.connection.remoteAddress);
    res.status(429).json({ error: 'Too many login attempts from this IP, please try again after 15 minutes' });
  },
  validate: { xForwardedForHeader: false }
});

module.exports = {
  apiLimiter,
  authLimiter,
  revealLimiter,
  heavyLimiter,
  loginLimiter,
  trackFailedLogin,
  getBlockedIPs,
  unblockIP
};
