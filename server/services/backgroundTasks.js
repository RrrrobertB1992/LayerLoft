const fs = require('fs');
const { all, get, run, saveDb } = require('../database');
const { LIBRARY_PATH, USE_LIBRARY_FOLDER, SYNC_BATCH_SIZE, SYNC_INTERVAL_MS, DEFAULT_SYNC_INTERVAL_HOURS } = require('../config');
const { logEvent } = require('../utils/modelHelpers');
const logger = require('../utils/logger');

let syncInProgress = false;
let syncIntervalId = null;
let scanIntervalId = null;
let storeCheckIntervalId = null;

// The store is checked once a day unless store_check_interval says otherwise (0 = off).
const DEFAULT_STORE_CHECK_HOURS = 24;

async function checkBatch(files) {
  const results = await Promise.allSettled(
    files.map(f => fs.promises.access(f.library_path))
  );
  const missing = [];
  results.forEach((r, i) => {
    if (r.status === 'rejected') missing.push(files[i]);
  });
  return missing;
}

/**
 * Background disk synchronizer: cleans up DB references to files or empty models
 * that were deleted directly from the filesystem.
 */
async function syncLibraryWithDisk() {
  if (syncInProgress) {
    logger.info('Sync', 'Skipped: previous disk sync still in progress.');
    return;
  }
  syncInProgress = true;
  try {
    try {
      if ((await fs.promises.readdir(LIBRARY_PATH)).length === 0) throw new Error('library is empty');
    } catch (err) {
      logger.warn('Sync', `Skipping sync, library at ${LIBRARY_PATH} is unreadable or empty (${err.message}). Refusing to delete every entry.`);
      return;
    }
    // Only check physical files on disk; skip virtual entries inside archives (is_archive_entry = 1)
    // Models in the hash store are LayerLoft's own copy. A missing store file is
    // never a reason to forget the model, so only scanned library files are checked.
    const files = all(`SELECT f.id, f.library_path, f.original_name FROM files f
      LEFT JOIN models m ON m.id = f.model_id
      WHERE f.library_path IS NOT NULL AND (f.is_archive_entry IS NULL OR f.is_archive_entry = 0)
        AND (m.content_hash IS NULL)`);
    let deletedCount = 0;

    for (let i = 0; i < files.length; i += SYNC_BATCH_SIZE) {
      const batch = files.slice(i, i + SYNC_BATCH_SIZE);
      const missing = await checkBatch(batch);
      for (const file of missing) {
        const msg = `File missing from disk, removing from DB: ${file.original_name}`;
        logger.warn('Sync', msg);
        logEvent('warning', msg);
        run('DELETE FROM files WHERE id=?', [file.id], true); // skipSave: batched
        deletedCount++;
      }
      await new Promise(resolve => setImmediate(resolve)); // yield to event loop
    }
    
    // Cleanup any orphaned file rows whose model no longer exists (#74)
    run('DELETE FROM files WHERE model_id NOT IN (SELECT id FROM models)', [], true);

    // Cleanup empty models to prevent ghost entries
    const emptyModels = all(`
      SELECT m.id, m.name FROM models m 
      LEFT JOIN files f ON f.model_id = m.id 
      WHERE f.id IS NULL AND m.library_path IS NOT NULL AND m.content_hash IS NULL
    `);
    for (const model of emptyModels) {
      const msg = `Model directory empty/missing, removing model: ${model.name}`;
      logger.warn('Sync', msg);
      logEvent('warning', msg);
      run('DELETE FROM models WHERE id=?', [model.id], true);
      deletedCount++;
    }

    if (deletedCount > 0) {
      saveDb();
      logEvent('info', `Library sync complete. Removed ${deletedCount} stale entries.`);
    }
  } catch (e) {
    logger.error('Sync', 'Error during library sync:', e);
  } finally {
    syncInProgress = false;
  }
}

/**
 * Configures the periodic library sync according to system_settings 'auto_sync_interval'
 */
function setupBackgroundSync() {
  if (syncIntervalId) {
    clearInterval(syncIntervalId);
    syncIntervalId = null;
  }
  // Models live in the store; the library folder is only scanned and synced when
  // USE_LIBRARY_FOLDER=true.
  if (!USE_LIBRARY_FOLDER) {
    logger.info('Sync', 'Library folder sync is off (models are kept in the store).');
    return;
  }

  const setting = get('SELECT value FROM system_settings WHERE key="auto_sync_interval"');
  const defaultHours = DEFAULT_SYNC_INTERVAL_HOURS !== undefined ? DEFAULT_SYNC_INTERVAL_HOURS : 1;
  const hours = (setting && setting.value !== undefined) ? Number(setting.value) : defaultHours;

  if (hours > 0) {
    logger.info('Sync', `Starting background library sync (interval: ${hours} hours)`);
    syncIntervalId = setInterval(syncLibraryWithDisk, hours * 3600 * 1000);
  } else {
    logger.info('Sync', 'Background library sync is disabled (auto_sync_interval: 0).');
  }
}

/**
 * Configures the periodic library scanner according to system_settings 'auto_scan_interval'
 */
function setupBackgroundScanner() {
  if (scanIntervalId) {
    clearInterval(scanIntervalId);
    scanIntervalId = null;
  }
  if (!USE_LIBRARY_FOLDER) {
    logger.info('Scanner', 'Library folder scanning is off (models are kept in the store).');
    return;
  }
  
  const setting = get('SELECT value FROM system_settings WHERE key="auto_scan_interval"');
  const hours = setting && setting.value !== undefined ? Number(setting.value) : 24;
  
  if (hours > 0) {
    logger.info('Scanner', `Starting background library scanner (interval: ${hours} hours)`);
    scanIntervalId = setInterval(() => {
      logger.info('Scanner', 'Running scheduled background library scan...');
      try {
        const { startScanAsync } = require('../utils/library');
        const res = startScanAsync(LIBRARY_PATH);
        if (res.alreadyRunning) {
          logger.info('Scanner', 'Scheduled scan skipped: another scan is already active.');
        }
      } catch (e) {
        logger.error('Scanner', 'Scheduled library scan launch failed:', e);
      }
    }, hours * 3600 * 1000);
  } else {
    logger.info('Scanner', 'Background library scanner is disabled.');
  }
}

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
 * Bootstraps all background tasks
 */
function startBackgroundServices() {
  // Configurable disk sync
  setupBackgroundSync();

  // Initial sync 10s after startup only if disk sync is enabled
  const setting = get('SELECT value FROM system_settings WHERE key="auto_sync_interval"');
  const defaultHours = DEFAULT_SYNC_INTERVAL_HOURS !== undefined ? DEFAULT_SYNC_INTERVAL_HOURS : 1;
  const hours = (setting && setting.value !== undefined) ? Number(setting.value) : defaultHours;
  if (hours > 0 && USE_LIBRARY_FOLDER) {
    setTimeout(syncLibraryWithDisk, 10000);
  }

  // Scheduled scanner
  setupBackgroundScanner();

  // Scheduled check of the store
  setupStoreCheck();
}

/**
 * Cleanly cancels background timers upon shutdown
 */
function stopBackgroundServices() {
  if (syncIntervalId) clearInterval(syncIntervalId);
  if (scanIntervalId) clearInterval(scanIntervalId);
  if (storeCheckIntervalId) clearInterval(storeCheckIntervalId);
}

module.exports = {
  syncLibraryWithDisk,
  setupBackgroundSync,
  setupBackgroundScanner,
  setupStoreCheck,
  storeCheckHours,
  startBackgroundServices,
  stopBackgroundServices
};
