// Background work. LayerLoft has no library folder to scan or sync any more: the
// scheduled jobs are the library check of the store, which only reads and reports,
// and the scheduled database backups (#56), which only write to the backups folder.
const { get } = require('../database');
const logger = require('../utils/logger');

let storeCheckIntervalId = null;
let backupTimerId = null;
let backupFirstTimerId = null;
let backupRunning = false;

// How often LayerLoft looks whether a scheduled backup is due. The schedule itself
// is in hours; looking every few minutes keeps it on time across restarts.
const BACKUP_TICK_MS = 5 * 60 * 1000;
const BACKUP_FIRST_LOOK_MS = 60 * 1000;
// The tests set LAYERLOFT_TEST_BACKUP_TICK_MS (with NODE_ENV=test) to see a scheduled backup in seconds.
function backupTimes() {
  const fast = process.env.NODE_ENV === 'test' ? Number(process.env.LAYERLOFT_TEST_BACKUP_TICK_MS) : 0;
  return fast > 0 ? { first: fast, tick: fast } : { first: BACKUP_FIRST_LOOK_MS, tick: BACKUP_TICK_MS };
}

// The store is checked once a day unless store_check_interval says otherwise (0 = off).
const DEFAULT_STORE_CHECK_HOURS = 24;

/** Hours between scheduled library checks of the store, 0 when off (at most a week). */
function storeCheckHours() {
  const setting = get('SELECT value FROM system_settings WHERE key="store_check_interval"');
  if (!setting || setting.value === undefined || setting.value === null || String(setting.value).trim() === '') return DEFAULT_STORE_CHECK_HOURS;
  const hours = Number(setting.value);
  return Number.isFinite(hours) && hours > 0 ? Math.min(hours, 168) : 0;
}

/**
 * Configures the periodic library check of the store according to system_settings
 * 'store_check_interval'. The check only reads and reports.
 */
function setupStoreCheck() {
  if (storeCheckIntervalId) {
    clearInterval(storeCheckIntervalId);
    storeCheckIntervalId = null;
  }
  const hours = storeCheckHours();
  if (hours > 0) {
    logger.info('LibraryCheck', `Checking the store every ${hours} hours`);
    storeCheckIntervalId = setInterval(() => {
      require('../utils/storeCheck').startCheck({ reason: 'scheduled' });
    }, hours * 3600 * 1000);
  } else {
    logger.info('LibraryCheck', 'Scheduled library check is off (store_check_interval: 0).');
  }
}

/**
 * Makes a backup in the backups folder now, with its info export, then deletes the
 * oldest scheduled backups beyond the number to keep. Records the time, or the error,
 * in the settings so the Backup & Data Protection tab can show it. Used by the
 * schedule and by "Back Up Now". Returns { name, size, infoFile, removed }.
 */
async function runBackupNow({ reason = 'scheduled' } = {}) {
  if (backupRunning) throw new Error('A backup is already being made');
  backupRunning = true;
  const backups = require('../utils/backups');
  const { logEvent } = require('../utils/modelHelpers');
  try {
    const saved = backups.saveBackup('backup');
    const removed = backups.pruneBackups(backups.scheduleSettings().keep);
    backups.setSetting('backup_last_at', new Date().toISOString());
    backups.setSetting('backup_last_file', saved.name);
    backups.setSetting('backup_last_error', '');
    backups.setSetting('backup_last_error_at', '');
    logger.info('Backup', `${reason === 'manual' ? 'Backup' : 'Scheduled backup'} saved: ${saved.name} (${saved.size} bytes)${removed.length ? `, ${removed.length} older removed` : ''}`);
    return { ...saved, removed };
  } catch (err) {
    try {
      backups.setSetting('backup_last_error', err.message);
      backups.setSetting('backup_last_error_at', new Date().toISOString());
    } catch (e) { /* the database itself may be the problem */ }
    logger.error('Backup', `${reason === 'manual' ? 'Backup' : 'Scheduled backup'} failed: ${err.message}`);
    logEvent('warning', `${reason === 'manual' ? 'Backup' : 'Scheduled backup'} failed: ${err.message}`);
    throw err;
  } finally {
    backupRunning = false;
  }
}

/** Whether a backup is being made right now. */
function isBackupRunning() {
  return backupRunning;
}

/** Makes a scheduled backup if the schedule is on and the last one is old enough. */
async function backupIfDue() {
  let s;
  try { s = require('../utils/backups').scheduleSettings(); } catch (e) { return; }
  if (!s.enabled || backupRunning) return;
  const now = Date.now();
  const lastOk = Date.parse(s.lastAt || '') || 0;
  const lastError = Date.parse(s.lastErrorAt || '') || 0;
  if (lastOk && now - lastOk < s.hours * 3600 * 1000) return;
  // After a failed try, wait an hour before the next one instead of a few minutes.
  if (lastError && now - lastError < 3600 * 1000) return;
  try { await runBackupNow({ reason: 'scheduled' }); } catch (e) { /* logged and shown on the page */ }
}

/**
 * Starts (or restarts, after the settings changed) the scheduled database backups.
 * The first look is a minute after start, then every few minutes.
 */
function setupScheduledBackups() {
  if (backupTimerId) clearInterval(backupTimerId);
  if (backupFirstTimerId) clearTimeout(backupFirstTimerId);
  backupTimerId = null;
  backupFirstTimerId = null;
  let s;
  try { s = require('../utils/backups').scheduleSettings(); } catch (e) { return; }
  if (!s.enabled) {
    logger.info('Backup', 'Scheduled backups are off.');
    return;
  }
  logger.info('Backup', `Saving a database backup every ${s.hours} hours in ${s.folderInUse}, keeping ${s.keep}`);
  const times = backupTimes();
  backupFirstTimerId = setTimeout(backupIfDue, times.first);
  backupTimerId = setInterval(backupIfDue, times.tick);
  if (backupFirstTimerId.unref) backupFirstTimerId.unref();
  if (backupTimerId.unref) backupTimerId.unref();
}

/**
 * Bootstraps all background tasks
 */
function startBackgroundServices() {
  setupStoreCheck();
  setupScheduledBackups();
}

/**
 * Cleanly cancels background timers upon shutdown
 */
function stopBackgroundServices() {
  if (storeCheckIntervalId) clearInterval(storeCheckIntervalId);
  if (backupTimerId) clearInterval(backupTimerId);
  if (backupFirstTimerId) clearTimeout(backupFirstTimerId);
}

module.exports = {
  setupStoreCheck,
  storeCheckHours,
  setupScheduledBackups,
  runBackupNow,
  isBackupRunning,
  backupIfDue,
  startBackgroundServices,
  stopBackgroundServices
};
