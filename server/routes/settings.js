const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const AdmZip = require('adm-zip');
const multer = require('multer');
const { MULTER_NAME_OPTIONS } = require('../middleware/upload');
const restoreUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 500 * 1024 * 1024 }, ...MULTER_NAME_OPTIONS });

const { get, all, run, saveDb, initDatabase } = require('../database');
const { DB_PATH, DATA_DIR, LIBRARY_PATH, STORE_PATH, UPLOADS_DIR } = require('../config');
const { version: APP_VERSION } = require('../../package.json');

const LIBRARY_SCAN_REMOVED = 'LayerLoft no longer scans or syncs a library folder: it keeps its models in its own store and never changes your own files. Use Upload, Import Folder or "Copy into the store" instead.';
const { authenticate } = require('../middleware/auth');
const { getSettingBool, hashFileStream } = require('../utils/modelHelpers');
const { getBlockedIPs, unblockIP } = require('../middleware/rateLimit');
const { setupStoreCheck } = require('../services/backgroundTasks');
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
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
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
router.get('/system/backup', authenticate, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
  try {
    // 1. Force flush current SQLite memory state synchronously to disk
    saveDb(true);

    const zip = new AdmZip();

    // 2. Add SQLite database
    if (fs.existsSync(DB_PATH)) {
      zip.addLocalFile(DB_PATH, '', 'layerloft.db');
    }

    // 3. Add data/uploads (covers of models that are not in the store) if it has anything
    if (fs.existsSync(UPLOADS_DIR)) {
      const files = fs.readdirSync(UPLOADS_DIR);
      if (files.length > 0) {
        zip.addLocalFolder(UPLOADS_DIR, 'uploads');
      }
    }

    const dateStr = new Date().toISOString().slice(0, 10);
    const filename = `layerloft-backup-${dateStr}.zip`;
    const zipBuffer = zip.toBuffer();

    logger.info(`[Backup] Admin user "${req.user.username}" generated backup archive (${zipBuffer.length} bytes)`);

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', zipBuffer.length);
    res.send(zipBuffer);
  } catch (err) {
    logger.error(`[Backup] Failed to generate backup: ${err.message}`);
    res.status(500).json({ error: 'Failed to generate backup archive' });
  }
});

router.post('/system/restore', authenticate, restoreUpload.single('backup'), async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
  try {
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ error: 'No backup file uploaded' });
    }
    // databaseOnly (default, as before) or databaseAndStore, which also rolls back
    // the store's per-model meta.json files to match the restored database.
    const mode = req.body && req.body.mode ? String(req.body.mode) : 'databaseOnly';
    if (mode !== 'databaseOnly' && mode !== 'databaseAndStore') {
      return res.status(400).json({ error: 'Unknown restore mode: use databaseOnly or databaseAndStore' });
    }

    const zip = new AdmZip(req.file.buffer);
    const entries = zip.getEntries();
    
    // Find layerloft.db in the zip
    const dbEntry = entries.find(e => !e.isDirectory && (e.entryName === 'layerloft.db' || e.entryName.endsWith('/layerloft.db')));
    if (!dbEntry) {
      return res.status(400).json({ error: 'Invalid backup: layerloft.db not found in ZIP archive' });
    }

    const dbBuffer = dbEntry.getData();
    // Validate SQLite header: "SQLite format 3\0" (16 bytes)
    const magicHeader = Buffer.from('SQLite format 3\0');
    if (dbBuffer.length < 16 || !dbBuffer.subarray(0, 16).equals(magicHeader)) {
      return res.status(400).json({ error: 'Corrupt or invalid SQLite database file in archive' });
    }

    // Safety backup of existing database file if it exists
    if (fs.existsSync(DB_PATH)) {
      try {
        fs.copyFileSync(DB_PATH, DB_PATH + '.bak');
      } catch (err) {
        logger.warn(`Failed to create .bak backup before restore: ${err.message}`);
      }
    }

    // Write new database file to DB_PATH
    fs.writeFileSync(DB_PATH, dbBuffer);

    // Extract uploads if present in the ZIP
    let extractedUploadsCount = 0;
    for (const entry of entries) {
      if (!entry.isDirectory && (entry.entryName.startsWith('uploads/') || entry.entryName.startsWith('uploads\\'))) {
        const relName = entry.entryName.replace(/^uploads[\\\/]/, '');
        // Guard against path traversal
        const safeBase = path.basename(relName);
        if (safeBase) {
          const targetPath = path.join(UPLOADS_DIR, safeBase);
          fs.writeFileSync(targetPath, entry.getData());
          extractedUploadsCount++;
        }
      }
    }

    // Re-initialize database connection with the new DB
    await initDatabase();

    let message = extractedUploadsCount ? `Database and ${extractedUploadsCount} picture${extractedUploadsCount === 1 ? '' : 's'} restored successfully` : 'Database restored successfully';
    const response = { success: true, mode, uploadsRestored: extractedUploadsCount };
    if (mode === 'databaseAndStore') {
      // Roll the store's meta.json files back too, so `npm run rebuild` can't bring back
      // what the restore took away. Models the restored database doesn't know are moved aside.
      const { matchStoreToDb } = require('../utils/store');
      const s = await matchStoreToDb();
      response.store = { updated: s.updated, movedAway: s.movedAway, failed: s.failed, missingFolders: s.missingFolders, keptIn: s.keptIn };
      const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
      message += `. Store: info of ${plural(s.updated, 'model')} rolled back`;
      if (s.movedAway) message += `, ${plural(s.movedAway, 'model')} not in the backup set aside`;
      if (s.failed) message += `, ${plural(s.failed, 'model')} could not be updated`;
      if (s.keptIn) message += ` (old copies kept in ${s.keptIn})`;
      if (s.errors.length) logger.warn(`[Restore] Store could not be matched for ${s.errors.length} folders: ${s.errors.map(e => `${e.dir}: ${e.error}`).join('; ')}`);
    }
    response.message = message;

    logger.info(`[Restore] Admin "${req.user.username}" restored the database (${mode}) and ${extractedUploadsCount} uploads from backup`);
    res.json(response);
  } catch (err) {
    logger.error(`[Restore] Failed to restore backup: ${err.message}`);
    res.status(500).json({ error: 'Failed to restore backup archive: ' + err.message });
  }
});

