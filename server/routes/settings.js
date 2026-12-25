const { can, isOwner, OWNER, PERMISSIONS, PERMISSION_KEYS, PERSONAL_PERMISSIONS, RoleError, listRoles, addRole, updateRole, deleteRole, resetBuiltInRole, isAssignableRole, mayGiveRole, permissionsOf, permissionsForRole } = require('../utils/roles');
const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { MULTER_NAME_OPTIONS } = require('../middleware/upload');
const restoreUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 500 * 1024 * 1024 }, ...MULTER_NAME_OPTIONS });
const infoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 100 * 1024 * 1024 }, ...MULTER_NAME_OPTIONS });

const { get, all, run } = require('../database');
const { normalizePrintersSetting, printersForBrowser, keepSavedApiKeys } = require('../utils/printers');
const { userPrintersText, saveUserPrintersText } = require('../utils/userSettings');

/**
 * Saves one account's printers from the JSON text a page sent (#67): a printer sent
 * without its API key keeps the one saved, and the sidebar temperature choice is
 * brought to the one setting. Returns the saved text.
 */
/**
 * Refuses printers whose Moonraker address is on the local network, unless the account
 * is the Owner (#67). Returns an error message, or null.
 */
async function localPrinterRefused(user, text) {
  const netGuard = require('../utils/netGuard');
  if (netGuard.mayUseLocal(user)) return null;
  let list = [];
  try { list = JSON.parse(String(text)); } catch (e) { return null; }
  if (!Array.isArray(list)) return null;
  for (const p of list) {
    if (!p || typeof p !== 'object' || !p.url) continue;
    try { await netGuard.checkAddress(String(p.url), { allowLocal: false }); } catch (e) { return `${p.name || 'A printer'}: ${e.message}`; }
  }
  return null;
}

function saveOwnPrinters(userId, text) {
  let next = keepSavedApiKeys(String(text), userPrintersText(userId));
  const normalized = normalizePrintersSetting(next);
  if (normalized !== null) next = normalized;
  saveUserPrintersText(userId, next);
  return next;
}
const { DB_PATH, DATA_DIR, LIBRARY_PATH, STORE_PATH, UPLOADS_DIR } = require('../config');
const { version: APP_VERSION } = require('../../package.json');

const LIBRARY_SCAN_REMOVED = 'LayerLoft no longer scans or syncs a library folder: it keeps its models in its own store and never changes your own files. Use Upload, Import Folder or "Copy into the store" instead.';
const { authenticate, getJwtSecret, forgetJwtSecret, newLoginId } = require('../middleware/auth');
const jwt = require('jsonwebtoken');
const { getSettingBool, hashFileStream, logEvent } = require('../utils/modelHelpers');
const { getBlockedIPs, unblockIP, authLimiter, revealLimiter } = require('../middleware/rateLimit');
const bcrypt = require('bcryptjs');
const { setupStoreCheck, setupScheduledBackups, runBackupNow } = require('../services/backgroundTasks');
const backups = require('../utils/backups');
const infoExport = require('../utils/infoExport');
const logger = require('../utils/logger');
const { viewableModelCondition } = require('../utils/modelFilters');

// ─── SUPPORT LINK ───────────────────────────────────────────────────────────
// The address behind the "Support" buttons (sidebar, About page, What's New).
// Empty by default, which hides the buttons. Only http and https addresses are
// kept, so the setting can't put a javascript: or other link on the page.
function cleanSupportUrl(value) {
  const v = String(value == null ? '' : value).trim();
  if (!v || v.length > 500) return '';
  try {
    const u = new URL(v);
    return (u.protocol === 'https:' || u.protocol === 'http:') ? u.href : '';
  } catch (e) {
    return '';
  }
}

// ─── PUBLIC CONFIG ──────────────────────────────────────────────────────────
router.get('/system/public-config', (req, res) => {
  const userCount = get('SELECT COUNT(*) as count FROM users').count;
  const oidcRow = get('SELECT value FROM system_settings WHERE key = "oidc_enabled"');
  const oidcLabelRow = get('SELECT value FROM system_settings WHERE key = "oidc_button_label"');
  const defaultLandingRow = get('SELECT value FROM system_settings WHERE key = "default_landing_page"');
  const defaultThemeRow = get('SELECT value FROM system_settings WHERE key = "default_theme"');
  const defaultAccentRow = get('SELECT value FROM system_settings WHERE key = "default_accent"');
  const supportUrlRow = get('SELECT value FROM system_settings WHERE key = "support_url"');

  const moduleToggles = [
    'enable_categories',
    'enable_collections',
    'enable_tags',
    'enable_favorites',
    'enable_browse',
    'enable_stats',
    'enable_format_pills',
    'enable_print_history',
    'enable_sharing',
    'enable_printers'
  ];
  const featureFlags = {};
  for (const flag of moduleToggles) {
    const row = get('SELECT value FROM system_settings WHERE key = ?', [flag]);
    featureFlags[flag] = row ? (row.value === 'true' || row.value === '1') : true;
  }

  res.json({
    open_registration: getSettingBool('open_registration') || userCount === 0,
    require_login_to_view: getSettingBool('require_login_to_view'),
    oidc_enabled: oidcRow ? (oidcRow.value === 'true' || oidcRow.value === '1') : false,
    oidc_button_label: (oidcLabelRow && oidcLabelRow.value) ? oidcLabelRow.value : 'Single Sign-On',
    default_landing_page: defaultLandingRow ? defaultLandingRow.value : 'dashboard',
    default_theme: defaultThemeRow ? defaultThemeRow.value : 'glass',
    default_accent: defaultAccentRow ? defaultAccentRow.value : 'blue',
    grid_density: require('../utils/userLook').siteLook().grid_size,
    version: APP_VERSION,
    support_url: cleanSupportUrl(supportUrlRow && supportUrlRow.value),
    ...featureFlags
  });
});

