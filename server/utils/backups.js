// Database backups (#56): the ZIP that "Download Backup" gives, the backups saved
// in the backups folder (by the schedule, "Back Up Now" or before an info import),
// and restoring a backup. Only files whose names LayerLoft gave them are ever
// listed, restored or deleted here; nothing else in the backups folder is touched.
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');

const db = require('../database');
const { DB_PATH, DATA_DIR, STORE_PATH, UPLOADS_DIR } = require('../config');

// layerloft-backup-2026-12-15T21-03-05-123Z.zip (schedule and "Back Up Now"),
// layerloft-before-import-<same>.zip (saved before an info import), each with
// <name>-info.json, a readable copy of the organizing info (#54).
const BACKUP_RE = /^layerloft-(backup|before-import)-(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)\.zip$/;
const INFO_SUFFIX = '-info.json';
const DEFAULT_KEEP = 7;
const MAX_KEEP = 365;
const INTERVAL_CHOICES = [6, 12, 24, 168];
const DEFAULT_HOURS = 24;

function setting(key) {
  const row = db.get('SELECT value FROM system_settings WHERE key = ?', [key]);
  return row && row.value != null ? String(row.value) : '';
}

function setSetting(key, value) {
  db.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [key, String(value == null ? '' : value)]);
}

function isInside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** The default backups folder: DATA_DIR/backups. */
function defaultBackupFolder() {
  return path.join(DATA_DIR, 'backups');
}

/**
 * Checks a backups folder typed in Settings. Returns the absolute path, or '' for
 * the default, or throws with a message that says what is wrong.
 */
function cleanBackupFolder(value) {
  const v = String(value == null ? '' : value).trim();
  if (!v) return '';
  if (v.length > 1000) throw new Error('The backups folder path is too long');
  if (!path.isAbsolute(v)) throw new Error('The backups folder must be a full path, such as /mnt/backup/layerloft');
  const abs = path.resolve(v);
  if (abs === path.parse(abs).root) throw new Error('Pick a folder for the backups, not the top of the drive');
  if (isInside(abs, STORE_PATH) || isInside(STORE_PATH, abs)) throw new Error('The backups folder can\'t be in the store, or hold it: LayerLoft manages the store folder itself');
  if (isInside(abs, UPLOADS_DIR)) throw new Error('The backups folder can\'t be in the uploads folder');
  return abs;
}

/** The folder the backups are saved in. */
function backupFolder() {
  try { return cleanBackupFolder(setting('backup_folder')) || defaultBackupFolder(); } catch (e) { return defaultBackupFolder(); }
}

/** The schedule's settings, with defaults. */
function scheduleSettings() {
  const hours = Number(setting('backup_schedule_hours'));
  const keep = Number(setting('backup_keep'));
  return {
    enabled: setting('backup_schedule_enabled') === 'true',
    hours: INTERVAL_CHOICES.includes(hours) ? hours : DEFAULT_HOURS,
    keep: Number.isInteger(keep) && keep >= 1 ? Math.min(keep, MAX_KEEP) : DEFAULT_KEEP,
    folder: setting('backup_folder'),
    folderInUse: backupFolder(),
    defaultFolder: defaultBackupFolder(),
    lastAt: setting('backup_last_at') || null,
    lastFile: setting('backup_last_file') || null,
    lastError: setting('backup_last_error') || null,
    lastErrorAt: setting('backup_last_error_at') || null
  };
}

/**
 * The backup ZIP: the database, plus anything left in data/uploads. Cover images of
 * models in the store live in the store folder with the model, so the store backup
 * holds them. "Download Backup" and the saved backups use this, so they are the same.
 */
function buildBackupZip() {
  // Write the database as it is in memory now, so the backup has the latest changes.
  db.saveDb(true);
  const zip = new AdmZip();
  if (fs.existsSync(DB_PATH)) zip.addLocalFile(DB_PATH, '', 'layerloft.db');
  if (fs.existsSync(UPLOADS_DIR) && fs.readdirSync(UPLOADS_DIR).length > 0) zip.addLocalFolder(UPLOADS_DIR, 'uploads');
  return zip.toBuffer();
}

function stampNow() {
  return new Date().toISOString().replace(/:/g, '-').replace('.', '-');
}

