// Background work. LayerLoft has no library folder to scan or sync any more: the only
// scheduled job is the library check of the store, which only reads and reports.
const { get } = require('../database');
const logger = require('../utils/logger');

let storeCheckIntervalId = null;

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
 * Bootstraps all background tasks
 */
function startBackgroundServices() {
  setupStoreCheck();
}

/**
 * Cleanly cancels background timers upon shutdown
 */
function stopBackgroundServices() {
  if (storeCheckIntervalId) clearInterval(storeCheckIntervalId);
}

module.exports = {
  setupStoreCheck,
  storeCheckHours,
  startBackgroundServices,
  stopBackgroundServices
};
