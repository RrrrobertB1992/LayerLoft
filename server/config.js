const path = require('path');
const fs = require('fs');

/**
 * LayerLoft Centralized Configuration & Environment Validation
 */

const NODE_ENV = process.env.NODE_ENV || 'development';
const isProduction = NODE_ENV === 'production';

// Port configuration
const rawPort = process.env.PORT || '3000';
const parsedPort = parseInt(rawPort, 10);
const PORT = (!isNaN(parsedPort) && parsedPort > 0 && parsedPort <= 65535) ? parsedPort : 3000;

// Directory Paths
const DATA_DIR = process.env.DATA_DIR 
  ? path.resolve(process.env.DATA_DIR) 
  : path.resolve(__dirname, '..', 'data');

const DB_PATH = path.join(DATA_DIR, 'layerloft.db');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');

const LIBRARY_PATH = process.env.LIBRARY_PATH 
  ? path.resolve(process.env.LIBRARY_PATH) 
  : path.resolve(DATA_DIR, 'library');

// LayerLoft's own copy of imported models: one folder per model, named by the
// SHA-256 of its main file (store/ab/<hash>/). Kept apart from LIBRARY_PATH so
// the folder scanner never mistakes a hash folder for one of your own folders.
const STORE_PATH = process.env.STORE_PATH
  ? path.resolve(process.env.STORE_PATH)
  : path.resolve(DATA_DIR, 'store');

// LayerLoft keeps every model in STORE_PATH. The library folder (LIBRARY_PATH) is the
// way GyroidVault worked: it was scanned on a schedule, synced with the disk and shown
// in the Folders view. That is off unless USE_LIBRARY_FOLDER=true. Uploads, slicer
// sends and imports go into the store either way.
const USE_LIBRARY_FOLDER = ['true', '1', 'yes'].includes(String(process.env.USE_LIBRARY_FOLDER || '').trim().toLowerCase());

// Ensure essential runtime directories exist
[DATA_DIR, UPLOADS_DIR, STORE_PATH, ...(USE_LIBRARY_FOLDER ? [LIBRARY_PATH] : [])].forEach(dir => {
  try {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  } catch (err) {
    console.error(`[Config] CRITICAL: Failed to create required directory "${dir}":`, err.message);
  }
});

// Periodic Sync Configuration
const SYNC_BATCH_SIZE = 200;
const SYNC_INTERVAL_MS = 3600000; // 1 hour default
const DEFAULT_SYNC_INTERVAL_HOURS = process.env.SYNC_INTERVAL_HOURS !== undefined ? Number(process.env.SYNC_INTERVAL_HOURS) : 1;

// Security Checks
if (isProduction && !process.env.JWT_SECRET) {
  console.warn('[Config] WARNING: Production environment detected without explicit JWT_SECRET. Secret will be persisted in database.');
}

module.exports = {
  NODE_ENV,
  isProduction,
  PORT,
  DATA_DIR,
  DB_PATH,
  UPLOADS_DIR,
  LIBRARY_PATH,
  STORE_PATH,
  USE_LIBRARY_FOLDER,
  SYNC_BATCH_SIZE,
  SYNC_INTERVAL_MS,
  DEFAULT_SYNC_INTERVAL_HOURS
};
