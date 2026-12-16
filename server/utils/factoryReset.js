// Reset to stock: takes LayerLoft back to a new install, keeping only the master
// admin (user id 1). Only what LayerLoft manages itself is removed: the database,
// the store, the uploads folder and the Thingiverse settings file in the data folder,
// and, when asked, LayerLoft's own backups. Your own folders (the Import Folder's
// sources and the old library folder) are never touched, and neither are the sorting
// rules you edit by hand (sorting-rules.json).
const fs = require('fs');
const os = require('os');
const path = require('path');

const db = require('../database');
const config = require('../config');

const MASTER_ADMIN_ID = 1;
// What the person types in the dialog, checked again here.
const CONFIRM_WORD = 'RESET';

function isInside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function busy(message) {
  return Object.assign(new Error(message), { status: 409 });
}

/** Refuses to reset while LayerLoft is still adding models or making a backup. */
function checkNothingRunning() {
  const { getImportStatus } = require('./folderImport');
  const store = require('./store');
  const { getStatus } = require('./storeCheck');
  const { isBackupRunning } = require('../services/backgroundTasks');
  if (getImportStatus().running) throw busy('A folder import is running. Wait for it to finish, or cancel it, then reset.');
  if (store.getAdoptStatus().running) throw busy('Models are being copied into the store. Wait for it to finish, then reset.');
  if (getStatus().running) throw busy('A library check is running. Wait for it to finish, then reset.');
  if (isBackupRunning()) throw busy('A backup is being made. Wait for it to finish, then reset.');
}

/**
 * Checks that a folder whose contents the reset deletes is one LayerLoft manages,
 * and not a folder that holds something else, should a path be set wrong (for
 * example STORE_PATH=/ or STORE_PATH pointing at the home folder or the data folder).
 * protect is the list of folders that must not be inside it.
 */
function checkClearable(dir, label, protect) {
  const abs = path.resolve(dir);
  const problem = msg => Object.assign(new Error(`The reset was stopped before anything was deleted: ${msg}`), { status: 500 });
  if (abs === path.parse(abs).root) throw problem(`the ${label} is set to the top of the drive (${abs}).`);
  const home = path.resolve(os.homedir());
  if (isInside(home, abs)) throw problem(`the ${label} (${abs}) is your home folder or holds it.`);
  for (const { dir: other, what } of protect) {
    if (!other) continue;
    if (isInside(path.resolve(other), abs)) throw problem(`the ${label} (${abs}) holds ${what} (${path.resolve(other)}).`);
  }
  return abs;
}

/** Deletes everything inside a folder and keeps the folder. Returns the number of entries removed. */
function emptyFolder(dir, errors) {
  let names;
  try { names = fs.readdirSync(dir); } catch (e) {
    if (e.code !== 'ENOENT') errors.push(`${dir}: ${e.message}`);
    return 0;
  }
  let removed = 0;
  for (const name of names) {
    const p = path.join(dir, name);
    try {
      fs.rmSync(p, { recursive: true, force: true });
      removed++;
    } catch (e) {
      errors.push(`${p}: ${e.message}`);
    }
  }
  return removed;
}

/** The database's own safety copies, in the data folder: layerloft.db.bak and the copies made before an upgrade or a script. */
function databaseSafetyCopies() {
  const dir = path.dirname(config.DB_PATH);
  const base = path.basename(config.DB_PATH);
  let names = [];
  try { names = fs.readdirSync(dir); } catch (e) { return []; }
  return names
    .filter(n => n === `${base}.bak` || (n.startsWith(`${base}.`) && /\.bak$/.test(n)) || n.startsWith(`${base}.bak_`))
    .map(n => path.join(dir, n));
}

/**
 * Resets LayerLoft to stock. options.deleteBackups also deletes LayerLoft's own
 * backups (the saved backups and their info files, and the database's .bak copies).
 * Returns a summary: { modelsRemoved, storeEntriesRemoved, uploadsRemoved, backupsRemoved, errors }.
 * Throws an Error with .status for a reset that could not start.
 */
let resetting = false;