function stampToIso(stamp) {
  const m = stamp.match(/^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/);
  return m ? `${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z` : null;
}

/** Writes a file through a temporary file, so a crash never leaves half a backup. */
function writeAtomic(file, buffer) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, buffer);
  fs.renameSync(tmp, file);
}

/**
 * Saves a backup in the backups folder, with the info export beside it. kind is
 * 'backup' (the schedule and "Back Up Now") or 'before-import'. Returns { name, size, infoFile }.
 */
function saveBackup(kind = 'backup') {
  if (kind !== 'backup' && kind !== 'before-import') throw new Error(`Unknown backup kind: ${kind}`);
  const folder = backupFolder();
  fs.mkdirSync(folder, { recursive: true });
  let stamp = stampNow();
  while (fs.existsSync(path.join(folder, `layerloft-${kind}-${stamp}.zip`))) stamp = stampNow();
  const name = `layerloft-${kind}-${stamp}.zip`;
  const zip = buildBackupZip();
  writeAtomic(path.join(folder, name), zip);
  const infoFile = name.replace(/\.zip$/, INFO_SUFFIX);
  try {
    const { buildInfoExport } = require('./infoExport');
    writeAtomic(path.join(folder, infoFile), Buffer.from(JSON.stringify(buildInfoExport(), null, 2) + '\n'));
  } catch (e) {
    // The database backup is the important part; say the info copy is missing.
    throw new Error(`The database backup ${name} was saved, but its info export could not be: ${e.message}`);
  }
  return { name, size: zip.length, infoFile };
}

/** The saved backups in the backups folder (or the folder given), newest first. */
function listBackups(folder = backupFolder()) {
  let names = [];
  try { names = fs.readdirSync(folder); } catch (e) { return []; }
  const set = new Set(names);
  return names
    .map(name => ({ name, m: name.match(BACKUP_RE) }))
    .filter(x => x.m)
    .map(({ name, m }) => {
      let size = 0;
      try { size = fs.statSync(path.join(folder, name)).size; } catch (e) { /* gone meanwhile */ }
      const infoFile = name.replace(/\.zip$/, INFO_SUFFIX);
      return { name, kind: m[1], createdAt: stampToIso(m[2]), size, infoFile: set.has(infoFile) ? infoFile : null };
    })
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
}

/**
 * The full path of a saved backup or its info file, for a name sent by the browser.
 * Only names LayerLoft gives its backups are accepted; anything else gives null.
 */
function backupPath(name, folder = backupFolder()) {
  const n = String(name || '');
  const zipName = n.endsWith(INFO_SUFFIX) ? n.slice(0, -INFO_SUFFIX.length) + '.zip' : n;
  if (!BACKUP_RE.test(zipName) || n.includes('/') || n.includes('\\')) return null;
  const file = path.join(folder, n);
  return fs.existsSync(file) ? file : null;
}

/** Deletes a saved backup and its info file. Only LayerLoft's own backup names. */
function deleteBackup(name, folder = backupFolder()) {
  if (!BACKUP_RE.test(String(name || ''))) return false;
  const file = backupPath(name, folder);
  if (!file) return false;
  fs.unlinkSync(file);
  const info = path.join(path.dirname(file), name.replace(/\.zip$/, INFO_SUFFIX));
  try { if (fs.existsSync(info)) fs.unlinkSync(info); } catch (e) { /* the backup itself is gone */ }
  return true;
}

/**
 * Deletes the oldest backups of the schedule ("layerloft-backup-...") beyond the
 * number to keep. Backups made before an import, and every other file, stay.
 * Returns the names deleted.
 */
function pruneBackups(keep) {
  const scheduled = listBackups().filter(b => b.kind === 'backup');
  const removed = [];
  for (const b of scheduled.slice(Math.max(1, keep))) {
    try { if (deleteBackup(b.name)) removed.push(b.name); } catch (e) { /* try again next time */ }
  }
  return removed;
}

/**
 * Restores a backup ZIP (a Buffer). mode is databaseOnly, or databaseAndStore,
 * which also rolls the store's meta.json files back. Returns the answer for the browser.
 * Throws an Error with .status 400 for a file that is not a LayerLoft backup.
 */