// ─── STORAGE LOCATIONS & USAGE ──────────────────────────────────────────────
// Where LayerLoft keeps its data and how much the model store holds, for the
// System & Storage page. Paths are the ones the server really uses (DATA_DIR,
// STORE_PATH), so the page is right when they are set to other folders.
router.get('/system/storage', authenticate, async (req, res) => {
  if (!can(req.user, 'manageSettings')) return res.status(403).json({ error: 'Forbidden' });
  try {
    const { storeUsage } = require('../utils/store');
    let databaseBytes = 0;
    try { databaseBytes = fs.statSync(DB_PATH).size; } catch (e) { /* not saved yet */ }
    res.json({
      data_dir: DATA_DIR,
      store_path: STORE_PATH,
      database_path: DB_PATH,
      database_bytes: databaseBytes,
      // A GyroidVault library folder left from before. Only shown when it exists:
      // LayerLoft only reads it, for "Copy into the store".
      old_library_path: fs.existsSync(LIBRARY_PATH) ? LIBRARY_PATH : null,
      store: await storeUsage()
    });
  } catch (err) {
    logger.error(`[Storage] Failed to read storage usage: ${err.message}`);
    res.status(500).json({ error: 'Failed to read storage usage' });
  }
});

// ─── 1-CLICK DATABASE BACKUP ────────────────────────────────────────────────
// The database plus anything left in data/uploads. Cover images of models in
// the store live in the store folder with the model, so the store backup holds them.
// The saved backups (#56) are made by the same function, so they are the same.
router.get('/system/backup', authenticate, (req, res) => {
  if (!can(req.user, 'manageBackups')) return res.status(403).json({ error: 'Forbidden' });
  try {
    const zipBuffer = backups.buildBackupZip();
    const dateStr = new Date().toISOString().slice(0, 10);
    const filename = `layerloft-backup-${dateStr}.zip`;

    logger.info('Backup', `Admin user "${req.user.username}" generated backup archive (${zipBuffer.length} bytes)`);

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', zipBuffer.length);
    res.send(zipBuffer);
  } catch (err) {
    logger.error('Backup', `Failed to generate backup: ${err.message}`);
    res.status(500).json({ error: 'Failed to generate backup archive' });
  }
});

/** Restores a backup ZIP and answers the request. Shared by upload and saved backups. */
async function restoreAndAnswer(req, res, buffer, mode, what) {
  try {
    const response = await backups.restoreBackupZip(buffer, mode, { logger });
    logger.info('Restore', `Admin "${req.user.username}" restored the database (${mode}) and ${response.uploadsRestored} uploads from ${what}`);
    // The schedule's settings are in the database, so read them again.
    setupScheduledBackups();
    // The restored database has its own login secret. Use it from now on, and give the
    // browser that restored a login signed with it (when its account is in the backup),
    // so nobody is signed out later, at the next restart, without knowing why.
    forgetJwtSecret();
    if (req.cookies && req.cookies.pv_token) {
      const account = get('SELECT * FROM users WHERE id = ? AND username = ?', [req.user.id, req.user.username]);
      if (account) {
        const token = jwt.sign({ id: account.id, role: account.role, csrfToken: req.user.csrfToken, tv: account.token_version || 0 }, getJwtSecret(), { expiresIn: '30d', jwtid: newLoginId() });
        res.cookie('pv_token', token, {
          httpOnly: true,
          secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
          sameSite: 'strict',
          maxAge: 30 * 24 * 60 * 60 * 1000
        });
      }
    }
    res.json(response);
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    logger.error('Restore', `Failed to restore backup: ${err.message}`);
    res.status(500).json({ error: 'Failed to restore backup archive: ' + err.message });
  }
}

router.post('/system/restore', authenticate, restoreUpload.single('backup'), async (req, res) => {
  if (!can(req.user, 'manageBackups')) return res.status(403).json({ error: 'Forbidden' });
  if (!req.file || !req.file.buffer) {
    return res.status(400).json({ error: 'No backup file uploaded' });
  }
  // databaseOnly (default, as before) or databaseAndStore, which also rolls back
  // the store's per-model meta.json files to match the restored database.
  const mode = req.body && req.body.mode ? String(req.body.mode) : 'databaseOnly';
  await restoreAndAnswer(req, res, req.file.buffer, mode, 'an uploaded backup');
});

// ─── SAVED AND SCHEDULED BACKUPS (#56) ──────────────────────────────────────
// Backups saved in the backups folder (default DATA_DIR/backups), by the schedule
// or "Back Up Now", each with a readable copy of the organizing info (#54). Only
// files with the names LayerLoft gives its backups are listed, sent or deleted.
router.get('/system/backups', authenticate, (req, res) => {
  if (!can(req.user, 'manageBackups')) return res.status(403).json({ error: 'Forbidden' });
  try {
    res.json({ settings: backups.scheduleSettings(), intervals: backups.INTERVAL_CHOICES, maxKeep: backups.MAX_KEEP, backups: backups.listBackups() });
  } catch (err) {
    logger.error('Backup', `Failed to list backups: ${err.message}`);
    res.status(500).json({ error: 'Failed to list the saved backups' });
  }
});

router.put('/system/backups/settings', authenticate, (req, res) => {
  if (!can(req.user, 'manageBackups')) return res.status(403).json({ error: 'Forbidden' });
  const body = req.body || {};
  const enabled = body.enabled === true || body.enabled === 'true';
  const hours = Number(body.hours);
  if (!backups.INTERVAL_CHOICES.includes(hours)) {
    return res.status(400).json({ error: `How often must be one of: ${backups.INTERVAL_CHOICES.join(', ')} hours` });
  }
  const keep = Number(body.keep);
  if (!Number.isInteger(keep) || keep < 1 || keep > backups.MAX_KEEP) {
    return res.status(400).json({ error: `Backups to keep must be a whole number from 1 to ${backups.MAX_KEEP}` });
  }
  let folder;
  try { folder = backups.cleanBackupFolder(body.folder); } catch (e) { return res.status(400).json({ error: e.message }); }
  try {
    backups.setSetting('backup_schedule_enabled', enabled ? 'true' : 'false');
    backups.setSetting('backup_schedule_hours', hours);
    backups.setSetting('backup_keep', keep);
    backups.setSetting('backup_folder', folder);
    setupScheduledBackups();
    logger.info('Backup', `Admin "${req.user.username}" set scheduled backups ${enabled ? `on, every ${hours} hours, keeping ${keep}` : 'off'}`);
    res.json({ success: true, settings: backups.scheduleSettings() });
  } catch (err) {
    logger.error('Backup', `Failed to save the backup settings: ${err.message}`);
    res.status(500).json({ error: 'Failed to save the backup settings' });
  }
});

