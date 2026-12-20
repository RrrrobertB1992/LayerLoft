const { can, permissionsOf, roleName, OWNER, NEW_ACCOUNT_ROLE } = require('../utils/roles');
const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { get, run } = require('../database');
const { authenticate, getJwtSecret, revokeLogin, newLoginId } = require('../middleware/auth');
const { authLimiter, loginLimiter, passwordCheckLimiter } = require('../middleware/rateLimit');
const { getSettingBool } = require('../utils/modelHelpers');

router.post('/register', authLimiter, async (req, res) => {
  try {
    const { username, password, email, invite_token } = req.body;
    if (!username || !password || !email) return res.status(400).json({ error: 'Missing fields' });
    if (typeof username !== 'string' || typeof password !== 'string' || typeof email !== 'string') return res.status(400).json({ error: 'Missing fields' });
    if (password.length < 8 || !/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
      return res.status(400).json({ error: 'Password must be at least 8 characters long and contain both letters and numbers' });
    }
    
    const userCount = get('SELECT COUNT(*) as count FROM users').count;
    // New accounts are uploaders, like OIDC accounts (oidc_default_role). The very
    // first account becomes the Owner below.
    let role = NEW_ACCOUNT_ROLE;

    // If there are existing users, require a valid invite token unless open registration is enabled
    if (userCount > 0) {
      if (!getSettingBool('open_registration')) {
        if (!invite_token) return res.status(403).json({ error: 'Registration requires an invite token' });
        const invite = get("SELECT * FROM user_invites WHERE token=? AND expires_at > datetime('now')", [invite_token]);
        if (!invite) return res.status(400).json({ error: 'Invalid or expired invite token' });
        if (invite.email.toLowerCase() !== email.toLowerCase()) {
          return res.status(400).json({ error: 'Email does not match the invitation' });
        }
      }
    } else {
      role = OWNER;
    }
    
    const hash = await bcrypt.hash(password, 10);
    const r = run('INSERT INTO users (username, email, password_hash, role) VALUES (?, ?, ?, ?)', [username, email, hash, role]);
    
    if (invite_token) {
      run('DELETE FROM user_invites WHERE token=?', [invite_token]);
    }

    res.status(201).json({ id: r.lastId, username, email, role });
  } catch (e) { 
    if (e.message.includes('UNIQUE')) return res.status(400).json({ error: 'Username or Email taken' });
    console.error(e); res.status(500).json({ error: 'Registration failed' }); 
  }
});

router.post('/invite', authenticate, async (req, res) => {
  if (!can(req.user, 'manageUsers')) return res.status(403).json({ error: 'Forbidden' });
  try {
    const email = String(req.body.email ?? '').trim();
    if (!email) return res.status(400).json({ error: 'Email is required' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address' });
    
    // Check if user exists
    const existing = get('SELECT id FROM users WHERE email=? COLLATE NOCASE', [email]);
    if (existing) return res.status(400).json({ error: 'User already exists' });

    const token = crypto.randomBytes(20).toString('hex');
    run("INSERT OR REPLACE INTO user_invites (token, email, expires_at) VALUES (?, ?, datetime('now', '+7 days'))", [token, email]);
    
    let emailSent = false;
    let emailError = null;
    try {
      const { sendInviteEmail } = require('../utils/email');
      await sendInviteEmail(email, token, req);
      emailSent = true;
    } catch (mailErr) {
      // SMTP not configured or failed: the admin gets the link to pass on themselves.
      emailError = mailErr && mailErr.message ? String(mailErr.message).slice(0, 200) : 'Email failed';
    }
    
    res.json({ message: emailSent ? 'Invitation sent' : 'Invitation created (SMTP not configured)', token, emailSent, emailError });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message || 'Failed to send invitation' });
  }
});

