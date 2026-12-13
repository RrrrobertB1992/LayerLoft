/**
 * A small file in the data folder that says a LayerLoft server is running on it.
 * Command-line tools that write the database (npm run rebuild) check it, because
 * the running server keeps the database in memory and would overwrite their work.
 */
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('../config');

const LOCK_FILE = path.join(DATA_DIR, 'layerloft.pid');

function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

/** The process id of a server running on this data folder, or null. */
function runningServerPid() {
  let pid;
  try { pid = parseInt(fs.readFileSync(LOCK_FILE, 'utf8'), 10); } catch (e) { return null; }
  if (pid === process.pid) return null;
  return isAlive(pid) ? pid : null;
}

function claim() {
  try { fs.writeFileSync(LOCK_FILE, String(process.pid)); } catch (e) { return; /* read-only data folder: nothing to protect */ }
  // Every shutdown path ends in process.exit, so the file goes with the process.
  process.on('exit', release);
}

function release() {
  try {
    if (parseInt(fs.readFileSync(LOCK_FILE, 'utf8'), 10) === process.pid) fs.unlinkSync(LOCK_FILE);
  } catch (e) { /* already gone */ }
}

module.exports = { LOCK_FILE, runningServerPid, claim, release };
