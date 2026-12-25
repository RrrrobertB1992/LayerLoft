const { can, canChangeAnything } = require('../utils/roles');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { get, run } = require('../database');
// The edit lock (#48), kept in a file of its own with no other code, so the tests can load it.
const { canEditModel, canDeleteModel } = require('../utils/editLock');

let cachedSecret = null;

function getJwtSecret() {
  if (cachedSecret && !cachedSecret.startsWith('layerloft-temp-')) return cachedSecret;

  // 1. Check process.env.JWT_SECRET
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length >= 16) {
    cachedSecret = process.env.JWT_SECRET.trim();
    return cachedSecret;
  }

  // 2. Check system_settings in SQLite database
  try {
    const row = get("SELECT value FROM system_settings WHERE key = 'jwt_secret'");
    if (row && row.value && row.value.trim().length >= 32) {
      cachedSecret = row.value.trim();
      return cachedSecret;
    }

    // 3. Generate a secure random 256-bit secret and persist it
    const newSecret = crypto.randomBytes(32).toString('hex');
    run("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('jwt_secret', ?)", [newSecret]);
    cachedSecret = newSecret;
    console.log('✓ Generated and persisted secure 256-bit JWT secret key.');
    return cachedSecret;
  } catch (err) {
    // Database might not be ready yet during module load
    if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
    return 'layerloft-temp-' + crypto.randomBytes(16).toString('hex');
  }
}

/**
 * Forgets the secret in use, so the next token is checked against the database's.
 * A reset to stock starts a new database without one, so a new secret is
 * made and every login and API key made before the reset stops working.
 */
function forgetJwtSecret() {
  cachedSecret = null;
}

/**
 * Checks a login token or API key and returns the account as it is now (#118): the
 * role comes from the database, not from the token, so a lowered role counts at once
 * and a deleted account's tokens stop working. Returns null for a token whose account
 * no longer exists; throws for a token that isn't valid.
 */
function userFromToken(token) {
  const decoded = jwt.verify(token, getJwtSecret());
  if (!decoded || decoded.id == null) return null;
  const account = get('SELECT id, username, role, token_version FROM users WHERE id = ?', [decoded.id]);
  if (!account) return null;
  // A login or API key made before the password was changed or reset (tv is missing in
  // tokens made before this check existed, which count as version 0).
  if ((decoded.tv || 0) !== (account.token_version || 0)) throw new Error('This login was made before the password changed');
  // A login that was logged out (API keys have no id and never come here).
  if (decoded.jti && get('SELECT 1 AS x FROM revoked_logins WHERE jti = ?', [decoded.jti])) throw new Error('This login was logged out');
  return { ...decoded, id: account.id, username: account.username, role: account.role, token_version: account.token_version || 0 };
}

/**
 * Ends one login for good (logging out). Rows of logins that would have run out by
 * now are dropped on the way.
 */
function revokeLogin(decoded) {
  if (!decoded || !decoded.jti) return;
  const now = Math.floor(Date.now() / 1000);
  run('DELETE FROM revoked_logins WHERE expires_at < ?', [now]);
  run('INSERT OR REPLACE INTO revoked_logins (jti, expires_at) VALUES (?, ?)', [decoded.jti, decoded.exp || now + 30 * 24 * 3600]);
}

/** The id each login gets, so logging out can end that login alone. */
function newLoginId() {
  return crypto.randomBytes(16).toString('hex');
}

// The only changes an account with no permissions (a viewer) may make: its own
// profile, logging out and an API key.
// The account's own settings (/api/me, #67) and showing its own printers' keys are
// allowed too: each of those routes checks its own permission.
// The routes after '/api/me' are about the account's own printers and keys (#67): they
// check the role's own permission, which a role that otherwise only looks may have.
const VIEWER_MAY_POST = ['/api/auth/profile', '/api/auth/logout', '/api/auth/logout-all', '/api/auth/api-key', '/api/me', '/api/system/secrets/reveal', '/api/ai/settings', '/api/ai/test', '/api/ai/provider-models', '/api/model-sites/settings'];

function authenticate(req, res, next) {
  let token = req.cookies.pv_token;
  let isApiToken = false;
  
  if (!token && req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
    token = req.headers.authorization.split(' ')[1];
    isApiToken = true;
  }
  
  if (!token) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const decoded = userFromToken(token);
    if (!decoded) return res.status(401).json({ error: 'This account no longer exists' });
    
    // CSRF protection for state-changing methods (skip if using API token)
    if (!isApiToken && ['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method)) {
      const csrfToken = req.headers['x-csrf-token'];
      if (!csrfToken || csrfToken !== decoded.csrfToken) {
        return res.status(403).json({ error: 'CSRF token missing or invalid' });
      }
    }
    
    req.user = decoded;

    // An account whose role has no permissions (a viewer) cannot modify state. It may
    // still change its own profile, log out and make an API key, which carries its
    // role, so it changes nothing either (#114). Every route also checks the one
    // permission it needs. Inside a router req.path leaves out where the router is
    // mounted, so the full path is req.baseUrl + req.path.
    if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method) && !canChangeAnything(req.user)) {
      const fullPath = `${req.baseUrl || ''}${req.path}`;
      if (!VIEWER_MAY_POST.some(p => fullPath === p || fullPath.startsWith(`${p}/`))) {
        return res.status(403).json({ error: 'Viewer accounts cannot modify data' });
      }
    }

    next();
  } catch (e) {
    res.status(401).json({ error: 'Invalid token' });
  }
}

/**
 * A route that needs one permission, such as requirePermission('manageSettings').
 * The answer names what the account may not do.
 */
function requirePermission(permission) {
  can(null, permission); // throws at start-up for a permission that doesn't exist
  return (req, res, next) => {
    if (can(req.user, permission)) next();
    else res.status(403).json({ error: 'Your role doesn\'t allow this', permission });
  };
}

module.exports = {
  canEditModel,
  canDeleteModel,
  userFromToken,
  revokeLogin,
  newLoginId,
  authenticate,
  requirePermission,
  getJwtSecret,
  forgetJwtSecret
};