// ─── SYSTEM SETTINGS ────────────────────────────────────────────────────────
router.get('/settings/system', authenticate, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
  // SMTP has its own route; the AI settings (with their API keys) have /api/ai/settings.
  const settings = all("SELECT * FROM system_settings WHERE key NOT LIKE 'smtp_%' AND substr(key, 1, 3) <> 'ai_'");
  const config = {};
  settings.forEach(s => {
    if (s.key === 'oidc_client_secret') {
      config[s.key] = s.value ? '••••••••' : '';
      config.oidc_has_secret = Boolean(s.value);
    } else {
      config[s.key] = s.value;
    }
  });
  res.json(config);
});

router.post('/settings/system', authenticate, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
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
    for (const [key, value] of Object.entries(config)) {
      if (key === 'oidc_client_secret' && (value === '••••••••' || value === '')) {
        continue;
      }
      // The AI settings are checked and saved by /api/ai/settings only.
      if (key.startsWith('ai_')) continue;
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
// The saved printers' names and bed sizes, for the bed check on the model page and
// the "Fits on" filter (#59). Anyone who can see the models may read it; the
// Moonraker address and API key stay in the admin-only settings. Empty when the
// Printers module is turned off.
router.get('/printers', (req, res) => {
  try {
    const toggle = get("SELECT value FROM system_settings WHERE key = 'enable_printers'");
    if (toggle && !(toggle.value === 'true' || toggle.value === '1')) return res.json([]);
    const row = get("SELECT value FROM system_settings WHERE key = 'printers'");
    let printers = [];
    try { printers = JSON.parse((row && row.value) || '[]'); } catch (e) { printers = []; }
    if (!Array.isArray(printers)) printers = [];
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

// ─── BLOCKED IPS ────────────────────────────────────────────────────────────
router.get('/system/blocked-ips', authenticate, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
  res.json(getBlockedIPs());
});

router.post('/system/unblock-ip', authenticate, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
  const { ip } = req.body;
  if (!ip) return res.status(400).json({ error: 'IP address required' });
  unblockIP(ip);
  res.json({ success: true, message: `IP ${ip} unblocked successfully` });
});

// ─── DUPLICATES SCANNER ─────────────────────────────────────────────────────
router.get('/system/duplicates', authenticate, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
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
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
  const settings = all('SELECT * FROM system_settings WHERE key LIKE "smtp_%"');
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
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
  try {
    const config = req.body;
    for (const [key, value] of Object.entries(config)) {
      if (key === 'smtp_pass' && (value === '••••••••' || value === '')) {
        continue; // Keep existing stored password when mask is submitted
      }
      run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [key, value]);
    }
    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed to save SMTP settings' });
  }
});

router.post('/settings/smtp/test', authenticate, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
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
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
  try {
    res.json(all('SELECT id, username, email, role FROM users ORDER BY username ASC'));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

router.put('/users/:id/role', authenticate, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
  const userId = parseInt(req.params.id, 10);
  const { role } = req.body;
  
  if (userId === 1) return res.status(400).json({ error: 'Cannot change the role of the master admin (User ID 1)' });
  if (!['admin', 'uploader', 'viewer'].includes(role)) return res.status(400).json({ error: 'Invalid role' });
  
  try {
    run('UPDATE users SET role = ? WHERE id = ?', [role, userId]);
    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed to update user role' });
  }
});

router.delete('/users/:id', authenticate, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
  const userId = parseInt(req.params.id, 10);
  
  if (userId === 1) return res.status(400).json({ error: 'Cannot delete the master admin (User ID 1)' });
  if (userId === req.user.id) return res.status(400).json({ error: 'Cannot delete yourself' });
  
  try {
    run('DELETE FROM users WHERE id = ?', [userId]);
    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed to delete user' });
  }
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
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
  try {
    res.json(all('SELECT * FROM system_logs ORDER BY created_at DESC LIMIT 100'));
  } catch (e) {
    res.status(500).json({ error: 'Failed to fetch logs' });
  }
});

router.delete('/system/logs', authenticate, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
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
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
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