async function resetToStock({ deleteBackups = false } = {}) {
  if (resetting) throw busy('A reset is already running.');
  resetting = true;
  try {
    return await runReset({ deleteBackups });
  } finally {
    resetting = false;
  }
}

async function runReset({ deleteBackups }) {
  checkNothingRunning();

  const master = db.get('SELECT * FROM users WHERE id = ?', [MASTER_ADMIN_ID]);
  if (!master) throw Object.assign(new Error('There is no master admin account (user ID 1) to keep.'), { status: 500 });

  const backups = require('./backups');
  // Read where the backups are before the settings are reset.
  const backupFolder = backups.backupFolder();
  const keptBackupFolder = deleteBackups ? null : (db.get("SELECT value FROM system_settings WHERE key = 'backup_folder'") || {}).value || null;

  // Every path is checked before anything is deleted.
  const protect = [
    { dir: config.DATA_DIR, what: 'the data folder' },
    { dir: config.LIBRARY_PATH, what: 'the old library folder' },
    { dir: backupFolder, what: 'the backups folder' }
  ];
  const storeDir = checkClearable(config.STORE_PATH, 'store folder', protect);
  const uploadsDir = checkClearable(config.UPLOADS_DIR, 'uploads folder', protect);
  if (!isInside(uploadsDir, path.resolve(config.DATA_DIR))) {
    throw Object.assign(new Error('The reset was stopped before anything was deleted: the uploads folder is not in the data folder.'), { status: 500 });
  }

  const modelsRemoved = (db.get('SELECT COUNT(*) AS c FROM models') || {}).c || 0;

  // 1. The database: a new, empty one, as a new install makes, with only the master
  //    admin. Its username, email and password stay; a password reset link it had
  //    stops working, and the new database has a new login secret, so every login
  //    and API key made before the reset stops working too.
  const keepUser = { ...master, role: 'admin', password_reset_token: null, password_reset_expires: null };
  await db.resetDatabase(keepUser);
  if (keptBackupFolder) {
    // The backups stay, so LayerLoft keeps looking for them where they are.
    db.run("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('backup_folder', ?)", [keptBackupFolder]);
  }
  require('../middleware/auth').forgetJwtSecret();

  // 2. Files LayerLoft manages. The database is already reset, so a file that can't
  //    be deleted is only left over; the errors say which.
  const errors = [];
  const storeEntriesRemoved = emptyFolder(storeDir, errors);
  const uploadsRemoved = emptyFolder(uploadsDir, errors);
  // The Thingiverse settings (Settings > Model Sites) are kept in the data folder.
  try {
    const sitesFile = require('./modelSites').settingsFile();
    if (sitesFile && fs.existsSync(sitesFile)) fs.rmSync(sitesFile, { force: true });
  } catch (e) { errors.push(`Model Sites settings: ${e.message}`); }

  let backupsRemoved = 0;
  if (deleteBackups) {
    // Only files with the names LayerLoft gives its backups; nothing else in that folder.
    for (const b of backups.listBackups(backupFolder)) {
      try {
        if (backups.deleteBackup(b.name, backupFolder)) backupsRemoved++;
      } catch (e) { errors.push(`${b.name}: ${e.message}`); }
    }
    for (const copy of databaseSafetyCopies()) {
      try { fs.rmSync(copy, { force: true }); backupsRemoved++; } catch (e) { errors.push(`${copy}: ${e.message}`); }
    }
  }

  // 3. What LayerLoft remembers in memory about the old library.
  try { require('./storeCheck').forgetLastReport(); } catch (e) { /* nothing to forget */ }
  try { require('./folderImport').forgetLastImport(); } catch (e) { /* nothing to forget */ }
  try { require('./store').forgetAdoptStatus(); } catch (e) { /* nothing to forget */ }
  try {
    const { setupStoreCheck, setupScheduledBackups } = require('../services/backgroundTasks');
    setupStoreCheck();
    setupScheduledBackups();
  } catch (e) { errors.push(`Background tasks: ${e.message}`); }

  return { modelsRemoved, storeEntriesRemoved, uploadsRemoved, backupsRemoved, errors };
}

module.exports = { resetToStock, MASTER_ADMIN_ID, CONFIRM_WORD, checkClearable, databaseSafetyCopies };