router.post('/login', loginLimiter, async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ error: 'Missing credentials' });

    const identifier = String(username).trim();
    const user = get('SELECT * FROM users WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)', [identifier, identifier]);
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    
    const csrfToken = crypto.randomBytes(32).toString('hex');
    const token = jwt.sign({ id: user.id, role: user.role, csrfToken, tv: user.token_version || 0 }, getJwtSecret(), { expiresIn: '30d', jwtid: newLoginId() });
    
    res.cookie('pv_token', token, { 
      httpOnly: true, 
      secure: req.secure || req.headers['x-forwarded-proto'] === 'https', 
      sameSite: 'strict', 
      maxAge: 30 * 24 * 60 * 60 * 1000 
    });
    
    res.json({ csrfToken, user: { id: user.id, username: user.username, role: user.role, email: user.email, permissions: permissionsOf(user), roleName: roleName(user.role) } });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Login failed' }); }
});

router.post('/logout', (req, res) => {
  // The login in this browser ends for good, so a copy of the cookie stops working too.
  try { if (req.cookies.pv_token) revokeLogin(jwt.verify(req.cookies.pv_token, getJwtSecret())); } catch (e) { /* not a valid login: nothing to end */ }
  res.clearCookie('pv_token');
  res.json({ message: 'Logged out' });
});

// Signs this account out everywhere: every login and API key made so far stops working.
router.post('/logout-all', authenticate, (req, res) => {
  run('UPDATE users SET token_version = token_version + 1 WHERE id = ?', [req.user.id]);
  res.clearCookie('pv_token');
  res.json({ message: 'Signed out everywhere' });
});

router.get('/me', authenticate, (req, res) => {
  const user = get('SELECT id, username, email, role, preferred_slicer FROM users WHERE id=?', [req.user.id]);
  if (user) {
    user.csrfToken = req.user.csrfToken;
    // What this account may do, so the page shows only what the server allows.
    user.permissions = permissionsOf(user);
    user.roleName = roleName(user.role);
  }
  res.json(user);
});

router.put('/profile', passwordCheckLimiter, authenticate, async (req, res) => {
  try {
    const { username, email, password, current_password, preferred_slicer } = req.body;
    for (const v of [username, email, password, current_password]) {
      if (v !== undefined && v !== null && typeof v !== 'string') return res.status(400).json({ error: 'Username, email and password must be text' });
    }
    const updates = [], params = [];
    let passwordChanged = false;
    if (username) { updates.push('username=?'); params.push(username); }
    if (email) { updates.push('email=?'); params.push(email); }
    if (preferred_slicer !== undefined) { updates.push('preferred_slicer=?'); params.push(preferred_slicer); }
    if (password) { 
      // The current password is asked for, so a stolen login can't lock the owner out.
      // An account made by single sign-on has no password of its own to ask for.
      const account = get('SELECT password_hash FROM users WHERE id=?', [req.user.id]);
      const hasPassword = account && !String(account.password_hash || '').startsWith('!oidc_');
      if (hasPassword && !(current_password && await bcrypt.compare(current_password, account.password_hash))) {
        return res.status(403).json({ error: 'Enter your current password to set a new one' });
      }
      if (password.length < 8 || !/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
        return res.status(400).json({ error: 'Password must be at least 8 characters long and contain both letters and numbers' });
      }
      const hash = await bcrypt.hash(password, 10);
      updates.push('password_hash=?'); params.push(hash);
      // Every other login and API key of this account stops working.
      updates.push('token_version=token_version+1');
      passwordChanged = true;
    }
    if (!updates.length) return res.status(400).json({ error: 'Nothing to update' });
    params.push(req.user.id);
    run(`UPDATE users SET ${updates.join(',')} WHERE id=?`, params);
    if (passwordChanged && req.cookies.pv_token) {
      // This browser stays signed in: it gets a login for the new version.
      const fresh = get('SELECT id, role, token_version FROM users WHERE id=?', [req.user.id]);
      const token = jwt.sign({ id: fresh.id, role: fresh.role, csrfToken: req.user.csrfToken, tv: fresh.token_version }, getJwtSecret(), { expiresIn: '30d', jwtid: newLoginId() });
      res.cookie('pv_token', token, {
        httpOnly: true,
        secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
        sameSite: 'strict',
        maxAge: 30 * 24 * 60 * 60 * 1000
      });
    }
    res.json({ success: true });
  } catch (e) { 
    if (e.message.includes('UNIQUE')) return res.status(400).json({ error: 'Username or Email taken' });
    console.error(e); res.status(500).json({ error: 'Profile update failed' }); 
  }
});