router.post('/system/backups', authenticate, async (req, res) => {
  if (!can(req.user, 'manageBackups')) return res.status(403).json({ error: 'Forbidden' });
  try {
    const saved = await runBackupNow({ reason: 'manual' });
    logger.info('Backup', `Admin "${req.user.username}" saved a backup: ${saved.name}`);
    res.json({ success: true, backup: saved, settings: backups.scheduleSettings(), message: `Backup saved as ${saved.name}${saved.removed && saved.removed.length ? `, ${saved.removed.length} older removed` : ''}` });
  } catch (err) {
    res.status(500).json({ error: `The backup could not be saved: ${err.message}` });
  }
});

router.get('/system/backups/:name', authenticate, (req, res) => {
  if (!can(req.user, 'manageBackups')) return res.status(403).json({ error: 'Forbidden' });
  const file = backups.backupPath(req.params.name);
  if (!file) return res.status(404).json({ error: 'Backup not found' });
  res.download(file, path.basename(file));
});

router.post('/system/backups/:name/restore', authenticate, async (req, res) => {
  if (!can(req.user, 'manageBackups')) return res.status(403).json({ error: 'Forbidden' });
  const name = String(req.params.name || '');
  const file = backups.BACKUP_RE.test(name) ? backups.backupPath(name) : null;
  if (!file) return res.status(404).json({ error: 'Backup not found' });
  const mode = req.body && req.body.mode ? String(req.body.mode) : 'databaseOnly';
  let buffer;
  try { buffer = fs.readFileSync(file); } catch (e) { return res.status(500).json({ error: `Could not read the backup: ${e.message}` }); }
  await restoreAndAnswer(req, res, buffer, mode, `the saved backup ${name}`);
});

router.delete('/system/backups/:name', authenticate, (req, res) => {
  if (!can(req.user, 'manageBackups')) return res.status(403).json({ error: 'Forbidden' });
  const name = String(req.params.name || '');
  try {
    if (!backups.deleteBackup(name)) return res.status(404).json({ error: 'Backup not found' });
    logger.info('Backup', `Admin "${req.user.username}" deleted the saved backup ${name}`);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: `The backup could not be deleted: ${err.message}` });
  }
});

