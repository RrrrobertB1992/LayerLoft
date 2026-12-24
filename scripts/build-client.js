// Builds the new front end (client/, issue #67) into public/next/ when it is missing
// or older than its source. `npm start` and `npm run test:e2e` run this first, so
// nobody has to remember to build after an update. `npm run build` always builds.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const built = path.join(root, 'public', 'next', 'index.html');

/** The newest change time of a file or of anything in a folder. */
function newest(p) {
  if (!fs.existsSync(p)) return 0;
  const stat = fs.statSync(p);
  if (!stat.isDirectory()) return stat.mtimeMs;
  let latest = stat.mtimeMs;
  for (const entry of fs.readdirSync(p)) latest = Math.max(latest, newest(path.join(p, entry)));
  return latest;
}

const sources = ['client', 'vite.config.mjs', 'package-lock.json'].map(p => path.join(root, p));
const builtAt = fs.existsSync(built) ? fs.statSync(built).mtimeMs : 0;
if (builtAt && sources.every(p => newest(p) <= builtAt)) process.exit(0);

console.log('Building the new front end (client/ to public/next/)...');
execFileSync(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--config', path.join(root, 'vite.config.mjs')], { cwd: root, stdio: 'inherit' });
