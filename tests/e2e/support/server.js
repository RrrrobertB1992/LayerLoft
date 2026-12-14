// Starts LayerLoft for the browser tests with its own empty data folder, so the
// tests never see or change a real library. Playwright runs this (see
// playwright.config.js) and stops it when the tests end; the folder is removed then.
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-e2e-data-'));

// Set before the server reads them. dotenv never overrides a variable that is
// already set, so a .env in the project folder can't point the tests at real data.
process.env.DATA_DIR = dataDir;
process.env.STORE_PATH = path.join(dataDir, 'store');
process.env.LIBRARY_PATH = path.join(dataDir, 'no-old-library');
process.env.PORT = process.env.E2E_PORT || '3123';
process.env.NODE_ENV = 'test';
// Add from link talks to a stand-in for Thingiverse's API on the next port
// (support/thingiverse-mock.js, started by add-from-link.spec.js), never to Thingiverse.
process.env.THINGIVERSE_API_URL = `http://127.0.0.1:${Number(process.env.PORT) + 1}`;

process.on('exit', () => {
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (e) { /* already gone */ }
});

console.log(`[e2e] LayerLoft test data folder: ${dataDir}`);
require('../../../server/index.js');