// ─── RESET TO STOCK ─────────────────────────────────────────────────────────
// Takes LayerLoft back to a new install, keeping only the Owner (the first account).
// Only the Owner may do it, with the word RESET and their own password, so a
// stolen login alone can't. Your own folders are never touched (server/utils/factoryReset.js).
router.post('/system/reset-to-stock', authLimiter, authenticate, async (req, res) => {
  const factoryReset = require('../utils/factoryReset');
  if (!isOwner(req.user)) {
    return res.status(403).json({ error: 'Only the Owner can reset LayerLoft' });
  }
  const { password, confirm } = req.body || {};
  if (String(confirm || '') !== factoryReset.CONFIRM_WORD) {
    return res.status(400).json({ error: `Type ${factoryReset.CONFIRM_WORD} to confirm the reset` });
  }
  if (!password) return res.status(400).json({ error: 'Enter your password to reset LayerLoft' });
  try {
    const owner = get('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
    if (!owner || !(await bcrypt.compare(String(password), owner.password_hash || ''))) {
      logger.warn('Reset', `A reset to stock was refused for "${req.user.username}": wrong password`);
      return res.status(403).json({ error: 'That password is not right' });
    }
    const deleteBackups = req.body.delete_backups === true || req.body.delete_backups === 'true';
    const result = await factoryReset.resetToStock({ deleteBackups });
    const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
    let message = `LayerLoft was reset to stock: ${plural(result.modelsRemoved, 'model')} removed`;
    if (deleteBackups) message += `, ${plural(result.backupsRemoved, 'backup file')} deleted`;
    if (result.errors.length) message += `. ${plural(result.errors.length, 'item')} could not be deleted: ${result.errors.slice(0, 5).join('; ')}`;
    logger.info('Reset', `${message} (by "${req.user.username}")`);
    logEvent(result.errors.length ? 'warning' : 'info', `${message}.`);
    // Every login was made with the old secret, this one too: log in again.
    res.clearCookie('pv_token');
    res.json({ success: true, ...result, message, loginAgain: true });
  } catch (err) {
    if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
    logger.error('Reset', `Reset to stock failed: ${err.message}`);
    res.status(500).json({ error: err.message || 'The reset failed' });
  }
});

// ─── SHOW A SAVED KEY ───────────────────────────────────────────────────────
// Settings shows saved API keys, tokens and passwords only as dots. The Owner
// (the first account) can read one back with the Show button beside it, after
// typing their own password, so a stolen login alone can't. The secret is only
// in this answer: it is never logged, and the browser is told not to keep it.
router.post('/system/secrets/reveal', revealLimiter, authenticate, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { secret, password } = req.body || {};
  // Each account may show its own printers', AI and Thingiverse keys (#67); every
  // other saved key is only for the Owner.
  const ownKey = /^(printer:|ai:|thingiverse$)/.test(String(secret || ''));
  if (!ownKey && !isOwner(req.user)) {
    return res.status(403).json({ error: 'Only the Owner can show saved keys' });
  }
  if (!password) return res.status(400).json({ error: 'Enter your password to show the saved key' });
  try {
    const owner = get('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
    if (!owner || !(await bcrypt.compare(String(password), owner.password_hash || ''))) {
      logger.warn('Secrets', `Showing a saved key was refused for "${req.user.username}": wrong password`);
      return res.status(403).json({ error: 'That password is not right' });
    }
    const found = require('../utils/savedSecrets').readSecret(secret, req.user);
    if (!found) return res.status(404).json({ error: 'Nothing is saved there' });
    logger.info('Secrets', `${isOwner(req.user) ? 'The Owner' : 'The account'} "${req.user.username}" showed the saved ${found.label}`);
    res.json({ secret: String(secret), label: found.label, value: found.value });
  } catch (err) {
    logger.error('Secrets', `Showing a saved key failed: ${err.message}`);
    res.status(500).json({ error: 'The saved key could not be read' });
  }
});

// ─── INFO EXPORT AND IMPORT (#54) ───────────────────────────────────────────
// The organizing info (categories, tags, materials, collections and each model's
// info) as a readable JSON file. Only database info: model files are never changed.
router.get('/system/info-export', authenticate, (req, res) => {
  if (!can(req.user, 'manageBackups')) return res.status(403).json({ error: 'Forbidden' });
  try {
    const body = Buffer.from(JSON.stringify(infoExport.buildInfoExport(), null, 2) + '\n');
    const filename = `layerloft-info-${new Date().toISOString().slice(0, 10)}.json`;
    logger.info('InfoExport', `Admin user "${req.user.username}" exported the organizing info (${body.length} bytes)`);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', body.length);
    res.send(body);
  } catch (err) {
    logger.error('InfoExport', `Failed to export the info: ${err.message}`);
    res.status(500).json({ error: 'Failed to export the info' });
  }
});

// Without apply=true this only answers what the import would do. With it, a backup
// of the database is saved in the backups folder first, then the info is imported.
router.post('/system/info-import', authenticate, infoUpload.single('info'), (req, res) => {
  if (!can(req.user, 'manageBackups')) return res.status(403).json({ error: 'Forbidden' });
  if (!req.file || !req.file.buffer) return res.status(400).json({ error: 'No info file uploaded' });
  const mode = req.body && req.body.mode ? String(req.body.mode) : 'merge';
  const apply = req.body && String(req.body.apply) === 'true';
  let info;
  try {
    info = infoExport.readInfoFile(req.file.buffer);
    if (!apply) {
      const { summary } = infoExport.planInfoImport(info, mode);
      return res.json({ applied: false, mode, summary, message: infoExport.summaryText(summary) });
    }
  } catch (err) {
    if (err instanceof infoExport.InfoImportError) return res.status(400).json({ error: err.message });
    logger.error('InfoImport', `Failed to read the info file: ${err.message}`);
    return res.status(500).json({ error: 'Failed to read the info file' });
  }
  let safety;
  try {
    safety = backups.saveBackup('before-import');
  } catch (err) {
    logger.error('InfoImport', `No backup could be saved before the import, so nothing was imported: ${err.message}`);
    return res.status(500).json({ error: `Nothing was imported: LayerLoft could not save a backup of the database first (${err.message})` });
  }
  try {
    const result = infoExport.applyInfoImport(info, mode, { userId: req.user.id });
    const message = `Imported (${mode}): ${infoExport.summaryText(result.summary)}. ${result.summary.willChange} model${result.summary.willChange === 1 ? '' : 's'} changed.`;
    logger.info('InfoImport', `Admin "${req.user.username}" imported organizing info (${mode}): ${infoExport.summaryText(result.summary)}; backup before it: ${safety.name}`);
    logEvent('info', `Organizing info imported (${mode}) by ${req.user.username}: ${result.summary.willChange} model${result.summary.willChange === 1 ? '' : 's'} changed. Backup before it: ${safety.name}`);
    res.json({ applied: true, mode, summary: result.summary, backup: safety.name, message });
  } catch (err) {
    if (err instanceof infoExport.InfoImportError) return res.status(400).json({ error: err.message });
    logger.error('InfoImport', `The import failed and was rolled back: ${err.message}`);
    res.status(500).json({ error: `The import failed and nothing was changed: ${err.message}` });
  }
});

// ─── SYSTEM SETTINGS ────────────────────────────────────────────────────────
router.get('/settings/system', authenticate, (req, res) => {
  if (!can(req.user, 'manageSettings')) return res.status(403).json({ error: 'Forbidden' });
  // SMTP has its own route; the AI settings (with their API keys) have /api/ai/settings.
  const settings = all("SELECT * FROM system_settings WHERE key NOT LIKE 'smtp_%' AND substr(key, 1, 3) <> 'ai_' AND substr(key, 1, 6) <> 'roles_' AND key <> 'jwt_secret'");
  const config = {};
  settings.forEach(s => {
    if (s.key === 'oidc_client_secret') {
      config[s.key] = s.value ? '••••••••' : '';
      config.oidc_has_secret = Boolean(s.value);
    } else {
      config[s.key] = s.value;
    }
  });
  // The printers are the account's own (#67). Their Moonraker API keys stay on the
  // server (has_api_key instead).
  config.printers = printersForBrowser(userPrintersText(req.user.id));
  res.json(config);
});

router.post('/settings/system', authenticate, async (req, res) => {
  if (!can(req.user, 'manageSettings')) return res.status(403).json({ error: 'Forbidden' });
  try {
    const config = req.body;
    if (config.support_url !== undefined) {
      const raw = String(config.support_url).trim();
      const clean = cleanSupportUrl(raw);
      if (raw && !clean) {
        return res.status(400).json({ error: 'The support link must be a web address that starts with https:// (or http://), or empty to hide the Support buttons.' });
      }
      config.support_url = clean;
    }
    if (config.printers !== undefined) {
      // The printers are the account's own (#67), not a setting for everyone. The page
      // never gets the saved API keys, so a printer sent without one keeps its own.
      if (!can(req.user, 'addOwnPrinters')) return res.status(403).json({ error: 'Your role can\'t add printers of its own' });
      const localRefused = await localPrinterRefused(req.user, config.printers);
      if (localRefused) return res.status(400).json({ error: localRefused });
      saveOwnPrinters(req.user.id, config.printers);
      delete config.printers;
    }
    for (const [key, value] of Object.entries(config)) {
      if (key === 'oidc_client_secret' && (value === '••••••••' || value === '')) {
        continue;
      }
      // The AI settings are checked and saved by /api/ai/settings only, and the
      // backup settings by /api/system/backups/settings.
      if (key.startsWith('ai_') || key.startsWith('backup_') || key.startsWith('roles_') || key === 'jwt_secret') continue;
      run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [key, String(value)]);
    }
    
    // Refresh the scheduled library check of the store if its interval changed
    if (config.store_check_interval !== undefined) {
      setupStoreCheck();
    }

    // If deep ZIP scanning was disabled, purge any previously indexed virtual archive entries (#78)
    if (config.scan_zip_archives !== undefined && String(config.scan_zip_archives) !== 'true' && String(config.scan_zip_archives) !== '1') {
      run('DELETE FROM files WHERE is_archive_entry = 1');
    }
    
    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed to save system settings' });
  }
});