// An API key runs out after `expires_in_days` days (1 to 3650; 365 when not given).
// 0 makes a key that never runs out.
const DEFAULT_API_KEY_DAYS = 365;
router.post('/api-key', authenticate, (req, res) => {
  try {
    let days = req.body && req.body.expires_in_days;
    if (days === undefined || days === null || days === '') days = DEFAULT_API_KEY_DAYS;
    days = Number(days);
    if (!Number.isInteger(days) || days < 0 || days > 3650) {
      return res.status(400).json({ error: 'Days must be a whole number from 1 to 3650, or 0 for a key that never runs out' });
    }
    const options = days ? { expiresIn: `${days}d` } : {};
    const token = jwt.sign(
      { id: req.user.id, username: req.user.username, role: req.user.role, tv: req.user.token_version || 0 },
      getJwtSecret(),
      options
    );
    const decoded = jwt.decode(token);
    res.json({ api_key: token, expires_at: decoded.exp ? new Date(decoded.exp * 1000).toISOString() : null });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed to generate API Key' });
  }
});

router.post('/forgot-password', authLimiter, async (req, res) => {
  // The answer is the same whether or not the address belongs to an account (or the
  // mail could be sent), so it can't be used to find out who has one.
  const answer = { message: 'If that email exists, we sent a reset link' };
  try {
    const { email } = req.body;
    if (typeof email !== 'string' || !email.trim()) return res.json(answer);
    const user = get('SELECT * FROM users WHERE email=? COLLATE NOCASE', [email.trim()]);
    if (!user) return res.json(answer);

    const token = crypto.randomBytes(20).toString('hex');
    run("UPDATE users SET password_reset_token=?, password_reset_expires=datetime('now', '+1 hour') WHERE id=?", [token, user.id]);

    try {
      const { sendResetEmail } = require('../utils/email');
      await sendResetEmail(user.email, token, req);
    } catch (mailErr) {
      console.error('Reset email failed:', mailErr && mailErr.message);
    }
    res.json(answer);
  } catch (e) { console.error(e); res.json(answer); }
});