async function restoreBackupZip(buffer, mode = 'databaseOnly', { logger = null } = {}) {
  const bad = message => Object.assign(new Error(message), { status: 400 });
  if (mode !== 'databaseOnly' && mode !== 'databaseAndStore') throw bad('Unknown restore mode: use databaseOnly or databaseAndStore');
  let entries;
  try { entries = new AdmZip(buffer).getEntries(); } catch (e) { throw bad('Invalid backup: the file is not a ZIP archive'); }

  const dbEntry = entries.find(e => !e.isDirectory && (e.entryName === 'layerloft.db' || e.entryName.endsWith('/layerloft.db')));
  if (!dbEntry) throw bad('Invalid backup: layerloft.db not found in ZIP archive');
  const dbBuffer = dbEntry.getData();
  // Validate SQLite header: "SQLite format 3\0" (16 bytes)
  const magicHeader = Buffer.from('SQLite format 3\0');
  if (dbBuffer.length < 16 || !dbBuffer.subarray(0, 16).equals(magicHeader)) throw bad('Corrupt or invalid SQLite database file in archive');

  // The backup settings describe where backups go, not the library, so a restore
  // keeps the ones in use now (an old backup should not turn the schedule off).
  let keepSettings = [];
  try { keepSettings = db.all("SELECT key, value FROM system_settings WHERE substr(key, 1, 7) = 'backup_'"); } catch (e) { keepSettings = []; }

  // Safety backup of existing database file if it exists
  if (fs.existsSync(DB_PATH)) {
    try { fs.copyFileSync(DB_PATH, DB_PATH + '.bak'); } catch (err) { if (logger) logger.warn('Restore', `Failed to create .bak backup before restore: ${err.message}`); }
  }
  fs.writeFileSync(DB_PATH, dbBuffer);

  // Extract uploads if present in the ZIP
  let uploadsRestored = 0;
  for (const entry of entries) {
    if (!entry.isDirectory && (entry.entryName.startsWith('uploads/') || entry.entryName.startsWith('uploads\\'))) {
      const relName = entry.entryName.replace(/^uploads[\\\/]/, '');
      // Guard against path traversal
      const safeBase = path.basename(relName);
      if (safeBase) {
        fs.writeFileSync(path.join(UPLOADS_DIR, safeBase), entry.getData());
        uploadsRestored++;
      }
    }
  }

  // Re-initialize database connection with the new DB
  await db.initDatabase();
  try {
    db.run("DELETE FROM system_settings WHERE substr(key, 1, 7) = 'backup_'");
    for (const row of keepSettings) db.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [row.key, row.value]);
  } catch (e) {
    if (logger) logger.warn('Restore', `Could not keep the backup settings: ${e.message}`);
  }

  let message = uploadsRestored ? `Database and ${uploadsRestored} picture${uploadsRestored === 1 ? '' : 's'} restored successfully` : 'Database restored successfully';
  const response = { success: true, mode, uploadsRestored };
  if (mode === 'databaseAndStore') {
    // Roll the store's meta.json files back too, so `npm run rebuild` can't bring back
    // what the restore took away. Models the restored database doesn't know are moved aside.
    const { matchStoreToDb } = require('./store');
    const s = await matchStoreToDb();
    response.store = { updated: s.updated, movedAway: s.movedAway, failed: s.failed, missingFolders: s.missingFolders, keptIn: s.keptIn };
    const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
    message += `. Store: info of ${plural(s.updated, 'model')} rolled back`;
    if (s.movedAway) message += `, ${plural(s.movedAway, 'model')} not in the backup set aside`;
    if (s.failed) message += `, ${plural(s.failed, 'model')} could not be updated`;
    if (s.keptIn) message += ` (old copies kept in ${s.keptIn})`;
    if (s.errors.length && logger) logger.warn('Restore', `Store could not be matched for ${s.errors.length} folders: ${s.errors.map(e => `${e.dir}: ${e.error}`).join('; ')}`);
  }
  response.message = message;
  return response;
}

module.exports = {
  BACKUP_RE,
  INTERVAL_CHOICES,
  DEFAULT_KEEP,
  MAX_KEEP,
  DEFAULT_HOURS,
  defaultBackupFolder,
  cleanBackupFolder,
  backupFolder,
  scheduleSettings,
  setSetting,
  buildBackupZip,
  saveBackup,
  listBackups,
  backupPath,
  deleteBackup,
  pruneBackups,
  restoreBackupZip
};