// ─── PRINTER BEDS ───────────────────────────────────────────────────────────
// The logged-in account's own printers' names and bed sizes (#67), for the bed check
// on the model page and the "Fits on" filter (#59). A guest has none. The Moonraker
// address and API key stay on the server. Empty when the Printers module is turned off.
router.get('/printers', (req, res) => {
  try {
    const toggle = get("SELECT value FROM system_settings WHERE key = 'enable_printers'");
    if (toggle && !(toggle.value === 'true' || toggle.value === '1')) return res.json([]);
    const printers = req.user ? require('../utils/userSettings').userPrinters(req.user.id) : [];
    const BedCheck = require('../../public/js/bed-check.js');
    res.json(printers.filter(p => p && p.id != null).map(p => {
      const bed = BedCheck.bedOf(p);
      return {
        id: String(p.id),
        name: String(p.name || 'Printer'),
        bed_width: bed ? bed.x : null,
        bed_depth: bed ? bed.y : null,
        bed_height: bed ? bed.z : null,
        has_connection: Boolean(p.url)
      };
    }));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed to read the printers' });
  }
});

// ─── MY PRINTERS (#67) ──────────────────────────────────────────────────────
// Each account's own printers: only that account sees and uses them, admins
// included. The Moonraker API keys never go to the browser (has_api_key instead);
// the account reads one back with its password (POST /api/system/secrets/reveal).
const MAX_OWN_PRINTERS = 50;

// ─── EACH PERSON'S LOOK (#67) ───────────────────────────────────────────────
// Theme, accent, start page, Models view, grid size and what the cards show. Anyone
// signed in may choose their own; a guest reads the site's defaults.
router.get('/me/look', (req, res) => {
  try {
    res.json(require('../utils/userLook').lookFor(req.user ? req.user.id : null));
  } catch (e) {
    res.status(500).json({ error: 'Failed to read the look settings' });
  }
});

router.put('/me/look', authenticate, (req, res) => {
  try {
    res.json(require('../utils/userLook').saveLook(req.user.id, (req.body || {}).look));
  } catch (e) {
    if (e.status === 400) return res.status(400).json({ error: e.message });
    res.status(500).json({ error: 'Failed to save the look settings' });
  }
});

router.get('/me/printers', authenticate, (req, res) => {
  let printers = [];
  try { printers = JSON.parse(printersForBrowser(userPrintersText(req.user.id))); } catch (e) { printers = []; }
  res.json({ printers: Array.isArray(printers) ? printers : [], canAdd: can(req.user, 'addOwnPrinters') });
});

router.put('/me/printers', authenticate, async (req, res) => {
  if (!can(req.user, 'addOwnPrinters')) return res.status(403).json({ error: 'Your role can\'t add printers of its own' });
  const list = req.body && req.body.printers;
  if (!Array.isArray(list)) return res.status(400).json({ error: 'printers must be a list' });
  if (list.length > MAX_OWN_PRINTERS) return res.status(400).json({ error: `You can save at most ${MAX_OWN_PRINTERS} printers` });
  const ids = new Set();
  for (const p of list) {
    if (!p || typeof p !== 'object' || Array.isArray(p)) return res.status(400).json({ error: 'Each printer must be an object' });
    if (typeof p.id !== 'string' || !p.id.trim() || p.id.length > 100) return res.status(400).json({ error: 'Each printer needs an id of up to 100 characters' });
    if (ids.has(p.id)) return res.status(400).json({ error: `Two printers have the id ${p.id}` });
    ids.add(p.id);
    if (p.url !== undefined && p.url !== '' && !/^https?:\/\/[^\s]+$/i.test(String(p.url))) return res.status(400).json({ error: 'A printer\'s Moonraker address must start with http:// or https://' });
  }
  try {
    const localRefused = await localPrinterRefused(req.user, JSON.stringify(list));
    if (localRefused) return res.status(400).json({ error: localRefused });
    saveOwnPrinters(req.user.id, JSON.stringify(list));
    let printers = [];
    try { printers = JSON.parse(printersForBrowser(userPrintersText(req.user.id))); } catch (e) { printers = []; }
    res.json({ printers });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed to save your printers' });
  }
});

// ─── BLOCKED IPS ────────────────────────────────────────────────────────────
router.get('/system/blocked-ips', authenticate, (req, res) => {
  if (!can(req.user, 'manageSettings')) return res.status(403).json({ error: 'Forbidden' });
  res.json(getBlockedIPs());
});

