#!/usr/bin/env node
/**
 * Rebuilds LayerLoft's database from the meta.json files in the hash store.
 *
 *   npm run rebuild             add every stored model the database is missing
 *   npm run rebuild -- --force  run even though a server seems to be running
 *
 * With no database file, a new one is made and filled from the store. With a
 * database, models already in it are left as they are; only missing ones are added.
 * Nothing in the store is changed. Uses the same DATA_DIR and STORE_PATH settings
 * (environment or .env) as the server.
 */
require('dotenv').config();
const fs = require('fs');

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log('Usage: npm run rebuild [-- --force]\nRestores the database from the meta.json files in the hash store.');
  process.exit(0);
}
const unknown = args.filter(a => a !== '--force');
if (unknown.length) {
  console.error(`Unknown option: ${unknown.join(' ')}\nUsage: npm run rebuild [-- --force]`);
  process.exit(2);
}

const { DB_PATH, STORE_PATH } = require('../server/config');
const serverLock = require('../server/utils/serverLock');

(async () => {
  const pid = serverLock.runningServerPid();
  if (pid && !args.includes('--force')) {
    console.error(`A LayerLoft server (process ${pid}) is running on this data folder. Stop it first, because it would overwrite the rebuilt database.`);
    console.error(`If no server is running, delete ${serverLock.LOCK_FILE} or add -- --force.`);
    process.exit(1);
  }
  if (!fs.existsSync(STORE_PATH)) {
    console.error(`There is no hash store at ${STORE_PATH}. Set STORE_PATH or DATA_DIR to where your store is.`);
    process.exit(1);
  }

  const hadDb = fs.existsSync(DB_PATH);
  const { initDatabase, get } = require('../server/database');
  await initDatabase();
  const before = get('SELECT COUNT(*) AS n FROM models').n;
  console.log(hadDb ? `Adding missing models to ${DB_PATH} (${before} models in it now).` : `No database found, making a new one at ${DB_PATH}.`);
  console.log(`Reading ${STORE_PATH}...`);

  const store = require('../server/utils/store');
  const result = store.restoreFromStore({
    onModel: r => { if (r.error) console.warn(`  could not restore ${r.dir}: ${r.error}`); }
  });
  const after = get('SELECT COUNT(*) AS n FROM models').n;

  console.log(`Found ${result.found} models in the store: ${result.restored} restored, ${result.existing} already in the database, ${result.failed} failed.`);
  if (result.linkedVersions) console.log(`Linked ${result.linkedVersions} versions to their parent models.`);
  console.log(`The database now holds ${after} models.`);
  if (!hadDb) console.log('Users, collections, print history and settings are not in meta.json. Register again; the first account becomes the admin.');
  process.exit(result.failed ? 1 : 0);
})().catch(err => {
  console.error(`Rebuild failed: ${err.message}`);
  process.exit(1);
});
