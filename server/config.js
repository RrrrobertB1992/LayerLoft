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

// The old GyroidVault library folder. LayerLoft never scans it, creates it or
// writes to it: models still there are only read, and "Copy into the store" copies
// them into the store, leaving the originals as they are.
const LIBRARY_PATH = process.env.LIBRARY_PATH 
  ? path.resolve(process.env.LIBRARY_PATH) 
  : path.resolve(DATA_DIR, 'library');

// LayerLoft's own copy of imported models: one folder per model, named by the
// SHA-256 of its main file (store/ab/<hash>/). LayerLoft manages this folder
// itself; your own folders are only ever read (Import Folder, Copy into the store).
const STORE_PATH = process.env.STORE_PATH
  ? path.resolve(process.env.STORE_PATH)
  : path.resolve(DATA_DIR, 'store');

// Ensure essential runtime directories exist (never LIBRARY_PATH)
[DATA_DIR, UPLOADS_DIR, STORE_PATH].forEach(dir => {
  try {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  } catch (err) {
    console.error(`[Config] CRITICAL: Failed to create required directory "${dir}":`, err.message);
  }
});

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
  STORE_PATH
};