router.post('/system/unblock-ip', authenticate, async (req, res) => {
  if (!can(req.user, 'manageSettings')) return res.status(403).json({ error: 'Forbidden' });
  const { ip } = req.body;
  if (!ip) return res.status(400).json({ error: 'IP address required' });
  await unblockIP(String(ip));
  res.json({ success: true, message: `IP ${ip} unblocked successfully` });
});

// ─── DUPLICATES SCANNER ─────────────────────────────────────────────────────
router.get('/system/duplicates', authenticate, async (req, res) => {
  if (!can(req.user, 'organizeLibrary')) return res.status(403).json({ error: 'Forbidden' });
  const startTime = Date.now();
  try {
    logger.info('Duplicates', 'Starting scan for duplicate files...');
    
    // Efficiently query only file sizes that appear 2 or more times (using SQLite index)
    const duplicateSizes = all(`
      SELECT file_size 
      FROM files 
      WHERE file_size > 0 
      GROUP BY file_size 
      HAVING COUNT(*) > 1
    `).map(r => r.file_size);

    if (duplicateSizes.length === 0) {
      logger.info('Duplicates', 'Duplicate scan complete: no candidate files share identical file sizes.');
      return res.json({ success: true, duplicatesCount: 0, groups: [] });
    }

    logger.info('Duplicates', `Found ${duplicateSizes.length} file size groups with potential duplicates. Hashing candidate files...`);

    const duplicateGroups = [];
    let totalHashed = 0;

    for (const size of duplicateSizes) {
      const candidateFiles = all(`
        SELECT f.id, f.filename, f.original_name, f.file_size, f.file_type, f.library_path, f.model_id, m.name as model_name
        FROM files f
        LEFT JOIN models m ON f.model_id = m.id
        WHERE f.file_size = ?
      `, [size]);

      if (candidateFiles.length < 2) continue;

      const hashGroups = {};
      for (const f of candidateFiles) {
        const filePath = f.library_path || path.join(UPLOADS_DIR, f.filename);
        if (!fs.existsSync(filePath)) continue;

        try {
          // Stream-based SHA256 hashing (memory-safe: uses 64KB chunks instead of loading multi-GB buffers)
          const hash = await hashFileStream(filePath);
          totalHashed++;
          if (!hashGroups[hash]) hashGroups[hash] = [];
          hashGroups[hash].push(f);
        } catch (err) {
          logger.warn('Duplicates', `Failed to hash ${filePath}: ${err.message}`);
        }

        // Cooperative yield to keep event loop and HTTP server responsive
        await new Promise(resolve => setImmediate(resolve));
      }

      for (const [hash, matchingFiles] of Object.entries(hashGroups)) {
        if (matchingFiles.length > 1) {
          duplicateGroups.push({
            hash,
            size: Number(size),
            files: matchingFiles
          });
        }
      }
    }

    const duration = Date.now() - startTime;
    logger.info('Duplicates', `Duplicate scan completed in ${duration}ms. Hashed ${totalHashed} files, found ${duplicateGroups.length} duplicate groups.`);

    res.json({ success: true, duplicatesCount: duplicateGroups.length, groups: duplicateGroups });
  } catch (e) {
    logger.error('Duplicates', 'Duplicate scan error:', e);
    res.status(500).json({ error: 'Failed to scan for duplicate files' });
  }
});

// ─── SMTP SETTINGS ──────────────────────────────────────────────────────────
router.get('/settings/smtp', authenticate, (req, res) => {
  if (!can(req.user, 'manageSettings')) return res.status(403).json({ error: 'Forbidden' });
  const settings = all('SELECT * FROM system_settings WHERE key LIKE "smtp_%" OR key = "instance_url"');
  const config = {};
  settings.forEach(s => {
    if (s.key === 'smtp_pass') {
      config[s.key] = s.value ? '••••••••' : '';
      config.smtp_has_pass = Boolean(s.value);
    } else {
      config[s.key] = s.value;
    }
  });
  res.json(config);
});

router.post('/settings/smtp', authenticate, (req, res) => {
  if (!can(req.user, 'manageSettings')) return res.status(403).json({ error: 'Forbidden' });
  try {
    const config = req.body || {};
    // Only the mail settings and the web address links in mails use. Any other key
    // (the login secret, say) is never written from here.
    const entries = Object.entries(config).filter(([key]) => key.startsWith('smtp_') || key === 'instance_url');
    for (const [key, value] of entries) {
      if (value !== null && typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
        return res.status(400).json({ error: `The value of ${key} must be text` });
      }
    }
    const cleanUrl = config.instance_url === undefined ? undefined : require('../utils/email').cleanInstanceUrl(config.instance_url);
    if (cleanUrl === null) {
      return res.status(400).json({ error: 'The web address must start with http:// or https://, with no user name, ? or # in it' });
    }
    for (const [key, value] of entries) {
      if (key === 'smtp_pass' && (value === '••••••••' || value === '')) {
        continue; // Keep existing stored password when mask is submitted
      }
      run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [key, key === 'instance_url' ? cleanUrl : String(value)]);
    }
    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed to save SMTP settings' });
  }
});

router.post('/settings/smtp/test', authenticate, async (req, res) => {
  if (!can(req.user, 'manageSettings')) return res.status(403).json({ error: 'Forbidden' });
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: 'Email is required' });
    const { sendTestEmail } = require('../utils/email');
    await sendTestEmail(email);
    res.json({ success: true });
  } catch (e) { 
    console.error(e); 
    res.status(500).json({ error: e.message || 'Failed to send test email' }); 
  }
});

