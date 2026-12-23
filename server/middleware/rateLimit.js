const rateLimit = require('express-rate-limit');

/**
 * Addresses the login limit has locked, for Settings > Security > Blocked IP Addresses.
 * ip -> { attempts, blockedAt, expiresAt, key }
 */
const blockedIPsStore = new Map();

// Called each time the login limit turns an address away. `info` is what
// express-rate-limit puts on req.rateLimit: how many refused logins it counted
// (used), when the lock ends (resetTime) and the key it counts them under.
function trackFailedLogin(ip, info = {}) {
  const now = Date.now();
  let entry = blockedIPsStore.get(ip);
  if (!entry || !entry.expiresAt || new Date(entry.expiresAt).getTime() <= now) {
    entry = { attempts: 0, blockedAt: new Date(now).toISOString(), expiresAt: null, key: null };
  }
  entry.attempts = Number.isFinite(info.used) ? info.used : entry.attempts + 1;
  const ends = info.resetTime instanceof Date ? info.resetTime.getTime() : now + 15 * 60 * 1000;
  entry.expiresAt = new Date(ends).toISOString();
  if (info.key) entry.key = info.key;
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

// Showing a saved API key or password (Owner only, with their password).
// Only refused tries count (a wrong password, or not the Owner), so 10 of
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

// Changing the password asks for the current one. Only refused tries (a wrong
// current password) count, so 10 of them lock it for 15 minutes.
const passwordCheckLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
  requestWasSuccessful: (req, res) => res.statusCode !== 403,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many wrong passwords. Try again in 15 minutes.' },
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

// Logging in: only refused tries count (a wrong user name or password, or a
// missing one), so 5 of them lock the address for 15 minutes. Logins that
// work don't count, so signing in again and again from one address is fine
// (issue #173). A good login doesn't wipe the refused tries before it: anyone
// with one working account could otherwise reset the count between guesses
// at another account.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  skipSuccessfulRequests: true,
  handler: (req, res) => {
    trackFailedLogin(req.ip || req.connection.remoteAddress, req.rateLimit);
    res.status(429).json({ error: 'Too many login attempts from this IP, please try again after 15 minutes' });
  },
  validate: { xForwardedForHeader: false }
});

// Unblock clears the login limit's count for the address too, so it can log
// in again straight away (before, it only left the list and stayed locked).
async function unblockIP(ip) {
  const entry = blockedIPsStore.get(ip);
  const keys = new Set([ip, rateLimit.ipKeyGenerator(ip)]);
  if (entry && entry.key) keys.add(entry.key);
  for (const key of keys) await loginLimiter.resetKey(key);
  return blockedIPsStore.delete(ip);
}

// Asking the AI for suggestions: it can cost money (a paid provider), so one person gets a
// number of asks per 10 minutes, set in Settings > AI (100 unless changed). Counted per
// signed-in user, so one person's bulk run does not use up another's.
const aiLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: () => require('../utils/aiSuggestions').rateLimit(),
  keyGenerator: (req) => (req.user && req.user.id != null ? `user:${req.user.id}` : rateLimit.ipKeyGenerator(req.ip)),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many AI suggestions in a short time. Try again in a few minutes (an admin can raise the limit in Settings > AI).' },
  validate: { xForwardedForHeader: false }
});

module.exports = {
  aiLimiter,
  apiLimiter,
  authLimiter,
  revealLimiter,
  passwordCheckLimiter,
  heavyLimiter,
  loginLimiter,
  trackFailedLogin,
  getBlockedIPs,
  unblockIP
};