router.post('/reset-password', authLimiter, async (req, res) => {
  try {
    const { token, password } = req.body;
    if (!password) return res.status(400).json({ error: 'Password is required' });
    if (password.length < 8 || !/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
      return res.status(400).json({ error: 'Password must be at least 8 characters long and contain both letters and numbers' });
    }
    const user = get("SELECT * FROM users WHERE password_reset_token=? AND password_reset_expires > datetime('now')", [token]);
    if (!user) return res.status(400).json({ error: 'Token invalid or expired' });
    
    const hash = await bcrypt.hash(password, 10);
    run("UPDATE users SET password_hash=?, password_reset_token=NULL, password_reset_expires=NULL, token_version=token_version+1 WHERE id=?", [hash, user.id]);
    res.json({ message: 'Password reset successful' });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Failed to reset password' }); }
});

﻿// ─── OIDC / SSO AUTHENTICATION (Discussion #65) ───────────────────────────
router.get('/oidc/login', authLimiter, async (req, res) => {
  try {
    const oidc = require('../utils/oidc');
    const config = oidc.getOidcConfig();

    if (!config.oidc_enabled) {
      return res.status(400).json({ error: 'Single Sign-On (OIDC) is not enabled on this instance' });
    }
    if (!config.oidc_issuer_url || !config.oidc_client_id) {
      return res.status(500).json({ error: 'OIDC is not fully configured (missing issuer URL or client ID)' });
    }

    const endpoints = await oidc.discoverOidcEndpoints(config.oidc_issuer_url);
    if (!endpoints.authorization_endpoint) {
      return res.status(502).json({ error: 'Failed to discover OIDC authorization endpoint' });
    }

    const state = crypto.randomBytes(24).toString('hex');
    const nonce = crypto.randomBytes(24).toString('hex');

    const redirectUri = oidc.getRedirectUri(req, config.oidc_redirect_uri);
    const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';

    res.cookie('oidc_state', state, {
      httpOnly: true,
      secure: isHttps,
      sameSite: 'lax',
      maxAge: 10 * 60 * 1000 // 10 minutes
    });
    res.cookie('oidc_nonce', nonce, {
      httpOnly: true,
      secure: isHttps,
      sameSite: 'lax',
      maxAge: 10 * 60 * 1000
    });

    const authUrl = new URL(endpoints.authorization_endpoint);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', config.oidc_client_id);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('scope', config.oidc_scopes || 'openid profile email groups');
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('nonce', nonce);

    res.redirect(authUrl.toString());
  } catch (err) {
    console.error('OIDC Login error:', err);
    res.redirect('/?error=sso_failed&message=' + encodeURIComponent(err.message || 'Failed to initiate SSO login'));
  }
});

router.get('/oidc/callback', authLimiter, async (req, res) => {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const clearOidcCookies = () => {
    res.clearCookie('oidc_state');
    res.clearCookie('oidc_nonce');
  };

  try {
    const oidc = require('../utils/oidc');
    const config = oidc.getOidcConfig();

    if (!config.oidc_enabled) {
      clearOidcCookies();
      return res.redirect('/?error=sso_failed&message=' + encodeURIComponent('Single Sign-On is disabled'));
    }

    if (req.query.error) {
      clearOidcCookies();
      const desc = req.query.error_description || req.query.error;
      return res.redirect('/?error=sso_failed&message=' + encodeURIComponent(desc));
    }

    const { code, state } = req.query;
    const cookieState = req.cookies.oidc_state;

    if (!state || !cookieState || state !== cookieState) {
      clearOidcCookies();
      return res.redirect('/?error=sso_failed&message=' + encodeURIComponent('Invalid or expired OIDC state parameter. Please try again.'));
    }

    if (!code) {
      clearOidcCookies();
      return res.redirect('/?error=sso_failed&message=' + encodeURIComponent('Missing authorization code from Identity Provider'));
    }

    const endpoints = await oidc.discoverOidcEndpoints(config.oidc_issuer_url);
    if (!endpoints.token_endpoint) {
      clearOidcCookies();
      return res.redirect('/?error=sso_failed&message=' + encodeURIComponent('OIDC token endpoint not available'));
    }

    const redirectUri = oidc.getRedirectUri(req, config.oidc_redirect_uri);

    const tokenParams = new URLSearchParams();
    tokenParams.set('grant_type', 'authorization_code');
    tokenParams.set('code', String(code));
    tokenParams.set('redirect_uri', redirectUri);
    tokenParams.set('client_id', config.oidc_client_id);
    if (config.oidc_client_secret) {
      tokenParams.set('client_secret', config.oidc_client_secret);
    }

    const tokenHeaders = {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Accept': 'application/json',
      'User-Agent': 'LayerLoft-OIDC'
    };

    if (config.oidc_client_id && config.oidc_client_secret) {
      tokenHeaders['Authorization'] = 'Basic ' + Buffer.from(config.oidc_client_id + ':' + config.oidc_client_secret).toString('base64');
    }

    const tokenRes = await fetch(endpoints.token_endpoint, {
      method: 'POST',
      headers: tokenHeaders,
      body: tokenParams.toString()
    });

    if (!tokenRes.ok) {
      const errBody = await tokenRes.text().catch(() => '');
      console.error('OIDC Token Exchange failed:', tokenRes.status, errBody);
      clearOidcCookies();
      return res.redirect('/?error=sso_failed&message=' + encodeURIComponent('Failed to exchange authorization code for tokens'));
    }

    const tokenData = await tokenRes.json();
    const idClaims = oidc.parseJwtPayload(tokenData.id_token);

    // The ID token must answer this login: the nonce LayerLoft sent comes back in it.
    const cookieNonce = req.cookies.oidc_nonce;
    if (idClaims.nonce !== undefined && (!cookieNonce || idClaims.nonce !== cookieNonce)) {
      clearOidcCookies();
      return res.redirect('/?error=sso_failed&message=' + encodeURIComponent('The sign-in answer does not match this login. Please try again.'));
    }

    let userinfo = {};
    if (endpoints.userinfo_endpoint && tokenData.access_token) {
      try {
        const uRes = await fetch(endpoints.userinfo_endpoint, {
          headers: {
            'Authorization': 'Bearer ' + tokenData.access_token,
            'Accept': 'application/json',
            'User-Agent': 'LayerLoft-OIDC'
          }
        });
        if (uRes.ok) {
          userinfo = await uRes.json();
        }
      } catch (uiErr) {
        console.warn('OIDC Userinfo fetch warning:', uiErr.message);
      }
    }

    const sub = String(userinfo.sub || idClaims.sub || '').trim();
    if (!sub) {
      clearOidcCookies();
      return res.redirect('/?error=sso_failed&message=' + encodeURIComponent('Identity Provider did not provide a unique subject (sub) claim'));
    }

    const email = String(userinfo.email || idClaims.email || '').trim().toLowerCase();
    let username = String(
      userinfo.preferred_username ||
      userinfo.username ||
      userinfo.nickname ||
      idClaims.preferred_username ||
      idClaims.username ||
      idClaims.nickname ||
      (email ? email.split('@')[0] : '') ||
      ('sso_' + sub.slice(0, 8))
    ).trim();

    username = username.replace(/[^a-zA-Z0-9_\-\.]/g, '_').slice(0, 32) || ('sso_' + sub.slice(0, 8));

    const rawGroups = userinfo.groups || userinfo.roles || idClaims.groups || idClaims.roles || [];
    const mappedRole = oidc.resolveUserRole(rawGroups, config);

    let user = get('SELECT * FROM users WHERE oidc_sub = ?', [sub]);

    // An address the identity provider says it has not verified must not link to an
    // existing account: anyone could claim another person's address there.
    const emailVerified = userinfo.email_verified !== undefined ? userinfo.email_verified : idClaims.email_verified;
    const emailIsUnverified = emailVerified === false || emailVerified === 'false';

    if (!user && email && !emailIsUnverified) {
      user = get('SELECT * FROM users WHERE LOWER(email) = LOWER(?)', [email]);
      if (user) {
        run('UPDATE users SET oidc_sub = ? WHERE id = ?', [sub, user.id]);
        user.oidc_sub = sub;
      }
    }

    if (!user) {
      if (!config.oidc_auto_create_user) {
        clearOidcCookies();
        return res.redirect('/?error=sso_failed&message=' + encodeURIComponent('No matching LayerLoft account found and auto-provisioning is disabled'));
      }

      const totalUsers = get('SELECT COUNT(*) as c FROM users').c;
      const initialRole = totalUsers === 0 ? OWNER : mappedRole;

      let candidateUsername = username;
      let counter = 1;
      while (get('SELECT id FROM users WHERE LOWER(username) = LOWER(?)', [candidateUsername])) {
        candidateUsername = username + '_' + (counter++);
      }

      const disabledHash = '!oidc_' + crypto.randomBytes(16).toString('hex');
      const ins = run(
        'INSERT INTO users (username, email, password_hash, role, oidc_sub) VALUES (?, ?, ?, ?, ?)',
        [candidateUsername, email || null, disabledHash, initialRole, sub]
      );
      user = get('SELECT * FROM users WHERE id = ?', [ins.lastId]);
    } else {
      if (user.role !== OWNER && mappedRole && mappedRole !== user.role && (config.oidc_admin_group || config.oidc_uploader_group || config.oidc_viewer_group)) {
        run('UPDATE users SET role = ? WHERE id = ?', [mappedRole, user.id]);
        user.role = mappedRole;
      }
    }

    clearOidcCookies();

    const csrfToken = crypto.randomBytes(32).toString('hex');
    const token = jwt.sign({ id: user.id, role: user.role, csrfToken, tv: user.token_version || 0 }, getJwtSecret(), { expiresIn: '30d', jwtid: newLoginId() });

    res.cookie('pv_token', token, {
      httpOnly: true,
      secure: isHttps,
      sameSite: 'lax',
      maxAge: 30 * 24 * 60 * 60 * 1000
    });

    res.redirect('/?sso=1');
  } catch (err) {
    console.error('OIDC Callback error:', err);
    clearOidcCookies();
    res.redirect('/?error=sso_failed&message=' + encodeURIComponent(err.message || 'SSO authentication failed'));
  }
});


module.exports = router;