// ─── USERS MANAGEMENT ───────────────────────────────────────────────────────
router.get('/users', authenticate, (req, res) => {
  if (!can(req.user, 'manageUsers')) return res.status(403).json({ error: 'Forbidden' });
  try {
    res.json(all('SELECT id, username, email, role FROM users ORDER BY username ASC'));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

// May `actor` act on the account `target` (change its role or delete it)? The Owner may,
// for anyone but itself. Anyone else only for an account whose role has nothing the
// actor's lacks, so an account that manages users can't touch one that can do more.
function mayManageAccount(actor, target) {
  if (isOwner(actor)) return true;
  const mine = permissionsOf(actor);
  // A personal permission (like adding your own printers) gives no say over anyone else.
  return permissionsForRole(target.role).every(p => mine.includes(p) || PERSONAL_PERMISSIONS.includes(p));
}

router.put('/users/:id/role', authenticate, (req, res) => {
  if (!can(req.user, 'manageUsers')) return res.status(403).json({ error: 'Forbidden' });
  const userId = parseInt(req.params.id, 10);
  const { role } = req.body;
  
  // The Owner's role never changes, and nobody else can be made the Owner.
  const target = get('SELECT id, role FROM users WHERE id = ?', [userId]);
  if (!target) return res.status(404).json({ error: 'That account no longer exists' });
  if (isOwner(target)) return res.status(400).json({ error: 'The Owner\'s role can\'t be changed' });
  if (!isAssignableRole(role)) return res.status(400).json({ error: 'Invalid role' });
  if (!isOwner(req.user) && userId === req.user.id) return res.status(400).json({ error: 'You can\'t change your own role' });
  if (!mayManageAccount(req.user, target)) return res.status(403).json({ error: 'That account\'s role can do things yours can\'t, so only the Owner can change it' });
  if (!mayGiveRole(req.user, role)) return res.status(403).json({ error: 'That role can do things yours can\'t, so only the Owner can give it' });
  
  try {
    run('UPDATE users SET role = ? WHERE id = ?', [role, userId]);
    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed to update user role' });
  }
});

router.delete('/users/:id', authenticate, (req, res) => {
  if (!can(req.user, 'manageUsers')) return res.status(403).json({ error: 'Forbidden' });
  const userId = parseInt(req.params.id, 10);
  const target = get('SELECT id, role FROM users WHERE id = ?', [userId]);
  
  if (isOwner(target)) return res.status(400).json({ error: 'The Owner can\'t be deleted' });
  if (userId === req.user.id) return res.status(400).json({ error: 'Cannot delete yourself' });
  if (target && !mayManageAccount(req.user, target)) return res.status(403).json({ error: 'That account\'s role can do things yours can\'t, so only the Owner can delete it' });
  
  try {
    run('DELETE FROM users WHERE id = ?', [userId]);
    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

// ─── ROLES ──────────────────────────────────────────────────────────────────
// Every signed-in account may read the roles (the page names roles with them).
// Only the Owner may add, change or delete one.

const OWNER_ROLE_INFO = { id: OWNER, name: 'Owner', description: 'The first account. Everything with no limits, also showing saved keys and resetting LayerLoft. It can\'t be deleted or changed', builtIn: true, locked: true };

router.get('/roles', authenticate, (req, res) => {
  const roles = [{ ...OWNER_ROLE_INFO, permissions: [...PERMISSION_KEYS] }, ...listRoles()];
  if (can(req.user, 'manageUsers')) {
    // How many accounts have each role ('user' counts as Uploader), and which roles this account may give.
    const counts = {};
    for (const row of all('SELECT role, COUNT(*) AS n FROM users GROUP BY role')) {
      const id = row.role === 'user' ? 'uploader' : row.role;
      counts[id] = (counts[id] || 0) + Number(row.n);
    }
    for (const r of roles) {
      r.userCount = counts[r.id] || 0;
      r.canGive = mayGiveRole(req.user, r.id);
    }
  }
  res.json({ permissions: PERMISSIONS, roles, canEdit: isOwner(req.user) });
});

const ownerOnly = (req, res, next) => {
  if (!isOwner(req.user)) return res.status(403).json({ error: 'Only the Owner can change roles' });
  next();
};
const roleAnswer = (res, fn) => {
  try {
    res.json(fn());
  } catch (e) {
    if (e instanceof RoleError) return res.status(e.status).json({ error: e.message });
    console.error(e);
    res.status(500).json({ error: 'Failed to save the role' });
  }
};

router.post('/roles', authenticate, ownerOnly, (req, res) => {
  const { name, description, permissions } = req.body || {};
  roleAnswer(res, () => ({ success: true, role: addRole({ name, description, permissions }) }));
});

router.put('/roles/:id', authenticate, ownerOnly, (req, res) => {
  const { name, description, permissions } = req.body || {};
  roleAnswer(res, () => ({ success: true, role: updateRole(req.params.id, { name, description, permissions }) }));
});

router.post('/roles/:id/reset', authenticate, ownerOnly, (req, res) => {
  roleAnswer(res, () => ({ success: true, role: resetBuiltInRole(req.params.id) }));
});

router.delete('/roles/:id', authenticate, ownerOnly, (req, res) => {
  roleAnswer(res, () => ({ success: true, movedToViewer: deleteRole(req.params.id) }));
});

// ─── OLD LIBRARY SCANNER (removed) ──────────────────────────────────────────
// GyroidVault scanned and synced a library folder. LayerLoft doesn't, so these
// answer 410 Gone with a message instead of a bare 404 for older scripts.
for (const [method, route] of [['post', '/library/scan'], ['get', '/library/scan/status'], ['post', '/library/scan/cancel'], ['post', '/library/sync']]) {
  router[method](route, authenticate, (req, res) => res.status(410).json({ error: LIBRARY_SCAN_REMOVED }));
}

// ─── UPDATES & RELEASE NOTES ────────────────────────────────────────────────
let lastUpdateCheck = { time: 0, data: null };

router.get('/system/updates', async (req, res) => {
  try {
    const pkg = require('../../package.json');
    const currentVersion = pkg.version;
    
    // Cache for 1 hour to stay under GitHub rate limits
    if (lastUpdateCheck.data && (Date.now() - lastUpdateCheck.time < 3600000)) {
      return res.json({ ...lastUpdateCheck.data, currentVersion });
    }

    const githubRes = await fetch('https://api.github.com/repos/RrrrobertB1992/LayerLoft/releases/latest', {
      headers: { 'User-Agent': 'LayerLoft-Server' }
    });
    
    if (githubRes.ok) {
      const release = await githubRes.json();
      const latestVersion = release.tag_name.replace('v', '');
      const data = {
        latestVersion,
        hasUpdate: latestVersion.localeCompare(currentVersion, undefined, { numeric: true }) > 0,
        changelog: release.body,
        published_at: release.published_at,
        url: release.html_url
      };
      lastUpdateCheck = { time: Date.now(), data };
      res.json({ ...data, currentVersion });
    } else {
      const data = {
        latestVersion: currentVersion,
        hasUpdate: false,
        changelog: '',
        url: 'https://github.com/RrrrobertB1992/LayerLoft'
      };
      res.json({ ...data, currentVersion });
    }
  } catch (e) {
    console.error('Update check failed:', e);
    res.status(500).json({ error: 'Failed to check for updates' });
  }
});

router.get('/system/release-notes', (req, res) => {
  try {
    const rootDir = path.join(__dirname, '..', '..');
    const files = fs.readdirSync(rootDir).filter(f => f.startsWith('Release_Notes_') && f.endsWith('.md'));
    files.sort((a, b) => {
      const vA = a.match(/Release_Notes_v?([\d\.]+)\.md/i)?.[1] || '';
      const vB = b.match(/Release_Notes_v?([\d\.]+)\.md/i)?.[1] || '';
      return vB.localeCompare(vA, undefined, { numeric: true });
    });

    const notes = files.map(filename => {
      const match = filename.match(/Release_Notes_v?([\d\.]+)\.md/i);
      const version = match ? match[1] : filename;
      const content = fs.readFileSync(path.join(rootDir, filename), 'utf8');
      
      const titleMatch = content.match(/^#\s+(.+)$/m);
      const dateMatch = content.match(/\*\*Release Date:\*\*\s*(.+)$/m);
      const title = titleMatch ? titleMatch[1].trim() : `LayerLoft v${version}`;
      const releaseDate = dateMatch ? dateMatch[1].trim() : '';

      return { version, filename, content, title, releaseDate };
    });

    res.json({ notes });
  } catch (e) {
    console.error('Failed to get release notes:', e);
    res.status(500).json({ error: 'Failed to read release notes' });
  }
});

// ─── SYSTEM LOGS ────────────────────────────────────────────────────────────
router.get('/system/logs', authenticate, (req, res) => {
  if (!can(req.user, 'viewLogs')) return res.status(403).json({ error: 'Forbidden' });
  try {
    res.json(all('SELECT * FROM system_logs ORDER BY created_at DESC LIMIT 100'));
  } catch (e) {
    res.status(500).json({ error: 'Failed to fetch logs' });
  }
});

router.delete('/system/logs', authenticate, (req, res) => {
  if (!can(req.user, 'viewLogs')) return res.status(403).json({ error: 'Forbidden' });
  try {
    run('DELETE FROM system_logs');
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to clear logs' });
  }
});

// ─── STATS ──────────────────────────────────────────────────────────────────
router.get('/stats', (req, res) => {
  try {
    const totalModels = get('SELECT COUNT(*) as c FROM models').c;
    const totalFiles = get('SELECT COUNT(*) as c FROM files').c;
    const totalPrints = get('SELECT COUNT(*) as c FROM print_history').c;
    const successfulPrints = get('SELECT COUNT(*) as c FROM print_history WHERE successful=1').c;
    const printedModels = get('SELECT COUNT(DISTINCT model_id) as c FROM print_history').c;
    const totalSize = get('SELECT COALESCE(SUM(file_size),0) as s FROM files').s;
    // Recent models and prints name models, so they follow the same rule as the Models
    // page: a model only in someone else's private collection is left out (#110).
    const viewable = viewableModelCondition(req.user);
    const viewWhere = viewable ? `WHERE ${viewable.sql}` : '';
    const viewParams = viewable ? viewable.params : [];
    const recentModels = all(`SELECT m.*,c.name as category_name,c.color as category_color FROM models m LEFT JOIN categories c ON m.category_id=c.id ${viewWhere} ORDER BY m.created_at DESC LIMIT 5`, viewParams);
    const recentPrints = all(`SELECT ph.*,m.name as model_name,mat.name as material_name FROM print_history ph JOIN models m ON ph.model_id=m.id LEFT JOIN materials mat ON ph.material_id=mat.id ${viewWhere} ORDER BY ph.printed_at DESC LIMIT 5`, viewParams);
    const materialUsage = all('SELECT mat.name,COUNT(ph.id) as count FROM materials mat JOIN print_history ph ON ph.material_id=mat.id GROUP BY mat.id ORDER BY count DESC LIMIT 5');
    res.json({
      totalModels, totalFiles, totalPrints, successfulPrints, printedModels,
      successRate: totalPrints > 0 ? Math.round((successfulPrints / totalPrints) * 100) : 0,
      totalSize, recentModels, recentPrints, materialUsage,
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed to fetch stats' });
  }
});


// ─── OIDC SETTINGS TEST (Discussion #65) ──────────────────────────────────
router.post('/settings/oidc/test', authenticate, async (req, res) => {
  if (!can(req.user, 'manageSettings')) return res.status(403).json({ error: 'Forbidden' });
  try {
    const { issuer_url } = req.body;
    const url = issuer_url || get('SELECT value FROM system_settings WHERE key = "oidc_issuer_url"')?.value;
    if (!url) return res.status(400).json({ error: 'OIDC Issuer URL is required' });

    const oidc = require('../utils/oidc');
    const endpoints = await oidc.discoverOidcEndpoints(url, true);
    res.json({ success: true, endpoints });
  } catch (err) {
    console.error('OIDC Discovery test failed:', err);
    res.status(400).json({ error: err.message || 'Failed to discover OIDC endpoints' });
  }
});

module.exports = router;
