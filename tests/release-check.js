/**
 * LayerLoft Automated Pre-Release Test Suite
 * Run via: npm test (or node tests/release-check.js)
 *
 * Covers:
 *  1. JS syntax & accidental duplicate template literal check (Issue #72 guard)
 *  2. Frontend UI.* component rendering smoke test with realistic data
 *  3. Frontend button/handler integrity (every onclick/onsubmit/onchange App.* & API.* exists)
 *  4. Live E2E API & Security tests against an isolated temporary database & library:
 *     - Health check (/healthz)
 *     - Auth & RBAC (Admin vs Viewer vs Unauthenticated)
 *     - Model creation & 3D file upload
 *     - Tagging, Category assignment (single & bulk), Collection assignment
 *     - Collection editing (name, description, visibility)
 *     - Unauthorized model/collection deletion blocked (Unauthenticated=401, Viewer=403, No-CSRF=403)
 *     - Authorized model deletion (single & bulk)
 *     - Settings toggle persistence (Issue #70 guard)
 */

const fs = require('fs');
const http = require('http');
const path = require('path');
const os = require('os');
const vm = require('vm');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');
const AdmZip = require('adm-zip');

const ROOT_DIR = path.resolve(__dirname, '..');
let passed = 0;
let failed = 0;
const failures = [];

function ok(name) {
  passed++;
  console.log(`  \x1b[32m✓\x1b[0m ${name}`);
}

function fail(name, err) {
  failed++;
  const msg = err instanceof Error ? err.message : String(err);
  failures.push({ name, msg });
  console.error(`  \x1b[31m✗\x1b[0m ${name}\n    \x1b[31m→ ${msg}\x1b[0m`);
}

async function check(name, fn) {
  try {
    await fn();
    ok(name);
  } catch (err) {
    fail(name, err);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'Assertion failed');
}

// ─── update.sh: stops a running LayerLoft server before updating ────────────

async function runUpdateScriptTests() {
  console.log('\n\x1b[1m[update.sh] Stopping a running server before an update\x1b[0m');
  if (process.platform === 'win32') {
    console.log('  (skipped on Windows: update.sh is a shell script)');
    return;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-update-'));
  const originDir = path.join(tmpRoot, 'origin.git');
  const seedDir = path.join(tmpRoot, 'seed');
  const workDir = path.join(tmpRoot, 'LayerLoft');
  const gitEnv = {
    ...process.env,
    GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid',
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1'
  };
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, env: gitEnv, encoding: 'utf8' }).trim();
  const children = [];

  // A stand-in for the server: writes its pid file like server/utils/serverLock.js,
  // listens on PORT, and on SIGTERM saves (a marker file) and removes the pid file.
  const fakeServer = `
const fs = require('fs'), path = require('path'), http = require('http');
const dataDir = path.resolve(process.env.DATA_DIR || 'data');
fs.mkdirSync(dataDir, { recursive: true });
const pidFile = path.join(dataDir, 'layerloft.pid');
if (!process.env.NO_PID_FILE) fs.writeFileSync(pidFile, String(process.pid));
http.createServer((q, r) => r.end('ok')).listen(Number(process.env.PORT), () => console.log('listening'));
process.on('SIGTERM', () => {
  fs.writeFileSync(path.join(dataDir, 'saved-on-stop'), String(process.pid));
  try { fs.unlinkSync(pidFile); } catch (e) {}
  process.exit(0);
});
`;

  function freePort() {
    return new Promise((resolve, reject) => {
      const s = http.createServer();
      s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
      s.on('error', reject);
    });
  }

  function startFake(env) {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['server/index.js'], { cwd: workDir, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
      children.push(child);
      child.exited = new Promise(r => child.on('exit', () => r()));
      const timer = setTimeout(() => reject(new Error('fake server did not start')), 10000);
      child.stdout.on('data', d => { if (String(d).includes('listening')) { clearTimeout(timer); resolve(child); } });
      child.on('exit', () => { clearTimeout(timer); reject(new Error('fake server exited early')); });
    });
  }

  function isRunning(pid) {
    try { process.kill(pid, 0); return true; } catch (e) { return false; }
  }

  function runUpdate(args, env) {
    return new Promise(resolve => {
      const child = spawn('sh', ['update.sh', ...args], { cwd: workDir, env: { ...gitEnv, ...env } });
      let out = '';
      child.stdout.on('data', d => { out += d; });
      child.stderr.on('data', d => { out += d; });
      child.on('exit', code => resolve({ code, out }));
    });
  }

  try {
    git(tmpRoot, 'init', '--quiet', '--bare', '-b', 'main', originDir);
    fs.mkdirSync(path.join(seedDir, 'server'), { recursive: true });
    fs.copyFileSync(path.join(ROOT_DIR, 'update.sh'), path.join(seedDir, 'update.sh'));
    fs.writeFileSync(path.join(seedDir, 'server', 'index.js'), fakeServer);
    fs.writeFileSync(path.join(seedDir, 'start.sh'), '#!/usr/bin/env sh\necho started > started.txt\n');
    fs.writeFileSync(path.join(seedDir, '.gitignore'), 'data/\nmydata/\n.env\nstarted.txt\n');
    fs.writeFileSync(path.join(seedDir, 'version.txt'), 'one\n');
    fs.writeFileSync(path.join(seedDir, 'package.json'), '{\n  "name": "layerloft",\n  "version": "1.0.0"\n}\n');
    fs.writeFileSync(path.join(seedDir, 'CHANGELOG.md'), '# Changelog\n\n### 1.0.0: First\n\n- First.\n');
    fs.chmodSync(path.join(seedDir, 'update.sh'), 0o755);
    fs.chmodSync(path.join(seedDir, 'start.sh'), 0o755);
    git(seedDir, 'init', '--quiet', '-b', 'main');
    git(seedDir, 'add', '-A');
    git(seedDir, 'commit', '--quiet', '-m', 'one');
    git(seedDir, 'remote', 'add', 'origin', originDir);
    git(seedDir, 'push', '--quiet', 'origin', 'main');
    git(tmpRoot, 'clone', '--quiet', originDir, workDir);
    // A newer main to update to.
    fs.writeFileSync(path.join(seedDir, 'version.txt'), 'two\n');
    git(seedDir, 'commit', '--quiet', '-am', 'two');
    git(seedDir, 'push', '--quiet', 'origin', 'main');

    await check('update.sh stops the running server gently (DATA_DIR and PORT from .env), updates, then starts with --start', async () => {
      const port = await freePort();
      fs.writeFileSync(path.join(workDir, '.env'), `PORT=${port}\nDATA_DIR="./mydata" # data folder\n`);
      const server = await startFake({ PORT: String(port), DATA_DIR: 'mydata' });
      const res = await runUpdate(['--start'], {});
      assert(res.code === 0, `update.sh should succeed, exit ${res.code}: ${res.out}`);
      assert(!isRunning(server.pid), 'The old server should have been stopped');
      assert(fs.readFileSync(path.join(workDir, 'mydata', 'saved-on-stop'), 'utf8') === String(server.pid), 'The server should have stopped through its SIGTERM handler (saving first)');
      assert(/LayerLoft stopped/.test(res.out), `Output should say the server was stopped: ${res.out}`);
      assert(fs.readFileSync(path.join(workDir, 'version.txt'), 'utf8') === 'two\n', 'The update should have happened after the stop');
      assert(fs.existsSync(path.join(workDir, 'started.txt')), '--start should run ./start.sh after the update');
    });

    await check('update.sh leaves a process alone when a stale pid file names a program that is not LayerLoft', async () => {
      const decoy = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
      children.push(decoy);
      await new Promise(r => setTimeout(r, 200));
      fs.mkdirSync(path.join(workDir, 'mydata'), { recursive: true });
      fs.writeFileSync(path.join(workDir, 'mydata', 'layerloft.pid'), String(decoy.pid));
      fs.rmSync(path.join(workDir, 'started.txt'), { force: true });
      const res = await runUpdate([], {});
      assert(res.code === 0, `update.sh should succeed, exit ${res.code}: ${res.out}`);
      assert(isRunning(decoy.pid), 'A process that is not LayerLoft must never be stopped');
      assert(/not LayerLoft/.test(res.out) && /left alone/.test(res.out), `Output should say the process was left alone: ${res.out}`);
      assert(!fs.existsSync(path.join(workDir, 'started.txt')), 'Without --start, update.sh should not start LayerLoft');
      decoy.kill();
      fs.rmSync(path.join(workDir, 'mydata', 'layerloft.pid'), { force: true });
    });

    await check('update.sh with no server running just updates', async () => {
      const res = await runUpdate([], {});
      assert(res.code === 0, `update.sh should succeed, exit ${res.code}: ${res.out}`);
      assert(!/Stopping/.test(res.out), `Nothing should be stopped: ${res.out}`);
    });

    const hasPortTool = ['lsof', 'ss'].some(t => { try { execFileSync('sh', ['-c', `command -v ${t}`], { stdio: 'ignore' }); return true; } catch (e) { return false; } });
    if (hasPortTool) {
      await check('update.sh finds a LayerLoft server from this folder by its port when there is no pid file', async () => {
        const port = await freePort();
        fs.writeFileSync(path.join(workDir, '.env'), `PORT=${port}\n`);
        const server = await startFake({ PORT: String(port), NO_PID_FILE: '1' });
        const res = await runUpdate([], {});
        assert(res.code === 0, `update.sh should succeed, exit ${res.code}: ${res.out}`);
        assert(!isRunning(server.pid), `The server on port ${port} should have been stopped: ${res.out}`);
        assert(/LayerLoft was stopped for the update/.test(res.out), `Output should say to start it again: ${res.out}`);
      });
    } else {
      console.log('  (port check skipped: neither lsof nor ss is installed)');
    }

    // Pull requests on the test origin: each a branch from main, pushed to refs/pull/N/head
    // like GitHub does. Every one of them raises the version and adds a CHANGELOG line.
    const makePr = (number, version, files) => {
      git(seedDir, 'checkout', '--quiet', '-b', `pr${number}`, 'main');
      for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(seedDir, name), text);
      fs.writeFileSync(path.join(seedDir, 'package.json'), `{\n  "name": "layerloft",\n  "version": "${version}"\n}\n`);
      const log = fs.readFileSync(path.join(seedDir, 'CHANGELOG.md'), 'utf8');
      fs.writeFileSync(path.join(seedDir, 'CHANGELOG.md'), log.replace('# Changelog\n\n', `# Changelog\n\n### ${version}: Pull request ${number}\n\n- Change ${number}.\n\n`));
      git(seedDir, 'add', '-A');
      git(seedDir, 'commit', '--quiet', '-m', `pull request ${number}`);
      git(seedDir, 'push', '--quiet', 'origin', `HEAD:refs/pull/${number}/head`);
      git(seedDir, 'checkout', '--quiet', 'main');
    };
    makePr(5, '1.0.1', { 'five.txt': 'five\n' });
    makePr(6, '1.0.2', { 'six.txt': 'six\n' });
    makePr(7, '1.0.1', { 'version.txt': 'seven\n' });
    makePr(8, '1.0.1', { 'version.txt': 'eight\n' });
    fs.writeFileSync(path.join(workDir, '.env'), `PORT=${await freePort()}\n`);

    await check('update.sh 5 6 loads two pull requests together, combining the version number and CHANGELOG lines', async () => {
      const res = await runUpdate(['5', '6'], {});
      assert(res.code === 0, `update.sh should succeed, exit ${res.code}: ${res.out}`);
      assert(git(workDir, 'branch', '--show-current') === 'prs-5-6', `Should be on branch prs-5-6: ${res.out}`);
      assert(fs.existsSync(path.join(workDir, 'five.txt')) && fs.existsSync(path.join(workDir, 'six.txt')), 'Both pull requests should be in the copy');
      assert(fs.readFileSync(path.join(workDir, 'version.txt'), 'utf8') === 'two\n', 'The latest main should be underneath');
      const pkg = JSON.parse(fs.readFileSync(path.join(workDir, 'package.json'), 'utf8'));
      assert(pkg.version === '1.0.1', `package.json should keep the first version number, got ${pkg.version}`);
      const log = fs.readFileSync(path.join(workDir, 'CHANGELOG.md'), 'utf8');
      assert(log.includes('Change 5.') && log.includes('Change 6.') && !/^(<<<<<<<|=======|>>>>>>>)/m.test(log), `CHANGELOG.md should keep both entries without conflict markers:\n${log}`);
      assert(/Updated to pull requests #5 and #6 together/.test(res.out) && /CHANGELOG\.md/.test(res.out), `Output should say what was loaded and combined: ${res.out}`);
      const again = await runUpdate(['5', '6'], {});
      assert(again.code === 0, `Loading the same pull requests again should rebuild the branch: ${again.out}`);
    });

    await check('update.sh changes nothing and names the pull requests when two of them change the same lines', async () => {
      const before = git(workDir, 'rev-parse', 'HEAD');
      const res = await runUpdate(['7', '5', '8'], {});
      assert(res.code === 1, `update.sh should stop, exit ${res.code}: ${res.out}`);
      assert(/#8 clashes with #7/.test(res.out) && /version\.txt/.test(res.out) && /Nothing was changed/.test(res.out), `Output should name the clash: ${res.out}`);
      assert(git(workDir, 'rev-parse', 'HEAD') === before && git(workDir, 'branch', '--show-current') === 'prs-5-6', 'The copy should be left as it was');
      assert(!git(workDir, 'branch', '--list', 'prs-7-5-8'), 'No branch should be made for a clash');
      assert(git(workDir, 'status', '--porcelain') === '', `The folder should be unchanged: ${git(workDir, 'status', '--porcelain')}`);
    });

    await check('update.sh refuses a number given twice, and still loads one pull request on its own', async () => {
      const twice = await runUpdate(['5', '05'], {});
      assert(twice.code === 1 && /twice/.test(twice.out), `A number given twice should be refused: ${twice.out}`);
      const one = await runUpdate(['6'], {});
      assert(one.code === 0 && git(workDir, 'branch', '--show-current') === 'pr-6', `./update.sh 6 should load pull request #6 alone: ${one.out}`);
      assert(!fs.existsSync(path.join(workDir, 'five.txt')) && fs.existsSync(path.join(workDir, 'six.txt')), 'Only pull request #6 should be in the copy');
    });

    await check('update.sh leaves a combined branch alone when it has commits of your own', async () => {
      git(workDir, 'checkout', '--quiet', 'prs-5-6');
      fs.writeFileSync(path.join(workDir, 'mine.txt'), 'mine\n');
      git(workDir, 'add', 'mine.txt');
      git(workDir, 'commit', '--quiet', '-m', 'my own commit');
      const mine = git(workDir, 'rev-parse', 'HEAD');
      const res = await runUpdate(['5', '6'], {});
      assert(res.code === 1 && /did not put there/.test(res.out), `update.sh should refuse: ${res.out}`);
      assert(git(workDir, 'rev-parse', 'prs-5-6') === mine, 'Your commit should still be on the branch');
    });
  } finally {
    for (const c of children) { try { c.kill('SIGKILL'); } catch (e) {} }
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {}
  }
}

// ─── The new front end (client/, issue #67) ─────────────────────────────────

/** Every file under dir whose name ends with one of exts, skipping node_modules. */
function getFilesByExt(dir, exts) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') out.push(...getFilesByExt(full, exts));
    } else if (exts.some(ext => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

async function runClientChecks() {
  console.log('\n\x1b[1m[New front end] One file per page, no inline styles, and it builds (#67)\x1b[0m');
  const clientDir = path.join(ROOT_DIR, 'client');

  await check('No inline style attributes in the new pages and parts', () => {
    const found = [];
    for (const file of [...getFilesByExt(clientDir, ['.vue']), path.join(clientDir, 'index.html')]) {
      const text = fs.readFileSync(file, 'utf8');
      // Only the markup: a .vue file's <template>, or the whole of index.html.
      const markup = file.endsWith('.vue') ? (text.match(/<template>[\s\S]*<\/template>/) || [''])[0] : text;
      markup.split('\n').forEach((line, i) => {
        if (/(^|[\s"'])(?:v-bind)?:?style\s*=/.test(line)) found.push(`${path.relative(ROOT_DIR, file)} (template line ${i + 1}): ${line.trim()}`);
      });
    }
    assert(found.length === 0, `Use a class in the file's <style> block (and v-bind() there for a value that changes) instead of an inline style:\n      ${found.join('\n      ')}`);
  });

  await check('Every page is its own file, loaded only when it is opened', () => {
    const router = fs.readFileSync(path.join(clientDir, 'src', 'router.js'), 'utf8');
    assert(!/^\s*import\s[^;]*['"]\.\/pages\//m.test(router), 'router.js imports a page directly; use component: () => import(\'./pages/Name.vue\') so one page can\'t break the others');
    // Pages in folders too, like pages/settings/LookSettings.vue.
    const pages = fs.readdirSync(path.join(clientDir, 'src', 'pages'), { recursive: true }).map(f => String(f).split(path.sep).join('/')).filter(f => f.endsWith('.vue'));
    for (const page of pages) {
      assert(router.includes(`import('./pages/${page}')`), `${page} is in client/src/pages but router.js doesn't load it with import('./pages/${page}')`);
    }
  });

  await check('The new front end builds (a mistake like a missing bracket fails here)', () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-client-build-'));
    try {
      execFileSync(process.execPath, [path.join(ROOT_DIR, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--config', path.join(ROOT_DIR, 'vite.config.mjs'), '--outDir', outDir, '--emptyOutDir', '--logLevel', 'error'], { cwd: ROOT_DIR, stdio: 'pipe' });
      assert(fs.existsSync(path.join(outDir, 'index.html')), 'The build made no index.html');
    } catch (e) {
      throw new Error(`The build failed: ${(e.stderr && e.stderr.toString()) || e.message}`);
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });
}

// ─── 1. STATIC SYNTAX & TEMPLATE LITERAL CHECKS ─────────────────────────────

function getJsFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'vendor' || entry.name === 'node_modules') continue;
      out.push(...getJsFiles(full));
    } else if (entry.name.endsWith('.js')) {
      out.push(full);
    }
  }
  return out;
}

async function runStaticAndUiChecks() {
  console.log('\n\x1b[1m[1/5] Frontend, Buttons & Static Integrity Checks\x1b[0m');

  const jsFiles = [
    ...getJsFiles(path.join(ROOT_DIR, 'server')),
    ...getJsFiles(path.join(ROOT_DIR, 'public', 'js'))
  ];

  await check(`All ${jsFiles.length} server & frontend JS files pass syntax check (node -c)`, () => {
    for (const f of jsFiles) {
      const stat = fs.statSync(f);
      assert(stat.size > 0, `File is empty (0 bytes): ${path.relative(ROOT_DIR, f)}`);
      execFileSync(process.execPath, ['-c', f], { stdio: 'pipe' });
    }
  });

  await check('No accidental back-to-back template literals (`...` `...`) in JS files (Issue #72 guard)', () => {
    for (const f of jsFiles) {
      const content = fs.readFileSync(f, 'utf8');
      const match = /`\s*\r?\n\s*`/.exec(content);
      if (match) {
        const line = content.substring(0, match.index).split('\n').length;
        throw new Error(`Back-to-back template literal found in ${path.relative(ROOT_DIR, f)}:${line}`);
      }
    }
  });

  await check('Page colors come from the theme: no typed colors in the page JS or stylesheet rules, and no undefined color variables', () => {
    // A typed color like #3b82f6 or rgba(...) in an inline style or a stylesheet rule
    // never changes with the theme. Use a variable from style.css instead, and add a new
    // one (with a value in every theme block that needs it) when none fits.
    const COLOR = /(?<![\w(&/])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![\w-])|\brgba?\(/;
    // Colors that stay the same in every theme on purpose.
    const fixedInJs = [
      /accent-color-btn/,                 // accent color choices show their own color
      /viewer-swatch/,                    // model color choices in the 3D viewer
      /currentColorHex = '#00ccee'/,      // default model color in the 3D viewer
      /getHexString\(\) : '#00d4ff'/,     // a part's color from the model file
      /logo-icon\.png/,                   // glow around the logo
      /UNKNOWN_FILAMENT/,                 // filament color data from 3MF files
      /add-\$\{type\}-color/,             // default color for a new category or tag
      /\['#[0-9a-f]{6}', '[A-Z][a-z]+'\]/,  // the color picker's preset colors
      /INK_(DARK|LIGHT): '#/,            // the check mark on a chosen color in the color picker
      /color-hex-(input|hint)/,           // the color picker's example hex code
      /\|\| '#8b5cf6'/,
      /#78350f, #b45309/                  // G-code file placeholder art
    ];
    const problems = [];
    const pageJs = fs.readdirSync(path.join(ROOT_DIR, 'public/js')).filter(f => f.endsWith('.js'));
    for (const f of pageJs) {
      fs.readFileSync(path.join(ROOT_DIR, 'public/js', f), 'utf8').split('\n').forEach((line, i) => {
        if (/^\s*(\/\/|\*)/.test(line)) return;
        if (COLOR.test(line) && !fixedInJs.some(r => r.test(line))) problems.push(`public/js/${f}:${i + 1}`);
      });
    }
    const css = fs.readFileSync(path.join(ROOT_DIR, 'public/css/style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    // Theme and accent blocks hold the values; the logo wordmark, the Ko-fi button and the
    // 3D viewer's backdrop (which matches the 3D scene) stay the same in every theme.
    const fixedRules = /data-theme|data-accent|^:root|^@|kofi|nav-title-loft|viewer-container|viewer-fullscreen-active/i;
    const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
    let m;
    while ((m = ruleRe.exec(css))) {
      const selector = m[1].trim();
      if (fixedRules.test(selector)) continue;
      for (const decl of m[2].split(';')) {
        if (decl.trim().startsWith('--')) continue;
        if (COLOR.test(decl)) problems.push(`style.css ${selector.slice(0, 60)} { ${decl.trim().slice(0, 60)} }`);
      }
    }
    assert(problems.length === 0, `Typed colors that won't follow the theme:\n      ${problems.join('\n      ')}`);

    // Every color variable used must exist, or the color silently disappears.
    const defined = new Set(css.match(/--[\w-]+(?=\s*:)/g));
    const used = new Set();
    for (const src of [css, ...pageJs.map(f => fs.readFileSync(path.join(ROOT_DIR, 'public/js', f), 'utf8'))]) {
      for (const u of src.matchAll(/var\((--[\w-]+)/g)) used.add(u[1]);
    }
    const missing = [...used].filter(v => !defined.has(v) && !/^--(x|accent-)$/.test(v));
    assert(missing.length === 0, `CSS variables used but never defined: ${missing.join(', ')}`);
  });

  await check('Static AST scope & undeclared identifier scanner across all server & client JS files (Issue #81 guard)', () => {
    const { checkAllScopes } = require('./ast-scope-checker');
    checkAllScopes(ROOT_DIR);
  });

  // Load API, UI, and App into a browser-like sandbox
  const sandbox = {
    window: { location: { hash: '', origin: 'http://localhost:3000', pathname: '/' }, addEventListener: () => {} },
    document: {
      getElementById: () => ({ innerHTML: '', textContent: '', style: {}, classList: { add: () => {}, remove: () => {}, toggle: () => {} }, addEventListener: () => {}, querySelectorAll: () => [], querySelector: () => null, appendChild: () => {} }),
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({ style: {}, classList: { add: () => {} }, appendChild: () => {} }),
      body: { appendChild: () => {}, setAttribute: () => {}, getAttribute: () => null, classList: { toggle: () => {}, add: () => {}, remove: () => {} }, style: {} },
      documentElement: { setAttribute: () => {}, getAttribute: () => null },
      addEventListener: () => {}
    },
    localStorage: {
      _store: {},
      getItem(k) { return this._store[k] || null; },
      setItem(k, v) { this._store[k] = String(v); },
      removeItem(k) { delete this._store[k]; }
    },
    navigator: { clipboard: { writeText: async () => {} } },
    location: { hash: '', search: '', pathname: '/', reload: () => {} },
    history: {
      replaceState: (st, tit, url) => {
        if (sandbox && sandbox.location) {
          sandbox.location.search = url.includes('?') ? '?' + url.split('?')[1].split('#')[0] : '';
        }
      }
    },
    fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
    FormData: class {},
    URLSearchParams,
    encodeURIComponent,
    decodeURIComponent,
    console,
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {}
  };
  sandbox.window.document = sandbox.document;
  sandbox.window.localStorage = sandbox.localStorage;
  sandbox.window.location = sandbox.location;
  sandbox.window.history = sandbox.history;

  const apiCode = fs.readFileSync(path.join(ROOT_DIR, 'public/js/api.js'), 'utf8');
  const compCode = fs.readFileSync(path.join(ROOT_DIR, 'public/js/components.js'), 'utf8');
  const appCode = fs.readFileSync(path.join(ROOT_DIR, 'public/js/app.js'), 'utf8');
  // AI tag suggestions (#60) add their own API calls, templates and handlers.
  const aiCode = fs.readFileSync(path.join(ROOT_DIR, 'public/js/ai-tags.js'), 'utf8');

  // The bed check (#59), shared with the server.
  const bedCode = fs.readFileSync(path.join(ROOT_DIR, 'public/js/bed-check.js'), 'utf8');
  // What today's pages and the new pages both know about printers.
  const printerInfoCode = fs.readFileSync(path.join(ROOT_DIR, 'public/js/printer-info.js'), 'utf8');

  vm.createContext(sandbox);
  vm.runInContext(`${apiCode}\n${bedCode}\n${printerInfoCode}\n${compCode}\n${appCode}\n${aiCode}\nthis.__API = API; this.__UI = UI; this.__App = App; this.__ColorPicker = ColorPicker;`, sandbox);

  const { __API: API, __UI: UI, __App: App, __ColorPicker: ColorPicker } = sandbox;
  App.currentUser = { id: 1, username: 'admin', email: 'admin@example.com', role: 'admin' };
  App.selectedModelIds = [1];
  App.selectedBrowsePaths = ['folderA/test.stl'];
  App.currentFormatFilter = 'all';

  const mockCategories = [{ id: 1, name: 'Functional', color: '#00d4ff', model_count: 5 }];
  const mockTags = [{ id: 1, name: 'gridfinity', model_count: 3 }];
  const mockUsers = [{ id: 1, username: 'admin', email: 'admin@example.com', role: 'admin', model_count: 5 }];
  const mockProjects = [{ id: 1, name: 'Voron Build', description: 'Printer parts', visibility: 'public', user_id: 1, model_count: 2, thumbnails: [] }];
  const mockModel = {
    id: 1,
    name: 'Voron Stealthburner',
    description: '# Stealthburner\nPrint in ABS.',
    category_id: 1,
    category_name: 'Functional',
    category_color: '#00d4ff',
    user_id: 1,
    uploader_name: 'admin',
    file_count: 2,
    file_types: ['stl', '3mf', 'step', 'gcode'],
    has_printed: true,
    print_count: 1,
    thumbnail: '/uploads/thumb.png',
    stl_file: '/uploads/part.stl',
    updated_at: '2026-09-27 12:00:00',
    created_at: '2026-09-27 12:00:00',
    tags: mockTags,
    projects: mockProjects,
    versions: [],
    files: [
      { id: 10, model_id: 1, filename: 'main_body.stl', original_name: 'main_body.stl', file_type: 'stl', file_size: 102400, url: '/uploads/main_body.stl', is_preview: true },
      { id: 11, model_id: 1, filename: 'plate.gcode', original_name: 'plate.gcode', file_type: 'gcode', file_size: 204800, url: '/uploads/plate.gcode', metadata: JSON.stringify({ printTime: '2h 15m', filamentType: 'PLA', weight: 42 }) }
    ],
    prints: [{ id: 1, material_name: 'PLA', success: 1, notes: 'Clean print', printed_at: '2026-09-27' }]
  };

  const roleKeys = UI.ROLE_PERMISSIONS.owner;
  const mockRolesInfo = {
    canEdit: true,
    permissions: roleKeys.map(k => ({ key: k, group: k.includes('Collection') ? 'Collections' : 'Models', label: `Label ${k}`, description: `About ${k} <b>` })),
    roles: [
      { id: 'owner', name: 'Owner', description: 'First', permissions: roleKeys, builtIn: true, locked: true, userCount: 1, canGive: false },
      { id: 'admin', name: 'Admin', description: 'All', permissions: roleKeys, builtIn: true, userCount: 2, canGive: true },
      { id: 'uploader', name: 'Uploader', description: 'Adds', permissions: UI.ROLE_PERMISSIONS.uploader, builtIn: true, userCount: 0, canGive: true },
      { id: 'viewer', name: 'Viewer', description: 'Looks', permissions: [], builtIn: true, userCount: 3, canGive: true },
      { id: 'printer-op', name: 'Printer <op>', description: '', permissions: ['sendToPrinter'], builtIn: false, userCount: 1, canGive: true }
    ]
  };

  await check('All UI.* template functions render without runtime errors on populated data', () => {
    const renders = [
      ['UI.modelCard', () => UI.modelCard(mockModel)],
      ['UI.toolbar', () => UI.toolbar(mockCategories, mockTags, mockUsers, 'all')],
      ['UI.modelDetail', () => UI.modelDetail(mockModel, true)],
      ['UI.projectsPage', () => UI.projectsPage(mockProjects)],
      ['UI.collectionsBulkBar', () => UI.collectionsBulkBar(2)],
      ['UI.collectionModelsBulkBar', () => UI.collectionModelsBulkBar(1, 2)],
      ['UI.addModelsToCollectionModal', () => UI.addModelsToCollectionModal([mockModel], [1], 1)],
      ['UI.editProjectModal', () => UI.editProjectModal(mockProjects[0])],
      ['UI.projectCard', () => UI.projectCard(mockProjects[0])],
      ['UI.projectDetail', () => UI.projectDetail({ ...mockProjects[0], models: [mockModel] })],
      ['UI.folderCard', () => UI.folderCard({ name: 'Subfolder', path: 'Subfolder', itemCount: 4, thumbnails: ['/uploads/a.png', '/uploads/b.png'] })],
      ['UI.browseFileCard', () => UI.browseFileCard({ name: 'part.stl', type: 'stl', ext: 'stl', size: 50000, url: '/library-files/part.stl', folderPath: 'Subfolder', metadata: { printTime: '1h', filamentType: 'PETG', tempNozzle: 240 } })],
      ['UI.bulkActionBar', () => UI.bulkActionBar(2)],
      ['UI.bulkBrowseActionBar', () => UI.bulkBrowseActionBar(2, false)],
      ['UI.bulkTagForm', () => UI.bulkTagForm(mockTags)],
      ['UI.bulkMoveForm', () => UI.bulkMoveForm(mockCategories, 2)],
      ['UI.bulkBrowseCategoryForm', () => UI.bulkBrowseCategoryForm(mockCategories, 2)],
      ['UI.bulkCollectionForm', () => UI.bulkCollectionForm(mockProjects)],
      ['UI.collectionSelectForm', () => UI.collectionSelectForm(mockProjects, [1], 1)],
      ['UI.bulkDeleteForm', () => UI.bulkDeleteForm(2)],
      ['UI.bulkBrowseDeleteForm', () => UI.bulkBrowseDeleteForm(2)],
      ['UI.modelForm', () => UI.modelForm(mockModel, mockCategories, mockTags)],
      ['UI.projectForm', () => UI.projectForm(mockProjects[0])],
      ['UI.taxonomyTab (categories)', () => UI.taxonomyTab('categories', [{ id: 1, name: 'Toys <b>', color: '#22c55e', model_count: 3 }], { isAdmin: true })],
      ['UI.taxonomyTab (tags, viewer)', () => UI.taxonomyTab('tags', mockTags, { isAdmin: false })],
      ['UI.taxonomyTab (materials)', () => UI.taxonomyTab('materials', [{ id: 1, name: 'PLA', is_preset: 1, usage_count: 2 }, { id: 9, name: 'Mine', is_preset: 0, usage_count: 0 }], { isAdmin: true })],
      ['UI.taxonomyList (empty)', () => UI.taxonomyList('tags', [], { isAdmin: true })],
      ['UI.taxonomyForm (category)', () => UI.taxonomyForm('categories', { id: 1, name: 'Toys', color: '#22c55e', model_count: 1 })],
      ['UI.taxonomyForm (material)', () => UI.taxonomyForm('materials', { id: 9, name: 'Mine', usage_count: 0 })],
      ['UI.usersTab', () => UI.usersTab([{ id: 2, username: 'b <i>', email: 'b@example.test', role: 'viewer' }, { id: 1, username: 'owner', email: 'o@example.test', role: 'admin' }], { meId: 1 })],
      ['UI.usersList (empty)', () => UI.usersList([], { meId: 1 })],
      ['UI.rolesPanel', () => UI.rolesPanel(mockRolesInfo)],
      ['UI.roleForm (new)', () => UI.roleForm(null, mockRolesInfo)],
      ['UI.roleForm (built in)', () => UI.roleForm(mockRolesInfo.roles[1], mockRolesInfo)],
      ['UI.inviteForm', () => UI.inviteForm()],
      ['UI.inviteLinkPanel', () => UI.inviteLinkPanel('a@example.test', 'http://x/#/register?token=abc', 'Connection <refused>')],
      ['UI.uiSettingsForm', () => UI.uiSettingsForm({ default_landing_page: 'models', enable_categories: 'true', default_view_mode: 'grid' })],
      ['UI.systemSettingsForm', () => UI.systemSettingsForm({ scan_zip_archives: 'true', scan_method: 'folder' })],
      ['UI.backupSettingsForm (loading)', () => UI.backupSettingsForm(null)],
      ['UI.backupSettingsForm', () => UI.backupSettingsForm({ settings: { enabled: true, hours: 24, keep: 7, folder: '', defaultFolder: '/srv/data/backups', folderInUse: '/srv/data/backups', lastAt: '2026-12-15T21:03:05.123Z', lastFile: 'layerloft-backup-2026-12-15T21-03-05-123Z.zip', lastError: 'Disk <full>', lastErrorAt: '2026-12-15T22:00:00Z' }, intervals: [6, 12, 24, 168], maxKeep: 365, backups: [{ name: 'layerloft-backup-2026-12-15T21-03-05-123Z.zip', kind: 'backup', createdAt: '2026-12-15T21:03:05.123Z', size: 2048, infoFile: 'layerloft-backup-2026-12-15T21-03-05-123Z-info.json' }, { name: 'layerloft-before-import-2026-12-14T10-00-00-000Z.zip', kind: 'before-import', createdAt: '2026-12-14T10:00:00.000Z', size: 1024, infoFile: null }] })],
      ['UI.savedBackupsList (empty)', () => UI.savedBackupsList([])],
      ['UI.infoImportSummary (preview)', () => UI.infoImportSummary({ applied: false, mode: 'merge', message: '2 models matched', summary: { matched: 2, willChange: 1, notFound: 1, notFoundNames: ['Gone <b>'], newTags: ['new'], newCategories: [], newMaterials: [], newCollections: ['Shelf'], recoloredCategories: [], warnings: ['A warning'] } })],
      ['UI.infoImportSummary (applied)', () => UI.infoImportSummary({ applied: true, mode: 'replace', message: 'done', backup: 'layerloft-before-import-2026-12-14T10-00-00-000Z.zip', summary: { matched: 1, willChange: 1 } })],
      ['UI.storageInfo (loading)', () => UI.storageInfo(null)],
      ['UI.storageInfo', () => UI.storageInfo({ store_path: '/srv/store', data_dir: '/srv/data', database_bytes: 4096, old_library_path: '/srv/library', store: { models: 2, files: 7, bytes: 123456 } })],
      ['UI.storageInfo (error)', () => UI.storageInfo({ error: 'Forbidden' })],
      ['UI.storeCheckInfo (loading)', () => UI.storeCheckInfo(null)],
      ['UI.storeCheckInfo (running)', () => UI.storeCheckInfo({ running: true, report: null })],
      ['UI.storeCheckInfo (none yet)', () => UI.storeCheckInfo({ running: false, report: null })],
      ['UI.storeCheckInfo', () => UI.storeCheckInfo({ running: false, report: { finishedAt: '2026-12-13T01:00:00Z', models: 3, filesChecked: 9,
        counts: { missingFiles: 1, modelsMissingFolder: 1, notInLibrary: 2, strayFiles: 1, unknownEntries: 1, brokenMeta: 1 },
        missingFiles: [{ fileId: 1, modelId: 2, modelName: 'Bin <b>', file: 'bin.png' }], modelsMissingFolder: [{ modelId: 3, name: 'Hook' }],
        notInLibrary: [{ hash: 'a'.repeat(64), name: 'Cone', category: 'Toys', files: 2 }, { hash: 'b'.repeat(64), name: 'Vase', category: null, files: 1 }],
        strayFiles: [{ modelId: 2, modelName: 'Bin', path: 'ab/x/files/y.stl' }], unknownEntries: [{ path: 'stuff' }], brokenMeta: [{ path: 'cd/z', error: 'bad JSON' }] } })],
      ['UI.aboutSection', () => UI.aboutSection({ currentVersion: '2.5.0' })],
      ['UI.securitySettingsForm', () => UI.securitySettingsForm({ private_instance: 'false', open_registration: 'false' })],
      ['UI.maintenanceSettingsForm', () => UI.maintenanceSettingsForm()],
      ['UI.loginForm', () => UI.loginForm(true, { oidc_enabled: true, oidc_button_label: 'SSO Login' })],
      ['UI.pagination', () => UI.pagination(5, 2)],
      ['UI.aiSuggestSlot', () => UI.aiSuggestSlot(mockModel)],
      ['UI.aiSuggestPanel (nothing yet)', () => UI.aiSuggestPanel(1, { available: true, status: null, tags: [] })],
      ['UI.aiSuggestPanel (waiting)', () => UI.aiSuggestPanel(1, { available: true, status: 'waiting', tags: [] })],
      ['UI.aiSuggestPanel (ready)', () => UI.aiSuggestPanel(1, { available: true, status: 'ready', provider: 'Ollama', tags: [{ name: 'gridfinity', existing: true }, { name: 'bin', existing: false }], category: { name: 'Functional', existing: true } })],
      ['UI.aiSuggestPanel (failed)', () => UI.aiSuggestPanel(1, { available: true, status: 'failed', error: 'Ollama: not running at localhost:11434.', tags: [] })],
      ['UI.aiBulkModal', () => UI.aiBulkModal([{ id: 1, name: 'Voron <Stealthburner>' }])],
      ['UI.aiSettingsForm', () => UI.aiSettingsForm({ suggest_new_uploads: true, providers: [{ id: 'ollama', label: 'Ollama', enabled: true }] })],
      ['UI.aiSettingsForm (every provider)', () => UI.aiSettingsForm({ suggest_new_uploads: false, providers: [
        { id: 'groq', label: 'Groq', enabled: true, model: 'm', default_model: 'm', needs_key: true, has_key: true, key_hint: '••••••••8e7d' },
        { id: 'ollama', label: 'Ollama', enabled: false, model: 'llava', default_model: 'llava', needs_key: false, url: 'http://localhost:11434' },
        { id: 'gemini', label: 'Gemini', enabled: false, model: 'x', default_model: 'gemini-2.5-flash', needs_key: true, has_key: false },
        { id: 'openrouter', label: 'OpenRouter', enabled: false, model: 'a:free', default_model: 'a:free', needs_key: true, has_key: false }] })],
      ['UI.aiTestResult (works)', () => UI.aiTestResult({ ok: true, label: 'Ollama', seconds: 1.2, tags: ['a', '<b>'], category: 'C', message: '' }, true)],
      ['UI.aiTestResult (after a failure)', () => UI.aiTestResult({ ok: true, label: 'Ollama', seconds: 1.2, tags: ['a'], category: null, message: 'Groq: no API key.' }, false)],
      ['UI.aiTestResult (failed)', () => UI.aiTestResult({ ok: false, failures: [{ label: 'Groq', reason: 'no API key' }], message: 'No AI provider could suggest tags. Groq: no API key.' }, true)]
    ];

    for (const [label, fn] of renders) {
      const html = fn();
      assert(typeof html === 'string' && html.trim().length > 10, `${label} returned empty or non-string output`);
    }
  });

  await check('Every onclick / onchange / onsubmit App.* handler in HTML & components.js exists on App', () => {
    const htmlSources = [
      fs.readFileSync(path.join(ROOT_DIR, 'public/index.html'), 'utf8'),
      compCode,
      appCode,
      aiCode
    ].join('\n');

    const handlerRegex = /\bApp\.([a-zA-Z0-9_]+)\s*\(/g;
    const missingHandlers = new Set();
    let m;
    while ((m = handlerRegex.exec(htmlSources)) !== null) {
      const fnName = m[1];
      if (typeof App[fnName] !== 'function') {
        missingHandlers.add(`App.${fnName}`);
      }
    }
    assert(missingHandlers.size === 0, `Missing App handlers: ${[...missingHandlers].join(', ')}`);
  });

  await check('Category color picker: presets, custom colors, hex codes and a check mark that stands out on every preset', () => {
    // Hex codes in the usual forms, and nothing else.
    assert(ColorPicker.normalize('#ABC') === '#aabbcc' && ColorPicker.normalize('8B5CF6') === '#8b5cf6', 'Hex codes should be read with or without the #, in 3 or 6 digits');
    for (const bad of ['', 'red', '#12345', '#ggg000', 'url(x)', null]) assert(ColorPicker.normalize(bad) === null, `"${bad}" is not a hex code`);
    // The check mark on each preset is whichever of dark and light has more contrast,
    // and that contrast is at least 3:1 (WCAG's minimum for icons).
    const contrast = (a, b) => { const [x, y] = [ColorPicker.luminance(a), ColorPicker.luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    for (const [hex, name] of UI.COLOR_PRESETS) {
      const ink = ColorPicker.inkFor(hex);
      const other = ink === ColorPicker.INK_DARK ? ColorPicker.INK_LIGHT : ColorPicker.INK_DARK;
      assert(contrast(hex, ink) >= contrast(hex, other), `${name}: the check mark should use the color that stands out more`);
      assert(contrast(hex, ink) >= 3, `${name}: the check mark stands out only ${contrast(hex, ink).toFixed(2)}:1`);
      // Sliders and hex code agree: a preset's Hue, Saturation and Lightness give it back closely.
      const { h, s: sat, l } = ColorPicker.hexToHsl(hex);
      const back = parseInt(ColorPicker.hslToHex(h, sat, l).slice(1), 16), orig = parseInt(hex.slice(1), 16);
      for (const shift of [16, 8, 0]) assert(Math.abs(((back >> shift) & 255) - ((orig >> shift) & 255)) <= 3, `${name}: ${hex} came back from the sliders as ${ColorPicker.hslToHex(h, sat, l)}`);
    }
    assert(new Set(UI.COLOR_PRESETS.map(([h]) => h)).size === UI.COLOR_PRESETS.length, 'Each preset color should be listed once');
    // The picker: the chosen preset is checked, and a color that isn't a preset opens Custom color.
    const preset = UI.colorPicker({ id: 'x', name: 'color', value: '#8b5cf6' });
    assert(/data-color="#8b5cf6"[^>]*aria-label="Violet"/.test(preset) && /class="color-swatch selected" role="radio" aria-checked="true"/.test(preset), 'The chosen preset should be marked');
    assert(/<input type="hidden" id="x" name="color" value="#8b5cf6">/.test(preset) && /class="color-picker-custom"[^>]* hidden/.test(preset), 'A preset color keeps Custom color closed');
    assert(preset.indexOf('color-picker-custom-btn') < preset.indexOf('color-picker-swatches'), 'The Custom color button should come before the preset colors');
    const custom = UI.colorPicker({ id: 'x', value: '#123456' });
    assert(/class="color-picker is-custom"/.test(custom) && /aria-expanded="true"/.test(custom) && !/aria-checked="true"/.test(custom) && custom.includes('#123456'), 'A custom color opens Custom color with no preset checked');
    assert(/class="color-picker-swatches"[^>]* hidden/.test(custom) && />Preset colors</.test(custom), 'With Custom color open the presets are hidden and the button reads Preset colors');
    assert(/value="#8b5cf6"/.test(UI.colorPicker({ id: 'x', value: '"><script>' })), 'A color that is not a hex code falls back to the default');
  });

  await check('Descriptions: & stays one & in links and pictures, code is left as typed, and unsafe links stay out', () => {
    const html = UI.renderMarkdown('[a](https://x.example/?a=1&b=2)\n![p](https://x.example/p.png?a=1&b=2)\n```\n# keep **this**\n```\n`**too**` and **bold** [bad](javascript:alert(1)) <b>x</b>');
    assert(html.includes('href="https://x.example/?a=1&amp;b=2"'), `A link with & is broken: ${html}`);
    assert(html.includes('src="https://x.example/p.png?a=1&amp;b=2"'), `A picture with & is broken: ${html}`);
    assert(html.includes('<pre><code># keep **this**</code></pre>'), `Code was changed: ${html}`);
    assert(html.includes('<code>**too**</code>') && html.includes('<strong>bold</strong>'), `Inline code or bold is wrong: ${html}`);
    assert(!/href="javascript/i.test(html) && html.includes('&lt;b&gt;x&lt;/b&gt;'), `Unsafe link or HTML got through: ${html}`);
  });

  await check('Descriptions and print tips: no extra gap is left around headings, lone pictures, rules and code blocks, while text keeps its line breaks', () => {
    const html = UI.renderMarkdown('Intro\n\n## Post-Processing\n\n![](https://x.example/a.png)\n\nAfter text\nsecond line\n\n---\n\n```\ncode\n```\n\nEnd');
    assert(html.includes('Intro<h2>Post-Processing</h2><div class="md-figure"><img src="https://x.example/a.png" alt="" loading="lazy"></div>After text<br>second line<hr>'), `Breaks around a heading or picture were kept: ${html}`);
    assert(/<hr><pre><code>code<\/code><\/pre>End/.test(html), `Breaks around a rule or code block were kept: ${html}`);
    assert(!/<br><(h2|hr|pre|div class="md-figure")/.test(html) && !/<\/(h2|pre)><br>/.test(html) && !/<hr><br>/.test(html), `A line break is left next to a block: ${html}`);
    assert(fs.readFileSync(path.join(ROOT_DIR, 'public/css/style.css'), 'utf8').includes('.markdown-body > :first-child { margin-top: 0; }'), 'A heading that starts the text should not add space above itself');
    // A picture inside a sentence stays inline, and plain text keeps its blank lines.
    const inline = UI.renderMarkdown('See ![x](https://x.example/b.png) here\n\nSecond paragraph');
    assert(inline.includes('See <img') && !inline.includes('md-figure') && inline.includes('here<br><br>Second paragraph'), `Inline picture or paragraph breaks changed: ${inline}`);
  });

  await check('Every UI.* template that app.js and components.js call exists on UI', () => {
    const missing = new Set();
    const re = /\bUI\.([a-zA-Z0-9_]+)\s*\(/g;
    let m;
    for (const src of [appCode, compCode, aiCode]) {
      while ((m = re.exec(src)) !== null) {
        if (typeof UI[m[1]] !== 'function') missing.add(`UI.${m[1]}`);
      }
    }
    assert(missing.size === 0, `Missing UI templates: ${[...missing].join(', ')}`);
  });

  await check('Collections: the owner gets select, bulk delete, add, edit, remove and copy buttons; others only see the collection', () => {
    const own = { id: 7, name: 'Voron <Build>', description: 'Parts & bits', visibility: 'private', user_id: 1, model_count: 2,
      sample_thumbnails: ['/uploads/a.png', '/store/ab/x/thumbs/b.png'] };
    const other = { id: 8, name: 'Shared', description: '', visibility: 'public', user_id: 2, model_count: 0, sample_thumbnails: [] };
    const savedUser = App.currentUser;
    const savedSelected = App.selectedCollectionIds;
    const savedModelSel = App.selectedCollectionModelIds;
    try {
      App.currentUser = { id: 1, username: 'owner', role: 'user' };
      App.selectedCollectionIds = [];
      let page = UI.projectsPage([own, other], 'name', 'vor');
      assert(page.includes('id="collections-grid"'), 'Expected the Collections page to have the grid that the search and sort fill');
      assert(page.includes('App.handleCollectionsSearch') && page.includes('App.handleCollectionsSort'), 'Expected a search box and a sort menu on the Collections page');
      assert(/<option value="name" selected>/.test(page), 'Expected the sort menu to show the chosen sort');
      assert(!page.includes('collections-bulk-bar'), 'Expected no bulk bar while nothing is selected');
      const ownCard = UI.projectCard(own);
      assert(ownCard.includes(`App.toggleCollectionSelection(event, 7)`), 'Expected a select box on a collection its owner can change');
      assert(ownCard.includes('collection-collage-grid') && ownCard.includes('/store/ab/x/thumbs/b.png'), 'Expected the card to show its models\' pictures');
      assert(ownCard.includes('Voron &lt;Build&gt;') && !ownCard.includes('<Build>'), 'Expected the collection name to be escaped');
      assert(!UI.projectCard(other).includes('toggleCollectionSelection'), 'Expected no select box on someone else\'s collection');
      App.selectedCollectionIds = [7];
      page = UI.projectsPage([own, other]);
      assert(page.includes('collections-bulk-bar') && page.includes('App.bulkDeleteCollections()') && page.includes("App.bulkSetCollectionsVisibility('private')"),
        'Expected the bulk bar with Delete and Make Private once a collection is selected');

      const model = { ...mockModel, id: 3 };
      App.selectedCollectionModelIds = [];
      let detail = UI.projectDetail({ ...own, models: [model], total_files: 2, total_size: 2048, file_types: ['stl'] });
      for (const handler of ['App.openAddModelsToCollectionModal(7)', 'App.openEditProjectModal(7)', 'App.deleteProject(7)', 'App.downloadCollectionZip(7)',
        'App.removeFromProject(7, 3)', 'App.toggleCollectionModelSelection(event, 3)', 'App.handleCollectionModelsSearch']) {
        assert(detail.includes(handler), `Expected ${handler} on the owner's collection page`);
      }
      assert(detail.includes('id="collection-models-grid"'), 'Expected the collection page grid that the search redraws');
      assert(!detail.includes('App.toggleModelSelection('), 'Expected the collection page cards to use the collection\'s own selection');
      App.selectedCollectionModelIds = [3];
      detail = UI.projectDetail({ ...own, models: [model] });
      assert(detail.includes('App.bulkRemoveFromCollection(7)') && detail.includes('App.bulkAddSelectedToAnotherCollection(7)'),
        'Expected Remove from Collection and Copy to Collection once a model is selected');
      const searched = UI.collectionModelsGrid({ ...own, models: [model, { ...mockModel, id: 4, name: 'Benchy' }] }, 'bench');
      assert(searched.includes('data-model-id="4"') && !searched.includes('data-model-id="3"'), 'Expected the collection search to keep only matching models');

      App.currentUser = { id: 2, username: 'someone', role: 'user' };
      App.selectedCollectionModelIds = [3];
      const viewerDetail = UI.projectDetail({ ...own, models: [model] });
      for (const handler of ['openAddModelsToCollectionModal', 'openEditProjectModal', 'deleteProject', 'removeFromProject', 'toggleCollectionModelSelection', 'bulkRemoveFromCollection']) {
        assert(!viewerDetail.includes(handler), `Expected no ${handler} on someone else's collection`);
      }
      assert(viewerDetail.includes('App.downloadCollectionZip(7)'), 'Expected Download ZIP for anyone who can see the collection');

      const picker = UI.addModelsToCollectionModal([{ id: 3, name: 'A' }, { id: 4, name: 'B' }], [3], 7);
      assert(/value="3" checked/.test(picker) && !/value="4" checked/.test(picker) && picker.includes('App.handleAddModelsToCollectionSubmit(event, 7)'),
        'Expected the Add Models list to tick the models already in the collection');
      const edit = UI.editProjectModal(own);
      assert(edit.includes('App.handleProjectUpdateSubmit(event, 7)') && /value="private" selected/.test(edit), 'Expected the Edit form to show the collection\'s settings');
    } finally {
      App.currentUser = savedUser;
      App.selectedCollectionIds = savedSelected;
      App.selectedCollectionModelIds = savedModelSel;
    }
  });

  await check('Permissions: the page and the server share one role table, and each built-in role keeps exactly what it could do', () => {
    const roles = require('../server/utils/roles');
    const keys = roles.PERMISSIONS.map(p => p.key);
    assert(new Set(keys).size === keys.length && keys.length === roles.PERMISSION_KEYS.length, 'Each permission should be named once');
    for (const p of roles.PERMISSIONS) assert(p.group && p.label && p.description, `${p.key} needs a group, a label and a description for the page`);
    assert(JSON.stringify(roles.ROLE_PERMISSIONS) === JSON.stringify(UI.ROLE_PERMISSIONS), 'The page\'s role table should match the server\'s');
    assert(JSON.stringify(roles.SETTINGS_PERMISSIONS) === JSON.stringify(UI.SETTINGS_PERMISSIONS), 'The page\'s Settings permissions should match the server\'s');
    const own = ['upload', 'editOwnModels', 'deleteOwnModels', 'createCollections', 'sendToPrinter', 'addOwnKeys'];
    // Only admins may add printers of their own by default (#67).
    const want = { owner: keys, admin: keys, uploader: own, user: own, viewer: [] };
    for (const [role, list] of Object.entries(want)) {
      const got = roles.permissionsForRole(role).slice().sort();
      assert(JSON.stringify(got) === JSON.stringify(list.slice().sort()), `${role} should have ${list.join(', ') || 'nothing'}, got ${got.join(', ') || 'nothing'}`);
      for (const k of keys) {
        const u = { id: 5, role };
        assert(roles.can(u, k) === list.includes(k), `Server: ${role} ${list.includes(k) ? 'should' : 'should not'} have ${k}`);
        assert(UI.can(k, u) === list.includes(k), `Page: ${role} ${list.includes(k) ? 'should' : 'should not'} have ${k}`);
      }
    }
    // The Owner has every permission whatever the table says; nobody signed in has none.
    assert(keys.every(k => roles.can({ id: 1, role: 'owner', permissions: [] }, k) && UI.can(k, { id: 1, role: 'owner', permissions: [] })), 'The Owner should always have every permission');
    assert(keys.every(k => !roles.can(null, k) && !UI.can(k, null)), 'Nobody signed in should have no permission');
    assert(roles.permissionsForRole('no-such-role').length === 0, 'An unknown role should have no permission');
    let threw = false;
    try { roles.can({ id: 1, role: 'admin' }, 'noSuchPermission'); } catch (e) { threw = true; }
    assert(threw, 'Asking for a permission that does not exist should be a mistake, not a quiet no');
    // The page goes by the permissions the server sent with the account when it has them.
    assert(UI.can('manageTaxonomy', { id: 7, role: 'uploader', permissions: ['manageTaxonomy'] }) && !UI.can('upload', { id: 7, role: 'uploader', permissions: ['manageTaxonomy'] }), 'The page should use the permissions the server sent');
    // Collections: your own with createCollections, anyone's with manageAllCollections.
    assert(roles.mayChangeCollection({ id: 2, role: 'uploader' }, { user_id: 2 }) && !roles.mayChangeCollection({ id: 2, role: 'uploader' }, { user_id: 3 }), 'An uploader may change only their own collections');
    assert(roles.mayChangeCollection({ id: 9, role: 'admin' }, { user_id: 3 }) && !roles.mayChangeCollection({ id: 2, role: 'viewer' }, { user_id: 2 }), 'An admin may change any collection and a viewer none');
    // Deleting: your own with deleteOwnModels, any with deleteAnyModel.
    const { canDeleteModel } = require('../server/utils/editLock');
    assert(canDeleteModel({ id: 2, role: 'uploader' }, { user_id: 2 }) && !canDeleteModel({ id: 2, role: 'uploader' }, { user_id: 3 }) && canDeleteModel({ id: 9, role: 'admin' }, { user_id: 3 }) && !canDeleteModel({ id: 2, role: 'viewer' }, { user_id: 2 }), 'Deleting a model should follow deleteOwnModels and deleteAnyModel');
  });

  await check('Permissions: the Settings menu shows each account only the tabs its role may open', () => {
    const tabsFor = user => UI.settingsGroupsFor(user).flatMap(g => g.tabs.map(([tab]) => tab));
    const all = ['categories', 'tags', 'materials', 'ui', 'printers', 'ai', 'modelSites', 'mcp', 'smtp', 'system', 'backup', 'maintenance', 'users', 'security', 'about'];
    assert(JSON.stringify(tabsFor({ id: 1, role: 'owner' })) === JSON.stringify(all), `The Owner should see every tab: ${tabsFor({ id: 1, role: 'owner' })}`);
    assert(JSON.stringify(tabsFor({ id: 2, role: 'admin' })) === JSON.stringify(all), 'An admin should see every tab');
    assert(!UI.canOpenSettings({ id: 3, role: 'uploader' }) && !UI.canOpenSettings({ id: 4, role: 'viewer' }), 'Uploaders and viewers should not open Settings');
    // An account that may only read the logs sees the Library tabs (read-only), Maintenance & Logs and About.
    const logReader = { id: 5, role: 'uploader', permissions: ['viewLogs'] };
    assert(UI.canOpenSettings(logReader) && JSON.stringify(tabsFor(logReader)) === JSON.stringify(['categories', 'tags', 'materials', 'maintenance', 'about']), `A log reader's tabs: ${tabsFor(logReader)}`);
    assert(UI.settingsGroupsFor(logReader).every(g => g.tabs.length), 'An empty group should be left out of the menu');
    assert(!UI.canOpenSettingsTab('users', logReader) && !UI.canOpenSettingsTab('nope', { id: 1, role: 'owner' }), 'A tab the account may not open, or one that does not exist, should not open');
  });

  await check('Roles editor: the Owner sees each role with Edit and Delete, and the form has a checkbox per permission', () => {
    const savedUser = App.currentUser;
    try {
      App.currentUser = { id: 1, username: 'o', role: 'owner' };
      const panel = UI.rolesPanel(mockRolesInfo);
      assert(!panel.includes("App.openRoleForm('owner')") && !panel.includes("App.deleteRole('owner')"), 'The Owner role should have no Edit or Delete');
      assert(panel.includes("App.openRoleForm('admin')") && !panel.includes("App.deleteRole('admin')") && !panel.includes("App.deleteRole('viewer')"), 'A built-in role can be edited but not deleted');
      assert(panel.includes("App.deleteRole('printer-op')") && panel.includes('Printer &lt;op&gt;') && !panel.includes('Printer <op>'), 'An added role can be deleted and its name is escaped');
      assert(panel.includes('1 of 18 permissions') && panel.includes('No permissions') && panel.includes('3 accounts'), 'Each row says how much the role may do and how many accounts have it');
      const form = UI.roleForm(mockRolesInfo.roles[4], mockRolesInfo);
      assert((form.match(/name="permissions"/g) || []).length === 18 && /value="sendToPrinter" checked/.test(form) && !/value="upload" checked/.test(form), 'The form has one checkbox per permission, ticked for what the role has');
      assert(form.includes('About upload &lt;b&gt;') && !form.includes('Put back as it came'), 'Descriptions are escaped; only built-in roles can be put back');
      const builtIn = UI.roleForm(mockRolesInfo.roles[2], mockRolesInfo);
      assert(/id="role-name"[^>]*readonly/.test(builtIn) && builtIn.includes('Put back as it came'), 'A built-in role keeps its name and can be put back');
      // The tab shows the Roles panel to the Owner only, and the dropdowns name added roles.
      const tab = UI.usersTab([{ id: 1, username: 'o', role: 'owner' }, { id: 5, username: 'p', role: 'printer-op' }], { meId: 1, rolesInfo: mockRolesInfo });
      assert(tab.includes('roles-panel') && /<option value="printer-op" selected>Printer &lt;op&gt;<\/option>/.test(tab), `The Owner's tab: ${tab.slice(0, 200)}`);
      assert(!UI.usersTab([], { meId: 2, rolesInfo: { ...mockRolesInfo, canEdit: false } }).includes('roles-panel'), 'Only the Owner sees the Roles panel');
      // Someone who manages accounts without being an Admin can't touch an account that can do more.
      App.currentUser = { id: 7, username: 'm', role: 'manager', permissions: ['manageUsers'] };
      const info = { ...mockRolesInfo, canEdit: false, roles: mockRolesInfo.roles.map(r => ({ ...r, canGive: r.permissions.every(p => ['manageUsers'].includes(p)) && r.id !== 'owner' })) };
      const list = UI.usersList([{ id: 2, username: 'a', role: 'admin' }, { id: 3, username: 'v', role: 'viewer' }, { id: 7, username: 'm', role: 'manager' }], { meId: 7, rolesInfo: info });
      const row = id => list.slice(list.indexOf(`data-user-id="${id}"`), list.indexOf('</div>\n        </div>', list.indexOf(`data-user-id="${id}"`)));
      assert(!row(2).includes('<select') && !row(2).includes('App.deleteUser(2)'), 'An Admin row should be fixed for someone with fewer permissions');
      assert(row(3).includes('<select') && row(3).includes('value="viewer"') && !row(3).includes('value="uploader"'), 'Only roles the manager may give should be offered');
      assert(!row(7).includes('<select'), 'Nobody but the Owner changes their own role');
      // Role names for the sidebar and toasts.
      UI.ROLES = mockRolesInfo.roles;
      assert(UI.roleName('printer-op') === 'Printer <op>' && UI.roleName('user') === 'Uploader', 'Role names come from the roles list');
      assert(JSON.stringify(UI.permissionsOf({ id: 5, role: 'printer-op' })) === JSON.stringify(['sendToPrinter']), 'An added role\'s permissions come from the roles list');
    } finally {
      UI.ROLES = null;
      App.currentUser = savedUser;
    }
  });

  await check('Edit lock (#48): the page and the server agree on who may change a model, and only admins get Change Owner', () => {
    const { canEditModel } = require('../server/utils/editLock');
    const users = [null, { id: 1, role: 'admin' }, { id: 2, role: 'uploader' }, { id: 2, role: 'user' }, { id: 3, role: 'uploader' }, { id: 2, role: 'viewer' }];
    const models = [{ user_id: 2 }, { user_id: null }, { user_id: undefined }, { user_id: 1 }, { user_id: '2' }];
    const expected = (u, m) => !!u && (u.role === 'admin' || (u.role !== 'viewer' && m.user_id != null && Number(m.user_id) === u.id));
    const savedUser = App.currentUser;
    try {
      for (const u of users) {
        for (const m of models) {
          App.currentUser = u;
          assert(canEditModel(u, m) === expected(u, m), `Server canEditModel(${JSON.stringify(u)}, ${JSON.stringify(m)}) should be ${expected(u, m)}`);
          assert(UI.canEditModel(m) === expected(u, m), `UI.canEditModel(${JSON.stringify(m)}) as ${JSON.stringify(u)} should be ${expected(u, m)}`);
        }
      }
      // A model with no owner is admin-only: an uploader gets no Edit on its page.
      App.currentUser = { id: 2, username: 'up', role: 'uploader' };
      let page = UI.modelDetail({ ...mockModel, user_id: null });
      assert(!page.includes('App.showEditModel(') && !page.includes('App.confirmDeleteModel(') && !page.includes('App.showChangeOwner('), 'Expected no Edit, Delete or Change Owner for an uploader on a model with no owner');
      page = UI.modelDetail({ ...mockModel, user_id: 2 });
      assert(page.includes('App.showEditModel(') && !page.includes('App.showChangeOwner('), 'Expected Edit but no Change Owner for an uploader on their own model');
      App.currentUser = { id: 1, username: 'admin', role: 'admin' };
      page = UI.modelDetail({ ...mockModel, user_id: null });
      assert(page.includes('App.showEditModel(') && page.includes(`App.showChangeOwner(${mockModel.id})`), 'Expected Edit and Change Owner for an admin');
      const form = UI.changeOwnerForm({ id: 4, user_id: null }, [{ id: 1, username: 'admin', role: 'admin' }, { id: 2, username: '<b>up</b>', role: 'uploader' }]);
      assert(form.includes('It has no owner now') && form.includes('&lt;b&gt;up&lt;/b&gt;') && !form.includes('<b>up</b>'), 'Expected the Change Owner form to say the model has no owner and to escape names');
      assert(UI.changeOwnerForm({ id: 4, user_id: 2 }, [{ id: 2, username: 'up', role: 'uploader' }]).includes('<option value="2" selected>'), 'Expected the current owner to be chosen in the Change Owner form');
    } finally {
      App.currentUser = savedUser;
    }
  });

  await check('Smart collections (#53): the icon, the rule builder, and no add, remove or picker buttons for a smart collection', () => {
    const { FIELDS } = require('../server/utils/smartRules');
    // The browser's rule builder offers exactly the fields and operators the server accepts.
    const uiFields = UI.smartRuleFields();
    assert(JSON.stringify(uiFields.map(f => f.id).sort()) === JSON.stringify(Object.keys(FIELDS).sort()), 'The rule builder and the server should have the same fields');
    for (const f of uiFields) {
      assert(JSON.stringify(f.ops.map(o => o[0]).sort()) === JSON.stringify(Object.keys(FIELDS[f.id]).sort()), `The rule builder and the server should have the same operators for ${f.id}`);
      assert(!!f.key === Object.values(FIELDS[f.id]).some(o => o.key), `Only fields that need a name (custom fields) should ask for one: ${f.id}`);
    }

    const savedUser = App.currentUser;
    const savedCache = App.cache;
    const savedDraft = App.smartDraft;
    try {
      App.currentUser = { id: 1, username: 'owner', role: 'user' };
      App.cache = { ...(App.cache || {}), tags: [{ id: 5, name: 'Multi<color>' }], categories: [{ id: 2, name: 'Tools' }], users: [{ id: 1, username: 'owner' }] };
      const rules = { match: 'any', rules: [
        { field: 'tag', op: 'is', value: 5 }, { field: 'customField', op: 'contains', key: 'Nozzle "size"', value: '0.4' },
        { field: 'dateAdded', op: 'inLastDays', value: 7 }, { field: 'printed', op: 'is', value: false }, { field: 'tag', op: 'is', value: 99 }
      ] };
      App.smartDraft = rules;
      const builder = UI.smartRulesBuilder(rules);
      assert(builder.includes('id="smart-rules-count"') && builder.includes('App.addSmartRule()') && /<option value="any" selected>/.test(builder), 'Expected the builder with its match choice, Add rule and the live count');
      assert(builder.includes('Multi&lt;color&gt;') && !builder.includes('Multi<color>'), 'Expected tag names in the builder to be escaped');
      assert(builder.includes('Nozzle &quot;size&quot;'), 'Expected the custom field name in the builder to be escaped');
      assert(builder.includes('>(deleted)</option>'), 'Expected a rule whose tag is gone to say so');
      for (const f of uiFields) {
        for (const [op] of f.ops) {
          const row = UI.smartRuleRow({ field: f.id, op, value: '', key: '' }, 0);
          assert(row.includes(`App.changeSmartRule(0, 'field', this.value)`) && row.includes('App.removeSmartRule(0)'), `Expected a working row for ${f.id} ${op}`);
        }
      }
      const summary = UI.smartRulesSummary(rules);
      assert(summary.startsWith('Any of:') && summary.includes('Tag is Multi<color>') && summary.includes('Has a printed log is no'), `Unexpected rule summary: ${summary}`);

      const create = UI.projectForm(null, { smart: true });
      assert(/name="kind" value="smart" checked/.test(create) && create.includes('id="smart-rules-builder"'), 'Expected the New Collection form to open on a smart collection with its rules');
      const plain = UI.projectForm();
      assert(/name="kind" value="normal" checked/.test(plain) && /id="smart-rules-section" style="display:none"/.test(plain), 'Expected the New Collection form to start as a normal collection');

      const smart = { id: 9, name: 'Recent multicolor', description: '', visibility: 'public', user_id: 1, model_count: 1, sample_thumbnails: [], is_smart: true, smart_rules: rules };
      assert(UI.projectCard(smart).includes('smart-collection-icon') && !UI.projectCard({ ...smart, is_smart: false }).includes('smart-collection-icon'), 'Expected the smart icon on smart collection cards only');
      const model = { ...mockModel, id: 3 };
      const detail = UI.projectDetail({ ...smart, models: [model] });
      for (const handler of ['openAddModelsToCollectionModal', 'removeFromProject', 'toggleCollectionModelSelection', 'App.addToProject(3)']) {
        assert(!detail.includes(handler), `Expected no ${handler} on a smart collection's page`);
      }
      assert(detail.includes('App.openEditProjectModal(9)') && detail.includes('App.downloadCollectionZip(9)') && detail.includes('smart-rules-summary'), 'Expected Edit, Download ZIP and the rules on a smart collection\'s page');
      const edit = UI.editProjectModal(smart);
      assert(edit.includes('name="kind" value="smart"') && edit.includes('id="smart-rules-builder"'), 'Expected the Edit form of a smart collection to show its rules');
      assert(!UI.editProjectModal({ ...smart, is_smart: false }).includes('smart-rules-builder'), 'Expected no rules in the Edit form of a normal collection');
      assert(UI.toolbar([], [], [], 'all').includes('App.saveSearchAsSmartCollection()'), 'Expected "Save search as smart collection" on the Models page');

      // What the draft sends: operators without a value send none, custom fields send their name.
      App.smartDraft = { match: 'all', rules: [{ field: 'tag', op: 'isEmpty', value: 'x' }, { field: 'customField', op: 'isSet', key: 'Nozzle', value: '' }] };
      const sent = App.smartDraftRules();
      assert(JSON.stringify(sent) === JSON.stringify({ match: 'all', rules: [{ field: 'tag', op: 'isEmpty' }, { field: 'customField', op: 'isSet', key: 'Nozzle' }] }), `Unexpected rules sent: ${JSON.stringify(sent)}`);
    } finally {
      App.currentUser = savedUser;
      App.cache = savedCache;
      App.smartDraft = savedDraft;
    }
  });

  await check('Bed check (#59): the Printer Fit panel, the "Fits on" filter and the smart rule', () => {
    const savedCache = App.cache;
    try {
      const printers = [{ id: 'p1', name: 'Snap <U1>', bed_width: 270, bed_depth: 270, bed_height: 270 }, { id: 'p2', name: 'Mini', bed_width: 180, bed_depth: 180, bed_height: 180 }];
      App.cache = { ...(App.cache || {}), printers };
      const files = [
        { id: 1, file_type: 'stl', original_name: 'big<part>.stl', size: { x: 200, y: 100, z: 50 } },
        { id: 2, file_type: '3mf', original_name: 'plate.3mf', size: { x: 300, y: 200, z: 20, largest: { x: 100, y: 90, z: 20 } } },
        { id: 3, file_type: 'obj', original_name: 'tall.obj', size: null },
        { id: 4, file_type: 'image', original_name: 'photo.png' }
      ];
      const panel = UI.bedCheckPanel(files, printers, { measuring: [3] });
      assert(panel.includes('Printer Fit') && panel.includes('big&lt;part&gt;.stl') && panel.includes('Snap &lt;U1&gt;') && !panel.includes('Snap <U1>'), 'Expected the panel with escaped names');
      assert(panel.includes('200.0 × 100.0 × 50.0 mm') && /Doesn't fit on <strong>Mini<\/strong>: too big for the bed/.test(panel), 'Expected the size and a printer it is too big for');
      assert(/Fits on <strong>Mini<\/strong>, but not all at once: print the objects in batches/.test(panel) && panel.includes('largest object 100.0 × 90.0 × 20.0 mm'), 'Expected the batches message for a plate whose largest object fits');
      assert(/Fits on <strong>Snap &lt;U1&gt;<\/strong><\/li>/.test(panel), 'Expected a plain fit on the big printer');
      assert(panel.includes('Measuring…') && !panel.includes('photo.png'), 'Expected a file being measured, and no picture');
      assert(UI.bedCheckPanel(files, [], {}) === '' && UI.bedCheckPanel([files[3]], printers, {}) === '', 'Expected no panel without printers (for non-admins) or 3D files');
      assert(UI.bedCheckPanel(files, [], { isAdmin: true }).includes('Settings &gt; 3D Printers'), 'Expected an admin to be told where to add bed sizes');

      const toolbar = UI.toolbar([], [], [], 'all');
      assert(toolbar.includes('id="filter-fits"') && toolbar.includes('<option value="p1" >Fits on Snap &lt;U1&gt;</option>'), 'Expected the "Fits on" filter with the printers');
      assert(UI.fitsFilterSelect('gone').includes('Fits on (removed printer)'), 'A removed printer in the address should still show');
      App.cache = { ...App.cache, printers: [] };
      assert(!UI.toolbar([], [], [], 'all').includes('filter-fits'), 'No "Fits on" filter without printers that have a bed size');
      App.cache = { ...App.cache, printers };
      const rule = UI.smartRuleRow({ field: 'fitsOn', op: 'is', value: 'p2' }, 0);
      assert(/<option value="p2" selected>Mini<\/option>/.test(rule), 'Expected the smart rule to offer the printers');
      assert(UI.smartRulesSummary({ match: 'all', rules: [{ field: 'fitsOn', op: 'is', value: 'p1' }, { field: 'fitsOn', op: 'is', value: 'x' }] }) === 'All of: Fits on printer is Snap <U1>; Fits on printer is (removed printer)', 'Unexpected smart rule summary');
      assert(App.defaultSmartValue('printer') === 'p1', 'A new "Fits on printer" rule should start with the first printer');
    } finally {
      App.cache = savedCache;
    }
  });

  await check('WhatsNew popup only triggers once and Detail Header CSS does not overflow button row (Issues #79 & #80 guard)', () => {
    let openedCount = 0;
    const origOpen = App.openWhatsNew;
    App.openWhatsNew = function () {
      openedCount++;
      sandbox.localStorage.setItem('gv_last_seen_version', this.WHATS_NEW_VERSION || '2.0.2');
    };
    const origSetTimeout = sandbox.setTimeout;
    sandbox.setTimeout = (fn) => { fn(); return 1; };

    // Legacy '2.0.0' seen value should be recognized and NOT trigger popup
    sandbox.localStorage.setItem('gv_last_seen_version', '2.0.0');
    App.checkWhatsNew();
    assert(openedCount === 0, 'Expected checkWhatsNew not to open when gv_last_seen_version is 2.0.0 (Issue #79)');
    assert(sandbox.localStorage.getItem('gv_last_seen_version') === App.WHATS_NEW_VERSION, 'Expected 2.0.0 to upgrade to WHATS_NEW_VERSION');

    // Fresh user: triggers once, then subsequent refreshes never trigger again
    sandbox.localStorage.removeItem('gv_last_seen_version');
    App.checkWhatsNew();
    assert(openedCount === 1, 'Expected checkWhatsNew to open once for fresh user');
    App.checkWhatsNew();
    assert(openedCount === 1, 'Expected checkWhatsNew NOT to open on second refresh (Issue #79)');

    sandbox.setTimeout = origSetTimeout;
    App.openWhatsNew = origOpen;

    // Guest vs Logged-in Download All (.zip) & no duplicate ZIP button check
    const savedUser = App.currentUser;
    App.currentUser = null;
    const guestDetailHtml = UI.modelDetail(mockModel, false);
    assert(!guestDetailHtml.includes('Download All (.zip)'), 'Guest user should NOT see Download All (.zip) button');
    assert(!guestDetailHtml.includes('+ Log Print'), 'Guest user should NOT see + Log Print button');

    App.currentUser = savedUser;
    const authDetailHtml = UI.modelDetail(mockModel, false);
    const dlMatches = authDetailHtml.split('/api/models/1/download');
    assert(dlMatches.length - 1 === 1, `Expected exactly 1 model ZIP download button for logged-in user, found ${dlMatches.length - 1}`);

        // Issue #80 CSS check
    const cssContent = fs.readFileSync(path.join(ROOT_DIR, 'public/css/style.css'), 'utf8');
    assert(!cssContent.includes('.detail-header{display:grid;grid-template-columns:minmax(0, 1fr) var(--detail-sidebar-width)'), 'Expected .detail-header not to constrain actions to --detail-sidebar-width (Issue #80)');
    assert(cssContent.includes('.detail-actions .btn{white-space:nowrap'), 'Expected .detail-actions .btn to have white-space:nowrap (Issue #80)');
  });

  await check('Version numbers: package.json, package-lock.json and the newest CHANGELOG.md entry agree, and nothing else hard-codes a version', () => {
    const { checkVersionFiles } = require(path.join(ROOT_DIR, 'scripts', 'version.js'));
    const problems = checkVersionFiles(ROOT_DIR);
    assert(problems.length === 0, `Version files disagree (see "Version numbers" in AGENTS.md): ${problems.join('; ')}`);

    const appVersion = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8')).version;
    const mcpCode = fs.readFileSync(path.join(ROOT_DIR, 'server/mcp/handler.js'), 'utf8');
    assert(!/version:\s*'\d+\.\d+\.\d+'/.test(mcpCode), 'The MCP server has its own hard-coded version instead of the one in package.json');

    // The welcome window shows the version it is given, not GyroidVault's 2.5.
    const welcome = UI.whatsNewModal('9.8.7', []);
    assert(welcome.includes('9.8.7') && !/LayerLoft 2\.5|v2\.5/.test(welcome), 'The welcome window should show the version it is given and no hard-coded 2.5');
    const indexHtml = fs.readFileSync(path.join(ROOT_DIR, 'public/index.html'), 'utf8');
    assert(/<span id="app-version"><\/span>/.test(indexHtml), 'The footer in index.html should not hard-code a version: the app fills it in from package.json');
    const savedConfig = App.publicConfig;
    App.publicConfig = { version: appVersion };
    assert(App.appVersion() === appVersion && App.welcomeTitle() === `Welcome to LayerLoft v${appVersion}`, 'The welcome window title should use the version from the public config');
    const footerVersion = { textContent: '' };
    const origGetById = sandbox.document.getElementById;
    sandbox.document.getElementById = (id) => (id === 'app-version' ? footerVersion : origGetById.call(sandbox.document, id));
    try { App.showAppVersion(); } finally { sandbox.document.getElementById = origGetById; }
    assert(footerVersion.textContent === `v${appVersion}`, `The footer should show v${appVersion}, got "${footerVersion.textContent}"`);
    App.publicConfig = {};
    assert(App.welcomeTitle() === 'Welcome to LayerLoft', 'Without a known version the welcome title should leave the number out');
    App.publicConfig = savedConfig;
  });

  await check('Releases: a minor or major version publishes the last version before it, with the notes of its whole series and a link to the full changelog', () => {
    const { planRelease, releaseNotes } = require(path.join(ROOT_DIR, 'scripts', 'release.js'));
    assert(planRelease('4.12.1', '4.13.0') === '4.12.1' && planRelease('4.12.5', '5.0.0') === '4.12.5', 'A minor or major version releases the version before it');
    assert(planRelease('4.12.1', '4.12.2') === null && planRelease('4.12.0', '4.12.1') === null, 'A patch version releases nothing');
    assert(planRelease('4.13.0', '4.13.0') === null && planRelease('4.13.0', '4.12.9') === null && planRelease('', '4.13.0') === null && planRelease('x', '4.13.0') === null, 'No change, a lower version or a missing one releases nothing');
    const log = [
      '# Changelog', '', '## LayerLoft', '',
      '### 4.12.1 (December 22, 2026): Third', '', '- Patch ([#3](x)).', '',
      '### 4.12.0 (December 21, 2026): Second', '', '- Minor ([#2](x)).', '',
      '### 4.11.0 (December 20, 2026): First', '', '- Older ([#1](x)).', '',
      '## GyroidVault', '', '### 4.12.1 (old): not ours', '', '- nope'
    ].join('\n');
    const notes = releaseNotes(log, '4.12.1', 'owner/repo');
    assert(notes.indexOf('4.12.1') < notes.indexOf('4.12.0') && notes.includes('Patch') && notes.includes('Minor'), 'The notes hold the whole series, newest first');
    assert(!notes.includes('Older') && !notes.includes('not ours'), 'Older series and other sections are left out');
    assert(notes.includes('https://github.com/owner/repo/blob/main/CHANGELOG.md'), 'The notes link to the full changelog');
    assert(!releaseNotes(log, '4.12.0', 'o/r').includes('Patch'), 'A release for an earlier version leaves out later ones');
    let err = null;
    try { releaseNotes(log, '4.9.0', 'o/r'); } catch (e) { err = e; }
    assert(err && /no entry for 4.9.0/.test(err.message), 'A version with no entry is an error');
    const current = require(path.join(ROOT_DIR, 'package.json')).version;
    assert(releaseNotes(fs.readFileSync(path.join(ROOT_DIR, 'CHANGELOG.md'), 'utf8'), current).includes(`### ${current} (`), 'The real changelog gives notes for the current version');
  });

  await check('Version numbers: npm run version:bump works out the next version from the base branch and updates the changelog', () => {
    const v = require(path.join(ROOT_DIR, 'scripts', 'version.js'));
    assert(v.bumpVersion('2.5.0', 'major') === '3.0.0', 'major bump');
    assert(v.bumpVersion('3.0.0', 'minor') === '3.1.0', 'minor bump');
    assert(v.bumpVersion('3.1.9', 'patch') === '3.1.10', 'patch bump');
    assert(v.compareVersions('3.0.10', '3.0.9') === 1 && v.compareVersions('3.0.0', '3.0.0') === 0 && v.compareVersions('2.9.9', '3.0.0') === -1, 'compareVersions should compare numerically');
    let threw = false;
    try { v.bumpVersion('3.0.0', 'huge'); } catch (e) { threw = true; }
    assert(threw, 'An unknown bump type should be refused');

    const date = new Date(2026, 11, 13);
    const base = '# Changelog\n\n## LayerLoft\n\n### 3.0.0 (December 12, 2026): First\n\n- **A:** a\n\n## GyroidVault (before the fork)\n\n### v2.5.0\n\n- old\n';
    // A new entry goes on top of the LayerLoft section, never into GyroidVault's.
    const added = v.updateChangelog(base, { newVersion: '3.0.1', baseChangelogText: base, title: 'Fix things', date });
    assert(added.added && added.text.indexOf('### 3.0.1 (December 13, 2026): Fix things') < added.text.indexOf('### 3.0.0'), 'The new entry should be added above the previous one');
    const newest = v.newestChangelogEntry(added.text);
    assert(newest.version === '3.0.1' && newest.bullets === 0, 'A fresh entry has no lines yet, so the check asks for them');
    // Running the bump again on the same branch (after main moved on and was merged in) renumbers its own entry.
    const mainMovedOn = base.replace('## LayerLoft\n', '## LayerLoft\n\n### 3.1.0 (December 13, 2026): Other PR\n\n- **B:** b\n');
    const withLine = mainMovedOn.replace('## LayerLoft\n', '## LayerLoft\n\n### 3.0.1 (December 13, 2026): Fix things\n\n- **Fix:** b\n');
    const again = v.updateChangelog(withLine, { newVersion: '3.1.1', baseChangelogText: mainMovedOn, title: '', date });
    assert(!again.added && again.text.includes('### 3.1.1 (December 13, 2026): Fix things') && !again.text.includes('### 3.0.1'), 'Re-running the bump should renumber this branch\'s own entry');
    assert(v.newestChangelogEntry(again.text).bullets === 1, 'The renumbered entry keeps its lines');
    threw = false;
    try { v.updateChangelog(base, { newVersion: '3.0.1', baseChangelogText: base, title: '', date }); } catch (e) { threw = true; }
    assert(threw, 'A new entry needs a title');

    // checkVersionFiles finds a lockfile or changelog that was left behind.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-version-'));
    try {
      fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ version: '3.0.1' }));
      fs.writeFileSync(path.join(tmp, 'package-lock.json'), JSON.stringify({ version: '3.0.0', packages: { '': { version: '3.0.0' } } }));
      fs.writeFileSync(path.join(tmp, 'CHANGELOG.md'), base);
      const found = v.checkVersionFiles(tmp).join('\n');
      assert(/package-lock\.json says 3\.0\.0/.test(found) && /newest CHANGELOG\.md entry is 3\.0\.0/.test(found), `Expected the stale lockfile and changelog to be reported, got: ${found}`);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  await check('Guests get the login dialog for New Model, and it opens once they are logged in (UI bug 1)', async () => {
    const saved = {
      user: App.currentUser, openModal: App.openModal, showCreateModel: App.showCreateModel,
      toast: App.toast, updateUserNav: App.updateUserNav, loadCache: App.loadCache,
      route: App.route, renderSidebarCollections: App.renderSidebarCollections,
      login: API.login, FormData: sandbox.FormData
    };
    let opened = null;
    try {
      App.openModal = (title, content) => { opened = { title, content }; };
      App.currentUser = null;
      await App.showCreateModel();
      assert(opened && opened.title === 'Login', 'A guest who presses New Model should get the login dialog');
      assert(opened.content.includes('login-notice') && opened.content.includes('Log in to create a model.'), 'The login dialog should say why it opened');
      assert(typeof App.afterLogin === 'function', 'The New Model dialog should be waiting for the login');

      // Closing the login dialog drops what was waiting for it.
      App.closeModal();
      assert(App.afterLogin === null, 'Closing the login dialog should forget the New Model dialog');

      // Log in from that dialog: the New Model dialog opens after the login.
      App.currentUser = null;
      await App.showCreateModel();
      const calls = [];
      App.showCreateModel = async () => { calls.push('createModel'); };
      App.toast = () => {};
      App.updateUserNav = () => {};
      App.loadCache = async () => { calls.push('loadCache'); };
      App.renderSidebarCollections = () => { calls.push('collections'); };
      App.route = () => { calls.push('route'); };
      API.login = async () => ({ csrfToken: 'token', user: { id: 2, username: 'joey', role: 'user' } });
      sandbox.FormData = class { get() { return 'x'; } };
      await App.handleLogin({ preventDefault() {}, target: {} });
      assert(App.currentUser && App.currentUser.username === 'joey', 'The login should have worked');
      assert(calls.join(',') === 'loadCache,collections,route,createModel', `After the login: reload, show the collections in the sidebar, then open New Model. Got: ${calls.join(',')}`);
      assert(App.afterLogin === null, 'Nothing should stay waiting after the login');

      // A plain login (no New Model waiting) opens nothing extra.
      calls.length = 0;
      App.showLogin();
      assert(!/login-notice/.test(opened.content), 'A plain login dialog has no notice line');
      await App.handleLogin({ preventDefault() {}, target: {} });
      assert(!calls.includes('createModel'), 'A plain login should not open New Model');

      // The notice is shown as text, never as HTML.
      const escaped = UI.loginForm(false, {}, '<b>x</b>');
      assert(escaped.includes('&lt;b&gt;x&lt;/b&gt;') && !escaped.includes('<b>x</b>'), 'The login notice should be escaped');
    } finally {
      App.currentUser = saved.user; App.openModal = saved.openModal; App.showCreateModel = saved.showCreateModel;
      App.toast = saved.toast; App.updateUserNav = saved.updateUserNav; App.loadCache = saved.loadCache;
      App.route = saved.route; App.renderSidebarCollections = saved.renderSidebarCollections;
      API.login = saved.login; sandbox.FormData = saved.FormData; App.afterLogin = null;
    }

    // A request that comes back "not logged in" says so, so New Model can tell the user.
    const savedFetch = sandbox.fetch;
    sandbox.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: 'Unauthorized' }) });
    let err = null;
    try { await API.request('/api/models', { method: 'POST', body: '{}' }); } catch (e) { err = e; } finally { sandbox.fetch = savedFetch; }
    assert(err && err.status === 401, 'A 401 from the server should come back as an error with status 401');
    const appCode = fs.readFileSync(path.join(ROOT_DIR, 'public/js/app.js'), 'utf8');
    assert(appCode.includes("You're not logged in anymore. Log in again to create this model."), 'Create Model should tell the user when they are not logged in anymore');
  });

  await check('Dialog titles stay readable when the dialog scrolls (UI bug 2)', () => {
    const css = fs.readFileSync(path.join(ROOT_DIR, 'public/css/style.css'), 'utf8');
    const rule = (css.match(/\.modal-header\{[^}]*\}/) || [''])[0];
    assert(/position:sticky/.test(rule), 'The dialog title bar should stay at the top');
    assert(/background:/.test(rule) && /z-index:/.test(rule), 'The sticky dialog title bar needs a background and a z-index, or the form shows through it when scrolled');
  });

  await check('Folders view: a Folders button sits next to Grid and List, and every sort works on folders and files', async () => {
    const bar = UI.toolbar([], [], []);
    assert(bar.includes('id="view-mode-folders"') && bar.includes("App.setLibraryView('folder')"), 'The toolbar should have a Folders button');
    const css = fs.readFileSync(path.join(ROOT_DIR, 'public/css/style.css'), 'utf8');
    assert(/body\[data-enable-browse="false"\] #view-mode-folders/.test(css), 'Turning the Folders view off in Settings should hide its button');

    const items = [
      { name: 'b10', size: 50, created_at: '2026-01-02 00:00:00', updated_at: '2026-03-01 00:00:00', print_count: 1, creator: 'Zed' },
      { name: 'a2', size: 900, created_at: '2026-01-03 00:00:00', updated_at: '2026-01-01 00:00:00', print_count: 0, creator: null },
      { name: 'b9', size: 300, created_at: '2026-01-01 00:00:00', updated_at: '2026-02-01 00:00:00', print_count: 4, creator: 'amy' }
    ];
    const order = mode => App.sortBrowseItems(items, mode).map(i => i.name).join(',');
    assert(order('name') === 'a2,b9,b10', `Name sort wrong: ${order('name')}`);
    assert(order('size') === 'a2,b9,b10', `Size sort should put the largest first: ${order('size')}`);
    assert(order('updated') === 'b10,b9,a2', `Last Updated sort wrong: ${order('updated')}`);
    assert(order('created') === 'a2,b10,b9', `Date Created sort wrong: ${order('created')}`);
    assert(order('prints') === 'b9,b10,a2', `Most Printed sort wrong: ${order('prints')}`);
    assert(order('creator') === 'b9,b10,a2', `Creator sort should go A to Z with no creator last: ${order('creator')}`);
    assert(items[0].name === 'b10', 'Sorting should not change the list it was given');

    const card = UI.folderCard({ name: 'Cow', path: '@store/Unsorted/Cow #3', itemCount: 2, thumbnails: [], virtual: 'model', size: 2048 });
    assert(card.includes('2 files') && card.includes(UI.formatSize(2048)), 'A model folder card should show its file count and size');

    // The toolbar is drawn again on each sort, so the Folders view has to keep the pick.
    const saved = { renderBrowse: App.renderBrowse, mode: App.libraryViewMode, getById: sandbox.document.getElementById, publicConfig: App.publicConfig };
    try {
      let drawn = 0;
      App.renderBrowse = () => { drawn++; };
      App.libraryViewMode = 'folder';
      App.publicConfig = {};
      sandbox.document.getElementById = id => (id === 'filter-sort' ? { value: 'size' } : saved.getById.call(sandbox.document, id));
      App.handleFilter();
      assert(drawn === 1 && App.browseSort === 'size', `Choosing a sort in the Folders view should redraw it with that sort, got ${App.browseSort}`);
      App.publicConfig = { enable_browse: 'false' };
      App.handleFilter();
      assert(drawn === 1, 'With the Folders view turned off, the model grid should be shown');
    } finally {
      App.renderBrowse = saved.renderBrowse; App.libraryViewMode = saved.mode; sandbox.document.getElementById = saved.getById; App.publicConfig = saved.publicConfig;
      delete App.browseSort;
    }

    sandbox.localStorage.setItem('layerloft_library_view', 'folder');
    const savedGet = API.getViewMode;
    try {
      API.getViewMode = async () => ({ library_view_mode: 'grid' });
      await App.loadViewMode();
      assert(App.libraryViewMode === 'folder', 'This browser\'s own Grid / Folders pick should win over the default');
      sandbox.localStorage.removeItem('layerloft_library_view');
      await App.loadViewMode();
      assert(App.libraryViewMode === 'grid', 'Without a pick of its own the browser should use the default');
    } finally {
      API.getViewMode = savedGet;
      sandbox.localStorage.removeItem('layerloft_library_view');
      App.libraryViewMode = 'grid';
    }
  });

  await check('Custom fields: the model form shows a model\'s fields with an Add Field button, so saving keeps them, and the model page lists them', () => {
    const model = { ...mockModel, custom_meta: JSON.stringify({ Designer: 'Ann & <Bob>', Scale: '1:10' }) };
    const form = UI.modelForm(model, mockCategories, mockTags);
    assert(form.includes('id="custom-meta-container"') && form.includes('App.addCustomMetaField()'), 'The model form should have the Custom Fields part with an Add Field button');
    const rows = form.match(/class="custom-meta-row"/g) || [];
    assert(rows.length === 2, `Expected a row for each of the 2 fields, got ${rows.length}`);
    assert(form.includes('value="Designer"') && form.includes('value="Ann &amp; &lt;Bob&gt;"') && form.includes('value="1:10"'), 'The rows should hold the fields, escaped');
    assert(!/name="meta_keys\[\]"[^>]*required/.test(UI.customMetaRow()), 'An empty field row should not stop the form from saving');
    assert(!UI.modelForm({ ...mockModel, custom_meta: 'not json' }, [], []).includes('class="custom-meta-row"'), 'Broken custom_meta should show no rows');
    assert(!UI.modelForm(null, [], []).includes('class="custom-meta-row"'), 'A new model starts with no rows');
    const detail = UI.modelDetail(model, false);
    assert(detail.includes('Designer: Ann &amp; &lt;Bob&gt;') && detail.includes('Scale: 1:10'), 'The model page should list the custom fields, escaped');
    assert(UI.customMetaEntries({ custom_meta: { a: 1, ' ': 'x' } }).length === 1, 'Fields with an empty name should be left out');
  });

  await check('Import Folder shows the path of the last import, and leaves "from" out when it is unknown (UI bug 3)', () => {
    const done = { running: false, finishedAt: '2026-12-13T10:00:00Z', imported: 2, duplicates: 0, skipped: 0, failed: 0 };
    const withPath = UI.folderImportForm({ ...done, sourcePath: '/home/joey/Prints & STLs' }, null);
    assert(withPath.includes('Last import from') && withPath.includes('/home/joey/Prints &amp; STLs'), 'The last import line should show the folder it came from');
    assert(!/<code>\s*<\/code>/.test(withPath), 'The path should not be in an empty code tag');
    const noPath = UI.folderImportForm({ ...done, sourcePath: '' }, null);
    assert(!noPath.includes('Last import from') && noPath.includes('Last import:'), 'Without a known path the line should read "Last import:" and not "Last import from :"');
  });

  await check('Sidebar categories and collections follow changes without a page reload (UI bug 4)', async () => {
    const saved = {
      cats: App.renderSidebarCategories, cols: App.renderSidebarCollections, toast: App.toast, route: App.route,
      updateUserNav: App.updateUserNav, getCategories: API.getCategories, getTags: API.getTags,
      getMaterials: API.getMaterials, logout: API.logout, user: App.currentUser
    };
    const calls = [];
    try {
      App.renderSidebarCategories = () => { calls.push('categories'); };
      App.renderSidebarCollections = () => { calls.push('collections'); };
      API.getCategories = async () => [{ id: 9, name: 'Unsorted' }];
      API.getTags = async () => [];
      API.getMaterials = async () => [];
      App.currentUser = null;
      await App.loadCache();
      assert(calls.includes('categories'), 'Reloading the cache should redraw the sidebar categories');
      assert(App.cache.categories.some(c => c.name === 'Unsorted'), 'The cache should hold the new category');

      calls.length = 0;
      App.currentUser = { id: 1, username: 'admin', role: 'admin' };
      App.toast = () => {}; App.route = () => {}; App.updateUserNav = () => {};
      API.logout = async () => ({});
      await App.handleLogout();
      assert(calls.includes('collections'), 'Logging out should hide the sidebar collections');
    } finally {
      App.renderSidebarCategories = saved.cats; App.renderSidebarCollections = saved.cols; App.toast = saved.toast;
      App.route = saved.route; App.updateUserNav = saved.updateUserNav; API.getCategories = saved.getCategories;
      API.getTags = saved.getTags; API.getMaterials = saved.getMaterials; API.logout = saved.logout; App.currentUser = saved.user;
    }
    const appCode = fs.readFileSync(path.join(ROOT_DIR, 'public/js/app.js'), 'utf8');
    for (const fn of ['bulkDeleteCollections', 'bulkSetCollectionsVisibility']) {
      const body = appCode.slice(appCode.indexOf(`async ${fn}(`), appCode.indexOf('\n  },', appCode.indexOf(`async ${fn}(`)));
      assert(body.includes('this.renderSidebarCollections()'), `${fn} should redraw the sidebar collections`);
    }
  });

  await check('Support buttons are hidden until a support link is set, and only show http(s) links', () => {
    const html = fs.readFileSync(path.join(ROOT_DIR, 'public/index.html'), 'utf8');
    for (const f of ['public/index.html', 'public/js/components.js', 'public/js/app.js']) {
      assert(!fs.readFileSync(path.join(ROOT_DIR, f), 'utf8').includes('D1D51ZGUNL'), `${f} still has GyroidVault's Ko-fi page`);
    }
    const card = /<a id="sidebar-support-link"[^>]*>/.exec(html);
    assert(card && /style="display:none"/.test(card[0]) && !/href=/.test(card[0]), 'The sidebar Support card should start hidden and without a link');

    const saved = App.publicConfig;
    try {
      App.publicConfig = {};
      assert(!/Buy me a Coffee/.test(UI.aboutSection({ currentVersion: '3.0.0' })), 'About shows a Support button without a support link');
      assert(!/Support LayerLoft Development/.test(UI.whatsNewModal('3.0.0', [])), 'What\'s New shows the Support box without a support link');

      App.publicConfig = { support_url: 'javascript:alert(1)' };
      assert(App.supportUrl() === '' && !/javascript:/.test(UI.aboutSection({ currentVersion: '3.0.0' })), 'A non-http support link must not be used');

      App.publicConfig = { support_url: 'https://ko-fi.com/example' };
      assert(/href="https:\/\/ko-fi\.com\/example"[^>]*>[\s\S]*?Buy me a Coffee/.test(UI.aboutSection({ currentVersion: '3.0.0' })), 'About should show the Support button with the link');
      assert(/Support LayerLoft Development[\s\S]*href="https:\/\/ko-fi\.com\/example"/.test(UI.whatsNewModal('3.0.0', [])), 'What\'s New should show the Support box with the link');
    } finally {
      App.publicConfig = saved;
    }
    const form = UI.uiSettingsForm({ support_url: 'https://example.com/?a="b"' });
    assert(form.includes('name="support_url"') && form.includes('value="https://example.com/?a=&quot;b&quot;"'), 'User Interface settings should have an escaped support link field');
  });

  await check('Format filter resets when changing categories or navigating without format param (Issue #76 guard)', () => {
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'public/js/app.js'), 'utf8');
    assert(appSrc.includes("const activeFormat = params.format || 'all';"), 'renderModels must reset activeFormat to "all" when params.format is omitted');
    assert(appSrc.includes("this.lastCategoryFilter"), 'handleFilter must track lastCategoryFilter to reset format when switching categories');
  });

    await check('Every API.* method called in app.js & components.js exists on API in api.js', () => {
    const frontendSources = `${compCode}\n${appCode}\n${aiCode}`;
    const apiCallRegex = /\bAPI\.([a-zA-Z0-9_]+)\s*\(/g;
    const missingApi = new Set();
    let m;
    while ((m = apiCallRegex.exec(frontendSources)) !== null) {
      const fnName = m[1];
      if (typeof API[fnName] !== 'function') {
        missingApi.add(`API.${fnName}`);
      }
    }
    assert(missingApi.size === 0, `Missing API methods: ${[...missingApi].join(', ')}`);
  });

  await check('Creality Print Slicer integration & Protocol Handler verification', () => {
    const compContent = fs.readFileSync(path.join(ROOT_DIR, 'public/js/components.js'), 'utf8');
    const appContent = fs.readFileSync(path.join(ROOT_DIR, 'public/js/app.js'), 'utf8');

    assert(compContent.includes("'crealityprint'"), 'Expected crealityprint in slicerLinks in components.js');
    assert(compContent.includes('crealityprintlink://open?file='), 'Expected crealityprintlink schema in components.js');
    assert(appContent.includes("slicer === 'crealityprint'"), 'Expected crealityprint protocol handling in App.openInSlicer in app.js');
  });

  await check('.3MF Surface Shading vertex normal calculation guard', () => {
    const viewerContent = fs.readFileSync(path.join(ROOT_DIR, 'public/js/viewer.js'), 'utf8');
    assert(viewerContent.includes('geometry.index'), 'Expected geometry.index check in smoothGeometryNormals');
    assert(viewerContent.includes('geometry.computeVertexNormals()'), 'Expected geometry.computeVertexNormals() call in smoothGeometryNormals');
  });

  await check('Models grid: a card preview picks the 3MF or STL loader by the file\'s type, also for a file inside a ZIP (URL with no extension)', async () => {
    // Render the cards the grid shows, then run Viewer.generateThumbnails on them with a
    // stand-in three.js that records which loader got which URL.
    const cards = [
      { name: '3MF in a ZIP', stl_file: '/api/files/11/stream', stl_file_type: '3mf', want: '3mf' },
      { name: 'STL in a ZIP', stl_file: '/api/files/12/stream', stl_file_type: 'stl', want: 'stl' },
      { name: '3MF in the store', stl_file: '/store-files/ab/cd/files/cone.3mf', stl_file_type: '3mf', want: '3mf' },
      { name: 'STL, no type given', stl_file: '/store-files/ab/cd/files/cone.stl', want: 'stl' },
      { name: '3MF, no type given', stl_file: '/store-files/ab/cd/files/cone.3mf', want: '3mf' },
      { name: 'OBJ in a ZIP', stl_file: '/api/files/13/stream', stl_file_type: 'obj', want: 'obj' },
      { name: 'OBJ in the store', stl_file: '/store-files/ab/cd/files/cone.obj', stl_file_type: 'obj', want: 'obj' },
      { name: 'OBJ, no type given', stl_file: '/store-files/ab/cd/files/cone.obj', want: 'obj' }
    ];
    const targets = cards.map((c, i) => {
      const html = UI.modelCard({ ...mockModel, id: 100 + i, name: c.name, thumbnail: null, stl_file: c.stl_file, stl_file_type: c.stl_file_type });
      const tag = (html.match(/<div class="model-card-placeholder stl-thumb-target"[^>]*>/) || [])[0];
      assert(tag, `${c.name}: the card has no 3D preview target`);
      const attr = name => { const m = tag.match(new RegExp(`${name}="([^"]*)"`)); return m ? m[1] : undefined; };
      if (c.stl_file_type) assert(attr('data-file-type') === c.stl_file_type, `${c.name}: expected data-file-type="${c.stl_file_type}" on the card, got ${attr('data-file-type')}`);
      return { want: c.want, name: c.name, isConnected: true, classList: { remove: () => {} }, dataset: { stlUrl: attr('data-stl-url'), fileType: attr('data-file-type') } };
    });

    const used = [];
    const loader = type => class { load(url, onLoad, onProgress, onError) { used.push({ type, url }); onError(new Error('stop here')); } };
    // Anything else three.js is asked for: an object that accepts every call.
    const any = new Proxy(function () {}, { get: () => any, apply: () => any, construct: () => any });
    const THREE = new Proxy({}, { get: (t, k) => k === 'STLLoader' ? loader('stl') : (k === 'ThreeMFLoader' ? loader('3mf') : (k === 'OBJLoader' ? loader('obj') : any)) });
    const viewerSandbox = { THREE, console: { log() {}, warn() {}, error() {} }, document: { querySelectorAll: sel => sel === '.stl-thumb-target' ? targets : [] }, Math };
    vm.createContext(viewerSandbox);
    vm.runInContext(`${fs.readFileSync(path.join(ROOT_DIR, 'public/js/viewer.js'), 'utf8')}\nthis.__Viewer = Viewer;`, viewerSandbox);
    await viewerSandbox.__Viewer.generateThumbnails();

    assert(used.length === targets.length, `Expected ${targets.length} loads, got ${used.length}`);
    targets.forEach((t, i) => {
      assert(used[i].url === t.dataset.stlUrl && used[i].type === t.want, `${t.name}: ${t.dataset.stlUrl} went to the ${used[i].type.toUpperCase()} loader, expected ${t.want.toUpperCase()}`);
    });
  });

  await check('Viewer: the "Using loader" log names the loader that really reads the file (OBJ, 3MF, STEP, G-code, STL)', () => {
    const sandbox = { console: { log() {}, warn() {}, error() {} } };
    vm.createContext(sandbox);
    for (const f of ['public/js/vendor/three.min.js', 'public/js/vendor/STLLoader.js', 'public/js/vendor/3MFLoader.js', 'public/js/vendor/OBJLoader.js']) vm.runInContext(fs.readFileSync(path.join(ROOT_DIR, f), 'utf8'), sandbox);
    const viewerSrc = fs.readFileSync(path.join(ROOT_DIR, 'public/js/viewer.js'), 'utf8');
    vm.runInContext(`${viewerSrc}\nthis.__Viewer = Viewer;`, sandbox);
    const V = sandbox.__Viewer;
    assert(viewerSrc.includes("console.log('[Viewer] Using loader:', Viewer.loaderNameFor(fileUrl, fileType));"), 'Expected Viewer.create to log the loader from Viewer.loaderNameFor');
    const cases = [
      ['OBJ in a ZIP', '/api/files/13/stream', 'obj', 'OBJLoader'],
      ['OBJ, no type given', '/store/ab/cone.obj', null, 'OBJLoader'],
      ['3MF in a ZIP', '/api/files/12/stream', '3mf', 'ThreeMFLoader'],
      ['3MF, no type given', '/store/ab/part.3mf', null, 'ThreeMFLoader'],
      ['STEP', '/api/files/14/stream', 'step', 'STEP worker (occt-import-js)'],
      ['STP, no type given', '/store/ab/part.stp', null, 'STEP worker (occt-import-js)'],
      ['G-code', '/store/ab/print.gcode', null, 'GCodePreview'],
      ['STL', '/api/files/11/stream', 'stl', 'STLLoader'],
      ['STL, no type given', '/store/ab/part.stl', null, 'STLLoader'],
    ];
    for (const [label, url, type, expected] of cases) {
      const got = V.loaderNameFor(url, type);
      assert(got === expected, `${label}: expected the log to name ${expected}, got ${got}`);
    }
  });

  await check('STL: a file whose normals are all zero is still lit (the grid and the New Model pictures draw it)', () => {
    const sandbox = { console: { log() {}, warn() {}, error() {} } };
    vm.createContext(sandbox);
    for (const f of ['public/js/vendor/three.min.js', 'public/js/vendor/STLLoader.js']) vm.runInContext(fs.readFileSync(path.join(ROOT_DIR, f), 'utf8'), sandbox);
    vm.runInContext(`${fs.readFileSync(path.join(ROOT_DIR, 'public/js/viewer.js'), 'utf8')}\nthis.__Viewer = Viewer;`, sandbox);
    const { THREE, __Viewer: V } = sandbox;
    // A binary STL of one triangle that, like some exporters', writes the normal as 0 0 0.
    const stl = (normal) => {
      const b = Buffer.alloc(84 + 50);
      b.writeUInt32LE(1, 80);
      let o = 84;
      for (const v of [...normal, 0, 0, 0, 10, 0, 0, 0, 10, 0]) { b.writeFloatLE(v, o); o += 4; }
      return b;
    };
    const load = buf => new THREE.STLLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
    const flat = load(stl([0, 0, 0]));
    assert(flat.attributes.normal.array.every(x => x === 0), 'Expected the loader to keep the zero normals of the file (the problem this test is about)');
    assert(typeof V.ensureNormals === 'function', 'Expected Viewer.ensureNormals');
    assert(V.ensureNormals(flat) === true && flat.attributes.normal.array.some(x => x !== 0), 'Expected zero normals to be worked out from the triangles');
    assert(Math.abs(flat.attributes.normal.array[2] - 1) < 1e-6, `Expected the triangle to face +Z, got ${Array.from(flat.attributes.normal.array.slice(0, 3))}`);
    const good = load(stl([0, 0, 1]));
    assert(V.ensureNormals(good) === false && good.attributes.normal.array[2] === 1, 'Normals that are in the file are kept as they are');
  });

  await check('OBJ: the viewer and grid previews load OBJ files with the vendored three.js OBJLoader (upright Y-up, vertex colors kept, a missing .mtl does not stop it)', () => {
    const indexHtml = fs.readFileSync(path.join(ROOT_DIR, 'public/index.html'), 'utf8');
    assert(indexHtml.includes('<script src="/js/vendor/OBJLoader.js"></script>'), 'Expected index.html to load the vendored OBJLoader.js');
    // Run the real three.js, its OBJLoader and viewer.js; nothing here needs WebGL.
    const sandbox = { console: { log() {}, warn() {}, error() {} } };
    vm.createContext(sandbox);
    for (const f of ['public/js/vendor/three.min.js', 'public/js/vendor/OBJLoader.js']) vm.runInContext(fs.readFileSync(path.join(ROOT_DIR, f), 'utf8'), sandbox);
    vm.runInContext(`${fs.readFileSync(path.join(ROOT_DIR, 'public/js/viewer.js'), 'utf8')}\nthis.__Viewer = Viewer;`, sandbox);
    const { THREE, __Viewer: V } = sandbox;
    assert(THREE && THREE.OBJLoader, 'THREE.OBJLoader is missing after loading the vendored OBJLoader.js');
    const build = text => V.buildObjObject(new THREE.OBJLoader().parse(text));
    const sizeOf = obj => new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3());

    // A Y-up part, 10 mm wide, 30 mm tall (its Y) and 20 mm deep, that names a .mtl file which is not there.
    const plain = build('mtllib missing.mtl\nv 0 0 0\nv 10 0 0\nv 0 30 0\nv 0 0 20\nusemtl red\nf 1 2 3\nf 1 2 4\nf 1 3 4\nf 2 3 4\n');
    assert(plain.meshes.length === 1, `Expected 1 mesh, got ${plain.meshes.length}`);
    assert(plain.rawSize.x === 10 && plain.rawSize.y === 20 && plain.rawSize.z === 30, `Expected a size of 10 x 20 x 30 mm (width x depth x height), got ${plain.rawSize.toArray()}`);
    const shown = sizeOf(plain.object);
    assert(Math.abs(shown.y - 30) < 1e-6 && Math.abs(shown.z - 20) < 1e-6, `Expected the OBJ read Y-up (30 mm tall), got ${shown.toArray()}`);
    const center = new THREE.Box3().setFromObject(plain.object).getCenter(new THREE.Vector3());
    assert(center.length() < 1e-6, `Expected the OBJ centred on the origin, got ${center.toArray()}`);
    assert(!plain.hasNativeColors && plain.meshes[0].material.vertexColors === false, 'An OBJ with no vertex colors should not use vertex colors');
    assert(plain.meshes[0].material.color.getHex() === 0x00ccee, `Expected the viewer color on an OBJ whose .mtl is missing, got ${plain.meshes[0].material.color.getHexString()}`);

    const colored = build('v 0 0 0 1 0 0\nv 1 0 0 0 1 0\nv 0 1 0 0 0 1\nf 1 2 3\n');
    assert(colored.hasNativeColors && colored.meshes[0].material.vertexColors === true && colored.meshes[0].geometry.attributes.color, 'Expected the vertex colors of an OBJ to be kept');

    let err = null;
    try { build('v 0 0 0\nv 1 0 0\nv 0 1 0\nl 1 2 3\np 1\n'); } catch (e) { err = e; }
    assert(err && /No displayable geometry/.test(err.message), `An OBJ with only lines and points should say it has nothing to show, got ${err && err.message}`);
  });

  await check('Viewer: models are lit with white light only, and the grid pictures use the same lights as the viewer', () => {
    const sandbox = { console: { log() {}, warn() {}, error() {} } };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(ROOT_DIR, 'public/js/vendor/three.min.js'), 'utf8'), sandbox);
    const viewerSrc = fs.readFileSync(path.join(ROOT_DIR, 'public/js/viewer.js'), 'utf8');
    vm.runInContext(`${viewerSrc}\nthis.__Viewer = Viewer;`, sandbox);
    const { THREE, __Viewer: V } = sandbox;
    const scene = new THREE.Scene();
    V.addLights(scene);
    const lights = scene.children.filter(c => c.isLight);
    assert(lights.some(l => l.isAmbientLight) && lights.some(l => l.isDirectionalLight), `Expected an ambient light and directional lights, got ${lights.map(l => l.type)}`);
    for (const l of lights) {
      assert(l.color.getHex() === 0xffffff, `Expected every light to be white, got ${l.type} #${l.color.getHexString()}`);
    }
    // A white surface facing the key light should come out bright but not past full white.
    const key = lights.filter(l => l.isDirectionalLight).sort((a, b) => b.intensity - a.intensity)[0];
    const ambient = lights.filter(l => l.isAmbientLight).reduce((sum, l) => sum + l.intensity, 0);
    assert(ambient + key.intensity >= 0.9 && ambient + key.intensity <= 1.3, `Expected the ambient and key light together to light a white face to about full white, got ${ambient + key.intensity}`);
    // Both scenes call addLights; neither adds tinted lights of its own.
    assert((viewerSrc.match(/Viewer\.addLights\(scene\)/g) || []).length === 2, 'Expected the viewer and the grid pictures to both call Viewer.addLights(scene)');
    assert(!/new THREE\.(Ambient|Directional|Point|Spot|Hemisphere)Light\(/.test(viewerSrc.replace(/addLights\(scene\) \{[\s\S]*?\n  \},/, '')), 'Expected no lights added outside Viewer.addLights');
    assert(!/specular:\s*0x333355/.test(viewerSrc), 'Expected a gray shine on models, not the blue-gray 0x333355');
  });

  await check('Viewer: models stand upright (STL, STEP and 3MF Z-up, OBJ Y-up), and the Upright setting of a file turns it the other way', () => {
    const sandbox = { console: { log() {}, warn() {}, error() {} } };
    vm.createContext(sandbox);
    for (const f of ['public/js/vendor/three.min.js', 'public/js/vendor/OBJLoader.js']) vm.runInContext(fs.readFileSync(path.join(ROOT_DIR, f), 'utf8'), sandbox);
    const viewerSrc = fs.readFileSync(path.join(ROOT_DIR, 'public/js/viewer.js'), 'utf8');
    vm.runInContext(`${viewerSrc}\nthis.__Viewer = Viewer;`, sandbox);
    const { THREE, __Viewer: V } = sandbox;
    const sizeOf = obj => new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3());

    for (const [type, want] of [['stl', 'z'], ['3mf', 'z'], ['step', 'z'], ['obj', 'y'], ['OBJ', 'y']]) {
      assert(V.upAxisFor(type) === want, `Expected ${type} files to be read ${want.toUpperCase()}-up, got ${V.upAxisFor(type)}`);
    }
    assert(V.upAxisFor('obj', 'z') === 'z' && V.upAxisFor('3mf', 'y') === 'y', 'A file\'s own up axis should win over its type\'s');
    assert(V.upAxisFor('stl', 'sideways') === 'z', 'An unknown up axis should fall back to the type\'s');

    // A box 10 wide, 20 deep and 30 tall, as a Z-up file (STL, 3MF) has it: it stands 30 mm tall.
    const zBox = () => new THREE.Mesh(new THREE.BoxGeometry(10, 20, 30));
    const zShown = sizeOf(V.orientUp(new THREE.Group().add(zBox()), 'z'));
    assert(Math.abs(zShown.y - 30) < 1e-6, `Expected a Z-up file to stand 30 mm tall, got ${zShown.toArray()}`);
    const ySet = sizeOf(V.orientUp(new THREE.Group().add(zBox()), 'y'));
    assert(Math.abs(ySet.y - 20) < 1e-6, `Expected the same file set to Y-up to be 20 mm tall, got ${ySet.toArray()}`);
    // Turning an object twice must not add up: Upright sets the rotation, it doesn't add to it.
    const twice = V.orientUp(V.orientUp(new THREE.Group(), 'z'), 'z');
    assert(Math.abs(twice.rotation.x + Math.PI / 2) < 1e-9, `orientUp should set the rotation, got ${twice.rotation.x}`);
    const bed = V.bedSize(new THREE.Vector3(10, 30, 20), 'y');
    assert(bed.x === 10 && bed.y === 20 && bed.z === 30, `A Y-up size should be shown as width x depth x height, got ${bed.toArray()}`);

    // A Z-up OBJ (exported from a slicer, say) set to Z-up with the Upright button stands up too.
    const zObj = V.buildObjObject(new THREE.OBJLoader().parse('v 0 0 0\nv 10 0 0\nv 0 20 0\nv 0 0 30\nf 1 2 3\nf 1 2 4\nf 1 3 4\nf 2 3 4\n'), 0x00ccee, { upAxis: 'z' });
    const zObjShown = sizeOf(zObj.object);
    assert(Math.abs(zObjShown.y - 30) < 1e-6 && zObj.rawSize.z === 30, `Expected the Z-up OBJ to stand 30 mm tall, got ${zObjShown.toArray()}`);

    // The 3MF paths (viewer and grid) stand the model up, and every 3D path takes the file's own setting.
    assert((viewerSrc.match(/Viewer\.upAxisFor\('3mf'/g) || []).length === 2, 'Expected the viewer and the grid to stand a 3MF up');
    assert(/data-up-axis/.test(fs.readFileSync(path.join(ROOT_DIR, 'public/js/components.js'), 'utf8')), 'Expected the model card to pass the file\'s up axis to the grid preview');
    assert(/upAxis: setUp/.test(viewerSrc) && /up_axis \|\| null/.test(viewerSrc), 'Expected the grid and the viewer to use the file\'s own up axis');
  });

  await check('OBJ: the colors of the .mtl file an OBJ names are used in the viewer and grid previews (vendored three.js MTLLoader)', async () => {
    const indexHtml = fs.readFileSync(path.join(ROOT_DIR, 'public/index.html'), 'utf8');
    assert(indexHtml.includes('<script src="/js/vendor/MTLLoader.js"></script>'), 'Expected index.html to load the vendored MTLLoader.js');
    const files = {
      '/f/cube.obj': 'mtllib Cube Parts.mtl\nv 0 0 0\nv 10 0 0\nv 0 10 0\nv 0 0 10\nusemtl red\nf 1 2 3\nusemtl blue\nf 1 2 4\nf 1 3 4\n',
      '/f/Cube Parts.mtl': 'newmtl red\nKd 1 0 0\nmap_Kd red.png\nnewmtl blue\nKd 0 0 1\nbump blue_bump.png\n'
    };
    const fetched = [];
    const fetch = async url => { fetched.push(url); const t = files[url]; return { ok: t !== undefined, status: t !== undefined ? 200 : 404, text: async () => t }; };
    const sandbox = { console: { log() {}, warn() {}, error() {} }, fetch };
    vm.createContext(sandbox);
    for (const f of ['public/js/vendor/three.min.js', 'public/js/vendor/OBJLoader.js', 'public/js/vendor/MTLLoader.js']) vm.runInContext(fs.readFileSync(path.join(ROOT_DIR, f), 'utf8'), sandbox);
    vm.runInContext(`${fs.readFileSync(path.join(ROOT_DIR, 'public/js/viewer.js'), 'utf8')}\nthis.__Viewer = Viewer;`, sandbox);
    const { THREE, __Viewer: V } = sandbox;
    assert(THREE.MTLLoader, 'THREE.MTLLoader is missing after loading the vendored MTLLoader.js');

    // Picking the .mtl: by the name after "mtllib" (folders and case ignored), else the only one.
    const pick = (text, list) => { const p = V.pickMtlFile(text, list); return p ? p.name : null; };
    const two = [{ name: 'a.mtl', url: '/a' }, { name: 'Cube Parts.mtl', url: '/b' }];
    assert(pick('mtllib Cube Parts.mtl\n', two) === 'Cube Parts.mtl', 'A .mtl name with a space should be found');
    assert(pick('mtllib materials/A.MTL\n', two) === 'a.mtl', 'The folder and case in "mtllib" should not matter');
    assert(pick('mtllib gone.mtl\n', [two[0]]) === 'a.mtl', 'With one .mtl and no matching name, that one should be used');
    assert(pick('mtllib gone.mtl\n', two) === null, 'With several .mtl files and no matching name, none should be guessed');
    assert(pick('v 0 0 0\n', two) === null, 'An OBJ without "mtllib" should get no .mtl');
    // A .mtl with the OBJ's own file name (same_name from the server) goes with it when "mtllib" doesn't name one that is there.
    const named = [{ name: 'b.mtl', url: '/b' }, { name: 'Cube.mtl', url: '/c', same_name: true }];
    assert(pick('v 0 0 0\n', named) === 'Cube.mtl', 'An OBJ without "mtllib" should get the .mtl with its own file name');
    assert(pick('mtllib exported.mtl\n', named) === 'Cube.mtl', 'A renamed OBJ whose "mtllib" names a missing file should get the .mtl with its own file name');
    assert(pick('mtllib b.mtl\n', named) === 'b.mtl', 'The .mtl that "mtllib" names should still come first');

    const { group, usesMtl } = await V.loadObjGroup('/f/cube.obj', two.map(f => f.name === 'Cube Parts.mtl' ? { ...f, url: '/f/Cube Parts.mtl' } : f));
    assert(usesMtl, 'Expected the OBJ to be read with its .mtl');
    assert(fetched.join('|') === '/f/cube.obj|/f/Cube Parts.mtl', `Picture maps in the .mtl should not be loaded, fetched: ${fetched.join(', ')}`);
    const built = V.buildObjObject(group, 0x00ccee, { useMaterialColors: true });
    const mesh = built.meshes[0];
    const colors = Array.from(mesh.geometry.attributes.color.array).map(x => Math.round(x));
    assert(built.hasNativeColors && mesh.material.vertexColors === true, 'Expected the .mtl colors to be shown as the model\'s own colors');
    assert(colors.slice(0, 9).join() === '1,0,0,1,0,0,1,0,0' && colors.slice(9, 27).join() === '0,0,1,0,0,1,0,0,1,0,0,1,0,0,1,0,0,1', `Expected the first face red and the others blue, got ${colors.join()}`);

    // Same file name, no "mtllib" and no "usemtl": the only material of the .mtl colors the OBJ.
    files['/f/vase.obj'] = 'v 0 0 0\nv 10 0 0\nv 0 10 0\nf 1 2 3\n';
    files['/f/vase.mtl'] = 'newmtl glaze\nKd 0 1 0\n';
    const vase = await V.loadObjGroup('/f/vase.obj', [{ name: 'vase.mtl', url: '/f/vase.mtl', same_name: true }]);
    const vaseBuilt = V.buildObjObject(vase.group, 0x00ccee, { useMaterialColors: vase.usesMtl, materialNames: vase.materialNames });
    const vaseColors = Array.from(vaseBuilt.meshes[0].geometry.attributes.color.array).map(x => Math.round(x));
    assert(vase.usesMtl && vaseColors.join() === '0,1,0,0,1,0,0,1,0', `Expected the vase green from vase.mtl, got ${vaseColors.join()}`);

    // A part whose material the .mtl doesn't have keeps the viewer color instead of turning white.
    files['/f/mixed.obj'] = 'mtllib mixed.mtl\nv 0 0 0\nv 10 0 0\nv 0 10 0\nv 0 0 10\nusemtl red\nf 1 2 3\nusemtl unknown\nf 1 2 4\n';
    files['/f/mixed.mtl'] = 'newmtl red\nKd 1 0 0\n';
    const mixed = await V.loadObjGroup('/f/mixed.obj', [{ name: 'mixed.mtl', url: '/f/mixed.mtl', same_name: true }]);
    const mixedBuilt = V.buildObjObject(mixed.group, 0x0000ff, { useMaterialColors: mixed.usesMtl, materialNames: mixed.materialNames });
    const mixedColors = Array.from(mixedBuilt.meshes[0].geometry.attributes.color.array).map(x => Math.round(x));
    assert(mixedColors.slice(0, 9).join() === '1,0,0,1,0,0,1,0,0' && mixedColors.slice(9).join() === '0,0,1,0,0,1,0,0,1', `Expected red, then the viewer color for the unknown material, got ${mixedColors.join()}`);

    fetched.length = 0;
    const missing = await V.loadObjGroup('/f/cube.obj', [{ name: 'Cube Parts.mtl', url: '/f/gone.mtl' }]);
    assert(!missing.usesMtl, 'A .mtl that can\'t be loaded should only cost the colors');
    const plain = V.buildObjObject(missing.group);
    assert(plain.meshes[0].material.color.getHex() === 0x00ccee && !plain.hasNativeColors, 'Without its .mtl the OBJ should get the viewer color');

    const card = UI.modelCard({ ...mockModel, id: 900, thumbnail: null, stl_file: '/api/files/9/stream', stl_file_type: 'obj', mtl_files: [{ name: 'a "b".mtl', url: '/api/files/10/stream' }] });
    const attr = (card.match(/data-mtl-files="([^"]*)"/) || [])[1];
    assert(attr && JSON.parse(attr.replace(/&quot;/g, '"').replace(/&amp;/g, '&'))[0].url === '/api/files/10/stream', `Expected the card to list the .mtl files, got ${attr}`);
    assert(!UI.modelCard({ ...mockModel, id: 901, thumbnail: null, stl_file: '/x.stl', stl_file_type: 'stl' }).includes('data-mtl-files'), 'A card without .mtl files should not list any');
  });

  await check('AMF, glTF and PLY: the vendored three.js r138 loaders read the files, and the viewer sizes, colors and stands them up (#49, #50, #51)', async () => {
    const indexHtml = fs.readFileSync(path.join(ROOT_DIR, 'public/index.html'), 'utf8');
    for (const f of ['AMFLoader', 'GLTFLoader', 'PLYLoader']) {
      assert(indexHtml.includes(`<script src="/js/vendor/${f}.js"></script>`), `Expected index.html to load the vendored ${f}.js`);
    }
    const { MAKERS } = require('./e2e/support/fixtures');
    const files = {
      '/f/cube.glb': MAKERS['cube.glb'](''),
      '/f/cube.gltf': Buffer.from(MAKERS['cube.gltf']('')),
      '/f/cube.bin': MAKERS['cube.bin'](),
      '/f/cube.ply': Buffer.from(MAKERS['cube.ply']('')),
      '/f/cloud.ply': Buffer.from(MAKERS['cloud.ply']('')),
      '/f/draco.glb': Buffer.from(JSON.stringify({ asset: { version: '2.0' }, extensionsUsed: ['KHR_draco_mesh_compression'], extensionsRequired: ['KHR_draco_mesh_compression'] }))
    };
    const fetched = [];
    const warnings = [];
    const sandbox = { console: { log() {}, warn(...a) { warnings.push(a.join(' ')); }, error() {} }, TextDecoder, Blob, setTimeout, clearTimeout };
    vm.createContext(sandbox);
    // The loaders check "instanceof ArrayBuffer", so the bytes are made inside the sandbox.
    const SandboxBytes = vm.runInContext('Uint8Array', sandbox);
    sandbox.fetch = async input => {
      const url = typeof input === 'string' ? input : input.url;
      fetched.push(url);
      const bytes = files[url];
      return {
        ok: Boolean(bytes), status: bytes ? 200 : 404, statusText: bytes ? 'OK' : 'Not Found', headers: { get: () => null }, body: null,
        arrayBuffer: async () => SandboxBytes.from(bytes).buffer, text: async () => bytes.toString(), clone() { return this; }
      };
    };
    sandbox.Request = class { constructor(url) { this.url = url; } };
    sandbox.Headers = class {};
    for (const f of ['three.min.js', 'AMFLoader.js', 'GLTFLoader.js', 'PLYLoader.js']) vm.runInContext(fs.readFileSync(path.join(ROOT_DIR, 'public/js/vendor', f), 'utf8'), sandbox);
    vm.runInContext(`${fs.readFileSync(path.join(ROOT_DIR, 'public/js/viewer.js'), 'utf8')}\nthis.__Viewer = Viewer;`, sandbox);
    const { THREE, __Viewer: V } = sandbox;
    assert(THREE.AMFLoader && THREE.GLTFLoader && THREE.PLYLoader, 'Expected the vendored AMF, glTF and PLY loaders to load');
    assert(JSON.stringify(V.MODEL_TYPES) === JSON.stringify(UI.MODEL_TYPES), `Expected the viewer and the pages to list the same 3D file types, got ${V.MODEL_TYPES} and ${UI.MODEL_TYPES}`);
    const types = { 'a.glb': 'gltf', 'a.GLTF': 'gltf', 'a.amf': 'amf', 'a.ply?t=1': 'ply', 'a.stp': 'step', 'a.obj': 'obj', 'a.bgcode': 'gcode', '/api/files/3/stream': 'stl' };
    for (const [name, type] of Object.entries(types)) assert(V.typeFromUrl(name) === type, `Expected ${name} to be read as ${type}, got ${V.typeFromUrl(name)}`);
    assert(V.defaultUpAxis('gltf') === 'y' && V.defaultUpAxis('amf') === 'z' && V.defaultUpAxis('ply') === 'z', 'Expected glTF to be read Y-up, AMF and PLY Z-up');

    const sizeOf = o => { const s = new THREE.Vector3(); new THREE.Box3().setFromObject(o).getSize(s); return s; };
    const near = (a, b) => Math.abs(a - b) < 1e-3;
    // A glTF is in metres: the 0.02 m cube is shown as 20 mm, the same as the STL cube.
    for (const [url, extra] of [['/f/cube.glb', {}], ['/f/cube.gltf', { gltfFiles: [{ name: 'Cube.BIN', url: '/f/cube.bin' }] }]]) {
      const built = await V.loadModelObject(url, 'gltf', 0x00ccee, extra);
      const shown = sizeOf(built.object);
      assert(near(built.rawSize.x, 20) && near(built.rawSize.y, 20) && near(built.rawSize.z, 20) && near(shown.y, 20), `Expected ${url} to be a 20 mm cube, got ${built.rawSize.toArray()}`);
      assert(built.hasNativeColors && built.meshes[0].material.color.getHex() !== 0x00ccee && built.meshes[0].userData.origMaterial, `Expected ${url} to keep its own blue color for the Original swatch`);
      assert(built.meshes[0].geometry.attributes.normal && built.meshes[0].userData.needsSmoothing, 'Expected a glTF without normals to get them');
    }
    assert(fetched.includes('/f/cube.bin'), 'Expected the .gltf to load its mesh from the .bin file it names');
    let missingBin = '';
    try { await V.loadModelObject('/f/cube.gltf', 'gltf', 0x00ccee, {}); } catch (e) { missingBin = e.message; }
    assert(/cube\.bin/.test(missingBin), `Expected a clear message naming the missing cube.bin, got "${missingBin}"`);
    let draco = '';
    try { await V.loadModelObject('/f/draco.glb', 'gltf', 0x00ccee, {}); } catch (e) { draco = e.message; }
    assert(/compressed/i.test(draco), `Expected a compressed glTF to say it can't be shown yet, got "${draco}"`);

    // A PLY mesh keeps the colors on its corners; a PLY with no faces is shown as points.
    const ply = await V.loadModelObject('/f/cube.ply', 'ply', 0x00ccee, {});
    assert(near(ply.rawSize.z, 20) && ply.hasNativeColors && ply.meshes[0].isMesh && ply.meshes[0].material.vertexColors, 'Expected the PLY cube in its own colors');
    const cloud = await V.loadModelObject('/f/cloud.ply', 'ply', 0x00ccee, {});
    assert(cloud.meshes.length === 1 && cloud.meshes[0].isPoints && !cloud.hasNativeColors && cloud.meshes[0].material.color.getHex() === 0x00ccee, 'Expected the point cloud as points in the viewer color');
    // A PLY set to Y-up with the Upright button stands on its Y axis instead.
    const yPly = await V.loadModelObject('/f/cube.ply', 'ply', 0x00ccee, { upAxis: 'y' });
    assert(yPly.object.rotation.x === 0, 'Expected a Y-up PLY not to be turned');

    // An AMF needs the browser's XML reader, so it is opened in the browser tests; here only its colors are checked.
    const amfRoot = new THREE.Group();
    const amfMesh = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 30), new THREE.MeshPhongMaterial({ color: 0xaaaaff }));
    amfRoot.add(amfMesh);
    const amf = V.buildMeshObject(amfRoot, 0x123456, { fileType: 'amf' });
    assert(!amf.hasNativeColors && amfMesh.material.color.getHex() === 0x123456, 'An AMF without colors should get the viewer color, not the loader\'s default');
    assert(near(sizeOf(amf.object).y, 30) && near(amf.rawSize.z, 30), 'Expected the Z-up AMF to stand 30 mm tall');
    assert(warnings.length === 0, `Expected no warnings, got ${warnings.join(' | ')}`);

    // Model cards pass a .gltf's own files to the grid preview.
    const card = UI.modelCard({ ...mockModel, id: 902, thumbnail: null, stl_file: '/api/files/9/stream', stl_file_type: 'gltf', gltf_files: [{ name: 'cube.bin', url: '/api/files/10/stream' }] });
    const attr = (card.match(/data-gltf-files="([^"]*)"/) || [])[1];
    assert(attr && JSON.parse(attr.replace(/&quot;/g, '"').replace(/&amp;/g, '&'))[0].url === '/api/files/10/stream', `Expected the card to list the .gltf's files, got ${attr}`);
    assert(UI.isModelType('gltf') && UI.isModelType('PLY') && !UI.isModelType('bin'), 'Expected glTF and PLY to count as 3D files and .bin not to');
  });

  await check('3D Viewer responsive height (.viewer-fill) & auto-rotate stop on drag (PR #88 & #89 guards)', () => {
    const cssContent = fs.readFileSync(path.join(ROOT_DIR, 'public/css/style.css'), 'utf8');
    const compContent = fs.readFileSync(path.join(ROOT_DIR, 'public/js/components.js'), 'utf8');
    const viewerContent = fs.readFileSync(path.join(ROOT_DIR, 'public/js/viewer.js'), 'utf8');

    assert(cssContent.includes('.viewer-fill'), 'Expected .viewer-fill class in style.css (PR #88)');
    assert(cssContent.includes('calc(100vh - 424px)'), 'Expected 100vh calculation for viewer-fill in style.css (PR #88)');
    assert(compContent.includes('viewer-fill'), 'Expected viewer-fill class attached to stl-viewer in components.js (PR #88)');
    assert(viewerContent.includes("controls.addEventListener('start'"), 'Expected controls start listener to stop autoRotate in viewer.js (PR #89)');
    assert(viewerContent.includes("controls.autoRotate = false"), 'Expected autoRotate to be set to false on start in viewer.js (PR #89)');
  });

  await check('Slicer 3MF colors: painted triangles and part filaments are read, modifiers are left out, other 3MFs are left to the 3MFLoader', () => {
    const sandbox = { console: { log() {}, warn() {}, error() {} }, TextDecoder, Uint8Array };
    sandbox.self = sandbox;
    vm.createContext(sandbox);
    for (const f of ['public/js/vendor/three.min.js', 'public/js/vendor/fflate.js', 'public/js/vendor/3MFLoader.js', 'public/js/slicer3mf.js']) vm.runInContext(fs.readFileSync(path.join(ROOT_DIR, f), 'utf8'), sandbox);
    const { THREE, SlicerColors } = sandbox;
    assert(SlicerColors && THREE.ThreeMFLoader.prototype.__slicerColors, 'slicer3mf.js did not hook into the 3MFLoader');
    const html = fs.readFileSync(path.join(ROOT_DIR, 'public/index.html'), 'utf8');
    assert(html.indexOf('/js/slicer3mf.js') > html.indexOf('/js/vendor/3MFLoader.js') && html.indexOf('/js/slicer3mf.js') < html.indexOf('/js/viewer.js'), 'index.html must load slicer3mf.js after the 3MFLoader and before the viewer');

    // The paint codes: read from the last hex digit, "C" means "next digit + 3".
    const dp = SlicerColors.decodePaint;
    assert(dp('4').state === 1 && dp('8').state === 2 && dp('1C').state === 4 && dp('0C').state === 3, 'Plain paint codes decode wrong');
    const split = dp('481');
    assert(split && split.sides === 1 && split.children.length === 2 && split.children[0].state === 1 && split.children[1].state === 2, `A split triangle decodes wrong: ${JSON.stringify(split)}`);
    assert(dp('0C49') && dp('40C5') && dp('ZZ') === null && dp('1') === null, 'Real paint codes should decode and broken ones give null');
    const parts = [];
    SlicerColors.walkPaint(split, 0, 1, 2, (p, q) => 10 + p + q, (a, b, c, st) => parts.push([a, b, c, st].join(',')));
    assert(parts.join(' ') === '0,1,13,1 13,2,0,2', `A split triangle is cut wrong: ${parts.join(' ')}`);

    const tri = (attrs) => `<triangle v1="0" v2="1" v3="2"${attrs}/>`;
    const mesh = (tris) => `<mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/><vertex x="0" y="10" z="0"/><vertex x="0" y="0" z="10"/></vertices><triangles>${tris}</triangles></mesh>`;
    const NS = 'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06"';
    const rels = '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>';
    const parse = (entries) => {
      const buf = makeZip({ '_rels/.rels': rels, ...entries });
      return SlicerColors.parseSlicerProject(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), THREE, sandbox.fflate);
    };
    const meshesOf = (group) => { const list = []; group.traverse(c => { if (c.isMesh) list.push(c); }); return list; };
    const colorsOf = (m) => { const c = m.geometry.getAttribute('color'); const set = new Set(); for (let i = 0; i < c.count; i++) set.add([c.getX(i), c.getY(i), c.getZ(i)].map(v => Math.round(v * 255)).join(',')); return [...set].sort(); };

    // OrcaSlicer / Bambu Studio: the mesh is in a sub-model, painted, with a modifier part beside it.
    const bambu = (filaments, paint) => ({
      '3D/3dmodel.model': `<model ${NS}><resources><object id="5" type="model"><components><component p:path="/3D/Objects/part.model" objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 0"/><component p:path="/3D/Objects/part.model" objectid="2"/></components></object></resources><build><item objectid="5" transform="1 0 0 0 1 0 0 0 1 100 100 0"/></build></model>`,
      '3D/Objects/part.model': `<model ${NS}><resources><object id="1" type="model">${mesh(tri(paint) + '<triangle v1="0" v2="1" v3="3"/>')}</object><object id="2" type="model">${mesh(tri(''))}</object></resources><build/></model>`,
      'Metadata/model_settings.config': '<config><object id="5"><metadata key="name" value="Duck"/><metadata key="extruder" value="1"/><part id="1" subtype="normal_part"><metadata key="name" value="Body"/></part><part id="2" subtype="modifier_part"><metadata key="extruder" value="2"/></part></object></config>',
      'Metadata/project_settings.config': JSON.stringify({ filament_colour: filaments })
    });
    const painted = parse(bambu(['#FF0000', '#00FF00'], ' paint_color="8"'));
    assert(painted, 'A painted OrcaSlicer 3MF was not read');
    const pm = meshesOf(painted);
    assert(pm.length === 1 && pm[0].geometry.index.count === 6, `The modifier part should be left out: ${pm.length} meshes, ${pm[0] && pm[0].geometry.index.count / 3} triangles`);
    assert(pm[0].material.vertexColors && colorsOf(pm[0]).join(' ') === '0,255,0 255,0,0', `Painted and unpainted triangles should be green and red: ${colorsOf(pm[0])}`);
    assert(JSON.stringify(painted.userData.slicerColors.sort()) === JSON.stringify(['#00ff00', '#ff0000']), 'The colors used are not listed');
    const box = new THREE.Box3().setFromObject(painted);
    assert(Math.round(box.min.x) === 100 && Math.round(box.max.z) === 10, 'The build item transform was not applied');

    const half = parse(bambu(['#FF0000', '#00FF00'], ' paint_color="481"'));
    const hm = meshesOf(half)[0];
    assert(hm.geometry.index.count === 9 && colorsOf(hm).join(' ') === '0,255,0 255,0,0', `A half-painted triangle should be cut in two: ${hm.geometry.index.count / 3} triangles`);

    const plainColor = parse(bambu(['#FF0000', '#00FF00'], ''));
    const om = meshesOf(plainColor)[0];
    assert(om && !om.material.vertexColors && !om.geometry.getAttribute('color'), 'A project in one filament should show in the viewer\'s own color, as before');

    // PrusaSlicer: one mesh, volumes by triangle range, mmu_segmentation paint.
    const prusa = parse({
      '3D/3dmodel.model': `<model ${NS} xmlns:slic3rpe="http://schemas.slic3r.org/3mf/2017/06"><resources><object id="1" type="model">${mesh(tri(' slic3rpe:mmu_segmentation="8"') + '<triangle v1="0" v2="1" v3="3"/><triangle v1="0" v2="2" v3="3"/>')}</object></resources><build><item objectid="1"/></build></model>`,
      'Metadata/Slic3r_PE_model.config': '<config><object id="1" instances_count="1"><metadata type="object" key="extruder" value="1"/><volume firstid="0" lastid="1"><metadata type="volume" key="volume_type" value="ModelPart"/></volume><volume firstid="2" lastid="2"><metadata type="volume" key="volume_type" value="ParameterModifier"/><metadata type="volume" key="extruder" value="2"/></volume></object></config>',
      'Metadata/Slic3r_PE.config': '; generated by PrusaSlicer\n; filament_colour = #0000FF;#FFFF00\n'
    });
    const prm = meshesOf(prusa)[0];
    assert(prm && prm.geometry.index.count === 6 && colorsOf(prm).join(' ') === '0,0,255 255,255,0', `A PrusaSlicer project is colored wrong: ${prm && colorsOf(prm)}`);

    // Anything else goes to the 3MFLoader as before.
    const plain = make3mf('Plain');
    assert(SlicerColors.parseSlicerProject(plain.buffer.slice(plain.byteOffset, plain.byteOffset + plain.length), THREE, sandbox.fflate) === null, 'A plain 3MF should be left to the 3MFLoader');
    const withMaterials = bambu(['#FF0000', '#00FF00'], ' paint_color="8"');
    withMaterials['3D/Objects/part.model'] = withMaterials['3D/Objects/part.model'].replace('<resources>', '<resources><basematerials id="9"><base name="Red" displaycolor="#FF0000"/></basematerials>');
    assert(parse(withMaterials) === null, 'A 3MF with its own materials should be left to the 3MFLoader');
    const noColours = bambu([], ' paint_color="8"');
    assert(parse(noColours) === null, 'A slicer 3MF without filament colors should be left to the 3MFLoader');
  });

  await check('3MFLoader: objects in other .model files keep their build scale, object ids are per file, and the 3MF unit is used', () => {
    const sandbox = { console: { log() {}, warn() {}, error() {} }, TextDecoder, Uint8Array, DOMParser: MiniXmlParser };
    sandbox.self = sandbox;
    vm.createContext(sandbox);
    for (const f of ['public/js/vendor/three.min.js', 'public/js/vendor/fflate.js', 'public/js/vendor/3MFLoader.js']) vm.runInContext(fs.readFileSync(path.join(ROOT_DIR, f), 'utf8'), sandbox);
    const { THREE } = sandbox;
    const NS = 'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06"';
    const rels = '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>';
    // A box mesh of the given size, from 0 to size on each axis.
    const box = (size) => `<mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="${size}" y="0" z="0"/><vertex x="0" y="${size}" z="0"/><vertex x="0" y="0" z="${size}"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/><triangle v1="0" v2="1" v3="3"/></triangles></mesh>`;
    const load = (entries) => {
      const buf = makeZip({ '_rels/.rels': rels, ...entries });
      return new THREE.ThreeMFLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
    };
    const sizeOf = (object) => { const v = new THREE.Vector3(); new THREE.Box3().setFromObject(object).getSize(v); return [v.x, v.y, v.z].map(n => Math.round(n * 100) / 100); };

    // OrcaSlicer / Bambu Studio layout without slicer colors: the mesh sits in
    // 3D/Objects/, the root object only points at it, and the build item scales it to 0.45.
    const orca = load({
      '3D/3dmodel.model': `<model unit="millimeter" ${NS} requiredextensions="p"><resources><object id="2" type="model"><components><component p:path="/3D/Objects/Duck.stl_27.model" objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 0"/></components></object></resources><build><item objectid="2" transform="0.45 0 0 0 0.45 0 0 0 0.45 111 115 22.5"/></build></model>`,
      '3D/Objects/Duck.stl_27.model': `<model unit="millimeter" ${NS}><resources><object id="1" type="model">${box(100)}</object></resources><build/></model>`
    });
    assert(JSON.stringify(sizeOf(orca)) === '[45,45,45]', `A scaled object in 3D/Objects should be 45 mm, got ${sizeOf(orca)}`);

    // Two parts in two files, both with object id 1: each keeps its own mesh and its own transform.
    const twoFiles = load({
      '3D/3dmodel.model': `<model ${NS}><resources><object id="3" type="model"><components><component p:path="/3D/Objects/a.model" objectid="1"/></components></object><object id="4" type="model"><components><component p:path="/3D/Objects/b.model" objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 10"/></components></object></resources><build><item objectid="3"/><item objectid="4" transform="2 0 0 0 2 0 0 0 2 50 0 0"/></build></model>`,
      '3D/Objects/a.model': `<model ${NS}><resources><object id="1" type="model">${box(10)}</object></resources><build/></model>`,
      '3D/Objects/b.model': `<model ${NS}><resources><object id="1" type="model">${box(5)}</object></resources><build/></model>`
    });
    const parts = twoFiles.children.map(sizeOf).map(s => s.join('x'));
    assert(parts.join(' ') === '10x10x10 10x10x10', `Each part should come from its own file and keep its transform, got ${parts.join(' ')}`);
    const second = new THREE.Box3().setFromObject(twoFiles.children[1]);
    assert(Math.round(second.min.x) === 50 && Math.round(second.min.z) === 20, `The second part is in the wrong place: ${second.min.x}, ${second.min.z}`);

    // A plain one-file 3MF works as before.
    const plain = load({ '3D/3dmodel.model': `<model ${NS}><resources><object id="1" type="model">${box(20)}</object></resources><build><item objectid="1" transform="0.5 0 0 0 0.5 0 0 0 0.5 0 0 0"/></build></model>` });
    assert(JSON.stringify(sizeOf(plain)) === '[10,10,10]', `A plain 3MF should keep its build scale, got ${sizeOf(plain)}`);

    // A 3MF saved in inches shows at its size in mm, also when the viewer sets the group's own scale.
    const inches = load({ '3D/3dmodel.model': `<model unit="inch" ${NS}><resources><object id="1" type="model">${box(1)}</object></resources><build><item objectid="1"/></build></model>` });
    assert(JSON.stringify(sizeOf(inches)) === '[25.4,25.4,25.4]', `A 1 inch 3MF should be 25.4 mm, got ${sizeOf(inches)}`);
    inches.scale.set(2, 2, 2);
    assert(JSON.stringify(sizeOf(inches)) === '[50.8,50.8,50.8]', `Setting the returned group's scale should keep the unit, got ${sizeOf(inches)}`);
  });

  await check('New viewer: 3MFs read like today\'s viewer, with objects in other files, the unit and slicer colors', async () => {
    const hadParser = globalThis.DOMParser;
    globalThis.DOMParser = MiniXmlParser;
    try {
      const { ThreeMFLoader } = await import(path.join(ROOT_DIR, 'client/src/viewer/ThreeMFLoader.js'));
      const { readSlicerProject } = await import(path.join(ROOT_DIR, 'client/src/viewer/slicerColors.js'));
      const THREE = await import('three');
      const NS = 'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06"';
      const rels = '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>';
      const box = (size) => `<mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="${size}" y="0" z="0"/><vertex x="0" y="${size}" z="0"/><vertex x="0" y="0" z="${size}"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/><triangle v1="0" v2="1" v3="3"/></triangles></mesh>`;
      const bytes = (entries) => { const buf = makeZip({ '_rels/.rels': rels, ...entries }); return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length); };
      const sizeOf = (object) => { const v = new THREE.Vector3(); new THREE.Box3().setFromObject(object).getSize(v); return [v.x, v.y, v.z].map(n => Math.round(n * 100) / 100).join('x'); };

      const twoFiles = new ThreeMFLoader().parse(bytes({
        '3D/3dmodel.model': `<model ${NS}><resources><object id="3" type="model"><components><component p:path="/3D/Objects/a.model" objectid="1"/></components></object><object id="4" type="model"><components><component p:path="/3D/Objects/b.model" objectid="1"/></components></object></resources><build><item objectid="3"/><item objectid="4" transform="2 0 0 0 2 0 0 0 2 50 0 0"/></build></model>`,
        '3D/Objects/a.model': `<model ${NS}><resources><object id="1" type="model">${box(10)}</object></resources><build/></model>`,
        '3D/Objects/b.model': `<model ${NS}><resources><object id="1" type="model">${box(5)}</object></resources><build/></model>`
      }));
      assert(twoFiles.children.map(sizeOf).join(' ') === '10x10x10 10x10x10', `Each part should come from its own file: ${twoFiles.children.map(sizeOf).join(' ')}`);
      const inches = new ThreeMFLoader().parse(bytes({ '3D/3dmodel.model': `<model unit="inch" ${NS}><resources><object id="1" type="model">${box(1)}</object></resources><build><item objectid="1"/></build></model>` }));
      assert(sizeOf(inches) === '25.4x25.4x25.4', `A 1 inch 3MF should be 25.4 mm: ${sizeOf(inches)}`);
      const red = new ThreeMFLoader().parse(bytes({ '3D/3dmodel.model': `<model ${NS}><resources><basematerials id="9"><base name="r" displaycolor="#FF8000"/></basematerials><object id="1" type="model" pid="9" pindex="0">${box(10)}</object></resources><build><item objectid="1"/></build></model>` }));
      let mat = null; red.traverse(o => { if (o.isMesh) mat = o.material; });
      assert(mat && mat.color.getHexString() === 'ff8000', `A 3MF material color should show as written: ${mat && mat.color.getHexString()}`);

      // An OrcaSlicer project with two filaments: the parts get them, in the slicer's own colors.
      const project = readSlicerProject(bytes({
        '3D/3dmodel.model': `<model ${NS}><resources><object id="5" type="model"><components><component p:path="/3D/Objects/part.model" objectid="1"/><component p:path="/3D/Objects/part.model" objectid="2"/></components></object></resources><build><item objectid="5"/></build></model>`,
        '3D/Objects/part.model': `<model ${NS}><resources><object id="1" type="model">${box(10)}</object><object id="2" type="model">${box(5)}</object></resources><build/></model>`,
        'Metadata/model_settings.config': '<config><object id="5"><metadata key="extruder" value="1"/><part id="1" subtype="normal_part"/><part id="2" subtype="normal_part"><metadata key="extruder" value="2"/></part></object></config>',
        'Metadata/project_settings.config': JSON.stringify({ filament_colour: ['#FFC200', '#000000'] })
      }));
      assert(project, 'A two-filament OrcaSlicer project was not read with its colors');
      const seen = new Set();
      project.traverse(o => {
        const a = o.isMesh && o.geometry.attributes.color;
        if (!a) return;
        for (let i = 0; i < a.count; i++) seen.add(new THREE.Color().setRGB(a.getX(i), a.getY(i), a.getZ(i)).getHexString());
      });
      assert([...seen].sort().join(' ') === '000000 ffc200', `The filament colors should show as the slicer lists them: ${[...seen].join(' ')}`);
      const plain = bytes({ '3D/3dmodel.model': `<model ${NS}><resources><object id="1" type="model">${box(20)}</object></resources><build><item objectid="1"/></build></model>` });
      assert(readSlicerProject(plain) === null, 'A plain 3MF should be left to the 3MF reader');
    } finally {
      globalThis.DOMParser = hadParser;
    }
  });

  await check('Node.js version: start.sh, package.json and the README ask for at least what every installed package needs', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
    const lock = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package-lock.json'), 'utf8'));
    const startSh = fs.readFileSync(path.join(ROOT_DIR, 'start.sh'), 'utf8');
    const readme = fs.readFileSync(path.join(ROOT_DIR, 'README.md'), 'utf8');
    const m = /process\.versions\.node\.split\("\."\)\[0\]\) >= (\d+)/.exec(startSh);
    assert(m, 'start.sh should check the Node.js major version');
    const required = Number(m[1]);
    assert(pkg.engines && pkg.engines.node === `>=${required}`, `package.json engines.node should be ">=${required}", like start.sh`);
    assert(startSh.includes(`Node.js ${required} or newer`), `start.sh's messages should say Node.js ${required} or newer`);
    assert(readme.includes(`Node.js (${required} or newer)`) && !/Node\.js \d+\+ required/.test(readme.replace(new RegExp(`Node\\.js ${required}\\+ required`, 'g'), '')), `README should ask for Node.js ${required}`);
    // The lowest major each production package accepts, read from simple ranges like ">=20", ">= 18.0.0" or "^20.19.0 || >=22".
    const minMajor = (range) => {
      const majors = String(range).split('||').map(part => { const n = /(\d+)/.exec(part); return n ? Number(n[1]) : 0; });
      return Math.min(...majors);
    };
    const tooNew = Object.entries(lock.packages)
      .filter(([name, info]) => name.startsWith('node_modules/') && !info.dev && info.engines && info.engines.node)
      .map(([name, info]) => [name.slice('node_modules/'.length), info.engines.node, minMajor(info.engines.node)])
      .filter(([, , major]) => major > required);
    assert(!tooNew.length, `These packages need a newer Node.js than start.sh asks for (${required}): ${tooNew.map(([n, r]) => `${n} ${r}`).join(', ')}`);
  });

  await check('Card SVG quick actions, model detail collection badges & maintenance filters render correctly', async () => {
    // 1. UI.modelCard quick-actions and tooltips (Issue #82)
    const cardHtml = UI.modelCard(mockModel);
    assert(cardHtml.includes('class="model-card-hover-actions"'), 'Expected .model-card-hover-actions in modelCard');
    assert(cardHtml.includes('App.quickPreviewModel'), 'Expected App.quickPreviewModel in quick actions');
    assert(cardHtml.includes('App.addToProject'), 'Expected App.addToProject in quick actions');
    assert(cardHtml.includes('/download'), 'Expected download link in quick actions');
    assert(cardHtml.includes('<svg'), 'Expected SVG elements in quick actions');
    assert(!cardHtml.includes('👁️') && !cardHtml.includes('📁') && !cardHtml.includes('📥'), 'Quick actions must use SVG icons, not emojis');
    assert(cardHtml.includes('title="Voron Stealthburner"'), 'Expected title attribute on modelCard name (Issue #82)');

    // Folder card tooltip (Issue #82)
    const folderCardHtml = UI.folderCard({ name: 'Gadgets & Tools', path: 'gadgets', itemCount: 3, thumbnails: [] });
    assert(folderCardHtml.includes('title="Gadgets &amp; Tools"'), 'Expected title attribute on folderCard name (Issue #82)');

    // 2. UI.modelDetail collection badges
    const detailHtml = UI.modelDetail({ ...mockModel, projects: mockProjects });
    assert(detailHtml.includes('badge-collection'), 'Expected badge-collection in modelDetail');
    assert(detailHtml.includes('/collections/1'), 'Expected link to collection in modelDetail');

    // 3. Maintenance filters in UI.toolbar
    const toolbarHtml = UI.toolbar(mockCategories, mockTags, mockUsers, 'all');
    assert(toolbarHtml.includes('value="uncategorized"'), 'Expected uncategorized option in toolbar category filter');
    assert(toolbarHtml.includes('value="untagged"'), 'Expected untagged option in toolbar tag filter');

    // 4. Settings Forms (UI Form: landing page, module toggles; System Form: backup, scanner, sync interval)
    const uiSettingsHtml = UI.uiSettingsForm({ default_landing_page: 'models', enable_categories: 'true' });
    assert(uiSettingsHtml.includes('name="default_landing_page"'), 'Expected default_landing_page select in UI settings');
    assert(uiSettingsHtml.includes('name="enable_categories"'), 'Expected enable_categories toggle in UI settings');
    assert(uiSettingsHtml.includes('name="enable_collections"'), 'Expected enable_collections toggle in UI settings');
    assert(uiSettingsHtml.includes('name="default_theme"'), 'Expected default_theme select in UI settings');
    assert(uiSettingsHtml.includes('name="default_accent"'), 'Expected default_accent in UI settings');
    assert(uiSettingsHtml.includes('accent-color-btn'), 'Expected accent-color-btn in UI settings');

    const systemSettingsHtml = UI.systemSettingsForm({ scan_zip_archives: 'true' });
    assert(!/name="auto_sync_interval"|name="auto_scan_interval"/.test(systemSettingsHtml), 'System settings still offer a library scan or sync schedule');
    assert(/never changes, moves or deletes the files/.test(systemSettingsHtml), 'System settings should say LayerLoft never changes your own files');
    assert(!/Scanning Engine|data\/store/.test(systemSettingsHtml), 'System settings still describe the old scanning engine or a hard-coded data/store path');
    assert(systemSettingsHtml.includes('id="system-storage-info"') && systemSettingsHtml.includes('Import Folder Grouping'), 'Expected the store info box and the Import Folder grouping choice in system settings');
    // One save style (step 4 of the Settings redesign): no switch on User Interface, System
    // & Storage or Security saves when flipped; each tab has the save bar with Discard changes.
    const securitySettingsHtml = UI.securitySettingsForm({ oidc_enabled: 'true' });
    for (const [name, html] of [['User Interface', uiSettingsHtml], ['System & Storage', systemSettingsHtml], ['Security', securitySettingsHtml]]) {
      assert(!html.includes('handleToggleSystemSetting'), `${name} settings still save a switch the moment it is flipped`);
      assert(html.includes('class="settings-save-bar"') && html.includes('Discard changes') && html.includes('data-settings-form='), `${name} settings should end with the save bar`);
    }
    assert(!systemSettingsHtml.includes('MCP Protocol Server Active') && !systemSettingsHtml.includes('Serving 6 tools'), 'System & Storage should not claim a fixed MCP server status');
    assert(typeof App.watchSettingsForm === 'function' && typeof App.discardSettingsForm === 'function' && typeof App.confirmLeaveSettingsForm === 'function', 'Expected the Settings save-bar helpers in app.js');
    // A browser's password manager shouldn't take Security's or SMTP's sign-on fields for a
    // login: filling them made Security say it had unsaved changes, and a Save would store
    // the LayerLoft password as the secret.
    assert(/name="oidc_client_id" autocomplete="off"/.test(securitySettingsHtml) && /name="oidc_client_secret" autocomplete="new-password"/.test(securitySettingsHtml), 'Security\'s Client ID and Client Secret should tell a password manager not to fill them');
    const smtpSettingsHtml = UI.smtpSettingsForm({});
    assert(/name="smtp_user" autocomplete="off"/.test(smtpSettingsHtml) && /name="smtp_pass" autocomplete="new-password"/.test(smtpSettingsHtml), 'The SMTP username and password should tell a password manager not to fill them');
    assert(typeof App.undoSettingsAutofill === 'function', 'Expected App.undoSettingsAutofill, which puts back a field a browser filled in by itself');
    // The backup and restore moved to their own tab, Backup & Data Protection (#55).
    const backupHtml = UI.backupSettingsForm(null);
    assert(systemSettingsHtml.includes("App.switchSettingsTab('backup')") && !systemSettingsHtml.includes('/api/system/backup"'), 'System & Storage should point to the Backup & Data Protection tab instead of holding the backup');
    assert(backupHtml.includes('href="/api/system/backup"') && backupHtml.includes('id="backup-storage-info"'), 'Expected the backup download link and the store info in the Backup & Data Protection tab');
    assert(/not your model files/.test(backupHtml) && backupHtml.includes('npm run rebuild'), 'Expected the backup section to say the download has no model files and how to rebuild from the store');
    assert(backupHtml.includes('>Database Backup<') && !backupHtml.includes('Cover Image Backup') && !backupHtml.includes('Database & Thumbnails'), 'The backup should be named for what it holds: the database, not cover images');
    assert(backupHtml.includes('href="/api/system/info-export"') && backupHtml.includes('id="info-import-file"') && backupHtml.includes('name="info-import-mode" value="merge" checked'), 'Expected the info export link and the import file picker, merge first');
    const scheduleHtml = UI.backupScheduleForm({ settings: { enabled: false, hours: 24, keep: 7, folder: '', defaultFolder: '/d/backups', folderInUse: '/d/backups' }, intervals: [6, 12, 24, 168], maxKeep: 365 });
    assert(/<option value="24" selected>/.test(scheduleHtml) && scheduleHtml.includes('Every week') && scheduleHtml.includes('name="keep" min="1" max="365" value="7"') && !/name="enabled" value="true" checked/.test(scheduleHtml), 'Expected the schedule form with its defaults, off');
    const savedListHtml = UI.savedBackupsList([{ name: 'layerloft-backup-2026-12-15T21-03-05-123Z.zip', kind: 'backup', size: 10, infoFile: 'layerloft-backup-2026-12-15T21-03-05-123Z-info.json' }]);
    assert(savedListHtml.includes('href="/api/system/backups/layerloft-backup-2026-12-15T21-03-05-123Z.zip"') && savedListHtml.includes("App.restoreSavedBackup(") && savedListHtml.includes("App.deleteSavedBackup("), 'Expected Download, Restore and Delete for a saved backup');
    const summaryHtml = UI.infoImportSummary({ applied: false, mode: 'merge', message: 'x', summary: { matched: 1, willChange: 1, notFoundNames: ['<img src=x onerror=alert(1)>'] } });
    assert(!summaryHtml.includes('<img src=x') && summaryHtml.includes('App.applyInfoImport()'), 'The import preview should escape names and offer Import');
    assert(compCode.includes("['backup', 'Backup & Data Protection']") && appCode.includes("tab === 'backup'"), 'Expected the Backup & Data Protection settings tab');
    for (const fn of ['getBackups', 'saveBackupSettings', 'backupNow', 'restoreSavedBackup', 'deleteSavedBackup', 'infoImport']) assert(typeof API[fn] === 'function', `Expected API.${fn} in api.js`);
    assert(!appCode.includes("currentVersion: '2.0.2'"), 'The About tab still shows a hard-coded version');

    // The old GyroidVault library folder system is gone: no scan button, no scan or sync calls, no setting for it.
    const componentsCode = fs.readFileSync(path.join(ROOT_DIR, 'public/js/components.js'), 'utf8');
    for (const [name, code] of [['app.js', appCode], ['components.js', componentsCode]]) {
      assert(!/scan-btn|library\/scan|library\/sync|library_folder|USE_LIBRARY_FOLDER|run a library scan/.test(code), `${name} still has the old library folder scan or sync`);
    }
    const oldLibraryRow = UI.storageInfo({ store_path: '/s', data_dir: '/d', database_bytes: 1, old_library_path: '/srv/library', store: { models: 0, files: 0, bytes: 0 } });
    assert(oldLibraryRow.includes('/srv/library') && /never changed/.test(oldLibraryRow), 'The storage box should show the old library folder as read-only');
    const noOldLibraryRow = UI.storageInfo({ store_path: '/s', data_dir: '/d', database_bytes: 1, old_library_path: null, store: { models: 0, files: 0, bytes: 0 } });
    assert(!/Old library folder/.test(noOldLibraryRow), 'The storage box shows an old library folder that does not exist');
    const serverConfigCode = fs.readFileSync(path.join(ROOT_DIR, 'server/config.js'), 'utf8');
    assert(!/USE_LIBRARY_FOLDER|SYNC_INTERVAL/.test(serverConfigCode), 'server/config.js still reads USE_LIBRARY_FOLDER or a sync interval');
    assert(!/fs\.(mkdirSync|renameSync|rmSync|unlinkSync|rmdirSync|writeFileSync|copyFileSync|cpSync)/.test(fs.readFileSync(path.join(ROOT_DIR, 'server/routes/browse.js'), 'utf8')), 'The Folders routes must not touch the disk');

    // Forms full width (no max-width: 580px)
    const smtpHtml = UI.smtpSettingsForm({});
    assert(!smtpHtml.includes('max-width: 580px;'), 'Expected SMTP form to be full width without max-width: 580px');
    // Settings > 3D Printers: a list with an Add printer button, and the same
    // form in a pop-up for Add and Edit.
    const printersHtml = UI.printerForm(null);
    assert(!printersHtml.includes('max-width: 580px;'), 'Expected Printers form to be full width without max-width: 580px');

    // Printers: Edit (#57), bed size and an optional connection (#58).
    assert(UI.printerBedText({ bed_width: 270, bed_depth: 270, bed_height: 270 }) === '270 × 270 × 270 mm', 'Bed size text is wrong');
    assert(UI.printerBedText({ bed_width: 270, bed_depth: 270 }) === '', 'A bed size with a missing number should not be shown');
    assert(/name="url"(?![^>]*required)/.test(printersHtml), 'The Moonraker URL must be optional on the printer form');
    assert(/name="bed_width"/.test(printersHtml) && /name="bed_depth"/.test(printersHtml) && /name="bed_height"/.test(printersHtml), 'The printer form needs the bed size fields');
    assert(UI.PRINTER_PRESETS.some(p => p.name === 'Snapmaker U1' && p.bed_width === 270), 'The printer presets need the Snapmaker U1');
    // The preset list: every printer has a maker, a unique name and a whole bed size,
    // makers come A to Z with each maker's printers together, and the form groups them.
    const presetNames = new Set();
    UI.PRINTER_PRESETS.forEach(p => {
      assert(p.maker && p.name && p.name.startsWith(p.maker.split(' ')[0]), `Preset ${p.name} needs a maker its name starts with`);
      assert([p.bed_width, p.bed_depth, p.bed_height].every(v => Number.isFinite(v) && v > 0), `Preset ${p.name} needs a whole bed size`);
      assert(!presetNames.has(p.name), `Preset ${p.name} is listed twice`);
      presetNames.add(p.name);
    });
    const presetMakers = UI.PRINTER_PRESETS.map(p => p.maker).filter((m, i, all) => i === 0 || all[i - 1] !== m);
    assert(new Set(presetMakers).size === presetMakers.length, 'Each maker\'s presets must sit together');
    assert(presetMakers.join('|') === [...presetMakers].sort((a, b) => a.localeCompare(b)).join('|'), 'Preset makers must be in A to Z order');
    ['Bambu Lab P2S', 'Prusa MK4S', 'Creality K2 Plus', 'Elegoo Centauri Carbon', 'Anycubic Kobra S1', 'Flashforge Adventurer 5M', 'Flashforge Creator 5 Pro', 'Bambu Lab X1C', 'Prusa MK4']
      .forEach(n => assert(presetNames.has(n), `The printer presets need the ${n}`));
    const ad5m = UI.PRINTER_PRESETS.findIndex(p => p.name === 'Flashforge Adventurer 5M');
    assert(UI.PRINTER_PRESETS[ad5m].bed_width === 220 && UI.PRINTER_PRESETS[ad5m].bed_height === 220, 'The Adventurer 5M bed is 220 mm each way');
    assert(printersHtml.includes('<optgroup label="Flashforge">') && printersHtml.includes(`<option value="${ad5m}">Flashforge Adventurer 5M (220 × 220 × 220 mm)</option>`), 'The preset list groups printers by maker, and each option points at its preset');
    assert(/class="printer-connection-fields" hidden/.test(printersHtml), 'A new printer has no address, so its connection fields start hidden');
    assert(printersHtml.includes('App.testPrinterConnection(') && printersHtml.includes('Add printer') && printersHtml.includes('App.dismissModal()'), 'The Add form needs a Test connection button, Cancel and Add printer');
    assert(/Cancel[\s\S]*Add printer<\/button>/.test(printersHtml), 'Cancel comes before Save, as on the other forms');
    const savedPrinter = { id: '17', name: 'Bed <only>', url: '', api_key: 'secret-key', bed_width: 220, bed_depth: 220, bed_height: 250 };
    const listHtml = UI.printersList([savedPrinter]);
    assert(listHtml.includes('No network connection') && listHtml.includes('220 × 220 × 250 mm'), 'The printer list should show a printer without a URL and its bed size');
    assert(listHtml.includes('App.editPrinter(') && listHtml.includes('App.deletePrinter(') && listHtml.includes('Bed &lt;only&gt;'), 'Each printer needs Edit and Delete buttons, and its name escaped');
    assert(listHtml.includes('data-state="none"') && !listHtml.includes('secret-key'), 'A printer without an address has no live status, and the key never shows');
    assert(UI.printersList([]).includes('No printers added yet') && UI.printersList([]).includes('App.openPrinterForm()'), 'An empty list should say so and offer Add printer');
    const tabHtml = UI.printersSettingsTab([savedPrinter], { enabled: false });
    assert(/name="enable_printers" value="true"  onchange/.test(tabHtml) && /class="printers-off-note"(?! hidden)/.test(tabHtml) && tabHtml.includes('App.openPrinterForm()'), 'The tab has the on/off switch, a note when it is off, and Add printer');
    assert(!/OctoPrint/.test(tabHtml) && /Moonraker/.test(tabHtml), 'The switch should only name what LayerLoft supports');
    assert(/name="enable_printers" value="true" checked onchange/.test(UI.printersSettingsTab([], { enabled: true })) && /class="printers-off-note" hidden/.test(UI.printersSettingsTab([], { enabled: true })), 'With printers on, the switch is on and the note hidden');
    assert(!UI.uiSettingsForm({}).includes('enable_printers'), 'The printers switch moved from User Interface to the 3D Printers tab');
    const onlineHtml = UI.printersList([{ id: '30', name: 'U1', url: 'http://u1:7125' }], { isConnected: () => true });
    assert(onlineHtml.includes('data-state="online"') && UI.printersList([{ id: '31', name: 'Off', url: 'http://x:7125' }], { isConnected: () => false }).includes('data-state="offline"'), 'Rows show whether the printer is connected');
    const editHtml = UI.printerForm(savedPrinter);
    assert(/name="id" value="17"/.test(editHtml) && editHtml.includes('Save printer') && editHtml.includes('value="220"'), 'The edit form should be filled in and keep the printer id');
    assert(!editHtml.includes('secret-key') && editHtml.includes('Leave empty to keep the saved key'), 'The edit form must not show the saved API key');

    // Sidebar temperatures: one choice per printer, first nozzle (default), every nozzle or hidden.
    const selectedTemps = html => (html.match(/<select[^>]*name="sidebar_temps"[\s\S]*?<\/select>/) || [''])[0].match(/<option value="(\w+)" selected>/);
    assert(!/name="show_all_nozzles"|name="hide_temps"/.test(printersHtml), 'The two old temperature checkboxes should be gone');
    assert(selectedTemps(printersHtml) && selectedTemps(printersHtml)[1] === 'first', 'A new printer should start with the first nozzle and the bed');
    assert(selectedTemps(editHtml)[1] === 'first', 'A printer saved without a choice should show the first nozzle');
    const multiPrinter = { id: '18', name: 'U1', url: 'http://u1:7125', sidebar_temps: 'all' };
    const multiEdit = UI.printerForm(multiPrinter);
    assert(selectedTemps(multiEdit)[1] === 'all' && UI.printersList([multiPrinter]).includes('All nozzles shown'), 'The edit form and the list should show the saved "every nozzle" choice');
    assert(/class="printer-connection-fields" >/.test(multiEdit), 'A printer with an address shows its connection fields');
    const hiddenPrinter = { id: '19', name: 'Quiet', url: 'http://q:7125', sidebar_temps: 'hidden' };
    const hiddenList = UI.printersList([hiddenPrinter]);
    assert(selectedTemps(UI.printerForm(hiddenPrinter))[1] === 'hidden' && hiddenList.includes('Temperatures hidden') && !hiddenList.includes('All nozzles shown'), 'The list should say that the temperatures are hidden');
    assert(!listHtml.includes('Temperatures hidden') && !listHtml.includes('All nozzles shown'), 'A printer without the choice should show no temperature note');
    // Printers saved by 4.4.2 with its two checkboxes read as the one choice (hidden wins).
    assert(UI.printerTempsMode({ show_all_nozzles: true, hide_temps: true }) === 'hidden', 'Both old checkboxes ticked should read as hidden');
    assert(UI.printerTempsMode({ show_all_nozzles: true, hide_temps: false }) === 'all' && UI.printerTempsMode({ show_all_nozzles: false, hide_temps: false }) === 'first' && UI.printerTempsMode({}) === 'first' && UI.printerTempsMode(null) === 'first', 'The old checkboxes should read as every nozzle or the first');
    assert(UI.printerTempsMode({ sidebar_temps: 'all', hide_temps: true }) === 'all' && UI.printerTempsMode({ sidebar_temps: 'bogus', show_all_nozzles: true }) === 'all', 'A valid choice wins over the old checkboxes; a wrong one is ignored');
    assert(selectedTemps(UI.printerForm({ id: '20', name: 'Old', show_all_nozzles: true, hide_temps: true }))[1] === 'hidden', 'Editing a 4.4.2 printer with both ticked should show Hidden');
    {
      const P = require(path.join(ROOT_DIR, 'server/utils/printers.js'));
      for (const [p, mode] of [[{ show_all_nozzles: true, hide_temps: true }, 'hidden'], [{ hide_temps: 'true' }, 'hidden'], [{ show_all_nozzles: true, hide_temps: false }, 'all'], [{ show_all_nozzles: false, hide_temps: false }, 'first'], [{}, 'first'], [{ sidebar_temps: 'hidden' }, 'hidden']]) {
        assert(P.printerTempsMode(p) === mode && UI.printerTempsMode(p) === mode, `Server and page should agree: ${JSON.stringify(p)} is ${mode}`);
      }
      const old = [
        { id: '1', name: 'Both', url: 'http://a', api_key: 'k', bed_width: 270, bed_depth: 270, bed_height: 270, show_all_nozzles: true, hide_temps: true },
        { id: '2', name: 'All', url: 'http://b', show_all_nozzles: true, hide_temps: false },
        { id: '3', name: 'Neither', url: 'http://c', show_all_nozzles: false, hide_temps: false },
        { id: '4', name: 'Untouched', url: 'http://d' },
        { id: '5', name: 'New', url: 'http://e', sidebar_temps: 'all' }
      ];
      const { printers: moved, changed } = P.normalizePrinters(old);
      assert(changed, 'Old checkboxes should be moved');
      assert(JSON.stringify(moved[0]) === JSON.stringify({ id: '1', name: 'Both', url: 'http://a', api_key: 'k', bed_width: 270, bed_depth: 270, bed_height: 270, sidebar_temps: 'hidden' }), 'Both ticked becomes hidden, and everything else is kept');
      assert(moved[1].sidebar_temps === 'all' && moved[2].sidebar_temps === 'first' && !('show_all_nozzles' in moved[1]) && !('hide_temps' in moved[2]), 'The old checkboxes become the one choice');
      assert(moved[3] === old[3] && moved[4] === old[4], 'Printers already without the old checkboxes are left exactly as they are');
      assert(old[0].hide_temps === true, 'The list given is not changed in place');
      assert(P.normalizePrintersSetting(JSON.stringify([old[3], old[4]])) === null && P.normalizePrintersSetting('not json') === null && P.normalizePrintersSetting('{"a":1}') === null, 'Nothing to change, or text that is not a list, gives null');
      assert(JSON.parse(P.normalizePrintersSetting(JSON.stringify(old)))[0].sidebar_temps === 'hidden', 'The setting text is moved too');
      assert(/normalizePrintersSetting\(printersRow\.value\)/.test(fs.readFileSync(path.join(ROOT_DIR, 'server/database.js'), 'utf8')), 'LayerLoft should move the saved printers when it starts (and after a restore)');
    }
    assert(JSON.stringify(UI.printerExtruders(['heater_bed', 'extruder2', 'extruder', 'extruder10', 'extruder1', 'extruder_stepper e1', 'extruder3', 'extruder'])) === JSON.stringify(['extruder', 'extruder1', 'extruder2', 'extruder3', 'extruder10']), 'Expected the nozzle heaters in toolhead order, without steppers or repeats');
    assert(UI.printerExtruders(undefined).length === 0 && UI.printerExtruders(['heater_bed']).length === 0, 'No object list means no nozzles found');
    const oneNozzle = UI.printerTempsHtml({ extruder: 25.6, heater_bed: 24.2 }, ['extruder']);
    assert(/>N: 26°C</.test(oneNozzle) && />B: 24°C</.test(oneNozzle) && !/N1/.test(oneNozzle), 'One nozzle should read "N: 26°C B: 24°C", as before');
    const fourNozzles = UI.printerTempsHtml({ extruder: 210, extruder1: 25, extruder3: 199.6, heater_bed: 60 }, ['extruder', 'extruder1', 'extruder2', 'extruder3']);
    assert(/>N1: 210°C</.test(fourNozzles) && />N2: 25°C</.test(fourNozzles) && />N3: --°C</.test(fourNozzles) && />N4: 200°C</.test(fourNozzles) && />B: 60°C</.test(fourNozzles), 'Four nozzles should read N1 to N4, then the bed');
    assert(/>N: --°C</.test(UI.printerTempsHtml({}, [])) && />B: --°C</.test(UI.printerTempsHtml()), 'Unknown temperatures should read --°C');

    // The job line in the sidebar (#153): only while printing or paused.
    assert(UI.printerJobHtml({ state: 'standby' }) === '' && UI.printerJobHtml({ state: 'complete', filename: 'a.gcode' }) === '' && UI.printerJobHtml() === '', 'An idle printer shows no job line');
    const jobHtml = UI.printerJobHtml({ state: 'printing', filename: 'folder/Cupcake <b>.gcode', duration: 1800, sdcardProgress: 0.25 });
    assert(/Cupcake &lt;b&gt;/.test(jobHtml) && !/<b>/.test(jobHtml) && !/\.gcode</.test(jobHtml.replace(/title="[^"]*"/, '')), 'The file name is shown without its folder and ending, and escaped');
    assert(/aria-valuenow="25"/.test(jobHtml) && />25%</.test(jobHtml) && />90 min left|>1 h 30 min left</.test(jobHtml), `25% after 30 minutes means 1 h 30 min left: ${jobHtml}`);
    assert(/Paused/.test(UI.printerJobHtml({ state: 'paused', filename: 'a.gcode', sdcardProgress: 0.5, duration: 600 })), 'A paused print says Paused');
    assert(/aria-valuenow="40"/.test(UI.printerJobHtml({ state: 'printing', filename: 'a.gcode', displayProgress: 0.4, duration: 600 })), 'display_status progress is used when virtual_sdcard has none');
    assert(!/progressbar/.test(UI.printerJobHtml({ state: 'printing', filename: 'a.gcode' })), 'No progress known, no bar');
    assert(UI.printerTimeLeft(60, 0.005) === '' && UI.printerTimeLeft(0, 0.5) === '' && UI.printerTimeLeft(600, 0.5) === '10 min left' && UI.printerTimeLeft(3600, 0.5) === '1 h 0 min left', 'Time left needs some progress to guess from');

    // 5. OIDC SSO Login Form rendering (Issue #84 guard)
    const oidcLoginHtml = UI.loginForm(false, { oidc_enabled: true, oidc_button_label: 'Pocket-ID SSO' });
    assert(oidcLoginHtml.includes('href="/api/auth/oidc/login"'), 'Expected SSO button link in login form when oidc_enabled (Issue #84)');
    assert(oidcLoginHtml.includes('Pocket-ID SSO'), 'Expected custom oidc_button_label in SSO button (Issue #84)');

    const standardLoginHtml = UI.loginForm(false, { oidc_enabled: false });
    assert(!standardLoginHtml.includes('/api/auth/oidc/login'), 'SSO button must not render when oidc_enabled is false (Issue #84)');

    // 6. OIDC SSO Client Session Handling & Toggle Persistence (Issue #84 guard)
    sandbox.localStorage.removeItem('pv_user');
    sandbox.localStorage.removeItem('pv_csrf_token');
    sandbox.location.search = '?sso=1';
    API.getMe = async () => ({ id: 99, username: 'sso_user', role: 'admin', csrfToken: 'mock_csrf_99' });
    API.getPublicConfig = async () => ({ oidc_enabled: true });
    API.getCategories = async () => [];
    API.getTags = async () => [];
    API.getProjects = async () => [];
    App.route = () => {};
    await App.init();
    assert(App.currentUser && App.currentUser.username === 'sso_user', 'App.init() should establish currentUser after SSO callback (Issue #84)');
    assert(sandbox.localStorage.getItem('pv_user'), 'Expected pv_user to be persisted after SSO login (Issue #84)');
    assert(sandbox.localStorage.getItem('pv_csrf_token') === 'mock_csrf_99', 'Expected pv_csrf_token to be persisted after SSO login (Issue #84)');
    assert(!sandbox.location.search.includes('sso'), 'Expected sso query parameter to be removed after SSO init (Issue #84)');

    App.cachedSystemSettings = { oidc_enabled: 'false' };
    App.publicConfig = { oidc_enabled: false };
    API.saveSystemSettings = async (data) => Object.assign(App.cachedSystemSettings, data);
    await App.handleToggleSystemSetting('oidc_enabled', true, 'OIDC');
    assert(App.cachedSystemSettings.oidc_enabled === 'true', 'Expected cachedSystemSettings.oidc_enabled to be "true" (Issue #84)');
    assert(App.publicConfig.oidc_enabled === true, 'Expected publicConfig.oidc_enabled to be true (Issue #84)');

    // 7. Multi-line Print Tips CSS & Rendering Guard (Issue #85)
    const styleCss = fs.readFileSync(path.join(ROOT_DIR, 'public/css/style.css'), 'utf8');
    assert(styleCss.includes('.detail-tips{font-size:.875rem;color:var(--text-secondary);line-height:1.6;white-space:pre-wrap;word-break:break-word}'), 'Expected white-space: pre-wrap on .detail-tips (Issue #85)');
    const tipsRule = (styleCss.match(/\.detail-tips-box\{[^}]*\}/) || [''])[0];
    assert(tipsRule.includes('white-space:pre-wrap') && tipsRule.includes('word-break:break-word'), 'Expected white-space: pre-wrap on .detail-tips-box (Issue #85)');

    // 8. Model Versions Ordering, Banner & Card Badges (Issue #87)
    const olderModel = {
      id: 10,
      name: 'Original Widget (v1)',
      is_latest_version: false,
      latest_version: { id: 11, name: 'Upgraded Widget (v2)', created_at: '2026-11-01' },
      versions: [
        { id: 11, name: 'Upgraded Widget (v2)', created_at: '2026-11-01', file_count: 3, is_latest: true, is_newer: true }
      ]
    };
    const olderDetailHtml = UI.modelDetail(olderModel);
    assert(olderDetailHtml.includes('version-alert-banner'), 'Expected version-alert-banner when viewing an older model version (Issue #87)');
    assert(olderDetailHtml.includes('View Latest Version →'), 'Expected View Latest Version button on older model detail (Issue #87)');
    assert(olderDetailHtml.includes('LATEST'), 'Expected LATEST badge on newer version in Other Versions panel (Issue #87)');

    const cardWithVersions = UI.modelCard({
      id: 10,
      name: 'Original Widget',
      version_count: 1,
      latest_version_id: 11
    });
    assert(cardWithVersions.includes('v2'), 'Expected v2 badge on card with newer version (Issue #87)');
    assert(cardWithVersions.includes('App.handleModelCardClick(event, 11)'), 'Expected card click to navigate to latest_version_id (Issue #87)');

    // 9. 3MF Multi-Color & Object Tree in 3D Viewer (Issue #6)
    const viewerJs = fs.readFileSync(path.join(ROOT_DIR, 'public/js/viewer.js'), 'utf8');
    assert(viewerJs.includes('parts-drawer'), 'Expected 3MF parts drawer in viewer.js (Issue #6)');
    assert(viewerJs.includes('swatch-orig'), 'Expected original 3MF color swatch in viewer.js (Issue #6)');
    assert(viewerJs.includes('btn-tree'), 'Expected 3MF parts button in viewer.js (Issue #6)');

    // 10. Grid Density & Card Display Toggles
    assert(styleCss.includes('.model-grid.grid-compact'), 'Expected grid-compact CSS rules');
    assert(styleCss.includes('.model-grid.grid-large'), 'Expected grid-large CSS rules');
    assert(typeof App.setGridDensity === 'function', 'Expected App.setGridDensity function to exist');
    const uiFormHtml = UI.uiSettingsForm({});
    assert(uiFormHtml.includes('Gallery Grid Density'), 'Expected Gallery Grid Density in UI settings form');
    assert(uiFormHtml.includes('name="show_card_format_badges"'), 'Expected show_card_format_badges in UI settings');

    // 11. Backup Restore UI Guard
    const systemFormHtml = UI.systemSettingsForm({});
    assert(UI.backupSettingsForm(null).includes('Restore from Backup (.zip)'), 'Expected Restore from Backup button in the Backup & Data Protection tab');
    assert(typeof API.restoreBackup === 'function', 'Expected API.restoreBackup function in api.js');

    // 12. Toggle Switch CSS & Density Indicator
    assert(styleCss.includes('.toggle-card input[type="checkbox"]:checked + .toggle-switch'), 'Expected toggle-card checked switch CSS');
    assert(uiFormHtml.includes('density-btn-group'), 'Expected density-btn-group in UI settings form');
    assert(uiFormHtml.includes('density-btn active'), 'Expected active density-btn to indicate selected density');

    // 13. MCP Settings UI Guard
    assert(typeof UI.mcpSettingsForm === 'function', 'Expected UI.mcpSettingsForm function in components.js');
    const mcpFormHtml = UI.mcpSettingsForm();
    assert(mcpFormHtml.includes('/api/mcp/sse'), 'Expected SSE endpoint in MCP settings form');
    assert(mcpFormHtml.includes('search_models'), 'Expected search_models tool in MCP settings form');
    assert(systemFormHtml.includes('Model Context Protocol (MCP)'), 'Expected MCP callout in system settings form');
    assert(typeof API.pingMcp === 'function', 'Expected API.pingMcp in api.js');
    assert(typeof App.testMcpConnection === 'function', 'Expected App.testMcpConnection in app.js');

    // 14. Light Theme Polish & Viewer Overlay High-Contrast Guards
    assert(styleCss.includes('html[data-theme="light"] .settings-list'), 'Expected light theme settings-list override');
    assert(styleCss.includes('html[data-theme="light"] .filter-select'), 'Expected light theme filter-select override');
    assert(styleCss.includes('html[data-theme="light"] .sidebar-nav-item.active'), 'Expected light theme sidebar active item override');
    assert(styleCss.includes('.viewer-pill select'), 'Expected viewer-pill select styling');
  });

  await check('3MF project info: the model page has a hidden 3MF panel, and the info block escapes what the file says', () => {
    const model3mf = { ...mockModel, files: [...mockModel.files, { id: 12, model_id: 1, filename: 'a.3mf', original_name: 'Bao <b>bun</b>.3mf', file_type: '3mf', file_size: 2048 }] };
    const html = UI.modelDetail(model3mf, true);
    assert(html.includes('id="threemf-info-panel"') && html.includes('id="threemf-info-12"'), 'The model page has no 3MF info panel for the 3MF file');
    const panel = html.slice(html.indexOf('id="threemf-info-panel"'), html.indexOf('id="threemf-info-12"') + 200);
    assert(panel.includes('Bao &lt;b&gt;bun&lt;/b&gt;') && !panel.includes('Bao <b>bun</b>'), 'The file name is not escaped in the 3MF panel');
    assert(!UI.modelDetail(mockModel, true).includes('threemf-info-file'), 'A model without a 3MF file got a 3MF info block');
    assert(UI.threeMfInfoBlock('x.3mf', {}) === '', 'An empty 3MF info block should render nothing');
    const block = UI.threeMfInfoBlock('x.3mf', { title: 'Bao <script>alert(1)</script>', designer: '3D10', license: 'BY-SA', description: 'Line one\n• point <img src=x>', application: 'OrcaSlicer 2.4.0' });
    assert(block.includes('Bao &lt;script&gt;') && !block.includes('<script>') && !block.includes('<img'), `The info block does not escape the file's text: ${block}`);
    assert(block.includes('Designer') && block.includes('3D10') && block.includes('License') && block.includes('BY-SA') && block.includes('OrcaSlicer 2.4.0'), 'The info block is missing fields');
    assert(typeof App.loadThreeMfInfo === 'function' && typeof API.get3mfInfo === 'function', 'App.loadThreeMfInfo or API.get3mfInfo is missing');
  });

  await check('3MF project pictures: the first five show as tiles, the rest behind a button, and names are escaped', () => {
    assert(UI.threeMfPicturesBlock(12, [], 0) === '', 'No pictures should render nothing');
    const pics = Array.from({ length: 7 }, (_, i) => ({ index: i, name: i === 0 ? '<b>x</b>.png' : `p${i}.webp`, folder: 'Model Pictures', size: 1000, type: 'webp' }));
    const html = UI.threeMfPicturesBlock(12, pics, 1);
    assert((html.match(/<img /g) || []).length === 7 && html.includes('/api/files/12/3mf-pictures/6'), 'Every picture should get a tile that loads it from the 3MF');
    assert(html.includes('Show 2 more pictures') && html.includes('display:none'), 'Pictures after the fifth should wait behind a button');
    assert(html.includes('&lt;b&gt;x&lt;/b&gt;.png') && !html.includes('<b>x</b>'), 'A picture name is not escaped');
    assert(html.includes('1 picture was left out'), 'Skipped pictures are not mentioned');
    const block = UI.threeMfInfoBlock('only-pictures.3mf', {}, html);
    assert(block.includes('only-pictures.3mf') && block.includes('3mf-pictures/0'), 'A 3MF with pictures but no info should still get a block');
    assert(typeof API.get3mfPictures === 'function', 'API.get3mfPictures is missing');
  });
}

// ─── Shared helpers for tests that start their own server ───────────────────

/**
 * A port that was free a moment ago, picked by the system (#105). The tests' servers
 * no longer use fixed ports, so two copies of the tests (for example two branches
 * checked out side by side) can run at the same time.
 */
function findFreePort() {
  return new Promise((resolve, reject) => {
    const s = http.createServer();
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
    s.on('error', reject);
  });
}

/** Whether a LayerLoft child process says it is listening on this port (its own log line). */
function listensOn(logs, port) {
  return new RegExp(`LayerLoft running on http://\\S+:${port}\\b`).test(logs);
}

/**
 * Starts the real server in a child process with its own data and library folders.
 * Without a port, it picks a free one, and tries another if that one was taken in
 * the meantime. It only counts as started once this child process says it listens
 * on the port, so a test never talks to another copy's server by mistake.
 * Returns { baseUrl, port, logs(), stop(), exited }.
 */
async function startTestServer({ dataDir, libDir, port, extraEnv = {} }) {
  if (port) return startTestServerOn({ dataDir, libDir, port, extraEnv });
  let server;
  for (let attempt = 0; attempt < 3; attempt++) {
    server = await startTestServerOn({ dataDir, libDir, port: await findFreePort(), extraEnv });
    if (server.ready || !/EADDRINUSE|in use/.test(server.logs())) return server;
    await server.stop();
  }
  return server;
}

async function startTestServerOn({ dataDir, libDir, port, extraEnv = {} }) {
  const proc = spawn(process.execPath, [path.join(ROOT_DIR, 'server/index.js')], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      LIBRARY_PATH: libDir,
      NODE_ENV: 'test',
      ...extraEnv
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let logs = '';
  proc.stdout.on('data', d => { logs += d.toString(); });
  proc.stderr.on('data', d => { logs += d.toString(); });
  const exited = new Promise(resolve => proc.on('exit', code => resolve(code)));
  const baseUrl = `http://127.0.0.1:${port}`;

  const start = Date.now();
  let ready = false;
  let exitCode;
  exited.then(code => { exitCode = code; });
  while (Date.now() - start < 8000) {
    if (exitCode !== undefined) break;
    if (listensOn(logs, port)) {
      try {
        const r = await fetch(`${baseUrl}/healthz`);
        if (r.ok) { ready = true; break; }
      } catch (e) {}
    }
    await new Promise(r => setTimeout(r, 150));
  }

  const stop = async () => {
    if (exitCode === undefined) {
      proc.kill('SIGTERM');
      await Promise.race([exited, new Promise(r => setTimeout(r, 3000))]);
    }
  };
  return { baseUrl, port, ready, logs: () => logs, stop, exited, get exitCode() { return exitCode; } };
}

/** Logs in and returns { cookie, csrfToken } for use with sessionFetch. */
async function loginSession(baseUrl, username, password) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  const data = await res.json().catch(() => ({}));
  if (res.status !== 200) throw new Error(`Login as ${username} failed (${res.status}): ${JSON.stringify(data)}`);
  return { cookie: (res.headers.get('set-cookie') || '').split(';')[0], csrfToken: data.csrfToken };
}

async function sessionFetch(baseUrl, session, endpoint, { method = 'GET', body = null, raw = false } = {}) {
  const headers = {};
  if (session?.cookie) headers['Cookie'] = session.cookie;
  if (session?.csrfToken && method !== 'GET') headers['X-CSRF-Token'] = session.csrfToken;
  let payload = body;
  if (body && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${endpoint}`, { method, headers, body: payload });
  const data = raw ? Buffer.from(await res.arrayBuffer()) : await res.json().catch(() => ({}));
  return { status: res.status, data, headers: res.headers };
}

// ─── TEST SERVERS ON FREE PORTS (#105) ──────────────────────────────────────

async function runTestServerPortTests() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-ports-'));
  const dirs = name => {
    const dataDir = path.join(tmpRoot, name, 'data');
    const libDir = path.join(tmpRoot, name, 'library');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(libDir, { recursive: true });
    return { dataDir, libDir };
  };
  const servers = [];
  try {
    await check('Test servers: two can run at the same time, each on a free port of its own, so two copies of the tests don\'t clash (#105)', async () => {
      const [a, b] = await Promise.all([startTestServer(dirs('a')), startTestServer(dirs('b'))]);
      servers.push(a, b);
      assert(a.ready && b.ready, `Both servers should start. Logs:\n${a.logs()}\n${b.logs()}`);
      assert(a.port !== b.port, `The two servers should get different ports, both got ${a.port}`);
      for (const server of [a, b]) {
        const r = await fetch(`${server.baseUrl}/healthz`);
        assert(r.ok, `${server.baseUrl}/healthz answered ${r.status}`);
      }
    });

    await check('Test servers: a server whose port is already taken never counts as started, so a test can\'t talk to the other one by mistake', async () => {
      const taken = servers[0];
      const clash = await startTestServer({ ...dirs('c'), port: taken.port });
      servers.push(clash);
      assert(!clash.ready, `A server on a port another one already uses should not count as started. Logs:\n${clash.logs()}`);
    });
  } finally {
    for (const server of servers) await server.stop();
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {}
  }
}

// ─── 2. DATABASE MIGRATIONS ─────────────────────────────────────────────────

async function runMigrationTests() {
  console.log('\n\x1b[1m[2/5] Database Migrations\x1b[0m');
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  const migrationsMod = require('../server/migrations');
  const { runMigrations, getSchemaVersion, latestVersion, tableColumns, tableExists, MIGRATIONS } = migrationsMod;

  // A database shaped like an old GyroidVault release, from before most of the
  // columns that migration 1 adds existed, and before schema_migrations existed.
  function buildLegacyDb() {
    const db = new SQL.Database();
    db.run(`CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, role TEXT DEFAULT 'user', created_at DATETIME DEFAULT (datetime('now')))`);
    db.run(`CREATE TABLE system_settings (key TEXT PRIMARY KEY, value TEXT)`);
    db.run(`CREATE TABLE projects (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, description TEXT DEFAULT '', thumbnail TEXT, user_id INTEGER, created_at DATETIME DEFAULT (datetime('now')))`);
    db.run(`CREATE TABLE project_models (project_id INTEGER NOT NULL, model_id INTEGER NOT NULL, PRIMARY KEY (project_id, model_id))`);
    db.run(`CREATE TABLE categories (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, color TEXT DEFAULT '#8b5cf6', created_at DATETIME DEFAULT (datetime('now')))`);
    db.run(`CREATE TABLE tags (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, created_at DATETIME DEFAULT (datetime('now')))`);
    db.run(`CREATE TABLE materials (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, is_preset INTEGER DEFAULT 0, created_at DATETIME DEFAULT (datetime('now')))`);
    db.run(`CREATE TABLE models (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, description TEXT DEFAULT '', print_tips TEXT DEFAULT '', category_id INTEGER, thumbnail TEXT, created_at DATETIME DEFAULT (datetime('now')), updated_at DATETIME DEFAULT (datetime('now')))`);
    db.run(`CREATE TABLE model_tags (model_id INTEGER NOT NULL, tag_id INTEGER NOT NULL, PRIMARY KEY (model_id, tag_id))`);
    db.run(`CREATE TABLE files (id INTEGER PRIMARY KEY AUTOINCREMENT, model_id INTEGER NOT NULL, filename TEXT NOT NULL, original_name TEXT NOT NULL, file_type TEXT NOT NULL, file_size INTEGER DEFAULT 0, uploaded_at DATETIME DEFAULT (datetime('now')))`);
    db.run(`CREATE TABLE print_history (id INTEGER PRIMARY KEY AUTOINCREMENT, model_id INTEGER NOT NULL, printed_at DATETIME DEFAULT (datetime('now')), material_id INTEGER, successful INTEGER DEFAULT 1, notes TEXT DEFAULT '')`);

    const bcrypt = require('bcryptjs');
    db.run('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)', ['legacy_admin', bcrypt.hashSync('Password123!', 4), 'admin']);
    db.run("INSERT INTO system_settings (key, value) VALUES ('seeded_defaults', 'true')");
    db.run("INSERT INTO categories (name, color) VALUES ('Legacy Tools', '#123456')");
    db.run("INSERT INTO tags (name) VALUES ('legacy-tag')");
    db.run("INSERT INTO materials (name, is_preset) VALUES ('PLA', 1)");
    db.run("INSERT INTO models (name, description, category_id) VALUES ('Legacy Wrench', 'Made before migrations', 1)");
    db.run("INSERT INTO model_tags (model_id, tag_id) VALUES (1, 1)");
    db.run("INSERT INTO files (model_id, filename, original_name, file_type, file_size) VALUES (1, 'wrench.stl', 'wrench.stl', 'stl', 1234)");
    db.run("INSERT INTO print_history (model_id, material_id, successful, notes) VALUES (1, 1, 1, 'printed fine')");
    db.run("INSERT INTO projects (name, user_id) VALUES ('Legacy Collection', 1)");
    db.run("INSERT INTO project_models (project_id, model_id) VALUES (1, 1)");
    return db;
  }

  function count(db, sql) {
    return db.exec(sql)[0].values[0][0];
  }

  await check('Migrations: numbers are unique, start at 1 and have no gaps', () => {
    // A number another feature of the same release took on its own branch counts as
    // used (RESERVED_VERSIONS), so the release has no gap once both are merged.
    const reserved = (migrationsMod.RESERVED_VERSIONS || []).filter(v => !MIGRATIONS.some(m => m.version === v));
    const versions = [...MIGRATIONS.map(m => m.version), ...reserved].sort((a, b) => a - b);
    versions.forEach((v, i) => assert(v === i + 1, `Expected migration ${i + 1}, found ${v}`));
    MIGRATIONS.forEach(m => assert(typeof m.name === 'string' && m.name && typeof m.up === 'function', `Migration ${m.version} needs a name and an up() function`));
  });

  await check('Migrations: a pre-versioning database is upgraded to the latest version without losing data', () => {
    const db = buildLegacyDb();
    assert(getSchemaVersion(db) === 0, 'A database without schema_migrations should report version 0');
    const result = runMigrations(db);
    assert(result.from === 0 && result.to === latestVersion(), `Expected 0 -> ${latestVersion()}, got ${result.from} -> ${result.to}`);
    assert(result.applied.length === MIGRATIONS.length, `Expected all ${MIGRATIONS.length} migrations to run, ran ${result.applied.length}`);

    for (const col of ['user_id', 'parent_id', 'source_url', 'preview_file_id', 'library_path', 'custom_meta']) {
      assert(tableColumns(db, 'models').includes(col), `models.${col} missing after migration`);
    }
    for (const col of ['user_id', 'thumbnail', 'metadata', 'library_path', 'is_archive_entry', 'archive_entry_path']) {
      assert(tableColumns(db, 'files').includes(col), `files.${col} missing after migration`);
    }
    for (const col of ['email', 'password_reset_token', 'password_reset_expires', 'preferred_slicer', 'oidc_sub']) {
      assert(tableColumns(db, 'users').includes(col), `users.${col} missing after migration`);
    }
    assert(tableColumns(db, 'projects').includes('visibility'), 'projects.visibility missing after migration');

    assert(count(db, "SELECT COUNT(*) FROM models WHERE name='Legacy Wrench' AND description='Made before migrations' AND category_id=1") === 1, 'Legacy model row changed or lost');
    assert(count(db, 'SELECT COUNT(*) FROM model_tags WHERE model_id=1 AND tag_id=1') === 1, 'Legacy tag link lost');
    assert(count(db, "SELECT COUNT(*) FROM files WHERE filename='wrench.stl' AND file_size=1234") === 1, 'Legacy file row lost');
    assert(count(db, "SELECT COUNT(*) FROM print_history WHERE notes='printed fine'") === 1, 'Legacy print history lost');
    assert(count(db, "SELECT COUNT(*) FROM projects WHERE name='Legacy Collection' AND visibility='public'") === 1, 'Legacy collection lost or visibility default not applied');
    assert(count(db, "SELECT COUNT(*) FROM users WHERE username='legacy_admin'") === 1, 'Legacy user lost');
    assert(count(db, 'SELECT COUNT(*) FROM schema_migrations') === MIGRATIONS.length, 'Every applied migration should be recorded in schema_migrations');
  });

  await check('Migrations: running again on an up-to-date database changes nothing', () => {
    const db = buildLegacyDb();
    runMigrations(db);
    const before = Buffer.from(db.export());
    const again = runMigrations(db);
    assert(again.applied.length === 0, `Expected no migrations on second run, got ${again.applied.join(',')}`);
    assert(Buffer.compare(before, Buffer.from(db.export())) === 0, 'Second run should not change the database');
  });

  await check('Migrations: migration 4 removes GyroidVault\'s empty default categories and keeps the rest', () => {
    const db = buildLegacyDb();
    // GyroidVault's six seeded categories, as an older database has them
    for (const [name, color] of migrationsMod.GYROIDVAULT_DEFAULT_CATEGORIES) {
      db.run('INSERT INTO categories (name, color) VALUES (?, ?)', [name, color]);
    }
    const figurinesId = db.exec("SELECT id FROM categories WHERE name='Figurines'")[0].values[0][0];
    db.run("INSERT INTO models (name, category_id) VALUES ('Dragon', ?)", [figurinesId]); // Figurines holds a model
    db.run("UPDATE categories SET color = '#ff0000' WHERE name = 'Tools'"); // Tools was recoloured by the owner
    db.run("INSERT INTO categories (name, color) VALUES ('Miniatures & Figures', '#8b5cf6')"); // a sorting category, empty
    runMigrations(db);
    const names = db.exec('SELECT name FROM categories ORDER BY name')[0].values.map(r => r[0]);
    for (const gone of ['Functional', 'Decorative', 'Mechanical', 'Other']) {
      assert(!names.includes(gone), `Empty default category "${gone}" should be removed: ${JSON.stringify(names)}`);
    }
    for (const kept of ['Figurines', 'Tools', 'Legacy Tools', 'Miniatures & Figures']) {
      assert(names.includes(kept), `"${kept}" should be kept: ${JSON.stringify(names)}`);
    }
    assert(count(db, `SELECT COUNT(*) FROM models WHERE name='Dragon' AND category_id=${figurinesId}`) === 1, 'The Figurines model lost its category');
    assert(count(db, "SELECT COUNT(*) FROM models WHERE name='Legacy Wrench' AND category_id=1") === 1, 'Legacy model lost its category');
  });

  await check('Migrations: migration 5 clears the rendered (sideways) previews of 3MF and OBJ models and keeps every other thumbnail', () => {
    const db = buildLegacyDb();
    runMigrations(db, { migrations: MIGRATIONS.filter(m => m.version < 5) });
    const shot = 'thumbs/1765600000000-0123456789abcdef.png';
    const addModel = (name, thumbnail, files) => {
      db.run('INSERT INTO models (name, thumbnail) VALUES (?, ?)', [name, thumbnail]);
      const id = count(db, 'SELECT MAX(id) FROM models');
      for (const [filename, type] of files) db.run('INSERT INTO files (model_id, filename, original_name, file_type) VALUES (?, ?, ?, ?)', [id, filename, filename, type]);
      return id;
    };
    const mf = addModel('Rocket 3MF', shot, [['rocket.3mf', '3mf']]);
    const obj = addModel('Lamp OBJ', '1765600000000-00000000000000aa.png', [['lamp.obj', 'obj']]);
    const stl = addModel('Bracket STL', shot, [['bracket.stl', 'stl'], ['bracket.3mf', '3mf']]);
    const extracted = addModel('Slicer picture', 'thumbs/thumb_1765600000000_ab12cd.png', [['plate.3mf', '3mf']]);
    const ownImage = addModel('Own image', '1765600000000-00000000000000bb.png', [['tree.obj', 'obj'], ['1765600000000-00000000000000bb.png', 'image']]);
    const chosen = addModel('Chosen 3MF', shot, [['part.stl', 'stl'], ['part.3mf', '3mf']]);
    db.run("UPDATE models SET preview_file_id = (SELECT id FROM files WHERE filename = 'part.3mf') WHERE id = ?", [chosen]);
    runMigrations(db);
    const thumb = id => db.exec(`SELECT thumbnail FROM models WHERE id = ${id}`)[0].values[0][0];
    assert(thumb(mf) === null, `The rendered preview of a 3MF model should be cleared, got ${thumb(mf)}`);
    assert(thumb(obj) === null, `The rendered preview of an OBJ model should be cleared, got ${thumb(obj)}`);
    assert(thumb(chosen) === null, `A model shown from its 3MF (chosen preview file) should be rendered again, got ${thumb(chosen)}`);
    assert(thumb(stl) === shot, `A model shown from its STL keeps its preview, got ${thumb(stl)}`);
    assert(thumb(extracted) === 'thumbs/thumb_1765600000000_ab12cd.png', `The picture a slicer saved in a 3MF should be kept, got ${thumb(extracted)}`);
    assert(thumb(ownImage) === '1765600000000-00000000000000bb.png', `An image of the model's own files should be kept, got ${thumb(ownImage)}`);
    assert(count(db, "SELECT COUNT(*) FROM models WHERE name='Legacy Wrench'") === 1, 'The legacy model should be untouched');
  });

  await check('Migrations: migration 8 adds the AI suggestions table, keeps every model, and a deleted model takes its suggestions along', () => {
    const db = buildLegacyDb();
    runMigrations(db, { migrations: MIGRATIONS.filter(m => m.version < 8) });
    const modelsBefore = db.exec('SELECT id, name, description, category_id FROM models ORDER BY id')[0].values;
    const result = runMigrations(db);
    assert(result.applied.includes(8), `Migration 8 should run, ran ${result.applied.join(',')}`);
    assert(JSON.stringify(db.exec('SELECT id, name, description, category_id FROM models ORDER BY id')[0].values) === JSON.stringify(modelsBefore), 'Models changed during migration 8');
    for (const col of ['model_id', 'status', 'tags', 'category', 'provider', 'error', 'created_at', 'updated_at']) {
      assert(tableColumns(db, 'ai_suggestions').includes(col), `ai_suggestions.${col} missing`);
    }
    assert(count(db, 'SELECT COUNT(*) FROM ai_suggestions') === 0, 'No suggestions should exist after the migration');
    db.run('PRAGMA foreign_keys = ON');
    db.run(`INSERT INTO ai_suggestions (model_id, status, tags) VALUES (1, 'ready', '["wrench"]')`);
    assert(count(db, "SELECT COUNT(*) FROM ai_suggestions WHERE model_id = 1 AND status = 'ready'") === 1, 'A suggestion row should be stored');
    assert(count(db, "SELECT COUNT(*) FROM model_tags WHERE model_id = 1") === 1, 'Storing a suggestion must not tag the model');
    db.run('DELETE FROM models WHERE id = 1');
    assert(count(db, 'SELECT COUNT(*) FROM ai_suggestions') === 0, 'Deleting a model should delete its suggestions');
  });

  await check('Migrations: migration 12 makes the saved printers the Owner\'s own and lets the saved roles that change settings add their own printers', () => {
    const db = buildLegacyDb();
    runMigrations(db, { migrations: MIGRATIONS.filter(m => m.version < 12) });
    db.run("INSERT INTO users (username, password_hash, role) VALUES ('second_user', 'x', 'admin')");
    db.run("UPDATE users SET role = 'owner' WHERE username = 'second_user'");
    const ownerId = db.exec("SELECT id FROM users WHERE username = 'second_user'")[0].values[0][0];
    const printers = JSON.stringify([{ id: 'p1', name: 'U1', url: 'http://127.0.0.1:7125', api_key: 'k' }]);
    db.run("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('printers', ?)", [printers]);
    db.run("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('roles_list', ?)", [JSON.stringify([
      { id: 'viewer', name: 'Viewer', permissions: [] },
      { id: 'helper', name: 'Helper', permissions: ['uploadModels', 'addOwnPrinters'] },
      { id: 'site-helper', name: 'Site helper', permissions: ['manageSettings'] }
    ])]);
    const result = runMigrations(db);
    assert(result.applied.includes(12), `Migration 12 should run, ran ${result.applied.join(',')}`);
    assert(count(db, "SELECT COUNT(*) FROM system_settings WHERE key = 'printers'") === 0, 'The site-wide printers setting should be gone');
    const moved = db.exec("SELECT user_id, value FROM user_settings WHERE key = 'printers'")[0].values;
    assert(moved.length === 1 && moved[0][0] === ownerId && moved[0][1] === printers, `The printers should belong to the Owner alone: ${JSON.stringify(moved)}`);
    const roles = JSON.parse(db.exec("SELECT value FROM system_settings WHERE key = 'roles_list'")[0].values[0][0]);
    assert(JSON.stringify(roles.find(r => r.id === 'viewer').permissions) === '[]', `Only roles that change settings gain addOwnPrinters: ${JSON.stringify(roles)}`);
    assert(JSON.stringify(roles.find(r => r.id === 'site-helper').permissions) === '["manageSettings","addOwnPrinters"]', `A role that changes settings gains addOwnPrinters: ${JSON.stringify(roles)}`);
    assert(JSON.stringify(roles.find(r => r.id === 'helper').permissions) === '["uploadModels","addOwnPrinters"]', `A role that had it should not get it twice: ${JSON.stringify(roles)}`);
    db.run('PRAGMA foreign_keys = ON');
    db.run('DELETE FROM users WHERE id = ?', [ownerId]);
    assert(count(db, 'SELECT COUNT(*) FROM user_settings') === 0, 'Deleting an account should delete its own settings');
  });

  await check('Migrations: migration 12 on a database with no printers saved only adds the empty table', () => {
    const db = buildLegacyDb();
    runMigrations(db);
    assert(tableExists(db, 'user_settings'), 'user_settings missing');
    assert(count(db, 'SELECT COUNT(*) FROM user_settings') === 0, 'No settings should be made up');
  });

  await check('Migrations: migration 13 makes the saved AI providers and keys the Owner\'s own, keeps the site\'s AI settings, and lets roles that add models add their own keys', () => {
    const db = buildLegacyDb();
    runMigrations(db, { migrations: MIGRATIONS.filter(m => m.version < 13) });
    const personal = { ai_provider_order: '["groq","ollama"]', ai_ollama_url: 'http://127.0.0.1:11434', ai_ollama_enabled: 'true', ai_groq_api_key: 'gsk_OWNER_KEY', ai_groq_model: 'm', ai_groq_text_model: 't' };
    const site = { ai_suggest_new_uploads: 'true', ai_prompt_tags: 'My rule', ai_prompt_extra: 'More', ai_rate_limit: '5' };
    for (const [k, v] of Object.entries({ ...personal, ...site })) db.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [k, v]);
    db.run("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('roles_list', ?)", [JSON.stringify([
      { id: 'viewer', name: 'Viewer', permissions: ['addOwnPrinters'] },
      { id: 'helper', name: 'Helper', permissions: ['upload', 'addOwnPrinters'] }
    ])]);
    runMigrations(db);
    const owner = db.exec("SELECT id FROM users ORDER BY id LIMIT 1")[0].values[0][0];
    const moved = Object.fromEntries(db.exec('SELECT key, value FROM user_settings WHERE user_id = ' + owner)[0].values);
    for (const [k, v] of Object.entries(personal)) {
      assert(moved[k] === v, `${k} should be the Owner's own: ${JSON.stringify(moved)}`);
      assert(count(db, `SELECT COUNT(*) FROM system_settings WHERE key = '${k}'`) === 0, `${k} should leave the site's settings`);
    }
    for (const [k, v] of Object.entries(site)) {
      assert(count(db, `SELECT COUNT(*) FROM system_settings WHERE key = '${k}' AND value = '${v}'`) === 1 && !(k in moved), `${k} should stay the site's`);
    }
    const roles = JSON.parse(db.exec("SELECT value FROM system_settings WHERE key = 'roles_list'")[0].values[0][0]);
    assert(JSON.stringify(roles.find(r => r.id === 'viewer').permissions) === '["addOwnPrinters"]', `A role that can't add models doesn't get its own keys: ${JSON.stringify(roles)}`);
    assert(JSON.stringify(roles.find(r => r.id === 'helper').permissions) === '["upload","addOwnPrinters","addOwnKeys"]', `A role that adds models gets its own keys: ${JSON.stringify(roles)}`);
  });

  await check('Migrations: a failing migration is rolled back, recorded nowhere, and stops later ones', () => {
    const db = buildLegacyDb();
    runMigrations(db);
    const base = latestVersion();
    let laterRan = false;
    const broken = [
      ...MIGRATIONS,
      { version: base + 1, name: 'test-adds-column-then-fails', up(d) { d.run('ALTER TABLE models ADD COLUMN test_col TEXT'); d.run('INSERT INTO no_such_table VALUES (1)'); } },
      { version: base + 2, name: 'test-should-not-run', up() { laterRan = true; } }
    ];
    let threw = null;
    try { runMigrations(db, { migrations: broken }); } catch (e) { threw = e; }
    assert(threw && /rolled back/.test(threw.message), `Expected a rolled-back error, got ${threw && threw.message}`);
    assert(!tableColumns(db, 'models').includes('test_col'), 'Column added by the failed migration should have been rolled back');
    assert(getSchemaVersion(db) === base, `Schema version should stay at ${base}, got ${getSchemaVersion(db)}`);
    assert(!laterRan, 'Migrations after the failed one must not run');
    assert(count(db, "SELECT COUNT(*) FROM models WHERE name='Legacy Wrench'") === 1, 'Data should be untouched after a failed migration');
  });

  await check('Migrations: a database from a newer LayerLoft is refused instead of being used', () => {
    const db = buildLegacyDb();
    runMigrations(db);
    db.run('INSERT INTO schema_migrations (version, name) VALUES (?, ?)', [latestVersion() + 5, 'from-the-future']);
    let threw = null;
    try { runMigrations(db); } catch (e) { threw = e; }
    assert(threw && /newer LayerLoft/.test(threw.message), `Expected a newer-version error, got ${threw && threw.message}`);
  });

  await check('Migrations: the real server upgrades an old database file on start, keeps a backup, and serves the old data', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-migrate-'));
    const dataDir = path.join(tmpRoot, 'data');
    const libDir = path.join(tmpRoot, 'library');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(libDir, { recursive: true });
    const legacyBytes = Buffer.from(buildLegacyDb().export());
    fs.writeFileSync(path.join(dataDir, 'layerloft.db'), legacyBytes);

    const server = await startTestServer({ dataDir, libDir });
    try {
      assert(server.ready, `Server did not start on the legacy database. Logs:\n${server.logs()}`);
      const session = await loginSession(server.baseUrl, 'legacy_admin', 'Password123!');
      const list = await sessionFetch(server.baseUrl, session, '/api/models');
      const wrench = (list.data.models || []).find(m => m.name === 'Legacy Wrench');
      assert(wrench, `Legacy model missing from /api/models: ${JSON.stringify(list.data).slice(0, 300)}`);
      assert(wrench.category_name === 'Legacy Tools', `Expected category "Legacy Tools", got ${wrench.category_name}`);
      assert(wrench.tags.some(t => t.name === 'legacy-tag'), 'Legacy tag missing');
      assert(wrench.print_count === 1, `Expected print_count=1, got ${wrench.print_count}`);
      // The first account was the master admin (an admin with ID 1); it is now the Owner.
      const me = await sessionFetch(server.baseUrl, session, '/api/auth/me');
      assert(me.data.role === 'owner', `The first account should become the Owner, got ${JSON.stringify(me.data)}`);
    } finally {
      await server.stop();
    }

    const backups = fs.readdirSync(dataDir).filter(f => f.startsWith('layerloft.db.before-migration-v0-to-v'));
    assert(backups.length === 1, `Expected one pre-migration backup, found ${JSON.stringify(fs.readdirSync(dataDir))}`);
    assert(Buffer.compare(fs.readFileSync(path.join(dataDir, backups[0])), legacyBytes) === 0, 'Backup should be the untouched original database');

    const upgraded = new SQL.Database(fs.readFileSync(path.join(dataDir, 'layerloft.db')));
    assert(getSchemaVersion(upgraded) === latestVersion(), `Saved database should be at version ${latestVersion()}, got ${getSchemaVersion(upgraded)}`);

    assert(upgraded.exec("SELECT role FROM users WHERE username = 'legacy_admin'")[0].values[0][0] === 'owner', 'The saved first account should be the Owner');

    // Only the first account can be the Owner: one made the Owner by hand goes back
    // to Admin on the next start, and the first account stays the Owner.
    upgraded.run("UPDATE users SET role = 'admin' WHERE username = 'legacy_admin'");
    upgraded.run("INSERT INTO users (username, email, password_hash, role) VALUES ('hand_owner', 'hand@test.local', 'x', 'owner')");
    fs.writeFileSync(path.join(dataDir, 'layerloft.db'), Buffer.from(upgraded.export()));

    // Starting again must not run migrations or make another backup
    const server2 = await startTestServer({ dataDir, libDir });
    try {
      assert(server2.ready, `Server did not restart. Logs:\n${server2.logs()}`);
      assert(!/Applying database migration/.test(server2.logs()), 'No migrations should run on the second start');
    } finally {
      await server2.stop();
    }
    assert(fs.readdirSync(dataDir).filter(f => f.includes('before-migration')).length === 1, 'Second start should not make another backup');
    const roles = Object.fromEntries(new SQL.Database(fs.readFileSync(path.join(dataDir, 'layerloft.db'))).exec('SELECT username, role FROM users')[0].values);
    assert(roles.legacy_admin === 'owner' && roles.hand_owner === 'admin', `Only the first account should be the Owner: ${JSON.stringify(roles)}`);
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  await check('Migrations: the server refuses to start on a database from a newer LayerLoft and leaves the file alone', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-newer-'));
    const dataDir = path.join(tmpRoot, 'data');
    const libDir = path.join(tmpRoot, 'library');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(libDir, { recursive: true });
    const db = buildLegacyDb();
    runMigrations(db);
    db.run('INSERT INTO schema_migrations (version, name) VALUES (?, ?)', [latestVersion() + 1, 'from-the-future']);
    const bytes = Buffer.from(db.export());
    fs.writeFileSync(path.join(dataDir, 'layerloft.db'), bytes);

    const server = await startTestServer({ dataDir, libDir });
    try {
      assert(!server.ready, 'Server should not start on a database from a newer version');
      const code = await Promise.race([server.exited, new Promise(r => setTimeout(() => r('timeout'), 5000))]);
      assert(code === 1, `Expected exit code 1, got ${code}. Logs:\n${server.logs()}`);
    } finally {
      await server.stop();
    }
    assert(Buffer.compare(fs.readFileSync(path.join(dataDir, 'layerloft.db')), bytes) === 0, 'Database file must be left unchanged');
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });
}

// ─── 3. HASH LIBRARY (store, import, sorting, browse, rebuild) ───────────────

// Tiny fixtures, made in code. Each STL gets its own content, so its own hash.
function makeStl(label, size = 1) {
  return `solid ${label}\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex ${size} 0 0\nvertex 0 ${size} 0\nendloop\nendfacet\nendsolid ${label}\n`;
}
// A valid 1x1 PNG.
const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
/**
 * A very small XML DOM for running the 3MFLoader in Node: elements with
 * nodeName, attributes, getAttribute, querySelector(All) by tag name (with
 * descendant "a b" selectors) and textContent. Only what the loader uses.
 */
class MiniXmlParser {
  parseFromString(text) {
    const makeEl = (name, attrs, parent) => ({
      nodeName: name, attributes: attrs, children: [], parentNode: parent, text: '',
      getAttribute(n) { const a = this.attributes.find(x => x.name === n); return a ? a.value : null; },
      get textContent() { return this.text + this.children.map(c => c.textContent).join(''); },
      querySelectorAll(sel) {
        const steps = sel.trim().split(/\s+/);
        let found = [this];
        for (const step of steps) {
          const next = [];
          for (const root of found) {
            const walk = (el) => { for (const c of el.children) { if (c.nodeName === step && !next.includes(c)) next.push(c); walk(c); } };
            walk(root);
          }
          found = next;
        }
        return found;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    });
    const doc = makeEl('#document', [], null);
    let current = doc;
    const re = /<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
    let m;
    while ((m = re.exec(text))) {
      if (m[1]) { current = current.parentNode || doc; continue; }
      if (m[2]) {
        const attrs = [];
        const ar = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
        let a;
        while ((a = ar.exec(m[3] || ''))) attrs.push({ name: a[1], value: (a[3] !== undefined ? a[3] : a[4]).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') });
        const el = makeEl(m[2], attrs, current);
        current.children.push(el);
        if (!m[4]) current = el;
        continue;
      }
      if (m[5] && current !== doc) current.text += m[5];
    }
    doc.documentElement = doc.children[0];
    return doc;
  }
}
function make3mf(label) {
  const zip = new AdmZip();
  zip.addFile('[Content_Types].xml', Buffer.from('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'));
  zip.addFile('3D/3dmodel.model', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Title">${label}</metadata><resources><object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object></resources><build><item objectid="1"/></build></model>`));
  zip.addFile('Metadata/thumbnail.png', TINY_PNG);
  return zip.toBuffer();
}
function makeZip(entries) {
  const zip = new AdmZip();
  for (const [name, content] of Object.entries(entries)) zip.addFile(name, Buffer.isBuffer(content) ? content : Buffer.from(content));
  return zip.toBuffer();
}
function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}
/** Every file below a folder, with its size and hash, to prove a folder was left alone. */
function snapshotTree(dir) {
  const out = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { out[path.relative(dir, p) + '/'] = 'dir'; walk(p); }
      else { const b = fs.readFileSync(p); out[path.relative(dir, p)] = `${b.length}:${sha256(b)}:${fs.statSync(p).mtimeMs}`; }
    }
  };
  walk(dir);
  return out;
}

async function runHashLibraryTests() {
  console.log('\n\x1b[1m[3/5] Hash Library (store, import, sorting, folders, rebuild)\x1b[0m');

  await check('Sorting rules: the shipped rules match names by whole words, plurals, phrases and camelCase, nearest name first', () => {
    const sorting = require('../server/utils/sorting');
    const compiled = sorting.compileRules(JSON.parse(fs.readFileSync(sorting.DEFAULT_RULES_PATH, 'utf8')));
    const c = (name, mainFile, folders) => sorting.classify({ name, mainFile, folders }, compiled);
    const cases = [
      [c('Gridfinity 2x3 Bins'), 'Organization & Storage', ['gridfinity', 'storage']],
      [c('Raspberry Pi 4 Case'), 'Electronics & Enclosures', ['electronics']],
      [c('Ender3FanDuct'), '3D Printer Parts & Upgrades', ['printer-parts']],
      [c('Articulated Dragon - print in place'), 'Toys & Fun', ['articulated', 'print-in-place', 'toy']],
      [c('part_07', 'part_07.stl', ['Board Games', 'Catan Expansion']), 'Tabletop Games & Dice', ['tabletop']],
      [c('Minimal Shape'), 'Unsorted', []],
      [c('Traffic Cone', 'traffic-cone.stl', ['Road Things']), 'Unsorted', []]
    ];
    for (const [got, cat, tags] of cases) {
      assert(got.category === cat, `Expected ${cat}, got ${JSON.stringify(got)}`);
      assert(JSON.stringify(got.tags) === JSON.stringify(tags), `Expected tags ${tags.join(',')}, got ${JSON.stringify(got)}`);
    }
    assert(!c('Minimal Shape').matched && c('Benchy').matched, 'matched flag is wrong');
    // The model's own name wins over its folders.
    assert(c('Dice Tower', 'tower.stl', ['Miniatures']).category === 'Tabletop Games & Dice', 'Folder name won over the model name');
    // A folder decides when the name says nothing.
    assert(c('thing_v2', 'thing_v2.stl', ['Miniatures', 'Elves']).category === 'Miniatures & Figures', 'Folder name was not used');
  });

  await check('Sorting rules: a broken rule is reported with its number instead of being used', () => {
    const sorting = require('../server/utils/sorting');
    let msg = '';
    try { sorting.compileRules({ rules: [{ category: 'A', keywords: ['a'] }, { category: 'B' }] }); } catch (e) { msg = e.message; }
    assert(/Rule 2 \(B\) has no "keywords"/.test(msg), `Unexpected error: ${msg}`);
    const custom = sorting.compileRules({ unsortedCategory: 'Inbox', rules: [{ category: 'Cones', tags: ['Road'], keywords: ['traffic cone'] }] });
    const r = sorting.classify({ name: 'Big TrafficCones' }, custom);
    assert(r.category === 'Cones' && r.tags[0] === 'road', `Custom rule did not match: ${JSON.stringify(r)}`);
    assert(sorting.classify({ name: 'Shoe' }, custom).category === 'Inbox', 'Custom unsorted category not used');
  });

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-store-'));
  const dataDir = path.join(tmpRoot, 'data');
  const libDir = path.join(tmpRoot, 'library');
  // The store sits inside the old library folder here on purpose: LayerLoft must keep
  // telling its own store apart from folders it may only read.
  const storeDir = path.join(libDir, 'store');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(libDir, { recursive: true });
  // One port for the whole suite: the tests restart the server and keep using `base`.
  const port = await findFreePort();
  const env = { STORE_PATH: storeDir };
  let server = await startTestServer({ dataDir, libDir, port, extraEnv: env });
  const base = server.baseUrl;
  let session;
  const api = (endpoint, opts) => sessionFetch(base, session, endpoint, opts);
  const importFiles = async (files, fields = {}) => {
    const form = new FormData();
    const paths = [];
    for (const [relPath, content] of files) {
      form.append('files', new Blob([content]), path.basename(relPath));
      paths.push(relPath);
    }
    form.append('paths', JSON.stringify(paths));
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    return api('/api/store/import', { method: 'POST', body: form });
  };
  const hashDir = hash => path.join(storeDir, hash.slice(0, 2), hash);
  const listModels = async () => (await api('/api/models?limit=500')).data.models || [];

  try {
    await check('Hash store: the server starts with a separate store folder', async () => {
      assert(server.ready, `Server did not start. Logs:\n${server.logs()}`);
      const reg = await fetch(`${base}/api/auth/register`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'storeadmin', password: 'Password123!', email: 'store@example.com' })
      });
      assert(reg.status === 201 || reg.status === 200, `Register failed: ${reg.status}`);
      session = await loginSession(base, 'storeadmin', 'Password123!');
      assert(fs.existsSync(storeDir), 'Store folder was not created');
    });

    const coneStl = makeStl('cone', 3);
    const coneHash = sha256(coneStl);
    let coneId;

    await check('Hash store: an import copies all files into one folder named by the SHA-256 of the main file, with meta.json', async () => {
      const res = await importFiles([
        ['Cone/cone.stl', coneStl],
        ['Cone/cone.png', TINY_PNG],
        ['Cone/parts/cone_base.stl', makeStl('cone-base', 4)],
        ['Cone/notes.txt', 'print with 3 walls']
      ], { name: 'Traffic Cone', category: 'Road Things', tags: 'cones,orange' });
      assert(res.status === 201, `Expected 201, got ${res.status}: ${JSON.stringify(res.data)}`);
      assert(res.data.status === 'imported', `Expected status imported, got ${res.data.status}`);
      assert(res.data.hash === coneHash, `Expected hash of cone.stl ${coneHash}, got ${res.data.hash}`);
      coneId = res.data.model_id;

      const dir = hashDir(coneHash);
      assert(fs.existsSync(path.join(dir, 'meta.json')), `No meta.json in ${dir}`);
      assert(fs.readFileSync(path.join(dir, 'files/Cone/cone.stl')).equals(Buffer.from(coneStl)), 'Main file was not copied byte for byte');
      assert(fs.existsSync(path.join(dir, 'files/Cone/parts/cone_base.stl')), 'Subfolder structure was not kept');
      assert(fs.existsSync(path.join(dir, 'files/Cone/notes.txt')), 'Extra file was not stored');
      assert(!fs.existsSync(path.join(storeDir, '.staging')) || fs.readdirSync(path.join(storeDir, '.staging')).length === 0, 'Staging folder was left behind');

      const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
      assert(meta.hash === coneHash && meta.name === 'Traffic Cone', `meta.json hash/name wrong: ${JSON.stringify(meta)}`);
      assert(meta.mainFile === 'files/Cone/cone.stl', `Expected main file files/Cone/cone.stl, got ${meta.mainFile}`);
      assert(meta.category === 'Road Things', `meta.json category: ${meta.category}`);
      assert(JSON.stringify(meta.tags) === JSON.stringify(['cones', 'orange']), `meta.json tags: ${JSON.stringify(meta.tags)}`);
      assert(meta.thumbnail === 'files/Cone/cone.png', `Expected the companion image as thumbnail, got ${meta.thumbnail}`);
      assert(meta.files.length === 4, `Expected 4 files in meta.json, got ${meta.files.length}`);
      const mainEntry = meta.files.find(f => f.path === 'files/Cone/cone.stl');
      assert(mainEntry && mainEntry.sha256 === coneHash && mainEntry.size === coneStl.length, 'Main file entry in meta.json is wrong');

      const detail = await api(`/api/models/${coneId}`);
      assert(detail.data.content_hash === coneHash, 'Database does not map the model to its hash');
      assert(detail.data.category_name === 'Road Things', `Category not mapped: ${detail.data.category_name}`);
      assert((detail.data.tags || []).map(t => t.name).sort().join(',') === 'cones,orange', 'Tags not mapped');
      assert(detail.data.files.length === 4, `Expected 4 files in the database, got ${detail.data.files.length}`);
      assert(detail.data.thumbnail_url && detail.data.thumbnail_url.startsWith('/store-files/'), `Thumbnail URL should point at the store, got ${detail.data.thumbnail_url}`);
      const thumbRes = await fetch(base + detail.data.thumbnail_url, { headers: { Cookie: session.cookie } });
      assert(thumbRes.status === 200, `Thumbnail not served: ${thumbRes.status}`);
    });

    await check('Hash store: importing the same main file again makes no duplicate, under any name and with any extra files', async () => {
      const before = (await listModels()).length;
      const again = await importFiles([['cone.stl', coneStl]], { name: 'Traffic Cone' });
      assert(again.status === 200 && again.data.status === 'duplicate' && again.data.model_id === coneId, `Expected duplicate of ${coneId}: ${JSON.stringify(again.data)}`);
      const renamed = await importFiles([['other/name.stl', coneStl], ['other/extra.png', TINY_PNG]], { name: 'Some Other Name' });
      assert(renamed.data.status === 'duplicate' && renamed.data.model_id === coneId, `Expected duplicate under another name: ${JSON.stringify(renamed.data)}`);
      assert((await listModels()).length === before, 'A duplicate import added a model');
      const folders = fs.readdirSync(path.join(storeDir, coneHash.slice(0, 2)));
      assert(folders.length === 1, `Expected one hash folder, found ${folders.join(', ')}`);
    });

    await check('Storage page: /api/system/storage shows the STORE_PATH in use and counts its models, files and bytes, for admins only', async () => {
      const res = await api('/api/system/storage');
      assert(res.status === 200, `Storage info failed: ${res.status} ${JSON.stringify(res.data)}`);
      assert(res.data.store_path === path.resolve(storeDir), `store_path should be the STORE_PATH in use, got ${res.data.store_path}`);
      assert(res.data.data_dir === path.resolve(dataDir), `data_dir is wrong: ${res.data.data_dir}`);
      assert(res.data.old_library_path === path.resolve(libDir) && !('library_folder' in res.data), `Old library folder info is wrong: ${JSON.stringify(res.data)}`);
      const files = Object.entries(snapshotTree(storeDir)).filter(([k]) => !k.endsWith('/'));
      const bytes = files.reduce((n, [, v]) => n + Number(v.split(':')[0]), 0);
      const metas = files.filter(([k]) => /^[0-9a-f]{2}\/[0-9a-f]{64}\/meta\.json$/.test(k.split(path.sep).join('/'))).length;
      assert(metas > 0, 'The test store has no models yet');
      assert(res.data.store.models === metas, `Expected ${metas} models, got ${res.data.store.models}`);
      assert(res.data.store.files === files.length && res.data.store.bytes === bytes, `Expected ${files.length} files and ${bytes} bytes, got ${JSON.stringify(res.data.store)}`);
      assert(res.data.database_bytes > 0, 'database_bytes should be the size of the database file');
      const anon = await fetch(`${base}/api/system/storage`);
      assert(anon.status === 401, `Anonymous callers should be refused, got ${anon.status}`);
    });

    await check('Hash store: the main file is chosen by format, then folder depth, then name, so the same files always give the same hash', async () => {
      const gcode = '; generated by test\nG28\n';
      const stlDeep = makeStl('deep', 5);
      const stlTopB = makeStl('top-b', 6);
      const stlTopA = makeStl('top-a', 7);
      const res = await importFiles([
        ['Bracket/print.gcode', gcode],
        ['Bracket/sub/deep.stl', stlDeep],
        ['Bracket/b.stl', stlTopB],
        ['Bracket/a.stl', stlTopA]
      ], { name: 'Bracket' });
      assert(res.data.status === 'imported', JSON.stringify(res.data));
      assert(res.data.hash === sha256(stlTopA), 'Expected a.stl (STL, top level, first by name) to be the main file');
      const gcodeOnly = await importFiles([['Only/print.gcode', '; only gcode\nG28\n']], { name: 'Gcode only' });
      assert(gcodeOnly.data.status === 'imported' && gcodeOnly.data.hash === sha256('; only gcode\nG28\n'), 'A G-code file alone should be its own main file');
      const noModel = await importFiles([['readme.txt', 'nothing to print']], { name: 'No model' });
      assert(noModel.status === 400, `Expected 400 for files without any model, got ${noModel.status}`);
    });

    await check('Hash store: a 3MF gets its thumbnail in thumbs/, and the files inside a ZIP are listed', async () => {
      const mf = make3mf('gear');
      const r3 = await importFiles([['gear.3mf', mf]], { name: 'Gear' });
      assert(r3.data.status === 'imported', JSON.stringify(r3.data));
      const meta = JSON.parse(fs.readFileSync(path.join(hashDir(r3.data.hash), 'meta.json'), 'utf8'));
      assert(meta.thumbnail && meta.thumbnail.startsWith('thumbs/') && fs.existsSync(path.join(hashDir(r3.data.hash), meta.thumbnail)), `Expected a 3MF thumbnail in thumbs/, got ${meta.thumbnail}`);

      const zipBuf = makeZip({ 'clip.stl': makeStl('clip-in-zip', 2), 'clip.png': TINY_PNG });
      const rz = await importFiles([['clip-pack.zip', zipBuf]], { name: 'Clip pack' });
      assert(rz.data.status === 'imported' && rz.data.hash === sha256(zipBuf), JSON.stringify(rz.data));
      const detail = await api(`/api/models/${rz.data.model_id}`);
      const entry = detail.data.files.find(f => f.is_archive_entry === 1 && f.filename === 'clip.stl');
      assert(entry, `Expected the STL inside the ZIP to be listed: ${JSON.stringify(detail.data.files.map(f => f.original_name))}`);
      const streamed = await fetch(`${base}/api/files/${entry.id}/stream`, { headers: { Cookie: session.cookie } });
      assert(streamed.status === 200 && (await streamed.text()).includes('solid clip-in-zip'), 'STL inside a stored ZIP could not be streamed');
    });

    await check('Hash store: a picture inside a ZIP (thumbnail.png first) becomes the cover when the model has no other picture, and a loose picture still wins', async () => {
      const PNG_B = Buffer.concat([TINY_PNG, Buffer.from('photo')]);
      const zipBuf = makeZip({
        'parts/bracket.stl': makeStl('bracket-in-zip', 6),
        'images/photo.png': PNG_B,
        'thumbnail.png': TINY_PNG,
        '__MACOSX/._thumbnail.png': 'junk',
        '.hidden/cover.png': PNG_B
      });
      const rz = await importFiles([['bracket-pack.zip', zipBuf]], { name: 'Bracket pack' });
      assert(rz.data.status === 'imported', JSON.stringify(rz.data));
      const dir = hashDir(rz.data.hash);
      const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
      assert(meta.thumbnail === 'thumbs/zip-thumbnail.png', `Expected thumbs/zip-thumbnail.png, got ${meta.thumbnail}`);
      assert(fs.readFileSync(path.join(dir, meta.thumbnail)).equals(TINY_PNG), 'The cover is not the thumbnail.png from inside the ZIP');
      const zipEntry = (meta.files || []).find(f => f.type === 'zip');
      assert(zipEntry && fs.readFileSync(path.join(dir, zipEntry.path)).equals(zipBuf), 'The ZIP itself must stay unchanged');
      const card = (await listModels()).find(m => m.id === rz.data.model_id);
      assert(card && card.thumbnail, 'The model card has no cover picture');
      const pic = await fetch(base + card.thumbnail, { headers: { Cookie: session.cookie } });
      assert(pic.status === 200 && Buffer.from(await pic.arrayBuffer()).equals(TINY_PNG), `The card cover URL did not serve the picture (${pic.status})`);

      const noCoverName = await importFiles([['knob-pack.zip', makeZip({ 'knob.stl': makeStl('knob-in-zip', 7), 'renders/zz-side.png': PNG_B, 'aa-front.png': TINY_PNG })]], { name: 'Knob pack' });
      const knobMeta = JSON.parse(fs.readFileSync(path.join(hashDir(noCoverName.data.hash), 'meta.json'), 'utf8'));
      assert(knobMeta.thumbnail === 'thumbs/zip-aa-front.png', `Without a cover-like name the picture nearest the top should win, got ${knobMeta.thumbnail}`);

      const withLoose = await importFiles([['Latch/latch.zip', makeZip({ 'latch.stl': makeStl('latch-in-zip', 8), 'thumbnail.png': PNG_B })], ['Latch/latch.png', TINY_PNG]], { name: 'Latch' });
      assert(withLoose.data.status === 'imported', JSON.stringify(withLoose.data));
      const latchMeta = JSON.parse(fs.readFileSync(path.join(hashDir(withLoose.data.hash), 'meta.json'), 'utf8'));
      assert(latchMeta.thumbnail && latchMeta.thumbnail.startsWith('files/'), `A loose picture beside the ZIP should stay the cover, got ${latchMeta.thumbnail}`);

      const noPics = await importFiles([['plain-pack.zip', makeZip({ 'plain.stl': makeStl('plain-in-zip', 9) })]], { name: 'Plain pack' });
      const plainMeta = JSON.parse(fs.readFileSync(path.join(hashDir(noPics.data.hash), 'meta.json'), 'utf8'));
      assert(!plainMeta.thumbnail, `A ZIP without pictures should give no cover, got ${plainMeta.thumbnail}`);
    });

    await check('Models grid: a model whose STL is inside a ZIP gets a preview URL that streams it', async () => {
      const zipBuf = makeZip({ 'hook.stl': makeStl('hook-in-zip', 3) });
      const rz = await importFiles([['hook-pack.zip', zipBuf]], { name: 'Hook pack' });
      assert(rz.data.status === 'imported', JSON.stringify(rz.data));
      const entry = (await api(`/api/models/${rz.data.model_id}`)).data.files.find(f => f.is_archive_entry === 1 && f.filename === 'hook.stl');
      assert(entry, 'The STL inside the ZIP is not listed');
      const card = (await listModels()).find(m => m.id === rz.data.model_id);
      assert(card && card.stl_file === `/api/files/${entry.id}/stream`, `Expected the grid preview URL /api/files/${entry.id}/stream, got ${card && card.stl_file}`);
      const res = await fetch(base + card.stl_file, { headers: { Cookie: session.cookie } });
      assert(res.status === 200 && (await res.text()).includes('solid hook-in-zip'), `Grid preview URL did not stream the STL (${res.status})`);
    });

    await check('Models grid: a model whose 3MF is inside a ZIP gets its preview URL and the file type 3mf, so the card uses the 3MF loader', async () => {
      const zipBuf = makeZip({ 'cone_print.3mf': make3mf('cone-in-zip'), 'thumbnail.png': TINY_PNG });
      const rz = await importFiles([['cone-parts.zip', zipBuf]], { name: 'Cone parts' });
      assert(rz.data.status === 'imported', JSON.stringify(rz.data));
      const entry = (await api(`/api/models/${rz.data.model_id}`)).data.files.find(f => f.is_archive_entry === 1 && f.filename === 'cone_print.3mf');
      assert(entry, 'The 3MF inside the ZIP is not listed');
      const card = (await listModels()).find(m => m.id === rz.data.model_id);
      assert(card && card.stl_file === `/api/files/${entry.id}/stream`, `Expected the grid preview URL /api/files/${entry.id}/stream, got ${card && card.stl_file}`);
      assert(card.stl_file_type === '3mf', `Expected stl_file_type 3mf for the grid card, got ${card.stl_file_type}`);
      const res = await fetch(base + card.stl_file, { headers: { Cookie: session.cookie } });
      const body = Buffer.from(await res.arrayBuffer());
      assert(res.status === 200 && body.slice(0, 2).toString() === 'PK', `Grid preview URL did not stream the 3MF (${res.status})`);

      const stlZip = await importFiles([['peg-pack.zip', makeZip({ 'peg.stl': makeStl('peg-in-zip', 4) })]], { name: 'Peg pack' });
      assert(stlZip.data.status === 'imported', JSON.stringify(stlZip.data));
      const stlCard = (await listModels()).find(m => m.id === stlZip.data.model_id);
      assert(stlCard && stlCard.stl_file_type === 'stl', `Expected stl_file_type stl for an STL inside a ZIP, got ${stlCard && stlCard.stl_file_type}`);
    });

    await check('Models grid: a model with only an OBJ, loose or inside a ZIP, gets its preview URL and the file type obj; an STL still comes first unless the OBJ is the chosen preview', async () => {
      const objText = label => `# ${label}\nmtllib ${label}.mtl\nv 0 0 0\nv 4 0 0\nv 0 4 0\nv 0 0 6\nusemtl red\nf 1 2 3\nf 1 2 4\nf 1 3 4\nf 2 3 4\n`;
      const loose = await importFiles([['Obj Cone/cone.obj', objText('obj-cone')]], { name: 'OBJ cone' });
      assert(loose.data.status === 'imported', JSON.stringify(loose.data));
      const looseCard = (await listModels()).find(m => m.id === loose.data.model_id);
      assert(looseCard && looseCard.stl_file && looseCard.stl_file_type === 'obj', `Expected an OBJ preview on the card, got ${looseCard && looseCard.stl_file} (${looseCard && looseCard.stl_file_type})`);
      const looseRes = await fetch(base + looseCard.stl_file, { headers: { Cookie: session.cookie } });
      assert(looseRes.status === 200 && (await looseRes.text()).includes('# obj-cone'), `Grid preview URL did not serve the OBJ (${looseRes.status})`);

      const zipped = await importFiles([['obj-pack.zip', makeZip({ 'parts/barrel.obj': objText('obj-barrel'), 'readme.txt': 'barrel' })]], { name: 'OBJ pack' });
      assert(zipped.data.status === 'imported', JSON.stringify(zipped.data));
      const entry = (await api(`/api/models/${zipped.data.model_id}`)).data.files.find(f => f.is_archive_entry === 1 && f.filename === 'barrel.obj');
      assert(entry && entry.file_type === 'obj', 'The OBJ inside the ZIP is not listed as an OBJ');
      const zipCard = (await listModels()).find(m => m.id === zipped.data.model_id);
      assert(zipCard && zipCard.stl_file === `/api/files/${entry.id}/stream` && zipCard.stl_file_type === 'obj', `Expected /api/files/${entry.id}/stream with type obj, got ${zipCard && zipCard.stl_file} (${zipCard && zipCard.stl_file_type})`);
      const zipRes = await fetch(base + zipCard.stl_file, { headers: { Cookie: session.cookie } });
      assert(zipRes.status === 200 && (await zipRes.text()).includes('# obj-barrel'), `Grid preview URL did not stream the OBJ from the ZIP (${zipRes.status})`);

      const both = await importFiles([['Obj Peg/peg.obj', objText('obj-peg')], ['Obj Peg/peg.stl', makeStl('peg-beside-obj', 5)]], { name: 'Peg with OBJ' });
      assert(both.data.status === 'imported', JSON.stringify(both.data));
      const bothCard = (await listModels()).find(m => m.id === both.data.model_id);
      assert(bothCard && bothCard.stl_file_type === 'stl', `Expected the STL to be the preview when a model has an STL and an OBJ, got ${bothCard && bothCard.stl_file_type}`);
      const pegObj = (await api(`/api/models/${both.data.model_id}`)).data.files.find(f => f.file_type === 'obj');
      assert((await api(`/api/models/${both.data.model_id}/preview-file`, { method: 'PUT', body: { file_id: pegObj.id } })).status === 200, 'Choosing the OBJ as the preview file failed');
      const chosenCard = (await listModels()).find(m => m.id === both.data.model_id);
      assert(chosenCard && chosenCard.stl_file_type === 'obj', `Expected the chosen OBJ to be the preview, got ${chosenCard && chosenCard.stl_file_type}`);
    });

    await check('Hash store: an OBJ keeps its .mtl file, loose or inside a ZIP, and the card and model page list it for the OBJ\'s colors', async () => {
      const objText = 'mtllib lamp.mtl\nv 0 0 0\nv 4 0 0\nv 0 4 0\nv 0 0 6\nusemtl shade\nf 1 2 3\nf 1 2 4\nf 1 3 4\nf 2 3 4\n';
      const mtlText = 'newmtl shade\nKd 0.9 0.6 0.1\n';
      const loose = await importFiles([['Lamp/lamp.obj', objText], ['Lamp/lamp.mtl', mtlText]], { name: 'Lamp' });
      assert(loose.data.status === 'imported', JSON.stringify(loose.data));
      const detail = (await api(`/api/models/${loose.data.model_id}`)).data;
      const mtlRow = detail.files.find(f => f.filename === 'lamp.mtl');
      assert(mtlRow && mtlRow.file_type === 'mtl', `Expected lamp.mtl to be kept as an mtl file, got ${JSON.stringify(detail.files.map(f => [f.filename, f.file_type]))}`);
      const objRow = detail.files.find(f => f.file_type === 'obj');
      assert(objRow && Array.isArray(objRow.mtl_files) && objRow.mtl_files.length === 1 && objRow.mtl_files[0].name === 'lamp.mtl', `Expected the OBJ on the model page to list lamp.mtl, got ${JSON.stringify(objRow && objRow.mtl_files)}`);
      const card = (await listModels()).find(m => m.id === loose.data.model_id);
      assert(card && card.stl_file_type === 'obj' && card.mtl_files.length === 1 && card.mtl_files[0].url === objRow.mtl_files[0].url, `Expected the card to list lamp.mtl, got ${JSON.stringify(card && card.mtl_files)}`);
      const served = await fetch(base + card.mtl_files[0].url, { headers: { Cookie: session.cookie } });
      assert(served.status === 200 && (await served.text()) === mtlText, `The .mtl URL did not serve the file (${served.status})`);

      const zipped = await importFiles([['lamp-pack.zip', makeZip({ 'lamp/lamp.obj': objText, 'lamp/lamp.mtl': mtlText, 'other/other.mtl': 'newmtl x\nKd 0 1 0\n' })]], { name: 'Lamp pack' });
      assert(zipped.data.status === 'imported', JSON.stringify(zipped.data));
      const zipCard = (await listModels()).find(m => m.id === zipped.data.model_id);
      assert(zipCard && zipCard.stl_file_type === 'obj' && zipCard.mtl_files.length === 2 && zipCard.mtl_files[0].name === 'lamp.mtl', `Expected the ZIP card to list the .mtl next to the OBJ first, got ${JSON.stringify(zipCard && zipCard.mtl_files)}`);
      const zipMtl = await fetch(base + zipCard.mtl_files[0].url, { headers: { Cookie: session.cookie } });
      assert(zipMtl.status === 200 && (await zipMtl.text()) === mtlText, `The .mtl inside the ZIP was not streamed (${zipMtl.status})`);

      const plainCard = (await listModels()).find(m => m.stl_file_type === 'stl');
      assert(plainCard && Array.isArray(plainCard.mtl_files) && plainCard.mtl_files.length === 0, 'A card whose preview is not an OBJ should list no .mtl files');
      const lone = await importFiles([['only.mtl', mtlText]], { name: 'Only a material' });
      assert(lone.status === 400, `A .mtl file alone is not a model, expected 400, got ${lone.status}`);
    });

    await check('Hash store: AMF, GLB/glTF, PLY and STEP models are kept and get card previews; a .gltf keeps its .bin, loose or inside a ZIP (#49-#52)', async () => {
      const { MAKERS } = require('./e2e/support/fixtures');
      const made = {};
      for (const [name, files] of [
        ['Format AMF', [['Format AMF/cube.amf', MAKERS['cube.amf']('srv')]]],
        ['Format GLB', [['Format GLB/cube.glb', MAKERS['cube.glb']('srv')]]],
        ['Format GLTF', [['Format GLTF/cube.gltf', MAKERS['cube.gltf']('srv')], ['Format GLTF/cube.bin', MAKERS['cube.bin']()]]],
        ['Format PLY', [['Format PLY/cube.ply', MAKERS['cube.ply']('srv')]]],
        ['Format STEP', [['Format STEP/cube.step', MAKERS['cube.step']('srv')]]],
        ['Format GLTF zip', [['gltf-pack.zip', makeZip({ 'model/cube.gltf': MAKERS['cube.gltf']('zip'), 'model/cube.bin': MAKERS['cube.bin'](), 'other/cube.bin': MAKERS['cube.bin']() })]]]
      ]) {
        const res = await importFiles(files, { name });
        assert(res.data.status === 'imported', `${name}: ${JSON.stringify(res.data)}`);
        made[name] = res.data.model_id;
      }
      const cards = await listModels();
      const cardOf = name => cards.find(m => m.id === made[name]);
      for (const [name, type] of [['Format AMF', 'amf'], ['Format GLB', 'gltf'], ['Format GLTF', 'gltf'], ['Format PLY', 'ply'], ['Format STEP', 'step'], ['Format GLTF zip', 'gltf']]) {
        const card = cardOf(name);
        assert(card && card.stl_file && card.stl_file_type === type, `${name}: expected a ${type} card preview, got ${card && card.stl_file} (${card && card.stl_file_type})`);
        const served = await fetch(base + card.stl_file, { headers: { Cookie: session.cookie } });
        assert(served.status === 200, `${name}: the preview URL did not serve the file (${served.status})`);
      }
      const gltfDetail = (await api(`/api/models/${made['Format GLTF']}`)).data;
      const binRow = gltfDetail.files.find(f => f.filename === 'cube.bin');
      assert(binRow && binRow.file_type === 'bin', `Expected cube.bin to be kept as a bin file, got ${JSON.stringify(gltfDetail.files.map(f => [f.filename, f.file_type]))}`);
      const gltfRow = gltfDetail.files.find(f => f.file_type === 'gltf');
      assert(gltfRow.gltf_files.length === 1 && gltfRow.gltf_files[0].name === 'cube.bin', `Expected the .gltf to list cube.bin, got ${JSON.stringify(gltfRow.gltf_files)}`);
      assert(cardOf('Format GLTF').gltf_files.length === 1 && cardOf('Format GLB').gltf_files.length === 0, 'Expected the .gltf card to list cube.bin and the .glb card none');
      const bin = await fetch(base + gltfRow.gltf_files[0].url, { headers: { Cookie: session.cookie } });
      assert(bin.status === 200 && Buffer.from(await bin.arrayBuffer()).equals(MAKERS['cube.bin']()), `The .bin URL did not serve the file (${bin.status})`);
      const zipCard = cardOf('Format GLTF zip');
      assert(zipCard.gltf_files.length === 2 && zipCard.gltf_files[0].path === 'model/cube.bin', `Expected the .bin next to the .gltf first, got ${JSON.stringify(zipCard.gltf_files)}`);
      const zipBin = await fetch(base + zipCard.gltf_files[0].url, { headers: { Cookie: session.cookie } });
      assert(zipBin.status === 200, `The .bin inside the ZIP was not streamed (${zipBin.status})`);

      // A collection lists the same preview, and an STL still comes first.
      const both = await importFiles([['Ply Peg/peg.ply', MAKERS['cube.ply']('peg')], ['Ply Peg/peg.stl', makeStl('peg-beside-ply', 5)]], { name: 'Peg with PLY' });
      assert(both.data.status === 'imported', JSON.stringify(both.data));
      assert((await listModels()).find(m => m.id === both.data.model_id).stl_file_type === 'stl', 'Expected the STL to be the preview when a model has an STL and a PLY');
      const proj = await api('/api/projects', { method: 'POST', body: { name: 'New formats', visibility: 'private' } });
      for (const id of [made['Format PLY'], made['Format GLTF']]) await api(`/api/projects/${proj.data.id}/models`, { method: 'POST', body: { model_id: id } });
      const inCollection = (await api(`/api/projects/${proj.data.id}`)).data.models;
      const plyInColl = inCollection.find(m => m.id === made['Format PLY']);
      const gltfInColl = inCollection.find(m => m.id === made['Format GLTF']);
      assert(plyInColl && plyInColl.stl_file_type === 'ply' && gltfInColl && gltfInColl.stl_file_type === 'gltf' && gltfInColl.gltf_files.length === 1,
        `Expected the collection to show the PLY and glTF previews, got ${JSON.stringify(inCollection.map(m => [m.name, m.stl_file_type, m.gltf_files]))}`);

      // A .bin alone is not a model, and the Upright button works for the new types.
      const lone = await importFiles([['only.bin', MAKERS['cube.bin']()]], { name: 'Only a bin' });
      assert(lone.status === 400, `A .bin file alone is not a model, expected 400, got ${lone.status}`);
      const plyFile = (await api(`/api/models/${made['Format PLY']}`)).data.files.find(f => f.file_type === 'ply');
      const up = await api(`/api/files/${plyFile.id}/up-axis`, { method: 'PUT', body: { up_axis: 'y' } });
      assert(up.status === 200, `Setting a PLY upright failed (${up.status}): ${JSON.stringify(up.data)}`);
    });

    await check('Upright: a 3D file keeps the up axis set for it (database and meta.json, the file untouched), and the model is rendered again', async () => {
      const objText = 'v 0 0 0\nv 4 0 0\nv 0 4 0\nv 0 0 6\nf 1 2 3\nf 1 2 4\nf 1 3 4\nf 2 3 4\n';
      const res = await importFiles([['Rocket/rocket.obj', objText]], { name: 'Upright Rocket' });
      assert(res.data.status === 'imported', JSON.stringify(res.data));
      const id = res.data.model_id;
      const dir = hashDir(res.data.hash);
      const objRow = (await api(`/api/models/${id}`)).data.files.find(f => f.file_type === 'obj');
      assert(objRow && objRow.up_axis === null, `A new file should have no up axis set, got ${objRow && objRow.up_axis}`);

      // The grid saved a rendered picture of it.
      const form = new FormData();
      form.append('thumbnail', new Blob([TINY_PNG]), `thumb_${id}.png`);
      const shot = await api(`/api/models/${id}/thumbnail`, { method: 'POST', body: form });
      assert(shot.status === 200 && /^thumbs\//.test(shot.data.thumbnail), `Snapshot upload failed: ${JSON.stringify(shot.data)}`);
      assert(fs.existsSync(path.join(dir, shot.data.thumbnail)), 'The snapshot was not saved in thumbs/');

      const set = await api(`/api/files/${objRow.id}/up-axis`, { method: 'PUT', body: { up_axis: 'z' } });
      assert(set.status === 200 && set.data.up_axis === 'z' && set.data.thumbnail_cleared === true, `Setting Z-up failed: ${set.status} ${JSON.stringify(set.data)}`);
      assert(!fs.existsSync(path.join(dir, shot.data.thumbnail)), 'The old rendered picture should be deleted');
      const after = (await api(`/api/models/${id}`)).data;
      assert(after.files.find(f => f.id === objRow.id).up_axis === 'z' && !after.thumbnail, `Model page: ${JSON.stringify({ up: after.files.map(f => f.up_axis), thumb: after.thumbnail })}`);
      const card = (await listModels()).find(m => m.id === id);
      assert(card && card.up_axis === 'z' && !card.thumbnail, `Card should carry up_axis z and no thumbnail, got ${JSON.stringify(card && { up: card.up_axis, thumb: card.thumbnail })}`);
      let meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
      let entry = meta.files.find(f => f.path === 'files/Rocket/rocket.obj');
      assert(entry && entry.metadata && entry.metadata.upAxis === 'z', `meta.json should keep the up axis, got ${JSON.stringify(entry)}`);
      assert(fs.readFileSync(path.join(dir, 'files/Rocket/rocket.obj'), 'utf8') === objText, 'The OBJ file itself must not change');

      const reset = await api(`/api/files/${objRow.id}/up-axis`, { method: 'PUT', body: { up_axis: null } });
      assert(reset.status === 200 && reset.data.up_axis === null, `Going back to the default failed: ${JSON.stringify(reset.data)}`);
      meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
      entry = meta.files.find(f => f.path === 'files/Rocket/rocket.obj');
      assert(!(entry.metadata && entry.metadata.upAxis), `meta.json should drop the up axis, got ${JSON.stringify(entry)}`);

      const bad = await api(`/api/files/${objRow.id}/up-axis`, { method: 'PUT', body: { up_axis: 'x' } });
      assert(bad.status === 400, `An up axis other than y, z or null should be refused, got ${bad.status}`);
      const png = (await api(`/api/models/${coneId}`)).data.files.find(f => f.file_type === 'image');
      const notModel = await api(`/api/files/${png.id}/up-axis`, { method: 'PUT', body: { up_axis: 'y' } });
      assert(notModel.status === 400, `An image has no up axis, expected 400, got ${notModel.status}`);
      const anon = await fetch(`${base}/api/files/${objRow.id}/up-axis`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ up_axis: 'z' }) });
      assert(anon.status === 401, `A guest should not change the up axis, got ${anon.status}`);

      // A model keeps one rendered picture: one left behind goes when the next is saved.
      const thumbsDir = path.join(dir, 'thumbs');
      fs.mkdirSync(thumbsDir, { recursive: true });
      fs.writeFileSync(path.join(thumbsDir, '1700000000000-0123456789abcdef.png'), TINY_PNG);
      fs.writeFileSync(path.join(thumbsDir, 'thumb_1700000000000_keep01.png'), TINY_PNG);
      const form2 = new FormData();
      form2.append('thumbnail', new Blob([TINY_PNG]), `thumb_${id}.png`);
      const shot2 = await api(`/api/models/${id}/thumbnail`, { method: 'POST', body: form2 });
      assert(shot2.status === 200, `Second snapshot failed: ${shot2.status}`);
      const left = fs.readdirSync(thumbsDir).sort();
      assert(left.length === 2 && left.includes(path.basename(shot2.data.thumbnail)) && left.includes('thumb_1700000000000_keep01.png'), `Expected the new picture and the slicer picture only, got ${left.join(', ')}`);
    });

    await check('Bed check (#59): a 3D file\'s size is saved (database and meta.json, the file untouched), and "Fits on" finds the models that fit', async () => {
      const stlText = 'solid bed\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 100 0 0\nvertex 0 50 30\nendloop\nendfacet\nendsolid bed\n';
      const res = await importFiles([['Bed/bed-part.stl', stlText]], { name: 'Bed Check Part' });
      assert(res.data.status === 'imported', JSON.stringify(res.data));
      const id = res.data.model_id;
      const dir = hashDir(res.data.hash);
      const stlRow = (await api(`/api/models/${id}`)).data.files.find(f => f.file_type === 'stl');
      assert(stlRow && stlRow.size === null, `A new 3D file should have no size yet, got ${JSON.stringify(stlRow && stlRow.size)}`);

      const saved = await api(`/api/files/${stlRow.id}/size`, { method: 'PUT', body: { x: 100, y: 50, z: 30.004, up_axis: null } });
      assert(saved.status === 200 && JSON.stringify(saved.data.size) === JSON.stringify({ x: 100, y: 50, z: 30 }), `Saving the size failed: ${saved.status} ${JSON.stringify(saved.data)}`);
      assert(JSON.stringify((await api(`/api/models/${id}`)).data.files.find(f => f.id === stlRow.id).size) === JSON.stringify({ x: 100, y: 50, z: 30 }), 'The model page should show the saved size');
      const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
      const entry = meta.files.find(f => f.path === 'files/Bed/bed-part.stl');
      assert(entry && entry.metadata && entry.metadata.size && entry.metadata.size.x === 100, `meta.json should keep the size, got ${JSON.stringify(entry)}`);
      assert(fs.readFileSync(path.join(dir, 'files/Bed/bed-part.stl'), 'utf8') === stlText, 'The STL file itself must not change');

      // Measured the other way up than the file is set: not saved.
      assert((await api(`/api/files/${stlRow.id}/size`, { method: 'PUT', body: { x: 1, y: 1, z: 1, up_axis: 'y' } })).status === 409, 'A size measured with another up axis should be refused');
      assert((await api(`/api/files/${stlRow.id}/size`, { method: 'PUT', body: { x: 0, y: 1, z: 1 } })).status === 400, 'A size of 0 should be refused');
      assert((await api(`/api/files/${stlRow.id}/size`, { method: 'PUT', body: { x: 1, y: 1, z: 1, largest: { x: 'a' } } })).status === 400, 'A wrong largest object should be refused');
      const png = (await api(`/api/models/${coneId}`)).data.files.find(f => f.file_type === 'image');
      assert((await api(`/api/files/${png.id}/size`, { method: 'PUT', body: { x: 1, y: 1, z: 1 } })).status === 400, 'A picture has no size');
      const anon = await fetch(`${base}/api/files/${stlRow.id}/size`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ x: 1, y: 1, z: 1 }) });
      assert(anon.status === 401, `A guest should not save a size, got ${anon.status}`);

      const before = (await api('/api/settings/system')).data.printers || '[]';
      try {
        const printers = [
          { id: 'p-small', name: 'Small', bed_width: 80, bed_depth: 80, bed_height: 80 },
          { id: 'p-turn', name: 'Narrow <b>', bed_width: 60, bed_depth: 120, bed_height: 40, url: 'http://127.0.0.1:9', api_key: 'secret-key' },
          { id: 'p-nobed', name: 'No bed', url: 'http://127.0.0.1:9' }
        ];
        assert((await api('/api/settings/system', { method: 'POST', body: { printers: JSON.stringify(printers) } })).status === 200, 'Saving the printers failed');
        // Printers are the account's own (#67): a guest gets none.
        assert(JSON.stringify(await fetch(`${base}/api/printers`).then(r => r.json())) === '[]', 'A guest has no printers');
        const beds = (await api('/api/printers')).data;
        assert(beds.length === 3 && beds[1].name === 'Narrow <b>' && beds[1].bed_width === 60 && beds[1].has_connection === true && beds[2].bed_width === null, `Unexpected printer list: ${JSON.stringify(beds)}`);
        assert(!JSON.stringify(beds).includes('secret-key') && !JSON.stringify(beds).includes('127.0.0.1'), 'The printer list must not show the Moonraker address or API key');

        const fitIds = async printerId => (await api(`/api/models?limit=500&fits=${encodeURIComponent(printerId)}`)).data.models.map(m => m.id);
        // 100 × 50 × 30 fits the 60 × 120 bed turned 90°, but not the 80 × 80 one.
        assert((await fitIds('p-turn')).includes(id), 'The part should fit the narrow printer turned 90°');
        assert(!(await fitIds('p-small')).includes(id), 'The part is too big for the small printer');
        assert(!(await fitIds('p-nobed')).includes(id) && (await fitIds('p-gone')).length === 0, 'A printer with no bed size, or one that is gone, fits nothing');
        assert(!(await fitIds('p-turn')).includes(coneId), 'A model whose files are not measured yet should not be listed');

        const unmeasured = (await api('/api/files/unmeasured')).data;
        assert(unmeasured.total >= 1 && !unmeasured.files.some(f => f.id === stlRow.id) && unmeasured.files.every(f => f.url && ['stl', '3mf', 'obj', 'step', 'amf', 'gltf', 'ply'].includes(f.file_type)), `Unexpected files to measure: ${JSON.stringify(unmeasured).slice(0, 300)}`);

        // Turned the other way up: measured again, so it's no longer listed until then.
        assert((await api(`/api/files/${stlRow.id}/up-axis`, { method: 'PUT', body: { up_axis: 'y' } })).status === 200, 'Setting Y-up failed');
        assert((await api(`/api/models/${id}`)).data.files.find(f => f.id === stlRow.id).size === null, 'Changing the up axis should clear the size');
        assert(!(await fitIds('p-turn')).includes(id), 'A file waiting to be measured again should not count as fitting');
        assert((await api('/api/files/unmeasured')).data.files.some(f => f.id === stlRow.id && f.up_axis === 'y'), 'The file should be listed to measure again, with its up axis');
      } finally {
        await api('/api/settings/system', { method: 'POST', body: { printers: before } });
      }
    });

    await check('Printers: the 4.4.2 temperature checkboxes are saved as the one sidebar choice', async () => {
      const before = (await api('/api/settings/system')).data.printers || '[]';
      try {
        const printers = [
          { id: 't-both', name: 'Both', url: 'http://127.0.0.1:9', show_all_nozzles: true, hide_temps: true },
          { id: 't-all', name: 'All', url: 'http://127.0.0.1:9', show_all_nozzles: true, hide_temps: false },
          { id: 't-plain', name: 'Plain', bed_width: 200, bed_depth: 200, bed_height: 200 }
        ];
        assert((await api('/api/settings/system', { method: 'POST', body: { printers: JSON.stringify(printers) } })).status === 200, 'Saving the printers failed');
        const saved = JSON.parse((await api('/api/settings/system')).data.printers);
        assert(saved[0].sidebar_temps === 'hidden' && saved[1].sidebar_temps === 'all', `Expected hidden and every nozzle: ${JSON.stringify(saved)}`);
        assert(saved.every(p => !('show_all_nozzles' in p) && !('hide_temps' in p)), 'The old checkboxes should not be saved');
        assert(JSON.stringify(saved[2]) === JSON.stringify(printers[2]), 'A printer without the old checkboxes is saved as it was');
        assert((await api('/api/settings/system', { method: 'POST', body: { printers: 'not json' } })).status === 200 && (await api('/api/settings/system')).data.printers === 'not json', 'Text that is not a list is saved as it was');
      } finally {
        await api('/api/settings/system', { method: 'POST', body: { printers: before } });
      }
    });

    await check('Shared page: an OBJ comes with its .mtl colors and its up axis, readable with the share link', async () => {
      const objText = 'mtllib kite.mtl\nusemtl red\nv 0 0 0\nv 4 0 0\nv 0 4 0\nv 0 0 6\nf 1 2 3\nf 1 2 4\nf 1 3 4\nf 2 3 4\n';
      const res = await importFiles([['Kite/kite.obj', objText], ['Kite/kite.mtl', 'newmtl red\nKd 1 0 0\n']], { name: 'Shared Kite' });
      assert(res.data.status === 'imported', JSON.stringify(res.data));
      const id = res.data.model_id;
      const objRow = (await api(`/api/models/${id}`)).data.files.find(f => f.file_type === 'obj');
      const set = await api(`/api/files/${objRow.id}/up-axis`, { method: 'PUT', body: { up_axis: 'z' } });
      assert(set.status === 200, `Setting Z-up failed: ${set.status}`);
      const share = await api('/api/shares', { method: 'POST', body: { model_id: id, expires_days: 1 } });
      assert(share.data && share.data.slug, `Share create failed: ${JSON.stringify(share.data)}`);
      const pub = await fetch(`${base}/api/shares/${share.data.slug}`).then(r => r.json());
      const obj = pub.files.find(f => f.file_type === 'obj');
      assert(obj.up_axis === 'z', `The shared OBJ should keep its up axis, got ${obj.up_axis}`);
      assert(Array.isArray(obj.mtl_files) && obj.mtl_files.length === 1, `The shared OBJ should list its .mtl, got ${JSON.stringify(obj.mtl_files)}`);
      assert(obj.mtl_files[0].url.includes(`share=${share.data.slug}`), `The .mtl address should carry the share link: ${obj.mtl_files[0].url}`);
      const mtl = await fetch(`${base}${obj.mtl_files[0].url}`);
      assert(mtl.status === 200 && /Kd 1 0 0/.test(await mtl.text()), `A visitor should be able to read the .mtl, got ${mtl.status}`);
      const app = fs.readFileSync(path.join(ROOT_DIR, 'public/js/app.js'), 'utf8');
      assert(/Viewer\.create\('public-viewer'[^)]*\{\s*mtlFiles:[^}]*upAxis:/.test(app), 'The shared page should pass the .mtl files and up axis to the viewer');
    });

    await check('Hash store: files are streamed, downloaded, converted to 3MF and zipped from the store', async () => {
      const detail = await api(`/api/models/${coneId}`);
      const main = detail.data.files.find(f => f.original_name === 'Cone/cone.stl');
      assert(main && main.url.startsWith('/store-files/'), `Expected a /store-files/ URL, got ${main && main.url}`);
      const direct = await fetch(base + main.url, { headers: { Cookie: session.cookie } });
      assert(direct.status === 200 && (await direct.text()) === coneStl, 'Static store URL did not serve the STL');
      const stream = await sessionFetch(base, session, `/api/files/${main.id}/stream`, { raw: true });
      assert(stream.status === 200 && stream.data.toString() === coneStl, `Stream failed: ${stream.status}`);
      const dl = await sessionFetch(base, session, `/api/files/${main.id}/download`, { raw: true });
      assert(dl.status === 200 && dl.data.toString() === coneStl, `Download failed: ${dl.status}`);
      const mf = await sessionFetch(base, session, `/api/files/${main.id}/3mf`, { raw: true });
      assert(mf.status === 200 && mf.data.slice(0, 2).toString() === 'PK', `3MF conversion failed: ${mf.status}`);
      const all = await sessionFetch(base, session, `/api/models/${coneId}/download`, { raw: true });
      assert(all.status === 200, `Model ZIP failed: ${all.status}`);
      const names = new AdmZip(all.data).getEntries().map(e => e.entryName).sort();
      assert(names.length === 4, `Expected 4 files in the model ZIP, got ${names.join(', ')}`);
      const meta = await api(`/api/store/models/${coneId}/meta`);
      assert(meta.status === 200 && meta.data.hash === coneHash, 'meta.json endpoint failed');
      fs.mkdirSync(path.join(storeDir, '.staging'), { recursive: true });
      fs.writeFileSync(path.join(storeDir, '.staging', 'half-copied.txt'), 'staging-secret');
      const staging = await fetch(`${base}/store-files/.staging/half-copied.txt`, { headers: { Cookie: session.cookie } });
      assert(!(await staging.text()).includes('staging-secret'), 'The staging folder must never be served');
      fs.rmSync(path.join(storeDir, '.staging', 'half-copied.txt'));
    });

    await check('Hash store: adding a file to a stored model puts it in files/ and in meta.json; the main file cannot be removed alone', async () => {
      const form = new FormData();
      form.append('files', new Blob(['extra notes']), 'extra.txt');
      const up = await api(`/api/models/${coneId}/files`, { method: 'POST', body: form });
      assert(up.status === 201, `Upload failed: ${up.status} ${JSON.stringify(up.data)}`);
      assert(fs.existsSync(path.join(hashDir(coneHash), 'files/extra.txt')), 'Uploaded file is not in files/');
      let meta = JSON.parse(fs.readFileSync(path.join(hashDir(coneHash), 'meta.json'), 'utf8'));
      assert(meta.files.some(f => f.path === 'files/extra.txt' && f.sha256 === sha256('extra notes')), 'meta.json does not list the uploaded file');
      assert(meta.source && meta.source.kind === 'upload', 'Syncing meta.json lost the import source');

      const detail = await api(`/api/models/${coneId}`);
      const main = detail.data.files.find(f => f.original_name === 'Cone/cone.stl');
      const delMain = await api(`/api/files/${main.id}?deleteDisk=true`, { method: 'DELETE' });
      assert(delMain.status === 409, `Deleting the main file alone should be refused, got ${delMain.status}`);
      assert(fs.existsSync(path.join(hashDir(coneHash), 'files/Cone/cone.stl')), 'Main file was deleted');

      const extra = detail.data.files.find(f => f.original_name === 'extra.txt');
      const delExtra = await api(`/api/files/${extra.id}?deleteDisk=true`, { method: 'DELETE' });
      assert(delExtra.status === 200, `Deleting an extra file failed: ${delExtra.status}`);
      meta = JSON.parse(fs.readFileSync(path.join(hashDir(coneHash), 'meta.json'), 'utf8'));
      assert(!meta.files.some(f => f.path === 'files/extra.txt'), 'meta.json still lists a deleted file');
    });

    await check('Old library folder: the scan and sync routes are gone (410) and change nothing on disk or in the database', async () => {
      fs.mkdirSync(path.join(libDir, 'Loose Model'), { recursive: true });
      fs.writeFileSync(path.join(libDir, 'Loose Model', 'loose.stl'), makeStl('loose', 3));
      const before = await listModels();
      const libBefore = snapshotTree(libDir);
      for (const [method, route] of [['POST', '/api/library/scan'], ['GET', '/api/library/scan/status'], ['POST', '/api/library/scan/cancel'], ['POST', '/api/library/sync']]) {
        const res = await api(route, { method });
        assert(res.status === 410, `${method} ${route} should be 410 Gone, got ${res.status}`);
        assert(/never changes your own files/.test(res.data.error || ''), `${route} should explain why: ${JSON.stringify(res.data)}`);
      }
      await new Promise(r => setTimeout(r, 300));
      assert((await listModels()).length === before.length, 'A removed scan route still added or removed models');
      assert(JSON.stringify(snapshotTree(libDir)) === JSON.stringify(libBefore), 'The old library folder changed');
      const anon = await fetch(`${base}/api/library/sync`, { method: 'POST' });
      assert(anon.status === 401, `Anonymous callers should still be refused first, got ${anon.status}`);
      fs.rmSync(path.join(libDir, 'Loose Model'), { recursive: true });
    });

    await check('Hash store: a model removed from the app but not from disk comes back from meta.json when imported again', async () => {
      const del = await api(`/api/models/${coneId}?deleteDisk=false`, { method: 'DELETE' });
      assert(del.status === 200, `Delete failed: ${del.status}`);
      assert(fs.existsSync(path.join(hashDir(coneHash), 'meta.json')), 'Folder should stay when not deleting from disk');
      const back = await importFiles([['whatever.stl', coneStl]], { name: 'New name' });
      assert(back.data.status === 'restored', `Expected restored, got ${JSON.stringify(back.data)}`);
      const detail = await api(`/api/models/${back.data.model_id}`);
      assert(detail.data.name === 'Traffic Cone' && detail.data.category_name === 'Road Things', 'Restored model did not take its name and category from meta.json');
      assert(detail.data.files.length >= 3, `Restored model lost its files: ${detail.data.files.length}`);
      coneId = back.data.model_id;
    });

    await check('Hash store: deleting a stored model from disk removes its whole hash folder', async () => {
      const del = await api(`/api/models/${coneId}?deleteDisk=true`, { method: 'DELETE' });
      assert(del.status === 200, `Delete failed: ${del.status}`);
      assert(!fs.existsSync(hashDir(coneHash)), 'Hash folder is still there');
      assert(fs.existsSync(storeDir), 'The store folder itself must stay');
    });

    // ─── Import from a folder or USB drive ───────────────────────────────
    const usbDir = path.join(tmpRoot, 'usb');
    const robotStl = makeStl('robot', 5);
    const gearZip = makeZip({ 'gear.stl': makeStl('gear', 6), 'readme.txt': 'gear readme' });
    const plate3mf = make3mf('Plate');
    const usbFiles = {
      'Toys/Robot/robot.stl': robotStl,
      'Toys/Robot/robot.png': TINY_PNG,
      'Toys/Robot/parts/arm.stl': makeStl('arm', 7),
      'Kits/Box/stl files/box_lid.stl': makeStl('box-lid', 8),
      'Kits/Box/stl files/box_base.stl': makeStl('box-base', 9),
      'Kits/Box/instructions.txt': 'glue the lid',
      'loose_vase.stl': makeStl('vase', 10),
      'Archive/gear.zip': gearZip,
      'Plates/plate.3mf': plate3mf,
      '.Trashes/deleted.stl': makeStl('trash', 11),
      'System Volume Information/junk.stl': makeStl('junk', 12)
    };
    for (const [rel, content] of Object.entries(usbFiles)) {
      fs.mkdirSync(path.dirname(path.join(usbDir, rel)), { recursive: true });
      fs.writeFileSync(path.join(usbDir, rel), content);
    }
    const expectedNames = ['Archive', 'Box', 'Plates', 'Robot', 'loose_vase'];
    const runFolderImport = async (sourcePath) => {
      const start = await api('/api/store/import-folder', { method: 'POST', body: { path: sourcePath } });
      assert(start.status === 202, `Import did not start: ${start.status} ${JSON.stringify(start.data)}`);
      for (let i = 0; i < 100; i++) {
        const st = await api('/api/store/import-folder/status');
        if (!st.data.running) return st.data;
        await new Promise(r => setTimeout(r, 100));
      }
      throw new Error('Import did not finish within 10 seconds');
    };
    const importedIds = {};

    await check('Folder import: copies every model of a source folder into hash folders and leaves the source untouched', async () => {
      const before = snapshotTree(usbDir);
      const countBefore = (await listModels()).length;
      const st = await runFolderImport(usbDir);
      assert(!st.error && st.failed === 0, `Import reported problems: ${JSON.stringify(st)}`);
      assert(st.imported === expectedNames.length, `Expected ${expectedNames.length} imported, got ${st.imported} (${JSON.stringify(st.importedModels)})`);
      const after = snapshotTree(usbDir);
      assert(JSON.stringify(after) === JSON.stringify(before), 'The source folder changed during the import');
      const models = await listModels();
      assert(models.length === countBefore + expectedNames.length, `Expected ${countBefore + expectedNames.length} models, got ${models.length}`);
      for (const m of st.importedModels) importedIds[m.name] = m.id;
      assert(JSON.stringify(Object.keys(importedIds).sort()) === JSON.stringify(expectedNames), `Wrong models: ${Object.keys(importedIds).sort().join(', ')}`);
      assert(fs.existsSync(path.join(hashDir(sha256(robotStl)), 'files/Robot/parts/arm.stl')), 'Robot subfolder file was not copied into its hash folder');
      const robot = await api(`/api/models/${importedIds.Robot}`);
      assert(robot.data.files.length === 3, `Robot should have 3 files, got ${robot.data.files.length}`);
      assert(robot.data.thumbnail, 'Robot image was not used as its thumbnail');
      const meta = JSON.parse(fs.readFileSync(path.join(hashDir(sha256(robotStl)), 'meta.json'), 'utf8'));
      assert(meta.source && meta.source.kind === 'folder' && meta.source.folder === 'Toys' && meta.source.mainFile === 'Toys/Robot/robot.stl', `meta.json source is wrong: ${JSON.stringify(meta.source)}`);
      const box = await api(`/api/models/${importedIds.Box}`);
      assert(box.data.files.some(f => f.original_name === 'Box/stl files/box_lid.stl'), 'Box files inside "stl files" were not imported with the model');
      const archive = await api(`/api/models/${importedIds.Archive}`);
      assert(archive.data.files.some(f => f.original_name.endsWith('gear.stl')), 'ZIP entries were not listed for the imported archive');
      assert(!models.some(m => /trash|junk|deleted/i.test(m.name)), 'Hidden or system folders were imported');
    });

    await check('Folder import and upload: a .mtl goes with the OBJ that has the same file name, and a .mtl alone is no model', async () => {
      const objSrc = path.join(tmpRoot, 'obj-src');
      const obj = (label, mtllib) => `# ${label}\n${mtllib ? `mtllib ${mtllib}\n` : ''}v 0 0 0\nv 4 0 0\nv 0 4 0\nv 0 0 6\nf 1 2 3\nf 1 2 4\nf 1 3 4\nf 2 3 4\n`;
      const srcFiles = {
        'lamp.obj': obj('lamp', 'exported.mtl'),
        'lamp.mtl': 'newmtl a\nKd 1 1 0\n',
        'vase.obj': obj('vase', null),
        'Vase.MTL': 'newmtl b\nKd 0 1 0\n',
        'stray.mtl': 'newmtl c\nKd 1 0 0\n',
        'Set/a.obj': obj('set-a', null),
        'Set/b.obj': obj('set-b', 'b.mtl'),
        'Set/a.mtl': 'newmtl d\nKd 0 0 1\n',
        'Set/b.mtl': 'newmtl e\nKd 1 0 1\n'
      };
      for (const [rel, content] of Object.entries(srcFiles)) {
        fs.mkdirSync(path.dirname(path.join(objSrc, rel)), { recursive: true });
        fs.writeFileSync(path.join(objSrc, rel), content);
      }
      const before = snapshotTree(objSrc);
      const st = await runFolderImport(objSrc);
      assert(!st.error && st.failed === 0, `Import reported problems: ${JSON.stringify(st)}`);
      assert(JSON.stringify(snapshotTree(objSrc)) === JSON.stringify(before), 'The source folder changed during the import');
      const names = st.importedModels.map(m => m.name).sort();
      assert(JSON.stringify(names) === JSON.stringify(['Set', 'lamp', 'vase']), `Expected the models Set, lamp and vase (no model for stray.mtl), got ${names.join(', ')}`);
      const byName = Object.fromEntries(st.importedModels.map(m => [m.name, m.id]));
      const cards = await listModels();
      for (const [model, mtl] of [['lamp', 'lamp.mtl'], ['vase', 'Vase.MTL']]) {
        const files = (await api(`/api/models/${byName[model]}`)).data.files;
        assert(files.some(f => f.filename === mtl && f.file_type === 'mtl') && !files.some(f => f.filename === 'stray.mtl'), `${model} should have ${mtl} and nothing else: ${files.map(f => f.filename).join(', ')}`);
        const card = cards.find(m => m.id === byName[model]);
        assert(card && card.mtl_files[0] && card.mtl_files[0].name === mtl && card.mtl_files[0].same_name === true, `${model}'s card should list ${mtl} first as the same name, got ${JSON.stringify(card && card.mtl_files)}`);
      }
      const setFiles = (await api(`/api/models/${byName.Set}`)).data.files;
      for (const [o, mtl] of [['a.obj', 'a.mtl'], ['b.obj', 'b.mtl']]) {
        const row = setFiles.find(f => f.filename === o);
        assert(row && row.mtl_files[0].name === mtl && row.mtl_files[0].same_name === true && row.mtl_files.filter(m => m.same_name).length === 1, `In the Set folder, ${o} should go with ${mtl}, got ${JSON.stringify(row && row.mtl_files)}`);
      }

      const up = await importFiles([['Pair/gear.obj', obj('pair-gear', null)], ['Pair/knob.obj', obj('pair-knob', null)], ['Pair/knob.mtl', 'newmtl k\nKd 1 0 0\n'], ['Pair/gear.mtl', 'newmtl g\nKd 0 1 0\n']], { name: 'Pair' });
      assert(up.data.status === 'imported', JSON.stringify(up.data));
      const upFiles = (await api(`/api/models/${up.data.model_id}`)).data.files;
      for (const [o, mtl] of [['gear.obj', 'gear.mtl'], ['knob.obj', 'knob.mtl']]) {
        const row = upFiles.find(f => f.filename === o);
        assert(row && row.mtl_files[0].name === mtl && row.mtl_files[0].same_name === true, `Uploaded together, ${o} should go with ${mtl}, got ${JSON.stringify(row && row.mtl_files)}`);
      }
    });

    await check('Folder import: a second import of the same folder copies nothing and adds no model', async () => {
      const countBefore = (await listModels()).length;
      const dirsBefore = fs.readdirSync(storeDir).length;
      const st = await runFolderImport(usbDir);
      assert(st.imported === 0 && st.skipped === expectedNames.length, `Expected all ${expectedNames.length} skipped, got ${JSON.stringify(st)}`);
      assert((await listModels()).length === countBefore, 'A second import added models');
      assert(fs.readdirSync(storeDir).length === dirsBefore, 'A second import created store folders');
    });

    await check('Folder import: a copy of the same models in another folder is recognised by hash, not imported twice', async () => {
      const copyDir = path.join(tmpRoot, 'usb-copy');
      fs.cpSync(usbDir, copyDir, { recursive: true });
      const countBefore = (await listModels()).length;
      const st = await runFolderImport(copyDir);
      assert(st.imported === 0 && st.duplicates === expectedNames.length, `Expected ${expectedNames.length} duplicates, got ${JSON.stringify(st)}`);
      assert((await listModels()).length === countBefore, 'Copies were imported as new models');
      fs.rmSync(copyDir, { recursive: true, force: true });
    });

    await check('Folder import: another folder with the same main file adds only the files the stored model lacks', async () => {
      const otherDir = path.join(tmpRoot, 'usb-other');
      const extraGcode = ';FLAVOR:Marlin\n;TIME:600\nG28\nG1 X1 Y1\n';
      fs.mkdirSync(path.join(otherDir, 'Robot v2'), { recursive: true });
      fs.writeFileSync(path.join(otherDir, 'Robot v2', 'robot.stl'), robotStl);
      fs.writeFileSync(path.join(otherDir, 'Robot v2', 'robot.png'), TINY_PNG);
      fs.writeFileSync(path.join(otherDir, 'Robot v2', 'robot_PLA.gcode'), extraGcode);
      const before = await api(`/api/models/${importedIds.Robot}`);
      const st = await runFolderImport(otherDir);
      assert(st.imported === 0 && st.duplicates === 1 && st.filesAdded === 1, `Expected 1 duplicate with 1 file added, got ${JSON.stringify(st)}`);
      const after = await api(`/api/models/${importedIds.Robot}`);
      assert(after.data.files.length === before.data.files.length + 1, `Expected one more file, got ${before.data.files.length} -> ${after.data.files.length}`);
      assert(fs.readFileSync(path.join(hashDir(sha256(robotStl)), 'files/Robot v2/robot_PLA.gcode'), 'utf8') === extraGcode, 'The new G-code was not copied into the hash folder');
      const meta = JSON.parse(fs.readFileSync(path.join(hashDir(sha256(robotStl)), 'meta.json'), 'utf8'));
      assert(meta.files.some(f => f.path === 'files/Robot v2/robot_PLA.gcode' && f.sha256 === sha256(extraGcode)), 'meta.json does not list the added G-code');
      assert(meta.files.filter(f => f.sha256 === sha256(TINY_PNG)).length === 1, 'The identical image was copied a second time');
      fs.rmSync(otherDir, { recursive: true, force: true });
    });

    await check('Folder import: refuses LayerLoft\'s own folders, relative paths, missing folders and anonymous callers', async () => {
      for (const bad of [storeDir, dataDir, tmpRoot, 'relative/models', path.join(tmpRoot, 'not-there')]) {
        const r = await api('/api/store/import-folder', { method: 'POST', body: { path: bad } });
        assert(r.status === 400, `Expected 400 for ${bad}, got ${r.status}`);
      }
      const anon = await fetch(`${base}/api/store/import-folder`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: usbDir }) });
      assert(anon.status === 401 || anon.status === 403, `Anonymous import should be refused, got ${anon.status}`);
    });

    await check('Folder import: a model deleted in the app is not imported again from the same drive', async () => {
      const del = await api(`/api/models/${importedIds.Robot}?deleteDisk=true`, { method: 'DELETE' });
      assert(del.status === 200, `Delete failed: ${del.status}`);
      const later = new Date(Date.now() + 60000);
      fs.utimesSync(path.join(usbDir, 'Toys/Robot/robot.stl'), later, later);
      const st = await runFolderImport(usbDir);
      assert(st.imported === 0, `Deleted model was imported again: ${JSON.stringify(st)}`);
      assert(!fs.existsSync(hashDir(sha256(robotStl))), 'Deleted model came back into the store');
    });

    await check('Folder import: after the source folder is deleted, every imported model is still listed and served', async () => {
      fs.rmSync(usbDir, { recursive: true, force: true });
      await server.stop();
      server = await startTestServer({ dataDir, libDir, port, extraEnv: env });
      session = await loginSession(base, 'storeadmin', 'Password123!');
      const models = await listModels();
      for (const name of expectedNames.filter(n => n !== 'Robot')) {
        const m = models.find(x => x.id === importedIds[name]);
        assert(m, `${name} is no longer listed`);
        const detail = await api(`/api/models/${m.id}`);
        for (const f of detail.data.files) {
          if (f.is_archive_entry) continue;
          const dl = await sessionFetch(base, session, `/api/files/${f.id}/download`, { raw: true });
          assert(dl.status === 200 && dl.data.length === f.file_size, `${name}/${f.original_name} not served: ${dl.status}, ${dl.data.length} of ${f.file_size} bytes`);
        }
      }
      const vase = await api(`/api/models/${importedIds.loose_vase}`);
      const vaseFile = vase.data.files[0];
      const body = await sessionFetch(base, session, `/api/files/${vaseFile.id}/download`, { raw: true });
      assert(body.data.toString() === usbFiles['loose_vase.stl'], 'Served file content differs from the original');
    });

    // ─── Automatic sorting ───────────────────────────────────────────────
    const rulesFile = path.join(dataDir, 'sorting-rules.json');
    const catOf = async id => (await api(`/api/models/${id}`)).data;
    const sortSrc = path.join(tmpRoot, 'sort-source');
    const sortIds = {};

    await check('Sorting: the rules file is created in the data folder from the shipped rules', async () => {
      const info = await api('/api/store/sorting-rules');
      assert(info.status === 200 && info.data.path === rulesFile && !info.data.error, `Unexpected rules info: ${JSON.stringify(info.data)}`);
      assert(fs.readFileSync(rulesFile, 'utf8') === fs.readFileSync(path.join(ROOT_DIR, 'server/sorting/default-rules.json'), 'utf8'), 'Rules file is not a copy of the shipped rules');
    });

    await check('Sorting: an import puts models into categories and tags by the rules, the rest into Unsorted', async () => {
      const files = {
        'Storage/Gridfinity Bin 2x3/bin.stl': makeStl('gf-bin', 13),
        'Minis/Dragon Bust/dragon_bust.stl': makeStl('dragon', 14),
        'Misc/Mystery Thing/thing.stl': makeStl('mystery', 15)
      };
      for (const [rel, content] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(sortSrc, rel)), { recursive: true });
        fs.writeFileSync(path.join(sortSrc, rel), content);
      }
      const st = await runFolderImport(sortSrc);
      assert(st.imported === 3, `Expected 3 imported, got ${JSON.stringify(st)}`);
      for (const m of st.importedModels) sortIds[m.name] = m.id;
      const bin = await catOf(sortIds['Gridfinity Bin 2x3']);
      assert(bin.category_name === 'Organization & Storage', `Bin category: ${bin.category_name}`);
      const binTags = (bin.tags || []).map(t => t.name || t).sort();
      assert(binTags.includes('gridfinity') && binTags.includes('storage'), `Bin tags: ${binTags}`);
      assert((await catOf(sortIds['Dragon Bust'])).category_name === 'Miniatures & Figures', 'Dragon Bust not sorted into Miniatures & Figures');
      assert((await catOf(sortIds['Mystery Thing'])).category_name === 'Unsorted', 'Unmatched model is not in Unsorted');
      const meta = JSON.parse(fs.readFileSync(path.join(hashDir(sha256(files['Storage/Gridfinity Bin 2x3/bin.stl'])), 'meta.json'), 'utf8'));
      assert(meta.category === 'Organization & Storage' && meta.tags.includes('gridfinity'), `meta.json does not hold the sorting: ${JSON.stringify(meta)}`);
      assert(meta.autoSorted && meta.autoSorted.matched && /gridfinity/i.test(meta.autoSorted.reason), `meta.json does not say why: ${JSON.stringify(meta.autoSorted)}`);
    });

    await check('Sorting: an upload with its own category keeps it and only gains tags', async () => {
      const res = await importFiles([['gridfinity_lid.stl', makeStl('gf-lid', 16)]], { name: 'Gridfinity Lid', category: 'My Stuff' });
      assert(res.status === 201, `Import failed: ${res.status}`);
      const m = await catOf(res.data.model_id);
      assert(m.category_name === 'My Stuff', `Given category was replaced: ${m.category_name}`);
      assert((m.tags || []).map(t => t.name || t).includes('gridfinity'), 'Rule tags were not added');
    });

    await check('Sorting: after editing the rules file, "sort unsorted" moves only unsorted models', async () => {
      const rules = JSON.parse(fs.readFileSync(rulesFile, 'utf8'));
      rules.rules.unshift({ category: 'Mysteries', tags: ['odd'], keywords: ['mystery'] });
      // A rule that would also match an already sorted model: it must not move it.
      rules.rules.unshift({ category: 'Dragons', keywords: ['dragon'] });
      fs.writeFileSync(rulesFile, JSON.stringify(rules, null, 2));
      const r = await api('/api/store/sort-unsorted', { method: 'POST' });
      assert(r.status === 200 && r.data.sorted >= 1, `Sort failed: ${r.status} ${JSON.stringify(r.data)}`);
      const mystery = await catOf(sortIds['Mystery Thing']);
      assert(mystery.category_name === 'Mysteries' && (mystery.tags || []).map(t => t.name || t).includes('odd'), `Mystery Thing not re-sorted: ${mystery.category_name}`);
      assert((await catOf(sortIds['Dragon Bust'])).category_name === 'Miniatures & Figures', 'A sorted model was moved');
      const meta = JSON.parse(fs.readFileSync(path.join(hashDir(sha256(makeStl('mystery', 15))), 'meta.json'), 'utf8'));
      assert(meta.category === 'Mysteries' && meta.tags.includes('odd'), 'meta.json was not updated by the re-sort');
    });

    await check('Sorting: a broken rules file is reported and imports fall back to the shipped rules', async () => {
      const good = fs.readFileSync(rulesFile, 'utf8');
      fs.writeFileSync(rulesFile, '{ "rules": [ { "category": "Broken" ');
      const info = await api('/api/store/sorting-rules');
      assert(info.data.error && info.data.source === 'default', `Broken file not reported: ${JSON.stringify(info.data)}`);
      const res = await importFiles([['Benchy/3DBenchy.stl', makeStl('benchy', 17)]]);
      assert(res.status === 201, `Import failed: ${res.status}`);
      assert((await catOf(res.data.model_id)).category_name === 'Calibration & Test Prints', 'Shipped rules were not used while the file is broken');
      assert(fs.readFileSync(rulesFile, 'utf8').startsWith('{ "rules"'), 'The broken rules file was overwritten');
      fs.writeFileSync(rulesFile, good);
      fs.rmSync(sortSrc, { recursive: true, force: true });
    });

    // ─── Folder view of the library ──────────────────────────────────────
    const browse = (p = '') => api(`/api/browse${p ? `?path=${encodeURIComponent(p)}` : ''}`);
    const dragonHash = sha256(makeStl('dragon', 14));
    const dragonId = sortIds['Dragon Bust'];
    const dragonPath = () => `@store/Miniatures & Figures/Dragon Bust #${dragonId}`;

    await check('Folders: the library shows as category and model folders, never as hash folders', async () => {
      const top = await browse();
      assert(top.status === 200 && top.data.currentPath === '@store', `With an empty disk library the top should open the library, got ${JSON.stringify(top.data).slice(0, 200)}`);
      const names = top.data.folders.map(f => f.name);
      assert(names.includes('Miniatures & Figures') && names.includes('Unsorted'), `Category folders missing: ${names.join(', ')}`);
      assert(!names.some(n => /^[0-9a-f]{2}$/.test(n) || n === 'store'), `Hash or store folders shown: ${names.join(', ')}`);
      const mini = top.data.folders.find(f => f.name === 'Miniatures & Figures');
      assert(mini.itemCount === 1, `Expected 1 model in Miniatures & Figures, got ${mini.itemCount}`);

      const cat = await browse(mini.path);
      const dragon = cat.data.folders.find(f => f.model_id === dragonId);
      assert(dragon && dragon.name === 'Dragon Bust' && dragon.path === dragonPath(), `Model folder wrong: ${JSON.stringify(cat.data.folders)}`);
      const model = await browse(dragon.path);
      assert(model.data.model_id === dragonId && model.data.files.length === 1, `Model folder should list its file: ${JSON.stringify(model.data)}`);
      const f = model.data.files[0];
      assert(f.url.startsWith('/store-files/') && f.name === 'dragon_bust.stl', `File entry wrong: ${JSON.stringify(f)}`);
      const dl = await fetch(base + f.url, { headers: { Cookie: session.cookie } });
      assert(dl.status === 200 && (await dl.text()) === makeStl('dragon', 14), 'File from the folder view is not served');
    });

    await check('Folders: a file card inside a model\'s folder gets its picture from the store, like the model folder (#185)', async () => {
      const imported = await importFiles([['folder-picture.3mf', make3mf('folder-picture')]], { name: 'Folder Picture' });
      assert(imported.data.status === 'imported', JSON.stringify(imported.data));
      const modelId = imported.data.model_id;
      const top = await browse();
      let folder = null;
      for (const c of top.data.folders) {
        const cat = await browse(c.path);
        folder = (cat.data.folders || []).find(f => f.model_id === modelId);
        if (folder) break;
      }
      assert(folder && folder.thumbnails.length === 1 && folder.thumbnails[0].startsWith('/store-files/'), `Model folder picture wrong: ${JSON.stringify(folder)}`);
      const inside = await browse(folder.path);
      const file = inside.data.files.find(f => f.name === 'folder-picture.3mf');
      assert(file && file.thumbnailUrl, `The 3MF should have a picture: ${JSON.stringify(inside.data.files)}`);
      assert(file.thumbnailUrl === folder.thumbnails[0], `File card picture ${file.thumbnailUrl} should be the store's ${folder.thumbnails[0]}`);
      const pic = await fetch(base + file.thumbnailUrl, { headers: { Cookie: session.cookie } });
      assert(pic.status === 200, `The file card's picture is not served: ${pic.status}`);
      // A picture taken from the 3MF whose file is gone is made again from the 3MF under
      // the same name, so the card shows it straight away and nothing asks for a missing file (#247).
      const picAbs = path.join(storeDir, decodeURIComponent(file.thumbnailUrl.replace('/store-files/', '')));
      fs.unlinkSync(picAbs);
      const catAgain = await browse(folder.path.slice(0, folder.path.lastIndexOf('/')));
      const folderAgain = catAgain.data.folders.find(f => f.model_id === modelId);
      assert(folderAgain && folderAgain.thumbnails[0] === folder.thumbnails[0], `The model folder's picture should be made again: ${JSON.stringify(folderAgain && folderAgain.thumbnails)}`);
      assert(fs.existsSync(picAbs), 'The missing picture was not made again');
      fs.unlinkSync(picAbs);
      const again = await browse(folder.path);
      const fileAgain = again.data.files.find(f => f.name === 'folder-picture.3mf');
      assert(fileAgain && fileAgain.thumbnailUrl === file.thumbnailUrl && fs.existsSync(picAbs), `The file card's missing picture should be made again: ${fileAgain && fileAgain.thumbnailUrl}`);
      const picAgain = await fetch(base + fileAgain.thumbnailUrl, { headers: { Cookie: session.cookie } });
      assert(picAgain.status === 200, `The picture made again is not served: ${picAgain.status}`);
      await api(`/api/models/${modelId}?deleteDisk=true`, { method: 'DELETE' });
    });

    await check('Folders: model and category folders carry size, dates, prints and creator for sorting', async () => {
      const top = await browse();
      const mini = top.data.folders.find(f => f.name === 'Miniatures & Figures');
      const cat = await browse(mini.path);
      const dragon = cat.data.folders.find(f => f.model_id === dragonId);
      const size = Buffer.byteLength(makeStl('dragon', 14));
      assert(dragon.size === size, `Model folder size should be its files' size ${size}, got ${dragon.size}`);
      assert(mini.size === size, `Category folder size should add up its models, got ${mini.size}`);
      assert(dragon.created_at && dragon.updated_at && mini.updated_at, `Dates missing: ${JSON.stringify(dragon)}`);
      assert(dragon.print_count === 0 && mini.print_count === 0, `Print counts wrong: ${dragon.print_count}, ${mini.print_count}`);
      assert('creator' in dragon, 'Model folders should say who made the model');
      const model = await browse(dragon.path);
      assert(model.data.files[0].created_at, 'Files should have a date to sort by');
    });

    await check('Folders: only LayerLoft\'s library is shown; folders on disk are not listed or opened', async () => {
      fs.mkdirSync(path.join(libDir, 'Disk Models'), { recursive: true });
      fs.writeFileSync(path.join(libDir, 'Disk Models', 'disk_part.stl'), makeStl('disk', 18));
      const top = await browse();
      const names = top.data.folders.map(f => f.name);
      assert(top.data.currentPath === '@store' && names.includes('Miniatures & Figures'), `The top should open the library: ${JSON.stringify(top.data).slice(0, 200)}`);
      assert(!names.includes('Disk Models') && !names.includes('store'), `Disk folders are shown: ${names.join(', ')}`);
      const disk = await browse('Disk Models');
      assert(disk.status === 404, `Opening a folder on disk should be refused, got ${disk.status}`);
      const tree = await api('/api/browse/tree');
      assert(tree.data.length === 1 && tree.data[0].path === '@store' && tree.data[0].children.some(c => c.name === 'Miniatures & Figures'), 'Tree should only have the library');
      const found = await api('/api/browse/search?q=dragon');
      assert(found.data.folders.some(f => f.path === dragonPath()), 'Search does not find library models');
      const diskFound = await api('/api/browse/search?q=disk');
      assert(diskFound.data.folders.length === 0 && diskFound.data.files.length === 0, `Search found folders on disk: ${JSON.stringify(diskFound.data)}`);
    });

    await check('Folders: moving a model folder onto a category changes its category, and nothing moves on disk', async () => {
      const before = snapshotTree(hashDir(dragonHash));
      const mv = await api('/api/browse/move', { method: 'POST', body: { source: dragonPath(), target: '@store/Mysteries' } });
      assert(mv.status === 200, `Move failed: ${mv.status} ${JSON.stringify(mv.data)}`);
      assert((await catOf(dragonId)).category_name === 'Mysteries', 'Category did not change');
      let meta = JSON.parse(fs.readFileSync(path.join(hashDir(dragonHash), 'meta.json'), 'utf8'));
      assert(meta.category === 'Mysteries', 'meta.json was not updated');
      const after = snapshotTree(hashDir(dragonHash));
      delete before['meta.json']; delete after['meta.json'];
      assert(JSON.stringify(before) === JSON.stringify(after), 'Model files changed on disk');

      const none = await api('/api/browse/bulk-move', { method: 'POST', body: { paths: [`@store/Mysteries/Dragon Bust #${dragonId}`], target: '@store/@none' } });
      assert(none.status === 200 && !(await catOf(dragonId)).category_name, 'Bulk move to No category failed');
      const back = await api('/api/browse/move', { method: 'POST', body: { source: `@store/@none/Dragon Bust #${dragonId}`, target: '@store/Miniatures & Figures' } });
      assert(back.status === 200 && (await catOf(dragonId)).category_name === 'Miniatures & Figures', 'Move back failed');

      const catIntoCat = await api('/api/browse/move', { method: 'POST', body: { source: '@store/Mysteries', target: '@store/Unsorted' } });
      assert(catIntoCat.status === 400, `Nesting categories should be refused, got ${catIntoCat.status}`);
      const toDisk = await api('/api/browse/move', { method: 'POST', body: { source: dragonPath(), target: 'Disk Models' } });
      assert(toDisk.status === 400 && fs.existsSync(hashDir(dragonHash)), `Moving a library model to disk should be refused, got ${toDisk.status}`);
      const fromDisk = await api('/api/browse/move', { method: 'POST', body: { source: 'Disk Models', target: '@store/Unsorted' } });
      assert(fromDisk.status === 400 && fs.existsSync(path.join(libDir, 'Disk Models', 'disk_part.stl')), `Moving a disk folder into the library should be refused, got ${fromDisk.status}`);
    });

    await check('Folders: new folders in the library are categories; bulk tag and category work on library folders', async () => {
      const mk = await api('/api/browse/mkdir', { method: 'POST', body: { parentPath: '@store', folderName: 'Favorites' } });
      assert(mk.status === 200, `mkdir failed: ${mk.status}`);
      assert((await browse('@store')).data.folders.some(f => f.name === 'Favorites' && f.itemCount === 0), 'New category folder not listed');
      assert((await api('/api/browse/mkdir', { method: 'POST', body: { parentPath: '@store', folderName: 'Favorites' } })).status === 409, 'Duplicate category not refused');
      assert((await api('/api/browse/mkdir', { method: 'POST', body: { parentPath: '@store/Favorites', folderName: 'Sub' } })).status === 400, 'Nested category not refused');
      assert(!fs.existsSync(path.join(libDir, '@store')), 'A folder named @store was made on disk');

      const tag = await api('/api/browse/bulk-tag', { method: 'POST', body: { paths: [dragonPath()], tags: ['NEW:painted'] } });
      assert(tag.status === 200, `bulk-tag failed: ${tag.status}`);
      const meta = JSON.parse(fs.readFileSync(path.join(hashDir(dragonHash), 'meta.json'), 'utf8'));
      assert(meta.tags.includes('painted'), 'Tag not written to meta.json');
      const favId = (await api('/api/categories')).data.find(c => c.name === 'Favorites').id;
      const cat = await api('/api/browse/bulk-category', { method: 'POST', body: { paths: ['@store/Mysteries'], category_id: favId } });
      assert(cat.status === 200 && cat.data.updated === 1, `bulk-category on a category folder failed: ${JSON.stringify(cat.data)}`);
      assert((await catOf(sortIds['Mystery Thing'])).category_name === 'Favorites', 'Model in the category folder did not move');
    });

    await check('Folders: deleting a category with models is refused; deleting a model folder removes the model and its hash folder', async () => {
      const full = await api('/api/browse/bulk-delete', { method: 'POST', body: { paths: ['@store/Favorites'] } });
      assert(full.status === 409 && (await catOf(sortIds['Mystery Thing'])).id, `Deleting a full category should be refused, got ${full.status}`);
      const mixed = await api('/api/browse/bulk-delete', { method: 'POST', body: { paths: ['@store/Mysteries', '@store/Nope'] } });
      assert(mixed.status === 404 && (await api('/api/categories')).data.some(c => c.name === 'Mysteries'), 'A bad path should stop the whole delete before anything is deleted');
      const empty = await api('/api/browse/bulk-delete', { method: 'POST', body: { paths: ['@store/Mysteries'] } });
      assert(empty.status === 200 && !(await api('/api/categories')).data.some(c => c.name === 'Mysteries'), 'Empty category was not deleted');
      const mysteryHash = sha256(makeStl('mystery', 15));
      const del = await api('/api/browse/bulk-delete', { method: 'POST', body: { paths: [`@store/Favorites/Mystery Thing #${sortIds['Mystery Thing']}`] } });
      assert(del.status === 200, `Model delete failed: ${del.status}`);
      assert((await api(`/api/models/${sortIds['Mystery Thing']}`)).status === 404, 'Model still exists');
      assert(!fs.existsSync(hashDir(mysteryHash)), 'Hash folder still exists');
    });

    await check('Folders: a bulk delete that is refused deletes nothing; a category goes with its models when all of them are selected', async () => {
      const a = await importFiles([['Bulk A/bulk_a.stl', makeStl('bulk-a', 21)]], { name: 'Bulk A', category: 'Bulk Test' });
      const b = await importFiles([['Bulk B/bulk_b.stl', makeStl('bulk-b', 22)]], { name: 'Bulk B', category: 'Bulk Test' });
      assert(a.data.status === 'imported' && b.data.status === 'imported', `Import failed: ${JSON.stringify([a.data, b.data])}`);
      const cat = (await browse('@store')).data.folders.find(f => f.name === 'Bulk Test');
      assert(cat && cat.itemCount === 2, `Expected a Bulk Test folder with 2 models: ${JSON.stringify(cat)}`);
      const inCat = (await browse(cat.path)).data.folders;
      const pathA = inCat.find(f => f.model_id === a.data.model_id).path;
      const pathB = inCat.find(f => f.model_id === b.data.model_id).path;
      const storeBefore = snapshotTree(storeDir);
      const refused = [
        [[pathA, cat.path], 409],
        [[pathA, '@store'], 400],
        [[pathA, `${pathB}/bulk_b.stl`], 400],
        [[pathA, '@store/@none'], 400]
      ];
      for (const [paths, status] of refused) {
        const res = await api('/api/browse/bulk-delete', { method: 'POST', body: { paths } });
        assert(res.status === status, `Expected ${status} for ${paths.join(' + ')}, got ${res.status} ${JSON.stringify(res.data)}`);
        assert((await api(`/api/models/${a.data.model_id}`)).status === 200, `Bulk Model A was deleted by a refused delete of ${paths.join(' + ')}`);
        assert(JSON.stringify(snapshotTree(storeDir)) === JSON.stringify(storeBefore), `The store changed after a refused delete of ${paths.join(' + ')}`);
      }
      const all = await api('/api/browse/bulk-delete', { method: 'POST', body: { paths: [cat.path, pathA, pathA, pathB] } });
      assert(all.status === 200, `Deleting a category with all its models failed: ${all.status} ${JSON.stringify(all.data)}`);
      assert((await api(`/api/models/${a.data.model_id}`)).status === 404 && (await api(`/api/models/${b.data.model_id}`)).status === 404, 'The selected models still exist');
      assert(!fs.existsSync(hashDir(a.data.hash)) && !fs.existsSync(hashDir(b.data.hash)), 'Hash folders of the selected models still exist');
      assert(!(await api('/api/categories')).data.some(c => c.name === 'Bulk Test'), 'The emptied category was not deleted');
    });

    await check('Folders: every request naming a folder on disk is refused, and nothing on disk changes', async () => {
      const diskBefore = snapshotTree(libDir);
      const refused = [
        ['/api/browse/bulk-delete', { paths: ['Disk Models'] }],
        ['/api/browse/bulk-delete', { paths: ['store'] }],
        ['/api/browse/bulk-delete', { paths: [path.join(libDir, 'Disk Models')] }],
        ['/api/browse/bulk-delete', { paths: ['@store/Unsorted', '../Disk Models'] }],
        ['/api/browse/move', { source: 'store', target: 'Disk Models' }],
        ['/api/browse/move', { source: 'Disk Models', target: 'store' }],
        ['/api/browse/move', { source: 'Disk Models/disk_part.stl', target: 'Elsewhere' }],
        ['/api/browse/bulk-move', { paths: ['Disk Models'], target: '@store/Unsorted' }],
        ['/api/browse/mkdir', { parentPath: 'store', folderName: 'x' }],
        ['/api/browse/mkdir', { parentPath: 'Disk Models', folderName: 'x' }],
        ['/api/browse/bulk-tag', { paths: ['store'], tags: ['NEW:x'] }],
        ['/api/browse/bulk-category', { paths: ['Disk Models'], category_id: null }]
      ];
      for (const [route, body] of refused) {
        const res = await api(route, { method: 'POST', body });
        assert(res.status === 400, `${route} ${JSON.stringify(body)} should be refused with 400, got ${res.status}`);
      }
      assert(JSON.stringify(snapshotTree(libDir)) === JSON.stringify(diskBefore), 'Something changed on disk');

      // A new folder with no parent is a category, not a folder on disk.
      const mk = await api('/api/browse/mkdir', { method: 'POST', body: { folderName: 'Top Level' } });
      assert(mk.status === 200 && (await api('/api/categories')).data.some(c => c.name === 'Top Level'), `mkdir with no parent should make a category: ${mk.status}`);
      assert(!fs.existsSync(path.join(libDir, 'Top Level')) && !fs.existsSync(path.join(dataDir, 'Top Level')), 'mkdir made a folder on disk');
      await api('/api/browse/bulk-delete', { method: 'POST', body: { paths: ['@store/Top Level'] } });

      const m = await api('/api/models', { method: 'POST', body: { name: 'Folder View Model', parent_folder: `@store/Unsorted` } });
      assert(m.status === 201 || m.status === 200, `Creating a model from a library folder failed: ${m.status} ${JSON.stringify(m.data)}`);
      assert(!fs.existsSync(path.join(libDir, '@store')), 'A model created from a library folder made a folder named @store on disk');
      assert(fs.readFileSync(path.join(libDir, 'Disk Models', 'disk_part.stl')).equals(Buffer.from(makeStl('disk', 18))), 'The file on disk changed');
      fs.rmSync(path.join(libDir, 'Disk Models'), { recursive: true, force: true });
    });

    // ─── Rebuild from disk ───────────────────────────────────────────────
    const rebuildScript = path.join(ROOT_DIR, 'scripts/rebuild-from-store.js');
    const runRebuild = (...args) => {
      try {
        const out = execFileSync(process.execPath, [rebuildScript, ...args], {
          cwd: ROOT_DIR, stdio: 'pipe',
          env: { ...process.env, DATA_DIR: dataDir, LIBRARY_PATH: libDir, STORE_PATH: storeDir, NODE_ENV: 'test' }
        });
        return { code: 0, out: out.toString() };
      } catch (e) {
        return { code: e.status, out: String(e.stdout || '') + String(e.stderr || '') };
      }
    };
    const snapshotModels = async () => {
      const out = {};
      for (const m of await listModels()) {
        const d = (await api(`/api/models/${m.id}`)).data;
        if (!d.content_hash) continue;
        out[d.content_hash] = {
          name: d.name, description: d.description || '', category: d.category_name || null,
          tags: (d.tags || []).map(t => t.name || t).sort(), thumbnail: d.thumbnail || null,
          printTips: d.print_tips || '', sourceUrl: d.source_url || '', creator: d.creator || '', license: d.license || '',
          preview: (d.files.find(f => f.id === d.preview_file_id) || {}).original_name || null,
          files: d.files.filter(f => !f.is_archive_entry).map(f => `${f.original_name}|${f.file_type}|${f.file_size}`).sort(),
          archiveEntries: d.files.filter(f => f.is_archive_entry).length
        };
      }
      return out;
    };
    const metaOf = hash => JSON.parse(fs.readFileSync(path.join(hashDir(hash), 'meta.json'), 'utf8'));

    const binHash = sha256(makeStl('gf-bin', 13));
    const binId = sortIds['Gridfinity Bin 2x3'];
    await check('Rebuild: edits made in the app reach meta.json', async () => {
      const put = await api(`/api/models/${binId}`, { method: 'PUT', body: { name: 'Traffic Cone XL', description: 'Edited', print_tips: '0.2 mm', source_url: 'https://example.com/cone', creator: 'Jane Maker', license: 'CC BY-SA 4.0', tags: ['NEW:road', 'NEW:orange'] } });
      assert(put.status === 200, `Edit failed: ${put.status}`);
      let meta = metaOf(binHash);
      assert(meta.name === 'Traffic Cone XL' && meta.description === 'Edited' && meta.printTips === '0.2 mm' && meta.sourceUrl === 'https://example.com/cone', `meta.json not updated after edit: ${JSON.stringify(meta)}`);
      assert(meta.creator === 'Jane Maker' && meta.license === 'CC BY-SA 4.0', `Creator and license are not in meta.json: ${meta.creator} ${meta.license}`);
      assert(JSON.stringify(meta.tags) === '["orange","road"]', `Tags in meta.json: ${meta.tags}`);

      const cats = (await api('/api/categories')).data;
      const tools = cats.find(c => c.name === 'Tools') || (await api('/api/categories', { method: 'POST', body: { name: 'Tools' } })).data;
      const bulk = await api('/api/models/bulk-update', { method: 'POST', body: { ids: [binId], category_id: tools.id, remove_tags: ['orange'] } });
      assert(bulk.status === 200, `Bulk update failed: ${bulk.status}`);
      meta = metaOf(binHash);
      assert(meta.category === 'Tools' && JSON.stringify(meta.tags) === '["road"]', `meta.json not updated after bulk update: ${meta.category} ${meta.tags}`);

      const ren = await api(`/api/categories/${tools.id}`, { method: 'PUT', body: { name: 'Road & Tools' } });
      assert(ren.status === 200 && metaOf(binHash).category === 'Road & Tools', 'Renaming a category did not reach meta.json');
      const roadTag = (await api('/api/tags')).data.find(t => t.name === 'road');
      assert((await api(`/api/tags/${roadTag.id}`, { method: 'DELETE' })).status === 200, 'Tag delete failed');
      assert(metaOf(binHash).tags.length === 0, 'Deleting a tag did not reach meta.json');

      // A model with more than one file: pick its second file as the preview.
      let multi = null;
      for (const m of await listModels()) {
        const d = (await api(`/api/models/${m.id}`)).data;
        const own = d.content_hash ? d.files.filter(f => !f.is_archive_entry && f.file_type !== 'image') : [];
        if (own.length > 1) { multi = { d, file: own.find(f => f.id !== d.preview_file_id) }; break; }
      }
      assert(multi, 'No stored model with two files to test the preview with');
      assert((await api(`/api/models/${multi.d.id}/preview-file`, { method: 'PUT', body: { file_id: multi.file.id } })).status === 200, 'Setting the preview file failed');
      const pf = metaOf(multi.d.content_hash).previewFile;
      assert(pf && pf.endsWith(path.basename(multi.file.filename)), `previewFile not in meta.json: ${pf}`);
    });

    await check('Rebuild: refuses to run while the server is running', async () => {
      const dbBefore = fs.readFileSync(path.join(dataDir, 'layerloft.db'));
      const r = runRebuild();
      assert(r.code === 1 && /is running on this data folder/.test(r.out), `Rebuild ran next to a running server: ${r.code} ${r.out}`);
      assert(Buffer.compare(dbBefore, fs.readFileSync(path.join(dataDir, 'layerloft.db'))) === 0, 'Database changed');
      assert(runRebuild('--nonsense').code === 2, 'An unknown option was accepted');
    });

    await check('Rebuild: after deleting the database, the rebuild restores the same model list from meta.json', async () => {
      const before = await snapshotModels();
      const storeBefore = snapshotTree(storeDir);
      assert(Object.keys(before).length >= 8, `Expected the stored models from the tests above, got ${Object.keys(before).length}`);
      await server.stop();
      assert(!fs.existsSync(path.join(dataDir, 'layerloft.pid')), 'The server did not remove its pid file on shutdown');
      fs.rmSync(path.join(dataDir, 'layerloft.db'));
      const r = runRebuild();
      assert(r.code === 0, `Rebuild failed: ${r.code} ${r.out}`);
      const n = Object.keys(before).length;
      assert(r.out.includes(`Found ${n} models in the store: ${n} restored, 0 already in the database, 0 failed.`), `Unexpected output: ${r.out}`);
      assert(JSON.stringify(snapshotTree(storeDir)) === JSON.stringify(storeBefore), 'The rebuild changed the store');

      server = await startTestServer({ dataDir, libDir, port, extraEnv: env });
      assert(server.ready, `Server did not start on the rebuilt database. Logs:\n${server.logs()}`);
      const reg = await fetch(`${base}/api/auth/register`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'storeadmin', password: 'Password123!', email: 'store@example.com' })
      });
      assert(reg.status === 201 || reg.status === 200, `Register after rebuild failed: ${reg.status}`);
      session = await loginSession(base, 'storeadmin', 'Password123!');
      const after = await snapshotModels();
      for (const [hash, m] of Object.entries(before)) {
        assert(JSON.stringify(after[hash]) === JSON.stringify(m), `Model ${m.name} differs after rebuild:\nbefore ${JSON.stringify(m)}\nafter  ${JSON.stringify(after[hash])}`);
      }
      assert(Object.keys(after).length === n, `Rebuild made ${Object.keys(after).length} models, expected ${n}`);
      const bin = (await listModels()).find(m => m.name === 'Traffic Cone XL');
      const binFiles = (await api(`/api/models/${bin.id}`)).data.files.filter(f => !f.is_archive_entry);
      for (const f of binFiles) {
        const dl = await sessionFetch(base, session, `/api/files/${f.id}/download`, { raw: true });
        assert(dl.status === 200 && dl.data.length === f.file_size, `${f.original_name} not served after rebuild`);
      }
      const top = await api('/api/browse?path=%40store');
      assert(top.data.currentPath === '@store' && top.data.folders.some(f => f.name === 'Road & Tools' && f.itemCount === 1), `The folders view does not show the rebuilt library: ${JSON.stringify(top.data).slice(0, 400)}`);
    });

    await check('Rebuild: running it on a database that has the models adds nothing; a broken meta.json is reported and the rest restored', async () => {
      await server.stop();
      const again = runRebuild();
      assert(again.code === 0 && / 0 restored, \d+ already in the database, 0 failed/.test(again.out), `Second rebuild was not a no-op: ${again.out}`);

      const metaPath = path.join(hashDir(binHash), 'meta.json');
      const good = fs.readFileSync(metaPath);
      fs.writeFileSync(metaPath, '{ broken');
      fs.rmSync(path.join(dataDir, 'layerloft.db'));
      const r = runRebuild();
      fs.writeFileSync(metaPath, good);
      assert(r.code === 1 && /could not restore .*meta\.json|could not restore/.test(r.out) && / 1 failed\./.test(r.out), `Broken meta.json not reported: ${r.out}`);
      assert(/\d+ restored/.test(r.out) && !/ 0 restored/.test(r.out), `The other models were not restored: ${r.out}`);
      server = await startTestServer({ dataDir, libDir, port, extraEnv: env });
      assert(server.ready, 'Server did not start after the partial rebuild');
    });
  } finally {
    await server.stop();
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {}
  }
}

// ─── SMART COLLECTIONS (#53) ────────────────────────────────────────────────

async function runBedCheckTests() {
  console.log('\n\x1b[1m[Bed check] Which printers a model fits on (#59)\x1b[0m');
  const BedCheck = require('../public/js/bed-check.js');
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  const { runMigrations, MIGRATIONS } = require('../server/migrations');
  const { fitsOnBed } = require('../server/utils/modelFilters');
  const { validateSmartRules, SmartRulesError } = require('../server/utils/smartRules');

  await check('Bed check: the whole plate, turned 90°, too tall, too big, and the largest object printed in batches', () => {
    const mk4 = { bed_width: 250, bed_depth: 210, bed_height: 220 };
    const fit = (size, printer) => JSON.stringify(BedCheck.fileFit(size, printer));
    assert(fit({ x: 250, y: 210, z: 220 }, mk4) === '{"status":"fits","rotated":false}', 'A part the size of the bed fits');
    assert(fit({ x: 250.004, y: 100, z: 10 }, mk4) === '{"status":"fits","rotated":false}', 'Rounding in the measurement should not make a part miss');
    assert(fit({ x: 200, y: 240, z: 10 }, mk4) === '{"status":"fits","rotated":true}', 'A part that fits turned 90° should say so');
    assert(fit({ x: 100, y: 100, z: 221 }, mk4) === '{"status":"tooTall","rotated":false}', 'A part taller than the printer is too tall');
    assert(fit({ x: 260, y: 100, z: 10 }, mk4) === '{"status":"tooBig","rotated":false}', 'A part wider than the bed either way is too big');
    assert(fit({ x: 400, y: 300, z: 50, largest: { x: 120, y: 80, z: 50 } }, mk4) === '{"status":"batches","rotated":false}', 'A plate whose largest object fits is printed in batches');
    assert(fit({ x: 400, y: 300, z: 50, largest: { x: 300, y: 80, z: 50 } }, mk4) === '{"status":"tooBig","rotated":false}', 'A plate whose largest object is too big does not fit');
    assert(fit({ x: 10, y: 10, z: 10 }, { bed_width: 100 }) === '{"status":"unknown","rotated":false}', 'A printer with no full bed size cannot be checked');
    assert(fit(null, mk4) === '{"status":"unknown","rotated":false}', 'A file with no size cannot be checked');
    assert(BedCheck.cleanSize({ x: -1, y: 2, z: 3 }) === null && BedCheck.cleanSize({ x: '5', y: 2, z: 3, largest: { x: 0 } }).largest === undefined, 'Sizes must be numbers above 0');
    const files = [{ file_type: 'stl', size: { x: 10, y: 10, z: 10 } }, { file_type: 'png' }];
    assert(BedCheck.modelFit(files, mk4) === 'fits', 'A picture has no size and does not count');
    assert(BedCheck.modelFit([...files, { file_type: '3mf', size: null }], mk4) === 'unknown', 'A 3D file not measured yet leaves the model unknown');
    assert(BedCheck.modelFit([...files, { file_type: 'obj', size: { x: 300, y: 10, z: 10 } }], mk4) === 'no', 'One 3D file that does not fit means the model does not');
    assert(BedCheck.sizeText({ x: 120, y: 80.25, z: 45 }) === '120.0 × 80.3 × 45.0 mm', BedCheck.sizeText({ x: 120, y: 80.25, z: 45 }));
  });

  await check('Bed check: the "Fits on" filter and smart rule find exactly the models the model page says fit', () => {
    const createTables = fs.readFileSync(path.join(ROOT_DIR, 'server/database.js'), 'utf8').match(/CREATE TABLE IF NOT EXISTS[\s\S]*?\n\s*\)/g);
    const db = new SQL.Database();
    for (const stmt of createTables) db.run(stmt);
    runMigrations(db, { migrations: MIGRATIONS });
    const models = [
      [{ type: 'stl', size: { x: 100, y: 50, z: 30 } }],
      [{ type: 'stl', size: { x: 50, y: 100, z: 30 } }, { type: 'image' }],
      [{ type: '3mf', size: { x: 400, y: 300, z: 30, largest: { x: 90, y: 90, z: 30 } } }],
      [{ type: '3mf', size: { x: 400, y: 300, z: 30, largest: { x: 200, y: 90, z: 30 } } }],
      [{ type: 'obj', size: { x: 10, y: 10, z: 250 } }],
      [{ type: 'stl', size: { x: 10, y: 10, z: 10 } }, { type: 'step', size: null }],
      [{ type: 'stl', size: { x: 10, y: 10, z: 10 } }, { type: 'STL', size: { x: 10, y: 10, z: 10 }, meta: 'not json' }],
      [{ type: 'image' }],
      [{ type: 'gcode' }, { type: 'stl', size: { x: 120, y: 120, z: 120 } }]
    ];
    const beds = [{ x: 120, y: 120, z: 120 }, { x: 100, y: 60, z: 40 }, { x: 60, y: 100, z: 250 }, { x: 400, y: 300, z: 300 }];
    models.forEach((files, i) => {
      db.run('INSERT INTO models (name) VALUES (?)', [`M${i}`]);
      const id = i + 1;
      files.forEach(f => db.run('INSERT INTO files (model_id, filename, original_name, file_type, metadata) VALUES (?, ?, ?, ?, ?)', [id, 'f', 'f', f.type, f.meta || JSON.stringify(f.size ? { size: f.size, upAxis: 'z' } : {})]));
    });
    for (const bed of beds) {
      const printer = { bed_width: bed.x, bed_depth: bed.y, bed_height: bed.z };
      const expected = models.map((files, i) => {
        const list = files.map(f => ({ file_type: f.type.toLowerCase(), size: f.meta ? null : f.size }));
        return BedCheck.modelFit(list, printer) === 'fits' ? i + 1 : null;
      }).filter(Boolean);
      const cond = fitsOnBed(bed);
      const res = db.exec(`SELECT m.id FROM models m WHERE ${cond.sql} ORDER BY m.id`, cond.params);
      const got = res.length ? res[0].values.map(r => r[0]) : [];
      assert(JSON.stringify(got) === JSON.stringify(expected), `Bed ${JSON.stringify(bed)}: the filter found [${got}], the model page says [${expected}]`);
    }

    const ok = validateSmartRules({ match: 'all', rules: [{ field: 'fitsOn', op: 'is', value: '1734300000000' }] });
    assert(ok.rules[0].value === '1734300000000', 'A printer id should be kept as text');
    for (const value of ['', 'a b', "x'; DROP TABLE models; --", 5.5, null, 'x'.repeat(41)]) {
      let refused = false;
      try { validateSmartRules({ rules: [{ field: 'fitsOn', op: 'is', value }] }); } catch (e) { refused = e instanceof SmartRulesError; }
      assert(refused, `A printer value of ${JSON.stringify(value)} should be refused`);
    }
  });
}

async function runSmartCollectionTests() {
  console.log('\n\x1b[1m[Smart collections] Rules, migration 7 and the collection routes\x1b[0m');
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  const { runMigrations, getSchemaVersion, tableColumns, MIGRATIONS } = require('../server/migrations');
  const { modelListConditions } = require('../server/utils/modelFilters');
  const { validateSmartRules, smartCollectionWhere, SmartRulesError } = require('../server/utils/smartRules');

  // A new database as database.js makes it: its CREATE TABLE statements, then every migration.
  const createTables = fs.readFileSync(path.join(ROOT_DIR, 'server/database.js'), 'utf8')
    .match(/CREATE TABLE IF NOT EXISTS[\s\S]*?\n\s*\)/g);
  function freshDb(migrations = MIGRATIONS) {
    const db = new SQL.Database();
    for (const stmt of createTables) db.run(stmt);
    runMigrations(db, { migrations });
    return db;
  }
  const rows = (db, sql, params = []) => {
    const res = db.exec(sql, params);
    return res.length ? res[0].values : [];
  };

  await check('Smart collections: migration 7 adds projects.smart_rules on a new database', () => {
    assert(createTables && createTables.length >= 8, 'Could not read the CREATE TABLE statements of database.js');
    const db = freshDb();
    assert(getSchemaVersion(db) >= 7, `Expected schema version 7 or later, got ${getSchemaVersion(db)}`);
    assert(tableColumns(db, 'projects').includes('smart_rules'), 'projects.smart_rules missing on a new database');
    assert(!/smart_rules/.test(createTables.join('\n')), 'smart_rules belongs in a migration, not in the CREATE TABLE of database.js');
  });

  await check('Smart collections: migration 7 upgrades an older database and keeps every collection and its models', () => {
    const db = freshDb(MIGRATIONS.filter(m => m.version < 7));
    assert(!tableColumns(db, 'projects').includes('smart_rules'), 'The older database should not have smart_rules yet');
    db.run("INSERT INTO users (username, password_hash, role) VALUES ('old', 'x', 'admin')");
    db.run("INSERT INTO models (name, user_id) VALUES ('Old Model', 1)");
    db.run("INSERT INTO projects (name, description, user_id, visibility) VALUES ('Old Public', 'kept', 1, 'public'), ('Old Private', '', 1, 'private')");
    db.run('INSERT INTO project_models (project_id, model_id) VALUES (1, 1), (2, 1)');
    const before = JSON.stringify(rows(db, 'SELECT id, name, description, user_id, visibility, created_at FROM projects ORDER BY id'));
    const result = runMigrations(db);
    assert(result.applied.includes(7), `Migration 7 should run, ran ${result.applied.join(',')}`);
    assert(JSON.stringify(rows(db, 'SELECT id, name, description, user_id, visibility, created_at FROM projects ORDER BY id')) === before, 'Collections changed during migration 7');
    assert(rows(db, 'SELECT COUNT(*) FROM project_models')[0][0] === 2, 'Collection models were lost');
    assert(rows(db, 'SELECT COUNT(*) FROM projects WHERE smart_rules IS NULL')[0][0] === 2, 'Existing collections should stay normal collections (smart_rules NULL)');
  });

  // A small library to compare the smart rules with the Models page search.
  const db = freshDb();
  db.run("INSERT INTO users (username, password_hash, role) VALUES ('admin', 'x', 'admin'), ('alice', 'x', 'uploader'), ('bob', 'x', 'uploader')");
  db.run("INSERT INTO categories (name) VALUES ('Tools'), ('Toys')");
  db.run("INSERT INTO tags (name) VALUES ('multicolor'), ('old'), ('gridfinity')");
  const addModel = (name, { user = 1, cat = null, tags = [], creator = null, license = null, meta = '{}', created = null, parent = null, files = [], printed = false } = {}) => {
    db.run('INSERT INTO models (name, user_id, category_id, creator, license, custom_meta, parent_id) VALUES (?, ?, ?, ?, ?, ?, ?)', [name, user, cat, creator, license, meta, parent]);
    const id = rows(db, 'SELECT last_insert_rowid()')[0][0];
    if (created) db.run('UPDATE models SET created_at = ? WHERE id = ?', [created, id]);
    tags.forEach(t => db.run('INSERT INTO model_tags (model_id, tag_id) VALUES (?, ?)', [id, t]));
    files.forEach(([type, size, entry]) => db.run('INSERT INTO files (model_id, filename, original_name, file_type, file_size, is_archive_entry) VALUES (?, ?, ?, ?, ?, ?)', [id, `${name}.${type}`, `${name}.${type}`, type, size, entry ? 1 : 0]));
    if (printed) db.run('INSERT INTO print_history (model_id) VALUES (?)', [id]);
    return id;
  };
  const MB = 1024 * 1024;
  const benchy = addModel('Benchy', { cat: 1, tags: [1, 3], creator: 'CreativeTools', license: 'CC-BY 4.0', meta: '{"Nozzle":"0.4 mm","Layer":"0.2"}', files: [['stl', 2 * MB], ['3mf', 60 * MB]], printed: true });
  const cone = addModel('Cone', { user: 2, cat: 2, tags: [2], creator: 'alice', license: 'CC0', meta: '{"Nozzle":"0.6 mm"}', created: '2020-01-05 10:00:00', files: [['stl', 1 * MB]] });
  const plain = addModel('Plain Box', { user: 3, meta: 'not json', created: '2021-06-01T08:00:00.000Z', files: [['zip', 10 * MB], ['stl', 70 * MB, true]] });
  const vase = addModel('Multicolor vase', { tags: [1], license: 'CC-BY-NC', files: [['3mf', 5 * MB]], printed: true });
  addModel('Benchy v2', { cat: 1, tags: [1], parent: benchy });
  const all = [benchy, cone, plain, vase];
  const ids = (where, params) => rows(db, `SELECT m.id FROM models m${where ? ` WHERE ${where}` : ''} ORDER BY m.id`, params).map(r => r[0]);
  const searchIds = query => { const { conds, params } = modelListConditions(query); return ids(conds.join(' AND '), params); };
  const admin = { id: 1, role: 'admin' };
  const smartIds = (rules, viewer = admin) => { const { where, params } = smartCollectionWhere(validateSmartRules(rules), viewer); return ids(where, params); };
  const same = (a, b, what) => assert(JSON.stringify(a) === JSON.stringify(b), `${what}: expected [${b}], got [${a}]`);

  await check('Smart collections: each rule finds the same models as the matching search or filter on the Models page', () => {
    const pairs = [
      [{ tag: '1' }, [{ field: 'tag', op: 'is', value: 1 }]],
      [{ tag: 'untagged' }, [{ field: 'tag', op: 'isEmpty' }]],
      [{ category: '1' }, [{ field: 'category', op: 'is', value: 1 }]],
      [{ category: 'uncategorized' }, [{ field: 'category', op: 'isEmpty' }]],
      [{ format: '3mf' }, [{ field: 'fileType', op: 'is', value: '3mf' }]],
      [{ user: '2' }, [{ field: 'uploader', op: 'is', value: 2 }]],
      [{ printed: 'true' }, [{ field: 'printed', op: 'is', value: true }]],
      [{ printed: 'false' }, [{ field: 'printed', op: 'is', value: 'false' }]],
      [{ search: 'tag:multi' }, [{ field: 'tag', op: 'contains', value: 'multi' }]],
      [{ search: '-tag:old' }, [{ field: 'tag', op: 'notContains', value: 'old' }]],
      [{ search: 'cat:too' }, [{ field: 'category', op: 'contains', value: 'too' }]],
      [{ search: 'license:cc-by' }, [{ field: 'license', op: 'contains', value: 'cc-by' }]],
      [{ search: 'tag:multi format:3mf -tag:old vase' }, [{ field: 'search', op: 'matches', value: 'tag:multi format:3mf -tag:old vase' }]],
      [{ search: 'benchy' }, [{ field: 'search', op: 'matches', value: 'benchy' }]],
      [{ tag: '1', format: 'stl', printed: 'true' }, [{ field: 'tag', op: 'is', value: 1 }, { field: 'fileType', op: 'is', value: 'stl' }, { field: 'printed', op: 'is', value: true }]],
      [{ search: 'creator:alice', user: '2' }, [{ field: 'search', op: 'matches', value: 'creator:alice' }, { field: 'uploader', op: 'is', value: 2 }]]
    ];
    for (const [query, rules] of pairs) {
      const expected = searchIds(query);
      same(smartIds({ match: 'all', rules }), expected, `Rules ${JSON.stringify(rules)} vs search ${JSON.stringify(query)}`);
    }
    // "Any of" is the models either rule finds; versions are left out as on the Models page.
    same(smartIds({ match: 'any', rules: [{ field: 'tag', op: 'is', value: 2 }, { field: 'fileType', op: 'is', value: 'zip' }] }), [cone, plain], 'Any of two rules');
    assert(!smartIds({ match: 'all', rules: [{ field: 'tag', op: 'is', value: 1 }] }).includes(benchy + 4), 'An older version of a model should not be in a smart collection');
  });

  await check('Smart collections: file size, date added, creator, license and custom field rules', () => {
    same(smartIds({ rules: [{ field: 'fileSize', op: 'greaterThan', value: 50 }] }), [benchy], 'Size over 50 MB (a file inside a ZIP is not counted twice)');
    same(smartIds({ rules: [{ field: 'fileSize', op: 'lessThan', value: '6' }] }), [cone, vase], 'Size under 6 MB');
    same(smartIds({ rules: [{ field: 'dateAdded', op: 'inLastDays', value: 7 }] }), [benchy, vase], 'Added in the last 7 days');
    same(smartIds({ rules: [{ field: 'dateAdded', op: 'before', value: '2021-01-01' }] }), [cone], 'Added before 2021');
    same(smartIds({ rules: [{ field: 'dateAdded', op: 'after', value: '2021-05-31' }] }), [benchy, plain, vase], 'Added after 31 May 2021 (an ISO date is read too)');
    same(smartIds({ rules: [{ field: 'creator', op: 'is', value: 'creativetools' }] }), [benchy], 'Creator is (any case)');
    same(smartIds({ rules: [{ field: 'creator', op: 'isEmpty' }] }), [plain, vase], 'Creator is empty');
    same(smartIds({ rules: [{ field: 'license', op: 'notContains', value: 'NC' }] }), [benchy, cone, plain], 'License does not contain NC');
    same(smartIds({ rules: [{ field: 'customField', op: 'contains', key: 'nozzle', value: '0.4' }] }), [benchy], 'Custom field contains (field name in any case)');
    same(smartIds({ rules: [{ field: 'customField', op: 'is', key: 'Layer', value: '0.2' }] }), [benchy], 'Custom field is');
    same(smartIds({ rules: [{ field: 'customField', op: 'isSet', key: 'Nozzle' }] }), [benchy, cone], 'Custom field is filled in');
    same(smartIds({ rules: [{ field: 'customField', op: 'isNotSet', key: 'Nozzle' }] }), [plain, vase], 'Custom field is empty (custom fields that are not JSON count as none)');
    same(smartIds({ rules: [{ field: 'category', op: 'isNot', value: 1 }] }), [cone, plain, vase], 'Category is not');
    same(smartIds({ rules: [{ field: 'uploader', op: 'isNot', value: 1 }] }), [cone, plain], 'Uploader is not');
  });

  await check('Smart collections: wrong rules are refused with a reason, and values never become SQL', () => {
    const bad = [
      [null, 'not valid'], ['{nope', 'not valid'], [{ match: 'all', rules: [] }, 'at least one rule'],
      [{ match: 'some', rules: [{ field: 'tag', op: 'isEmpty' }] }, 'Match must be'],
      [{ rules: [{ field: 'name; DROP TABLE models', op: 'is', value: 1 }] }, 'unknown field'],
      [{ rules: [{ field: '__proto__', op: 'is', value: 1 }] }, 'unknown field'],
      [{ rules: [{ field: 'tag', op: 'constructor' }] }, "operator its field doesn't have"],
      [{ rules: [{ field: 'tag', op: 'is', value: '1 OR 1=1' }] }, 'choice from the list'],
      [{ rules: [{ field: 'fileSize', op: 'greaterThan', value: 'big' }] }, 'size in MB'],
      [{ rules: [{ field: 'dateAdded', op: 'inLastDays', value: 1.5 }] }, 'whole number of days'],
      [{ rules: [{ field: 'dateAdded', op: 'before', value: "2020-01-01' OR 1=1" }] }, 'date'],
      [{ rules: [{ field: 'fileType', op: 'is', value: 'st l' }] }, 'file type'],
      [{ rules: [{ field: 'customField', op: 'isSet' }] }, 'custom field name'],
      [{ rules: [{ field: 'printed', op: 'is', value: 'maybe' }] }, 'yes or no'],
      [{ rules: [{ field: 'creator', op: 'contains', value: 'x'.repeat(201) }] }, 'longer than'],
      [{ rules: Array.from({ length: 21 }, () => ({ field: 'tag', op: 'isEmpty' })) }, 'at most 20']
    ];
    for (const [input, reason] of bad) {
      let err = null;
      try { validateSmartRules(input); } catch (e) { err = e; }
      assert(err instanceof SmartRulesError && err.message.includes(reason), `${JSON.stringify(input)} should be refused (${reason}), got ${err ? err.message : 'accepted'}`);
    }
    // Text that looks like SQL is only ever a value to look for.
    same(smartIds({ rules: [{ field: 'tag', op: 'contains', value: "x') OR 1=1 --" }] }), [], 'SQL in a value');
    same(smartIds({ rules: [{ field: 'customField', op: 'isSet', key: "Nozzle') OR 1=1 --" }] }), [], 'SQL in a custom field name');
    assert(rows(db, 'SELECT COUNT(*) FROM models')[0][0] === 5, 'The models table should be untouched');
    const stored = validateSmartRules({ rules: [{ field: 'tag', op: 'isEmpty', value: 'ignored', extra: 'dropped' }] });
    same(JSON.stringify(stored), JSON.stringify({ match: 'all', rules: [{ field: 'tag', op: 'isEmpty' }] }), 'Rules are stored without values an operator does not take');
  });

  await check('Smart collections: a model only in private collections is left out unless the viewer may open it', () => {
    db.run("INSERT INTO projects (name, user_id, visibility) VALUES ('Alice private', 2, 'private'), ('Admin public', 1, 'public')");
    const alicePrivate = rows(db, "SELECT id FROM projects WHERE name='Alice private'")[0][0];
    const adminPublic = rows(db, "SELECT id FROM projects WHERE name='Admin public'")[0][0];
    db.run('INSERT INTO project_models (project_id, model_id) VALUES (?, ?), (?, ?), (?, ?)', [alicePrivate, benchy, alicePrivate, vase, adminPublic, vase]);
    const rules = { rules: [{ field: 'tag', op: 'is', value: 1 }] };
    same(smartIds(rules, admin), [benchy, vase], 'An admin sees every model');
    same(smartIds(rules, { id: 3, role: 'uploader' }), [vase], 'Bob does not see a model only in Alice\'s private collection, but sees one that is in a public collection too');
    same(smartIds(rules, { id: 2, role: 'uploader' }), [benchy, vase], 'Alice sees the model in her own private collection');
    same(smartIds({ rules: [{ field: 'uploader', op: 'is', value: 1 }] }, { id: 3, role: 'viewer' }), [vase], 'A viewer is held to the same rule');
    db.run('DELETE FROM project_models');
    db.run('DELETE FROM projects');
  });

  // The routes, on a real server.
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-smart-'));
  const dataDir = path.join(tmpRoot, 'data');
  const libDir = path.join(tmpRoot, 'library');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(libDir, { recursive: true });
  const server = await startTestServer({ dataDir, libDir });
  const base = server.baseUrl;
  const sessions = {};
  const as = (who, endpoint, opts) => sessionFetch(base, sessions[who], endpoint, opts);
  try {
    await check('Smart collections: the server starts on a new database with smart collections', async () => {
      assert(server.ready, `Server did not start:\n${server.logs()}`);
      const reg = await sessionFetch(base, null, '/api/auth/register', { method: 'POST', body: { username: 'smart_admin', email: 'a@test.local', password: 'Password123!' } });
      assert(reg.status === 201 || reg.status === 200, `Register failed: ${reg.status} ${JSON.stringify(reg.data)}`);
      sessions.admin = await loginSession(base, 'smart_admin', 'Password123!');
      await as('admin', '/api/settings/system', { method: 'POST', body: { open_registration: 'true' } });
      for (const name of ['smart_alice', 'smart_bob']) {
        const r = await sessionFetch(base, null, '/api/auth/register', { method: 'POST', body: { username: name, email: `${name}@test.local`, password: 'Password123!' } });
        assert(r.status === 201 || r.status === 200, `Register ${name} failed: ${r.status} ${JSON.stringify(r.data)}`);
        sessions[name.replace('smart_', '')] = await loginSession(base, name, 'Password123!');
      }
    });

    const made = {};
    const makeModel = async (who, name, tags, extra = {}) => {
      const r = await as(who, '/api/models', { method: 'POST', body: { name, tags: tags.map(t => `NEW:${t}`), ...extra } });
      assert(r.status === 201, `Creating ${name} failed: ${r.status} ${JSON.stringify(r.data)}`);
      made[name] = r.data.id;
      return r.data.id;
    };
    const modelIdsOf = list => (list || []).map(m => m.id).sort((a, b) => a - b);
    let smartId;
    let alicePrivateId;

    await check('Smart collections: a smart collection holds the models its rules find, the same as the search, and stays up to date', async () => {
      await makeModel('admin', 'Smart Benchy', ['multicolor', 'boat']);
      await makeModel('admin', 'Smart Cube', ['cubeonly']);
      await makeModel('alice', 'Alice Secret Vase', ['multicolor']);
      await makeModel('alice', 'Alice Shared Vase', ['multicolor']);
      const upload = new FormData();
      upload.append('files', new Blob([makeStl('smart-benchy')]), 'benchy.stl');
      const up = await as('admin', `/api/models/${made['Smart Benchy']}/files`, { method: 'POST', body: upload });
      assert(up.status === 201, `Upload failed: ${up.status} ${JSON.stringify(up.data)}`);

      // Alice keeps one model in her private collection only, and another in a public one too.
      const priv = await as('alice', '/api/projects', { method: 'POST', body: { name: 'Alice Private', visibility: 'private' } });
      alicePrivateId = priv.data.id;
      const pub = await as('alice', '/api/projects', { method: 'POST', body: { name: 'Alice Public' } });
      await as('alice', `/api/projects/${alicePrivateId}/models/bulk`, { method: 'POST', body: { model_ids: [made['Alice Secret Vase'], made['Alice Shared Vase']] } });
      await as('alice', `/api/projects/${pub.data.id}/models`, { method: 'POST', body: { model_id: made['Alice Shared Vase'] } });

      const rules = { match: 'all', rules: [{ field: 'tag', op: 'contains', value: 'multicolor' }] };
      const preview = await as('admin', '/api/projects/smart-preview', { method: 'POST', body: { smart_rules: rules } });
      assert(preview.status === 200 && preview.data.count === 3, `Expected a live count of 3, got ${preview.status} ${JSON.stringify(preview.data)}`);
      const created = await as('admin', '/api/projects', { method: 'POST', body: { name: 'Multicolor', smart_rules: rules } });
      assert(created.status === 201 && created.data.is_smart === true, `Creating the smart collection failed: ${created.status} ${JSON.stringify(created.data)}`);
      smartId = created.data.id;

      const detail = await as('admin', `/api/projects/${smartId}`);
      const search = await as('admin', `/api/models?search=${encodeURIComponent('tag:multicolor')}&limit=100`);
      same(modelIdsOf(detail.data.models), modelIdsOf(search.data.models), 'The smart collection vs the search tag:multicolor');
      assert(detail.data.is_smart && detail.data.smart_rules.rules[0].value === 'multicolor', 'The collection should come with its rules');
      const benchyCard = detail.data.models.find(m => m.id === made['Smart Benchy']);
      assert(benchyCard && benchyCard.stl_file && benchyCard.file_types.includes('stl'), 'Smart collection cards should get the same preview data as normal ones');
      assert(detail.data.total_files === 1, `Expected the file count of the smart collection's models, got ${detail.data.total_files}`);

      // A new model with the tag is in it straight away.
      await makeModel('admin', 'Smart New Multicolor', ['multicolor']);
      const again = await as('admin', `/api/projects/${smartId}`);
      assert(again.data.models.some(m => m.id === made['Smart New Multicolor']), 'A new matching model should be in the smart collection at once');
      const list = await as('admin', '/api/projects');
      const entry = list.data.find(p => p.id === smartId);
      assert(entry && entry.is_smart && entry.model_count === 4, `Expected the collection list to count 4 models, got ${JSON.stringify(entry)}`);
      assert(list.data.filter(p => p.id !== smartId).every(p => p.is_smart === false && p.smart_rules === null), 'Normal collections should say they are not smart');

      // The ZIP has the files of the models the rules find.
      const zip = await as('admin', `/api/projects/${smartId}/download`, { raw: true });
      assert(zip.status === 200, `ZIP download failed: ${zip.status}`);
      const names = new AdmZip(zip.data).getEntries().map(e => e.entryName);
      assert(names.some(n => n.endsWith('benchy.stl')), `The ZIP should hold the Benchy's file, has: ${names.join(', ')}`);
    });

    await check('Smart collections: the MCP server lists a smart collection with the models its rules find, as the account asking sees them', async () => {
      const call = async (who, id, name, args) => {
        const res = await as(who, '/api/mcp', { method: 'POST', body: { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } } });
        assert(res.status === 200 && res.data.result, `MCP ${name} failed: ${res.status} ${JSON.stringify(res.data)}`);
        return JSON.parse(res.data.result.content[0].text);
      };
      // The admin sees all four; Bob not Alice Secret Vase, which is only in her private collection.
      const all4 = [made['Smart Benchy'], made['Alice Secret Vase'], made['Alice Shared Vase'], made['Smart New Multicolor']];
      const forBob = [made['Smart Benchy'], made['Alice Shared Vase'], made['Smart New Multicolor']];
      for (const [who, expected] of [['admin', all4], ['bob', forBob]]) {
        const listed = await call(who, 91, 'list_collections', {});
        const entry = listed.collections.find(c => c.id === smartId);
        assert(entry && entry.is_smart === true && entry.model_count === expected.length, `MCP list_collections should count ${expected.length} models in the smart collection for ${who}, got ${JSON.stringify(entry)}`);
        assert(!('smart_rules' in entry), 'MCP list_collections should not pass on the stored rules text');
        const one = await call(who, 92, 'get_collection', { collection_id: smartId });
        same(one.models.map(m => m.id).sort((a, b) => a - b), [...expected].sort((a, b) => a - b), `MCP get_collection for the smart collection, as ${who}`);
        assert(one.is_smart === true && one.model_count === expected.length, `MCP get_collection should say it is smart and count its models, got ${JSON.stringify(one)}`);
      }
    });

    // #103: the MCP server needs an account and follows its rules, as the web pages do.
    await check('MCP server: needs a login or an API key, and the account\'s own rules apply (private collections, who may change a model)', async () => {
      const rpc = (id, method, params) => ({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });
      const tool = (id, name, args) => rpc(id, 'tools/call', { name, arguments: args });
      const withKey = async (key, body, endpoint = '/api/mcp') => {
        const res = await fetch(`${base}${endpoint}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify(body) });
        return { status: res.status, data: await res.json().catch(() => ({})) };
      };
      const result = r => {
        assert(r.status === 200 && r.data.result, `MCP call failed: ${r.status} ${JSON.stringify(r.data)}`);
        const text = r.data.result.content[0].text;
        return r.data.result.isError ? { error: text } : JSON.parse(text);
      };

      // No account: every endpoint refuses, and nothing is changed.
      for (const endpoint of ['/api/mcp', '/api/mcp/messages']) {
        const anon = await withKey(null, tool(1, 'update_model', { model_id: made['Smart Benchy'], name: 'Hacked' }), endpoint);
        assert(anon.status === 401, `${endpoint} without an account should be refused, got ${anon.status} ${JSON.stringify(anon.data)}`);
      }
      const sse = await fetch(`${base}/api/mcp/sse`);
      assert(sse.status === 401, `The SSE endpoint without an account should be refused, got ${sse.status}`);
      try { await sse.body?.cancel(); } catch (e) {}
      assert((await withKey('not-a-key', rpc(2, 'tools/list'))).status === 401, 'A wrong API key should be refused');
      assert((await as('admin', '/api/models/' + made['Smart Benchy'])).data.name === 'Smart Benchy', 'A refused MCP call must not change the model');
      // A logged-in browser needs its CSRF token, as on the other pages.
      const noCsrf = await sessionFetch(base, { cookie: sessions.bob.cookie }, '/api/mcp', { method: 'POST', body: rpc(3, 'ping') });
      assert(noCsrf.status === 403, `A login cookie without the CSRF token should be refused, got ${noCsrf.status}`);
      assert((await as('bob', '/api/mcp', { method: 'POST', body: rpc(4, 'ping') })).status === 200, 'A logged-in browser with its CSRF token should be let in');

      // API keys, as made under Profile > API & Integrations.
      const keyOf = async who => {
        const r = await as(who, '/api/auth/api-key', { method: 'POST' });
        assert(r.status === 200 && r.data.api_key, `Making ${who}'s API key failed: ${r.status} ${JSON.stringify(r.data)}`);
        return r.data.api_key;
      };
      const keys = { admin: await keyOf('admin'), alice: await keyOf('alice'), bob: await keyOf('bob') };
      const listed = await withKey(keys.bob, rpc(5, 'tools/list'));
      assert(listed.status === 200 && listed.data.result.tools.some(t => t.name === 'search_models'), `An API key should be let in, got ${listed.status} ${JSON.stringify(listed.data)}`);

      // Bob: Alice's private collection and the model only in it stay hidden.
      const bobCollections = result(await withKey(keys.bob, tool(6, 'list_collections', {}))).collections;
      assert(!bobCollections.some(c => c.id === alicePrivateId), 'Bob should not see Alice\'s private collection in list_collections');
      const bobPrivate = result(await withKey(keys.bob, tool(7, 'get_collection', { collection_id: alicePrivateId })));
      assert(/private collection/i.test(bobPrivate.error || ''), `Bob should not open Alice's private collection, got ${JSON.stringify(bobPrivate)}`);
      const bobSearch = result(await withKey(keys.bob, tool(8, 'search_models', { query: 'Vase', limit: 50 })));
      assert(!bobSearch.models.some(m => m.id === made['Alice Secret Vase']) && bobSearch.models.some(m => m.id === made['Alice Shared Vase']), `Bob's search should leave out only the model in Alice's private collection, got ${JSON.stringify(bobSearch)}`);
      const bobDetail = result(await withKey(keys.bob, tool(9, 'get_model_details', { model_id: made['Alice Secret Vase'] })));
      assert(/private model/i.test(bobDetail.error || ''), `Bob should not get the details of Alice's private model, got ${JSON.stringify(bobDetail)}`);
      // The same answer as the web page for each model.
      for (const name of ['Alice Secret Vase', 'Alice Shared Vase', 'Smart Benchy']) {
        const page = await as('bob', `/api/models/${made[name]}`);
        const mcp = result(await withKey(keys.bob, tool(10, 'get_model_details', { model_id: made[name] })));
        assert((page.status === 200) === !mcp.error, `${name}: the model page gives ${page.status}, MCP gives ${JSON.stringify(mcp).slice(0, 120)}`);
      }

      // Alice and the admin see her private collection and its models.
      assert(result(await withKey(keys.alice, tool(11, 'list_collections', {}))).collections.some(c => c.id === alicePrivateId), 'Alice should see her own private collection');
      assert(result(await withKey(keys.alice, tool(12, 'get_collection', { collection_id: alicePrivateId }))).models.some(m => m.id === made['Alice Secret Vase']), 'Alice should see the models in her private collection');
      assert(!result(await withKey(keys.admin, tool(13, 'get_model_details', { model_id: made['Alice Secret Vase'] }))).error, 'The admin should see every model');

      // update_model: only the model's owner or an admin.
      const bobEdit = result(await withKey(keys.bob, tool(14, 'update_model', { model_id: made['Smart Benchy'], name: 'Bob Was Here' })));
      assert(/owner or an admin/.test(bobEdit.error || ''), `Bob should not change the admin's model, got ${JSON.stringify(bobEdit)}`);
      assert((await as('admin', `/api/models/${made['Smart Benchy']}`)).data.name === 'Smart Benchy', 'A refused update_model must not change the model');
      const aliceEdit = result(await withKey(keys.alice, tool(15, 'update_model', { model_id: made['Alice Shared Vase'], print_tips: 'Vase mode' })));
      assert(aliceEdit.success === true, `Alice should change her own model, got ${JSON.stringify(aliceEdit)}`);
      const adminEdit = result(await withKey(keys.admin, tool(16, 'update_model', { model_id: made['Alice Shared Vase'], print_tips: 'Vase mode, 0.6 nozzle' })));
      assert(adminEdit.success === true, `The admin should change any model, got ${JSON.stringify(adminEdit)}`);
      assert((await as('alice', `/api/models/${made['Alice Shared Vase']}`)).data.print_tips === 'Vase mode, 0.6 nozzle', 'update_model should save the print tips');
      // A model in the store gets the change in its meta.json too, so a rebuild keeps it (#112).
      const benchyBefore = (await as('admin', `/api/models/${made['Smart Benchy']}`)).data;
      assert(benchyBefore.content_hash && benchyBefore.library_path, 'Smart Benchy should be in the store');
      const storeEdit = result(await withKey(keys.admin, tool(30, 'update_model', { model_id: made['Smart Benchy'], print_tips: 'Brim on' })));
      assert(storeEdit.success === true, `The admin's update_model on Smart Benchy failed: ${JSON.stringify(storeEdit)}`);
      const benchyMeta = JSON.parse(fs.readFileSync(path.join(benchyBefore.library_path, 'meta.json'), 'utf8'));
      assert(benchyMeta.printTips === 'Brim on', `meta.json should have the new print tips, got ${JSON.stringify(benchyMeta.printTips)}`);
      const benchyAfter = (await as('admin', `/api/models/${made['Smart Benchy']}`)).data;
      assert(benchyAfter.updated_at && benchyAfter.updated_at >= benchyBefore.updated_at, 'update_model should set updated_at');

      // A viewer may read but not change anything; the role counts as it is now, not as when the key was made.
      const bobId = (await as('admin', '/api/users')).data.find(u => u.username === 'smart_bob').id;
      const toViewer = await as('admin', `/api/users/${bobId}/role`, { method: 'PUT', body: { role: 'viewer' } });
      assert(toViewer.status === 200, `Making Bob a viewer failed: ${toViewer.status} ${JSON.stringify(toViewer.data)}`);
      const bobOwn = await makeModel('alice', 'Alice Gift For Bob', ['gift']);
      assert(!result(await withKey(keys.bob, tool(17, 'search_models', { query: 'Gift' }))).error, 'A viewer should still search');
      const viewerEdit = result(await withKey(keys.bob, tool(18, 'update_model', { model_id: bobOwn, name: 'Viewer Edit' })));
      assert(/Viewer accounts cannot change/.test(viewerEdit.error || ''), `A viewer should not change models, got ${JSON.stringify(viewerEdit)}`);
      await as('admin', `/api/users/${bobId}/role`, { method: 'PUT', body: { role: 'uploader' } });
    });

    await check('Viewers: a viewer can make an API key that only reads, and change their own profile (#114)', async () => {
      const reg = await sessionFetch(base, null, '/api/auth/register', { method: 'POST', body: { username: 'smart_vic', email: 'smart_vic@test.local', password: 'Password123!' } });
      assert(reg.status === 201 || reg.status === 200, `Register smart_vic failed: ${reg.status} ${JSON.stringify(reg.data)}`);
      const vicId = (await as('admin', '/api/users')).data.find(u => u.username === 'smart_vic').id;
      assert((await as('admin', `/api/users/${vicId}/role`, { method: 'PUT', body: { role: 'viewer' } })).status === 200, 'Making Vic a viewer failed');
      sessions.vic = await loginSession(base, 'smart_vic', 'Password123!');

      // An API key, with the viewer role in it.
      const made = await as('vic', '/api/auth/api-key', { method: 'POST' });
      assert(made.status === 200 && made.data.api_key, `A viewer should get an API key, got ${made.status} ${JSON.stringify(made.data)}`);
      const key = made.data.api_key;
      const call = async (body) => {
        const r = await fetch(`${base}/api/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify(body) });
        return { status: r.status, data: await r.json().catch(() => ({})) };
      };
      const content = r => { try { return JSON.parse(r.data.result.content[0].text); } catch (e) { return { error: r.data.error ? r.data.error.message : JSON.stringify(r.data) }; } };
      const search = await call({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_models', arguments: { query: 'Benchy' } } });
      assert(search.status === 200 && !content(search).error, `The viewer's key should search through MCP, got ${search.status} ${JSON.stringify(search.data).slice(0, 200)}`);
      const edit = await call({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'update_model', arguments: { model_id: 1, name: 'Viewer Was Here' } } });
      assert(/Viewer accounts cannot change/.test(content(edit).error || JSON.stringify(edit.data)), `The viewer's key should not change models, got ${JSON.stringify(edit.data).slice(0, 200)}`);
      // On the rest of the API the key reads but changes nothing.
      const restRead = await fetch(`${base}/api/models?limit=5`, { headers: { Authorization: `Bearer ${key}` } });
      assert(restRead.status === 200, `The viewer's key should read models, got ${restRead.status}`);
      const restWrite = await fetch(`${base}/api/models`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify({ name: 'Viewer Model' }) });
      assert(restWrite.status === 403, `The viewer's key should not add a model, got ${restWrite.status}`);
      assert((await as('vic', '/api/projects', { method: 'POST', body: { name: 'Vic Collection' } })).status === 403, 'A viewer still makes no collections');

      // Their own profile is theirs to change (the exception never matched inside the router).
      const profile = await as('vic', '/api/auth/profile', { method: 'PUT', body: { email: 'vic.new@test.local' } });
      assert(profile.status === 200, `A viewer should change their own profile, got ${profile.status} ${JSON.stringify(profile.data)}`);
      const me = (await as('admin', '/api/users')).data.find(u => u.id === vicId);
      assert(me.email === 'vic.new@test.local' && me.role === 'viewer', `The profile change should save and keep the viewer role, got ${JSON.stringify(me)}`);
    });

    await check('Logins and API keys: the account\'s current role counts, and a deleted account\'s stop working (#118)', async () => {
      const reg = await sessionFetch(base, null, '/api/auth/register', { method: 'POST', body: { username: 'smart_temp', email: 'smart_temp@test.local', password: 'Password123!' } });
      assert(reg.status === 201 || reg.status === 200, `Register smart_temp failed: ${reg.status} ${JSON.stringify(reg.data)}`);
      const tempId = (await as('admin', '/api/users')).data.find(u => u.username === 'smart_temp').id;
      assert((await as('admin', `/api/users/${tempId}/role`, { method: 'PUT', body: { role: 'admin' } })).status === 200, 'Making smart_temp an admin failed');
      sessions.temp = await loginSession(base, 'smart_temp', 'Password123!');
      const key = (await as('temp', '/api/auth/api-key', { method: 'POST' })).data.api_key;
      assert(key, 'smart_temp should get an API key');
      const withKey = (endpoint, opts = {}) => fetch(`${base}${endpoint}`, { method: opts.method || 'GET', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: opts.body ? JSON.stringify(opts.body) : undefined }).then(r => r.status);
      assert((await withKey('/api/users')) === 200, 'An admin\'s key should list the users');
      assert((await as('temp', '/api/users')).status === 200, 'An admin\'s login should list the users');

      // Made a viewer: the same key and login can't do an admin's or an uploader's work any more.
      assert((await as('admin', `/api/users/${tempId}/role`, { method: 'PUT', body: { role: 'viewer' } })).status === 200, 'Making smart_temp a viewer failed');
      assert((await withKey('/api/users')) === 403, 'The old admin key of a viewer should not list the users');
      assert((await as('temp', '/api/users')).status === 403, 'The old login of a viewer should not list the users');
      assert((await withKey('/api/projects', { method: 'POST', body: { name: 'Old Key Collection' } })) === 403, 'The old key of a viewer should not make a collection');
      assert((await as('temp', '/api/models', { method: 'POST', body: { name: 'Old Login Model' } })).status === 403, 'The old login of a viewer should not add a model');
      const me = await as('temp', '/api/auth/me');
      assert(me.status === 200 && me.data.role === 'viewer', `The page should see the viewer role at once, got ${JSON.stringify(me.data)}`);
      assert((await withKey('/api/models?limit=1')) === 200, 'A viewer\'s key still reads');

      // Back to uploader: it can add a model again with the same key.
      assert((await as('admin', `/api/users/${tempId}/role`, { method: 'PUT', body: { role: 'uploader' } })).status === 200, 'Making smart_temp an uploader failed');
      assert((await withKey('/api/models', { method: 'POST', body: { name: 'Temp Key Model' } })) === 201, 'An uploader\'s key should add a model');

      // Deleted: the key and the login stop working.
      assert((await as('admin', `/api/users/${tempId}`, { method: 'DELETE' })).status === 200, 'Deleting smart_temp failed');
      assert((await withKey('/api/auth/me')) === 401, 'A deleted account\'s key should be refused');
      assert((await as('temp', '/api/auth/me')).status === 401, 'A deleted account\'s login should be refused');
      assert((await withKey('/api/models', { method: 'POST', body: { name: 'Ghost Model' } })) === 401, 'A deleted account\'s key should add nothing');
      // Everyone else carries on as before.
      assert((await as('admin', '/api/users')).status === 200 && (await as('alice', '/api/auth/me')).data.username === 'smart_alice', 'Other accounts should be unaffected');
    });

    await check('Smart collections: viewers never see a model they could not open, in the collection, its count or its ZIP', async () => {
      const bob = await as('bob', `/api/projects/${smartId}`);
      assert(bob.status === 200, `Bob should see the public smart collection, got ${bob.status}`);
      const bobIds = modelIdsOf(bob.data.models);
      assert(!bobIds.includes(made['Alice Secret Vase']), 'Bob should not see the model that is only in Alice\'s private collection');
      assert(bobIds.includes(made['Alice Shared Vase']), 'Bob should see the model that is in a public collection too');
      // The same answer as opening each model.
      for (const name of ['Smart Benchy', 'Alice Secret Vase', 'Alice Shared Vase', 'Smart New Multicolor']) {
        const open = await as('bob', `/api/models/${made[name]}`);
        assert((open.status === 200) === bobIds.includes(made[name]), `${name}: opening it gives ${open.status}, but the smart collection ${bobIds.includes(made[name]) ? 'shows' : 'hides'} it`);
      }
      const bobList = await as('bob', '/api/projects');
      assert(bobList.data.find(p => p.id === smartId).model_count === 3, 'Bob\'s count should leave out the model he cannot open');
      const preview = await as('bob', '/api/projects/smart-preview', { method: 'POST', body: { smart_rules: { rules: [{ field: 'tag', op: 'contains', value: 'multicolor' }] } } });
      assert(preview.data.count === 3, `Bob's live count should leave out the model he cannot open, got ${JSON.stringify(preview.data)}`);
      const alice = await as('alice', `/api/projects/${smartId}`);
      assert(modelIdsOf(alice.data.models).includes(made['Alice Secret Vase']), 'Alice should see her own model');

      // A private smart collection is the owner's, as a normal one is.
      const own = await as('alice', '/api/projects', { method: 'POST', body: { name: 'Alice Smart', visibility: 'private', smart_rules: { rules: [{ field: 'tag', op: 'is', value: 1 }] } } });
      assert(own.status === 201, `Alice could not make a smart collection: ${own.status} ${JSON.stringify(own.data)}`);
      assert((await as('bob', `/api/projects/${own.data.id}`)).status === 403, 'Bob should not open Alice\'s private smart collection');
      assert(!(await as('bob', '/api/projects')).data.some(p => p.id === own.data.id), 'Bob\'s list should not have Alice\'s private smart collection');
      assert((await as('bob', `/api/projects/${own.data.id}/download`)).status === 403, 'Bob should not download Alice\'s private smart collection');
      assert((await as('bob', `/api/projects/${smartId}`, { method: 'PUT', body: { name: 'Taken' } })).status === 403, 'Bob should not edit the admin\'s smart collection');
    });

    // #104: the Models page lists only the models the account may open, as opening each one does.
    await check('Models page: a model only in someone else\'s private collection is not listed, and their private collections are not named', async () => {
      const secret = made['Alice Secret Vase'];
      const shared = made['Alice Shared Vase'];
      const list = async (who, query = '') => {
        const r = who ? await as(who, `/api/models?limit=200${query}`) : await sessionFetch(base, null, `/api/models?limit=200${query}`);
        assert(r.status === 200, `Listing models as ${who || 'a guest'} failed: ${r.status} ${JSON.stringify(r.data)}`);
        return r.data;
      };
      for (const who of ['bob', null]) {
        const data = await list(who);
        const ids = data.models.map(m => m.id);
        assert(!ids.includes(secret), `${who || 'A guest'} should not see the model that is only in Alice's private collection`);
        assert(ids.includes(shared), `${who || 'A guest'} should see the model that is in a public collection too`);
        assert(data.totalItems === ids.length, `The total should count only the listed models: ${data.totalItems} vs ${ids.length}`);
        const sharedCard = data.models.find(m => m.id === shared);
        assert(!sharedCard.projects.some(p => p.id === alicePrivateId), `${who || 'A guest'} should not see the name of Alice's private collection on a card`);
        // The search, and each model's own page, give the same answer.
        const search = await list(who, `&search=${encodeURIComponent('Vase')}`);
        assert(!search.models.some(m => m.id === secret) && search.models.some(m => m.id === shared), `${who || 'A guest'}'s search should leave out only the private model`);
        for (const id of [secret, shared, made['Smart Benchy']]) {
          const open = who ? await as(who, `/api/models/${id}`) : await sessionFetch(base, null, `/api/models/${id}`);
          assert((open.status === 200) === ids.includes(id), `Model ${id}: opening it gives ${open.status}, but the list ${ids.includes(id) ? 'shows' : 'hides'} it`);
        }
        // The models of Alice's private collection are not listed by its id either.
        const byCollection = who ? await as(who, `/api/models?project_id=${alicePrivateId}`) : await sessionFetch(base, null, `/api/models?project_id=${alicePrivateId}`);
        assert(byCollection.status === 403, `${who || 'A guest'} should not list Alice's private collection, got ${byCollection.status}`);
      }
      // Alice and the admin still see it, with her private collection named.
      for (const who of ['alice', 'admin']) {
        const data = await list(who);
        const card = data.models.find(m => m.id === secret);
        assert(card && card.projects.some(p => p.id === alicePrivateId), `${who} should see Alice's private model with its collection`);
        const byCollection = await as(who, `/api/models?project_id=${alicePrivateId}`);
        assert(byCollection.status === 200 && byCollection.data.models.some(m => m.id === secret), `${who} should list Alice's private collection, got ${byCollection.status}`);
      }
    });

    await check('Dashboard, Folders and file downloads follow the model page\'s rule for private collections (#110, #111, #113)', async () => {
      const secret = made['Alice Secret Vase'];
      const shared = made['Alice Shared Vase'];
      // Give both vases a file, so they are in the library's store, and a print.
      const fileOf = {};
      for (const [name, id] of [['secret', secret], ['shared', shared]]) {
        const form = new FormData();
        form.append('files', new Blob([makeStl(`alice-${name}-vase`)]), `${name}-vase.stl`);
        const up = await as('alice', `/api/models/${id}/files`, { method: 'POST', body: form });
        assert(up.status === 201, `Upload to Alice's ${name} vase failed: ${up.status} ${JSON.stringify(up.data)}`);
        fileOf[id] = (await as('alice', `/api/models/${id}`)).data.files[0].id;
        const print = await as('alice', `/api/models/${id}/prints`, { method: 'POST', body: { successful: true } });
        assert(print.status === 201, `Adding a print failed: ${print.status}`);
      }
      // Bob adds a model, and Alice puts it in her private collection only.
      const bobBowl = await makeModel('bob', 'Bob Lent Bowl', ['bowl']);
      const bowlForm = new FormData();
      bowlForm.append('files', new Blob([makeStl('bob-bowl')]), 'bowl.stl');
      assert((await as('bob', `/api/models/${bobBowl}/files`, { method: 'POST', body: bowlForm })).status === 201, 'Upload to Bob\'s bowl failed');
      fileOf[bobBowl] = (await as('bob', `/api/models/${bobBowl}`)).data.files[0].id;
      assert((await as('alice', `/api/projects/${alicePrivateId}/models`, { method: 'POST', body: { model_id: bobBowl } })).status === 200, 'Alice should be able to put Bob\'s bowl in her private collection');
      // And a new model of Alice's, only in her private collection: the newest of all.
      const newestSecret = await makeModel('alice', 'Alice Newest Secret', ['secret']);
      assert((await as('alice', `/api/projects/${alicePrivateId}/models`, { method: 'POST', body: { model_id: newestSecret } })).status === 200, 'Alice should put her newest model in her private collection');

      const fetchAs = (who, endpoint, opts) => who ? as(who, endpoint, opts) : sessionFetch(base, null, endpoint, opts);
      // Who may open each model, by the model page; everything below must agree.
      const opens = async (who, id) => (await fetchAs(who, `/api/models/${id}`)).status === 200;
      const expected = { admin: [secret, shared, bobBowl], alice: [secret, shared, bobBowl], bob: [shared, bobBowl], null: [shared] };
      for (const [who, ids] of Object.entries(expected)) {
        const w = who === 'null' ? null : who;
        for (const id of [secret, shared, bobBowl]) {
          assert((await opens(w, id)) === ids.includes(id), `The model page for model ${id} should be ${ids.includes(id) ? 'open' : 'refused'} to ${w || 'a guest'}`);
        }
      }

      for (const [who, ids] of Object.entries(expected)) {
        const w = who === 'null' ? null : who;
        const label = w || 'a guest';
        // #110: the Dashboard's recent models and prints.
        const stats = await fetchAs(w, '/api/stats');
        assert(stats.status === 200, `Stats for ${label} failed: ${stats.status}`);
        // Only the 5 newest are listed, so earlier checks' models can push older ones out:
        // check that each one listed opens for this account, the private one is left out,
        // and the newest (Bob's bowl, made just now) is there for everyone who may open it.
        const recent = stats.data.recentModels.map(m => m.id);
        for (const id of recent) {
          assert(await opens(w, id), `Recent models for ${label} lists model ${id}, which ${label} can't open`);
        }
        for (const id of [secret, shared, bobBowl]) {
          if (!ids.includes(id)) assert(!recent.includes(id), `Recent models for ${label}: model ${id} should be left out, got ${JSON.stringify(recent)}`);
        }
        assert(recent.includes(bobBowl) === ids.includes(bobBowl), `Recent models for ${label}: Bob's bowl, made just now, should be ${ids.includes(bobBowl) ? 'shown' : 'left out'}, got ${JSON.stringify(recent)}`);
        const seesNewest = ['admin', 'alice'].includes(who);
        assert(recent.includes(newestSecret) === seesNewest, `Recent models for ${label}: Alice's newest private model should be ${seesNewest ? 'shown' : 'left out'}, got ${JSON.stringify(recent)}`);
        const printed = stats.data.recentPrints.map(p => p.model_id);
        assert(printed.includes(secret) === ids.includes(secret) && printed.includes(shared), `Recent prints for ${label} should follow the same rule, got ${JSON.stringify(printed)}`);

        // #113: downloading and streaming each model's file.
        for (const id of [secret, shared, bobBowl]) {
          const want = ids.includes(id) ? 200 : 403;
          for (const kind of ['download', 'stream']) {
            const r = await fetchAs(w, `/api/files/${fileOf[id]}/${kind}`, { raw: true });
            assert(r.status === want, `${label}: ${kind} of model ${id}'s file should give ${want}, got ${r.status}`);
          }
        }

        // #111: the Folders view (it needs a login, so not for a guest).
        if (!w) {
          assert((await fetchAs(null, '/api/browse/search?q=vase')).status === 401, 'The Folders view should need a login');
          continue;
        }
        const search = await as(w, '/api/browse/search?q=' + encodeURIComponent('o')); // matches Vase and Bowl
        const found = search.data.folders.map(f => f.model_id);
        for (const id of [secret, shared, bobBowl]) {
          assert(found.includes(id) === ids.includes(id), `Folders search for ${label}: model ${id} should be ${ids.includes(id) ? 'found' : 'left out'}, got ${JSON.stringify(found)}`);
        }
        const root = await as(w, '/api/browse?path=' + encodeURIComponent('@store'));
        const counted = root.data.folders.reduce((n, f) => n + f.itemCount, 0);
        const listed = [];
        for (const folder of root.data.folders) {
          const inside = await as(w, '/api/browse?path=' + encodeURIComponent(folder.path));
          listed.push(...inside.data.folders.map(f => f.model_id));
        }
        assert(counted === listed.length, `Folder counts for ${label} should match the models listed: ${counted} vs ${listed.length}`);
        for (const id of [secret, shared, bobBowl]) {
          assert(listed.includes(id) === ids.includes(id), `Folders for ${label}: model ${id} should be ${ids.includes(id) ? 'listed' : 'left out'}`);
        }
        const tree = await as(w, '/api/browse/tree');
        assert(tree.status === 200 && Array.isArray(tree.data), `The folder tree for ${label} failed: ${tree.status}`);
      }
      // Opening the private model's folder by its path is refused to Bob.
      const adminHit = (await as('admin', '/api/browse/search?q=' + encodeURIComponent('Alice Secret Vase'))).data.folders.find(f => f.model_id === secret);
      assert(adminHit, 'The admin should find Alice\'s private model in Folders');
      assert((await as('alice', '/api/browse?path=' + encodeURIComponent(adminHit.path))).status === 200, 'Alice should open her model\'s folder');
      const bobOpen = await as('bob', '/api/browse?path=' + encodeURIComponent(adminHit.path));
      assert(bobOpen.status === 403, `Bob should not open the folder of Alice's private model, got ${bobOpen.status}`);
    });

    await check('Downloads and shares: non-Latin names download, a share leaves out server paths, bulk update counts what it changed, odd print and limit values are handled', async () => {
      const shared = made['Alice Shared Vase'];
      const fileId = (await as('alice', `/api/models/${shared}`)).data.files[0].id;
      const rename = await as('admin', `/api/models/${shared}`, { method: 'PUT', body: { name: 'Vase モデル' } });
      assert(rename.status === 200, `Renaming failed: ${rename.status}`);
      const zip = await as('admin', `/api/models/${shared}/download`);
      assert(zip.status === 200, `A model with a non-Latin name should download (got ${zip.status})`);
      const stl3mf = await as('admin', `/api/files/${fileId}/3mf`);
      assert(stl3mf.status === 200 || stl3mf.status === 415, `The 3MF route should answer without an error (got ${stl3mf.status})`);

      const share = await as('alice', '/api/shares', { method: 'POST', body: { model_id: shared } });
      assert(share.status === 200, `Making a share failed: ${share.status}`);
      const page = await sessionFetch(base, null, `/api/shares/${share.data.slug}`);
      assert(page.status === 200 && !('library_path' in page.data), 'A share must not show the model\'s server folder');
      assert(page.data.files.length && page.data.files.every(f => !('library_path' in f) && f.url), 'A share\'s files must have a link and no server path');

      // Bob may change only his own models: the count says how many really changed.
      const bobModel = await makeModel('bob', 'Bob Count Model', ['x']);
      const bulk = await as('bob', '/api/models/bulk-update', { method: 'POST', body: { ids: [bobModel, shared], add_tags: ['counted'] } });
      assert(bulk.status === 200 && bulk.data.count === 1, `Bulk update should count the 1 model Bob may change (got ${JSON.stringify(bulk.data)})`);

      const print = await as('admin', `/api/models/${shared}/prints`, { method: 'POST', body: { successful: 'false' } });
      assert(print.status === 201 && print.data.successful === 0, `successful "false" should be saved as failed (got ${JSON.stringify(print.data)})`);
      const list = await as('admin', '/api/models?limit=-1');
      assert(list.status === 200 && list.data.limit >= 1 && list.data.limit <= 500, `A limit of -1 should be clamped (got ${list.data.limit})`);
    });

    await check('Accounts: the reset-password answer is the same for any address, and wrong kinds of values are refused', async () => {
      const ask = email => sessionFetch(base, null, '/api/auth/forgot-password', { method: 'POST', body: { email } });
      const known = await ask('smart_alice@test.local');
      const unknown = await ask('nobody-at-all@example.com');
      assert(known.status === unknown.status, `An address with an account (${known.status}) and one without (${unknown.status}) must get the same status`);
      assert(JSON.stringify(known.data) === JSON.stringify(unknown.data), 'An address with an account and one without must get the same answer');
      const bad = await sessionFetch(base, null, '/api/auth/register', { method: 'POST', body: { username: { a: 1 }, password: 'Passw0rdA1', email: 'x@example.com' } });
      assert(bad.status === 400, `A username that is not text should be refused with 400 (got ${bad.status})`);
      const prof = await as('alice', '/api/auth/profile', { method: 'PUT', body: { email: ['a@b.c'] } });
      assert(prof.status === 400, `An email that is not text should be refused with 400 (got ${prof.status})`);
    });

    await check('Collections: a model you may not open can\'t be put in your collection, the login secret stays out of Settings, and a collection with a non-Latin name downloads', async () => {
      const secret = made['Alice Secret Vase'];
      // Bob may not open Alice's secret vase. Adding it to his own collection must not change that.
      const bobProject = await as('bob', '/api/projects', { method: 'POST', body: { name: 'Bob Private', visibility: 'private' } });
      assert(bobProject.status === 201, `Bob's collection was not made: ${bobProject.status}`);
      const add = await as('bob', `/api/projects/${bobProject.data.id}/models`, { method: 'POST', body: { model_id: secret } });
      assert(add.status === 404, `Bob should not be able to add a model he can't open (got ${add.status})`);
      const bulk = await as('bob', `/api/projects/${bobProject.data.id}/models/bulk`, { method: 'POST', body: { model_ids: [secret] } });
      assert(bulk.status === 200, `Bulk add should answer (got ${bulk.status})`);
      const byModel = await as('bob', `/api/models/${secret}/projects`, { method: 'PUT', body: { project_ids: [bobProject.data.id] } });
      assert(byModel.status === 404, `Bob should not be able to add it from the model page (got ${byModel.status})`);
      assert((await as('bob', `/api/models/${secret}`)).status === 403, 'Bob must still be refused the secret vase');

      // The secret that signs logins is never sent to the page or written from it.
      const settings = await as('admin', '/api/settings/system');
      assert(settings.status === 200 && !('jwt_secret' in settings.data), 'Settings must not include jwt_secret');
      await as('admin', '/api/settings/system', { method: 'POST', body: { jwt_secret: 'x'.repeat(40) } });
      assert((await as('admin', '/api/auth/me')).status === 200, 'Settings must not change the secret that signs logins');
      const again = await as('admin', '/api/settings/system');
      assert(!('jwt_secret' in again.data), 'Settings must not include jwt_secret after a save');

      // A collection with a name outside Latin-1 downloads (the header used to throw).
      const kana = await as('admin', '/api/projects', { method: 'POST', body: { name: 'モデル' } });
      assert((await as('admin', `/api/projects/${kana.data.id}/models`, { method: 'POST', body: { model_id: made['Alice Shared Vase'] } })).status === 200, 'Adding to the collection failed');
      const zip = await as('admin', `/api/projects/${kana.data.id}/download`);
      assert(zip.status === 200, `A collection with a non-Latin name should download (got ${zip.status})`);
    });

    await check('Sessions: changing the password signs out every other login and API key, and keeps this one', async () => {
      const name = 'sess_user';
      const reg = await sessionFetch(base, null, '/api/auth/register', { method: 'POST', body: { username: name, email: `${name}@test.local`, password: 'Password123!' } });
      assert(reg.status === 201 || reg.status === 200, `Register ${name} failed: ${reg.status}`);
      const here = await loginSession(base, name, 'Password123!');
      const other = await loginSession(base, name, 'Password123!');
      const key = (await sessionFetch(base, here, '/api/auth/api-key', { method: 'POST' })).data.api_key;
      const withKey = () => fetch(`${base}/api/auth/me`, { headers: { Authorization: `Bearer ${key}` } }).then(r => r.status);
      assert((await sessionFetch(base, other, '/api/auth/me')).status === 200 && (await withKey()) === 200, 'Both should work before the change');
      const noCurrent = await sessionFetch(base, here, '/api/auth/profile', { method: 'PUT', body: { password: 'Newpass456!' } });
      assert(noCurrent.status === 403, `Changing the password without the current one must be refused (got ${noCurrent.status})`);
      const wrongCurrent = await sessionFetch(base, here, '/api/auth/profile', { method: 'PUT', body: { password: 'Newpass456!', current_password: 'Wrongpass999!' } });
      assert(wrongCurrent.status === 403, `Changing the password with a wrong current one must be refused (got ${wrongCurrent.status})`);
      assert((await sessionFetch(base, other, '/api/auth/me')).status === 200, 'A refused change must not sign anyone out');
      const changed = await sessionFetch(base, here, '/api/auth/profile', { method: 'PUT', body: { password: 'Newpass456!', current_password: 'Password123!' } });
      assert(changed.status === 200, `Changing the password failed: ${changed.status}`);
      assert((await sessionFetch(base, other, '/api/auth/me')).status === 401, 'The other login must stop working after a password change');
      assert((await withKey()) === 401, 'An API key made before the change must stop working');
      assert((await sessionFetch(base, here, '/api/auth/me')).status === 401, 'The old cookie of this browser is replaced');
      const fresh = { cookie: (changed.headers.get('set-cookie') || '').split(';')[0], csrfToken: here.csrfToken };
      assert(/pv_token=/.test(fresh.cookie) && (await sessionFetch(base, fresh, '/api/auth/me')).status === 200, 'This browser should get a new login that works');
      const again = await loginSession(base, name, 'Newpass456!');
      const key2 = (await sessionFetch(base, again, '/api/auth/api-key', { method: 'POST' })).data.api_key;
      assert((await fetch(`${base}/api/auth/me`, { headers: { Authorization: `Bearer ${key2}` } })).status === 200, 'A new API key works');
      const mcp = await fetch(`${base}/api/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) });
      assert(mcp.status === 401, `The MCP server must refuse the old API key too (got ${mcp.status})`);
    });

    await check('Sessions: logging out ends that login for good, even a saved copy of its cookie', async () => {
      const name = 'logout_user';
      const reg = await sessionFetch(base, null, '/api/auth/register', { method: 'POST', body: { username: name, email: `${name}@test.local`, password: 'Password123!' } });
      assert(reg.status === 201 || reg.status === 200, `Register ${name} failed: ${reg.status}`);
      const here = await loginSession(base, name, 'Password123!');
      const other = await loginSession(base, name, 'Password123!');
      assert((await sessionFetch(base, here, '/api/auth/me')).status === 200, 'Logged in before logging out');
      const out = await sessionFetch(base, here, '/api/auth/logout', { method: 'POST' });
      assert(out.status === 200, `Logout failed: ${out.status}`);
      assert((await sessionFetch(base, here, '/api/auth/me')).status === 401, 'A copy of the logged-out cookie must stop working');
      assert((await sessionFetch(base, other, '/api/auth/me')).status === 200, 'Logging out in one browser must not end another browser\'s login');
    });

    await check('Sessions: Sign out everywhere ends every login and API key of the account', async () => {
      const name = 'everywhere_user';
      const reg = await sessionFetch(base, null, '/api/auth/register', { method: 'POST', body: { username: name, email: `${name}@test.local`, password: 'Password123!' } });
      assert(reg.status === 201 || reg.status === 200, `Register ${name} failed: ${reg.status}`);
      const here = await loginSession(base, name, 'Password123!');
      const other = await loginSession(base, name, 'Password123!');
      const key = (await sessionFetch(base, here, '/api/auth/api-key', { method: 'POST' })).data.api_key;
      const withKey = () => fetch(`${base}/api/auth/me`, { headers: { Authorization: `Bearer ${key}` } }).then(r => r.status);
      assert((await withKey()) === 200, 'The key works before');
      const out = await sessionFetch(base, here, '/api/auth/logout-all', { method: 'POST' });
      assert(out.status === 200, `Sign out everywhere failed: ${out.status}`);
      assert((await sessionFetch(base, here, '/api/auth/me')).status === 401, 'This browser is signed out');
      assert((await sessionFetch(base, other, '/api/auth/me')).status === 401, 'The other browser is signed out');
      assert((await withKey()) === 401, 'The API key stops working');
      const again = await loginSession(base, name, 'Password123!');
      assert((await sessionFetch(base, again, '/api/auth/me')).status === 200, 'Logging in again works');
      assert((await fetch(`${base}/api/auth/logout-all`, { method: 'POST' })).status === 401, 'Signing out everywhere needs a login');
    });

    await check('API keys: they run out (a year by default), can be set to 30 days or never, and bad values are refused', async () => {
      const name = 'keyexp_user';
      const reg = await sessionFetch(base, null, '/api/auth/register', { method: 'POST', body: { username: name, email: `${name}@test.local`, password: 'Password123!' } });
      assert(reg.status === 201 || reg.status === 200, `Register ${name} failed: ${reg.status}`);
      const here = await loginSession(base, name, 'Password123!');
      const make = body => sessionFetch(base, here, '/api/auth/api-key', { method: 'POST', body });
      const exp = r => JSON.parse(Buffer.from(r.data.api_key.split('.')[1], 'base64url').toString()).exp;
      const dayDiff = r => Math.round((exp(r) * 1000 - Date.now()) / 86400000);
      const def = await make({});
      assert(def.status === 200 && dayDiff(def) >= 364 && dayDiff(def) <= 366, `A default key should run out in a year, got ${dayDiff(def)} days`);
      assert(def.data.expires_at, 'The answer says when it runs out');
      const short = await make({ expires_in_days: 30 });
      assert(dayDiff(short) >= 29 && dayDiff(short) <= 31, `A 30 day key should run out in 30 days, got ${dayDiff(short)}`);
      const never = await make({ expires_in_days: 0 });
      assert(never.status === 200 && exp(never) === undefined && never.data.expires_at === null, 'A key with 0 days never runs out');
      for (const bad of [-1, 3651, 1.5, 'abc']) {
        assert((await make({ expires_in_days: bad })).status === 400, `${JSON.stringify(bad)} days should be refused`);
      }
    });

    await check('ZIP files: a file inside a ZIP that claims to be huge is refused with 413, not unpacked', async () => {
      const id = await makeModel('admin', 'Zip Bomb Model', ['zip']);
      const zipBuffer = Buffer.from(makeZip({ 'inside/big.stl': makeStl('zip-bomb-inside') }));
      // Change the size the ZIP says the file will have (in its central directory) to 600 MB.
      const at = zipBuffer.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
      assert(at >= 0, 'The test ZIP has no central directory');
      zipBuffer.writeUInt32LE(600 * 1024 * 1024, at + 24);
      const form = new FormData();
      form.append('files', new Blob([makeStl('zip-bomb-outer')]), 'outer.stl');
      form.append('files', new Blob([zipBuffer]), 'bomb.zip');
      const up = await as('admin', `/api/models/${id}/files`, { method: 'POST', body: form });
      assert(up.status === 201, `Upload failed: ${up.status} ${JSON.stringify(up.data)}`);
      const files = (await as('admin', `/api/models/${id}`)).data.files;
      const entry = files.find(f => f.is_archive_entry);
      assert(entry, `The ZIP's file should be listed: ${JSON.stringify(files.map(f => f.original_name))}`);
      const stream = await as('admin', `/api/files/${entry.id}/stream`);
      assert(stream.status === 413, `A file inside a ZIP that claims 600 MB should be refused with 413, got ${stream.status}`);
      const download = await as('admin', `/api/files/${entry.id}/download`);
      assert(download.status === 413, `Its download should be refused with 413 too, got ${download.status}`);
    });

    await check('Files served straight from the store and uploads follow the model page\'s rule for private collections', async () => {
      const secret = made['Alice Secret Vase'];
      const shared = made['Alice Shared Vase'];
      const urlOf = async id => (await as('alice', `/api/models/${id}`)).data.files[0].url;
      const secretUrl = await urlOf(secret);
      const sharedUrl = await urlOf(shared);
      assert(secretUrl.startsWith('/store-files/'), `Expected a store address, got ${secretUrl}`);
      const open = async (who, url) => (who ? as(who, url) : sessionFetch(base, null, url)).then(r => r.status);
      for (const [who, expected] of [['alice', 200], ['admin', 200], ['bob', 403], [null, 403]]) {
        assert((await open(who, secretUrl)) === expected, `${who || 'A guest'} should get ${expected} for a file of a model only in a private collection`);
      }
      for (const who of ['alice', 'bob', null]) {
        assert((await open(who, sharedUrl)) === 200, `${who || 'A guest'} should open a file of a model that is in a public collection too`);
      }
      // A share link opens the files of the model it shares, and no other.
      const share = await as('alice', '/api/shares', { method: 'POST', body: { model_id: secret } });
      assert((await open(null, `${secretUrl}?share=${share.data.slug}`)) === 200, 'A share link should open the shared model\'s file');
      assert((await open(null, `${secretUrl}?share=nosuchshare`)) === 403, 'A wrong share link should not open the file');
      // On a private LayerLoft too: the shared page's 3D viewer opens these files for a guest.
      assert((await as('admin', '/api/settings/system', { method: 'POST', body: { require_login_to_view: 'true' } })).status === 200, 'Making LayerLoft private failed');
      try {
        assert((await open(null, `${secretUrl}?share=${share.data.slug}`)) === 200, 'A share link should open the shared model\'s file on a private LayerLoft');
        assert((await open(null, `${secretUrl}?share=nosuchshare`)) === 403, 'A wrong share link should not open the file on a private LayerLoft');
        assert((await open(null, secretUrl)) === 401, 'A guest without a share link should be asked to log in on a private LayerLoft');
        // A made-up link doesn't open the file of a model anyone may see, and one model's
        // link doesn't open another model's file.
        assert((await open(null, `${sharedUrl}?share=nosuchshare`)) === 403, 'A wrong share link should not open a public model\'s file on a private LayerLoft');
        assert((await open(null, `${sharedUrl}?share=${share.data.slug}`)) === 403, 'One model\'s share link should not open another model\'s file');
        // Someone logged in still opens what they may see, even with a link that ran out.
        assert((await open('bob', `${sharedUrl}?share=nosuchshare`)) === 200, 'A logged-in person should open a file they may see, whatever its share link');
        assert((await open('bob', `${secretUrl}?share=nosuchshare`)) === 403, 'A logged-in person should not open a private file with a wrong share link');
      } finally {
        await as('admin', '/api/settings/system', { method: 'POST', body: { require_login_to_view: 'false' } });
      }
      // A share link can't step from its model's folder into another model's folder.
      const sharedShare = await as('alice', '/api/shares', { method: 'POST', body: { model_id: shared } });
      const top = sharedUrl.split('/').slice(0, 4).join('/');
      const climb = `${top}/..%2f..%2f${secretUrl.replace(/^\/store-files\//, '')}?share=${sharedShare.data.slug}`;
      assert((await open(null, climb)) === 404, `A path that steps out of the shared model's folder should be 404: ${climb}`);
      // A file that belongs to no model is not served, and nothing outside the folders is.
      assert((await open('admin', '/store-files/zz/' + 'f'.repeat(64) + '/files/x.stl')) === 404, 'A path no model owns should be 404');
      assert((await open('admin', '/uploads/1700000000000-0123456789abcdef.stl')) === 404, 'An upload no model owns should be 404');
      const outside = await fetch(`${base}/store-files/%2e%2e/%2e%2e/%2e%2e/etc/passwd`);
      assert(!(await outside.text()).includes('root:'), 'A path outside the store must not be served');
    });

    await check('Model files: the browser may keep them (private cache, ETag, 304), and a refused file is never cacheable', async () => {
      const secretUrl = (await as('alice', `/api/models/${made['Alice Secret Vase']}`)).data.files[0].url;
      const first = await sessionFetch(base, sessions.alice, secretUrl, { raw: true });
      assert(first.status === 200, `Alice should open her file, got ${first.status}`);
      const cc = first.headers.get('cache-control') || '';
      assert(/private/.test(cc) && /max-age=86400/.test(cc) && !/public/.test(cc), `A store file should be cacheable by the browser only for a day, got "${cc}"`);
      const etag = first.headers.get('etag');
      assert(etag, 'The file needs an ETag so the browser can ask "has it changed?"');
      // Node's fetch adds its own cache rules to a request with If-None-Match, so ask with http.
      const askAgain = (headers) => new Promise((resolve, reject) => {
        require('http').get(`${base}${secretUrl}`, { headers }, r => { r.resume(); resolve({ status: r.statusCode, headers: r.headers }); }).on('error', reject);
      });
      const again = await askAgain({ Cookie: sessions.alice.cookie, 'If-None-Match': etag });
      assert(again.status === 304, `An unchanged file should answer 304, got ${again.status}`);
      // Asking again still goes through the access check: a guest gets 403 even with the ETag.
      const guest = await askAgain({ 'If-None-Match': etag });
      assert(guest.status === 403 && !/max-age=[1-9]/.test(guest.headers['cache-control'] || ''), `A refused file must be 403 and not cacheable, got ${guest.status} "${guest.headers['cache-control']}"`);
      // The same file through /api/files/:id/stream.
      const fileId = (await as('alice', `/api/models/${made['Alice Secret Vase']}`)).data.files[0].id;
      const streamed = await sessionFetch(base, sessions.alice, `/api/files/${fileId}/stream`, { raw: true });
      assert(streamed.status === 200 && /private, max-age=\d+/.test(streamed.headers.get('cache-control') || ''), `The stream should be cacheable too, got "${streamed.headers.get('cache-control')}"`);
    });

    await check('Model files: the pages ask for a file by its plain address, so the browser cache can be used', async () => {
      for (const f of ['app.js', 'components.js', 'viewer.js']) {
        const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', f), 'utf8');
        assert(!/\?t=\$\{Date\.now\(\)\}/.test(src), `${f} adds a time to a file address, which makes every visit a new download`);
      }
    });

    await check('Send to printer: "start printing" is off unless asked for, and nothing starts on a busy printer', async () => {
      const fileId = (await as('admin', `/api/models/${made['Alice Shared Vase']}`)).data.files[0].id;
      let state = 'standby';
      const uploads = [];
      const moonraker = require('http').createServer((req, res) => {
        if (req.url.startsWith('/printer/objects/query')) {
          res.setHeader('Content-Type', 'application/json');
          return res.end(JSON.stringify({ result: { status: { print_stats: { state } } } }));
        }
        let body = Buffer.alloc(0);
        req.on('data', c => { body = Buffer.concat([body, c]); });
        req.on('end', () => {
          uploads.push({ url: req.url, startsPrint: /name="print"\r\n\r\ntrue/.test(body.toString('latin1')) });
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ result: { item: { path: 'x.gcode' } } }));
        });
      });
      await new Promise(r => moonraker.listen(0, '127.0.0.1', r));
      const before = (await as('admin', '/api/settings/system')).data.printers || '[]';
      try {
        const url = `http://127.0.0.1:${moonraker.address().port}`;
        assert((await as('admin', '/api/settings/system', { method: 'POST', body: { printers: JSON.stringify([{ id: 'p-fake', name: 'Fake', url }]) } })).status === 200, 'Saving the printer failed');
        const send = body => as('admin', `/api/files/${fileId}/send-to-printer`, { method: 'POST', body: { printer_id: 'p-fake', ...body } });
        const plain = await send({});
        assert(plain.status === 200 && plain.data.started === false && uploads[0] && !uploads[0].startsPrint, `A plain send must not start the print: ${JSON.stringify(plain.data)} ${JSON.stringify(uploads)}`);
        const start = await send({ start_print: true });
        assert(start.status === 200 && start.data.started === true && uploads[1].startsPrint, `start_print should ask Moonraker to start: ${JSON.stringify(start.data)} ${JSON.stringify(uploads)}`);
        const off = await send({ start_print: 'false' });
        assert(off.data.started === false && !uploads[2].startsPrint, 'The text "false" must not start a print');
        state = 'printing';
        const busy = await send({ start_print: true });
        assert(busy.status === 200 && busy.data.started === false && /printing/.test(busy.data.message || '') && !uploads[3].startsPrint, `A busy printer must get the file but no start: ${JSON.stringify(busy.data)}`);
      } finally {
        await as('admin', '/api/settings/system', { method: 'POST', body: { printers: before } });
        moonraker.close();
      }
    });

    await check('Reset links: a forged Host cannot put another site in the mail, and the web address is saved in SMTP & Mail', async () => {
      // The mail code with the database stood in for, so each case sets the saved address.
      const dbPath = require.resolve('../server/database');
      const emailPath = require.resolve('../server/utils/email');
      const savedDb = require.cache[dbPath];
      const savedEmail = require.cache[emailPath];
      let configured = '';
      require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { get: () => (configured ? { value: configured } : undefined), all: () => [] } };
      delete require.cache[emailPath];
      try {
        const email = require('../server/utils/email');
        const trusted = (host, fwd) => email.resolveTrustedBaseUrl({ headers: { host, ...(fwd ? { 'x-forwarded-host': fwd } : {}) }, secure: false });
        assert(trusted('evil.example.com') === null, 'A public name in Host must not be used when no address is saved');
        assert(trusted('layerloft.local:3000') === 'http://layerloft.local:3000', 'A .local name is on the own network');
        assert(trusted('192.168.1.20:3000') === 'http://192.168.1.20:3000', 'An address is on the own network');
        assert(trusted('localhost:3000') === 'http://localhost:3000', 'localhost is on this computer');
        assert(trusted('192.168.1.20:3000', 'evil.example.com') === null, 'A forged X-Forwarded-Host must not be used either');
        configured = 'https://models.example.org/';
        assert(trusted('evil.example.com') === 'https://models.example.org', 'The saved address wins over any Host');
        assert(email.cleanInstanceUrl('javascript:alert(1)') === null && email.cleanInstanceUrl('https://u:p@x.example') === null, 'Only plain http(s) addresses are accepted');
        assert(email.cleanInstanceUrl(' https://a.example/sub/ ') === 'https://a.example/sub' && email.cleanInstanceUrl('') === '', 'The address is tidied: no spaces or ending slash');
      } finally {
        if (savedDb) require.cache[dbPath] = savedDb; else delete require.cache[dbPath];
        if (savedEmail) require.cache[emailPath] = savedEmail; else delete require.cache[emailPath];
      }

      // The settings route saves the address, refuses a wrong one, and writes no other key.
      const save = await as('admin', '/api/settings/smtp', { method: 'POST', body: { smtp_host: 'mail.example.org', instance_url: 'https://models.example.org/', jwt_secret: 'x'.repeat(40) } });
      assert(save.status === 200, `Saving mail settings failed: ${save.status}`);
      const read = await as('admin', '/api/settings/smtp');
      assert(read.data.instance_url === 'https://models.example.org' && read.data.smtp_host === 'mail.example.org', `The saved address was not kept: ${JSON.stringify(read.data)}`);
      assert((await as('admin', '/api/auth/me')).status === 200, 'Saving mail settings must not change the secret that signs logins');
      assert((await as('admin', '/api/settings/smtp', { method: 'POST', body: { instance_url: 'ftp://x.example' } })).status === 400, 'A wrong web address should be refused');
      assert((await as('admin', '/api/settings/smtp', { method: 'POST', body: { smtp_host: { a: 1 } } })).status === 400, 'A value that is not text should be refused');
      await as('admin', '/api/settings/smtp', { method: 'POST', body: { instance_url: '' } });
    });

    await check('Smart collections: models cannot be added to or removed from a smart collection by hand', async () => {
      const benchy = made['Smart Benchy'];
      const tries = [
        ['POST', `/api/projects/${smartId}/models`, { model_id: made['Smart Cube'] }],
        ['POST', `/api/projects/${smartId}/models/bulk`, { model_ids: [made['Smart Cube']] }],
        ['POST', `/api/projects/${smartId}/models/bulk-remove`, { model_ids: [benchy] }],
        ['DELETE', `/api/projects/${smartId}/models/${benchy}`, null],
        ['PUT', `/api/models/${made['Smart Cube']}/projects`, { project_ids: [smartId] }]
      ];
      for (const [method, endpoint, body] of tries) {
        const r = await as('admin', endpoint, { method, body });
        assert(r.status === 400 && /smart collection/i.test(r.data.error || ''), `${method} ${endpoint} should be refused with a reason, got ${r.status} ${JSON.stringify(r.data)}`);
      }
      const detail = await as('admin', `/api/projects/${smartId}`);
      assert(!detail.data.models.some(m => m.id === made['Smart Cube']) && detail.data.models.some(m => m.id === benchy), 'The smart collection should still hold only what its rules find');
      // A normal collection still works as before.
      const normal = await as('admin', '/api/projects', { method: 'POST', body: { name: 'Normal One' } });
      assert(normal.data.is_smart === false, 'A collection made without rules is a normal one');
      assert((await as('admin', `/api/projects/${normal.data.id}/models`, { method: 'POST', body: { model_id: benchy } })).status === 200, 'Adding to a normal collection should still work');
      assert((await as('admin', `/api/models/${benchy}/projects`, { method: 'PUT', body: { project_ids: [normal.data.id] } })).status === 200, 'Managing a model\'s normal collections should still work');
    });

    await check('Smart collections: rules can be changed, wrong rules are refused, and a collection keeps its kind', async () => {
      const wrong = await as('admin', '/api/projects', { method: 'POST', body: { name: 'Broken', smart_rules: { rules: [{ field: 'nope', op: 'is', value: 1 }] } } });
      assert(wrong.status === 400 && /unknown field/.test(wrong.data.error), `Wrong rules should be refused with a reason, got ${wrong.status} ${JSON.stringify(wrong.data)}`);
      assert(!(await as('admin', '/api/projects')).data.some(p => p.name === 'Broken'), 'A refused smart collection should not be made');
      const noRules = await as('admin', '/api/projects/smart-preview', { method: 'POST', body: { smart_rules: { rules: [] } } });
      assert(noRules.status === 400, `A preview without rules should be refused, got ${noRules.status}`);

      const changed = await as('admin', `/api/projects/${smartId}`, { method: 'PUT', body: { name: 'Cubes', smart_rules: { match: 'any', rules: [{ field: 'tag', op: 'contains', value: 'cubeonly' }] } } });
      assert(changed.status === 200 && changed.data.smart_rules.match === 'any', `Changing the rules failed: ${changed.status} ${JSON.stringify(changed.data)}`);
      const detail = await as('admin', `/api/projects/${smartId}`);
      same(modelIdsOf(detail.data.models), [made['Smart Cube']], 'After the rules changed');
      const kept = await as('admin', `/api/projects/${smartId}`, { method: 'PUT', body: { name: 'Cubes', description: 'renamed only' } });
      assert(kept.status === 200 && kept.data.is_smart && kept.data.smart_rules.rules[0].value === 'cubeonly', 'Saving without rules should keep the rules');
      const toNormal = await as('admin', `/api/projects/${smartId}`, { method: 'PUT', body: { name: 'Cubes', smart_rules: null } });
      assert(toNormal.status === 400, `A smart collection should not lose its rules, got ${toNormal.status}`);
      const normal = (await as('admin', '/api/projects')).data.find(p => p.name === 'Normal One');
      const toSmart = await as('admin', `/api/projects/${normal.id}`, { method: 'PUT', body: { name: 'Normal One', smart_rules: { rules: [{ field: 'tag', op: 'isEmpty' }] } } });
      assert(toSmart.status === 400, `A normal collection should not become smart, got ${toSmart.status}`);
    });
  } finally {
    await server.stop();
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {}
  }
}

// ─── 4. EVERYTHING IN THE STORE (library folder off, the default) ───────────

async function runStoreOnlyTests() {
  console.log('\n\x1b[1m[4/5] Everything in the store (uploads, slicer, old library folder)\x1b[0m');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-storeonly-'));
  const dataDir = path.join(tmpRoot, 'data');
  const libDir = path.join(tmpRoot, 'library');
  const storeDir = path.join(dataDir, 'store');
  fs.mkdirSync(dataDir, { recursive: true });
  // One port for the whole suite: the tests restart the server and keep using `base`.
  const port = await findFreePort();
  const env = {};
  let server = await startTestServer({ dataDir, libDir, port, extraEnv: env });
  const base = server.baseUrl;
  let session;
  const api = (endpoint, opts) => sessionFetch(base, session, endpoint, opts);
  const hashDir = hash => path.join(storeDir, hash.slice(0, 2), hash);
  const readMeta = hash => JSON.parse(fs.readFileSync(path.join(hashDir(hash), 'meta.json'), 'utf8'));
  const upload = async (modelId, files) => {
    const form = new FormData();
    for (const [name, content] of files) form.append('files', new Blob([content]), name);
    return api(`/api/models/${modelId}/files`, { method: 'POST', body: form });
  };
  const slicerSend = async (name, content) => {
    const form = new FormData();
    form.append('file', new Blob([content]), name);
    return api('/api/upload-slicer', { method: 'POST', body: form });
  };
  const restart = async (extra = {}) => {
    await server.stop();
    server = await startTestServer({ dataDir, libDir, port, extraEnv: { ...env, ...extra } });
    assert(server.ready, `Server did not restart. Logs:\n${server.logs()}`);
    session = await loginSession(base, 'onlyadmin', 'Password123!');
  };
  const uploadsTemp = () => fs.readdirSync(path.join(dataDir, 'uploads')).filter(n => /^\d+-[0-9a-f]{16}\./.test(n));

  const binStl = makeStl('drawer-bin', 5);
  const binHash = sha256(binStl);
  let binId;

  try {
    await check('Store only: the old library folder is never created, and there is no scan or sync', async () => {
      assert(server.ready, `Server did not start. Logs:\n${server.logs()}`);
      const reg = await fetch(`${base}/api/auth/register`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'onlyadmin', password: 'Password123!', email: 'only@example.com' })
      });
      assert(reg.status === 201 || reg.status === 200, `Register failed: ${reg.status}`);
      session = await loginSession(base, 'onlyadmin', 'Password123!');
      assert(!fs.existsSync(libDir), 'The old library folder was created');
      const cfg = await api('/api/system/public-config');
      assert(!('library_folder' in cfg.data), `public-config still has library_folder: ${JSON.stringify(cfg.data)}`);
      const scan = await api('/api/library/scan', { method: 'POST' });
      assert(scan.status === 410, `Scan should be gone: ${scan.status} ${JSON.stringify(scan.data)}`);
      const sync = await api('/api/library/sync', { method: 'POST' });
      assert(sync.status === 410, `Sync should be gone: ${sync.status}`);
      const sys = await api('/api/settings/system');
      assert(!('auto_sync_interval' in sys.data), `System settings still default a sync interval: ${JSON.stringify(sys.data)}`);
    });

    await check('Storage page: with no STORE_PATH the store is data/store, no old library folder is shown, and the public config has the version from package.json', async () => {
      const res = await api('/api/system/storage');
      assert(res.status === 200, `Storage info failed: ${res.status}`);
      assert(res.data.store_path === path.resolve(storeDir), `store_path should default to DATA_DIR/store, got ${res.data.store_path}`);
      assert(res.data.old_library_path === null && !('library_folder' in res.data), `No old library folder should be shown: ${JSON.stringify(res.data)}`);
      assert(res.data.store.models === 0 && res.data.store.files === 0 && res.data.store.bytes === 0, `An empty store should count nothing: ${JSON.stringify(res.data.store)}`);
      const pub = await api('/api/system/public-config');
      const pkgVersion = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8')).version;
      assert(pub.data.version === pkgVersion, `public-config version should be ${pkgVersion}, got ${pub.data.version}`);
      assert(!('store_path' in pub.data), 'public-config must not show the store path to visitors');
    });

    await check('Store only: a new model with uploaded files goes into the store, sorted by the rules, with no library folder', async () => {
      const m = await api('/api/models', { method: 'POST', body: { name: 'Drawer Bin', description: 'Small bin', tags: ['NEW:mine'] } });
      assert(m.status === 201, `Create failed: ${m.status} ${JSON.stringify(m.data)}`);
      binId = m.data.id;
      assert(m.data.library_path === null, `A new model got a library folder: ${m.data.library_path}`);
      const up = await upload(binId, [['drawer_bin.stl', binStl], ['drawer_bin.png', TINY_PNG], ['drawer_bin.gcode', '; estimated printing time = 1h 2m\nG28\n']]);
      assert(up.status === 201, `Upload failed: ${up.status} ${JSON.stringify(up.data)}`);
      assert(Array.isArray(up.data) && up.data.length === 3, `Expected the 3 new file rows back, got ${JSON.stringify(up.data)}`);
      const d = (await api(`/api/models/${binId}`)).data;
      assert(d.content_hash === binHash, `Model is not in the store under the STL's hash: ${d.content_hash}`);
      assert(d.files.every(f => f.library_path.startsWith(hashDir(binHash) + path.sep)), 'A file is not in the hash folder');
      assert(fs.readFileSync(path.join(hashDir(binHash), 'files/drawer_bin.stl')).equals(Buffer.from(binStl)), 'STL not copied byte for byte');
      assert(d.category_name === 'Organization & Storage', `Expected the rules to sort it into Organization & Storage, got ${d.category_name}`);
      assert(d.tags.some(t => t.name === 'mine'), 'The tag typed in for the model was lost');
      const meta = readMeta(binHash);
      assert(meta.name === 'Drawer Bin' && meta.description === 'Small bin' && meta.category === 'Organization & Storage', `meta.json is wrong: ${JSON.stringify(meta)}`);
      assert(meta.autoSorted && meta.autoSorted.matched, 'meta.json does not record the automatic sorting');
      assert(meta.files.length === 3 && meta.thumbnail === 'files/drawer_bin.png', `meta.json files/thumbnail wrong: ${JSON.stringify(meta.files.map(f => f.path))} ${meta.thumbnail}`);
      assert(!fs.existsSync(libDir), 'The upload wrote into the library folder');
      assert(uploadsTemp().length === 0, `Temporary uploads were left behind: ${uploadsTemp()}`);
      const dl = await api(`/api/files/${d.files.find(f => f.file_type === 'stl').id}/download`, { raw: true });
      assert(dl.status === 200 && dl.data.equals(Buffer.from(binStl)), `Download of the stored STL failed: ${dl.status}`);
    });

    await check('Uploads: file names keep their accents, and a refused file type or a bad request gets a clear 400 instead of a 500', async () => {
      const m = await api('/api/models', { method: 'POST', body: { name: 'Ünicode names' } });
      assert(m.status === 201, `Create failed: ${m.status}`);
      const up = await upload(m.data.id, [['Ünicode tëst Ørca.stl', makeStl('unicode-name', 3)]]);
      assert(up.status === 201, `Upload failed: ${up.status} ${JSON.stringify(up.data)}`);
      const d = (await api(`/api/models/${m.data.id}`)).data;
      const names = d.files.map(f => `${f.filename} | ${f.original_name}`);
      assert(d.files.length === 1 && d.files[0].filename === 'Ünicode tëst Ørca.stl', `The file name lost its accents: ${names}`);
      const before = uploadsTemp().length;
      const exe = await upload(m.data.id, [['tool.exe', 'MZ']]);
      assert(exe.status === 400 && /\.exe is not supported/.test(exe.data && exe.data.error), `A refused file type should answer 400 with the reason: ${exe.status} ${JSON.stringify(exe.data)}`);
      const dbl = await upload(m.data.id, [['model.php.stl', 'solid x\nendsolid x\n']]);
      assert(dbl.status === 400 && /dangerous/i.test(dbl.data && dbl.data.error), `A dangerous double extension should answer 400: ${dbl.status} ${JSON.stringify(dbl.data)}`);
      assert(uploadsTemp().length === before, 'A refused upload left a temporary file behind');
      const badJson = await fetch(`${base}/api/models/${m.data.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: session.cookie, 'X-CSRF-Token': session.csrfToken }, body: '{"name":' });
      assert(badJson.status === 400, `Broken JSON should answer 400, got ${badJson.status}`);
      const restoreName = new FormData();
      restoreName.append('mode', 'nonsense');
      restoreName.append('backup', new Blob(['x']), 'Sauvegarde été.zip');
      const r = await api('/api/system/restore', { method: 'POST', body: restoreName });
      assert(r.status === 400, `Restore with a bad mode should still answer 400: ${r.status}`);
    });

    await check('Store only: uploading a model that is already there adds only the new files to it and keeps no empty copy', async () => {
      const m = await api('/api/models', { method: 'POST', body: { name: 'Bin Again', tags: ['NEW:second'] } });
      const up = await upload(m.data.id, [['bin_copy.stl', binStl], ['extra_lid.stl', makeStl('lid', 2)]]);
      assert(up.status === 200 && up.data.duplicate === true && up.data.model_id === binId, `Expected a duplicate answer pointing at model ${binId}: ${up.status} ${JSON.stringify(up.data)}`);
      assert(up.data.added === 1, `Expected 1 new file added, got ${up.data.added}`);
      assert((await api(`/api/models/${m.data.id}`)).status === 404, 'The empty second model was kept');
      const d = (await api(`/api/models/${binId}`)).data;
      assert(d.files.some(f => f.original_name === 'extra_lid.stl'), 'The new file was not added to the existing model');
      assert(d.files.filter(f => f.file_type === 'stl').length === 2, 'The same STL was stored twice');
      assert(d.tags.some(t => t.name === 'second'), 'The tag typed in for the second model was not kept');
      assert(readMeta(binHash).files.some(f => f.path === 'files/extra_lid.stl'), 'meta.json does not list the added file');
      assert(uploadsTemp().length === 0, 'Temporary uploads were left behind');
    });

    await check('Store only: files uploaded to a stored model stay in its hash folder', async () => {
      const up = await upload(binId, [['notes.txt', 'use 0.2 mm layers']]);
      assert(up.status === 201, `Upload failed: ${up.status}`);
      assert(fs.existsSync(path.join(hashDir(binHash), 'files/notes.txt')), 'notes.txt is not in the hash folder');
    });

    await check('Store only: a slicer send is stored and sorted; sending it again finds the same model', async () => {
      const gcode = '; generated by PrusaSlicer 2.8\n; estimated printing time = 42m\nG28\nG1 Z5\n';
      const r = await slicerSend('benchy_0.2mm_PLA.gcode', gcode);
      assert(r.status === 201 && r.data.model_id, `Slicer send failed: ${r.status} ${JSON.stringify(r.data)}`);
      const d = (await api(`/api/models/${r.data.model_id}`)).data;
      assert(d.content_hash === sha256(gcode), 'The sliced file is not in the store under its hash');
      assert(d.category_name === 'Calibration & Test Prints', `Expected the rules to sort it, got ${d.category_name}`);
      assert(fs.readFileSync(path.join(hashDir(d.content_hash), 'files/benchy_0.2mm_PLA.gcode'), 'utf8') === gcode, 'G-code not copied exactly');
      assert(readMeta(d.content_hash).source.kind === 'slicer', 'meta.json does not say it came from a slicer');
      const again = await slicerSend('benchy_0.2mm_PLA.gcode', gcode);
      assert(again.status === 200 && again.data.model_id === r.data.model_id && again.data.status === 'duplicate', `Second send: ${again.status} ${JSON.stringify(again.data)}`);
      const notModel = await slicerSend('readme.txt', 'hello');
      assert(notModel.status === 400, `A text file from a slicer should be refused, got ${notModel.status}`);
      assert(!fs.existsSync(libDir), 'The slicer send wrote into the library folder');
      assert(uploadsTemp().length === 0, 'Temporary uploads were left behind');
    });

    await check('Sort by size: the models list sorts largest first, counting a ZIP once and not its contents again', async () => {
      const make = async (name, files) => {
        const m = await api('/api/models', { method: 'POST', body: { name } });
        assert(m.status === 201, `Create ${name} failed: ${m.status}`);
        const up = await upload(m.data.id, files);
        assert(up.status === 201, `Upload for ${name} failed: ${up.status} ${JSON.stringify(up.data)}`);
        return m.data.id;
      };
      const pad = (label, bytes) => makeStl(label, 3) + ' '.repeat(bytes);
      const small = await make('Sizetest Small', [['small.stl', pad('small', 2000)]]);
      const big = await make('Sizetest Big', [['big.stl', pad('big', 60000)], ['big.png', TINY_PNG]]);
      // The STL inside packs to almost nothing, so the ZIP is small even though its contents are big.
      const zipped = await make('Sizetest Zipped', [['packed.zip', makeZip({ 'packed.stl': pad('packed', 300000) })]]);
      const medium = await make('Sizetest Medium', [['medium.stl', pad('medium', 20000)]]);
      const res = await api('/api/models?search=Sizetest&sort=size&limit=100');
      assert(res.status === 200, `Sorting by size failed: ${res.status} ${JSON.stringify(res.data)}`);
      const order = (res.data.models || res.data).map(m => m.id);
      assert(JSON.stringify(order) === JSON.stringify([big, medium, small, zipped]), `Expected Big, Medium, Small, Zipped, got ${JSON.stringify((res.data.models || res.data).map(m => m.name))}`);
      // The size next to the count is that of the models found, the ZIP counted once.
      let expected = 0;
      for (const id of order) {
        for (const f of (await api(`/api/models/${id}`)).data.files) if (!f.is_archive_entry) expected += f.file_size || 0;
      }
      assert(res.data.totalStorageBytes === expected, `The size shown should be that of the models found (${expected}), got ${res.data.totalStorageBytes}`);
      const comp = fs.readFileSync(path.join(ROOT_DIR, 'public/js/components.js'), 'utf8');
      assert(/<option value="size">Size \(largest first\)<\/option>/.test(comp), 'The sort menu has no "Size (largest first)" option');
    });

    await check('Creator and license: saved, kept in meta.json, searchable with creator: and license:, and sortable A to Z', async () => {
      const make = async (name, body) => {
        const m = await api('/api/models', { method: 'POST', body: { name, ...body } });
        assert(m.status === 201, `Create ${name} failed: ${m.status} ${JSON.stringify(m.data)}`);
        return m.data.id;
      };
      const zed = await make('Credtest Zed', { creator: '  Zoe\nZimmer  ', license: 'CC BY 4.0' });
      const anna = await make('Credtest Anna', { creator: 'anna arch', license: 'CC BY-NC-SA 4.0' });
      const none = await make('Credtest None', {});
      const d = (await api(`/api/models/${zed}`)).data;
      assert(d.creator === 'Zoe Zimmer' && d.license === 'CC BY 4.0', `Creator should be one trimmed line: ${JSON.stringify([d.creator, d.license])}`);
      assert((await api(`/api/models/${none}`)).data.creator === null, 'An empty creator should be stored as empty');
      const long = await api(`/api/models/${none}`, { method: 'PUT', body: { creator: 'x'.repeat(500) } });
      assert(long.status === 200 && (await api(`/api/models/${none}`)).data.creator.length === 200, 'A long creator should be cut to 200 characters');
      await api(`/api/models/${none}`, { method: 'PUT', body: { creator: '' } });
      const kept = (await api(`/api/models/${anna}`, { method: 'PUT', body: { description: 'only the description' } }));
      assert(kept.status === 200 && (await api(`/api/models/${anna}`)).data.license === 'CC BY-NC-SA 4.0', 'An edit without license should keep it');

      const up = await upload(zed, [['credtest.stl', makeStl('credtest', 4)]]);
      assert(up.status === 201, `Upload failed: ${up.status}`);
      const zHash = (await api(`/api/models/${zed}`)).data.content_hash;
      const meta = readMeta(zHash);
      assert(meta.creator === 'Zoe Zimmer' && meta.license === 'CC BY 4.0', `meta.json does not keep creator and license: ${JSON.stringify(meta)}`);

      const names = async (q, extra = '') => {
        const r = await api(`/api/models?search=${encodeURIComponent(q)}&limit=100${extra}`);
        assert(r.status === 200, `Search ${q} failed: ${r.status}`);
        return (r.data.models || r.data).map(m => m.name).filter(n => n.startsWith('Credtest'));
      };
      assert(JSON.stringify(await names('creator:"zoe zim"')) === '["Credtest Zed"]', `creator: did not find the model: ${await names('creator:"zoe zim"')}`);
      assert(JSON.stringify(await names('license:NC-SA')) === '["Credtest Anna"]', `license: did not find the model: ${await names('license:NC-SA')}`);
      assert(JSON.stringify(await names('anna arch')) === '["Credtest Anna"]', 'Plain search should find a model by its creator');
      assert((await names('creator:onlyadmin')).length === 3, 'creator: should still find models by the user who added them');
      assert(JSON.stringify(await names('Credtest', '&sort=creator')) === '["Credtest Anna","Credtest Zed","Credtest None"]', `Creator sort should be A to Z with no creator last: ${await names('Credtest', '&sort=creator')}`);
      const comp = fs.readFileSync(path.join(ROOT_DIR, 'public/js/components.js'), 'utf8');
      assert(comp.includes('<option value="creator">Creator (A to Z)</option>') && comp.includes('name="creator"') && comp.includes('name="license"'), 'The sort menu or the model form is missing creator and license');
    });

    await check('Store only: the Folders view shows only LayerLoft\'s library and refuses disk paths', async () => {
      const root = await api('/api/browse');
      assert(root.status === 200 && root.data.currentPath === '@store', `Root is not the store: ${JSON.stringify(root.data).slice(0, 200)}`);
      assert(root.data.folders.some(f => f.name === 'Organization & Storage'), 'Category folder missing at the root');
      assert((await api('/api/browse?path=Some%20Folder')).status === 404, 'A disk path was listed');
      assert((await api('/api/browse/mkdir', { method: 'POST', body: { parentPath: '/tmp', folderName: 'x' } })).status === 400, 'mkdir on disk was not refused');
      assert(!fs.existsSync('/tmp/x') || fs.statSync('/tmp/x').mtimeMs < Date.now() - 60000, 'mkdir made a folder on disk');
      const tree = await api('/api/browse/tree');
      assert(tree.data.length === 1 && tree.data[0].path === '@store', `Tree shows more than the store: ${JSON.stringify(tree.data)}`);
      const search = await api('/api/browse/search?q=drawer');
      assert(search.data.folders.some(f => f.name.includes('Drawer Bin')), 'Search did not find the stored model');
    });

    // An install that used GyroidVault's library folder. Its scanner is gone, so the
    // database rows it made are written here directly, the way it wrote them: one model
    // per folder with library_path set to the folder, and one file row per file with
    // library_path set to the file itself.
    const seedLegacyModels = async (models) => {
      await server.stop();
      const initSqlJs = require('sql.js');
      const SQL = await initSqlJs();
      const dbFile = path.join(dataDir, 'layerloft.db');
      const db = new SQL.Database(fs.readFileSync(dbFile));
      const ids = {};
      for (const { name, folder, files, thumbnail = null } of models) {
        const modelDir = path.join(libDir, folder);
        db.run('INSERT INTO models (name, library_path, thumbnail) VALUES (?, ?, ?)', [name, modelDir, thumbnail]);
        const id = db.exec('SELECT last_insert_rowid()')[0].values[0][0];
        ids[name] = id;
        for (const rel of files) {
          const abs = path.join(modelDir, rel);
          const ext = path.extname(rel).slice(1).toLowerCase();
          const size = fs.existsSync(abs) ? fs.statSync(abs).size : 0;
          db.run('INSERT INTO files (model_id, filename, original_name, file_type, file_size, library_path) VALUES (?, ?, ?, ?, ?, ?)',
            [id, path.basename(rel), rel, ext === 'png' ? 'image' : ext, size, abs]);
        }
      }
      fs.writeFileSync(dbFile, Buffer.from(db.export()));
      db.close();
      await restart();
      return ids;
    };
    const oldHook = makeStl('desk-hook', 6);
    const oldLib = {
      'Office/Desk Hook/hook.stl': oldHook,
      'Office/Desk Hook/hook.png': TINY_PNG,
      'Office/Desk Hook/parts/screw.stl': makeStl('screw', 2),
      'Old Bin/bin.stl': binStl,
      'Gone/gone.stl': makeStl('gone', 3)
    };
    let hookId;
    await check('Old library folder: models GyroidVault found there are listed and served, with the folder only read', async () => {
      for (const [rel, content] of Object.entries(oldLib)) {
        fs.mkdirSync(path.dirname(path.join(libDir, rel)), { recursive: true });
        fs.writeFileSync(path.join(libDir, rel), content);
      }
      const ids = await seedLegacyModels([
        { name: 'Desk Hook', folder: 'Office/Desk Hook', files: ['hook.stl', 'hook.png', 'parts/screw.stl'] },
        { name: 'Old Bin', folder: 'Old Bin', files: ['bin.stl'] },
        { name: 'Gone', folder: 'Gone', files: ['gone.stl'] }
      ]);
      const models = (await api('/api/models?limit=500')).data.models;
      const hook = models.find(m => m.name === 'Desk Hook');
      assert(hook && !hook.content_hash && hook.id === ids['Desk Hook'], `Desk Hook is not listed as a model outside the store: ${JSON.stringify(models.map(m => m.name))}`);
      hookId = hook.id;
      await api(`/api/models/${hookId}`, { method: 'PUT', body: { tags: ['NEW:keepme'] } });
      const proj = await api('/api/projects', { method: 'POST', body: { name: 'Desk Stuff', visibility: 'private' } });
      await api(`/api/models/${hookId}/projects`, { method: 'PUT', body: { project_ids: [proj.data.id] } });
      await api(`/api/models/${hookId}/prints`, { method: 'POST', body: { notes: 'printed fine' } });
      fs.rmSync(path.join(libDir, 'Gone/gone.stl'));

      const st = await api('/api/store/adopt-library/status');
      assert(st.status === 200 && st.data.remaining === 3, `Expected 3 models outside the store, got ${JSON.stringify(st.data)}`);
      const dl = await api(`/api/files/${(await api(`/api/models/${hookId}`)).data.files.find(f => f.original_name === 'hook.stl').id}/download`, { raw: true });
      assert(dl.status === 200 && dl.data.equals(Buffer.from(oldHook)), 'A model in the old library folder could not be downloaded');
    });

    await check('Old library folder: "Copy into the store" copies its models in, keeping ids, tags, collections and prints, and leaves the old files alone', async () => {
      const before = {};
      for (const rel of Object.keys(oldLib)) if (fs.existsSync(path.join(libDir, rel))) before[rel] = sha256(fs.readFileSync(path.join(libDir, rel)));
      const start = await api('/api/store/adopt-library', { method: 'POST' });
      assert(start.status === 202, `Copy did not start: ${start.status} ${JSON.stringify(start.data)}`);
      let st;
      for (let i = 0; i < 100; i++) {
        st = (await api('/api/store/adopt-library/status')).data;
        if (!st.running) break;
        await new Promise(r => setTimeout(r, 100));
      }
      assert(st.stored === 1 && st.duplicates === 1 && st.skipped === 1 && st.failed === 0, `Unexpected result: ${JSON.stringify(st)}`);
      assert(st.problems.some(p => p.name === 'Old Bin' && /already in the store/.test(p.reason)), 'The duplicate was not reported');
      assert(st.problems.some(p => p.name === 'Gone' && /can't be read/.test(p.reason)), 'The model with a missing file was not reported');
      assert(st.remaining === 2, `Expected the 2 problem models to stay outside the store, got ${st.remaining}`);

      const d = (await api(`/api/models/${hookId}`)).data;
      const h = sha256(oldHook);
      assert(d.id === hookId && d.content_hash === h, `Desk Hook was not moved into the store under its own id: ${d.id} ${d.content_hash}`);
      assert(d.files.length === 3 && d.files.every(f => f.library_path.startsWith(hashDir(h) + path.sep)), 'Not every file points into the store');
      assert(fs.existsSync(path.join(hashDir(h), 'files/parts/screw.stl')), 'The subfolder structure was not kept');
      assert(d.tags.some(t => t.name === 'keepme'), 'A tag was lost');
      assert(d.projects && d.projects.some(p => p.name === 'Desk Stuff'), 'The collection was lost');
      assert(d.category_name && d.category_name !== 'Unsorted' && readMeta(h).autoSorted, `Expected the rules to sort it, got ${d.category_name}`);
      const prints = d.prints || d.print_history || [];
      assert(prints.length === 1, `The print history was lost: ${JSON.stringify(prints)}`);
      for (const [rel, sum] of Object.entries(before)) {
        assert(fs.existsSync(path.join(libDir, rel)) && sha256(fs.readFileSync(path.join(libDir, rel))) === sum, `${rel} in the old library folder was changed or removed`);
      }
      const old = (await api('/api/models?limit=500')).data.models.find(m => m.name === 'Old Bin');
      assert(old && !old.content_hash, 'The duplicate old model was changed');
      assert(readMeta(h).tags.includes('keepme'), 'meta.json does not have the tags');
      // The collection card shows the model's picture from the store, by the same link as the model card.
      assert(d.thumbnail_url, `Expected Desk Hook to have its picture as cover: ${JSON.stringify(d.thumbnail)}`);
      const card = (await api('/api/projects')).data.find(p => p.name === 'Desk Stuff');
      assert(card && JSON.stringify(card.sample_thumbnails) === JSON.stringify([d.thumbnail_url]),
        `Expected the collection card picture to be ${d.thumbnail_url}, got ${JSON.stringify(card && card.sample_thumbnails)}`);
      const pic = await api(d.thumbnail_url, { raw: true });
      assert(pic.status === 200, `The collection card picture ${d.thumbnail_url} did not load: ${pic.status}`);
    });

    await check('Old library folder: deleting a model that was never copied, even "from disk", only removes it from LayerLoft', async () => {
      const spare = { 'Spare/spare_a.stl': makeStl('spare-a', 3), 'Spare/spare_b.stl': makeStl('spare-b', 4), 'Spare/spare.png': TINY_PNG };
      for (const [rel, content] of Object.entries(spare)) {
        fs.mkdirSync(path.dirname(path.join(libDir, rel)), { recursive: true });
        fs.writeFileSync(path.join(libDir, rel), content);
      }
      // A file in data/uploads that only shares a name with one of the old files must stay too.
      const decoy = path.join(dataDir, 'uploads', 'spare_a.stl');
      fs.writeFileSync(decoy, 'not this model');
      // GyroidVault kept some thumbnails in data/uploads: that copy is LayerLoft's own.
      const ownThumb = path.join(dataDir, 'uploads', 'spare-thumb.png');
      fs.writeFileSync(ownThumb, TINY_PNG);
      const ids = await seedLegacyModels([{ name: 'Spare Parts', folder: 'Spare', files: ['spare_a.stl', 'spare_b.stl', 'spare.png'], thumbnail: 'spare-thumb.png' }]);
      const spareId = ids['Spare Parts'];
      const libBefore = snapshotTree(libDir);

      const d = (await api(`/api/models/${spareId}`)).data;
      const fileB = d.files.find(f => f.original_name === 'spare_b.stl');
      const delFile = await api(`/api/files/${fileB.id}?deleteDisk=true`, { method: 'DELETE' });
      assert(delFile.status === 200, `Deleting a file failed: ${delFile.status} ${JSON.stringify(delFile.data)}`);
      assert(!(await api(`/api/models/${spareId}`)).data.files.some(f => f.id === fileB.id), 'The file row is still there');

      const delModel = await api(`/api/models/${spareId}?deleteDisk=true`, { method: 'DELETE' });
      assert(delModel.status === 200, `Deleting the model failed: ${delModel.status} ${JSON.stringify(delModel.data)}`);
      assert((await api(`/api/models/${spareId}`)).status === 404, 'The model is still listed');

      assert(JSON.stringify(snapshotTree(libDir)) === JSON.stringify(libBefore), 'Files in the old library folder were changed, moved or deleted');
      for (const [rel, content] of Object.entries(spare)) {
        assert(fs.readFileSync(path.join(libDir, rel)).equals(Buffer.from(content)), `${rel} changed`);
      }
      assert(fs.existsSync(decoy) && fs.readFileSync(decoy, 'utf8') === 'not this model', 'An unrelated file in data/uploads was deleted');
      assert(!fs.existsSync(ownThumb), 'LayerLoft\'s own thumbnail copy in data/uploads should go with the model');
      fs.rmSync(decoy);
      fs.rmSync(path.join(libDir, 'Spare'), { recursive: true });
    });

    await check('Old library folder: a stored model, deleted "from disk", loses only its hash folder; its old originals stay', async () => {
      const h = sha256(oldHook);
      const tmpId = (await api('/api/models?limit=500')).data.models.find(m => m.name === 'Desk Hook').id;
      assert(tmpId === hookId && fs.existsSync(hashDir(h)), 'Desk Hook is not in the store');
      const libBefore = snapshotTree(libDir);
      // Copy the hash folder aside so the model can be put back for the tests after this one.
      const keep = path.join(tmpRoot, 'hook-keep');
      fs.cpSync(hashDir(h), keep, { recursive: true });
      const del = await api(`/api/models/${hookId}?deleteDisk=true`, { method: 'DELETE' });
      assert(del.status === 200, `Delete failed: ${del.status}`);
      assert(!fs.existsSync(hashDir(h)), 'The hash folder is still there');
      assert(JSON.stringify(snapshotTree(libDir)) === JSON.stringify(libBefore), 'The old originals changed');
      fs.cpSync(keep, hashDir(h), { recursive: true });
      fs.rmSync(keep, { recursive: true });
      const back = await api('/api/store/import', { method: 'POST', body: (() => { const f = new FormData(); f.append('files', new Blob([oldHook]), 'hook.stl'); f.append('paths', JSON.stringify(['hook.stl'])); return f; })() });
      assert(back.data.status === 'restored', `Desk Hook did not come back from meta.json: ${JSON.stringify(back.data)}`);
      hookId = back.data.model_id;
    });

    await check('Store only: when copying into the store fails, the model and its files stay as they were', async () => {
      const goneStl = oldLib['Gone/gone.stl'];
      fs.writeFileSync(path.join(libDir, 'Gone/gone.stl'), goneStl);
      // A file where the model's store folder goes makes the copy fail. It sits inside
      // its two-letter group folder, which other models may already share (#133).
      const goneHash = sha256(goneStl);
      fs.mkdirSync(path.join(storeDir, goneHash.slice(0, 2)), { recursive: true });
      const block = path.join(storeDir, goneHash.slice(0, 2), goneHash);
      fs.writeFileSync(block, 'not a folder');
      const gone = (await api('/api/models?limit=500')).data.models.find(m => m.name === 'Gone');
      const up = await upload(gone.id, [['gone_notes.txt', 'keep me']]);
      assert(up.status >= 400, `Upload should fail while the store folder is blocked, got ${up.status}`);
      let d = (await api(`/api/models/${gone.id}`)).data;
      assert(!d.content_hash && d.files.length === 1 && d.files[0].library_path === path.join(libDir, 'Gone/gone.stl'), `The model changed after a failed copy: ${JSON.stringify(d.files)}`);
      const dl = await api(`/api/files/${d.files[0].id}/download`, { raw: true });
      assert(dl.status === 200 && dl.data.equals(Buffer.from(goneStl)), 'The file can no longer be downloaded after a failed copy');
      assert(!fs.readdirSync(path.join(storeDir, '.staging')).length, 'A half-copied model was left in the staging folder');
      assert(uploadsTemp().length === 0, 'Temporary uploads were left behind');
      fs.rmSync(block);
      const again = await upload(gone.id, [['gone_notes.txt', 'keep me']]);
      assert(again.status === 201, `Upload after unblocking failed: ${again.status} ${JSON.stringify(again.data)}`);
      d = (await api(`/api/models/${gone.id}`)).data;
      assert(d.content_hash === sha256(goneStl) && d.files.length === 2, 'The retry did not store the model with both files');
      assert(fs.existsSync(path.join(libDir, 'Gone/gone.stl')), 'The old file was removed');
    });

    await check('Old library folder: an adopted model survives a database rebuild from the store', async () => {
      await server.stop();
      fs.rmSync(path.join(dataDir, 'layerloft.db'));
      const out = execFileSync(process.execPath, [path.join(ROOT_DIR, 'scripts/rebuild-from-store.js')], {
        cwd: ROOT_DIR, stdio: 'pipe', env: { ...process.env, DATA_DIR: dataDir, LIBRARY_PATH: libDir, NODE_ENV: 'test' }
      }).toString();
      assert(/ 0 failed\./.test(out), `Rebuild reported failures: ${out}`);
      server = await startTestServer({ dataDir, libDir, port, extraEnv: env });
      // The rebuilt database has no users yet.
      await fetch(`${base}/api/auth/register`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'onlyadmin', password: 'Password123!', email: 'only@example.com' })
      });
      session = await loginSession(base, 'onlyadmin', 'Password123!');
      const models = (await api('/api/models?limit=500')).data.models;
      const hook = models.find(m => m.name === 'Desk Hook');
      assert(hook && hook.content_hash === sha256(oldHook), 'Desk Hook was not restored');
      const d = (await api(`/api/models/${hook.id}`)).data;
      assert(d.files.length === 3 && d.tags.some(t => t.name === 'keepme'), `Restored Desk Hook is incomplete: ${d.files.length} files, tags ${JSON.stringify(d.tags)}`);
    });

    // ─── Library check: the store is LayerLoft's own library ─────────────
    const runLibraryCheck = async () => {
      const start = await api('/api/store/check', { method: 'POST' });
      assert(start.status === 202, `Library check did not start: ${start.status} ${JSON.stringify(start.data)}`);
      for (let i = 0; i < 100; i++) {
        const st = await api('/api/store/check');
        if (!st.data.running) {
          assert(st.data.report && !st.data.report.error, `Library check failed: ${JSON.stringify(st.data.report)}`);
          return st.data.report;
        }
        await new Promise(r => setTimeout(r, 100));
      }
      throw new Error('Library check did not finish');
    };
    const hookHash = sha256(oldHook);

    await check('Library check: a store that matches the library reports nothing and changes nothing', async () => {
      const before = snapshotTree(storeDir);
      const report = await runLibraryCheck();
      const stored = (await api('/api/models?limit=500')).data.models.filter(m => m.content_hash).length;
      assert(report.models >= stored && stored > 0 && report.filesChecked > 0, `Expected ${stored} models checked: ${JSON.stringify(report)}`);
      const found = Object.values(report.counts).reduce((a, b) => a + b, 0);
      assert(found === 0, `A clean store reported problems: ${JSON.stringify(report.counts)} ${JSON.stringify(report).slice(0, 600)}`);
      assert(JSON.stringify(snapshotTree(storeDir)) === JSON.stringify(before), 'The check changed something in the store');
    });

    let missingName;
    await check('Library check: reports a missing file, a model kept on disk, files added by hand and a stranger folder, and changes nothing', async () => {
      const models = (await api('/api/models?limit=500')).data.models;
      const bin = models.find(m => m.content_hash === binHash);
      const hook = models.find(m => m.content_hash === hookHash);
      assert(bin && hook, 'Drawer Bin and Desk Hook should be in the library');
      const binDetail = (await api(`/api/models/${bin.id}`)).data;
      const extra = binDetail.files.find(f => !/\.stl$/i.test(f.original_name) && !f.is_archive_entry);
      assert(extra, `Drawer Bin has no extra file to remove: ${JSON.stringify(binDetail.files.map(f => f.original_name))}`);
      missingName = extra.original_name;
      fs.unlinkSync(extra.library_path);
      fs.writeFileSync(path.join(hashDir(binHash), 'files', 'by-hand.stl'), makeStl('by-hand', 2));
      fs.mkdirSync(path.join(storeDir, 'my-own-folder'), { recursive: true });
      fs.writeFileSync(path.join(storeDir, 'my-own-folder', 'dropped.stl'), makeStl('dropped', 3));
      const del = await api(`/api/models/${hook.id}?deleteDisk=false`, { method: 'DELETE' });
      assert(del.status === 200, `Removing Desk Hook from the app failed: ${del.status}`);
      const count = (await api('/api/models?limit=500')).data.models.length;

      const before = snapshotTree(storeDir);
      const report = await runLibraryCheck();
      assert(JSON.stringify(snapshotTree(storeDir)) === JSON.stringify(before), 'The check changed something in the store');
      assert(report.counts.missingFiles === 1 && report.missingFiles[0].file === missingName && report.missingFiles[0].modelId === bin.id, `Missing file not reported: ${JSON.stringify(report.missingFiles)}`);
      assert(report.counts.notInLibrary === 1 && report.notInLibrary[0].hash === hookHash && report.notInLibrary[0].name === 'Desk Hook', `Model kept on disk not reported: ${JSON.stringify(report.notInLibrary)}`);
      assert(report.strayFiles.some(f => f.path.endsWith('/files/by-hand.stl') && f.modelId === bin.id), `File added by hand not reported: ${JSON.stringify(report.strayFiles)}`);
      assert(report.unknownEntries.some(e => e.path === 'my-own-folder'), `Stranger folder not reported: ${JSON.stringify(report.unknownEntries)}`);
      assert(report.counts.modelsMissingFolder === 0 && report.counts.brokenMeta === 0, `Unexpected findings: ${JSON.stringify(report.counts)}`);
      // Nothing was imported from the files added by hand, and the missing file is still listed.
      assert((await api('/api/models?limit=500')).data.models.length === count, 'The check added or removed models');
      const after = (await api(`/api/models/${bin.id}`)).data;
      assert(after.files.some(f => f.original_name === missingName), 'The check removed the missing file from the library');
      assert(!after.files.some(f => f.original_name.endsWith('by-hand.stl')), 'The check added a file someone put in by hand');
    });

    await check('Library check: "Add back" restores a model kept on disk from meta.json, only on request and only once', async () => {
      assert((await fetch(`${base}/api/store/check/add-back`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hashes: [hookHash] }) })).status === 401, 'Anonymous add-back was not refused');
      assert((await api('/api/store/check/add-back', { method: 'POST', body: { hashes: [] } })).status === 400, 'An empty list was not refused');
      const res = await api('/api/store/check/add-back', { method: 'POST', body: { hashes: [hookHash, 'not-a-hash', binHash] } });
      assert(res.status === 200 && res.data.added.length === 1 && res.data.added[0].hash === hookHash, `Desk Hook was not added back: ${JSON.stringify(res.data)}`);
      assert(res.data.skipped.some(s => s.hash === binHash && /already/.test(s.reason)) && res.data.skipped.some(s => s.hash === 'not-a-hash'), `Wrong skips: ${JSON.stringify(res.data.skipped)}`);
      const d = (await api(`/api/models/${res.data.added[0].modelId}`)).data;
      assert(d.name === 'Desk Hook' && d.files.length === 3, `Added-back model is incomplete: ${d.name}, ${d.files && d.files.length} files`);
      const st = (await api('/api/store/check')).data;
      assert(!st.report.notInLibrary.some(n => n.hash === hookHash) && st.report.counts.notInLibrary === 0, 'The report still lists the model that was added back');
      const again = await api('/api/store/check/add-back', { method: 'POST', body: { hashes: [hookHash] } });
      assert(again.data.added.length === 0, 'A model was added twice');
    });

    await check('Library check: the interval is saved with the system settings, and 0 turns it off', async () => {
      assert((await api('/api/store/check')).data.interval_hours === 24, 'The default interval should be 24 hours');
      assert((await api('/api/settings/system', { method: 'POST', body: { store_check_interval: '0' } })).status === 200, 'Saving the interval failed');
      assert((await api('/api/store/check')).data.interval_hours === 0, 'An interval of 0 should turn the check off');
      await api('/api/settings/system', { method: 'POST', body: { store_check_interval: '12' } });
      assert((await api('/api/store/check')).data.interval_hours === 12, 'The interval was not saved');
      assert((await api('/api/settings/system')).data.store_check_interval === '12', 'The settings API does not return the interval');
    });

    await check('Printers: the page may open each saved printer\'s websocket, and nothing else', async () => {
      const before = (await api('/api/settings/system')).data.printers || '[]';
      try {
        const printers = [
          { id: 'csp1', name: 'Plain', url: 'http://192.168.1.50:7125' },
          { id: 'csp2', name: 'Secure', url: 'https://printer.example.com/' },
          { id: 'csp3', name: 'Bed only', url: '', bed_width: 200, bed_depth: 200, bed_height: 200 },
          { id: 'csp4', name: 'Odd', url: "javascript:alert(1)" },
          { id: 'csp5', name: 'Not a URL', url: "x; script-src *" }
        ];
        assert((await api('/api/settings/system', { method: 'POST', body: { printers: JSON.stringify(printers) } })).status === 200, 'Saving the printers failed');
        const csp = (await api('/api/settings/system')).headers.get('content-security-policy') || '';
        const connect = (csp.split(';').find(d => d.trim().startsWith('connect-src')) || '').trim();
        assert(/ ws:\/\/192\.168\.1\.50:7125( |$)/.test(connect), `The plain printer's websocket is not allowed: ${connect}`);
        assert(/ wss:\/\/printer\.example\.com( |$)/.test(connect), `The https printer's websocket is not allowed: ${connect}`);
        assert(!/javascript|script-src \*|\*/.test(connect) && csp.split(';').filter(d => d.trim().startsWith('script-src ')).length === 1, `A bad address got into the policy: ${csp}`);
      } finally {
        await api('/api/settings/system', { method: 'POST', body: { printers: before } });
      }
    });

    await check('3MF project info: title, designer, license and description are read from the 3MF, as plain text, without changing the file', async () => {
      const desc = '&lt;p&gt;A &lt;b&gt;bun&lt;/b&gt; &amp;amp; friends&lt;/p&gt;&lt;ul&gt;&lt;li&gt;FDM&lt;/li&gt;&lt;li&gt;resin&lt;/li&gt;&lt;/ul&gt;&lt;img src="https://example.com/x.png"&gt;';
      const zip = new AdmZip();
      zip.addFile('[Content_Types].xml', Buffer.from('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'));
      zip.addFile('_rels/.rels', Buffer.from('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'));
      zip.addFile('3D/3dmodel.model', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Application">BambuStudio-02.06.00.51</metadata><metadata name="Copyright">[]</metadata><metadata name="CreationDate">2026-12-01</metadata><metadata name="Description">${desc}</metadata><metadata name="Designer">3D10</metadata><metadata name="License">BY-SA</metadata><metadata name="ModificationDate"></metadata><metadata name="Title">Bao bun dumpling </metadata><metadata name="OrcaSlicer">2.4.0-beta</metadata><resources><object id="1" type="model"><metadata name="Title">Not the project</metadata><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object></resources><build><item objectid="1"/></build></model>`));
      const buf = zip.toBuffer();
      const m = await api('/api/models', { method: 'POST', body: { name: 'Bao Bun' } });
      assert(m.status === 201, `Create failed: ${m.status}`);
      const up = await upload(m.data.id, [['bao.3mf', buf], ['bao.stl', makeStl('bao', 7)]]);
      assert(up.status === 201, `Upload failed: ${up.status} ${JSON.stringify(up.data)}`);
      const d = (await api(`/api/models/${m.data.id}`)).data;
      const f3 = d.files.find(f => f.file_type === '3mf');
      const fStl = d.files.find(f => f.file_type === 'stl');
      const before = sha256(fs.readFileSync(f3.library_path));
      const res = await api(`/api/files/${f3.id}/3mf-info`);
      assert(res.status === 200, `3MF info failed: ${res.status} ${JSON.stringify(res.data)}`);
      const info = res.data.info;
      assert(info.title === 'Bao bun dumpling' && info.designer === '3D10' && info.license === 'BY-SA', `Wrong fields: ${JSON.stringify(info)}`);
      assert(info.application === 'OrcaSlicer 2.4.0-beta' && info.creationDate === '2026-12-01', `Wrong program or date: ${JSON.stringify(info)}`);
      assert(!('copyright' in info) && !('modificationDate' in info), `Empty fields should be left out: ${JSON.stringify(info)}`);
      assert(info.description === 'A bun & friends\n• FDM\n• resin', `The description is not plain text: ${JSON.stringify(info.description)}`);
      assert(!JSON.stringify(info).includes('example.com') && !JSON.stringify(info).includes('<'), 'A link or a tag got through');
      assert(sha256(fs.readFileSync(f3.library_path)) === before && before === sha256(buf), 'Reading the 3MF info changed the file');
      assert((await api(`/api/files/${fStl.id}/3mf-info`)).status === 404, 'An STL file should have no 3MF info');
      assert((await api('/api/files/999999/3mf-info')).status === 404, 'A missing file should give 404');
      const plain = await api('/api/models', { method: 'POST', body: { name: 'Plain 3MF' } });
      await upload(plain.data.id, [['plain.3mf', make3mf('Only a title')]]);
      const p3 = (await api(`/api/models/${plain.data.id}`)).data.files.find(f => f.file_type === '3mf');
      const pr = await api(`/api/files/${p3.id}/3mf-info`);
      assert(pr.status === 200 && pr.data.info.title === 'Only a title' && Object.keys(pr.data.info).length === 1, `A plain 3MF gave: ${JSON.stringify(pr.data)}`);
      const broken = await api('/api/models', { method: 'POST', body: { name: 'Broken 3MF' } });
      await upload(broken.data.id, [['broken.3mf', Buffer.from('not a zip at all')]]);
      const b3 = (await api(`/api/models/${broken.data.id}`)).data.files.find(f => f.file_type === '3mf');
      if (b3) assert((await api(`/api/files/${b3.id}/3mf-info`)).status === 422, 'A broken 3MF should give 422');
    });

    await check('3MF project pictures: pictures under Auxiliaries are listed and served, previews and avatars are not, and the file is unchanged', async () => {
      const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([20, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(12, 1)]);
      const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16, 2)]);
      const zip = new AdmZip(make3mf('With Pictures'));
      zip.addFile('Auxiliaries/Model Pictures/front.webp', webp);
      zip.addFile('Auxiliaries/Model Pictures/side.png', TINY_PNG);
      zip.addFile('Auxiliaries/Assembly Guide/step1.jpg', jpeg);
      zip.addFile('Auxiliaries/Model Pictures/fake.png', Buffer.from('<svg onload="alert(1)"></svg>'));
      zip.addFile('Auxiliaries/Model Pictures/huge.png', Buffer.concat([TINY_PNG.subarray(0, 8), Buffer.alloc(4 * 1024 * 1024 + 1)]));
      zip.addFile('Auxiliaries/.thumbnails/thumbnail_3mf.png', TINY_PNG);
      zip.addFile('Auxiliaries/Profile Pictures/avatar.webp', webp);
      zip.addFile('Metadata/plate_1.png', TINY_PNG);
      const buf = zip.toBuffer();
      const m = await api('/api/models', { method: 'POST', body: { name: 'Picture Project' } });
      await upload(m.data.id, [['pictures.3mf', buf]]);
      const f3 = (await api(`/api/models/${m.data.id}`)).data.files.find(f => f.file_type === '3mf');
      const res = await api(`/api/files/${f3.id}/3mf-pictures`);
      assert(res.status === 200, `Listing failed: ${res.status} ${JSON.stringify(res.data)}`);
      const names = res.data.pictures.map(p => p.name);
      assert(JSON.stringify(names) === JSON.stringify(['front.webp', 'side.png', 'step1.jpg']), `Wrong pictures: ${JSON.stringify(names)}`);
      assert(res.data.skipped === 2, `The fake and the oversized picture should be skipped: ${res.data.skipped}`);
      const types = res.data.pictures.map(p => p.type).join(',');
      assert(types === 'webp,png,jpeg', `Wrong types: ${types}`);
      for (const [i, expected, type] of [[0, webp, 'webp'], [1, TINY_PNG, 'png'], [2, jpeg, 'jpeg']]) {
        const pic = await api(`/api/files/${f3.id}/3mf-pictures/${i}`, { raw: true });
        assert(pic.status === 200 && pic.data.equals(expected), `Picture ${i} came back wrong: ${pic.status}`);
        assert(pic.headers.get('content-type') === `image/${type}` && pic.headers.get('x-content-type-options') === 'nosniff', `Picture ${i} has the wrong headers: ${pic.headers.get('content-type')}`);
      }
      assert((await api(`/api/files/${f3.id}/3mf-pictures/3`)).status === 404, 'A picture past the end should give 404');
      assert((await api(`/api/files/${f3.id}/3mf-pictures/..%2F..%2Fetc`)).status === 404, 'A picture by name should give 404');
      assert(sha256(fs.readFileSync(f3.library_path)) === sha256(buf), 'Reading the pictures changed the 3MF');
      const plain = (await api('/api/models', { method: 'POST', body: { name: 'No Pictures' } })).data;
      await upload(plain.id, [['none.3mf', make3mf('No Pictures')], ['none.stl', makeStl('none', 3)]]);
      const files = (await api(`/api/models/${plain.id}`)).data.files;
      const none = await api(`/api/files/${files.find(f => f.file_type === '3mf').id}/3mf-pictures`);
      assert(none.status === 200 && none.data.pictures.length === 0 && none.data.skipped === 0, `A 3MF without pictures gave: ${JSON.stringify(none.data)}`);
      assert((await api(`/api/files/${files.find(f => f.file_type === 'stl').id}/3mf-pictures`)).status === 404, 'An STL should have no 3MF pictures');
    });

    await check('Restore: "Database only" leaves the store info alone; "Database and store info" rolls meta.json back and sets later models aside', async () => {
      const keepStl = makeStl('restore-keep', 4);
      const laterStl = makeStl('restore-later', 6);
      const keep = (await api('/api/models', { method: 'POST', body: { name: 'Before Restore' } })).data;
      await upload(keep.id, [['keep.stl', keepStl]]);
      const backup = await api('/api/system/backup', { raw: true });
      assert(backup.status === 200, `Backup failed: ${backup.status}`);
      const renamed = await api(`/api/models/${keep.id}`, { method: 'PUT', body: { name: 'After Backup' } });
      assert(renamed.status === 200, `Rename failed: ${renamed.status} ${JSON.stringify(renamed.data)}`);
      assert(readMeta(sha256(keepStl)).name === 'After Backup', 'The rename did not reach meta.json');
      const later = (await api('/api/models', { method: 'POST', body: { name: 'Added Later' } })).data;
      await upload(later.id, [['later.stl', laterStl]]);
      const laterHash = sha256(laterStl);
      assert(fs.existsSync(hashDir(laterHash)), 'The later model is not in the store');

      const restore = async mode => {
        const form = new FormData();
        if (mode) form.append('mode', mode);
        form.append('backup', new Blob([backup.data]), 'backup.zip');
        const res = await api('/api/system/restore', { method: 'POST', body: form });
        session = await loginSession(base, 'onlyadmin', 'Password123!');
        return res;
      };

      const bad = await restore('wholeStore');
      assert(bad.status === 400, `An unknown mode should be refused: ${bad.status} ${JSON.stringify(bad.data)}`);

      const storeBefore = snapshotTree(storeDir);
      const dbOnly = await restore('databaseOnly');
      assert(dbOnly.status === 200 && dbOnly.data.mode === 'databaseOnly' && !dbOnly.data.store, `Database-only restore failed: ${dbOnly.status} ${JSON.stringify(dbOnly.data)}`);
      assert(JSON.stringify(snapshotTree(storeDir)) === JSON.stringify(storeBefore), 'A database-only restore changed the store');
      assert(readMeta(sha256(keepStl)).name === 'After Backup', 'A database-only restore changed meta.json');
      const names = (await api('/api/models?limit=500')).data.models.map(m => m.name);
      assert(names.includes('Before Restore') && !names.includes('Added Later'), `The database was not restored: ${JSON.stringify(names)}`);

      const noMode = await restore(null);
      assert(noMode.status === 200 && noMode.data.mode === 'databaseOnly', `With no mode the restore should be database only: ${JSON.stringify(noMode.data)}`);

      const both = await restore('databaseAndStore');
      assert(both.status === 200 && both.data.mode === 'databaseAndStore', `Store restore failed: ${both.status} ${JSON.stringify(both.data)}`);
      assert(both.data.store.movedAway === 1 && both.data.store.failed === 0 && both.data.store.updated > 0, `Unexpected store result: ${JSON.stringify(both.data.store)}`);
      assert(/Store: info of \d+ models? rolled back, 1 model not in the backup set aside/.test(both.data.message), `The message should say what happened to the store: ${both.data.message}`);
      assert(readMeta(sha256(keepStl)).name === 'Before Restore', `meta.json was not rolled back: ${readMeta(sha256(keepStl)).name}`);
      assert(!fs.existsSync(hashDir(laterHash)), 'The model added after the backup is still in the store');
      const away = both.data.store.keptIn;
      assert(away && away.startsWith(path.join(path.resolve(storeDir), '.restored-away') + path.sep), `Set-aside folder in the wrong place: ${away}`);
      const moved = path.join(away, 'models', laterHash.slice(0, 2), laterHash);
      assert(fs.readFileSync(path.join(moved, 'files', 'later.stl'), 'utf8') === laterStl, 'The set-aside model lost its file');
      const oldMeta = JSON.parse(fs.readFileSync(path.join(away, 'meta', `${sha256(keepStl)}.json`), 'utf8'));
      assert(oldMeta.name === 'After Backup', 'The replaced meta.json was not kept');

      const report = await runLibraryCheck();
      assert(!(report.unknownEntries || []).some(e => /restored-away/.test(e.path)), `Library check reports the set-aside folder: ${JSON.stringify(report.unknownEntries)}`);
      assert(!(report.notInLibrary || []).some(e => e.hash === laterHash), 'Library check still sees the set-aside model');
    });
  } finally {
    await server.stop();
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {}
  }
}

// ─── Add from link (#65): Thingiverse, against a stand-in for its API ──────

async function runModelSiteTests() {
  console.log('\n\x1b[1m[Add from link] Models from a Thingiverse link (stand-in API, no real calls)\x1b[0m');
  const modelSites = require('../server/utils/modelSites');
  const { startThingiverseMock } = require('./e2e/support/thingiverse-mock');
  const mock = await startThingiverseMock({ bigBytes: 4096 });

  await check('Add from link: Thingiverse links are read in their usual forms, others are refused, Printables and MakerWorld are not supported yet', () => {
    const good = {
      'https://www.thingiverse.com/thing:12345': '12345',
      'http://thingiverse.com/thing:12345/files': '12345',
      'thingiverse.com/thing:12345': '12345',
      'www.thingiverse.com/thing:007#comments': '7',
      'https://www.thingiverse.com/thing:12345?ref=abc': '12345',
      '  https://www.thingiverse.com/thing:42/remixes  ': '42'
    };
    for (const [link, id] of Object.entries(good)) {
      const p = modelSites.parseModelLink(link);
      assert(p && p.site === 'thingiverse' && p.id === id && p.url === `https://www.thingiverse.com/thing:${id}`, `${link} read as ${JSON.stringify(p)}`);
    }
    for (const bad of ['', 'not a link', 'https://www.thingiverse.com/', 'https://www.thingiverse.com/thing:abc', 'https://www.thingiverse.com/thing:0',
      'https://evilthingiverse.com/thing:1', 'https://thingiverse.com.example.com/thing:1', 'javascript:alert(1)', 'ftp://www.thingiverse.com/thing:1', 'https://www.thingiverse.com/thing:12345abc']) {
      assert(modelSites.parseModelLink(bad) === null, `${JSON.stringify(bad)} should not be read as a link: ${JSON.stringify(modelSites.parseModelLink(bad))}`);
    }
    for (const [link, label] of [['https://www.printables.com/model/123-box', 'Printables'], ['makerworld.com/en/models/456', 'MakerWorld']]) {
      const p = modelSites.parseModelLink(link);
      assert(p && p.unsupported && p.label === label, `${link} read as ${JSON.stringify(p)}`);
    }
  });

  await check('Add from link: every ModelLinks.* handler in public/js/model-links.js exists, app.js opens it only through window.ModelLinks, and the settings form never holds a token', () => {
    const src = fs.readFileSync(path.join(ROOT_DIR, 'public/js/model-links.js'), 'utf8');
    // UI.secretReveal draws the Owner's Show token button (components.js).
    const sandbox = { window: {}, document: {}, API: {}, App: {}, UI: { secretReveal: () => '<button class="secret-reveal-btn">Show token</button>' }, console };
    vm.createContext(sandbox);
    vm.runInContext(src, sandbox);
    const ML = sandbox.window.ModelLinks;
    assert(ML && typeof ML.addToNewModelDialog === 'function' && typeof ML.renderSettings === 'function', 'window.ModelLinks is missing its entry points');
    const missing = [...new Set([...src.matchAll(/\bModelLinks\.([a-zA-Z0-9_]+)\s*\(/g)].map(m => m[1]))].filter(n => typeof ML[n] !== 'function');
    assert(missing.length === 0, `Missing ModelLinks handlers: ${missing.join(', ')}`);
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'public/js/app.js'), 'utf8');
    assert(appSrc.includes('window.ModelLinks.addToNewModelDialog()') && appSrc.includes('window.ModelLinks.renderSettings(content)'), 'app.js does not open Add from link');
    const html = fs.readFileSync(path.join(ROOT_DIR, 'public/index.html'), 'utf8');
    assert(/<script src="\/js\/model-links\.js\?v=\d+"><\/script>/.test(html), 'index.html does not load model-links.js');
    const form = ML.settingsForm({ thingiverse_enabled: true, thingiverse_token_set: true });
    assert(form.includes('checked') && form.includes('A token is saved') && form.includes('Remove token') && !/value="[^"]+"[^>]*thingiverse_token|name="thingiverse_token"[^>]*value=/.test(form), 'The settings form shows a token or misses its state');
    assert(form.includes('https://www.thingiverse.com/apps/create') && /license/i.test(form), 'The settings form lacks the note on where the token comes from and on licenses');
    const empty = ML.settingsForm({ thingiverse_enabled: false, thingiverse_token_set: false });
    assert(!empty.includes('Remove token') && empty.includes('No token is saved yet'), 'The settings form with no token is wrong');
    assert(form.includes('Show token') && !empty.includes('Show token'), 'The Show token button belongs beside a saved token only');
  });

  await check('Add from link: a Thingiverse description keeps its formatting as Markdown, and nothing in it can run', () => {
    const md = modelSites.htmlToMarkdown;
    const nice = md('<h2>Print it</h2><p>Use <strong>0.2 mm</strong> layers, <em>no</em> <del>raft</del>.</p><ul><li>One</li><li>Two</li></ul><ol><li>First</li><li>Second</li></ol><p><a href="https://example.com/a?x=1&amp;y=(2)">link</a> and <a href="mailto:a@b.co">mail</a></p><img src="https://cdn.example.com/p.jpg" alt="The [part]"><pre>M3 x 10\n  *keep* <b>this</b></pre><p>Run <code>G28</code></p><hr><table><tr><td>a</td><td>b</td></tr></table>');
    assert(nice === '## Print it\n\nUse **0.2 mm** layers, *no* ~~raft~~.\n\n- One\n- Two\n\n1. First\n2. Second\n\n[link](https://example.com/a?x=1&y=%282%29) and [mail](mailto:a@b.co)\n\n![The part](https://cdn.example.com/p.jpg)\n\n```\nM3 x 10\n  *keep* this\n```\n\nRun `G28`\n\n---\n\na | b', `Markdown: ${JSON.stringify(nice)}`);
    const bad = md('<script>alert(1)</script><p onclick="x()" style="background:url(javascript:x)">hi</p><iframe src="https://evil.example"></iframe><object data=x></object><a href="javascript:alert(1)">js</a><a href="  JaVaScRiPt:alert(1)">js2</a><a href="data:text/html,<script>alert(1)</script>">d</a><a href="//evil.example/x">proto</a><a href="vbscript:x">vb</a><img src="javascript:alert(1)" alt="x"><img src="data:image/svg+xml,<svg onload=alert(1)>"><img src="x" onerror="alert(1)"><svg onload="alert(1)"><circle/></svg><form action="https://evil.example"><input name="p"><button>go</button></form><b onmouseover="x()">bold</b><a href="https://ok.example/a)b](javascript:alert(1)">trick</a><!-- <script>alert(1)</script> --><scr<script>ipt>alert(1)</script>');
    assert(!/<\s*\/?\s*(script|iframe|object|svg|form|input|button|img|style)\b|onerror|onclick|onload|onmouseover|alert\(1\)\)|\]\(\s*(javascript|data|vbscript|\/\/)/i.test(bad), `Something that could run was kept: ${JSON.stringify(bad)}`);
    assert(!/\]\([^)]*\)[^\s]*javascript:/i.test(bad), `A link was broken open: ${JSON.stringify(bad)}`);
    assert(bad.includes('hi') && bad.includes('js') && !/\]\(https:\/\/ok\.example\/a\)/.test(bad), `The text should stay and a ")" in an address be encoded: ${JSON.stringify(bad)}`);
    for (const link of bad.match(/\]\(([^)]*)\)/g) || []) assert(/^\]\((https?:\/\/|mailto:)[^\s]*\)$/i.test(link), `Only http(s) and mailto addresses may be kept: ${link}`);
    assert(md('') === '' && md(null) === '' && md('<p></p><b> </b>') === '', 'Empty input gives nothing');
    const long = md(`<p>${'word '.repeat(10000)}</p>`, 1000);
    assert(long.length <= 1002 && long.endsWith('…'), `A long description is cut: ${long.length}`);
  });

  await check('Add from link: a thing\'s Post-Printing part is kept in the print tips under a Post-Processing heading', () => {
    const base = { name: 'Vase', instructions_html: '<p>Print slowly.</p>' };
    const tips = parts => modelSites.mapThing('5', { ...base, details_parts: parts }).printTips;
    assert(tips([{ type: 'tips', name: 'Post-Printing', data: [{ body: '<p>Sand it, then <b>prime</b>.</p>' }] }]) === 'Print slowly.\n\n## Post-Processing\n\nSand it, then **prime**.', `Post-printing as a list of objects: ${JSON.stringify(tips([{ type: 'tips', name: 'Post-Printing', data: [{ body: '<p>Sand it, then <b>prime</b>.</p>' }] }]))}`);
    assert(tips([{ name: 'Post-Processing', data: '<ul><li>Glue</li></ul>' }]).endsWith('## Post-Processing\n\n- Glue'), 'Post-processing as one HTML string');
    assert(tips([{ type: 'summary', name: 'Summary', data: 'x' }, { type: 'tips', name: 'Print Settings', data: ['y'] }, null, 'junk']) === 'Print slowly.', 'Other parts are not added');
    assert(modelSites.mapThing('5', { name: 'V', details_parts: [{ name: 'Post-Printing', data: ['<script>alert(1)</script>'] }] }).printTips === '', 'Nothing is added when the part holds only scripts');
    assert(modelSites.mapThing('5', { name: 'V', details_parts: [{ name: 'post printing', data: [{ body: '<img src=x onerror=alert(1)>' }] }] }).printTips === '', 'A picture with an unsafe address adds nothing');
    // A part that holds only a picture: a bare address, an object with sizes, or an <img>.
    const pic = 'https://cdn.thingiverse.com/assets/x/post.jpg';
    for (const data of [[pic], [{ url: pic }], [{ image: { sizes: [{ type: 'display', size: 'large', url: pic }] } }], '<p><img src="' + pic + '" alt="after"></p>', [{ sizes: [{ type: 'display', size: 'medium', url: pic }] }]]) {
      const t = tips([{ type: 'tips', name: 'Post-Printing', data }]);
      assert(t === `Print slowly.\n\n## Post-Processing\n\n![${typeof data === 'string' ? 'after' : ''}](${pic})`, `A picture-only part should be kept: ${JSON.stringify(data)} -> ${JSON.stringify(t)}`);
    }
    assert(tips([{ name: 'Post-Printing', data: [{ url: 'javascript:alert(1)' }, 'data:image/png;base64,AAAA', { image: { sizes: [{ type: 'display', size: 'large', url: 'javascript:x' }] } }] }]) === 'Print slowly.', 'Unsafe picture addresses add nothing');
    const shapes = modelSites.postPartShapes({ details_parts: [{ type: 'tips', name: 'Post-Printing', data: [{ image_id: 7, secret_text: 'do not log me' }] }, { name: 'Summary', data: 'x' }] });
    assert(shapes.length === 1 && shapes[0].includes('image_id: number') && !JSON.stringify(shapes).includes('do not log me'), `The shape has names and kinds, never content: ${JSON.stringify(shapes)}`);
    assert(modelSites.mapThing('5', { name: 'V' }).printTips === '' && modelSites.mapThing('5', { name: 'V', details_parts: 'odd' }).printTips === '', 'No parts, or odd ones, add nothing');
  });

  await check('Add from link: Thingiverse\'s answer is mapped to name, Markdown description, creator, license, tags, pictures (main one first) and files, and odd fields are left out', () => {
    const thing = {
      name: 'Clip <b>One</b>', creator: { name: 'maker_jo' }, license: 'Creative Commons - Attribution',
      description_html: '<p>Hello &amp; <script>alert(1)</script>welcome</p><ul><li>One</li><li>Two</li></ul><a href="https://example.com/x">here</a><a href="javascript:alert(1)">bad</a><img src="https://example.com/t.png" onerror="alert(1)"><style>p{}</style>&#60;b&#62;',
      instructions: 'Use supports.', default_image: { id: 9 }
    };
    const images = [
      { id: 1, name: 'side.jpg', sizes: [{ type: 'thumb', size: 'small', url: 'https://cdn.example.com/s.jpg' }, { type: 'display', size: 'large', url: 'https://cdn.example.com/side_large.jpg' }] },
      { id: 9, name: 'main', sizes: [{ type: 'display', size: 'medium', url: 'https://cdn.example.com/main.png' }] },
      { id: 3, name: 'odd.bmp', sizes: [{ type: 'display', size: 'large', url: 'https://cdn.example.com/odd.bmp' }] },
      null, 'junk', { id: 4, sizes: 'nope' }
    ];
    const tags = [{ name: 'Clip' }, { tag: 'clip' }, 'desk', { name: '' }, 42, null];
    const files = [{ name: '../../etc/clip.stl', size: 100, download_url: 'https://api.thingiverse.com/files/1/download', direct_url: 'https://cdn.thingiverse.com/x/clip.stl' }, { name: 'x.stl', download_url: 'javascript:alert(1)' }, null];
    const m = modelSites.mapThing('77', thing, { files, images, tags });
    assert(m.name === 'Clip One', `name: ${m.name}`);
    assert(m.description === 'Hello & welcome\n\n- One\n- Two\n\n[here](https://example.com/x)bad\n\n![](https://example.com/t.png)\n\n<b>', `description: ${JSON.stringify(m.description)}`);
    assert(!/<script|alert\(1\)\)|onerror|<img|<style/i.test(m.description) && !m.description.includes('javascript:'), `description kept HTML: ${m.description}`);
    assert(m.printTips === 'Use supports.', `print tips: ${m.printTips}`);
    assert(m.creator === 'maker_jo' && m.license === 'Creative Commons - Attribution', `creator/license: ${m.creator} / ${m.license}`);
    assert(m.sourceUrl === 'https://www.thingiverse.com/thing:77', `source: ${m.sourceUrl}`);
    assert(JSON.stringify(m.tags) === JSON.stringify(['Clip', 'desk']), `tags: ${JSON.stringify(m.tags)}`);
    assert(m.pictures.length === 2 && m.pictures[0].name === 'main.png' && m.pictures[0].isDefault && m.pictures[1].url === 'https://cdn.example.com/side_large.jpg',
      `pictures: ${JSON.stringify(m.pictures)}`);
    assert(m.files.length === 2 && m.files[0].name === 'clip.stl' && m.files[0].url === 'https://api.thingiverse.com/files/1/download' && m.files[0].fallbackUrl === 'https://cdn.thingiverse.com/x/clip.stl' && m.files[1].url === null, `files: ${JSON.stringify(m.files)}`);

    // A thing with almost nothing in it still maps, with the thing's number as its name.
    const bare = modelSites.mapThing('5', { creator: { first_name: 'Jo', last_name: 'Maker' }, tags: 'none' }, { files: { hits: [{ name: 'a.stl', direct_url: 'https://x.example.com/a.stl' }] }, images: null, tags: null });
    assert(bare.name === 'Thingiverse thing 5' && bare.creator === 'Jo Maker' && bare.license === '' && bare.description === '' && bare.tags.length === 0 && bare.files.length === 1,
      `bare thing: ${JSON.stringify(bare)}`);

    assert(modelSites.thingProblem({ is_private: true }) && /private/.test(modelSites.thingProblem({ is_private: 1 })), 'A private thing is not refused');
    assert(/published/.test(modelSites.thingProblem({ is_published: false }) || ''), 'An unpublished thing is not refused');
    assert(/removed/.test(modelSites.thingProblem({ is_deleted: true }) || ''), 'A removed thing is not refused');
    assert(modelSites.thingProblem(null) && modelSites.thingProblem([]), 'An empty answer is not refused');
    assert(modelSites.thingProblem({ is_private: false, is_published: true }) === null, 'A public thing is refused');
  });

  await check('Add from link: downloads stop at the size limit, go only to https on a named host (or the API), and the App Token goes to the API only', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-dl-'));
    try {
      const dest = path.join(tmp, 'huge.stl');
      let err = null;
      try { await modelSites.downloadFile(`${mock.url}/cdn/huge.stl`, dest, { apiBase: mock.url, maxBytes: 1000 }); } catch (e) { err = e; }
      assert(err && err.tooLarge, `Expected a size error, got ${err && err.message}`);
      assert(!fs.existsSync(dest), 'A download over the limit left its file behind');
      const ok2 = path.join(tmp, 'clip.stl');
      const bytes = await modelSites.downloadFile(`${mock.url}/cdn/cable_clip.stl`, ok2, { apiBase: mock.url });
      assert(bytes === mock.stl.length && fs.readFileSync(ok2, 'utf8') === mock.stl, 'The download is not the file');
      for (const url of ['http://cdn.example.com/a.stl', 'https://127.0.0.1/a.stl', 'https://localhost/a.stl', 'https://[::1]/a.stl', 'file:///etc/passwd']) {
        let refused = null;
        try { await modelSites.downloadFile(url, path.join(tmp, 'x.stl'), { apiBase: 'https://api.thingiverse.com' }); } catch (e) { refused = e; }
        assert(refused && /https|not valid/.test(refused.message), `${url} was not refused: ${refused && refused.message}`);
      }
      const api = 'https://api.thingiverse.com';
      assert(modelSites.downloadHeaders(`${api}/files/1/download`, api, 'tok').Authorization === 'Bearer tok', 'The API gets no token');
      assert(!('Authorization' in modelSites.downloadHeaders('https://cdn.thingiverse.com/a.stl', api, 'tok')), 'The file host gets the token');
      assert(!('Authorization' in modelSites.downloadHeaders('https://api.thingiverse.com.evil.example/a', api, 'tok')), 'A look-alike host gets the token');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  await check('Add from link: every request names LayerLoft, and the bot check in front of Thingiverse is told apart from a real refusal, a wrong token and a missing thing', async () => {
    assert(/^LayerLoft\/\d+\.\d+\.\d+ /.test(modelSites.USER_AGENT), `User-Agent: ${modelSites.USER_AGENT}`);
    const api = 'https://api.thingiverse.com';
    assert(modelSites.downloadHeaders(`${api}/files/1/download`, api, 'tok')['User-Agent'] === modelSites.USER_AGENT
      && modelSites.downloadHeaders('https://cdn.thingiverse.com/a.stl', api, 'tok')['User-Agent'] === modelSites.USER_AGENT, 'A download goes without LayerLoft\'s name');

    // Node's own fetch, as the 4.3 release sent it, gets the bot check's page.
    const plain = await fetch(`${mock.url}/things/4242`, { headers: { Authorization: `Bearer ${mock.token}` } });
    const plainBody = await plain.text();
    assert(plain.status === 403 && /Just a moment/.test(plainBody), `The stand-in let Node's own fetch through: ${plain.status}`);
    assert(modelSites.isBotCheck(plain), 'The bot check\'s page is not recognized');
    const json403 = new Response('{"error":"Forbidden"}', { status: 403, headers: { 'Content-Type': 'application/json' } });
    const html404 = new Response('<html></html>', { status: 404, headers: { 'Content-Type': 'text/html' } });
    assert(!modelSites.isBotCheck(json403) && !modelSites.isBotCheck(html404), 'A real refusal or a missing page was taken for the bot check');

    const client = modelSites.thingiverseClient({ token: mock.token, baseUrl: mock.url });
    const before = mock.requests.length;
    const thing = await client.getThing('4242');
    assert(thing && thing.name === 'Cable Clip', `A public thing was not read: ${JSON.stringify(thing)}`);
    assert(mock.requests.slice(before).every(q => q.userAgent === modelSites.USER_AGENT), `A request went without LayerLoft's name: ${JSON.stringify(mock.requests.slice(before))}`);

    const errorOf = async promise => { try { await promise; } catch (e) { return e; } return null; };
    const blocked = await errorOf(client.getThing('9191'));
    assert(blocked && blocked.status === 502 && /bot protection/.test(blocked.message) && !/private/.test(blocked.message), `Bot check: ${blocked && blocked.status} ${blocked && blocked.message}`);
    const refused = await errorOf(client.getThing('9090'));
    assert(refused && refused.status === 403 && /private/.test(refused.message) && /only visible to its creator/.test(refused.message), `Refusal: ${refused && refused.message}`);
    const filesRefused = await errorOf(client.getFiles('6060'));
    assert(filesRefused && filesRefused.status === 403 && /signed in/.test(filesRefused.message) && !/Thingiverse said/.test(filesRefused.message), `Files refusal: ${filesRefused && filesRefused.message}`);
    const wrongToken = await errorOf(modelSites.thingiverseClient({ token: 'a-wrong-token-1234', baseUrl: mock.url }).getThing('4242'));
    assert(wrongToken && wrongToken.status === 502 && /turned down the App Token/.test(wrongToken.message) && /Client ID/.test(wrongToken.message) && !wrongToken.message.includes('a-wrong-token-1234'), `Wrong token: ${wrongToken && wrongToken.message}`);
    const missing = await errorOf(client.getThing('4040'));
    assert(missing && missing.status === 404 && /no thing at this link/.test(missing.message), `Missing: ${missing && missing.message}`);

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-dl-'));
    try {
      const dlBlocked = await errorOf(modelSites.downloadFile(`${mock.url}/things/9191`, path.join(tmp, 'b.stl'), { apiBase: mock.url }));
      assert(dlBlocked && /bot protection/.test(dlBlocked.message), `Download bot check: ${dlBlocked && dlBlocked.message}`);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-modelsites-'));
  const dataDir = path.join(tmpRoot, 'data');
  const libDir = path.join(tmpRoot, 'library');
  fs.mkdirSync(dataDir, { recursive: true });
  const directRequests = mock.requests.length;
  const server = await startTestServer({ dataDir, libDir, extraEnv: { THINGIVERSE_API_URL: mock.url } });
  const base = server.baseUrl;
  let admin;
  const api = (endpoint, opts, session = admin) => sessionFetch(base, session, endpoint, opts);
  const thingRequests = () => mock.requests.filter(r => r.path.startsWith('/things') || r.path.startsWith('/files'));
  const uploadsTemp = () => fs.readdirSync(path.join(dataDir, 'uploads')).filter(n => /^\d+-[0-9a-f]{16}\./.test(n));

  try {
    await check('Add from link: off until an admin turns it on with a token; nothing is sent to Thingiverse before that', async () => {
      assert(server.ready, `Server did not start. Logs:\n${server.logs()}`);
      const reg = await fetch(`${base}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'tvadmin', password: 'Password123!', email: 'tv@example.com' }) });
      assert(reg.status === 201 || reg.status === 200, `Register failed: ${reg.status}`);
      admin = await loginSession(base, 'tvadmin', 'Password123!');
      const st = await api('/api/model-sites/status');
      assert(st.status === 200 && st.data.thingiverse === false, `Status: ${st.status} ${JSON.stringify(st.data)}`);
      const s = await api('/api/model-sites/settings');
      assert(s.status === 200 && s.data.thingiverse_enabled === false && s.data.thingiverse_token_set === false, `Settings: ${JSON.stringify(s.data)}`);
      const off = await api('/api/model-sites/import', { method: 'POST', body: { url: 'https://www.thingiverse.com/thing:4242' } });
      assert(off.status === 403 && /turned off/.test(off.data.error), `Import while off: ${off.status} ${JSON.stringify(off.data)}`);
      // On, but no token yet.
      const on = await api('/api/model-sites/settings', { method: 'POST', body: { thingiverse_enabled: true } });
      assert(on.status === 200 && on.data.thingiverse_enabled === true && on.data.thingiverse_token_set === false, `Turning on: ${JSON.stringify(on.data)}`);
      const noToken = await api('/api/model-sites/import', { method: 'POST', body: { url: 'https://www.thingiverse.com/thing:4242' } });
      assert(noToken.status === 403 && /App Token/.test(noToken.data.error), `Import with no token: ${noToken.status} ${JSON.stringify(noToken.data)}`);
      assert(mock.requests.length === directRequests, `Thingiverse was called while the feature could not be used: ${JSON.stringify(mock.requests.slice(directRequests))}`);
      const unsupported = await api('/api/model-sites/import', { method: 'POST', body: { url: 'https://www.printables.com/model/1-box' } });
      assert(unsupported.status === 400 && /Printables aren't supported yet/.test(unsupported.data.error), `Printables link: ${JSON.stringify(unsupported.data)}`);
    });

    await check('Add from link: the App Token is saved masked, never sent back (settings, system settings) and never logged, and can be replaced or removed', async () => {
      const bad = await api('/api/model-sites/settings', { method: 'POST', body: { thingiverse_token: 'has spaces in it' } });
      assert(bad.status === 400, `A token with spaces was taken: ${bad.status}`);
      const saved = await api('/api/model-sites/settings', { method: 'POST', body: { thingiverse_token: 'first-token-to-replace' } });
      assert(saved.status === 200 && saved.data.thingiverse_token_set === true, `Saving: ${JSON.stringify(saved.data)}`);
      const replaced = await api('/api/model-sites/settings', { method: 'POST', body: { thingiverse_token: mock.token } });
      assert(replaced.status === 200, `Replacing: ${replaced.status}`);
      const kept = await api('/api/model-sites/settings', { method: 'POST', body: { thingiverse_enabled: true, thingiverse_token: '' } });
      assert(kept.data.thingiverse_token_set === true, 'An empty token field removed the saved token');
      // The file holds only the site's switch; the token is the account's own (#67), in the database.
      const file = JSON.parse(fs.readFileSync(path.join(dataDir, 'model-sites.json'), 'utf8'));
      assert(!('token' in file.thingiverse) && file.thingiverse.enabled === true && !JSON.stringify(file).includes(mock.token), `The settings file: ${JSON.stringify(file)}`);
      if (process.platform !== 'win32') {
        const mode = fs.statSync(path.join(dataDir, 'model-sites.json')).mode & 0o777;
        assert(mode === 0o600, `The settings file can be read by others: ${mode.toString(8)}`);
      }
      for (const endpoint of ['/api/model-sites/settings', '/api/model-sites/status', '/api/settings/system', '/api/system/public-config']) {
        const r = await api(endpoint);
        assert(!JSON.stringify(r.data).includes(mock.token) && !JSON.stringify(r.data).includes('first-token'), `${endpoint} sends the token back: ${JSON.stringify(r.data)}`);
      }
      const removed = await api('/api/model-sites/settings', { method: 'POST', body: { remove_thingiverse_token: true } });
      assert(removed.data.thingiverse_token_set === false, `Removing: ${JSON.stringify(removed.data)}`);
      await api('/api/model-sites/settings', { method: 'POST', body: { thingiverse_token: mock.token } });
      const st = await api('/api/model-sites/status');
      assert(st.data.thingiverse === true, `Status once on with a token: ${JSON.stringify(st.data)}`);
    });

    let clipId;
    await check('Add from link: a Thingiverse thing becomes a model in the store with its details, tags, main picture and files; other file types are skipped and named', async () => {
      const before = thingRequests().length;
      const r = await api('/api/model-sites/import', { method: 'POST', body: { url: 'thingiverse.com/thing:4242/files' } });
      assert(r.status === 201, `Import failed: ${r.status} ${JSON.stringify(r.data)}\n${server.logs().slice(-2000)}`);
      clipId = r.data.model_id;
      assert(r.data.name === 'Cable Clip' && r.data.files === 3 && r.data.pictures === 2, `Answer: ${JSON.stringify(r.data)}`);
      const skippedNames = r.data.skipped.map(s => s.name).sort();
      assert(JSON.stringify(skippedNames) === JSON.stringify(['cable_clip.skp', 'setup.exe.stl']), `Skipped: ${JSON.stringify(r.data.skipped)}`);
      assert(r.data.skipped.every(s => typeof s.reason === 'string' && s.reason), 'A skipped file has no reason');
      assert(thingRequests().slice(before).every(q => q.authorization === `Bearer ${mock.token}`), 'A call to the API went without the token');
      assert(thingRequests().slice(before).every(q => q.userAgent === modelSites.USER_AGENT), 'A call to Thingiverse went without LayerLoft\'s name');
      assert(!mock.requests.some(q => /skp|setup/.test(q.path)) && !thingRequests().some(q => q.path === '/files/103/download' || q.path === '/files/104/download'), 'A skipped file was downloaded');

      const m = await api(`/api/models/${clipId}`);
      assert(m.status === 200, `Model: ${m.status}`);
      const d = m.data;
      assert(d.name === 'Cable Clip' && d.creator === 'maker_jo' && d.license === 'Creative Commons - Attribution' && d.source_url === 'https://www.thingiverse.com/thing:4242',
        `Details: ${JSON.stringify({ name: d.name, creator: d.creator, license: d.license, source: d.source_url })}`);
      assert(d.description.startsWith('A clip for **cables** & wires.') && d.description.includes('- Fits 5 mm') && d.description.includes('[guide](https://example.com/guide)') && !/<|script|alert|onerror/.test(d.description), `Description: ${JSON.stringify(d.description)}`);
      assert(d.print_tips === 'Print with 0.2 mm layers.\n\n## Post-Processing\n\nSand the **edges**.\n\n![](https://example.com/after.png)', `Print tips: ${d.print_tips}`);
      const tagNames = (d.tags || []).map(t => t.name);
      assert(tagNames.includes('cable') && tagNames.includes('organizer'), `Tags: ${JSON.stringify(tagNames)}`);
      const names = (d.files || []).map(f => f.original_name).sort();
      assert(JSON.stringify(names) === JSON.stringify(['cable_clip.stl', 'images/main.png', 'images/side.png', 'notes.txt', 'spare_part.stl']), `Files: ${JSON.stringify(names)}`);
      assert(d.thumbnail === 'files/images/main.png', `The main picture is not the model's picture: ${d.thumbnail}`);
      assert(d.content_hash === sha256(Buffer.from(mock.stl)), `The STL is not the model's main file: ${d.content_hash}`);
      const hashDir = path.join(dataDir, 'store', d.content_hash.slice(0, 2), d.content_hash);
      assert(fs.readFileSync(path.join(hashDir, 'files', 'cable_clip.stl'), 'utf8') === mock.stl, 'The STL in the store is not the downloaded file');
      assert(fs.readFileSync(path.join(hashDir, 'files', 'spare_part.stl'), 'utf8') === mock.spareStl, 'The file whose API download is gone was not taken from its direct address');
      const meta = JSON.parse(fs.readFileSync(path.join(hashDir, 'meta.json'), 'utf8'));
      assert(meta.source && meta.source.kind === 'modelSite' && meta.source.site === 'thingiverse' && meta.source.thingId === '4242', `meta.json source: ${JSON.stringify(meta.source)}`);
      assert(meta.creator === 'maker_jo' && meta.sourceUrl === 'https://www.thingiverse.com/thing:4242' && meta.thumbnail === 'files/images/main.png', `meta.json: ${JSON.stringify(meta)}`);
      assert(uploadsTemp().length === 0, `Temporary downloads were left in uploads: ${uploadsTemp().join(', ')}`);
      assert(!server.logs().includes(mock.token), 'The App Token is in the server log');
    });

    await check('Add from link: the same thing again is found in the library instead of added twice', async () => {
      const again = await api('/api/model-sites/import', { method: 'POST', body: { url: 'https://www.thingiverse.com/thing:4242' } });
      assert(again.status === 200 && again.data.duplicate === true && again.data.model_id === clipId, `Second import: ${again.status} ${JSON.stringify(again.data)}`);
      const list = await api('/api/models?search=Cable');
      const count = (list.data.models || list.data || []).filter(x => /^Cable Clip/.test(x.name)).length;
      assert(count === 1, `Expected one Cable Clip, found ${count}`);
      assert(uploadsTemp().length === 0, `Temporary downloads were left in uploads: ${uploadsTemp().join(', ')}`);
    });

    await check('Add from link: removed, private, sign-in-only and file-less things, an unsafe download and a turned-down token give clear errors and add nothing', async () => {
      const countModels = async () => { const r = await api('/api/models?limit=1000'); return (r.data.models || r.data || []).length; };
      const start = await countModels();
      const cases = [
        ['4040', 404, /no thing at this link/],
        ['5050', 403, /private/],
        ['6060', 403, /signed in/],
        ['7070', 422, /no files LayerLoft can add.*design\.skp/],
        ['8080', 502, /isn't https.*Nothing was added/],
        ['9090', 403, /private.*only visible to its creator/],
        ['9191', 502, /bot protection/]
      ];
      for (const [id, status, re] of cases) {
        const r = await api('/api/model-sites/import', { method: 'POST', body: { url: `https://www.thingiverse.com/thing:${id}` } });
        assert(r.status === status && re.test(r.data.error || ''), `Thing ${id}: ${r.status} ${JSON.stringify(r.data)}`);
      }
      await api('/api/model-sites/settings', { method: 'POST', body: { thingiverse_token: 'a-wrong-token-1234' } });
      const wrong = await api('/api/model-sites/import', { method: 'POST', body: { url: 'https://www.thingiverse.com/thing:4242' } });
      assert(wrong.status === 502 && /turned down the App Token/.test(wrong.data.error), `Wrong token: ${wrong.status} ${JSON.stringify(wrong.data)}`);
      await api('/api/model-sites/settings', { method: 'POST', body: { thingiverse_token: mock.token } });
      assert(await countModels() === start, 'A failed import left a model behind');
      assert(uploadsTemp().length === 0, `Temporary downloads were left in uploads: ${uploadsTemp().join(', ')}`);
      assert(!server.logs().includes('a-wrong-token-1234') && !server.logs().includes(mock.token), 'A token is in the server log');
    });

    await check('Add from link: admins only turn it on or off; each uploader adds from a link with their own token, viewers and guests may not', async () => {
      await api('/api/settings/system', { method: 'POST', body: { open_registration: 'true' } });
      const reg = await fetch(`${base}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'tvuploader', password: 'Password123!', email: 'tvu@example.com' }) });
      const regData = await reg.json();
      assert(regData.role === 'uploader', `New account: ${JSON.stringify(regData)}`);
      const uploader = await loginSession(base, 'tvuploader', 'Password123!');
      // The uploader sees only their own token (none), and can't turn the feature off.
      const get = await api('/api/model-sites/settings', {}, uploader);
      assert(get.status === 200 && get.data.thingiverse_enabled === true && get.data.thingiverse_token_set === false, `An uploader should see only their own token: ${get.status} ${JSON.stringify(get.data)}`);
      const post = await api('/api/model-sites/settings', { method: 'POST', body: { thingiverse_enabled: false } }, uploader);
      assert(post.status === 403, `An uploader turned Add from link off: ${post.status}`);
      // The admin's token is not theirs to use (#67).
      let st = await api('/api/model-sites/status', {}, uploader);
      assert(st.status === 200 && st.data.thingiverse === false, `Uploader status with no token of their own: ${JSON.stringify(st.data)}`);
      const before = thingRequests().length;
      const noToken = await api('/api/model-sites/import', { method: 'POST', body: { url: 'https://www.thingiverse.com/thing:4242' } }, uploader);
      assert(noToken.status === 403 && /your own Thingiverse App Token/.test(noToken.data.error) && thingRequests().length === before, `An uploader must not use the admin's token: ${noToken.status} ${JSON.stringify(noToken.data)}`);
      const mine = await api('/api/model-sites/settings', { method: 'POST', body: { thingiverse_token: mock.token } }, uploader);
      assert(mine.status === 200 && mine.data.thingiverse_token_set === true, `The uploader saves their own token: ${JSON.stringify(mine.data)}`);
      st = await api('/api/model-sites/status', {}, uploader);
      assert(st.data.thingiverse === true, `Uploader status with their own token: ${JSON.stringify(st.data)}`);
      const imp = await api('/api/model-sites/import', { method: 'POST', body: { url: 'https://www.thingiverse.com/thing:4242' } }, uploader);
      assert(imp.status === 200 && imp.data.duplicate === true, `Uploader import: ${imp.status} ${JSON.stringify(imp.data)}`);
      await api(`/api/users/${regData.id}/role`, { method: 'PUT', body: { role: 'viewer' } });
      const viewer = await loginSession(base, 'tvuploader', 'Password123!');
      const vImp = await api('/api/model-sites/import', { method: 'POST', body: { url: 'https://www.thingiverse.com/thing:4242' } }, viewer);
      assert(vImp.status === 403, `A viewer could add from a link: ${vImp.status}`);
      const guest = await api('/api/model-sites/import', { method: 'POST', body: { url: 'https://www.thingiverse.com/thing:4242' } }, null);
      const guestSettings = await api('/api/model-sites/settings', {}, null);
      assert(guest.status === 401 && guestSettings.status === 401, `A guest got ${guest.status} / ${guestSettings.status}`);
      const file = JSON.parse(fs.readFileSync(path.join(dataDir, 'model-sites.json'), 'utf8'));
      assert(file.thingiverse.enabled === true, 'A refused request changed the settings');
    });
  } finally {
    await server.stop();
    await mock.close();
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {}
  }
}

// ─── 5. END-TO-END API, FUNCTIONAL & SECURITY TESTS ─────────────────────────

async function runE2ETests() {
  console.log('\n\x1b[1m[5/5] End-to-End API, Functional & Security Tests\x1b[0m');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-test-'));
  const tmpDataDir = path.join(tmpRoot, 'data');
  const tmpLibDir = path.join(tmpRoot, 'library');
  fs.mkdirSync(tmpDataDir, { recursive: true });
  fs.mkdirSync(tmpLibDir, { recursive: true });
  // Files in an old GyroidVault library folder: LayerLoft must never touch them.
  fs.mkdirSync(path.join(tmpLibDir, 'Left Behind'), { recursive: true });
  fs.writeFileSync(path.join(tmpLibDir, 'Left Behind', 'left_behind.stl'), 'solid lb\nendsolid lb\n');
  const libSnapshotAtStart = snapshotTree(tmpLibDir);

  const testPort = await findFreePort();
  const baseUrl = `http://127.0.0.1:${testPort}`;

  const serverProc = spawn(process.execPath, [path.join(ROOT_DIR, 'server/index.js')], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      PORT: String(testPort),
      DATA_DIR: tmpDataDir,
      LIBRARY_PATH: tmpLibDir,
      NODE_ENV: 'test'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let serverLogs = '';
  serverProc.stdout.on('data', d => { serverLogs += d.toString(); });
  serverProc.stderr.on('data', d => { serverLogs += d.toString(); });

  const waitReady = async () => {
    const start = Date.now();
    while (Date.now() - start < 8000) {
      // Only this run's own server counts, not another copy's on the same port.
      if (listensOn(serverLogs, testPort)) {
        try {
          const r = await fetch(`${baseUrl}/healthz`);
          if (r.ok) return;
        } catch (e) {}
      }
      await new Promise(r => setTimeout(r, 150));
    }
    throw new Error(`Server did not start within 8s. Logs:\n${serverLogs}`);
  };

  async function apiReq(endpoint, { method = 'GET', body = null, session = null, includeCsrf = true, headers = {}, redirect = 'follow', raw = false } = {}) {
    const reqHeaders = { ...headers };
    if (body && !(body instanceof FormData)) {
      reqHeaders['Content-Type'] = 'application/json';
    }
    if (session?.cookie) {
      reqHeaders['Cookie'] = session.cookie;
    }
    if (includeCsrf && session?.csrfToken && ['POST', 'PUT', 'DELETE', 'PATCH'].includes(method)) {
      reqHeaders['X-CSRF-Token'] = session.csrfToken;
    }
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method,
      headers: reqHeaders,
      body: body && !(body instanceof FormData) ? JSON.stringify(body) : body,
      redirect
    });
    const setCookie = res.headers.get('set-cookie');
    const location = res.headers.get('location');
    let data;
    if (raw) {
      const buf = await res.arrayBuffer();
      data = Buffer.from(buf);
    } else {
      data = await res.json().catch(() => ({}));
    }
    return { status: res.status, ok: res.ok, data, setCookie, location, headers: res.headers };
  }

  try {
    await check('Server starts cleanly and /healthz returns 200 OK', async () => {
      await waitReady();
      const { status, data } = await apiReq('/healthz');
      assert(status === 200, `Expected 200, got ${status}`);
      assert(data.status === 'ok', `Expected status="ok", got ${JSON.stringify(data)}`);
    });

    const adminSession = { cookie: '', csrfToken: '' };
    const viewerSession = { cookie: '', csrfToken: '' };

    await check('First registered user becomes the Owner; can log in and create a Viewer user', async () => {
      const reg1 = await apiReq('/api/auth/register', {
        method: 'POST',
        body: { username: 'admin_test', email: 'admin@test.local', password: 'Password123!' }
      });
      assert(reg1.status === 201 || reg1.status === 200, `Admin register failed (${reg1.status}): ${JSON.stringify(reg1.data)}`);
      assert(reg1.data.role === 'owner', `Expected first user role="owner", got "${reg1.data.role}"`);

      // Login as Admin to get session cookie & CSRF token
      const login1 = await apiReq('/api/auth/login', {
        method: 'POST',
        body: { username: 'admin_test', password: 'Password123!' }
      });
      assert(login1.status === 200, `Admin login failed (${login1.status}): ${JSON.stringify(login1.data)}`);
      adminSession.cookie = (login1.setCookie || '').split(';')[0];
      adminSession.csrfToken = login1.data.csrfToken;
      assert(adminSession.cookie && adminSession.csrfToken, 'Missing cookie or csrfToken for admin');

      // Enable open registration temporarily so we can register a second user
      await apiReq('/api/settings/system', {
        method: 'POST',
        session: adminSession,
        body: { open_registration: 'true' }
      });

      const reg2 = await apiReq('/api/auth/register', {
        method: 'POST',
        body: { username: 'viewer_test', email: 'viewer@test.local', password: 'Password123!' }
      });
      assert(reg2.status === 201 || reg2.status === 200, `Second user register failed (${reg2.status}): ${JSON.stringify(reg2.data)}`);
      // A new account is an uploader, which the Users & Roles list can show (issue #70).
      assert(reg2.data.role === 'uploader', `Expected a new account's role="uploader", got "${reg2.data.role}"`);

      // Set second user's role explicitly to 'viewer'
      const roleRes = await apiReq(`/api/users/${reg2.data.id}/role`, {
        method: 'PUT',
        session: adminSession,
        body: { role: 'viewer' }
      });
      assert(roleRes.status === 200, `Setting viewer role failed (${roleRes.status}): ${JSON.stringify(roleRes.data)}`);

      // Login as Viewer
      const login2 = await apiReq('/api/auth/login', {
        method: 'POST',
        body: { username: 'viewer_test', password: 'Password123!' }
      });
      assert(login2.status === 200, `Viewer login failed (${login2.status})`);
      assert(login2.data.user?.role === 'viewer', `Expected role="viewer", got "${login2.data.user?.role}"`);
      viewerSession.cookie = (login2.setCookie || '').split(';')[0];
      viewerSession.csrfToken = login2.data.csrfToken;
    });

    let createdModelId = null;

    await check('Can create a model and upload a 3D (.stl) file', async () => {
      const createRes = await apiReq('/api/models', {
        method: 'POST',
        session: adminSession,
        body: { name: 'Gridfinity 1x2 Bin', description: 'Storage bin with magnet holes' }
      });
      assert((createRes.status === 200 || createRes.status === 201) && createRes.data.id, `Model create failed (${createRes.status}): ${JSON.stringify(createRes.data)}`);
      createdModelId = createRes.data.id;

      const stlContent = 'solid test\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 10 0\nendloop\nendfacet\nendsolid test\n';
      const form = new FormData();
      form.append('files', new Blob([stlContent], { type: 'model/stl' }), 'gridfinity_bin.stl');

      const upRes = await apiReq(`/api/models/${createdModelId}/files`, {
        method: 'POST',
        session: adminSession,
        body: form
      });
      assert(upRes.status === 200 || upRes.status === 201, `File upload failed (${upRes.status}): ${JSON.stringify(upRes.data)}`);

      const listRes = await apiReq('/api/models', { session: adminSession });
      assert(listRes.status === 200, `GET /api/models failed (${listRes.status})`);
      const found = (listRes.data.models || []).find(m => m.id === createdModelId);
      assert(found, 'Created model not returned in GET /api/models');
      assert(found.file_count === 1, `Expected file_count=1, got ${found.file_count}`);
      assert(Array.isArray(found.file_types) && found.file_types.includes('stl'), `Expected file_types to include "stl", got ${JSON.stringify(found.file_types)}`);
    });

    let matrixModelId = null;

    await check('Multi-format file upload matrix (.stl, .zip archive with internal scan, .3mf, .gcode, .step, images)', async () => {
      const createRes = await apiReq('/api/models', {
        method: 'POST',
        session: adminSession,
        body: { name: 'Multi-Format Matrix Model', description: 'Testing multi-format file uploads' }
      });
      assert((createRes.status === 200 || createRes.status === 201) && createRes.data.id, 'Failed to create matrix model');
      matrixModelId = createRes.data.id;

      const AdmZip = require('adm-zip');
      const { meshTo3mf, stlToMesh } = require('../server/utils/3mf');

      const stlContent = 'solid test\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 10 0\nendloop\nendfacet\nendsolid test\n';
      const gcodeContent = '; generated by PrusaSlicer 2.7\n; filament used [mm] = 120.5\n; estimated printing time = 15m\nG28\nG1 Z10\n';
      const stepContent = 'ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION((\'STEP AP214\'),\'1\');\nFILE_NAME(\'cube.step\',\'2026-10-01\',(\'Author\'),(\'Org\'),\'\',\'\',\'\');\nFILE_SCHEMA((\'AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }\'));\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n';
      const pngBuf = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

      const mesh = stlToMesh(Buffer.from(stlContent, 'utf8'));
      const threeMfBuf = meshTo3mf(mesh);

      const zip = new AdmZip();
      zip.addFile('nested_part.stl', Buffer.from(stlContent, 'utf8'));
      zip.addFile('docs/readme.txt', Buffer.from('Archive info', 'utf8'));
      const zipBuf = zip.toBuffer();

      const form = new FormData();
      form.append('files', new Blob([zipBuf], { type: 'application/zip' }), 'archive_bundle.zip');
      form.append('files', new Blob([threeMfBuf], { type: 'model/3mf' }), 'matrix_cube.3mf');
      form.append('files', new Blob([gcodeContent], { type: 'text/x-gcode' }), 'test_toolpath.gcode');
      form.append('files', new Blob([stepContent], { type: 'model/step' }), 'matrix_bracket.step');
      form.append('files', new Blob([pngBuf], { type: 'image/png' }), 'render_photo.png');

      const upRes = await apiReq(`/api/models/${matrixModelId}/files`, {
        method: 'POST',
        session: adminSession,
        body: form
      });
      assert(upRes.status === 200 || upRes.status === 201, `Multi-format file upload failed (${upRes.status}): ${JSON.stringify(upRes.data)}`);

      const getRes = await apiReq(`/api/models/${matrixModelId}`, { session: adminSession });
      assert(getRes.status === 200, `GET /api/models/${matrixModelId} failed (${getRes.status})`);
      const files = getRes.data.files || [];
      const types = files.map(f => f.file_type);

      assert(types.includes('zip'), 'ZIP archive file type missing from model files');
      assert(types.includes('3mf'), '3MF file type missing from model files');
      assert(types.includes('gcode'), 'Gcode file type missing from model files');
      assert(types.includes('step'), 'STEP file type missing from model files');
      assert(types.includes('image'), 'Image file type missing from model files');

      const zipInternalEntry = files.find(f => f.library_path && f.library_path.includes('::nested_part.stl'));
      assert(zipInternalEntry, 'Internal STL inside uploaded ZIP archive was not indexed');
      assert(zipInternalEntry.file_type === 'stl', `Expected internal zip file to be "stl", got ${zipInternalEntry.file_type}`);
    });

    await check('Direct slicer file upload endpoint (/api/upload-slicer)', async () => {
      const gcodeContent = '; generated by PrusaSlicer 2.7\n; filament used [mm] = 250.0\n; estimated printing time = 30m\nG28\nG1 Z15\n';
      const form = new FormData();
      form.append('file', new Blob([gcodeContent], { type: 'text/x-gcode' }), 'slicer_direct_print.gcode');

      const slicerRes = await apiReq('/api/upload-slicer', {
        method: 'POST',
        session: adminSession,
        body: form
      });
      assert(slicerRes.status === 201, `Slicer upload failed (${slicerRes.status}): ${JSON.stringify(slicerRes.data)}`);
      assert(slicerRes.data.model_id, 'Slicer upload response missing model_id');

      const getRes = await apiReq(`/api/models/${slicerRes.data.model_id}`, { session: adminSession });
      assert(getRes.status === 200, 'Failed to fetch model created by slicer upload');
      assert(getRes.data.files && getRes.data.files.length >= 1, 'No files associated with slicer model');
      assert(getRes.data.files[0].file_type === 'gcode', `Expected slicer file type "gcode", got ${getRes.data.files[0].file_type}`);
    });

    await check('A new library starts without GyroidVault\'s six default categories, but with the default materials', async () => {
      const cats = await apiReq('/api/categories', { session: adminSession });
      assert(cats.status === 200, `Category list failed: ${cats.status}`);
      const names = cats.data.map(c => c.name);
      for (const old of ['Functional', 'Decorative', 'Mechanical', 'Figurines', 'Tools', 'Other']) {
        assert(!names.includes(old), `"${old}" should no longer be seeded: ${JSON.stringify(names)}`);
      }
      const mats = await apiReq('/api/materials', { session: adminSession });
      const matNames = mats.data.map(m => m.name);
      for (const m of ['PLA', 'PETG', 'ABS', 'ASA', 'TPU']) assert(matNames.includes(m), `Material ${m} should still be seeded: ${JSON.stringify(matNames)}`);
    });

    let categoryId = null;
    let projectId = null;

    await check('Can assign Category, Tags, and Collection to a model (single & bulk)', async () => {
      const catRes = await apiReq('/api/categories', {
        method: 'POST',
        session: adminSession,
        body: { name: 'Workshop Organization', color: '#10b981' }
      });
      assert((catRes.status === 200 || catRes.status === 201) && catRes.data.id, `Category create failed: ${JSON.stringify(catRes.data)}`);
      categoryId = catRes.data.id;

      const bulkCatRes = await apiReq('/api/models/bulk-update', {
        method: 'POST',
        session: adminSession,
        body: { ids: [createdModelId], category_id: categoryId, add_tags: ['NEW:gridfinity', 'NEW:modular'] }
      });
      assert(bulkCatRes.status === 200, `Bulk update category/tags failed: ${JSON.stringify(bulkCatRes.data)}`);

      const projRes = await apiReq('/api/projects', {
        method: 'POST',
        session: adminSession,
        body: { name: 'Desk Setup', description: 'Desk organization parts', visibility: 'public' }
      });
      assert((projRes.status === 200 || projRes.status === 201) && projRes.data.id, `Collection create failed: ${JSON.stringify(projRes.data)}`);
      projectId = projRes.data.id;

      const syncProjRes = await apiReq(`/api/models/${createdModelId}/projects`, {
        method: 'PUT',
        session: adminSession,
        body: { project_ids: [projectId] }
      });
      assert(syncProjRes.status === 200, `Sync model collections failed: ${JSON.stringify(syncProjRes.data)}`);

      const detailRes = await apiReq(`/api/models/${createdModelId}`, { session: adminSession });
      assert(detailRes.status === 200, 'GET /api/models/:id failed');
      assert(detailRes.data.category_id === categoryId, `Expected category_id=${categoryId}, got ${detailRes.data.category_id}`);
      assert(detailRes.data.tags.some(t => t.name === 'gridfinity'), `Expected tag "gridfinity" on model, got ${JSON.stringify(detailRes.data.tags)}`);
      assert(detailRes.data.projects.some(p => p.id === projectId), `Expected project ${projectId} on model`);
    });

    await check('Search finds models by Name, Tag, Category, and Collection (Issue #73 guard)', async () => {
      for (const query of ['1x2 Bin', 'magnet holes', 'modular', 'Workshop Organization', 'Desk Setup']) {
        const res = await apiReq(`/api/models?search=${encodeURIComponent(query)}`, { session: adminSession });
        assert(res.status === 200, `Search for "${query}" failed with status ${res.status}`);
        const found = (res.data.models || []).some(m => m.id === createdModelId);
        assert(found, `Expected search for "${query}" to return model ${createdModelId}, got ${JSON.stringify(res.data.models?.map(m => m.name))}`);
      }
      const emptyRes = await apiReq('/api/models?search=nonexistent_xyz_999', { session: adminSession });
      assert(emptyRes.status === 200 && (emptyRes.data.models || []).length === 0, 'Expected 0 results for nonexistent search query');
    });

    await check('Can edit a Collection (name, description, visibility)', async () => {
      const editRes = await apiReq(`/api/projects/${projectId}`, {
        method: 'PUT',
        session: adminSession,
        body: { name: 'Ultimate Desk Setup', description: 'Updated collection description', visibility: 'private' }
      });
      assert(editRes.status === 200, `Collection edit failed (${editRes.status}): ${JSON.stringify(editRes.data)}`);

      const getProj = await apiReq(`/api/projects/${projectId}`, { session: adminSession });
      assert(getProj.status === 200, `GET /api/projects/${projectId} failed`);
      assert(getProj.data.name === 'Ultimate Desk Setup', `Expected updated name, got "${getProj.data.name}"`);
      assert(getProj.data.description === 'Updated collection description', 'Expected updated description');
      assert(getProj.data.visibility === 'private', `Expected visibility="private", got "${getProj.data.visibility}"`);
    });

    await check('Collection page: each model card gets a preview URL that serves its file, also for an STL inside a ZIP', async () => {
      const zipModel = await apiReq('/api/models', { method: 'POST', session: adminSession, body: { name: 'Zipped Desk Clip' } });
      assert((zipModel.status === 200 || zipModel.status === 201) && zipModel.data.id, `Failed to create the ZIP model: ${JSON.stringify(zipModel.data)}`);
      const AdmZip = require('adm-zip');
      const zip = new AdmZip();
      zip.addFile('desk_clip.stl', Buffer.from('solid desk_clip\nendsolid desk_clip\n', 'utf8'));
      const form = new FormData();
      form.append('files', new Blob([zip.toBuffer()], { type: 'application/zip' }), 'desk_clip.zip');
      const up = await apiReq(`/api/models/${zipModel.data.id}/files`, { method: 'POST', session: adminSession, body: form });
      assert(up.status === 200 || up.status === 201, `ZIP upload failed (${up.status}): ${JSON.stringify(up.data)}`);
      const link = await apiReq(`/api/models/${zipModel.data.id}/projects`, { method: 'PUT', session: adminSession, body: { project_ids: [projectId] } });
      assert(link.status === 200, `Adding the ZIP model to the collection failed: ${JSON.stringify(link.data)}`);

      const proj = await apiReq(`/api/projects/${projectId}`, { session: adminSession });
      assert(proj.status === 200, `GET /api/projects/${projectId} failed (${proj.status})`);
      for (const id of [createdModelId, zipModel.data.id]) {
        const m = (proj.data.models || []).find(x => x.id === id);
        assert(m, `Model ${id} is not in the collection`);
        assert(m.stl_file && m.stl_file.startsWith('/') && !m.stl_file.includes('undefined'), `Model ${id} has no usable preview URL: ${m.stl_file}`);
        const file = await apiReq(m.stl_file, { session: adminSession, raw: true });
        assert(file.status === 200 && file.data.toString().startsWith('solid'), `Preview URL ${m.stl_file} of model ${id} did not serve the STL (${file.status})`);
      }
    });

    await check('Collection page: a model whose 3MF is inside a ZIP gets the file type 3mf with its preview URL', async () => {
      const zipModel = await apiReq('/api/models', { method: 'POST', session: adminSession, body: { name: 'Zipped Cone' } });
      assert((zipModel.status === 200 || zipModel.status === 201) && zipModel.data.id, `Failed to create the ZIP model: ${JSON.stringify(zipModel.data)}`);
      const AdmZip = require('adm-zip');
      const zip = new AdmZip();
      zip.addFile('cone.3mf', make3mf('zipped-cone'));
      const form = new FormData();
      form.append('files', new Blob([zip.toBuffer()], { type: 'application/zip' }), 'cone.zip');
      const up = await apiReq(`/api/models/${zipModel.data.id}/files`, { method: 'POST', session: adminSession, body: form });
      assert(up.status === 200 || up.status === 201, `ZIP upload failed (${up.status}): ${JSON.stringify(up.data)}`);
      const link = await apiReq(`/api/models/${zipModel.data.id}/projects`, { method: 'PUT', session: adminSession, body: { project_ids: [projectId] } });
      assert(link.status === 200, `Adding the ZIP model to the collection failed: ${JSON.stringify(link.data)}`);

      const proj = await apiReq(`/api/projects/${projectId}`, { session: adminSession });
      assert(proj.status === 200, `GET /api/projects/${projectId} failed (${proj.status})`);
      const m = (proj.data.models || []).find(x => x.id === zipModel.data.id);
      assert(m, 'The ZIP model is not in the collection');
      assert(m.stl_file && /^\/api\/files\/\d+\/stream$/.test(m.stl_file), `Expected a /api/files/<id>/stream preview URL, got ${m.stl_file}`);
      assert(m.stl_file_type === '3mf', `Expected stl_file_type 3mf, got ${m.stl_file_type}`);
      const created = (proj.data.models || []).find(x => x.id === createdModelId);
      assert(created && created.stl_file_type === 'stl', `Expected stl_file_type stl for the STL model, got ${created && created.stl_file_type}`);
    });

    await check('Collection page: a model with only an uploaded OBJ gets its preview URL and the file type obj', async () => {
      const objModel = await apiReq('/api/models', { method: 'POST', session: adminSession, body: { name: 'OBJ Only Cone' } });
      assert((objModel.status === 200 || objModel.status === 201) && objModel.data.id, `Failed to create the OBJ model: ${JSON.stringify(objModel.data)}`);
      const form = new FormData();
      form.append('files', new Blob(['# uploaded-obj-cone\nv 0 0 0\nv 3 0 0\nv 0 3 0\nf 1 2 3\n'], { type: 'model/obj' }), 'cone.obj');
      const up = await apiReq(`/api/models/${objModel.data.id}/files`, { method: 'POST', session: adminSession, body: form });
      assert(up.status === 200 || up.status === 201, `OBJ upload failed (${up.status}): ${JSON.stringify(up.data)}`);
      const link = await apiReq(`/api/models/${objModel.data.id}/projects`, { method: 'PUT', session: adminSession, body: { project_ids: [projectId] } });
      assert(link.status === 200, `Adding the OBJ model to the collection failed: ${JSON.stringify(link.data)}`);

      const proj = await apiReq(`/api/projects/${projectId}`, { session: adminSession });
      const m = (proj.data.models || []).find(x => x.id === objModel.data.id);
      assert(m && m.stl_file && m.stl_file_type === 'obj', `Expected an OBJ preview in the collection, got ${m && m.stl_file} (${m && m.stl_file_type})`);
      const file = await apiReq(m.stl_file, { session: adminSession, raw: true });
      assert(file.status === 200 && file.data.toString().includes('# uploaded-obj-cone'), `Preview URL ${m.stl_file} did not serve the OBJ (${file.status})`);
    });

    await check('Security: Unauthenticated user CANNOT delete or modify models/collections (returns 401)', async () => {
      const delSingle = await apiReq(`/api/models/${createdModelId}`, { method: 'DELETE' });
      assert(delSingle.status === 401, `Unauthenticated DELETE /api/models/:id should be 401, got ${delSingle.status}`);

      const delBulk = await apiReq('/api/models/bulk-delete', { method: 'POST', body: { ids: [createdModelId] } });
      assert(delBulk.status === 401, `Unauthenticated bulk-delete should be 401, got ${delBulk.status}`);

      const updBulk = await apiReq('/api/models/bulk-update', { method: 'POST', body: { ids: [createdModelId], category_id: null } });
      assert(updBulk.status === 401, `Unauthenticated bulk-update should be 401, got ${updBulk.status}`);

      const delProj = await apiReq(`/api/projects/${projectId}`, { method: 'DELETE' });
      assert(delProj.status === 401, `Unauthenticated DELETE /api/projects/:id should be 401, got ${delProj.status}`);

      const unauthSync = await apiReq('/api/library/sync', { method: 'POST' });
      assert(unauthSync.status === 401, `Unauthenticated POST /api/library/sync should be 401, got ${unauthSync.status}`);
    });

    await check('Security: Viewer role CANNOT delete or modify models/collections (returns 403)', async () => {
      const delSingle = await apiReq(`/api/models/${createdModelId}`, { method: 'DELETE', session: viewerSession });
      assert(delSingle.status === 403, `Viewer DELETE /api/models/:id should be 403, got ${delSingle.status}`);

      const delBulk = await apiReq('/api/models/bulk-delete', { method: 'POST', session: viewerSession, body: { ids: [createdModelId] } });
      assert(delBulk.status === 403, `Viewer bulk-delete should be 403, got ${delBulk.status}`);

      const updBulk = await apiReq('/api/models/bulk-update', { method: 'POST', session: viewerSession, body: { ids: [createdModelId], category_id: null } });
      assert(updBulk.status === 403, `Viewer bulk-update should be 403, got ${updBulk.status}`);

      const browseCat = await apiReq('/api/browse/bulk-category', { method: 'POST', session: viewerSession, body: { paths: ['test'], category_id: null } });
      assert(browseCat.status === 403, `Viewer browse bulk-category should be 403, got ${browseCat.status}`);

      const viewerSync = await apiReq('/api/library/sync', { method: 'POST', session: viewerSession });
      assert(viewerSync.status === 403, `Viewer POST /api/library/sync should be 403, got ${viewerSync.status}`);
    });

    await check('Security: Admin request without CSRF token is rejected (returns 403)', async () => {
      const noCsrf = await apiReq(`/api/models/${createdModelId}`, {
        method: 'DELETE',
        session: adminSession,
        includeCsrf: false
      });
      assert(noCsrf.status === 403, `Request without CSRF token should be 403, got ${noCsrf.status}`);

      const checkStillThere = await apiReq(`/api/models/${createdModelId}`, { session: adminSession });
      assert(checkStillThere.status === 200, 'Model was unexpectedly deleted!');
    });

    await check('Settings: Toggling a General Setting does not reset Security Settings (Issue #70 guard)', async () => {
      await apiReq('/api/settings/system', {
        method: 'POST',
        session: adminSession,
        body: { private_instance: 'true' }
      });
      await apiReq('/api/settings/system', {
        method: 'POST',
        session: adminSession,
        body: { scan_zip_archives: 'false' }
      });

      const sysRes = await apiReq('/api/settings/system', { session: adminSession });
      assert(sysRes.status === 200, 'GET /api/settings/system failed');
      assert(sysRes.data.private_instance === 'true', `Expected private_instance="true", got "${sysRes.data.private_instance}"`);
      assert(sysRes.data.scan_zip_archives === 'false', `Expected scan_zip_archives="false", got "${sysRes.data.scan_zip_archives}"`);
    });

    await check('3D Viewer Streaming, File Download & 3MF Conversion work (/api/files/:id/*)', async () => {
      const detailRes = await apiReq(`/api/models/${createdModelId}`, { session: adminSession });
      assert(detailRes.status === 200 && detailRes.data.files?.length === 1, 'Expected 1 file on model');
      const fileId = detailRes.data.files[0].id;

      const streamRes = await fetch(`${baseUrl}/api/files/${fileId}/stream`, {
        headers: { Cookie: adminSession.cookie }
      });
      assert(streamRes.status === 200, `Expected 200 from /api/files/:id/stream, got ${streamRes.status}`);
      const streamText = await streamRes.text();
      assert(streamText.includes('solid test'), 'Streamed STL content did not match uploaded STL');

      const dlRes = await fetch(`${baseUrl}/api/files/${fileId}/download`, {
        headers: { Cookie: adminSession.cookie }
      });
      assert(dlRes.status === 200, `Expected 200 from /api/files/:id/download, got ${dlRes.status}`);

      const mfRes = await fetch(`${baseUrl}/api/files/${fileId}/3mf`, {
        headers: { Cookie: adminSession.cookie }
      });
      assert(mfRes.status === 200, `Expected 200 from /api/files/:id/3mf, got ${mfRes.status}`);
      const mfBuf = Buffer.from(await mfRes.arrayBuffer());
      assert(mfBuf.length > 4 && mfBuf[0] === 0x50 && mfBuf[1] === 0x4b, 'Expected valid ZIP/3MF PK header');

      // Download All files of a model as .zip (Issue #75 guard)
      const zipAllRes = await fetch(`${baseUrl}/api/models/${createdModelId}/download`, {
        headers: { Cookie: adminSession.cookie }
      });
      assert(zipAllRes.status === 200, `Expected 200 from /api/models/:id/download (Issue #75), got ${zipAllRes.status}`);
      const zipAllBuf = Buffer.from(await zipAllRes.arrayBuffer());
      const AdmZip = require('adm-zip');
      const dlZip = new AdmZip(zipAllBuf);
      assert(dlZip.getEntries().some(e => e.entryName === 'gridfinity_bin.stl'), 'Expected gridfinity_bin.stl inside model ZIP download');
    });

    await check('Materials & Print History logging work (/api/materials & /api/models/:id/prints)', async () => {
      const matRes = await apiReq('/api/materials', {
        method: 'POST',
        session: adminSession,
        body: { name: 'PLA Matte Black' }
      });
      assert((matRes.status === 200 || matRes.status === 201) && matRes.data.id, `Material create failed: ${JSON.stringify(matRes.data)}`);

      const printRes = await apiReq(`/api/models/${createdModelId}/prints`, {
        method: 'POST',
        session: adminSession,
        body: { material_id: matRes.data.id, successful: true, notes: 'Clean first layer' }
      });
      assert(printRes.status === 200 || printRes.status === 201, `Print log failed: ${JSON.stringify(printRes.data)}`);

      const detailRes = await apiReq(`/api/models/${createdModelId}`, { session: adminSession });
      assert(detailRes.data.prints?.length === 1, `Expected 1 print record, got ${detailRes.data.prints?.length}`);

      const listRes = await apiReq('/api/models?printed=true', { session: adminSession });
      assert((listRes.data.models || []).some(m => m.id === createdModelId), 'Expected model in ?printed=true filter');
    });

    await check('Public Share Links work for unauthenticated visitors even on private instance (/api/shares)', async () => {
      const shareRes = await apiReq('/api/shares', {
        method: 'POST',
        session: adminSession,
        body: { model_id: createdModelId, expires_days: 7 }
      });
      assert((shareRes.status === 200 || shareRes.status === 201) && shareRes.data.slug, `Share create failed: ${JSON.stringify(shareRes.data)}`);
      const slug = shareRes.data.slug;

      // Unauthenticated visitor accesses share metadata
      const pubShare = await apiReq(`/api/shares/${slug}`);
      assert(pubShare.status === 200 && pubShare.data.id === createdModelId, `Unauthenticated share fetch failed (${pubShare.status})`);

      // Unauthenticated visitor streams file using share token
      const fileId = pubShare.data.files[0].id;
      const pubStream = await fetch(`${baseUrl}/api/files/${fileId}/stream?share=${slug}`);
      assert(pubStream.status === 200, `Public share file stream failed (${pubStream.status})`);

      // Invalid share token is rejected
      const badStream = await fetch(`${baseUrl}/api/files/${fileId}/stream?share=invalid_slug_123`);
      assert(badStream.status === 403, `Expected 403 for invalid share token, got ${badStream.status}`);
    });

    await check('Security: Standard User can manage own models, but CANNOT modify Admin models or view Private Collections', async () => {
      // Enable open registration temporarily to create standard user
      await apiReq('/api/settings/system', {
        method: 'POST',
        session: adminSession,
        body: { open_registration: 'true' }
      });
      const regUser = await apiReq('/api/auth/register', {
        method: 'POST',
        body: { username: 'maker_user', email: 'maker@example.com', password: 'UserPass123!' }
      });
      assert(regUser.status === 200 || regUser.status === 201, `User registration failed: ${JSON.stringify(regUser.data)}`);

      const loginUser = await apiReq('/api/auth/login', {
        method: 'POST',
        body: { username: 'maker_user', password: 'UserPass123!' }
      });
      const userSession = {
        cookie: (loginUser.setCookie || '').split(';')[0],
        csrfToken: loginUser.data.csrfToken
      };

      // Cannot delete or update Admin's model
      const delAdminModel = await apiReq(`/api/models/${createdModelId}`, { method: 'DELETE', session: userSession });
      assert(delAdminModel.status === 403, `User should get 403 deleting Admin model, got ${delAdminModel.status}`);
      const editAdminModel = await apiReq(`/api/models/${createdModelId}`, { method: 'PUT', session: userSession, body: { name: 'Hacked' } });
      assert(editAdminModel.status === 403, `User should get 403 editing Admin model, got ${editAdminModel.status}`);

      // Cannot view Admin's private collection
      const privProj = await apiReq(`/api/projects/${projectId}`, { session: userSession });
      assert(privProj.status === 403, `User should get 403 viewing Admin private collection, got ${privProj.status}`);

      // Can create, edit, and delete own model
      const ownModel = await apiReq('/api/models', { method: 'POST', session: userSession, body: { name: 'My Custom Bracket' } });
      assert((ownModel.status === 200 || ownModel.status === 201) && ownModel.data.id, 'User failed to create own model');
      const editOwn = await apiReq(`/api/models/${ownModel.data.id}`, { method: 'PUT', session: userSession, body: { name: 'My Custom Bracket v2' } });
      assert(editOwn.status === 200, 'User failed to edit own model');
      const delOwn = await apiReq(`/api/models/${ownModel.data.id}`, { method: 'DELETE', session: userSession });
      assert(delOwn.status === 200, 'User failed to delete own model');

      // Collections: only the owner (or an admin) changes which models are in one.
      const adminPub = await apiReq('/api/projects', { method: 'POST', session: adminSession, body: { name: 'Admin Shelf', visibility: 'public' } });
      const ownProj = await apiReq('/api/projects', { method: 'POST', session: userSession, body: { name: 'Maker Shelf', visibility: 'public' } });
      const pubId = adminPub.data.id;
      const mineId = ownProj.data.id;
      const modelsIn = async (id) => (await apiReq(`/api/projects/${id}`, { session: adminSession })).data.models.map(m => m.id);
      await apiReq(`/api/projects/${pubId}/models`, { method: 'POST', session: adminSession, body: { model_id: createdModelId } });
      await apiReq(`/api/projects/${projectId}/models`, { method: 'POST', session: adminSession, body: { model_id: createdModelId } });
      const refusedCalls = [
        ['POST', `/api/projects/${pubId}/models`, { model_id: createdModelId }],
        ['POST', `/api/projects/${pubId}/models/bulk`, { model_ids: [createdModelId] }],
        ['POST', `/api/projects/${pubId}/models/bulk-remove`, { model_ids: [createdModelId] }],
        ['DELETE', `/api/projects/${pubId}/models/${createdModelId}`, undefined],
        ['POST', `/api/projects/${projectId}/models/bulk-remove`, { model_ids: [createdModelId] }]
      ];
      for (const [method, url, body] of refusedCalls) {
        const r = await apiReq(url, { method, session: userSession, body });
        assert(r.status === 403, `Expected 403 for ${method} ${url} by another user, got ${r.status}`);
      }
      assert((await modelsIn(pubId)).includes(createdModelId), 'Another user took a model out of the admin\'s public collection');
      assert((await modelsIn(projectId)).includes(createdModelId), 'Another user took a model out of the admin\'s private collection');
      const missing = await apiReq('/api/projects/999999/models', { method: 'POST', session: userSession, body: { model_id: createdModelId } });
      assert(missing.status === 404, `Expected 404 for a collection that doesn't exist, got ${missing.status}`);

      // The user's own collection works, and Manage Collections leaves other people's collections alone.
      const addOwn = await apiReq(`/api/projects/${mineId}/models/bulk`, { method: 'POST', session: userSession, body: { model_ids: [createdModelId] } });
      assert(addOwn.status === 200 && (await modelsIn(mineId)).includes(createdModelId), 'The user could not add a model to their own collection');
      const sync = await apiReq(`/api/models/${createdModelId}/projects`, { method: 'PUT', session: userSession, body: { project_ids: [] } });
      assert(sync.status === 200, `Manage Collections failed for the user: ${sync.status}`);
      assert(!(await modelsIn(mineId)).includes(createdModelId), 'Manage Collections did not take the model out of the user\'s own collection');
      assert((await modelsIn(pubId)).includes(createdModelId) && (await modelsIn(projectId)).includes(createdModelId),
        'Manage Collections by another user took the model out of the admin\'s collections');
      const emptyPub = (await apiReq('/api/projects', { method: 'POST', session: adminSession, body: { name: 'Admin Empty Shelf', visibility: 'public' } })).data.id;
      const syncOther = await apiReq(`/api/models/${createdModelId}/projects`, { method: 'PUT', session: userSession, body: { project_ids: [mineId, pubId, emptyPub] } });
      assert(syncOther.status === 403 && (await modelsIn(mineId)).includes(createdModelId) && !(await modelsIn(emptyPub)).includes(createdModelId),
        `Expected Manage Collections to add to the user's own collection and refuse the admin's one, got ${syncOther.status}`);
      const adminSync = await apiReq(`/api/models/${createdModelId}/projects`, { method: 'PUT', session: adminSession, body: { project_ids: [projectId] } });
      assert(adminSync.status === 200 && !(await modelsIn(pubId)).includes(createdModelId) && !(await modelsIn(mineId)).includes(createdModelId),
        'An admin can change every collection from Manage Collections');
      await apiReq(`/api/projects/${pubId}`, { method: 'DELETE', session: adminSession });
      await apiReq(`/api/projects/${emptyPub}`, { method: 'DELETE', session: adminSession });
    });

    await check('Model Download All (.zip) stream & extraction verification (Issue #75 guard)', async () => {
      // 1. Authenticated Admin download
      const dlRes = await fetch(`${baseUrl}/api/models/${createdModelId}/download`, {
        headers: { Cookie: adminSession.cookie }
      });
      assert(dlRes.status === 200, `Model download failed (${dlRes.status})`);
      const dlBuffer = Buffer.from(await dlRes.arrayBuffer());
      const AdmZip = require('adm-zip');
      const zip = new AdmZip(dlBuffer);
      const entries = zip.getEntries();
      assert(entries.length > 0, 'Downloaded model zip archive was empty');
      assert(entries.some(e => e.entryName.includes('gridfinity_bin.stl')), 'ZIP did not contain uploaded STL file');

      // 2. Public share token download (unauthenticated)
      const shareRes = await apiReq('/api/shares', {
        method: 'POST',
        session: adminSession,
        body: { model_id: createdModelId, expires_days: 1 }
      });
      const slug = shareRes.data.slug;
      const pubDlRes = await fetch(`${baseUrl}/api/models/${createdModelId}/download?share=${slug}`);
      assert(pubDlRes.status === 200, `Public share ZIP download failed (${pubDlRes.status})`);

      // 3. Invalid share token or missing auth is rejected
      const unauthDl = await fetch(`${baseUrl}/api/models/${createdModelId}/download`);
      assert(unauthDl.status === 401, `Expected 401 for unauthenticated download without share, got ${unauthDl.status}`);
      const badShareDl = await fetch(`${baseUrl}/api/models/${createdModelId}/download?share=invalid_slug_xyz`);
      assert(badShareDl.status === 403, `Expected 403 for invalid share token, got ${badShareDl.status}`);
    });

    await check('Security: Path traversal and filename injection guards on uploads and slicer', async () => {
      // 1. Attempt path traversal in model files upload
      const form = new FormData();
      form.append('files', new Blob(['solid safe\nendsolid safe\n'], { type: 'model/stl' }), '../../evil_traversal.stl');
      const upRes = await apiReq(`/api/models/${createdModelId}/files`, {
        method: 'POST',
        session: adminSession,
        body: form
      });
      assert(upRes.status === 200 || upRes.status === 201, `Upload with traversal name failed (${upRes.status})`);
      
      // Verify file was never written outside library or upload directories
      assert(!fs.existsSync(path.join(tmpRoot, 'evil_traversal.stl')), 'File escaped into parent tmp directory!');
      assert(!fs.existsSync(path.join(ROOT_DIR, 'evil_traversal.stl')), 'File escaped into project root!');

      // 2. Attempt path traversal in slicer upload
      const slicerForm = new FormData();
      slicerForm.append('file', new Blob(['; gcode safe\nG28\n'], { type: 'text/x-gcode' }), '../../../slicer_evil.gcode');
      const slicerRes = await apiReq('/api/upload-slicer', {
        method: 'POST',
        session: adminSession,
        body: slicerForm
      });
      assert(slicerRes.status === 201, `Slicer upload with traversal name failed (${slicerRes.status})`);
      assert(!fs.existsSync(path.join(tmpRoot, 'slicer_evil.gcode')), 'Slicer file escaped into parent directory!');
    });

    await check('Taxonomy deletion cascade: Removing Category or Collection cleans up model associations', async () => {
      // 1. Category cascade to models
      const testCat = await apiReq('/api/categories', {
        method: 'POST',
        session: adminSession,
        body: { name: 'Temporary Category', color: '#ff0055' }
      });
      const catId = testCat.data.id;
      await apiReq(`/api/models/${createdModelId}`, {
        method: 'PUT',
        session: adminSession,
        body: { category_id: catId }
      });

      const beforeCatDel = await apiReq(`/api/models/${createdModelId}`, { session: adminSession });
      assert(beforeCatDel.data.category_id === catId, 'Category was not assigned to model');

      const delCatRes = await apiReq(`/api/categories/${catId}`, { method: 'DELETE', session: adminSession });
      assert(delCatRes.status === 200, `Category delete failed (${delCatRes.status})`);

      const afterCatDel = await apiReq(`/api/models/${createdModelId}`, { session: adminSession });
      assert(afterCatDel.status === 200 && (afterCatDel.data.category_id === null || afterCatDel.data.category_id === undefined),
        `Expected model category_id to be reset to null, got ${afterCatDel.data.category_id}`);

      // 2. Collection delete cascade to project_models
      const testProj = await apiReq('/api/projects', {
        method: 'POST',
        session: adminSession,
        body: { name: 'Temporary Collection', visibility: 'public' }
      });
      const tempProjId = testProj.data.id;
      await apiReq(`/api/models/${createdModelId}/projects`, {
        method: 'PUT',
        session: adminSession,
        body: { project_ids: [tempProjId] }
      });

      const delProjRes = await apiReq(`/api/projects/${tempProjId}`, { method: 'DELETE', session: adminSession });
      assert(delProjRes.status === 200, `Collection delete failed (${delProjRes.status})`);

      const getDelProj = await apiReq(`/api/projects/${tempProjId}`, { session: adminSession });
      assert(getDelProj.status === 404, 'Deleted collection should return 404');
    });

    await check('Auth security: Password strength enforcement and Invite Token lifecycle', async () => {
      // 1. Weak passwords rejected
      const weak1 = await apiReq('/api/auth/register', {
        method: 'POST',
        body: { username: 'weak_user1', email: 'w1@example.com', password: 'short1' }
      });
      assert(weak1.status === 400 && weak1.data.error.includes('at least 8 characters'), 'Short password should be rejected');

      const weak2 = await apiReq('/api/auth/register', {
        method: 'POST',
        body: { username: 'weak_user2', email: 'w2@example.com', password: 'onlylettersnopassword' }
      });
      assert(weak2.status === 400 && weak2.data.error.includes('both letters and numbers'), 'Letter-only password should be rejected');

      const weak3 = await apiReq('/api/auth/register', {
        method: 'POST',
        body: { username: 'weak_user3', email: 'w3@example.com', password: '1234567890123' }
      });
      assert(weak3.status === 400 && weak3.data.error.includes('both letters and numbers'), 'Digit-only password should be rejected');

      // 2. Disable open registration and verify invite token enforcement
      await apiReq('/api/settings/system', {
        method: 'POST',
        session: adminSession,
        body: { open_registration: 'false' }
      });

      const uninvited = await apiReq('/api/auth/register', {
        method: 'POST',
        body: { username: 'uninvited_user', email: 'uninvited@example.com', password: 'StrongPass123!' }
      });
      assert(uninvited.status === 403, `Expected 403 for registration without invite token, got ${uninvited.status}`);

      // 3. Admin generates invite token
      const inviteRes = await apiReq('/api/auth/invite', {
        method: 'POST',
        session: adminSession,
        body: { email: 'invited@example.com' }
      });
      assert(inviteRes.status === 200 && inviteRes.data.token, `Invite creation failed: ${JSON.stringify(inviteRes.data)}`);
      const inviteToken = inviteRes.data.token;
      // No SMTP here: the answer says no email went out, so Settings can show the link instead.
      assert(inviteRes.data.emailSent === false && inviteRes.data.emailError, `Invite should say no email went out: ${JSON.stringify(inviteRes.data)}`);
      const badEmail = await apiReq('/api/auth/invite', { method: 'POST', session: adminSession, body: { email: 'not an email' } });
      assert(badEmail.status === 400, `Expected 400 for an invite to a wrong email address, got ${badEmail.status}`);

      // 4. Registration with mismatched email fails
      const wrongEmail = await apiReq('/api/auth/register', {
        method: 'POST',
        body: { username: 'wrong_email_user', email: 'other@example.com', password: 'StrongPass123!', invite_token: inviteToken }
      });
      assert(wrongEmail.status === 400 && wrongEmail.data.error.includes('does not match'), 'Wrong email should be rejected for invite token');

      // 5. Registration with correct invite succeeds
      const goodInvite = await apiReq('/api/auth/register', {
        method: 'POST',
        body: { username: 'invited_vip', email: 'invited@example.com', password: 'StrongPass123!', invite_token: inviteToken }
      });
      assert(goodInvite.status === 201 && goodInvite.data.id, `Invited user registration failed: ${JSON.stringify(goodInvite.data)}`);

      // 6. Token is consumed and cannot be reused
      const reuseInvite = await apiReq('/api/auth/register', {
        method: 'POST',
        body: { username: 'reused_user', email: 'invited@example.com', password: 'StrongPass123!', invite_token: inviteToken }
      });
      assert(reuseInvite.status === 400, `Reused invite token should be rejected, got ${reuseInvite.status}`);
    });

    await check('Single Sign-On (OIDC): Discovery, code exchange, JIT provisioning, group mapping, and account linking', async () => {
      const mockUsers = {
        'auth_code_admin': {
          sub: 'oidc_sub_admin_123',
          email: 'oidc_admin@company.local',
          preferred_username: 'oidc_bob',
          groups: ['gyroid_admins', 'employees']
        },
        'auth_code_link': {
          sub: 'oidc_sub_existing_456',
          email: 'admin@test.local',
          preferred_username: 'admin_test',
          groups: []
        }
      };

      const mockIdpServer = http.createServer((req, res) => {
        const u = new URL(req.url, `http://${req.headers.host}`);
        if (u.pathname === '/.well-known/openid-configuration') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            issuer: `http://${req.headers.host}`,
            authorization_endpoint: `http://${req.headers.host}/authorize`,
            token_endpoint: `http://${req.headers.host}/token`,
            userinfo_endpoint: `http://${req.headers.host}/userinfo`
          }));
        } else if (u.pathname === '/token' && req.method === 'POST') {
          let body = '';
          req.on('data', d => body += d);
          req.on('end', () => {
            const params = new URLSearchParams(body);
            const code = params.get('code');
            const user = mockUsers[code];
            if (!user) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ error: 'invalid_grant' }));
            }
            const idTokenPayload = {
              sub: user.sub,
              email: user.email,
              preferred_username: user.preferred_username,
              aud: 'gyroid_client_id'
            };
            const idToken = 'eyJhbGciOiJub25lIn0.' + Buffer.from(JSON.stringify(idTokenPayload)).toString('base64url') + '.';
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
              access_token: 'mock_access_' + code,
              id_token: idToken,
              token_type: 'Bearer'
            }));
          });
        } else if (u.pathname === '/userinfo') {
          const auth = req.headers['authorization'] || '';
          const code = auth.replace('Bearer mock_access_', '');
          const user = mockUsers[code];
          if (!user) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ error: 'unauthorized' }));
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(user));
        } else {
          res.writeHead(404);
          res.end();
        }
      });

      await new Promise(r => mockIdpServer.listen(0, '127.0.0.1', r));
      const idpPort = mockIdpServer.address().port;
      const idpUrl = `http://127.0.0.1:${idpPort}`;

      try {
        const saveConf = await apiReq('/api/settings/system', {
          method: 'POST',
          session: adminSession,
          body: {
            oidc_enabled: 'true',
            oidc_issuer_url: idpUrl,
            oidc_client_id: 'gyroid_client_id',
            oidc_client_secret: 'super_secret_key_123',
            oidc_button_label: 'Authentik SSO',
            oidc_admin_group: 'gyroid_admins',
            oidc_auto_create_user: 'true',
            oidc_default_role: 'uploader'
          }
        });
        assert(saveConf.status === 200, `Saving OIDC settings failed: ${JSON.stringify(saveConf.data)}`);

        const testDisc = await apiReq('/api/settings/oidc/test', {
          method: 'POST',
          session: adminSession,
          body: { issuer_url: idpUrl }
        });
        assert(testDisc.status === 200 && testDisc.data.success, `OIDC test discovery failed: ${JSON.stringify(testDisc.data)}`);
        assert(testDisc.data.endpoints.token_endpoint.includes('/token'), 'Expected token_endpoint in discovered endpoints');

        const pub = await apiReq('/api/system/public-config');
        assert(pub.data.oidc_enabled === true, 'Expected oidc_enabled=true in public config');
        assert(pub.data.oidc_button_label === 'Authentik SSO', `Expected oidc_button_label="Authentik SSO", got ${pub.data.oidc_button_label}`);
        assert(!JSON.stringify(pub.data).includes('super_secret_key_123'), 'Public config must not leak client secret');

        const loginRes = await apiReq('/api/auth/oidc/login', { redirect: 'manual' });
        assert(loginRes.status === 302, `Expected 302 redirect from /api/auth/oidc/login, got ${loginRes.status}`);
        const redirectUrl = new URL(loginRes.location);
        assert(redirectUrl.pathname === '/authorize', `Expected redirect to /authorize, got ${redirectUrl.pathname}`);
        assert(redirectUrl.searchParams.get('client_id') === 'gyroid_client_id', 'Expected client_id param');
        const stateParam = redirectUrl.searchParams.get('state');
        assert(stateParam, 'Expected state query parameter');

        const stateCookie = (loginRes.setCookie || '').match(/oidc_state=([^;]+)/)?.[1];
        assert(stateCookie, 'Expected oidc_state cookie to be set');

        const badStateRes = await apiReq(`/api/auth/oidc/callback?code=auth_code_admin&state=wrong_state`, {
          redirect: 'manual',
          headers: { 'Cookie': `oidc_state=${stateCookie}` }
        });
        assert(badStateRes.status === 302, 'Expected 302 on failed state');
        assert(badStateRes.location.includes('error=sso_failed'), `Expected error redirect on state mismatch: ${badStateRes.location}`);

        const goodCallback = await apiReq(`/api/auth/oidc/callback?code=auth_code_admin&state=${stateParam}`, {
          redirect: 'manual',
          headers: { 'Cookie': `oidc_state=${stateCookie}` }
        });
        assert(goodCallback.status === 302, `Expected 302 from callback, got ${goodCallback.status}`);
        assert(goodCallback.location.includes('sso=1'), `Expected redirect to /?sso=1, got ${goodCallback.location}`);

        const sessionCookie = (goodCallback.setCookie || '').match(/pv_token=([^;]+)/)?.[0];
        assert(sessionCookie, 'Expected pv_token session cookie in OIDC callback response');

        const meRes = await apiReq('/api/auth/me', {
          headers: { 'Cookie': sessionCookie }
        });
        assert(meRes.status === 200, `GET /api/auth/me with OIDC session failed: ${meRes.status}`);
        assert(meRes.data.username === 'oidc_bob', `Expected username "oidc_bob", got "${meRes.data.username}"`);
        assert(meRes.data.role === 'admin', `Expected mapped role "admin", got "${meRes.data.role}"`);

        const loginRes2 = await apiReq('/api/auth/oidc/login', { redirect: 'manual' });
        const redirectUrl2 = new URL(loginRes2.location);
        const stateParam2 = redirectUrl2.searchParams.get('state');
        const stateCookie2 = (loginRes2.setCookie || '').match(/oidc_state=([^;]+)/)?.[1];

        const linkCallback = await apiReq(`/api/auth/oidc/callback?code=auth_code_link&state=${stateParam2}`, {
          redirect: 'manual',
          headers: { 'Cookie': `oidc_state=${stateCookie2}` }
        });
        assert(linkCallback.status === 302 && linkCallback.location.includes('sso=1'), `Linking callback failed: ${linkCallback.location}`);
        const linkSession = (linkCallback.setCookie || '').match(/pv_token=([^;]+)/)?.[0];
        const linkedMe = await apiReq('/api/auth/me', { headers: { 'Cookie': linkSession } });
        assert(linkedMe.status === 200, 'Linked user /me failed');
        assert(linkedMe.data.email === 'admin@test.local', 'Expected linked email admin@test.local');

      } finally {
        await new Promise(r => mockIdpServer.close(r));
      }
    });

    await check('Security: Public config (/api/system/public-config) does not leak secrets', async () => {
      const pubConfRes = await apiReq('/api/system/public-config');
      assert(pubConfRes.status === 200, `/api/system/public-config returned ${pubConfRes.status}`);
      const data = pubConfRes.data;

      assert(typeof data.open_registration === 'boolean', 'Expected open_registration boolean in public config');
      assert(typeof data.require_login_to_view === 'boolean', 'Expected require_login_to_view boolean in public config');

      const jsonStr = JSON.stringify(data).toLowerCase();
      const forbiddenTokens = ['secret', 'jwt', 'token', 'password', 'smtp_pass', 'hash', 'private'];
      for (const token of forbiddenTokens) {
        assert(!jsonStr.includes(`"${token}"`), `Public config leaked sensitive property: ${token}`);
      }
    });

    await check('Maintenance Filters: "Uncategorized" & "Untagged" queries', async () => {
      // Create a test category and tag
      const catRes = await apiReq('/api/categories', { method: 'POST', session: adminSession, body: { name: 'Maint Cat', color: '#3b82f6' } });
      const tagRes = await apiReq('/api/tags', { method: 'POST', session: adminSession, body: { name: 'maint_tag' } });
      const catId = catRes.data.id;
      const tagId = tagRes.data.id;

      // Model 1: has category + tag
      const mBoth = await apiReq('/api/models', { method: 'POST', session: adminSession, body: { name: 'Maint Both', category_id: catId } });
      await apiReq(`/api/models/${mBoth.data.id}`, { method: 'PUT', session: adminSession, body: { tags: [tagId] } });

      // Model 2: has category, no tag
      const mCatOnly = await apiReq('/api/models', { method: 'POST', session: adminSession, body: { name: 'Maint CatOnly', category_id: catId } });

      // Model 3: has no category, but has tag
      const mTagOnly = await apiReq('/api/models', { method: 'POST', session: adminSession, body: { name: 'Maint TagOnly' } });
      await apiReq(`/api/models/${mTagOnly.data.id}`, { method: 'PUT', session: adminSession, body: { tags: [tagId] } });

      // Model 4: has neither category nor tag
      const mClean = await apiReq('/api/models', { method: 'POST', session: adminSession, body: { name: 'Maint Clean' } });

      // Test uncategorized filter
      const uncatRes = await apiReq('/api/models?category=uncategorized&limit=100', { session: adminSession });
      const uncatIds = uncatRes.data.models.map(m => m.id);
      assert(uncatIds.includes(mTagOnly.data.id), 'Expected mTagOnly in uncategorized');
      assert(uncatIds.includes(mClean.data.id), 'Expected mClean in uncategorized');
      assert(!uncatIds.includes(mBoth.data.id), 'Did not expect mBoth in uncategorized');
      assert(!uncatIds.includes(mCatOnly.data.id), 'Did not expect mCatOnly in uncategorized');

      // Test untagged filter
      const untagRes = await apiReq('/api/models?tag=untagged&limit=100', { session: adminSession });
      const untagIds = untagRes.data.models.map(m => m.id);
      assert(untagIds.includes(mCatOnly.data.id), 'Expected mCatOnly in untagged');
      assert(untagIds.includes(mClean.data.id), 'Expected mClean in untagged');
      assert(!untagIds.includes(mBoth.data.id), 'Did not expect mBoth in untagged');
      assert(!untagIds.includes(mTagOnly.data.id), 'Did not expect mTagOnly in untagged');

      // Combined uncategorized + untagged
      const bothFilterRes = await apiReq('/api/models?category=uncategorized&tag=untagged&limit=100', { session: adminSession });
      const bothFilterIds = bothFilterRes.data.models.map(m => m.id);
      assert(bothFilterIds.includes(mClean.data.id), 'Expected mClean in uncategorized + untagged');
      assert(!bothFilterIds.includes(mCatOnly.data.id), 'Did not expect mCatOnly in both');
      assert(!bothFilterIds.includes(mTagOnly.data.id), 'Did not expect mTagOnly in both');
      assert(!bothFilterIds.includes(mBoth.data.id), 'Did not expect mBoth in both');
    });

    await check('Typed Search Syntax (tag:, -tag:, cat:, format:)', async () => {
      // Create specific category and tags for syntax tests
      const catRes = await apiReq('/api/categories', { method: 'POST', session: adminSession, body: { name: 'SyntaxCat', color: '#10b981' } });
      const tagAlphaRes = await apiReq('/api/tags', { method: 'POST', session: adminSession, body: { name: 'syntax_alpha' } });
      const tagBetaRes = await apiReq('/api/tags', { method: 'POST', session: adminSession, body: { name: 'syntax_beta' } });

      // Model A: SyntaxCat + syntax_alpha
      const mA = await apiReq('/api/models', { method: 'POST', session: adminSession, body: { name: 'Searchable Alpha Dragon', category_id: catRes.data.id } });
      await apiReq(`/api/models/${mA.data.id}`, { method: 'PUT', session: adminSession, body: { tags: [tagAlphaRes.data.id] } });

      // Model B: SyntaxCat + syntax_beta
      const mB = await apiReq('/api/models', { method: 'POST', session: adminSession, body: { name: 'Searchable Beta Benchy', category_id: catRes.data.id } });
      await apiReq(`/api/models/${mB.data.id}`, { method: 'PUT', session: adminSession, body: { tags: [tagBetaRes.data.id] } });

      // Test tag:syntax_alpha
      const resAlpha = await apiReq('/api/models?search=' + encodeURIComponent('tag:syntax_alpha'), { session: adminSession });
      const idsAlpha = resAlpha.data.models.map(m => m.id);
      assert(idsAlpha.includes(mA.data.id), 'Expected mA in tag:syntax_alpha');
      assert(!idsAlpha.includes(mB.data.id), 'Did not expect mB in tag:syntax_alpha');

      // Test cat:SyntaxCat -tag:syntax_alpha
      const resBeta = await apiReq('/api/models?search=' + encodeURIComponent('cat:SyntaxCat -tag:syntax_alpha'), { session: adminSession });
      const idsBeta = resBeta.data.models.map(m => m.id);
      assert(idsBeta.includes(mB.data.id), 'Expected mB in cat:SyntaxCat -tag:syntax_alpha');
      assert(!idsBeta.includes(mA.data.id), 'Did not expect mA in cat:SyntaxCat -tag:syntax_alpha');

      // Test combined free text + tag
      const resCombo = await apiReq('/api/models?search=' + encodeURIComponent('tag:syntax_beta Benchy'), { session: adminSession });
      const idsCombo = resCombo.data.models.map(m => m.id);
      assert(idsCombo.includes(mB.data.id), 'Expected mB in tag:syntax_beta Benchy');
      assert(!idsCombo.includes(mA.data.id), 'Did not expect mA in tag:syntax_beta Benchy');
    });

    await check('1-Click Database Backup (GET /api/system/backup)', async () => {
      // Security: Unauthenticated request must be blocked
      const unauthRes = await apiReq('/api/system/backup');
      assert(unauthRes.status === 401, `Expected 401 for unauthenticated backup, got ${unauthRes.status}`);

      // Security: Viewer request must be blocked
      const viewerRes = await apiReq('/api/system/backup', { session: viewerSession });
      assert(viewerRes.status === 403, `Expected 403 for viewer backup, got ${viewerRes.status}`);

      // Authorized Admin request returns valid ZIP
      const backupRes = await apiReq('/api/system/backup', { session: adminSession, raw: true });
      assert(backupRes.status === 200, `Expected 200 for admin backup, got ${backupRes.status}`);
      assert(backupRes.headers.get('content-type') === 'application/zip', 'Expected application/zip content type');
      const disp = backupRes.headers.get('content-disposition') || '';
      assert(disp.includes('attachment; filename="layerloft-backup-'), `Expected backup filename in Content-Disposition: ${disp}`);

      // Verify ZIP archive integrity
      const zip = new AdmZip(backupRes.data);
      const dbEntry = zip.getEntry('layerloft.db');
      assert(dbEntry !== null, 'Expected layerloft.db inside backup ZIP archive');
      assert(dbEntry.header.size > 0, 'Expected layerloft.db in backup ZIP to have non-zero size');
    });

    await check('Support link setting: empty by default, only http(s) links accepted, shown in public-config', async () => {
      const pub = await apiReq('/api/system/public-config');
      assert(pub.data.support_url === '', `Expected no support link by default, got ${JSON.stringify(pub.data.support_url)}`);
      const bad = await apiReq('/api/settings/system', { method: 'POST', session: adminSession, body: { support_url: 'javascript:alert(1)' } });
      assert(bad.status === 400, `A javascript: support link should be refused, got ${bad.status}`);
      const viewer = await apiReq('/api/settings/system', { method: 'POST', session: viewerSession, body: { support_url: 'https://ko-fi.com/example' } });
      assert(viewer.status === 403, `A viewer should not set the support link, got ${viewer.status}`);
      const good = await apiReq('/api/settings/system', { method: 'POST', session: adminSession, body: { support_url: '  https://ko-fi.com/example  ' } });
      assert(good.status === 200, `Saving a support link failed: ${good.status} ${JSON.stringify(good.data)}`);
      assert((await apiReq('/api/system/public-config')).data.support_url === 'https://ko-fi.com/example', 'public-config should give the saved support link');
      const cleared = await apiReq('/api/settings/system', { method: 'POST', session: adminSession, body: { support_url: '' } });
      assert(cleared.status === 200 && (await apiReq('/api/system/public-config')).data.support_url === '', 'Clearing the support link should hide it again');
    });

    await check('Configurable Default Landing Page & Module Toggles (system_settings + public-config)', async () => {
      // Default state in public-config
      const initialPub = await apiReq('/api/system/public-config');
      assert(initialPub.data.default_landing_page === 'dashboard', `Expected default_landing_page="dashboard", got ${initialPub.data.default_landing_page}`);
      assert(initialPub.data.enable_categories === true, 'Expected enable_categories=true by default');
      assert(initialPub.data.enable_collections === true, 'Expected enable_collections=true by default');
      assert(initialPub.data.enable_tags === true, 'Expected enable_tags=true by default');

      // Admin toggles landing page and module toggles
      const saveRes = await apiReq('/api/settings/system', {
        method: 'POST',
        session: adminSession,
        body: {
          default_landing_page: 'models',
          enable_categories: 'false',
          enable_tags: 'false'
        }
      });
      assert(saveRes.status === 200, 'Expected 200 saving system settings');

      // Verify public-config reflects the changes immediately for unauthenticated visitors
      const updatedPub = await apiReq('/api/system/public-config');
      assert(updatedPub.data.default_landing_page === 'models', `Expected default_landing_page="models", got ${updatedPub.data.default_landing_page}`);
      assert(updatedPub.data.enable_categories === false, 'Expected enable_categories=false');
      assert(updatedPub.data.enable_tags === false, 'Expected enable_tags=false');
      assert(updatedPub.data.enable_collections === true, 'Expected enable_collections to remain true');

      // Reset back to defaults
      await apiReq('/api/settings/system', {
        method: 'POST',
        session: adminSession,
        body: {
          default_landing_page: 'dashboard',
          enable_categories: 'true',
          enable_tags: 'true'
        }
      });
    });

    await check('Authorized Admin CAN delete models (single & bulk)', async () => {
      const delRes = await apiReq(`/api/models/${createdModelId}?deleteDisk=true`, {
        method: 'DELETE',
        session: adminSession
      });
      assert(delRes.status === 200, `Admin DELETE /api/models/:id failed (${delRes.status}): ${JSON.stringify(delRes.data)}`);

      const afterGet = await apiReq(`/api/models/${createdModelId}`, { session: adminSession });
      assert(afterGet.status === 404, `Expected 404 after delete, got ${afterGet.status}`);

      const m2 = await apiReq('/api/models', { method: 'POST', session: adminSession, body: { name: 'Bulk Del 1' } });
      const m3 = await apiReq('/api/models', { method: 'POST', session: adminSession, body: { name: 'Bulk Del 2' } });
      const bulkDel = await apiReq('/api/models/bulk-delete', {
        method: 'POST',
        session: adminSession,
        body: { ids: [m2.data.id, m3.data.id], deleteDisk: true }
      });
      assert(bulkDel.status === 200, `Bulk delete failed: ${JSON.stringify(bulkDel.data)}`);
    });

    await check('Model Versions API: Order, Parent/Child Linking & Latest Version resolution (Issue #87)', async () => {
      // Create root model v1
      const rootRes = await apiReq('/api/models', {
        method: 'POST',
        session: adminSession,
        body: { name: 'Versioned Gadget v1', description: 'First release' }
      });
      assert(rootRes.status === 201, `Failed to create root model: ${JSON.stringify(rootRes.data)}`);
      const v1Id = rootRes.data.id;

      // Create v2 version
      const v2Res = await apiReq(`/api/models/${v1Id}/versions`, {
        method: 'POST',
        session: adminSession,
        body: { name: 'Versioned Gadget v2', description: 'Updated release' }
      });
      assert(v2Res.status === 201, `Failed to create version: ${JSON.stringify(v2Res.data)}`);
      const v2Id = v2Res.data.id;

      // Verify GET /api/models shows root model annotated with latest_version_id and version_count
      const listRes = await apiReq('/api/models', { session: adminSession });
      const foundRoot = listRes.data.models.find(m => m.id === v1Id);
      assert(foundRoot, 'Expected root model to appear in model list');
      assert(foundRoot.version_count === 1, `Expected version_count=1, got ${foundRoot.version_count}`);
      assert(foundRoot.latest_version_id === v2Id, `Expected latest_version_id=${v2Id}, got ${foundRoot.latest_version_id}`);

      // Verify GET /api/models/:id for v1 (older version)
      const v1Detail = await apiReq(`/api/models/${v1Id}`, { session: adminSession });
      assert(v1Detail.data.is_latest_version === false, 'Expected is_latest_version=false on older version (Issue #87)');
      assert(v1Detail.data.latest_version && v1Detail.data.latest_version.id === v2Id, 'Expected latest_version to point to v2');
      assert(v1Detail.data.versions && v1Detail.data.versions.length === 1, 'Expected 1 other version in list');
      assert(v1Detail.data.versions[0].is_latest === true, 'Expected version to be marked as latest');

      // Verify GET /api/models/:id for v2 (latest version)
      const v2Detail = await apiReq(`/api/models/${v2Id}`, { session: adminSession });
      assert(v2Detail.data.is_latest_version === true, 'Expected is_latest_version=true on latest version (Issue #87)');
      assert(v2Detail.data.latest_version === null, 'Expected latest_version=null on latest version');
      assert(v2Detail.data.versions[0].is_latest === false, 'Expected older version to not be marked as latest');
    });

    await check('Backup Restore Endpoint (POST /api/system/restore)', async () => {
      // 1. Download current backup
      const backupRes = await apiReq('/api/system/backup', { session: adminSession, raw: true });
      assert(backupRes.status === 200, 'Expected 200 on backup download');

      // 2. Unauthorized or Viewer request must be rejected (401/403)
      const unauthRestore = await apiReq('/api/system/restore', { method: 'POST' });
      assert(unauthRestore.status === 401, `Expected 401 unauthenticated, got ${unauthRestore.status}`);

      const viewerRestore = await apiReq('/api/system/restore', { method: 'POST', session: viewerSession });
      assert(viewerRestore.status === 403, `Expected 403 for viewer, got ${viewerRestore.status}`);

      // 3. Admin restore using multipart boundary
      const boundary = '----WebKitFormBoundary' + crypto.randomBytes(8).toString('hex');
      const header = Buffer.from(
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="backup"; filename="test-backup.zip"\r\n` +
        `Content-Type: application/zip\r\n\r\n`
      );
      const footer = Buffer.from(`\r\n--${boundary}--\r\n`);
      const multipartBody = Buffer.concat([header, backupRes.data, footer]);

      const restoreRes = await fetch(`http://127.0.0.1:${testPort}/api/system/restore`, {
        method: 'POST',
        headers: {
          'Cookie': adminSession.cookie,
          'x-csrf-token': adminSession.csrfToken,
          'Content-Type': `multipart/form-data; boundary=${boundary}`
        },
        body: multipartBody
      });
      const restoreData = await restoreRes.json();
      assert(restoreRes.status === 200, `Expected 200 on restore, got ${restoreRes.status}: ${JSON.stringify(restoreData)}`);
      assert(restoreData.success === true, 'Expected success=true in restore response');
      assert(/^Database (and \d+ pictures? )?restored successfully$/.test(restoreData.message), `Restore message should say what was restored: ${restoreData.message}`);
      // The browser that restored gets a login made with the restored database's secret.
      const newCookie = (restoreRes.headers.get('set-cookie') || '').split(';')[0];
      assert(/^pv_token=/.test(newCookie), 'A restore should give the browser a login for the restored database');
      const meAfter = await fetch(`http://127.0.0.1:${testPort}/api/auth/me`, { headers: { Cookie: newCookie } });
      assert(meAfter.status === 200, `The new login should work after a restore, got ${meAfter.status}`);
    });

    await check('Native Model Context Protocol (MCP) Server: protocol negotiation, tools/list & tools/call', async () => {
      // The MCP server needs an account (#103): these calls are made as the admin.
      // 1. Protocol initialize negotiation
      const initRes = await apiReq('/api/mcp', {
        method: 'POST',
        session: adminSession,
        body: {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { clientInfo: { name: 'test-agent', version: '1.0' } }
        }
      });
      assert(initRes.status === 200, `Expected 200 for MCP initialize, got ${initRes.status}`);
      assert(initRes.data.result.protocolVersion === '2024-11-05', 'Expected MCP protocolVersion 2024-11-05');
      assert(initRes.data.result.serverInfo.name === 'layerloft-mcp', 'Expected serverInfo.name layerloft-mcp');
      const appVersion = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8')).version;
      assert(initRes.data.result.serverInfo.version === appVersion, `MCP serverInfo.version should be ${appVersion} from package.json, got ${initRes.data.result.serverInfo.version}`);

      // 2. Discover MCP tools list
      const listToolsRes = await apiReq('/api/mcp', {
        method: 'POST',
        session: adminSession,
        body: { jsonrpc: '2.0', id: 2, method: 'tools/list' }
      });
      assert(listToolsRes.status === 200, `Expected 200 for tools/list, got ${listToolsRes.status}`);
      const toolNames = listToolsRes.data.result.tools.map(t => t.name);
      assert(toolNames.includes('search_models'), 'Expected search_models tool in MCP');
      assert(toolNames.includes('get_model_details'), 'Expected get_model_details tool in MCP');
      assert(toolNames.includes('list_collections'), 'Expected list_collections tool in MCP');
      assert(toolNames.includes('get_slicer_link'), 'Expected get_slicer_link tool in MCP');
      assert(toolNames.includes('update_model'), 'Expected update_model tool in MCP');

      // 3. Execute tools/call: search_models
      const searchCallRes = await apiReq('/api/mcp', {
        method: 'POST',
        session: adminSession,
        body: {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'search_models', arguments: { query: 'Versioned' } }
        }
      });
      assert(searchCallRes.status === 200, `Expected 200 for tools/call, got ${searchCallRes.status}`);
      const parsedContent = JSON.parse(searchCallRes.data.result.content[0].text);
      assert(parsedContent.count >= 1, 'Expected at least 1 model in MCP search results');
    });

    await check('The old library folder is only read: nothing in it is scanned, changed or deleted by any API call above', async () => {
      // Files someone left in LIBRARY_PATH stay exactly as they were through the whole run.
      const after = snapshotTree(tmpLibDir);
      assert(JSON.stringify(after) === JSON.stringify(libSnapshotAtStart), 'Files in the old library folder changed during the run');
      const models = await apiReq('/api/models?limit=500', { session: adminSession });
      assert(!(models.data.models || []).some(m => m.name === 'Left Behind'), 'A file in the old library folder was picked up as a model');
    });
  } finally {
    serverProc.kill();
    await new Promise(r => setTimeout(r, 300));
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {}
  }
}

// ─── AI TAG SUGGESTIONS (#60) ───────────────────────────────────────────────

/**
 * A stand-in for the AI providers, on a free local port: Ollama's /api/chat, Gemini's
 * generateContent and the OpenAI-style /chat/completions of Groq and OpenRouter.
 * handler(req, body) returns { status, json } or { hang: true }. Every request is kept.
 */
async function startMockAi(handler) {
  const requests = [];
  const sockets = new Set();
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', d => { raw += d; });
    req.on('end', () => {
      let body = null;
      try { body = JSON.parse(raw); } catch (e) { body = raw; }
      const entry = { method: req.method, url: req.url, headers: req.headers, body };
      requests.push(entry);
      const out = handler(entry) || { status: 404, json: { error: 'not found' } };
      if (out.hang) return; // never answers
      res.writeHead(out.status || 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out.json));
    });
  });
  server.on('connection', s => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url, requests,
    close: () => new Promise(r => { for (const s of sockets) s.destroy(); server.close(() => r()); })
  };
}

/** A port nothing listens on. */
async function closedPort() {
  const s = http.createServer();
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  const port = s.address().port;
  await new Promise(r => s.close(r));
  return port;
}

const ollamaAnswer = obj => ({ status: 200, json: { model: 'llava', message: { role: 'assistant', content: JSON.stringify(obj) }, done: true } });
const openAiAnswer = obj => ({ status: 200, json: { choices: [{ message: { role: 'assistant', content: '```json\n' + JSON.stringify(obj) + '\n```' } }] } });
const claudeAnswer = obj => ({ status: 200, json: { content: [{ type: 'text', text: JSON.stringify(obj) }], stop_reason: 'end_turn' } });
const geminiAnswer = obj => ({ status: 200, json: { candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] } });

async function runAiTests() {
  console.log('\n\x1b[1m[AI] Tag suggestions: providers, fallback, settings and the API\x1b[0m');
  const ai = require('../server/utils/ai');

  await check('AI: only OpenRouter models whose name ends in :free are allowed', () => {
    assert(ai.isFreeOpenRouterModel('google/gemma-3-27b-it:free'), 'A :free model should be allowed');
    for (const bad of ['google/gemma-3-27b-it', 'openai/gpt-4o', 'x:free ', ':free', 'a b:free', '', null]) {
      assert(!ai.isFreeOpenRouterModel(bad), `"${bad}" should not count as a free model`);
    }
  });

  await check('AI: answers are read with or without code fences, and tags match existing ones ignoring case', () => {
    let p = ai.parseAnswer('Sure! ```json\n{"tags": ["Gridfinity", " #storage bin ", "gridfinity", "<b>"], "category": "Organizers"}\n``` done');
    assert(JSON.stringify(p.tags) === JSON.stringify(['Gridfinity', 'storage bin']), `Unexpected tags ${JSON.stringify(p.tags)}`);
    assert(p.category === 'Organizers', `Unexpected category ${p.category}`);
    p = ai.parseAnswer('{"tags": "vase, decor", "category": ["Home"]}');
    assert(p.tags.join('|') === 'vase|decor' && p.category === 'Home', `Comma list not read: ${JSON.stringify(p)}`);
    assert(ai.parseAnswer('no json here').tags.length === 0, 'An answer without JSON should give no tags');
    const m = ai.matchExisting({ tags: ['GRIDFINITY', 'bin', 'Printer Part', 'new one'], category: 'tools' },
      { existingTags: ['gridfinity', 'printer part'], existingCategories: ['Tools', 'Toys'], modelTags: ['Printer Part'], modelCategory: null });
    assert(JSON.stringify(m.tags) === JSON.stringify([{ name: 'gridfinity', existing: true }, { name: 'bin', existing: false }, { name: 'new one', existing: false }]), `Unexpected match ${JSON.stringify(m.tags)}`);
    assert(m.category && m.category.name === 'Tools' && m.category.existing, `Category should match "Tools", got ${JSON.stringify(m.category)}`);
    assert(ai.matchExisting({ tags: [], category: 'Tools' }, { existingCategories: ['Tools'], modelCategory: 'tools' }).category === null, 'The category the model already has should not be suggested');
    const prompt = ai.buildPrompt({ name: 'Cable Clip', description: 'Holds cables', existingTags: ['gridfinity'], existingCategories: ['Tools'], hasPicture: true });
    assert(prompt.includes('Cable Clip') && prompt.includes('gridfinity') && prompt.includes('Tools') && /JSON only/.test(prompt), 'The prompt should hold the name, the existing tags and categories, and ask for JSON only');
    assert(prompt.includes('Start with the subject') && prompt.includes('not "calico cat"') && prompt.includes('Skip vague tags'), 'The prompt should ask for the general subject first, not a fine detail, and skip vague tags');
    // Descriptions (issue: AI descriptions): asked for only when wanted, and cleaned like tags.
    assert(!ai.buildPrompt({ name: 'A', hasPicture: true }).includes('"description"'), 'A model that has a description is not asked for one');
    const askDesc = ai.buildPrompt({ name: 'A', hasPicture: true, wantDescription: true });
    assert(askDesc.includes('"description"') && askDesc.includes('do not invent') && askDesc.includes('what makes it recognisable') && askDesc.includes('Do not mention colours') && !askDesc.includes('(colours,') && askDesc.includes('not generic'), 'The prompt should ask for a specific description, rule out generic filler, and say not to invent facts');
    assert(ai.parseAnswer('{"tags":["cat"],"description":"A **grey** cat, curled up.\\n\\nGood for shelves."}').description === 'A grey cat, curled up. Good for shelves.', 'Markdown and line breaks are taken out of a description');
    assert(ai.parseAnswer('{"tags":["cat"],"description":"<script>x</script>"}').description === null, 'A description with markup is left out');
    const desc = text => ai.parseAnswer(JSON.stringify({ tags: ['cat'], description: text })).description;
    assert(desc('Fits a spool under 5 cm and over 3 cm: 3 < 5 > 2, M3 #4 at 50% & more, snake_case.') === 'Fits a spool under 5 cm and over 3 cm: 3 < 5 > 2, M3 #4 at 50% & more, snake_case.', `Common symbols should stay in a description: ${desc('Fits a spool under 5 cm and over 3 cm: 3 < 5 > 2, M3 #4 at 50% & more, snake_case.')}`);
    assert(desc('# Heading\nAn _egg_ with `code` and **bold**.') === 'Heading An egg with code and bold.', `Markdown marks should still go: ${desc('# Heading\nAn _egg_ with `code` and **bold**.')}`);
    assert(desc('A cat <b>bold</b>') === null && desc('A cat <img src=x onerror=1>') === null && desc('x <!-- y -->') === null, 'HTML in a description still leaves it out');
    assert(ai.parseAnswer('{"tags":["cat"]}').description === null, 'No description in the answer');
    const cutOff = ai.parseAnswer('Here you go: {"tags": ["egg", "alien"], "category": "Props", "description": "An egg that is open at');
    assert(cutOff.tags.join(',') === 'egg,alien' && cutOff.category === 'Props', `An answer cut off after its tags should still give them: ${JSON.stringify(cutOff)}`);
    const custom = ai.buildPrompt({ name: 'A', hasPicture: true, wantDescription: true, wantName: true, rules: { tags: 'MYTAGRULE', category: 'MYCATRULE', description: 'MYDESCRULE', name: 'MYNAMERULE', extra: 'Write in Swedish.' } });
    assert(['MYTAGRULE', 'MYCATRULE', 'MYDESCRULE', 'MYNAMERULE', 'More instructions from the owner of this library: Write in Swedish.'].every(t => custom.includes(t)) && !custom.includes('Start with the subject') && custom.includes('JSON only'), 'Custom prompt texts replace the built-in ones, and the answer format stays');
    const memorable = ai.buildPrompt({ name: 'A', hasPicture: true, wantDescription: true, wantName: true });
    assert((memorable.match(/known film, game, show, comic or book/g) || []).length === 1 && memorable.includes('"facehugger egg", not "alien egg"') && memorable.indexOf('known film') < memorable.indexOf('Suggest 3 to'), 'The question asks once, before the tags, to use the specific name of something memorable, and only when confident');
    assert(ai.buildPrompt({ name: 'A', hasPicture: true, rules: { tags: '   ', extra: '' } }).includes('Start with the subject'), 'Empty prompt texts use the built-in ones');
    const longDesc = ai.parseAnswer(JSON.stringify({ tags: ['cat'], description: 'A cat sits here. '.repeat(80) })).description;
    assert(longDesc.length <= 601 && longDesc.endsWith('.'), `A long description is cut at a sentence: ${longDesc.length}`);
  });

  const deadPort = await closedPort();
  const mock = await startMockAi(({ url, body, headers }) => {
    const model = body && body.model;
    if (url === '/api/chat') {
      if (model === 'missing') return { status: 404, json: { error: `model "${model}" not found, try pulling it first` } };
      if (model === 'slow') return { hang: true };
      return ollamaAnswer({ tags: ['ollama tag'], category: 'Tools' });
    }
    if (url.startsWith('/gemini/models/')) {
      if (url.includes('limit')) return { status: 429, json: { error: { code: 429, message: 'Resource has been exhausted (e.g. check quota).', status: 'RESOURCE_EXHAUSTED' } } };
      return geminiAnswer({ tags: ['gemini tag'], category: 'Toys' });
    }
    if (url === '/groq/chat/completions') {
      return { status: 401, json: { error: { message: `Invalid API Key ${body && body.model} gsk_SECRET_GROQ_KEY_123` } } };
    }
    if (url === '/claude/messages') {
      if (body && 'temperature' in body) return { status: 400, json: { type: 'error', error: { type: 'invalid_request_error', message: '`temperature` is deprecated for this model.' } } };
      if (headers['x-api-key'] === 'sk-ant-NO_CREDIT_KEY') return { status: 400, json: { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } } };
      if (headers['x-api-key'] !== 'sk-ant-GOOD_KEY_1234') return { status: 401, json: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } };
      return claudeAnswer({ tags: ['claude tag', 'second'], category: 'Props' });
    }
    if (url.startsWith('/claude/models')) return headers['x-api-key'] === 'sk-ant-GOOD_KEY_1234' ? { status: 200, json: { data: [{ id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5', type: 'model' }] } } : { status: 401, json: { error: { message: 'invalid x-api-key' } } };
    if (url === '/openrouter/chat/completions') {
      if (model === 'empty/model:free') return { status: 200, json: { choices: [{ finish_reason: 'length', message: { role: 'assistant', content: '', reasoning: 'thinking…' } }] } };
      // A model that cannot read pictures refuses the list form of "content".
      if (model === 'text-only/model:free' && Array.isArray(body.messages[0].content)) return { status: 400, json: { error: { message: 'messages[0].content must be a string' } } };
      return openAiAnswer({ tags: ['openrouter tag', 'second'], category: 'Home' });
    }
    // The lists of models each provider offers.
    if (url === '/api/tags') return { status: 200, json: { models: [{ name: 'llava:latest' }, { name: 'gemma3:4b' }] } };
    if (url.startsWith('/gemini/models?')) return { status: 200, json: { models: [
      { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent', 'countTokens'] },
      { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
      { name: 'models/gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', inputTokenLimit: 1048576, supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-2.5-flash-lite', displayName: 'Gemini 2.5 Flash-Lite', inputTokenLimit: 1048576, supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-3-flash-preview', displayName: 'Gemini 3 Flash Preview', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-2.5-flash-image', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-2.5-flash-preview-tts', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemma-3-27b-it', displayName: 'Gemma 3 27B', inputTokenLimit: 131072, supportedGenerationMethods: ['generateContent'] }] } };
    if (url === '/groq/models' && headers.authorization === 'Bearer gsk_GOOD_LIST_KEY') return { status: 200, json: { data: [{ id: 'openai/gpt-oss-20b' }, { id: 'meta-llama/llama-4-scout-17b-16e-instruct' }] } };
    if (url === '/groq/models') return { status: 401, json: { error: { message: 'Invalid API Key gsk_SECRET_GROQ_KEY_123' } } };
    if (url === '/openrouter/models') return { status: 200, json: { data: [
      { id: 'google/gemma-3-27b-it:free', architecture: { input_modalities: ['text', 'image'] } },
      { id: 'meta-llama/llama-3.3-70b-instruct:free', architecture: { input_modalities: ['text'] } },
      { id: 'openai/gpt-4o', architecture: { input_modalities: ['text', 'image'] } }] } };
    return null;
  });
  const endpoints = { gemini: `${mock.url}/gemini`, groq: `${mock.url}/groq`, openrouter: `${mock.url}/openrouter`, claude: `${mock.url}/claude` };
  const request = { prompt: 'Suggest tags', image: { mime: 'image/png', base64: TINY_PNG.toString('base64') } };

  try {
    await check('AI: the models a provider offers are listed (chat models only, free ones for OpenRouter), and a refused key is reported without being shown', async () => {
      const ollamaList = await ai.listModels({ id: 'ollama', url: mock.url }, { endpoints, allowLocal: true });
      // Without the Owner's leave, an Ollama on the local network is not asked (#67).
      const before = mock.requests.length;
      const refused = await ai.listModels({ id: 'ollama', url: mock.url }, { endpoints });
      assert(!refused.ok && /only the Owner can use an address on the local network/.test(refused.reason) && mock.requests.length === before, `A local Ollama should be refused without allowLocal: ${JSON.stringify(refused)}`);
      const notAsked = await ai.tryProvider({ id: 'ollama', model: 'llava', url: mock.url }, request, { endpoints });
      assert(!notAsked.ok && /local network/.test(notAsked.reason) && mock.requests.length === before, `Nor asked for tags: ${JSON.stringify(notAsked)}`);
      assert(ollamaList.ok && ollamaList.models.map(m => m.id).join() === 'gemma3:4b,llava:latest', `Unexpected Ollama list ${JSON.stringify(ollamaList)}`);
      const gem = await ai.listModels({ id: 'gemini', apiKey: 'AIzaSECRET_GEMINI_KEY_1' }, { endpoints, allowLocal: true });
      assert(gem.ok && gem.models.map(m => m.id).join() === 'gemini-2.5-flash-lite,gemini-2.5-flash,gemini-3-flash-preview,gemini-2.5-pro,gemma-3-27b-it', `Gemini should list only text models that can answer (no image, speech or embedding ones), lightest first, without the "models/" start: ${JSON.stringify(gem.models.map(m => m.id))}`);
      const byId = id => gem.models.find(m => m.id === id);
      assert(/Flash-Lite/.test(byId('gemini-2.5-flash-lite').group) && /most free use/.test(byId('gemini-2.5-flash-lite').group) && /least free use/.test(byId('gemini-2.5-pro').group), 'Each Gemini model says how much free use its kind usually gives');
      assert(byId('gemini-2.5-pro').label === 'Gemini 2.5 Pro' && /1M tokens in/.test(byId('gemini-2.5-pro').note) && /preview/.test(byId('gemini-3-flash-preview').note), 'Gemini models show their name, size and a preview warning');
      assert(gem.help_url === 'https://ai.google.dev/gemini-api/docs/rate-limits' && /not list free limits/.test(gem.help), 'Gemini says where the free limits are, since the list has none');
      const or = await ai.listModels({ id: 'openrouter' }, { endpoints, allowLocal: true });
      assert(or.ok && or.models.length === 2 && or.models.every(m => m.id.endsWith(':free')), `OpenRouter should list only :free models: ${JSON.stringify(or)}`);
      assert(or.models.find(m => m.id === 'google/gemma-3-27b-it:free').vision === true && or.models.find(m => m.id.startsWith('meta-llama')).vision === false, 'OpenRouter says which models take pictures');
      const groqOk = await ai.listModels({ id: 'groq', apiKey: 'gsk_GOOD_LIST_KEY' }, { endpoints, allowLocal: true });
      assert(groqOk.ok && groqOk.models.find(m => m.id === 'openai/gpt-oss-20b').vision === false && groqOk.models.find(m => m.id.includes('scout')).vision === true, `Groq should mark gpt-oss as text only and Scout as seeing pictures: ${JSON.stringify(groqOk)}`);
      const groq = await ai.listModels({ id: 'groq', apiKey: 'gsk_SECRET_GROQ_KEY_123' }, { endpoints, allowLocal: true });
      assert(!groq.ok && groq.reason === 'the API key was refused (HTTP 401: Invalid API Key [key hidden])' && !JSON.stringify(groq).includes('gsk_SECRET'), `A refused key should be reported plainly: ${JSON.stringify(groq)}`);
      assert((await ai.listModels({ id: 'gemini' }, { endpoints, allowLocal: true })).reason === 'no API key', 'A provider that needs a key says so when there is none');
      const dead = await ai.listModels({ id: 'ollama', url: `http://127.0.0.1:${deadPort}` }, { endpoints, allowLocal: true });
      assert(!dead.ok && /not running/.test(dead.reason), `A stopped Ollama should say so: ${JSON.stringify(dead)}`);
    });

    await check('AI: requests name LayerLoft (a bot check can turn a generic client away), and a 403 page is not called a wrong key', async () => {
      const seen = [];
      const bot = require('http').createServer((req, res) => {
        seen.push(req.headers['user-agent']);
        res.writeHead(403, { 'Content-Type': 'text/html' });
        res.end('<html><body>Error 1010: access denied</body></html>');
      });
      await new Promise(r => bot.listen(0, '127.0.0.1', r));
      try {
        const r = await ai.listModels({ id: 'groq', apiKey: 'gsk_x1234' }, { endpoints: { ...endpoints, groq: `http://127.0.0.1:${bot.address().port}` } });
        assert(!r.ok && /turned the request away \(HTTP 403/.test(r.reason) && !/key was refused/.test(r.reason), `A 403 page should not read as a wrong key: ${JSON.stringify(r)}`);
        const t = await ai.tryProvider({ id: 'groq', model: 'm', apiKey: 'gsk_x1234' }, { prompt: 'hi' }, { endpoints: { ...endpoints, groq: `http://127.0.0.1:${bot.address().port}` } });
        assert(!t.ok && /turned the request away/.test(t.reason), `The test should say the same: ${JSON.stringify(t)}`);
        assert(seen.length === 2 && seen.every(ua => /^LayerLoft\/\d+\.\d+\.\d+ /.test(ua || '')), `Every request should name LayerLoft: ${JSON.stringify(seen)}`);
        // A JSON 403 about the network (a VPN, say) is not a wrong key either; a 401 still is.
        for (const [status, message, re] of [[403, 'Access denied. Please check your network settings.', /blocked this network \(HTTP 403: Access denied\. Please check your network settings\.\).*not about your key.*VPN/], [403, 'Permission denied for this key', /the API key was refused \(HTTP 403: Permission denied for this key\)/], [401, 'Invalid API Key', /the API key was refused \(HTTP 401/]]) {
          const net = require('http').createServer((req, res) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message } })); });
          await new Promise(r => net.listen(0, '127.0.0.1', r));
          try {
            const n = await ai.listModels({ id: 'groq', apiKey: 'gsk_x1234' }, { endpoints: { ...endpoints, groq: `http://127.0.0.1:${net.address().port}` } });
            assert(!n.ok && re.test(n.reason), `Unexpected reason for ${status} "${message}": ${JSON.stringify(n)}`);
          } finally { net.close(); }
        }
      } finally { bot.close(); }
    });

    await check('AI: a text-only model is asked again without the picture instead of failing, and a request with no picture sends plain text', async () => {
      mock.requests.length = 0;
      const r = await ai.tryProvider({ id: 'openrouter', model: 'text-only/model:free', apiKey: 'sk-or-x' }, request, { endpoints, allowLocal: true });
      assert(r.ok && r.tags.includes('openrouter tag'), `A text-only model should still answer: ${JSON.stringify(r)}`);
      const sent = mock.requests.filter(q => q.url === '/openrouter/chat/completions').map(q => q.body.messages[0].content);
      assert(sent.length === 2 && Array.isArray(sent[0]) && typeof sent[1] === 'string', `Expected the list form, then plain text: ${JSON.stringify(sent.map(c => typeof c))}`);
      mock.requests.length = 0;
      const noPicture = await ai.tryProvider({ id: 'openrouter', model: 'text-only/model:free', apiKey: 'sk-or-x' }, { prompt: 'Suggest tags' }, { endpoints, allowLocal: true });
      const plain = mock.requests.filter(q => q.url === '/openrouter/chat/completions');
      assert(noPicture.ok && plain.length === 1 && typeof plain[0].body.messages[0].content === 'string', 'Without a picture the content is plain text, sent once');
    });

    await check('AI: a model with a picture goes to the picture model, one without goes to the text model (when set), so no picture reaches a text model', async () => {
      mock.requests.length = 0;
      const cfg = { id: 'openrouter', model: 'pic/model:free', textModel: 'plain/model:free', apiKey: 'sk-or-x' };
      assert((await ai.tryProvider(cfg, request, { endpoints, allowLocal: true })).ok, 'The picture request should work');
      assert((await ai.tryProvider(cfg, { prompt: 'Suggest tags' }, { endpoints, allowLocal: true })).ok, 'The text request should work');
      assert((await ai.tryProvider({ ...cfg, textModel: '' }, { prompt: 'Suggest tags' }, { endpoints, allowLocal: true })).ok, 'With no text model the picture model is used');
      const calls = mock.requests.filter(q => q.url === '/openrouter/chat/completions').map(q => q.body);
      assert(calls.length === 3, `Expected three calls, got ${calls.length}`);
      assert(calls[0].model === 'pic/model:free' && Array.isArray(calls[0].messages[0].content), 'A model with a picture goes to the picture model, with the picture');
      assert(calls[1].model === 'plain/model:free' && typeof calls[1].messages[0].content === 'string', 'A model with no picture goes to the text model, as plain text');
      assert(calls[2].model === 'pic/model:free' && typeof calls[2].messages[0].content === 'string', 'No text model set: the picture model answers, as plain text');
    });

    await check('AI: a 429 or 503 from OpenRouter says what the service said and that free models are busy or limited', async () => {
      const body = JSON.stringify({ error: { message: 'Provider returned error', code: 429, metadata: { raw: 'gemma-3-27b-it:free is temporarily rate-limited upstream' } } });
      const limited = ai.httpReason('openrouter', 429, body, { model: 'x/y:free' });
      assert(limited.includes('rate-limited upstream') && limited.includes('share one small daily allowance'), `Unexpected: ${limited}`);
      const down = ai.httpReason('openrouter', 503, JSON.stringify({ error: { message: 'No instances available' } }), { model: 'x/y:free' });
      assert(down.includes('HTTP 503: No instances available') && down.includes('try another'), `Unexpected: ${down}`);
      assert(ai.httpReason('gemini', 429, '{}', {}) === 'daily limit or rate limit reached', 'No message from the service: the short reason');
    });

    await check('AI: providers are tried in order, the next one is used when one fails, and each gets the picture in its own format', async () => {
      mock.requests.length = 0;
      const providers = [
        { id: 'ollama', enabled: true, model: 'llava', url: `http://127.0.0.1:${deadPort}` },
        { id: 'gemini', enabled: true, model: 'gemini-limit', apiKey: 'AIzaSECRET_GEMINI_KEY_1' },
        { id: 'groq', enabled: true, model: 'vision', apiKey: 'gsk_SECRET_GROQ_KEY_123' },
        { id: 'openrouter', enabled: false, model: 'x/y:free', apiKey: 'sk-or-SECRET' }
      ];
      let err = null;
      try { await ai.suggestWith(providers, request, { endpoints, allowLocal: true }); } catch (e) { err = e; }
      assert(err && err.code === 'failed', `Expected every provider to fail, got ${err && err.message}`);
      assert(err.message.includes(`Ollama: not running at 127.0.0.1:${deadPort}.`), `Missing the Ollama reason: ${err.message}`);
      assert(err.message.includes('Gemini: daily limit or rate limit reached: Resource has been exhausted'), `Missing the Gemini reason: ${err.message}`);
      assert(err.message.includes('Groq: the API key was refused (HTTP 401: Invalid API Key'), `Missing the Groq reason: ${err.message}`);
      assert(!err.message.includes('OpenRouter'), 'A provider that is turned off should not be tried');
      assert(!/SECRET/.test(err.message), `An API key is in the error message: ${err.message}`);

      providers[3].enabled = true;
      mock.requests.length = 0;
      const r = await ai.suggestWith(providers, request, { endpoints, allowLocal: true });
      assert(r.provider === 'openrouter' && r.tags.join('|') === 'openrouter tag|second' && r.category === 'Home', `Expected OpenRouter's answer, got ${JSON.stringify(r)}`);
      assert(r.failures.length === 3, `Expected the 3 earlier failures, got ${JSON.stringify(r.failures)}`);
      const gem = mock.requests.find(q => q.url.startsWith('/gemini/'));
      assert(gem.headers['x-goog-api-key'] === 'AIzaSECRET_GEMINI_KEY_1' && !gem.url.includes('SECRET'), 'Gemini should get its key in a header, never in the address');
      assert(gem.body.contents[0].parts.some(p => p.inline_data && p.inline_data.mime_type === 'image/png'), 'Gemini should get the picture');
      const or = mock.requests.find(q => q.url === '/openrouter/chat/completions');
      assert(or.headers.authorization === 'Bearer sk-or-SECRET' && or.body.model === 'x/y:free', 'OpenRouter should get its key and the free model');
      assert(or.body.messages[0].content.some(c => c.type === 'image_url' && c.image_url.url.startsWith('data:image/png;base64,')), 'OpenRouter should get the picture');
    });

    await check('AI: free providers are tried before a paid one whatever the saved order is, and a paid one asked on its own is still asked', async () => {
      mock.requests.length = 0;
      const providers = [
        { id: 'claude', enabled: true, model: 'claude-haiku-5-5', apiKey: 'sk-ant-GOOD_KEY_1234' },
        { id: 'openrouter', enabled: true, model: 'x/y:free', apiKey: 'sk-or-SECRET' }
      ];
      const r = await ai.suggestWith(providers, request, { endpoints, allowLocal: true });
      assert(r.provider === 'openrouter' && !mock.requests.some(q => q.url.startsWith('/claude/')), `The free provider should answer and Claude should not be asked: ${r.provider} ${JSON.stringify(mock.requests.map(q => q.url))}`);
      mock.requests.length = 0;
      const alone = await ai.suggestWith([providers[0]], request, { endpoints, allowLocal: true });
      assert(alone.provider === 'claude' && mock.requests.length === 1, `Claude on its own should be asked: ${alone.provider}`);
      // A failed free one still falls through to the paid one.
      const down = [providers[0], { id: 'ollama', enabled: true, model: 'llava', url: `http://127.0.0.1:${deadPort}` }];
      const fell = await ai.suggestWith(down, request, { endpoints, allowLocal: true });
      assert(fell.provider === 'claude' && fell.failures.length === 1 && fell.failures[0].provider === 'ollama', `Ollama is tried first, then Claude: ${JSON.stringify(fell.failures)}`);
    });

    await check('AI: an empty answer says why it was empty', async () => {
      let err = null;
      try { await ai.suggestWith([{ id: 'openrouter', enabled: true, model: 'empty/model:free', apiKey: 'sk-or-x' }], request, { endpoints, allowLocal: true }); } catch (e) { err = e; }
      assert(err && err.message.includes('the answer had no tags (it was empty; stopped: length, it only wrote its reasoning)'), `Expected the reason for the empty answer: ${err && err.message}`);
    });

    await check('AI: Claude is a paid provider, asked in Anthropic\'s own format, and its reasons are plain', async () => {
      assert(ai.providerInfo('claude').paid === true && ai.PROVIDERS.filter(p => p.paid).map(p => p.id).join() === 'claude', 'Claude is the paid provider');
      mock.requests.length = 0;
      const r = await ai.suggestWith([{ id: 'claude', enabled: true, model: 'claude-haiku-5-5', apiKey: 'sk-ant-GOOD_KEY_1234' }], request, { endpoints, allowLocal: true });
      assert(r.provider === 'claude' && r.tags.join('|') === 'claude tag|second' && r.category === 'Props', `Expected Claude's answer, got ${JSON.stringify(r)}`);
      const sent = mock.requests.find(q => q.url === '/claude/messages');
      assert(sent.headers['x-api-key'] === 'sk-ant-GOOD_KEY_1234' && sent.headers['anthropic-version'] === '2023-06-01' && !sent.headers.authorization, 'Claude gets its key and the API version in its own headers');
      assert(!('temperature' in sent.body) && !('top_p' in sent.body), 'The current Claude models refuse a temperature, so none is sent');
      assert(sent.body.model === 'claude-haiku-5-5' && sent.body.messages[0].content[0].type === 'image' && sent.body.messages[0].content[0].source.media_type === 'image/png' && sent.body.messages[0].content[1].type === 'text', 'Claude gets the picture first, then the question');
      for (const [key, re] of [['sk-ant-BAD_KEY', /the API key was refused \(HTTP 401: invalid x-api-key\)/], ['sk-ant-NO_CREDIT_KEY', /no credit left/]]) {
        let err = null;
        try { await ai.suggestWith([{ id: 'claude', enabled: true, model: 'claude-haiku-5-5', apiKey: key }], request, { endpoints, allowLocal: true }); } catch (e) { err = e; }
        assert(err && re.test(err.message) && !err.message.includes(key), `Unexpected Claude reason for ${key}: ${err && err.message}`);
      }
      const list = await ai.listModels({ id: 'claude', apiKey: 'sk-ant-GOOD_KEY_1234' }, { endpoints, allowLocal: true });
      assert(list.ok && list.models.length === 1 && list.models[0].id === 'claude-haiku-5-5' && list.models[0].label === 'Claude Haiku 5.5', `Claude's models: ${JSON.stringify(list)}`);
    });

    await check('AI: a model that is not installed, a non-free OpenRouter model, a missing key and a slow answer each give a clear reason', async () => {
      mock.requests.length = 0;
      let err = null;
      try {
        await ai.suggestWith([
          { id: 'ollama', enabled: true, model: 'missing', url: mock.url },
          { id: 'ollama', label: 'Ollama (slow)', enabled: true, model: 'slow', url: mock.url },
          { id: 'openrouter', enabled: true, model: 'openai/gpt-4o', apiKey: 'sk-or-SECRET' },
          { id: 'groq', enabled: true, model: 'vision', apiKey: '' }
        ], request, { endpoints, allowLocal: true, timeouts: { ollama: 300 } });
      } catch (e) { err = e; }
      assert(err, 'Expected an error');
      assert(err.message.includes('Ollama: the model "missing" is not installed (run: ollama pull missing).'), err.message);
      assert(err.message.includes('Ollama (slow): no answer within 1 seconds.'), err.message);
      assert(err.message.includes('OpenRouter: only free models can be used'), err.message);
      assert(err.message.includes('Groq: no API key.'), err.message);
      assert(!mock.requests.some(q => q.url.startsWith('/openrouter') || q.url.startsWith('/groq')), 'Nothing should be sent for a non-free model or without a key');
      let none = null;
      try { await ai.suggestWith([{ id: 'ollama', enabled: false, model: 'llava', url: mock.url }], request, { endpoints, allowLocal: true }); } catch (e) { none = e; }
      assert(none && none.code === 'none' && /No AI provider of yours is turned on/.test(none.message), `Expected "none turned on", got ${none && none.message}`);
    });
  } finally {
    await mock.close();
  }

  // ─── Through the server ───
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-ai-'));
  const dataDir = path.join(tmpRoot, 'data');
  const libDir = path.join(tmpRoot, 'library');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(libDir, { recursive: true });
  let answer = { tags: ['GRIDFINITY', 'storage bin'], category: 'organizers' };
  const ollama = await startMockAi(({ url }) => (url === '/api/chat' ? ollamaAnswer(answer) : url === '/api/tags' ? { status: 200, json: { models: [{ name: 'llava:latest' }] } } : null));
  const server = await startTestServer({ dataDir, libDir });
  const SECRET = 'AIzaTEST_SECRET_KEY_9f8e7d';
  try {
    assert(server.ready, `Server did not start. Logs:\n${server.logs()}`);
    const reg = await fetch(`${server.baseUrl}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'ai_admin', email: 'ai@test.local', password: 'Password123!' }) });
    assert(reg.status === 201 || reg.status === 200, `Register failed (${reg.status})`);
    const admin = await loginSession(server.baseUrl, 'ai_admin', 'Password123!');
    const api = (endpoint, opts) => sessionFetch(server.baseUrl, admin, endpoint, opts);
    await api('/api/settings/system', { method: 'POST', body: { open_registration: 'true' } });
    await fetch(`${server.baseUrl}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'ai_uploader', email: 'up@test.local', password: 'Password123!' }) });
    const uploader = await loginSession(server.baseUrl, 'ai_uploader', 'Password123!');
    const asUploader = (endpoint, opts) => sessionFetch(server.baseUrl, uploader, endpoint, opts);

    const makeModel = async (name, files = []) => {
      const m = await api('/api/models', { method: 'POST', body: { name, description: 'A test model' } });
      assert(m.status === 201, `Could not make ${name}: ${JSON.stringify(m.data)}`);
      if (files.length) {
        const form = new FormData();
        for (const [fname, content] of files) form.append('files', new Blob([content]), fname);
        const up = await api(`/api/models/${m.data.id}/files`, { method: 'POST', body: form });
        assert(up.status === 201, `Upload to ${name} failed (${up.status}): ${JSON.stringify(up.data)}`);
      }
      return m.data.id;
    };
    const waitFor = async (fn, what) => {
      const start = Date.now();
      while (Date.now() - start < 10000) {
        const v = await fn();
        if (v) return v;
        await new Promise(r => setTimeout(r, 150));
      }
      throw new Error(`Timed out waiting for ${what}`);
    };

    await check('AI: nothing is turned on by default, and the settings answers never hold an API key', async () => {
      let s = await api('/api/ai/settings');
      assert(s.status === 200 && s.data.available === false && s.data.suggest_new_uploads === false, `Unexpected defaults ${JSON.stringify(s.data)}`);
      assert(s.data.providers.every(p => !p.enabled), 'No provider should be on by default (Ollama included)');
      assert(s.data.providers.find(p => p.id === 'claude').paid === true && s.data.providers.filter(p => p.paid).length === 1 && s.data.providers.find(p => p.id === 'claude').enabled === false, 'Claude is marked paid and is off by default');
      assert(s.data.order.join(',') === 'ollama,gemini,groq,openrouter,claude', `Unexpected default order ${s.data.order}`);
      const put = await api('/api/ai/settings', { method: 'PUT', body: { providers: { gemini: { api_key: SECRET } } } });
      assert(put.status === 200 && !JSON.stringify(put.data).includes(SECRET), 'Saving a key should not send it back');
      s = await api('/api/ai/settings');
      assert(!JSON.stringify(s.data).includes(SECRET) && s.data.providers.find(p => p.id === 'gemini').has_key === true, `The key should show only as has_key: ${JSON.stringify(s.data)}`);
      const sys = await api('/api/settings/system');
      assert(sys.status === 200 && !JSON.stringify(sys.data).includes(SECRET) && !Object.keys(sys.data).some(k => k.startsWith('ai_')), `System settings show AI settings: ${JSON.stringify(sys.data)}`);
      // The general settings route can't write AI settings around the checks.
      await api('/api/settings/system', { method: 'POST', body: { ai_ollama_enabled: 'true', ai_gemini_api_key: '' } });
      s = await api('/api/ai/settings');
      assert(!s.data.providers.find(p => p.id === 'ollama').enabled && s.data.providers.find(p => p.id === 'gemini').has_key, 'POST /api/settings/system should not change AI settings');
      // An uploader sees only their own providers (#67): none set up, and not the admin's key.
      const mine = await asUploader('/api/ai/settings');
      assert(mine.status === 200 && !JSON.stringify(mine.data).includes(SECRET) && mine.data.providers.every(p => !p.enabled && !p.has_key), `An uploader should see only their own (empty) providers: ${mine.status} ${JSON.stringify(mine.data).slice(0, 300)}`);
      assert((await asUploader('/api/ai/settings', { method: 'PUT', body: { suggest_new_uploads: true } })).status === 403, 'A non-admin should not change the site\'s AI settings');
      for (const body of [{ prompts: { extra: 'x' } }, { rate_limit: 5 }]) {
        assert((await asUploader('/api/ai/settings', { method: 'PUT', body })).status === 403, `A non-admin should not change ${JSON.stringify(body)}`);
      }
    });

    await check('AI: the prompt texts can be changed, previewed and reset, and are checked', async () => {
      let s = await api('/api/ai/settings');
      assert(s.data.prompts.tags.value === '' && s.data.prompts.tags.default.includes('Start with the subject') && s.data.prompts.extra.default === '', `Unexpected prompt defaults ${JSON.stringify(s.data.prompts)}`);
      const put = await api('/api/ai/settings', { method: 'PUT', body: { prompts: { tags: 'Only pick MYSHAPE tags.', extra: 'Write in Swedish.' } } });
      assert(put.status === 200 && put.data.prompts.tags.value === 'Only pick MYSHAPE tags.', `Prompt text should be saved: ${put.status} ${JSON.stringify(put.data)}`);
      let pv = await api('/api/ai/prompt-preview', { method: 'POST', body: {} });
      assert(pv.status === 200 && pv.data.prompt.includes('Only pick MYSHAPE tags.') && pv.data.prompt.includes('Write in Swedish.') && pv.data.prompt.includes('JSON only'), `Preview should use the saved texts: ${JSON.stringify(pv.data)}`);
      pv = await api('/api/ai/prompt-preview', { method: 'POST', body: { prompts: { tags: 'FROM THE FORM' } } });
      assert(pv.data.prompt.includes('FROM THE FORM') && !pv.data.prompt.includes('MYSHAPE'), 'Preview should use the form text over the saved one');
      assert((await asUploader('/api/ai/prompt-preview', { method: 'POST', body: {} })).status === 403, 'A non-admin should not use the preview');
      for (const body of [{ prompts: { nope: 'x' } }, { prompts: { tags: 'x'.repeat(1501) } }, { prompts: { tags: 5 } }, { prompts: [] }]) {
        assert((await api('/api/ai/settings', { method: 'PUT', body })).status === 400, `Should be refused: ${JSON.stringify(body).slice(0, 60)}`);
      }
      s = await api('/api/ai/settings');
      assert(s.data.prompts.tags.value === 'Only pick MYSHAPE tags.', 'A refused save should change nothing');
      const reset = await api('/api/ai/settings', { method: 'PUT', body: { prompts: { tags: s.data.prompts.tags.default, extra: '' } } });
      assert(reset.data.prompts.tags.value === '' && reset.data.prompts.extra.value === '', 'The default text, or an empty one, resets a part');
    });

    await check('AI: bad settings are refused, a non-free OpenRouter model included, and a key can be removed', async () => {
      const bad = [
        [{ providers: { openrouter: { model: 'openai/gpt-4o' } } }, /free models/],
        [{ providers: { ollama: { url: 'ftp://localhost:11434' } } }, /http/],
        [{ providers: { groq: { api_key: 'has space' } } }, /API key/],
        [{ order: ['ollama', 'paidai'] }, /order/],
        [{ providers: { paidai: { enabled: true } } }, /Unknown/]
      ];
      for (const [body, re] of bad) {
        const r = await api('/api/ai/settings', { method: 'PUT', body });
        assert(r.status === 400 && re.test(r.data.error), `Expected 400 ${re} for ${JSON.stringify(body)}, got ${r.status} ${JSON.stringify(r.data)}`);
      }
      const ok = await api('/api/ai/settings', { method: 'PUT', body: { providers: { openrouter: { model: 'meta-llama/llama-4-maverick:free' }, gemini: { remove_key: true } } } });
      assert(ok.status === 200 && ok.data.providers.find(p => p.id === 'openrouter').model === 'meta-llama/llama-4-maverick:free', 'A :free model should be saved');
      assert(ok.data.providers.find(p => p.id === 'gemini').has_key === false, 'The Gemini key should be removed');
    });

    await check('AI: suggestions are limited for each person (100 in 10 minutes unless an admin changes it), and the limit is checked and saved', async () => {
      await api('/api/ai/settings', { method: 'PUT', body: { providers: { ollama: { enabled: true, url: ollama.url, model: 'llava' } } } });
      let s = await api('/api/ai/settings');
      assert(s.data.rate_limit === 100 && s.data.rate_window_minutes === 10 && s.data.rate_limit_default === 100, `Expected a limit of 100 in 10 minutes: ${JSON.stringify(s.data)}`);
      for (const bad of [0, -1, 1.5, 'many', 10001]) {
        const r = await api('/api/ai/settings', { method: 'PUT', body: { rate_limit: bad } });
        assert(r.status === 400 && /whole number from 1 to 10000/.test(r.data.error), `A limit of ${JSON.stringify(bad)} should be refused: ${r.status} ${JSON.stringify(r.data)}`);
      }
      const id = await makeModel('AI Limit', [['part.stl', makeStl('ai-limit')]]);
      assert((await api('/api/ai/settings', { method: 'PUT', body: { rate_limit: 2 } })).data.rate_limit === 2, 'The limit should be saved');
      const ask = () => api(`/api/ai/models/${id}/suggestions`, { method: 'POST', body: {} });
      assert((await ask()).status === 200 && (await ask()).status === 200, 'The first two asks are within the limit');
      const third = await ask();
      assert(third.status === 429 && /raise the limit in Settings > AI/.test(third.data.error), `The third ask should be turned away: ${third.status} ${JSON.stringify(third.data)}`);
      // The count is the person's own: another user is not held back by it. They have no
      // provider of their own, so they get past the limit to "none of yours is on".
      const form = new FormData();
      form.append('name', 'Draft limit'); form.append('file_names', '[]');
      const other = await asUploader('/api/ai/suggest-draft', { method: 'POST', body: form });
      assert(other.status === 409 && /No AI provider of yours/.test(other.data.error), `Another user should not share the count: ${other.status} ${JSON.stringify(other.data)}`);
      // Raised, the next ask goes through; empty goes back to 100.
      await api('/api/ai/settings', { method: 'PUT', body: { rate_limit: 50 } });
      assert((await ask()).status === 200, 'A raised limit lets the next ask through');
      assert((await api('/api/ai/settings', { method: 'PUT', body: { rate_limit: '' } })).data.rate_limit === 100, 'An empty limit goes back to 100');
      await api('/api/ai/settings', { method: 'PUT', body: { providers: { ollama: { enabled: false } } } });
      ollama.requests.length = 0; // the next test counts what is sent
      const ui = fs.readFileSync(path.join(ROOT_DIR, 'public/js/ai-tags.js'), 'utf8');
      assert(/class="form-input ai-rate-limit"/.test(ui) && /rate_limit: rate\.value/.test(ui) && /p\.paid \? this\.aiRateLimitControl/.test(ui), 'Expected the limit box on a paid provider row, sent with the form');
    });

    await check('AI: Suggest tags asks the AI only once a provider is on, and saves nothing on the model until a chip is accepted', async () => {
      await api('/api/tags', { method: 'POST', body: { name: 'gridfinity' } });
      await api('/api/categories', { method: 'POST', body: { name: 'Organizers', color: '#123456' } });
      const id = await makeModel('AI Bin <b>', [['part.stl', makeStl('ai-bin')]]);
      const start = (await api(`/api/models/${id}`)).data;
      const tagNames = m => m.tags.map(t => t.name).sort().join('|');
      const off = await api(`/api/ai/models/${id}/suggestions`, { method: 'POST' });
      assert(off.status === 409 && /No AI provider of yours is turned on/.test(off.data.error), `Expected "none turned on", got ${off.status} ${JSON.stringify(off.data)}`);
      assert(ollama.requests.length === 0, 'Nothing should be sent while no provider is on');

      await api('/api/ai/settings', { method: 'PUT', body: { providers: { ollama: { enabled: true, url: ollama.url, model: 'llava' } } } });
      const r = await api(`/api/ai/models/${id}/suggestions`, { method: 'POST' });
      assert(r.status === 200, `Suggest failed (${r.status}): ${JSON.stringify(r.data)}`);
      assert(JSON.stringify(r.data.tags) === JSON.stringify([{ name: 'gridfinity', existing: true }, { name: 'storage bin', existing: false }]), `Unexpected tags ${JSON.stringify(r.data.tags)}`);
      assert(r.data.category && r.data.category.name === 'Organizers' && r.data.category.existing, `Unexpected category ${JSON.stringify(r.data.category)}`);
      const sent = ollama.requests[ollama.requests.length - 1].body;
      assert(sent.model === 'llava' && sent.messages[0].content.includes('AI Bin <b>') && sent.messages[0].content.includes('gridfinity'), 'The name and the existing tags should be in the question');
      assert(sent.messages[0].content.includes('Files: part.stl'), `The file names should be in the question too: ${sent.messages[0].content}`);
      let model = await api(`/api/models/${id}`);
      assert(tagNames(model.data) === tagNames(start) && model.data.category_id === start.category_id, 'Nothing should be saved on the model before a suggestion is accepted');
      assert(!start.tags.some(t => t.name === 'gridfinity') && start.category_name !== 'Organizers', `The test model should not start with the suggested tag or category: ${JSON.stringify(start.tags)} ${start.category_name}`);

      const acc = await api(`/api/ai/models/${id}/suggestions/accept`, { method: 'POST', body: { tag: 'gridfinity' } });
      assert(acc.status === 200 && acc.data.tags.map(t => t.name).join() === 'storage bin', `Accepted tag should leave the list: ${JSON.stringify(acc.data)}`);
      const ign = await api(`/api/ai/models/${id}/suggestions/ignore`, { method: 'POST', body: { tag: 'storage bin' } });
      assert(ign.status === 200 && ign.data.tags.length === 0 && ign.data.category, `Ignored tag should leave the list: ${JSON.stringify(ign.data)}`);
      await api(`/api/ai/models/${id}/suggestions/accept`, { method: 'POST', body: { category: 'organizers' } });
      model = await api(`/api/models/${id}`);
      assert(tagNames(model.data) === [...start.tags.map(t => t.name), 'gridfinity'].sort().join('|'), `Expected only the accepted tag to be added, got ${JSON.stringify(model.data.tags)}`);
      assert(model.data.category_name === 'Organizers', `Expected the accepted category, got ${model.data.category_name}`);
      const tags = await api('/api/tags');
      assert(!tags.data.some(t => t.name === 'storage bin'), 'An ignored tag should not be made');
      const after = await api(`/api/ai/models/${id}/suggestions`);
      assert(after.data.status === null, 'Once every suggestion is accepted or ignored, none are kept');
    });

    await check('AI: a model with no description gets one suggested, it is used only when accepted, and a model that has one is not asked', async () => {
      const mk = async (name, description) => { const m = await api('/api/models', { method: 'POST', body: { name, description } }); assert(m.status === 201, 'make'); return m.data.id; };
      const bare = await mk('AI Bare Model', '');
      const had = await mk('AI Described Model', 'Already written');
      const saved = answer;
      answer = { tags: ['desk'], category: 'Organizers', description: 'A small **desk** tray. Holds pens.' };
      try {
        const r = await api(`/api/ai/models/${bare}/suggestions`, { method: 'POST' });
        assert(r.status === 200 && r.data.description === 'A small desk tray. Holds pens.', `Expected a clean description, got ${JSON.stringify(r.data)}`);
        assert(ollama.requests[ollama.requests.length - 1].body.messages[0].content.includes('"description"'), 'The question should ask for a description');
        assert((await api(`/api/models/${bare}`)).data.description === '', 'Nothing is saved on the model before it is accepted');
        const acc = await api(`/api/ai/models/${bare}/suggestions/accept`, { method: 'POST', body: { description: true } });
        assert(acc.status === 200 && acc.data.description === null, `Accepting should clear it: ${JSON.stringify(acc.data)}`);
        assert((await api(`/api/models/${bare}`)).data.description === 'A small desk tray. Holds pens.', 'The accepted description should be on the model');
        const again = await api(`/api/ai/models/${bare}/suggestions/accept`, { method: 'POST', body: { description: true } });
        assert(again.status === 404, `A second accept has nothing to take: ${again.status}`);

        const r2 = await api(`/api/ai/models/${had}/suggestions`, { method: 'POST' });
        assert(r2.status === 200 && r2.data.description === null, 'A model with a description gets no suggested one');
        assert(!ollama.requests[ollama.requests.length - 1].body.messages[0].content.includes('"description"'), 'It is not asked for one either');

        // Ignoring leaves the model alone; writing one yourself hides a waiting suggestion and blocks accepting it.
        const third = await mk('AI Ignore Model', '');
        await api(`/api/ai/models/${third}/suggestions`, { method: 'POST' });
        const ign = await api(`/api/ai/models/${third}/suggestions/ignore`, { method: 'POST', body: { description: true } });
        assert(ign.status === 200 && ign.data.description === null && (await api(`/api/models/${third}`)).data.description === '', 'Ignoring leaves the description empty');
        const fourth = await mk('AI Typed Model', '');
        await api(`/api/ai/models/${fourth}/suggestions`, { method: 'POST' });
        await api(`/api/models/${fourth}`, { method: 'PUT', body: { name: 'AI Typed Model', description: 'Typed by hand' } });
        assert((await api(`/api/ai/models/${fourth}/suggestions`)).data.description === null, 'A description written meanwhile hides the suggestion');
        const blocked = await api(`/api/ai/models/${fourth}/suggestions/accept`, { method: 'POST', body: { description: true } });
        assert(blocked.status === 409 && (await api(`/api/models/${fourth}`)).data.description === 'Typed by hand', 'The typed description is never replaced');
      } finally { answer = saved; }
    });

    await check('AI: suggestions for a model that is not made yet use only the picture sent with them, store nothing, and ask for a name', async () => {
      const saved = answer;
      answer = { tags: ['draft tag', 'Gridfinity'], category: 'organizers', description: 'A draft. Two sentences.', name: 'Draft Name' };
      const draft = (fields, image = TINY_PNG, type = 'image/png') => {
        const form = new FormData();
        for (const [k, v] of Object.entries(fields)) form.append(k, v);
        if (image) form.append('image', new Blob([image], { type }), 'picture.png');
        return (draft.as || asUploader)('/api/ai/suggest-draft', { method: 'POST', body: form });
      };
      try {
        // The admin's Ollama is on; the uploader has none of their own, so they can't use the admin's (#67).
        const notMine = await draft({ name: 'Not mine', file_names: '[]' }, null);
        assert(notMine.status === 409 && /No AI provider of yours/.test(notMine.data.error), `An uploader must not use the admin's providers: ${notMine.status} ${JSON.stringify(notMine.data)}`);
        // Only the Owner may use an Ollama on the local network (#67); the rest point it at a public address.
        for (const url of [ollama.url, 'http://localhost:11434', 'http://192.168.1.20:11434', 'http://100.69.93.97:11434']) {
          const local = await asUploader('/api/ai/settings', { method: 'PUT', body: { providers: { ollama: { enabled: true, url, model: 'llava' } } } });
          assert(local.status === 400 && /only the Owner can use an address on the local network/.test(local.data.error), `${url} should be refused for an uploader: ${local.status} ${JSON.stringify(local.data)}`);
        }
        // Ollama left at its built-in address (this computer) is refused when it would connect.
        assert((await asUploader('/api/ai/settings', { method: 'PUT', body: { providers: { ollama: { enabled: true, model: 'llava' } } } })).status === 200, 'Turning Ollama on with no address saves');
        const calls = ollama.requests.length;
        const blocked = await draft({ name: 'Local Ollama', file_names: '[]' }, null);
        assert(blocked.status === 502 && /only the Owner can use an address on the local network \(localhost\)/.test(blocked.data.error) && ollama.requests.length === calls, `The uploader's Ollama on this computer must not be asked: ${blocked.status} ${JSON.stringify(blocked.data)}`);
        await asUploader('/api/ai/settings', { method: 'PUT', body: { providers: { ollama: { enabled: false } } } });
        // The rest asks as the Owner, whose Ollama is on this computer.
        draft.as = api;
        const modelsBefore = (await api('/api/models?limit=1000')).data;
        const count = d => (Array.isArray(d) ? d : d.models || []).length;
        const r = await draft({ name: '', description: '', file_names: JSON.stringify(['bin.stl', 'plate.gcode']) });
        assert(r.status === 200, `Draft suggestions failed (${r.status}): ${JSON.stringify(r.data)}`);
        assert(r.data.name === 'Draft Name' && r.data.description === 'A draft. Two sentences.' && r.data.used_picture === true && r.data.skipped === '', `Unexpected answer ${JSON.stringify(r.data)}`);
        assert(r.data.tags.some(t => t.name === 'gridfinity' && t.existing) && r.data.tags.some(t => t.name === 'draft tag' && !t.existing), `Existing tags keep their spelling: ${JSON.stringify(r.data.tags)}`);
        assert(r.data.category && r.data.category.name === 'Organizers' && r.data.category.existing, `Unexpected category ${JSON.stringify(r.data.category)}`);
        const sent = ollama.requests[ollama.requests.length - 1].body;
        assert(sent.messages[0].images.length === 1 && sent.messages[0].content.includes('Files: bin.stl, plate.gcode') && sent.messages[0].content.includes('"name"') && sent.messages[0].content.includes('"description"'), 'The picture, the file names and the asks for a name and description should be sent');
        const typed = await draft({ name: 'Typed', description: 'Already written', file_names: '[]' }, null);
        assert(typed.status === 200 && typed.data.description === null && typed.data.used_picture === false, `A typed description is not asked for, and no picture is fine: ${JSON.stringify(typed.data)}`);
        assert(!ollama.requests[ollama.requests.length - 1].body.messages[0].content.includes('"description"'), 'No description should be asked for');
        assert((await draft({ name: 'x', file_names: '[]' }, Buffer.from('not a picture'))).status === 400, 'A file that is not a picture is refused');
        assert((await draft({ name: '', file_names: '[]' }, null)).status === 400, 'Nothing to look at is refused');
        const anon = await fetch(`${server.baseUrl}/api/ai/suggest-draft`, { method: 'POST' });
        assert(anon.status === 401, `Asking without logging in should be 401, got ${anon.status}`);
        assert(count((await api('/api/models?limit=1000')).data) === count(modelsBefore), 'Nothing is made or stored by asking');
      } finally {
        answer = saved;
        await asUploader('/api/ai/settings', { method: 'PUT', body: { providers: { ollama: { enabled: false } } } });
      }
    });

    await check('AI: only those who may change a model can ask for, accept or read its suggestions', async () => {
      const id = await makeModel('AI Admin Only');
      for (const [method, url, body] of [['GET', `/api/ai/models/${id}/suggestions`], ['POST', `/api/ai/models/${id}/suggestions`], ['POST', `/api/ai/models/${id}/suggestions/accept`, { tag: 'x' }]]) {
        const r = await asUploader(url, { method, body });
        assert(r.status === 403, `${method} ${url} as another user should be 403, got ${r.status}`);
      }
      const st = await asUploader('/api/ai/status');
      assert(st.status === 200 && st.data.available === false && Object.keys(st.data).length === 3 && Array.isArray(st.data.providers) && st.data.providers.length === 0, `Status should only say whether this account's own AI is on, and which of its providers are ready: ${JSON.stringify(st.data)}`);
      const adminSt = await api('/api/ai/status');
      assert(adminSt.data.available === true && adminSt.data.providers.length > 0 && !JSON.stringify(adminSt.data).includes('gsk_'), `The admin's status shows their own providers: ${JSON.stringify(adminSt.data)}`);
    });

    await check('AI: one provider can be asked on its own, for a model and for a new model', async () => {
      await api('/api/ai/settings', { method: 'PUT', body: { order: ['groq', 'ollama', 'gemini', 'openrouter', 'claude'], providers: { ollama: { enabled: true, url: ollama.url, model: 'llava' }, groq: { enabled: true, api_key: 'gsk_ONLY_ONE_TEST_KEY_0000' } } } });
      const st = await api('/api/ai/status');
      assert(st.data.providers.map(p => p.id).join(',') === 'groq,ollama', `Ready providers, in order: ${JSON.stringify(st.data.providers)}`);
      const id = await makeModel('AI One Provider', [['part.stl', makeStl('ai-one')]]);
      const before = ollama.requests.length;
      const r = await api(`/api/ai/models/${id}/suggestions`, { method: 'POST', body: { provider: 'ollama' } });
      assert(r.status === 200 && r.data.provider === 'Ollama' && ollama.requests.length === before + 1, `Only Ollama should be asked, and not Groq first: ${r.status} ${JSON.stringify(r.data)}`);
      assert((await api(`/api/ai/models/${id}/suggestions`, { method: 'POST', body: { provider: 'nope' } })).status === 400, 'An unknown provider is refused');
      const off = await api(`/api/ai/models/${id}/suggestions`, { method: 'POST', body: { provider: 'gemini' } });
      assert(off.status === 409 && /Gemini is not turned on/.test(off.data.error), `A provider that is off is refused: ${off.status} ${JSON.stringify(off.data)}`);
      const form = new FormData();
      form.append('name', 'Draft one'); form.append('file_names', '[]'); form.append('provider', 'ollama');
      const d = await api('/api/ai/suggest-draft', { method: 'POST', body: form });
      assert(d.status === 200 && d.data.provider === 'Ollama', `A new model can ask one provider: ${d.status} ${JSON.stringify(d.data)}`);
      const form2 = new FormData();
      form2.append('name', 'Draft two'); form2.append('file_names', '[]'); form2.append('provider', 'openrouter');
      assert((await api('/api/ai/suggest-draft', { method: 'POST', body: form2 })).status === 409, 'A new model cannot ask a provider that is off');
      await api('/api/ai/settings', { method: 'PUT', body: { providers: { groq: { enabled: false, remove_key: true } } } });
    });

    await check('AI: when every provider fails, one message says why each failed, and no key is in it or in the logs', async () => {
      const dead = await closedPort();
      await api('/api/ai/settings', { method: 'PUT', body: { order: ['ollama', 'gemini', 'groq', 'openrouter', 'claude'], providers: { ollama: { url: `http://127.0.0.1:${dead}` }, groq: { enabled: true, api_key: SECRET } } } });
      // Groq would be called over the internet: this checks the message before any call, with no key.
      await api('/api/ai/settings', { method: 'PUT', body: { providers: { groq: { remove_key: true } } } });
      const id = await makeModel('AI Fail');
      const r = await api(`/api/ai/models/${id}/suggestions`, { method: 'POST' });
      assert(r.status === 502, `Expected 502, got ${r.status}`);
      assert(r.data.error === `No AI provider could suggest tags. Ollama: not running at 127.0.0.1:${dead}. Groq: no API key.`, `Unexpected message: ${r.data.error}`);
      const view = await api(`/api/ai/models/${id}/suggestions`);
      assert(view.data.status === 'failed' && view.data.error === r.data.error, 'The model page should show why it failed');
      assert(!server.logs().includes(SECRET), 'An API key was written to the server log');
      await api('/api/ai/settings', { method: 'PUT', body: { providers: { ollama: { url: ollama.url }, groq: { enabled: false } } } });
    });

    await check('AI: "Suggest tags for new uploads" keeps suggestions for new models once they have a picture, and never applies them', async () => {
      answer = { tags: ['auto tag'], category: 'Organizers' };
      const before = await makeModel('AI Before Setting', [['a.stl', makeStl('ai-before')], ['cover.png', TINY_PNG]]);
      assert((await api(`/api/ai/models/${before}/suggestions`)).data.status === null, 'With the setting off, a new model gets no suggestions');

      await api('/api/ai/settings', { method: 'PUT', body: { suggest_new_uploads: true } });
      const calls = ollama.requests.length;
      const withPic = await makeModel('AI With Picture', [['b.stl', makeStl('ai-with-pic')], ['cover.png', TINY_PNG]]);
      const ready = await waitFor(async () => { const v = await api(`/api/ai/models/${withPic}/suggestions`); return v.data.status === 'ready' && v.data; }, 'suggestions of the model with a picture');
      assert(ready.tags.map(t => t.name).join() === 'auto tag', `Unexpected suggestions ${JSON.stringify(ready)}`);
      const sent = ollama.requests[ollama.requests.length - 1].body;
      assert(ollama.requests.length === calls + 1 && Array.isArray(sent.messages[0].images) && sent.messages[0].images[0] === TINY_PNG.toString('base64'), 'The model\'s picture should be sent');
      const m = await api(`/api/models/${withPic}`);
      assert(!m.data.tags.some(t => t.name === 'auto tag') && m.data.category_name !== 'Organizers', 'Suggestions for a new upload must not be applied by themselves');

      // Only a 3D file: it waits for the picture the browser makes.
      const noPic = await makeModel('AI No Picture', [['c.stl', makeStl('ai-no-pic')]]);
      await new Promise(r => setTimeout(r, 300));
      assert((await api(`/api/ai/models/${noPic}/suggestions`)).data.status === 'waiting', 'A new model without a picture should wait for it');
      const form = new FormData();
      form.append('thumbnail', new Blob([TINY_PNG], { type: 'image/png' }), 'snap.png');
      const th = await api(`/api/models/${noPic}/thumbnail`, { method: 'POST', body: form });
      assert(th.status === 200, `Thumbnail upload failed: ${JSON.stringify(th.data)}`);
      await waitFor(async () => (await api(`/api/ai/models/${noPic}/suggestions`)).data.status === 'ready', 'suggestions after the picture');
      await api('/api/ai/settings', { method: 'PUT', body: { suggest_new_uploads: false, providers: { ollama: { enabled: false } } } });
    });

    await check('AI settings: a saved key is shown only masked, can be replaced and removed, and is never sent back in full', async () => {
      const SHORT = 'gsk_short1';
      let r = await api('/api/ai/settings', { method: 'PUT', body: { providers: { gemini: { api_key: SECRET }, groq: { api_key: SHORT } } } });
      assert(r.status === 200, `Saving keys failed: ${JSON.stringify(r.data)}`);
      const gem = () => r.data.providers.find(p => p.id === 'gemini');
      const grq = () => r.data.providers.find(p => p.id === 'groq');
      assert(gem().has_key && gem().key_hint === '\u2022'.repeat(8) + SECRET.slice(-4), `Expected the masked Gemini key, got ${gem().key_hint}`);
      assert(grq().has_key && grq().key_hint === '\u2022'.repeat(8), `A short key should show no characters, got ${grq().key_hint}`);
      r = await api('/api/ai/settings');
      assert(!JSON.stringify(r.data).includes(SECRET) && !JSON.stringify(r.data).includes(SHORT), 'A key was sent back');
      // An empty key field keeps the saved key.
      r = await api('/api/ai/settings', { method: 'PUT', body: { providers: { gemini: { api_key: '', enabled: false } } } });
      assert(gem().key_hint.endsWith(SECRET.slice(-4)), 'An empty key field should keep the saved key');
      r = await api('/api/ai/settings', { method: 'PUT', body: { providers: { gemini: { api_key: 'AIzaREPLACED_KEY_000000wxyz' } } } });
      assert(gem().key_hint.endsWith('wxyz'), `The key should be replaced, got ${gem().key_hint}`);
      r = await api('/api/ai/settings', { method: 'PUT', body: { providers: { gemini: { remove_key: true }, groq: { remove_key: true } } } });
      assert(!gem().has_key && !grq().has_key && gem().key_hint === undefined, `Keys should be removed: ${JSON.stringify(r.data)}`);
    });

    await check('AI settings: a text model is saved apart from the picture model, checked like it, shown back, and tried alone by a test with mode "text"', async () => {
      let r = await api('/api/ai/settings', { method: 'PUT', body: { providers: { ollama: { model: 'pic-model', text_model: 'text-model' } } } });
      assert(r.status === 200, `Saving a text model failed: ${JSON.stringify(r.data)}`);
      let ollamaCfg = r.data.providers.find(p => p.id === 'ollama');
      assert(ollamaCfg.model === 'pic-model' && ollamaCfg.text_model === 'text-model', `Both models should be saved: ${JSON.stringify(ollamaCfg)}`);
      assert((await api('/api/ai/settings', { method: 'PUT', body: { providers: { openrouter: { text_model: 'openai/gpt-4o' } } } })).status === 400, 'A text model that is not free on OpenRouter should be refused');
      assert((await api('/api/ai/settings', { method: 'PUT', body: { providers: { ollama: { text_model: 'bad name!' } } } })).status === 400, 'A wrong text model name should be refused');
      const calls = ollama.requests.length;
      r = await api('/api/ai/test', { method: 'POST', body: { only: 'ollama', mode: 'text', providers: { ollama: { enabled: false } } } });
      assert(r.data.ok === true, `The text test should work: ${JSON.stringify(r.data)}`);
      const sent = ollama.requests.slice(calls).find(q => q.url === '/api/chat').body;
      assert(sent.model === 'text-model' && sent.messages[0].images === undefined, `The text test should use the text model and send no picture: ${JSON.stringify({ model: sent.model, images: sent.messages[0].images })}`);
      r = await api('/api/ai/test', { method: 'POST', body: { only: 'ollama', providers: { ollama: { enabled: false } } } });
      const sent2 = ollama.requests.slice(-1)[0].body;
      assert(r.data.ok === true && sent2.model === 'pic-model' && Array.isArray(sent2.messages[0].images), 'The default test sends the picture to the picture model');
      assert((await api('/api/ai/settings', { method: 'PUT', body: { providers: { ollama: { model: '', text_model: '' } } } })).data.providers.find(p => p.id === 'ollama').text_model === '', 'An empty text model means the same as the picture model');
    });

    await check('AI settings: the model list route asks the provider, is for admins only, and saves nothing', async () => {
      const before = (await api('/api/ai/settings')).data;
      let r = await api('/api/ai/provider-models', { method: 'POST', body: { provider: 'ollama', url: ollama.url } });
      assert(r.status === 200 && r.data.ok === true && r.data.models.length === 1 && r.data.models[0].id === 'llava:latest', `Expected the mock's one model: ${JSON.stringify(r.data)}`);
      r = await api('/api/ai/provider-models', { method: 'POST', body: { provider: 'gemini' } });
      assert(r.status === 200 && r.data.ok === false && r.data.reason === 'no API key', `A provider without a key should say so: ${JSON.stringify(r.data)}`);
      r = await api('/api/ai/provider-models', { method: 'POST', body: { provider: 'paidai' } });
      assert(r.status === 400, `An unknown provider should be refused, got ${r.status}`);
      r = await api('/api/ai/provider-models', { method: 'POST', body: { provider: 'ollama', url: 'ftp://x' } });
      assert(r.status === 400, `A wrong address should be refused, got ${r.status}`);
      // An uploader lists with what they typed or their own saved settings, never the admin's key.
      const upList = await asUploader('/api/ai/provider-models', { method: 'POST', body: { provider: 'groq' } });
      assert(upList.status === 200 && upList.data.ok === false && upList.data.reason === 'no API key', `An uploader must not list with the admin's key: ${upList.status} ${JSON.stringify(upList.data)}`);
      assert((await fetch(`${server.baseUrl}/api/ai/provider-models`, { method: 'POST' })).status === 401, 'A guest must not list models');
      assert(JSON.stringify((await api('/api/ai/settings')).data) === JSON.stringify(before), 'Listing models should not save anything');
    });

    await check('AI settings: Test tries the form\'s values without saving them, sends nothing from the library, and gives one message for every provider', async () => {
      const dead = await closedPort();
      const before = (await api('/api/ai/settings')).data;
      const calls = ollama.requests.length;
      let r = await api('/api/ai/test', { method: 'POST', body: { only: 'ollama', providers: { ollama: { enabled: false, url: ollama.url, model: 'llava-test' } } } });
      assert(r.status === 200 && r.data.ok === true && r.data.label === 'Ollama' && r.data.tags.length > 0, `Ollama test should work: ${JSON.stringify(r.data)}`);
      assert(ollama.requests.length === calls + 1, 'The test should ask Ollama once');
      const sent = ollama.requests[ollama.requests.length - 1].body;
      assert(sent.model === 'llava-test' && sent.messages[0].content.includes('Test cube'), 'The test should use the model in the form and the made-up name');
      assert(!/AI Bin|AI Fail|gridfinity|Organizers/.test(sent.messages[0].content), 'The test should send nothing from the library');
      assert(Array.isArray(sent.messages[0].images) && sent.messages[0].images[0] === fs.readFileSync(path.join(__dirname, '..', 'public', 'img', 'logo-icon-64.png')).toString('base64'), 'The test should send the LayerLoft logo');
      const after = (await api('/api/ai/settings')).data;
      assert(JSON.stringify(after) === JSON.stringify(before), `Testing should not save anything: ${JSON.stringify(after)}`);

      r = await api('/api/ai/test', { method: 'POST', body: { only: 'ollama', providers: { ollama: { url: `http://127.0.0.1:${dead}` } } } });
      assert(r.status === 200 && r.data.ok === false && r.data.failures.length === 1 && r.data.failures[0].reason === `not running at 127.0.0.1:${dead}`, `Expected Ollama to fail: ${JSON.stringify(r.data)}`);

      // Every provider in the form's order; Groq has no key, so nothing goes over the internet.
      r = await api('/api/ai/test', { method: 'POST', body: { order: ['groq', 'ollama', 'gemini', 'openrouter', 'claude'], providers: { groq: { enabled: true }, ollama: { enabled: true, url: `http://127.0.0.1:${dead}` }, gemini: { enabled: false }, openrouter: { enabled: false } } } });
      assert(r.data.ok === false && r.data.message === `No AI provider could suggest tags. Groq: no API key. Ollama: not running at 127.0.0.1:${dead}.`, `Unexpected combined message: ${r.data.message}`);
      r = await api('/api/ai/test', { method: 'POST', body: { order: ['groq', 'ollama'], providers: { groq: { enabled: true }, ollama: { enabled: true, url: ollama.url } } } });
      assert(r.data.ok === true && r.data.label === 'Ollama' && r.data.message === 'Groq: no API key.', `Ollama should answer after Groq fails: ${JSON.stringify(r.data)}`);
      r = await api('/api/ai/test', { method: 'POST', body: { providers: { ollama: { enabled: false }, gemini: { enabled: false }, groq: { enabled: false }, openrouter: { enabled: false } } } });
      assert(r.data.ok === false && /No AI provider of yours is turned on/.test(r.data.message), `Expected "none turned on": ${JSON.stringify(r.data)}`);

      for (const [body, re] of [[{ only: 'paidai' }, /Unknown/], [{ only: 'openrouter', providers: { openrouter: { model: 'openai/gpt-4o' } } }, /free models/], [{ only: 'groq', providers: { groq: { api_key: 'two words' } } }, /API key/]]) {
        const bad = await api('/api/ai/test', { method: 'POST', body });
        assert(bad.status === 400 && re.test(bad.data.error), `Expected 400 ${re} for ${JSON.stringify(body)}, got ${bad.status} ${JSON.stringify(bad.data)}`);
      }
      // An uploader's test uses their own settings: their Ollama has no address of the admin's.
      const upTest = await asUploader('/api/ai/test', { method: 'POST', body: { only: 'groq' } });
      assert(upTest.status === 200 && upTest.data.ok === false && /no API key/.test(upTest.data.message), `An uploader's test must not use the admin's providers: ${JSON.stringify(upTest.data)}`);
      assert(ollama.requests.length === calls + 2, 'Only the two working Ollama tests should reach Ollama');
    });

    await check('AI settings: keys stay out of the logs, the backup a non-admin can get, and meta.json', async () => {
      await api('/api/ai/settings', { method: 'PUT', body: { providers: { gemini: { api_key: SECRET } } } });
      const dead = await closedPort();
      await api('/api/ai/test', { method: 'POST', body: { providers: { ollama: { enabled: true, url: `http://127.0.0.1:${dead}` } } } });
      const id = await makeModel('AI Meta', [['m.stl', makeStl('ai-meta')]]);
      const logs = await api('/api/system/logs');
      assert(logs.status === 200 && !JSON.stringify(logs.data).includes(SECRET), 'An API key is in the system logs');
      assert(!server.logs().includes(SECRET), 'An API key was written to the server log');
      const backup = await asUploader('/api/system/backup');
      assert(backup.status === 403, `A non-admin should not download the backup, got ${backup.status}`);
      const meta = await api(`/api/store/models/${id}/meta`);
      assert(meta.status === 200, `Could not read meta.json (${meta.status}): ${JSON.stringify(meta.data)}`);
      const metaText = JSON.stringify(meta.data);
      assert(!metaText.includes(SECRET) && !/ai_|api_key/i.test(metaText), `meta.json holds AI settings: ${metaText}`);
      await api('/api/ai/settings', { method: 'PUT', body: { providers: { gemini: { remove_key: true } } } });
    });

  } catch (e) {
    fail('AI: server tests', e);
  } finally {
    await server.stop();
    await ollama.close();
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {}
  }
}

// ─── BACKUP & DATA PROTECTION (#54, #55, #56) ───────────────────────────────

async function runBackupTests() {
  console.log('\n\x1b[1m[Backup] Info export and import, saved and scheduled backups\x1b[0m');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-backup-'));
  const dataDir = path.join(tmpRoot, 'data');
  const libDir = path.join(tmpRoot, 'library');
  const elsewhere = path.join(tmpRoot, 'other-drive', 'layerloft-backups');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(libDir, { recursive: true });
  let server = await startTestServer({ dataDir, libDir, extraEnv: { LAYERLOFT_TEST_BACKUP_TICK_MS: '400' } });
  try {
    assert(server.ready, `Server did not start. Logs:\n${server.logs()}`);
    const reg = await fetch(`${server.baseUrl}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'bk_admin', email: 'bk@test.local', password: 'Password123!' }) });
    assert(reg.status === 201 || reg.status === 200, `Register failed (${reg.status})`);
    let admin = await loginSession(server.baseUrl, 'bk_admin', 'Password123!');
    const api = (endpoint, opts) => sessionFetch(server.baseUrl, admin, endpoint, opts);
    await api('/api/settings/system', { method: 'POST', body: { open_registration: 'true' } });
    await fetch(`${server.baseUrl}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'bk_uploader', email: 'bkup@test.local', password: 'Password123!' }) });
    const uploader = await loginSession(server.baseUrl, 'bk_uploader', 'Password123!');
    const asUploader = (endpoint, opts) => sessionFetch(server.baseUrl, uploader, endpoint, opts);
    const importInfo = (info, mode, apply) => {
      const form = new FormData();
      form.append('mode', mode);
      form.append('apply', apply ? 'true' : 'false');
      form.append('info', new Blob([typeof info === 'string' ? info : JSON.stringify(info)], { type: 'application/json' }), 'info.json');
      return api('/api/system/info-import', { method: 'POST', body: form });
    };
    const model = async id => (await api(`/api/models/${id}`)).data;
    const tagNames = m => m.tags.map(t => t.name).sort().join('|');

    // A library to export: a model with a file, one without, a category, tags,
    // a material, a normal and a smart collection, custom fields and a print.
    const cat = (await api('/api/categories', { method: 'POST', body: { name: 'Bins', color: '#ff0000' } })).data;
    const mat = (await api('/api/materials', { method: 'POST', body: { name: 'Glow PLA' } })).data;
    const a = (await api('/api/models', { method: 'POST', body: { name: 'Gridfinity Bin', description: 'Original description' } })).data;
    const form = new FormData();
    form.append('files', new Blob([makeStl('backup-bin')]), 'bin.stl');
    const up = await api(`/api/models/${a.id}/files`, { method: 'POST', body: form });
    assert(up.status === 201, `Upload failed (${up.status}): ${JSON.stringify(up.data)}`);
    const b = (await api('/api/models', { method: 'POST', body: { name: 'Cable Clip', description: '' } })).data;
    await api(`/api/models/${a.id}`, { method: 'PUT', body: { category_id: cat.id, tags: ['gridfinity', 'storage'], creator: 'Zack', custom_meta: { Nozzle: '0.4' } } });
    await api(`/api/models/${a.id}/prints`, { method: 'POST', body: { material_id: mat.id, successful: true, notes: 'First print', printed_at: '2026-12-01T10:00:00.000Z' } });
    const shelf = (await api('/api/projects', { method: 'POST', body: { name: 'Shelf', description: 'On the shelf' } })).data;
    await api(`/api/models/${a.id}/projects`, { method: 'PUT', body: { project_ids: [shelf.id] } });
    const gridTag = (await model(a.id)).tags.find(t => t.name === 'gridfinity');
    const smart = await api('/api/projects', { method: 'POST', body: { name: 'All Gridfinity', smart_rules: { rules: [{ field: 'tag', op: 'is', value: gridTag.id }] } } });
    assert(smart.status === 201, `Smart collection not made: ${JSON.stringify(smart.data)}`);

    let exported;
    await check('Info export: an admin downloads a readable JSON file with the library\'s organizing info', async () => {
      const r = await api('/api/system/info-export', { raw: true });
      assert(r.status === 200, `Export failed (${r.status})`);
      assert(/attachment; filename="layerloft-info-\d{4}-\d{2}-\d{2}\.json"/.test(r.headers.get('content-disposition') || ''), `Unexpected download name: ${r.headers.get('content-disposition')}`);
      exported = JSON.parse(r.data.toString('utf8'));
      assert(exported.format === 'layerloft-info' && exported.version === 1, `Unexpected format ${exported.format} ${exported.version}`);
      assert(exported.categories.some(c => c.name === 'Bins' && c.color === '#ff0000'), 'The category and its color should be exported');
      assert(exported.tags.includes('gridfinity') && exported.materials.some(m => m.name === 'Glow PLA'), 'Tags and materials should be exported');
      assert(exported.customFields.includes('Nozzle'), `The custom field names should be listed: ${JSON.stringify(exported.customFields)}`);
      const ea = exported.models.find(m => m.name === 'Gridfinity Bin');
      assert(ea && /^[0-9a-f]{64}$/.test(ea.hash), 'A stored model should be exported with its hash');
      assert(ea.category === 'Bins' && ea.tags.slice().sort().join('|') === 'gridfinity|storage' && ea.collections.includes('Shelf') && ea.creator === 'Zack', `Model info not exported: ${JSON.stringify(ea)}`);
      assert(ea.customFields.Nozzle === '0.4' && ea.printHistory.length === 1 && ea.printHistory[0].material === 'Glow PLA' && ea.printHistory[0].notes === 'First print', `Custom fields or prints not exported: ${JSON.stringify(ea)}`);
      assert(!ea.collections.includes('All Gridfinity'), 'A smart collection fills itself, so it is not exported as a model\'s collection');
      const sc = exported.collections.find(c => c.name === 'All Gridfinity');
      assert(sc && sc.smartRules && sc.smartRules.rules[0].valueName === 'gridfinity', `Smart rules should carry the tag name: ${JSON.stringify(sc)}`);
      assert(!JSON.stringify(exported).includes('Password123') && !/password|api_key|smtp/i.test(JSON.stringify(exported)), 'The export should hold no passwords or settings');
      assert((await asUploader('/api/system/info-export')).status === 403, 'A non-admin should not export the info');
    });

    await check('Info import: the preview changes nothing, merge only adds, and a backup is saved first', async () => {
      // Change the library after the export: new text, a tag less, out of the shelf, one more tag.
      await api(`/api/models/${a.id}`, { method: 'PUT', body: { description: 'Changed since', tags: ['gridfinity', 'extra'] } });
      await api(`/api/models/${a.id}/projects`, { method: 'PUT', body: { project_ids: [] } });
      const file = JSON.parse(JSON.stringify(exported));
      file.models.find(m => m.name === 'Cable Clip').description = 'Clips a cable';
      file.models.push({ hash: 'f'.repeat(64), name: 'Not Here', tags: ['ghost'] });
      file.tags.push('brand new tag');

      const preview = await importInfo(file, 'merge', false);
      assert(preview.status === 200 && preview.data.applied === false, `Preview failed (${preview.status}): ${JSON.stringify(preview.data)}`);
      const s = preview.data.summary;
      assert(s.matched === 2 && s.notFound === 1 && s.notFoundNames.includes('Not Here'), `Unexpected matching: ${JSON.stringify(s)}`);
      assert(s.willChange === 2 && s.newTags.includes('brand new tag'), `Unexpected preview: ${JSON.stringify(s)}`);
      let ma = await model(a.id);
      assert(ma.description === 'Changed since' && tagNames(ma) === 'extra|gridfinity' && ma.projects.length === 0, 'The preview changed the library');
      assert(!(await api('/api/tags')).data.some(t => t.name === 'brand new tag'), 'The preview added a tag');

      const done = await importInfo(file, 'merge', true);
      assert(done.status === 200 && done.data.applied === true, `Merge failed (${done.status}): ${JSON.stringify(done.data)}`);
      assert(/^layerloft-before-import-.*\.zip$/.test(done.data.backup || ''), `Expected a before-import backup, got ${done.data.backup}`);
      ma = await model(a.id);
      assert(ma.description === 'Changed since', 'Merge should not overwrite a filled-in description');
      assert(tagNames(ma) === 'extra|gridfinity|storage', `Merge should add the missing tag and keep the new one: ${tagNames(ma)}`);
      assert(ma.projects.some(p => p.name === 'Shelf'), 'Merge should put the model back in its collection');
      assert(ma.prints.length === 1, `Prints already there should not be added twice, got ${ma.prints.length}`);
      assert((await model(b.id)).description === 'Clips a cable', 'Merge should fill in an empty description (model matched by name)');
      assert((await api('/api/tags')).data.some(t => t.name === 'brand new tag') && !(await api('/api/tags')).data.some(t => t.name === 'ghost'), 'New tags in the file are added, but not those of models not found');
      const list = await api('/api/system/backups');
      assert(list.data.backups.some(x => x.name === done.data.backup && x.kind === 'before-import' && x.infoFile), `The before-import backup should be listed with its info file: ${JSON.stringify(list.data.backups)}`);
    });

    await check('Info import: replace sets the models in the file to what it says, and prints are still only added', async () => {
      const file = JSON.parse(JSON.stringify(exported));
      file.models.find(m => m.name === 'Gridfinity Bin').printHistory.push({ printedAt: '2026-12-02T10:00:00.000Z', material: 'Glow PLA', successful: false, notes: 'Warped' });
      const done = await importInfo(file, 'replace', true);
      assert(done.status === 200 && done.data.applied === true && done.data.mode === 'replace', `Replace failed: ${JSON.stringify(done.data)}`);
      const ma = await model(a.id);
      assert(ma.description === 'Original description' && tagNames(ma) === 'gridfinity|storage', `Replace should set the text and tags: ${ma.description} ${tagNames(ma)}`);
      assert(ma.prints.length === 2 && ma.prints.some(p => p.notes === 'Warped' && !p.successful), `Replace should add the new print and keep the old one: ${JSON.stringify(ma.prints)}`);
      assert(ma.name === 'Gridfinity Bin', 'An import never renames a model');
    });

    await check('Info import: a file that is not an info export, a bad mode and a non-admin are refused', async () => {
      let r = await importInfo('not json at all', 'merge', false);
      assert(r.status === 400, `Expected 400 for a non-JSON file, got ${r.status}`);
      r = await importInfo({ hello: 'world' }, 'merge', false);
      assert(r.status === 400, `Expected 400 for JSON that is not an info export, got ${r.status}`);
      r = await importInfo(exported, 'wipe', true);
      assert(r.status === 400, `Expected 400 for an unknown mode, got ${r.status}`);
      const f = new FormData();
      f.append('info', new Blob([JSON.stringify(exported)]), 'info.json');
      assert((await asUploader('/api/system/info-import', { method: 'POST', body: f })).status === 403, 'A non-admin should not import info');
    });

    await check('Saved backups: defaults, the settings are checked, and only an admin may use them', async () => {
      const r = await api('/api/system/backups');
      const s = r.data.settings;
      assert(r.status === 200 && s.enabled === false && s.hours === 24 && s.keep === 7, `Unexpected defaults ${JSON.stringify(s)}`);
      assert(s.folderInUse === path.join(dataDir, 'backups'), `The default folder should be data/backups, got ${s.folderInUse}`);
      const bad = [
        [{ enabled: true, hours: 5, keep: 7, folder: '' }, /How often/],
        [{ enabled: true, hours: 24, keep: 0, folder: '' }, /to keep/],
        [{ enabled: true, hours: 24, keep: 7, folder: 'relative/path' }, /full path/],
        [{ enabled: true, hours: 24, keep: 7, folder: path.join(dataDir, 'store', 'backups') }, /store/],
        [{ enabled: true, hours: 24, keep: 7, folder: path.join(dataDir, 'uploads', 'x') }, /uploads/]
      ];
      for (const [body, re] of bad) {
        const res = await api('/api/system/backups/settings', { method: 'PUT', body });
        assert(res.status === 400 && re.test(res.data.error), `Expected 400 ${re} for ${JSON.stringify(body)}, got ${res.status} ${JSON.stringify(res.data)}`);
      }
      // The general settings route can't change the backup settings around the checks.
      await api('/api/settings/system', { method: 'POST', body: { backup_folder: '/', backup_schedule_enabled: 'true' } });
      assert((await api('/api/system/backups')).data.settings.enabled === false, 'POST /api/settings/system should not change the backup settings');
      for (const [method, url] of [['GET', '/api/system/backups'], ['POST', '/api/system/backups'], ['PUT', '/api/system/backups/settings']]) {
        assert((await asUploader(url, { method, body: method === 'GET' ? null : {} })).status === 403, `A non-admin should get 403 for ${method} ${url}`);
      }
    });

    await check('Scheduled backups: the schedule saves a backup by itself in the folder chosen', async () => {
      const before = (await api('/api/system/backups')).data.backups.filter(x => x.kind === 'backup').length;
      let r = await api('/api/system/backups/settings', { method: 'PUT', body: { enabled: true, hours: 6, keep: 5, folder: elsewhere } });
      assert(r.status === 200 && r.data.settings.enabled === true, `Could not turn the schedule on: ${JSON.stringify(r.data)}`);
      const start = Date.now();
      let list;
      while (Date.now() - start < 8000) {
        list = (await api('/api/system/backups')).data;
        if (list.backups.filter(x => x.kind === 'backup').length > before) break;
        await new Promise(res => setTimeout(res, 200));
      }
      assert(list.backups.filter(x => x.kind === 'backup').length > before, `No scheduled backup was saved: ${JSON.stringify(list.settings)}\n${server.logs().slice(-2000)}`);
      assert(list.settings.lastAt && list.settings.lastFile, `The scheduled backup should be recorded: ${JSON.stringify(list.settings)}`);
      r = await api('/api/system/backups/settings', { method: 'PUT', body: { enabled: false, hours: 6, keep: 2, folder: elsewhere } });
      assert(r.status === 200 && r.data.settings.enabled === false, 'Could not turn the schedule off again');
    });

    let kept;
    await check('Saved backups: Back Up Now saves a ZIP with its info file, and only LayerLoft\'s own older backups are deleted', async () => {
      fs.mkdirSync(elsewhere, { recursive: true });
      fs.writeFileSync(path.join(elsewhere, 'my-notes.txt'), 'not LayerLoft\'s');
      fs.writeFileSync(path.join(elsewhere, 'layerloft-backup-old.zip'), 'a name LayerLoft did not give');
      let r = await api('/api/system/backups/settings', { method: 'PUT', body: { enabled: false, hours: 24, keep: 2, folder: elsewhere } });
      assert(r.status === 200 && r.data.settings.folderInUse === elsewhere, `Could not set the folder: ${JSON.stringify(r.data)}`);
      for (let i = 0; i < 3; i++) {
        r = await api('/api/system/backups', { method: 'POST' });
        assert(r.status === 200 && r.data.backup && /^layerloft-backup-/.test(r.data.backup.name), `Back Up Now failed (${r.status}): ${JSON.stringify(r.data)}`);
        await new Promise(res => setTimeout(res, 20));
      }
      const list = (await api('/api/system/backups')).data;
      const own = list.backups.filter(x => x.kind === 'backup');
      assert(own.length === 2, `Expected 2 kept backups, got ${own.length}: ${JSON.stringify(list.backups)}`);
      assert(list.settings.lastFile === own[0].name && list.settings.lastAt, 'The last backup should be recorded');
      const names = fs.readdirSync(elsewhere);
      assert(names.includes('my-notes.txt') && names.includes('layerloft-backup-old.zip'), `Other files in the folder were deleted: ${names}`);
      assert(names.filter(n => n.endsWith('-info.json')).length === 2, `Each kept backup should have its info file, and removed ones lose theirs: ${names}`);
      kept = own[0].name;
      const zip = await api(`/api/system/backups/${encodeURIComponent(kept)}`, { raw: true });
      assert(zip.status === 200 && zip.data.slice(0, 2).toString() === 'PK', `The saved backup should download as a ZIP (${zip.status})`);
      const AdmZip = require('adm-zip');
      assert(new AdmZip(zip.data).getEntry('layerloft.db'), 'The saved backup should hold the database');
      const info = await api(`/api/system/backups/${encodeURIComponent(own[0].infoFile)}`, { raw: true });
      assert(info.status === 200 && JSON.parse(info.data.toString()).format === 'layerloft-info', 'The info file should download beside the backup');
      for (const name of ['my-notes.txt', 'layerloft-backup-old.zip', '..%2F..%2Fdata%2Flayerloft.db', '%2Fetc%2Fpasswd']) {
        assert((await api(`/api/system/backups/${name}`, { raw: true })).status === 404, `${name} should not be downloadable`);
        assert((await api(`/api/system/backups/${name}`, { method: 'DELETE' })).status === 404, `${name} should not be deletable`);
      }
      assert((await asUploader(`/api/system/backups/${encodeURIComponent(kept)}`)).status === 403, 'A non-admin should not download a saved backup');
    });

    await check('Saved backups: one restores from the list, keeping the backup settings, and Delete removes it with its info file', async () => {
      const later = (await api('/api/models', { method: 'POST', body: { name: 'Made After The Backup' } })).data;
      await api('/api/system/backups/settings', { method: 'PUT', body: { enabled: false, hours: 12, keep: 3, folder: elsewhere } });
      const r = await api(`/api/system/backups/${encodeURIComponent(kept)}/restore`, { method: 'POST', body: { mode: 'databaseOnly' } });
      assert(r.status === 200 && r.data.success, `Restore failed (${r.status}): ${JSON.stringify(r.data)}`);
      admin = await loginSession(server.baseUrl, 'bk_admin', 'Password123!');
      assert((await api(`/api/models/${later.id}`)).status === 404, 'A model made after the backup should be gone after the restore');
      const after = (await api('/api/system/backups')).data.settings;
      assert(after.hours === 12 && after.keep === 3 && after.folderInUse === elsewhere && after.lastFile, `A restore should keep the backup settings in use: ${JSON.stringify(after)}`);
      assert((await api(`/api/system/backups/${encodeURIComponent(kept)}/restore`, { method: 'POST', body: { mode: 'wholeStore' } })).status === 400, 'An unknown restore mode should be refused');
      const del = await api(`/api/system/backups/${encodeURIComponent(kept)}`, { method: 'DELETE' });
      assert(del.status === 200, `Delete failed (${del.status})`);
      const names = fs.readdirSync(elsewhere);
      assert(!names.includes(kept) && !names.includes(kept.replace(/\.zip$/, '-info.json')) && names.includes('my-notes.txt'), `Delete should remove only the backup and its info file: ${names}`);
    });

    await check('Saved backups: a failed backup is recorded and logged', async () => {
      let r;
      // A folder that can't be made (a file is in the way) gives a clear error, kept for the tab to show.
      const blocked = path.join(tmpRoot, 'a-file');
      fs.writeFileSync(blocked, 'x');
      await api('/api/system/backups/settings', { method: 'PUT', body: { enabled: false, hours: 6, keep: 5, folder: path.join(blocked, 'backups') } });
      r = await api('/api/system/backups', { method: 'POST' });
      assert(r.status === 500 && /could not be saved/.test(r.data.error), `Expected the backup to fail: ${r.status} ${JSON.stringify(r.data)}`);
      const s = (await api('/api/system/backups')).data.settings;
      assert(s.lastError && s.lastErrorAt, `The failure should be recorded: ${JSON.stringify(s)}`);
      const logs = await api('/api/system/logs');
      assert(logs.data.some(l => /Backup failed/.test(l.message)), 'The failure should be in the system logs');
    });
  } catch (e) {
    fail('Backup: server tests', e);
  } finally {
    await server.stop();
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {}
  }
}

// ─── RESET TO STOCK ─────────────────────────────────────────────────────────

async function runResetToStockTests() {
  console.log('\n\x1b[1m[Reset] Reset LayerLoft to stock, keeping only the Owner\x1b[0m');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-reset-'));
  const dataDir = path.join(tmpRoot, 'data');
  const libDir = path.join(tmpRoot, 'library');
  const usbDir = path.join(tmpRoot, 'usb');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(libDir, { recursive: true });
  fs.writeFileSync(path.join(libDir, 'old-gyroidvault-model.stl'), makeStl('old-library'));
  fs.mkdirSync(path.join(usbDir, 'Robot Arm'), { recursive: true });
  fs.writeFileSync(path.join(usbDir, 'Robot Arm', 'arm.stl'), makeStl('reset-arm', 2));
  fs.writeFileSync(path.join(usbDir, 'reset_vase.stl'), makeStl('reset-vase', 3));
  const storeDir = path.join(dataDir, 'store');
  const uploadsDir = path.join(dataDir, 'uploads');
  const backupsDir = path.join(dataDir, 'backups');
  const dbFile = path.join(dataDir, 'layerloft.db');
  const register = (base, username, email) => fetch(`${base}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, email, password: 'Password123!' }) });
  const listDir = d => { try { return fs.readdirSync(d); } catch (e) { return []; } };
  let server = await startTestServer({ dataDir, libDir });
  try {
    assert(server.ready, `Server did not start. Logs:\n${server.logs()}`);
    const base = server.baseUrl;
    assert([200, 201].includes((await register(base, 'rs_master', 'rsmaster@test.local')).status), 'Registering the Owner failed');
    let master = await loginSession(base, 'rs_master', 'Password123!');
    const api = (endpoint, opts) => sessionFetch(base, master, endpoint, opts);
    await api('/api/settings/system', { method: 'POST', body: { open_registration: 'true' } });
    await register(base, 'rs_second_admin', 'rsadmin@test.local');
    await register(base, 'rs_uploader', 'rsup@test.local');
    const users = (await api('/api/users')).data;
    const secondId = users.find(u => u.username === 'rs_second_admin').id;
    assert((await api(`/api/users/${secondId}/role`, { method: 'PUT', body: { role: 'admin' } })).status === 200, 'Making a second admin failed');
    const secondAdmin = await loginSession(base, 'rs_second_admin', 'Password123!');
    const uploader = await loginSession(base, 'rs_uploader', 'Password123!');
    const masterKey = (await api('/api/auth/api-key', { method: 'POST' })).data.api_key;
    assert(masterKey, 'No API key was made');

    // A library full of test data: an upload, a folder import, organizing info,
    // settings, a printer, Thingiverse settings and a saved backup.
    const cat = (await api('/api/categories', { method: 'POST', body: { name: 'ResetCategory', color: '#ff0000' } })).data;
    await api('/api/materials', { method: 'POST', body: { name: 'ResetMaterial' } });
    const model = (await api('/api/models', { method: 'POST', body: { name: 'ResetTestModel', description: 'Residual description' } })).data;
    const form = new FormData();
    form.append('files', new Blob([makeStl('reset-upload')]), 'reset-upload.stl');
    assert((await api(`/api/models/${model.id}/files`, { method: 'POST', body: form })).status === 201, 'Upload failed');
    await api(`/api/models/${model.id}`, { method: 'PUT', body: { category_id: cat.id, tags: ['resettag'], custom_meta: { ResetField: 'x' } } });
    const coll = (await api('/api/projects', { method: 'POST', body: { name: 'ResetCollection' } })).data;
    await api(`/api/models/${model.id}/projects`, { method: 'PUT', body: { project_ids: [coll.id] } });
    await api(`/api/models/${model.id}/prints`, { method: 'POST', body: { successful: true, notes: 'Residual print note' } });
    await api('/api/settings/system', { method: 'POST', body: { printers: JSON.stringify([{ id: 'p1', name: 'ResetPrinter', bed: { x: 200, y: 200, z: 200 } }]), default_theme: 'light' } });
    await api('/api/model-sites/settings', { method: 'POST', body: { thingiverse_enabled: true, thingiverse_token: 'reset-test-token-123' } });
    const usbBefore = snapshotTree(usbDir);
    const libBefore = snapshotTree(libDir);
    const started = await api('/api/store/import-folder', { method: 'POST', body: { path: usbDir } });
    assert(started.status === 202, `Folder import did not start: ${started.status} ${JSON.stringify(started.data)}`);
    for (let i = 0; i < 100; i++) {
      if (!(await api('/api/store/import-folder/status')).data.running) break;
      await new Promise(r => setTimeout(r, 100));
    }
    const saved = await api('/api/system/backups', { method: 'POST' });
    assert(saved.status === 200 || saved.status === 201, `Saving a backup failed: ${saved.status} ${JSON.stringify(saved.data)}`);
    fs.writeFileSync(path.join(backupsDir, 'my-own-notes.txt'), 'not a LayerLoft backup');
    fs.writeFileSync(path.join(dataDir, 'layerloft.db.bak'), 'old safety copy');
    fs.writeFileSync(path.join(uploadsDir, 'reset-cover.png'), 'png');
    const modelsBefore = (await api('/api/models?limit=100')).data;
    const countBefore = (modelsBefore.models || modelsBefore).length;
    assert(countBefore >= 3, `Expected the test library to have models, got ${countBefore}`);
    assert(listDir(storeDir).length > 0, 'The store should hold the test models');
    const sortingRules = path.join(dataDir, 'sorting-rules.json');
    assert(fs.existsSync(sortingRules), 'The sorting rules file should exist after an import');
    const rulesBefore = fs.readFileSync(sortingRules, 'utf8');
    const reset = (session, body) => sessionFetch(base, session, '/api/system/reset-to-stock', { method: 'POST', body });
    await new Promise(r => setTimeout(r, 1500));
    assert(fs.readFileSync(dbFile).includes(Buffer.from('ResetTestModel')), 'The database file should hold the test model before the reset');

    await check('Reset to stock: only the Owner may reset, with RESET and the right password', async () => {
      let r = await fetch(`${base}/api/system/reset-to-stock`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: 'RESET', password: 'Password123!' }) });
      assert(r.status === 401, `Not logged in should be 401, got ${r.status}`);
      r = await reset(secondAdmin, { confirm: 'RESET', password: 'Password123!' });
      assert(r.status === 403 && /only the Owner/i.test(r.data.error), `Another admin should be refused: ${r.status} ${JSON.stringify(r.data)}`);
      r = await reset(uploader, { confirm: 'RESET', password: 'Password123!' });
      assert(r.status === 403, `An uploader should be refused, got ${r.status}`);
      r = await reset(master, { confirm: 'reset', password: 'Password123!' });
      assert(r.status === 400 && /RESET/.test(r.data.error), `Without the word RESET it should be refused: ${r.status} ${JSON.stringify(r.data)}`);
      r = await reset(master, { confirm: 'RESET' });
      assert(r.status === 400, `Without a password it should be refused, got ${r.status}`);
      r = await reset(master, { confirm: 'RESET', password: 'WrongPassword1' });
      assert(r.status === 403 && /password/i.test(r.data.error), `A wrong password should be refused: ${r.status} ${JSON.stringify(r.data)}`);
      const after = (await api('/api/models?limit=100')).data;
      assert((after.models || after).length === countBefore, 'A refused reset changed the library');
      assert(listDir(storeDir).length > 0, 'A refused reset changed the store');
    });

    let result;
    await check('Reset to stock: everything but the Owner is gone, and own folders are untouched', async () => {
      const r = await reset(master, { confirm: 'RESET', password: 'Password123!' });
      assert(r.status === 200 && r.data.success, `Reset failed: ${r.status} ${JSON.stringify(r.data)}`);
      result = r.data;
      assert(result.modelsRemoved === countBefore && result.errors.length === 0, `Unexpected result: ${JSON.stringify(result)}`);
      assert(/pv_token=;/.test(r.headers.get('set-cookie') || ''), 'The reset should log the browser out');
      // Every login and API key made before the reset stops working.
      assert((await api('/api/auth/me')).status === 401, 'The old login should stop working');
      assert((await sessionFetch(base, secondAdmin, '/api/auth/me')).status === 401, 'Another account\'s login should stop working');
      const byKey = await fetch(`${base}/api/auth/me`, { headers: { Authorization: `Bearer ${masterKey}` } });
      assert(byKey.status === 401, `The Owner's old API key should stop working, got ${byKey.status}`);
      // The Owner logs in again with the same password.
      master = await loginSession(base, 'rs_master', 'Password123!');
      const me = (await api('/api/auth/me')).data;
      assert(me.id === 1 && me.role === 'owner' && me.username === 'rs_master' && me.email === 'rsmaster@test.local', `The Owner was not kept: ${JSON.stringify(me)}`);
      assert(!(await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'rs_second_admin', password: 'Password123!' }) })).ok, 'Other accounts should be gone');
      const list = (await api('/api/users')).data;
      assert(list.length === 1 && list[0].id === 1, `Only the Owner should be left: ${JSON.stringify(list)}`);
      const models = (await api('/api/models?limit=100')).data;
      assert((models.models || models).length === 0, 'No models should be left');
      assert((await api('/api/categories')).data.length === 0 && (await api('/api/tags')).data.length === 0, 'Categories and tags should be gone');
      assert((await api('/api/projects')).data.length === 0, 'Collections should be gone');
      const mats = (await api('/api/materials')).data.map(m => m.name).sort().join('|');
      assert(mats === 'ABS|ASA|PETG|PLA|TPU', `Only the stock materials should be left: ${mats}`);
      const pub = (await fetch(`${base}/api/system/public-config`).then(x => x.json()));
      assert(pub.default_theme === 'glass' && pub.open_registration === false, `Settings should be back to stock: ${JSON.stringify(pub)}`);
      assert((await api('/api/printers')).data.length === 0, 'The printers should be gone');
      assert((await api('/api/model-sites/settings')).data.thingiverse_token_set === false, 'The Thingiverse token should be gone');
      // Files: the store and uploads are empty, own folders unchanged, sorting rules and backups kept.
      assert(fs.existsSync(storeDir) && listDir(storeDir).length === 0, `The store should be empty: ${listDir(storeDir).join(', ')}`);
      assert(listDir(uploadsDir).length === 0, `Uploads should be empty: ${listDir(uploadsDir).join(', ')}`);
      assert(JSON.stringify(snapshotTree(usbDir)) === JSON.stringify(usbBefore), 'The Import Folder source changed');
      assert(JSON.stringify(snapshotTree(libDir)) === JSON.stringify(libBefore), 'The old library folder changed');
      assert(fs.readFileSync(sortingRules, 'utf8') === rulesBefore, 'The sorting rules should be kept');
      assert(!fs.existsSync(path.join(dataDir, 'model-sites.json')), 'The Thingiverse settings file should be gone');
      assert(listDir(backupsDir).some(n => /^layerloft-backup-.*\.zip$/.test(n)), 'Saved backups should be kept by default');
      assert(fs.existsSync(path.join(dataDir, 'layerloft.db.bak')), 'The database safety copy should be kept by default');
      assert(((await api('/api/system/backups')).data.backups || []).length >= 1, 'The kept backup should still be listed');
    });

    await check('Reset to stock: the database file holds nothing of the old library, and the ID counters start over', async () => {
      await new Promise(r => setTimeout(r, 1500));
      const raw = fs.readFileSync(dbFile);
      for (const word of ['ResetTestModel', 'Residual description', 'Residual print note', 'ResetCategory', 'resettag', 'ResetCollection', 'ResetPrinter', 'rs_second_admin', 'rs_uploader', 'ResetMaterial', 'arm.stl', 'reset_vase']) {
        assert(!raw.includes(Buffer.from(word)), `The database file still holds "${word}"`);
      }
      const initSqlJs = require('sql.js');
      const SQL = await initSqlJs();
      const sdb = new SQL.Database(raw);
      const one = sql => { const res = sdb.exec(sql); return res.length ? res[0].values : []; };
      const seq = Object.fromEntries(one('SELECT name, seq FROM sqlite_sequence'));
      assert(seq.users === 1, `The users counter should be 1: ${JSON.stringify(seq)}`);
      assert(!seq.models && !seq.files && !seq.categories && !seq.tags && !seq.projects, `Counters of removed data should be gone: ${JSON.stringify(seq)}`);
      for (const table of ['models', 'files', 'categories', 'tags', 'projects', 'print_history', 'user_invites', 'import_sources', 'ai_suggestions']) {
        assert(one(`SELECT COUNT(*) FROM ${table}`)[0][0] === 0, `${table} should be empty`);
      }
      const latest = one('SELECT MAX(version) FROM schema_migrations')[0][0];
      assert(latest >= 8, `The new database should have every migration, got ${latest}`);
      sdb.close();
    });

    await check('Reset to stock: the new library works, and a restart keeps it', async () => {
      const m = (await api('/api/models', { method: 'POST', body: { name: 'After Reset' } })).data;
      assert(m && m.id === 1, `The first new model should get ID 1: ${JSON.stringify(m)}`);
      await server.stop();
      server = await startTestServer({ dataDir, libDir });
      assert(server.ready, `Server did not start again. Logs:\n${server.logs()}`);
      master = await loginSession(server.baseUrl, 'rs_master', 'Password123!');
      const models = (await sessionFetch(server.baseUrl, master, '/api/models?limit=100')).data;
      const names = (models.models || models).map(x => x.name);
      assert(names.length === 1 && names[0] === 'After Reset', `After a restart only the new model should be there: ${names.join(', ')}`);
    });

    await check('Reset to stock: "also delete backups" deletes only LayerLoft\'s own backups and safety copies', async () => {
      const r = await sessionFetch(server.baseUrl, master, '/api/system/reset-to-stock', { method: 'POST', body: { confirm: 'RESET', password: 'Password123!', delete_backups: true } });
      assert(r.status === 200 && r.data.backupsRemoved >= 2, `Reset with backups failed: ${r.status} ${JSON.stringify(r.data)}`);
      const left = listDir(backupsDir);
      assert(!left.some(n => /^layerloft-/.test(n)), `LayerLoft's backups should be gone: ${left.join(', ')}`);
      assert(left.includes('my-own-notes.txt'), 'Other files in the backups folder should stay');
      assert(!listDir(dataDir).some(n => /^layerloft\.db\..*bak/.test(n)), `The database safety copies should be gone: ${listDir(dataDir).join(', ')}`);
      assert(JSON.stringify(snapshotTree(usbDir)) === JSON.stringify(usbBefore), 'The Import Folder source changed');
    });
  } catch (e) {
    fail('Reset: server tests', e);
  } finally {
    await server.stop();
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {}
  }
}

// ─── NAMED PERMISSIONS: WHAT EACH ROLE MAY DO ───────────────────────────────

async function runPermissionTests() {
  console.log('\n\x1b[1m[Permissions] Every role check asks for a named permission\x1b[0m');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-perms-'));
  const dataDir = path.join(tmpRoot, 'data');
  const libDir = path.join(tmpRoot, 'library');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(libDir, { recursive: true });
  const register = (base, username) => fetch(`${base}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, email: `${username}@test.local`, password: 'Password123!' }) });
  const server = await startTestServer({ dataDir, libDir });
  try {
    assert(server.ready, `Server did not start. Logs:\n${server.logs()}`);
    const base = server.baseUrl;
    assert([200, 201].includes((await register(base, 'pm_owner')).status), 'Registering the Owner failed');
    const owner = await loginSession(base, 'pm_owner', 'Password123!');
    const api = (endpoint, opts) => sessionFetch(base, owner, endpoint, opts);
    await api('/api/settings/system', { method: 'POST', body: { open_registration: 'true' } });
    for (const name of ['pm_admin', 'pm_uploader', 'pm_viewer']) await register(base, name);
    const users = (await api('/api/users')).data;
    const idOf = name => users.find(u => u.username === name).id;
    await api(`/api/users/${idOf('pm_admin')}/role`, { method: 'PUT', body: { role: 'admin' } });
    await api(`/api/users/${idOf('pm_viewer')}/role`, { method: 'PUT', body: { role: 'viewer' } });
    const sessions = {
      owner,
      admin: await loginSession(base, 'pm_admin', 'Password123!'),
      uploader: await loginSession(base, 'pm_uploader', 'Password123!'),
      viewer: await loginSession(base, 'pm_viewer', 'Password123!')
    };
    const roles = require('../server/utils/roles');
    const PERMISSION_KEYS_ALL = roles.PERMISSION_KEYS;

    await check('Permissions: logging in and /me send the account\'s permissions, the same as the role table', async () => {
      for (const [role, session] of Object.entries(sessions)) {
        const me = await sessionFetch(base, session, '/api/auth/me');
        const want = roles.permissionsForRole(role).slice().sort();
        assert(me.status === 200 && JSON.stringify((me.data.permissions || []).slice().sort()) === JSON.stringify(want), `/me for ${role}: ${JSON.stringify(me.data.permissions)}`);
      }
      const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'pm_uploader', password: 'Password123!' }) });
      const data = await login.json();
      assert(JSON.stringify((data.user.permissions || []).slice().sort()) === JSON.stringify(roles.permissionsForRole('uploader').slice().sort()), `Login for an uploader: ${JSON.stringify(data.user)}`);
    });

    await check('Permissions: each route lets in exactly the roles whose permissions allow it', async () => {
      // [what, permission, request]. Each request is safe to repeat and changes nothing that matters.
      const routes = [
        ['open System settings', 'manageSettings', { endpoint: '/api/settings/system' }],
        ['open the SMTP settings', 'manageSettings', { endpoint: '/api/settings/smtp' }],
        ['change the site\'s AI questions', 'manageSettings', { endpoint: '/api/ai/settings', method: 'PUT', body: { prompts: { extra: '' } } }],
        ['open the AI settings (their own providers)', 'addOwnKeys', { endpoint: '/api/ai/settings' }],
        ['save their own Thingiverse token', 'addOwnKeys', { endpoint: '/api/model-sites/settings', method: 'POST', body: { thingiverse_token: 'perm-check-token-1' } }],
        ['turn Add from link on or off', 'manageSettings', { endpoint: '/api/model-sites/settings', method: 'POST', body: { thingiverse_enabled: false } }],
        ['list saved backups', 'manageBackups', { endpoint: '/api/system/backups' }],
        ['read the logs', 'viewLogs', { endpoint: '/api/system/logs' }],
        ['list users', 'manageUsers', { endpoint: '/api/users' }],
        ['read the sorting rules', 'organizeLibrary', { endpoint: '/api/store/sorting-rules' }],
        ['look for duplicates', 'organizeLibrary', { endpoint: '/api/system/duplicates' }],
        ['add a category', 'manageTaxonomy', { endpoint: '/api/categories', method: 'POST', body: { name: 'Perm check', color: '#123456' } }],
        ['make a collection', 'createCollections', { endpoint: '/api/projects', method: 'POST', body: { name: 'Perm check', description: '', visibility: 'private' } }]
      ];
      for (const [what, permission, req] of routes) {
        for (const [role, session] of Object.entries(sessions)) {
          const r = await sessionFetch(base, session, req.endpoint, { method: req.method || 'GET', body: req.body || null });
          const allowed = roles.can({ id: 0, role }, permission);
          if (allowed) assert(r.status !== 403 && r.status < 500, `${role} should be able to ${what} (${permission}), got ${r.status} ${JSON.stringify(r.data)}`);
          else assert(r.status === 403, `${role} should not be able to ${what} (${permission}), got ${r.status}`);
        }
      }
      // A refusal names the permission it needed, so a custom role can be fixed later.
      const refused = await sessionFetch(base, sessions.uploader, '/api/store/sorting-rules');
      assert(refused.data.permission === 'organizeLibrary', `The refusal should name the permission: ${JSON.stringify(refused.data)}`);
      // The viewer's write block still names viewers, as the page expects.
      const viewerWrite = await sessionFetch(base, sessions.viewer, '/api/projects', { method: 'POST', body: { name: 'x' } });
      assert(viewerWrite.status === 403 && /Viewer accounts cannot modify data/.test(viewerWrite.data.error), `A viewer's write: ${JSON.stringify(viewerWrite.data)}`);
    });

    await check('Permissions: Owner-only steps stay Owner-only for an Admin', async () => {
      const r = await sessionFetch(base, sessions.admin, '/api/system/secrets/reveal', { method: 'POST', body: { secret: 'smtp', password: 'Password123!' } });
      assert(r.status === 403, `An admin should not show saved keys: ${r.status}`);
      const owners = (await api('/api/users')).data.filter(u => u.role === 'owner');
      const change = await sessionFetch(base, sessions.admin, `/api/users/${owners[0].id}/role`, { method: 'PUT', body: { role: 'viewer' } });
      assert(change.status === 400, `An admin should not change the Owner's role: ${change.status}`);
    });

    await check('Roles editor: only the Owner may add, change or delete a role; everyone signed in may read them', async () => {
      const list = await sessionFetch(base, sessions.viewer, '/api/roles');
      assert(list.status === 200 && list.data.roles[0].id === 'owner' && list.data.roles.map(r => r.id).join() === 'owner,admin,uploader,viewer' && list.data.permissions.length === 18 && list.data.canEdit === false, `A viewer reads the roles: ${JSON.stringify(list.data).slice(0, 300)}`);
      assert(list.data.roles.every(r => r.userCount === undefined), 'Only someone who manages accounts sees how many have each role');
      assert((await fetch(`${base}/api/roles`)).status === 401, 'A guest gets no roles');
      for (const who of ['admin', 'uploader', 'viewer']) {
        const r = await sessionFetch(base, sessions[who], '/api/roles', { method: 'POST', body: { name: 'Sneaky', permissions: ['upload'] } });
        assert(r.status === 403, `${who} should not add a role: ${r.status}`);
        const u = await sessionFetch(base, sessions[who], '/api/roles/viewer', { method: 'PUT', body: { permissions: PERMISSION_KEYS_ALL } });
        assert(u.status === 403, `${who} should not change a role: ${u.status}`);
      }
      // System settings can't write the roles list either.
      await sessionFetch(base, sessions.admin, '/api/settings/system', { method: 'POST', body: { roles_list: JSON.stringify([{ id: 'viewer', name: 'Viewer', permissions: PERMISSION_KEYS_ALL }]) } });
      assert((await sessionFetch(base, sessions.viewer, '/api/auth/me')).data.permissions.join() === '', 'Settings > System must not change a role');
      assert(!('roles_list' in (await api('/api/settings/system')).data), 'The roles list is not one of the system settings');
      const owners = await api('/api/roles');
      assert(owners.data.canEdit === true && owners.data.roles.find(r => r.id === 'admin').userCount === 1, `The Owner's view: ${JSON.stringify(owners.data.roles)}`);
    });

    await check('Roles editor: an added role gives its accounts exactly its permissions, at once', async () => {
      let r = await api('/api/roles', { method: 'POST', body: { name: '  Printer   operator ', description: 'Prints things', permissions: ['sendToPrinter', 'viewLogs'] } });
      assert(r.status === 200 && r.data.role.id === 'printer-operator' && r.data.role.name === 'Printer operator', `Adding a role: ${r.status} ${JSON.stringify(r.data)}`);
      r = await api(`/api/users/${idOf('pm_uploader')}/role`, { method: 'PUT', body: { role: 'printer-operator' } });
      assert(r.status === 200, `Giving the added role: ${r.status} ${JSON.stringify(r.data)}`);
      // The same login: the new role counts at once.
      const me = await sessionFetch(base, sessions.uploader, '/api/auth/me');
      assert(JSON.stringify(me.data.permissions) === JSON.stringify(['sendToPrinter', 'viewLogs']) && me.data.roleName === 'Printer operator', `The account's permissions: ${JSON.stringify(me.data)}`);
      assert((await sessionFetch(base, sessions.uploader, '/api/system/logs')).status === 200, 'The role may read the logs');
      assert((await sessionFetch(base, sessions.uploader, '/api/settings/system')).status === 403, 'The role may not open System settings');
      assert((await sessionFetch(base, sessions.uploader, '/api/projects', { method: 'POST', body: { name: 'x' } })).status === 403, 'The role may not make collections');
      // Changing the role changes what its accounts may do.
      r = await api('/api/roles/printer-operator', { method: 'PUT', body: { name: 'Print crew', permissions: ['sendToPrinter', 'createCollections'] } });
      assert(r.status === 200 && r.data.role.name === 'Print crew' && r.data.role.id === 'printer-operator', `Changing the role: ${JSON.stringify(r.data)}`);
      assert((await sessionFetch(base, sessions.uploader, '/api/system/logs')).status === 403, 'Taking a permission away counts at once');
      const made = await sessionFetch(base, sessions.uploader, '/api/projects', { method: 'POST', body: { name: 'Crew collection', description: '', visibility: 'private' } });
      assert(made.status < 300, `Adding a permission counts at once: ${made.status} ${JSON.stringify(made.data)}`);
    });

    await check('Roles editor: wrong names and permissions are refused, and the built-in roles keep their names and stay', async () => {
      const bad = [
        [{ name: '' , permissions: [] }, /name/i],
        [{ name: 'x'.repeat(41), permissions: [] }, /40/],
        [{ name: 'owner', permissions: [] }, /Owner/],
        [{ name: 'ADMIN', permissions: [] }, /already a role called Admin/],
        [{ name: 'Print Crew', permissions: [] }, /already a role/],
        [{ name: 'Odd', permissions: ['upload', 'flyToTheMoon'] }, /Unknown permission: flyToTheMoon/],
        [{ name: 'Odd', permissions: 'upload' }, /list/],
        [{ name: 'Odd', description: 'y'.repeat(201), permissions: [] }, /200/]
      ];
      for (const [body, why] of bad) {
        const r = await api('/api/roles', { method: 'POST', body });
        assert(r.status === 400 && why.test(r.data.error), `${JSON.stringify(body).slice(0, 60)} should be refused with ${why}: ${r.status} ${JSON.stringify(r.data)}`);
      }
      let r = await api('/api/roles/admin', { method: 'PUT', body: { name: 'Boss' } });
      assert(r.status === 400 && /built in/.test(r.data.error), `Renaming Admin: ${JSON.stringify(r.data)}`);
      for (const id of ['admin', 'uploader', 'viewer']) {
        r = await api(`/api/roles/${id}`, { method: 'DELETE' });
        assert(r.status === 400 && /built in/.test(r.data.error), `Deleting ${id}: ${JSON.stringify(r.data)}`);
      }
      r = await api('/api/roles/owner', { method: 'PUT', body: { permissions: [] } });
      assert(r.status === 400, `Changing the Owner role: ${r.status}`);
      r = await api('/api/roles/owner', { method: 'DELETE' });
      assert(r.status === 400, `Deleting the Owner role: ${r.status}`);
      r = await api('/api/roles/nobody', { method: 'PUT', body: { permissions: [] } });
      assert(r.status === 404, `Changing a missing role: ${r.status}`);
      r = await api(`/api/users/${idOf('pm_viewer')}/role`, { method: 'PUT', body: { role: 'nobody' } });
      assert(r.status === 400, `Giving a missing role: ${r.status}`);
      r = await api(`/api/users/${idOf('pm_viewer')}/role`, { method: 'PUT', body: { role: 'owner' } });
      assert(r.status === 400, `Making someone the Owner: ${r.status}`);
      // A built-in role's permissions can change and be put back.
      r = await api('/api/roles/viewer', { method: 'PUT', body: { permissions: ['createCollections'] } });
      assert(r.status === 200 && (await sessionFetch(base, sessions.viewer, '/api/auth/me')).data.permissions.join() === 'createCollections', 'A Viewer change counts for viewers');
      r = await api('/api/roles/viewer/reset', { method: 'POST' });
      assert(r.status === 200 && r.data.role.permissions.join() === '' && (await sessionFetch(base, sessions.viewer, '/api/auth/me')).data.permissions.join() === '', 'Put back as it came: viewers may do nothing again');
      r = await api('/api/roles/print-crew/reset', { method: 'POST' });
      assert(r.status === 400, `Only built-in roles can be put back: ${r.status}`);
    });

  } catch (e) {
    fail('Permissions: server tests', e);
  } finally {
    await server.stop();
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {}
  }
}

// ─── ROLES EDITOR: GIVING ROLES, DELETING ROLES, EACH PERMISSION ALONE ────────
// A server of its own: logging in is limited to a few times in 15 minutes per address.

async function runRoleEditorTests() {
  console.log('\n\x1b[1m[Roles editor] Added roles, who may give them, and each permission alone\x1b[0m');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-roles-'));
  const dataDir = path.join(tmpRoot, 'data');
  const libDir = path.join(tmpRoot, 'library');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(libDir, { recursive: true });
  const register = (base, username) => fetch(`${base}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, email: `${username}@test.local`, password: 'Password123!' }) });
  const server = await startTestServer({ dataDir, libDir });
  try {
    assert(server.ready, `Server did not start. Logs:\n${server.logs()}`);
    const base = server.baseUrl;
    assert([200, 201].includes((await register(base, 'pm_owner')).status), 'Registering the Owner failed');
    const owner = await loginSession(base, 'pm_owner', 'Password123!');
    const api = (endpoint, opts) => sessionFetch(base, owner, endpoint, opts);
    await api('/api/settings/system', { method: 'POST', body: { open_registration: 'true' } });
    await register(base, 'pm_admin');
    const idOf = async name => (await api('/api/users')).data.find(u => u.username === name).id;
    await api(`/api/users/${await idOf('pm_admin')}/role`, { method: 'PUT', body: { role: 'admin' } });
    const sessions = { admin: await loginSession(base, 'pm_admin', 'Password123!') };
    const roles = require('../server/utils/roles');

    await check('Roles editor: someone who manages accounts can only give and change roles that have nothing they lack', async () => {
      let r = await api('/api/roles', { method: 'POST', body: { name: 'Account helper', permissions: ['manageUsers', 'upload'] } });
      assert(r.status === 200, `Adding the helper role: ${JSON.stringify(r.data)}`);
      await register(base, 'pm_helper');
      await register(base, 'pm_target');
      const fresh = (await api('/api/users')).data;
      const helperId = fresh.find(u => u.username === 'pm_helper').id;
      const targetId = fresh.find(u => u.username === 'pm_target').id;
      await api(`/api/users/${helperId}/role`, { method: 'PUT', body: { role: 'account-helper' } });
      const helper = await loginSession(base, 'pm_helper', 'Password123!');
      const asHelper = (endpoint, opts) => sessionFetch(base, helper, endpoint, opts);
      // The new account starts as an Uploader, which can do things the helper can't, so the helper can't touch it.
      r = await asHelper(`/api/users/${targetId}/role`, { method: 'PUT', body: { role: 'viewer' } });
      assert(r.status === 403 && /only the Owner can change it/.test(r.data.error), `The helper may not change an Uploader: ${r.status} ${JSON.stringify(r.data)}`);
      // A Viewer, and a role with only what the helper has, are fine.
      await api(`/api/users/${targetId}/role`, { method: 'PUT', body: { role: 'viewer' } });
      assert((await api('/api/roles', { method: 'POST', body: { name: 'Uploads only', permissions: ['upload'] } })).status === 200, 'Adding Uploads only failed');
      r = await asHelper(`/api/users/${targetId}/role`, { method: 'PUT', body: { role: 'uploads-only' } });
      assert(r.status === 200, `The helper may give a role with less: ${r.status} ${JSON.stringify(r.data)}`);
      r = await asHelper(`/api/users/${targetId}/role`, { method: 'PUT', body: { role: 'viewer' } });
      assert(r.status === 200, `The helper may make someone a Viewer: ${r.status} ${JSON.stringify(r.data)}`);
      r = await asHelper(`/api/users/${targetId}/role`, { method: 'PUT', body: { role: 'uploader' } });
      assert(r.status === 403 && /only the Owner can give it/.test(r.data.error), `The helper may not give Uploader: ${r.status} ${JSON.stringify(r.data)}`);
      r = await asHelper(`/api/users/${targetId}/role`, { method: 'PUT', body: { role: 'admin' } });
      assert(r.status === 403, `The helper may not give Admin: ${r.status}`);
      r = await asHelper(`/api/users/${helperId}/role`, { method: 'PUT', body: { role: 'admin' } });
      assert(r.status === 400 && /your own role/.test(r.data.error), `Nobody but the Owner changes their own role: ${r.status} ${JSON.stringify(r.data)}`);
      r = await asHelper(`/api/users/${await idOf('pm_admin')}/role`, { method: 'PUT', body: { role: 'viewer' } });
      assert(r.status === 403 && /only the Owner can change it/.test(r.data.error), `The helper may not change an Admin: ${r.status} ${JSON.stringify(r.data)}`);
      r = await asHelper(`/api/users/${await idOf('pm_admin')}`, { method: 'DELETE' });
      assert(r.status === 403, `The helper may not delete an Admin: ${r.status}`);
      const roleList = (await asHelper('/api/roles')).data.roles;
      assert(roleList.find(x => x.id === 'viewer').canGive === true && roleList.find(x => x.id === 'uploader').canGive === false && roleList.find(x => x.id === 'owner').canGive === false, `canGive per role: ${JSON.stringify(roleList.map(x => [x.id, x.canGive]))}`);
      assert((await api('/api/users')).data.find(u => u.username === 'pm_admin').role === 'admin', 'The Admin is still an Admin');
      // An Admin may give any role but the Owner, since it has every permission.
      r = await sessionFetch(base, sessions.admin, `/api/users/${targetId}/role`, { method: 'PUT', body: { role: 'account-helper' } });
      assert(r.status === 200, `An Admin may give an added role: ${r.status}`);
    });

    await check('Roles editor: deleting a role makes its accounts Viewers, and the answer says how many', async () => {
      const before = (await api('/api/roles')).data.roles.find(r => r.id === 'account-helper');
      assert(before.userCount === 2, `Two accounts have the helper role: ${JSON.stringify(before)}`);
      const r = await api('/api/roles/account-helper', { method: 'DELETE' });
      assert(r.status === 200 && r.data.movedToViewer === 2, `Deleting the role: ${JSON.stringify(r.data)}`);
      const users = (await api('/api/users')).data;
      assert(['pm_helper', 'pm_target'].every(n => users.find(u => u.username === n).role === 'viewer'), `Its accounts are Viewers: ${JSON.stringify(users)}`);
      assert(!(await api('/api/roles')).data.roles.some(x => x.id === 'account-helper'), 'The role is gone');
      // A new role with the same name gets a fresh start, not the old accounts.
      const again = await api('/api/roles', { method: 'POST', body: { name: 'Account helper', permissions: [] } });
      assert(again.status === 200 && again.data.role.id === 'account-helper', `Adding it again: ${JSON.stringify(again.data)}`);
      assert((await api('/api/roles')).data.roles.find(x => x.id === 'account-helper').userCount === 0, 'Nobody has the new role');
    });

    await check('Roles editor: every permission, alone in a role, lets in its own route and no other', async () => {
      // One route per permission that a role with that permission alone may use, and that refuses everyone else.
      const routeFor = {
        upload: { endpoint: '/api/model-sites/import', method: 'POST', body: { url: 'not a link' } },
        editOwnModels: null, deleteOwnModels: null, editAnyModel: null, deleteAnyModel: null, changeModelOwner: null,
        createCollections: { endpoint: '/api/projects', method: 'POST', body: { name: 'Solo', description: '', visibility: 'private' } },
        manageAllCollections: null,
        addOwnPrinters: { endpoint: '/api/me/printers', method: 'PUT', body: { printers: [] } },
        addOwnKeys: { endpoint: '/api/model-sites/settings', method: 'POST', body: { thingiverse_token: 'solo-token-12345' } },
        sendToPrinter: { endpoint: '/api/files/999999/send-to-printer', method: 'POST', body: { printerId: 'none' } },
        importFolder: { endpoint: '/api/store/import-folder', method: 'POST', body: { path: '' } },
        organizeLibrary: { endpoint: '/api/store/sorting-rules' },
        manageTaxonomy: { endpoint: '/api/tags', method: 'POST', body: { name: 'solo-tag' } },
        manageSettings: { endpoint: '/api/settings/system' },
        manageBackups: { endpoint: '/api/system/backups' },
        viewLogs: { endpoint: '/api/system/logs' },
        manageUsers: { endpoint: '/api/users' }
      };
      assert(Object.keys(routeFor).sort().join() === roles.PERMISSION_KEYS.slice().sort().join(), 'Every permission should be in this test');
      await register(base, 'pm_solo');
      const soloId = (await api('/api/users')).data.find(u => u.username === 'pm_solo').id;
      const solo = await loginSession(base, 'pm_solo', 'Password123!');
      for (const key of roles.PERMISSION_KEYS) {
        const made = await api('/api/roles', { method: 'POST', body: { name: `Only ${key}`, permissions: [key] } });
        assert(made.status === 200, `Adding a role with only ${key}: ${JSON.stringify(made.data)}`);
        await api(`/api/users/${soloId}/role`, { method: 'PUT', body: { role: made.data.role.id } });
        const me = await sessionFetch(base, solo, '/api/auth/me');
        assert(JSON.stringify(me.data.permissions) === JSON.stringify([key]), `${key}: /me says ${JSON.stringify(me.data.permissions)}`);
        for (const [other, req] of Object.entries(routeFor)) {
          if (!req) continue;
          const res = await sessionFetch(base, solo, req.endpoint, { method: req.method || 'GET', body: req.body || null });
          if (other === key) assert(res.status !== 403 && res.status < 500, `Only ${key}: its own route ${req.endpoint} should let it in, got ${res.status} ${JSON.stringify(res.data)}`);
          else assert(res.status === 403, `Only ${key}: ${req.endpoint} (${other}) should refuse it, got ${res.status}`);
        }
      }
      // The model and collection permissions depend on who owns what, so each is tried on
      // the solo account's own model and on someone else's, with a role holding each permission alone.
      let modelCount = 0;
      const newModel = async name => {
        const r = await api('/api/models', { method: 'POST', body: { name: `${name} ${++modelCount}` } });
        assert(r.data && r.data.id, `Making a model failed: ${r.status} ${JSON.stringify(r.data)}`);
        return r.data.id;
      };
      const giveTo = async (modelId, userId) => api(`/api/models/${modelId}/owner`, { method: 'PUT', body: { user_id: userId } });
      const ownModel = await newModel('Solo own model');
      await giveTo(ownModel, soloId);
      const otherModel = await newModel('Someone else model');
      const otherCollection = (await api('/api/projects', { method: 'POST', body: { name: 'Owner private', description: '', visibility: 'private' } })).data.id;
      assert(ownModel && otherModel && otherCollection, 'Making the models and the collection failed');
      const actions = {
        'change own model': { allowed: ['editOwnModels', 'editAnyModel'], run: () => sessionFetch(base, solo, `/api/models/${ownModel}`, { method: 'PUT', body: { description: 'changed' } }) },
        'change another\'s model': { allowed: ['editAnyModel'], run: () => sessionFetch(base, solo, `/api/models/${otherModel}`, { method: 'PUT', body: { description: 'changed' } }) },
        'delete own model': { allowed: ['deleteOwnModels', 'deleteAnyModel'], run: async () => { const id = await newModel('Solo throwaway'); await giveTo(id, soloId); return sessionFetch(base, solo, `/api/models/${id}`, { method: 'DELETE' }); } },
        'delete another\'s model': { allowed: ['deleteAnyModel'], run: async () => sessionFetch(base, solo, `/api/models/${await newModel('Other throwaway')}`, { method: 'DELETE' }) },
        'change a model\'s owner': { allowed: ['changeModelOwner'], run: () => sessionFetch(base, solo, `/api/models/${otherModel}/owner`, { method: 'PUT', body: { user_id: 1 } }) },
        'change another\'s collection': { allowed: ['manageAllCollections'], run: () => sessionFetch(base, solo, `/api/projects/${otherCollection}`, { method: 'PUT', body: { name: 'Owner private' } }) }
      };
      for (const key of roles.PERMISSION_KEYS) {
        await api(`/api/users/${soloId}/role`, { method: 'PUT', body: { role: `only-${key.toLowerCase()}` } });
        for (const [what, action] of Object.entries(actions)) {
          const res = await action.run();
          if (action.allowed.includes(key)) assert(res.status < 300, `Only ${key}: should ${what}, got ${res.status} ${JSON.stringify(res.data)}`);
          else assert(res.status === 403, `Only ${key}: should not ${what}, got ${res.status} ${JSON.stringify(res.data)}`);
        }
      }
    });
  } catch (e) {
    fail('Roles editor: server tests', e);
  } finally {
    await server.stop();
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {}
  }
}

// ─── SHOW A SAVED KEY (OWNER ONLY) ─────────────────────────────────────────

async function runLookTests() {
  console.log('\n\x1b[1m[Look] Each person\'s theme, accent, start page, view, grid size and cards\x1b[0m');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-look-'));
  const dataDir = path.join(tmpRoot, 'data');
  const libDir = path.join(tmpRoot, 'library');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(libDir, { recursive: true });
  const register = (base, username) => fetch(`${base}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, email: `${username}@test.local`, password: 'Password123!' }) });
  const server = await startTestServer({ dataDir, libDir });
  try {
    assert(server.ready, `Server did not start. Logs:\n${server.logs()}`);
    const base = server.baseUrl;
    await register(base, 'lk_owner');
    const owner = await loginSession(base, 'lk_owner', 'Password123!');
    const api = (endpoint, opts) => sessionFetch(base, owner, endpoint, opts);
    await api('/api/settings/system', { method: 'POST', body: { open_registration: 'true' } });
    await register(base, 'lk_uploader');
    await register(base, 'lk_viewer');
    const viewerId = (await api('/api/users')).data.find(u => u.username === 'lk_viewer').id;
    await api(`/api/users/${viewerId}/role`, { method: 'PUT', body: { role: 'viewer' } });
    const uploader = await loginSession(base, 'lk_uploader', 'Password123!');
    const viewer = await loginSession(base, 'lk_viewer', 'Password123!');
    const guestLook = async () => (await (await fetch(`${base}/api/me/look`)).json());
    const lookOf = async session => (await sessionFetch(base, session, '/api/me/look')).data;
    const put = (session, look) => sessionFetch(base, session, '/api/me/look', { method: 'PUT', body: { look } });

    await check('Look: a guest and an account that chose nothing get the site\'s defaults, which follow Settings > User Interface', async () => {
      let g = await guestLook();
      assert(JSON.stringify(g.look) === JSON.stringify({ theme: 'glass', accent: 'blue', start_page: 'dashboard', library_view: 'grid', grid_size: 'comfortable', card_format_badges: true, card_file_count: true, card_print_status: true, menu: 'dashboard,models,collections,tags', tabs: 'dashboard,models,collections' }) && JSON.stringify(g.own) === '{}', `Defaults: ${JSON.stringify(g)}`);
      await api('/api/settings/system', { method: 'POST', body: { default_theme: 'light', default_accent: 'emerald', default_landing_page: 'models', library_view_mode: 'folder', default_grid_density: 'compact', show_card_file_count: 'false' } });
      g = await guestLook();
      assert(g.look.theme === 'light' && g.look.accent === 'emerald' && g.look.start_page === 'models' && g.look.library_view === 'folder' && g.look.grid_size === 'compact' && g.look.card_file_count === false && g.look.card_format_badges === true, `The site's choices are the defaults: ${JSON.stringify(g.look)}`);
      const u = await lookOf(uploader);
      assert(JSON.stringify(u.look) === JSON.stringify(g.look) && JSON.stringify(u.own) === '{}', `An account that chose nothing follows them: ${JSON.stringify(u)}`);
      const pc = await (await fetch(`${base}/api/system/public-config`)).json();
      assert(pc.grid_density === 'compact', `The page's config gives the grid size default: ${pc.grid_density}`);
    });

    await check('Look: each account\'s choices are its own, a viewer may choose too, and null goes back to the site\'s default', async () => {
      let r = await put(uploader, { theme: 'industrial', accent: '#ff8800', card_file_count: true, start_page: 'collections' });
      assert(r.status === 200 && r.data.look.theme === 'industrial' && r.data.look.accent === '#ff8800' && r.data.look.card_file_count === true && r.data.look.grid_size === 'compact', `Saving the uploader's look: ${r.status} ${JSON.stringify(r.data)}`);
      r = await put(viewer, { grid_size: 'large' });
      assert(r.status === 200 && r.data.look.grid_size === 'large', `A viewer chooses their own look: ${r.status} ${JSON.stringify(r.data)}`);
      const o = await lookOf(owner);
      assert(o.look.theme === 'light' && o.look.grid_size === 'compact' && JSON.stringify(o.own) === '{}', `Nobody else's choices reach the Owner: ${JSON.stringify(o)}`);
      assert((await lookOf(viewer)).look.theme === 'light', 'The uploader\'s theme is not the viewer\'s');
      assert((await guestLook()).look.theme === 'light', 'A guest still gets the site\'s defaults');
      // The site's default changes: those who chose keep their choice, the rest follow.
      await api('/api/settings/system', { method: 'POST', body: { default_theme: 'glass' } });
      assert((await lookOf(uploader)).look.theme === 'industrial' && (await lookOf(viewer)).look.theme === 'glass', 'A new default reaches only those who did not choose');
      r = await put(uploader, { theme: null, accent: null });
      assert(r.status === 200 && r.data.look.theme === 'glass' && r.data.look.accent === 'emerald' && !('theme' in r.data.own) && r.data.own.start_page === 'collections', `null takes a choice back to the default: ${JSON.stringify(r.data)}`);
    });

    await check('Look: wrong values and guests are refused, and nothing is saved', async () => {
      const before = JSON.stringify((await lookOf(uploader)).own);
      for (const look of [{ theme: '<b>x</b>' }, { theme: 'a'.repeat(41) }, { accent: 'javascript:1' }, { start_page: 'settings' }, { library_view: 'list' }, { grid_size: 'huge' }, { card_print_status: 'yes' }, { nope: 1 }, [], 'dark', { theme: 'light', grid_size: 'huge' }, { menu: 'models,models' }, { menu: '' }, { menu: 'settings' }, { tabs: 'dashboard,models,collections,tags,dashboard' }, { tabs: ['models'] }]) {
        const r = await put(uploader, look);
        assert(r.status === 400, `${JSON.stringify(look)} should be refused: ${r.status} ${JSON.stringify(r.data)}`);
      }
      assert(JSON.stringify((await lookOf(uploader)).own) === before, 'A refused save changed the look');
      const guest = await fetch(`${base}/api/me/look`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ look: { theme: 'light' } }) });
      assert(guest.status === 401, `A guest can't save a look: ${guest.status}`);
    });

    await check('Look: each account picks the menu\'s pages and the phone tab bar\'s, in its own order, and the site\'s pick is the default (#226)', async () => {
      let r = await put(viewer, { menu: 'tags,models', tabs: 'models,tags,collections,dashboard', start_page: 'tags' });
      assert(r.status === 200 && r.data.look.menu === 'tags,models' && r.data.look.tabs === 'models,tags,collections,dashboard' && r.data.look.start_page === 'tags', `Saving the viewer's menu: ${r.status} ${JSON.stringify(r.data)}`);
      await api('/api/settings/system', { method: 'POST', body: { default_menu: 'models,tags,dashboard', default_tabs: 'models,tags' } });
      const g = await guestLook();
      assert(g.look.menu === 'models,tags,dashboard' && g.look.tabs === 'models,tags', `The site's menu is a guest's: ${JSON.stringify(g.look)}`);
      assert((await lookOf(viewer)).look.menu === 'tags,models', 'The viewer keeps their own menu');
      // A broken saved default falls back to LayerLoft's own.
      await api('/api/settings/system', { method: 'POST', body: { default_menu: 'models,nope' } });
      assert((await guestLook()).look.menu === 'dashboard,models,collections,tags', 'A broken default falls back');
      r = await put(viewer, { menu: null, tabs: null, start_page: null });
      assert(r.status === 200 && !('menu' in r.data.own) && r.data.look.tabs === 'models,tags', `null goes back to the site's: ${JSON.stringify(r.data)}`);
      await api('/api/settings/system', { method: 'POST', body: { default_menu: 'dashboard,models,collections,tags', default_tabs: 'dashboard,models,collections' } });
    });
  } finally {
    await server.stop();
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {}
  }
}

async function runOwnKeysUpgradeTests() {
  console.log('\n\x1b[1m[Own keys] A Thingiverse token saved before 5.0 becomes the Owner\'s own\x1b[0m');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-ownkeys-'));
  const dataDir = path.join(tmpRoot, 'data');
  const libDir = path.join(tmpRoot, 'library');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(libDir, { recursive: true });
  const register = (base, username) => fetch(`${base}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, email: `${username}@test.local`, password: 'Password123!' }) });
  let server = await startTestServer({ dataDir, libDir });
  try {
    await check('Own keys: on start, the token in the old settings file moves to the Owner, leaves the file, and nobody else gets it', async () => {
      assert(server.ready, `Server did not start. Logs:\n${server.logs()}`);
      const base = server.baseUrl;
      await register(base, 'ok_owner');
      const owner = await loginSession(base, 'ok_owner', 'Password123!');
      await sessionFetch(base, owner, '/api/settings/system', { method: 'POST', body: { open_registration: 'true' } });
      await register(base, 'ok_other');
      await server.stop();
      // As 4.x left it: the switch and the site's one token in the file.
      const file = path.join(dataDir, 'model-sites.json');
      fs.writeFileSync(file, JSON.stringify({ thingiverse: { enabled: true, token: 'old-site-token-12345' } }));
      server = await startTestServer({ dataDir, libDir, port: Number(new URL(base).port) });
      assert(server.ready, `Server did not restart. Logs:\n${server.logs()}`);
      const again = await loginSession(base, 'ok_owner', 'Password123!');
      const other = await loginSession(base, 'ok_other', 'Password123!');
      const mine = await sessionFetch(base, again, '/api/model-sites/settings');
      assert(mine.data.thingiverse_enabled === true && mine.data.thingiverse_token_set === true, `The Owner should have the old token: ${JSON.stringify(mine.data)}`);
      const theirs = await sessionFetch(base, other, '/api/model-sites/settings');
      assert(theirs.data.thingiverse_enabled === true && theirs.data.thingiverse_token_set === false, `Nobody else gets it: ${JSON.stringify(theirs.data)}`);
      const left = JSON.parse(fs.readFileSync(file, 'utf8'));
      assert(left.thingiverse.enabled === true && !('token' in left.thingiverse), `The token should leave the file: ${JSON.stringify(left)}`);
      const shown = await sessionFetch(base, again, '/api/system/secrets/reveal', { method: 'POST', body: { secret: 'thingiverse', password: 'Password123!' } });
      assert(shown.status === 200 && shown.data.value === 'old-site-token-12345', `The Owner can show it: ${shown.status}`);
      assert(!server.logs().includes('old-site-token-12345'), 'The token is in the log');
    });
  } finally {
    await server.stop();
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {}
  }
}

async function runSavedSecretTests() {
  console.log('\n\x1b[1m[Secrets] Saved API keys, tokens and passwords: shown only to the Owner, with their password\x1b[0m');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-secrets-'));
  const dataDir = path.join(tmpRoot, 'data');
  const libDir = path.join(tmpRoot, 'library');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(libDir, { recursive: true });
  const register = (base, username, email) => fetch(`${base}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, email, password: 'Password123!' }) });
  const SECRETS = {
    gemini: 'sk-gemini-secret-0123456789abcdef',
    thingiverse: 'tv-secret-token-0123456789',
    printer: 'moonraker-secret-key-0123',
    smtp: 'smtp-secret-password-0123',
    oidc: 'oidc-secret-client-0123'
  };
  const server = await startTestServer({ dataDir, libDir });
  try {
    assert(server.ready, `Server did not start. Logs:\n${server.logs()}`);
    const base = server.baseUrl;
    assert([200, 201].includes((await register(base, 'sk_master', 'skmaster@test.local')).status), 'Registering the Owner failed');
    const master = await loginSession(base, 'sk_master', 'Password123!');
    const api = (endpoint, opts) => sessionFetch(base, master, endpoint, opts);
    await api('/api/settings/system', { method: 'POST', body: { open_registration: 'true' } });
    await register(base, 'sk_second_admin', 'skadmin@test.local');
    await register(base, 'sk_uploader', 'skup@test.local');
    const users = (await api('/api/users')).data;
    const secondId = users.find(u => u.username === 'sk_second_admin').id;
    assert((await api(`/api/users/${secondId}/role`, { method: 'PUT', body: { role: 'admin' } })).status === 200, 'Making a second admin failed');
    const secondAdmin = await loginSession(base, 'sk_second_admin', 'Password123!');
    const uploader = await loginSession(base, 'sk_uploader', 'Password123!');

    // One of each kind of saved secret.
    assert((await api('/api/ai/settings', { method: 'PUT', body: { providers: { gemini: { api_key: SECRETS.gemini } } } })).status === 200, 'Saving the AI key failed');
    assert((await api('/api/model-sites/settings', { method: 'POST', body: { thingiverse_token: SECRETS.thingiverse } })).status === 200, 'Saving the Thingiverse token failed');
    const printers = [
      { id: 'p1', name: 'Keyed Printer', url: 'http://127.0.0.1:9', api_key: SECRETS.printer },
      { id: 'p2', name: 'Plain Printer', url: 'http://127.0.0.1:10', api_key: '' }
    ];
    assert((await api('/api/settings/system', { method: 'POST', body: { printers: JSON.stringify(printers), oidc_client_secret: SECRETS.oidc } })).status === 200, 'Saving the printers failed');
    assert((await api('/api/settings/smtp', { method: 'POST', body: { smtp_pass: SECRETS.smtp } })).status === 200, 'Saving the SMTP password failed');
    const reveal = (session, body) => sessionFetch(base, session, '/api/system/secrets/reveal', { method: 'POST', body });
    const savedPrinters = async () => JSON.parse((await api('/api/settings/system')).data.printers || '[]');

    await check('Secrets: the Settings answers never hold a saved key, token or password', async () => {
      const answers = await Promise.all(['/api/settings/system', '/api/settings/smtp', '/api/ai/settings', '/api/model-sites/settings'].map(e => api(e)));
      const text = JSON.stringify(answers.map(a => a.data));
      for (const [what, value] of Object.entries(SECRETS)) assert(!text.includes(value), `The ${what} secret was sent to the browser`);
      const list = await savedPrinters();
      assert(list.find(p => p.id === 'p1').has_api_key === true && !('api_key' in list.find(p => p.id === 'p1')), `The keyed printer should say has_api_key only: ${JSON.stringify(list)}`);
      assert(!list.find(p => p.id === 'p2').has_api_key, 'The printer without a key should not say it has one');
    });

    await check('Owner: the first account is the Owner; an Admin cannot change or delete it, and nobody can be made the Owner', async () => {
      const owner = users.find(u => u.username === 'sk_master');
      assert(owner && owner.role === 'owner', `The first account should be the Owner: ${JSON.stringify(users)}`);
      assert(users.filter(u => u.role === 'owner').length === 1, 'There should be one Owner');
      const asSecond = (endpoint, opts) => sessionFetch(base, secondAdmin, endpoint, opts);
      let r = await asSecond(`/api/users/${owner.id}/role`, { method: 'PUT', body: { role: 'viewer' } });
      assert(r.status === 400 && /Owner/.test(r.data.error), `Changing the Owner's role should be refused: ${r.status} ${JSON.stringify(r.data)}`);
      r = await asSecond(`/api/users/${owner.id}`, { method: 'DELETE' });
      assert(r.status === 400 && /Owner/.test(r.data.error), `Deleting the Owner should be refused: ${r.status} ${JSON.stringify(r.data)}`);
      r = await api(`/api/users/${owner.id}/role`, { method: 'PUT', body: { role: 'admin' } });
      assert(r.status === 400, `The Owner can't change their own role either: ${r.status}`);
      const upId = users.find(u => u.username === 'sk_uploader').id;
      r = await api(`/api/users/${upId}/role`, { method: 'PUT', body: { role: 'owner' } });
      assert(r.status === 400, `Nobody can be made the Owner: ${r.status} ${JSON.stringify(r.data)}`);
      const after = (await api('/api/users')).data;
      assert(after.find(u => u.id === owner.id).role === 'owner' && after.find(u => u.id === upId).role === 'uploader', `Roles should be unchanged: ${JSON.stringify(after)}`);
      // An Admin still has every admin page, and the Owner has them too.
      assert((await asSecond('/api/settings/system')).status === 200 && (await api('/api/settings/system')).status === 200, 'Admins and the Owner should open Settings');
      assert((await sessionFetch(base, uploader, '/api/settings/system')).status === 403, 'An uploader should not open Settings');
    });

    await check('Secrets: only the Owner can show a saved key, and only with their password', async () => {
      let r = await fetch(`${base}/api/system/secrets/reveal`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ secret: 'smtp', password: 'Password123!' }) });
      assert(r.status === 401, `A guest should be turned away, got ${r.status}`);
      r = await reveal(uploader, { secret: 'smtp', password: 'Password123!' });
      assert(r.status === 403 && !JSON.stringify(r.data).includes(SECRETS.smtp), `An uploader should be turned away, got ${r.status}`);
      // Another admin is turned away even with the Owner's password.
      r = await reveal(secondAdmin, { secret: 'smtp', password: 'Password123!' });
      assert(r.status === 403 && /only the Owner/i.test(r.data.error) && !JSON.stringify(r.data).includes(SECRETS.smtp), `Another admin should be turned away: ${r.status} ${JSON.stringify(r.data)}`);
      r = await reveal(master, { secret: 'smtp' });
      assert(r.status === 400 && !r.data.value, `No password should be asked for: ${r.status} ${JSON.stringify(r.data)}`);
      r = await reveal(master, { secret: 'smtp', password: 'NotThePassword1' });
      assert(r.status === 403 && r.data.error === 'That password is not right' && !r.data.value, `A wrong password should show nothing: ${r.status} ${JSON.stringify(r.data)}`);
    });

    await check('Secrets: with the right password the Owner sees each saved key, and the browser is told not to keep it', async () => {
      const want = { 'ai:gemini': SECRETS.gemini, thingiverse: SECRETS.thingiverse, 'printer:p1': SECRETS.printer, smtp: SECRETS.smtp, oidc: SECRETS.oidc };
      for (const [secret, value] of Object.entries(want)) {
        const r = await reveal(master, { secret, password: 'Password123!' });
        assert(r.status === 200 && r.data.value === value, `${secret}: expected the saved value, got ${r.status} ${JSON.stringify(r.data && r.data.error)}`);
        assert(/no-store/.test(r.headers.get('cache-control') || ''), `${secret}: the answer should not be cached`);
      }
      for (const secret of ['printer:p2', 'ai:groq', 'ai:ollama', 'printer:nope', 'jwt_secret', '']) {
        const r = await reveal(master, { secret, password: 'Password123!' });
        assert(r.status === 404 && !r.data.value, `${secret || '(empty)'}: nothing should be shown, got ${r.status} ${JSON.stringify(r.data)}`);
      }
    });

    await check('Secrets: a printer saved from the page keeps its key, a new key replaces it and an empty one removes it', async () => {
      const show = async id => (await reveal(master, { secret: `printer:${id}`, password: 'Password123!' })).data.value;
      // The page sends back what it got: has_api_key, no key.
      let list = await savedPrinters();
      list = list.map(p => (p.id === 'p1' ? { ...p, name: 'Renamed Printer' } : p));
      await api('/api/settings/system', { method: 'POST', body: { printers: JSON.stringify(list) } });
      assert(await show('p1') === SECRETS.printer, 'The key should be kept when the page sends the printer without it');
      assert((await savedPrinters()).find(p => p.id === 'p1').name === 'Renamed Printer', 'The rename should be saved');
      list = (await savedPrinters()).map(p => (p.id === 'p1' ? { ...p, api_key: 'moonraker-new-key-4567' } : p));
      await api('/api/settings/system', { method: 'POST', body: { printers: JSON.stringify(list) } });
      assert(await show('p1') === 'moonraker-new-key-4567', 'A new key should replace the saved one');
      list = (await savedPrinters()).map(p => (p.id === 'p1' ? { ...p, api_key: '' } : p));
      await api('/api/settings/system', { method: 'POST', body: { printers: JSON.stringify(list) } });
      assert(!(await savedPrinters()).find(p => p.id === 'p1').has_api_key, 'An empty key should remove the saved one');
      // Deleting one printer from the page keeps the other's key.
      list = (await savedPrinters()).map(p => (p.id === 'p2' ? { ...p, api_key: 'second-printer-key-890' } : p));
      await api('/api/settings/system', { method: 'POST', body: { printers: JSON.stringify(list) } });
      await api('/api/settings/system', { method: 'POST', body: { printers: JSON.stringify((await savedPrinters()).filter(p => p.id !== 'p1')) } });
      assert(await show('p2') === 'second-printer-key-890', 'Deleting another printer should keep this key');
      assert((await savedPrinters()).every(p => !('api_key' in p)), 'The page should never get a printer\'s key');
    });

    await check('Own printers: each account sees, changes and shows only its own printers', async () => {
      const asAdmin = (endpoint, opts) => sessionFetch(base, secondAdmin, endpoint, opts);
      const asUploader = (endpoint, opts) => sessionFetch(base, uploader, endpoint, opts);
      const ownerIds = (await api('/api/printers')).data.map(p => p.id).sort().join();
      // Another admin starts with none, even though the Owner has some.
      assert((await asAdmin('/api/printers')).data.length === 0, 'Another admin should not see the Owner\'s printers');
      assert(!(await asAdmin('/api/settings/system')).data.printers || (await asAdmin('/api/settings/system')).data.printers === '[]', 'Settings > System should show another admin only their own (none)');
      // Only admins may add their own printers at first (the Owner's choice, #67).
      let r = await asUploader('/api/me/printers');
      assert(r.status === 200 && r.data.printers.length === 0 && r.data.canAdd === false, `An uploader may not add printers at first: ${JSON.stringify(r.data)}`);
      assert((await asUploader('/api/me/printers', { method: 'PUT', body: { printers: [] } })).status === 403, 'An uploader is refused until the Owner allows it');
      const uploaderRole = (await api('/api/roles')).data.roles.find(x => x.id === 'uploader');
      r = await api('/api/roles/uploader', { method: 'PUT', body: { name: uploaderRole.name, permissions: [...uploaderRole.permissions, 'addOwnPrinters'] } });
      assert(r.status === 200, `The Owner lets uploaders add printers: ${r.status} ${JSON.stringify(r.data)}`);
      // Public addresses (nothing connects to them in this test).
      r = await asUploader('/api/me/printers', { method: 'PUT', body: { printers: [{ id: 'up1', name: 'Uploader Printer', url: 'http://93.184.215.14:7125', api_key: 'uploader-own-key-111' }] } });
      assert(r.status === 200, `Saving the uploader's printer failed: ${r.status} ${JSON.stringify(r.data)}`);
      r = await asAdmin('/api/settings/system', { method: 'POST', body: { printers: JSON.stringify([{ id: 'p2', name: 'Admin Printer', url: 'http://93.184.215.15:7125', api_key: 'admin-own-key-222' }]) } });
      assert(r.status === 200, `Saving another admin's printer failed: ${r.status}`);
      // Nobody's change reached anyone else.
      assert((await api('/api/printers')).data.map(p => p.id).sort().join() === ownerIds, 'The Owner\'s printers changed');
      assert((await asUploader('/api/printers')).data.map(p => p.id).join() === 'up1', 'The uploader should see only their printer');
      assert((await asAdmin('/api/printers')).data.map(p => p.id).join() === 'p2', 'Another admin should see only their printer');
      const all = JSON.stringify([(await api('/api/printers')).data, (await asAdmin('/api/printers')).data, (await asUploader('/api/me/printers')).data]);
      assert(!all.includes('uploader-own-key-111') && !all.includes('admin-own-key-222'), 'A printer key was sent to the page');
      // Keys: each shows only their own, with their own password. The same id is someone else's printer.
      r = await reveal(uploader, { secret: 'printer:up1', password: 'Password123!' });
      assert(r.status === 200 && r.data.value === 'uploader-own-key-111', `The uploader should see their own key: ${r.status} ${JSON.stringify(r.data && r.data.error)}`);
      r = await reveal(uploader, { secret: 'printer:p2', password: 'Password123!' });
      assert(r.status === 404 && !r.data.value, `The uploader must not see another admin's key: ${r.status}`);
      r = await reveal(secondAdmin, { secret: 'printer:p2', password: 'Password123!' });
      assert(r.status === 200 && r.data.value === 'admin-own-key-222', `Another admin should see their own key, not the Owner's p2: ${r.status} ${JSON.stringify(r.data && r.data.error)}`);
      r = await reveal(master, { secret: 'printer:up1', password: 'Password123!' });
      assert(r.status === 404 && !r.data.value, `The Owner must not see the uploader's key: ${r.status}`);
      r = await reveal(uploader, { secret: 'printer:up1', password: 'WrongPassword1' });
      assert(r.status === 403 && !r.data.value, `A wrong password should show nothing: ${r.status}`);
      r = await reveal(uploader, { secret: 'smtp', password: 'Password123!' });
      assert(r.status === 403 && !JSON.stringify(r.data).includes(SECRETS.smtp), 'Other saved keys stay the Owner\'s');
    });

    await check('Own printers: only the Owner may use an address on the local network, admins included', async () => {
      const asAdmin = (endpoint, opts) => sessionFetch(base, secondAdmin, endpoint, opts);
      const asUploader = (endpoint, opts) => sessionFetch(base, uploader, endpoint, opts);
      const before = JSON.stringify((await asUploader('/api/printers')).data);
      for (const url of ['http://127.0.0.1:7125', 'http://localhost:7125', 'http://192.168.1.50:7125', 'http://10.0.0.9', 'http://172.20.1.1', 'http://100.69.93.97:7125', 'http://169.254.10.10', 'http://[::1]:7125', 'http://[fd00::5]', 'http://printer.local:7125', 'http://u1']) {
        const r = await asUploader('/api/me/printers', { method: 'PUT', body: { printers: [{ id: 'local', name: 'Local Printer', url }] } });
        assert(r.status === 400 && /only the Owner can use an address on the local network/.test(r.data.error), `${url} should be refused for an uploader: ${r.status} ${JSON.stringify(r.data)}`);
      }
      let r = await asAdmin('/api/settings/system', { method: 'POST', body: { printers: JSON.stringify([{ id: 'local', name: 'Local Printer', url: 'http://192.168.1.50:7125' }]) } });
      assert(r.status === 400 && /local network/.test(r.data.error), `Another admin is refused a local address too: ${r.status} ${JSON.stringify(r.data)}`);
      assert(JSON.stringify((await asUploader('/api/printers')).data) === before, 'A refused list changed nothing');
      // The Owner may (their printers on 127.0.0.1 were saved above).
      r = await api('/api/me/printers');
      assert(r.data.printers.some(p => /127\.0\.0\.1/.test(p.url || '')), 'The Owner keeps local printers');
      // A printer with only a bed size has no address to check.
      r = await asUploader('/api/me/printers', { method: 'PUT', body: { printers: [{ id: 'up1', name: 'Uploader Printer', url: 'http://93.184.215.14:7125' }, { id: 'bed', name: 'Bed only', bed_width: 200, bed_depth: 200, bed_height: 200 }] } });
      assert(r.status === 200, `A printer without an address is fine: ${r.status} ${JSON.stringify(r.data)}`);
    });

    await check('Local addresses: the check when LayerLoft connects refuses a name that leads to the local network, and sends files as fetch does', async () => {
      const netGuard = require('../server/utils/netGuard');
      for (const [ip, local] of [['127.0.0.1', true], ['10.1.2.3', true], ['172.16.0.1', true], ['172.32.0.1', false], ['192.168.0.1', true], ['100.64.0.1', true], ['100.127.255.255', true], ['100.128.0.1', false], ['169.254.169.254', true], ['0.0.0.0', true], ['255.255.255.255', true], ['8.8.8.8', false], ['::1', true], ['fe80::1', true], ['fd12::1', true], ['::ffff:127.0.0.1', true], ['2606:4700:4700::1111', false]]) {
        assert(netGuard.isLocalIp(ip) === local, `${ip} should ${local ? '' : 'not '}count as local`);
      }
      const mock = require('http').createServer((req, res) => {
        const chunks = [];
        req.on('data', c => chunks.push(c));
        req.on('end', () => { res.writeHead(201, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ type: req.headers['content-type'], key: req.headers['x-api-key'], body: Buffer.concat(chunks).toString() })); });
      });
      await new Promise(r => mock.listen(0, '127.0.0.1', r));
      const port = mock.address().port;
      try {
        // A name that leads to 127.0.0.1 is refused when connecting, and nothing reaches the server.
        let reached = 0;
        mock.on('request', () => { reached++; });
        const toLocal = netGuard.checkedLookup((h, o, cb) => cb(null, [{ address: '127.0.0.1', family: 4 }]));
        let err = null;
        try { await netGuard.guardedFetch(`http://printer.example.com:${port}/x`, {}, { _lookup: toLocal }); } catch (e) { err = e; }
        assert(err && err.code === 'ELOCALADDRESS' && reached === 0, `A name leading to the local network should be refused: ${err && err.message}`);
        err = null;
        try { await netGuard.guardedFetch(`http://127.0.0.1:${port}/x`); } catch (e) { err = e; }
        assert(err && err.code === 'ELOCALADDRESS' && reached === 0, 'A local address typed as a number is refused');
        // The Owner's requests go as before.
        assert((await netGuard.guardedFetch(`http://127.0.0.1:${port}/x`, {}, { allowLocal: true })).status === 201, 'The Owner reaches a local address');
        // What is sent is the same as fetch sends: the upload a printer gets.
        const fd = new FormData();
        fd.append('file', new Blob([';G28\n']), 'cube.gcode');
        fd.append('root', 'gcodes');
        const passThrough = (h, o, cb) => (o && o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4));
        const r = await netGuard.guardedFetch(`http://printer.example.com:${port}/server/files/upload`, { method: 'POST', headers: { 'X-Api-Key': 'k-123' }, body: fd }, { _lookup: passThrough });
        const got = await r.json();
        assert(r.status === 201 && /^multipart\/form-data; boundary=/.test(got.type) && got.key === 'k-123' && got.body.includes('filename="cube.gcode"') && got.body.includes(';G28') && got.body.includes('gcodes'), `The upload should arrive whole: ${JSON.stringify(got)}`);
      } finally {
        mock.close();
      }
    });

    await check('Own printers: a file can only be sent to one of the sender\'s own printers', async () => {
      const form = new FormData();
      form.append('file', new Blob([';tiny\nG28\n']), 'tiny-own-printer.gcode');
      const sent = await api('/api/upload-slicer', { method: 'POST', body: form });
      assert(sent.status === 201 && sent.data.model_id, `Uploading a file failed: ${sent.status} ${JSON.stringify(sent.data)}`);
      const model = (await api(`/api/models/${sent.data.model_id}`)).data;
      const fileId = model && model.files && model.files[0] && model.files[0].id;
      assert(fileId, `The model has no file: ${JSON.stringify(model).slice(0, 300)}`);
      const send = (session, printer_id) => sessionFetch(base, session, `/api/files/${fileId}/send-to-printer`, { method: 'POST', body: { printer_id } });
      let r = await send(master, 'up1');
      assert(r.status === 404, `The Owner must not send to the uploader's printer: ${r.status} ${JSON.stringify(r.data)}`);
      r = await send(uploader, 'p2');
      assert(r.status === 404, `The uploader must not send to someone else's printer: ${r.status} ${JSON.stringify(r.data)}`);
      r = await send(secondAdmin, 'up1');
      assert(r.status === 404, `Another admin must not send to the uploader's printer: ${r.status}`);
    });

    await check('Own printers: the list is checked, and a role without the permission can\'t save one', async () => {
      const asUploader = (endpoint, opts) => sessionFetch(base, uploader, endpoint, opts);
      const bad = [
        { printers: 'nope' },
        { printers: [{ id: '', name: 'x' }] },
        { printers: [{ id: 'a' }, { id: 'a' }] },
        { printers: [{ id: 'a', url: 'file:///etc/passwd' }] },
        { printers: Array.from({ length: 51 }, (_, i) => ({ id: `p${i}` })) }
      ];
      for (const body of bad) {
        const r = await asUploader('/api/me/printers', { method: 'PUT', body });
        assert(r.status === 400, `${JSON.stringify(body).slice(0, 60)} should be refused: ${r.status}`);
      }
      assert((await asUploader('/api/printers')).data.map(p => p.id).join() === 'up1,bed', 'A refused list must not change the saved one');
      // A role without addOwnPrinters keeps what it has but can't change it.
      const roles = (await api('/api/roles')).data;
      const uploaderRole = roles.roles.find(x => x.id === 'uploader');
      assert(uploaderRole.permissions.includes('addOwnPrinters'), 'The uploaders were allowed printers above');
      assert(uploaderRole, `No uploader role: ${JSON.stringify(roles)}`);
      let r = await api('/api/roles/uploader', { method: 'PUT', body: { name: uploaderRole.name, permissions: uploaderRole.permissions.filter(k => k !== 'addOwnPrinters') } });
      assert(r.status === 200, `Taking the permission away failed: ${r.status} ${JSON.stringify(r.data)}`);
      try {
        const fresh = await loginSession(base, 'sk_uploader', 'Password123!');
        r = await sessionFetch(base, fresh, '/api/me/printers', { method: 'PUT', body: { printers: [] } });
        assert(r.status === 403, `Without the permission saving should be refused: ${r.status}`);
        assert((await sessionFetch(base, fresh, '/api/me/printers')).data.canAdd === false, 'canAdd should be false');
        assert((await sessionFetch(base, fresh, '/api/printers')).data.map(p => p.id).join() === 'up1,bed', 'Taking the permission away should not delete their printers');
      } finally {
        await api('/api/roles/uploader', { method: 'PUT', body: { name: uploaderRole.name, permissions: uploaderRole.permissions } });
      }
    });

    await check('Own keys: each account shows only its own AI and Thingiverse keys, with its own password', async () => {
      // The Owner saved Gemini and Thingiverse keys above; the uploader saves their own.
      assert((await sessionFetch(base, uploader, '/api/ai/settings', { method: 'PUT', body: { providers: { gemini: { api_key: 'uploader-own-gemini-key-1' } } } })).status === 200, 'The uploader saves their own AI key');
      assert((await sessionFetch(base, uploader, '/api/model-sites/settings', { method: 'POST', body: { thingiverse_token: 'uploader-own-tv-token-1' } })).status === 200, 'The uploader saves their own token');
      let r = await reveal(uploader, { secret: 'ai:gemini', password: 'Password123!' });
      assert(r.status === 200 && r.data.value === 'uploader-own-gemini-key-1', `The uploader sees their own AI key: ${r.status} ${JSON.stringify(r.data && r.data.error)}`);
      r = await reveal(uploader, { secret: 'thingiverse', password: 'Password123!' });
      assert(r.status === 200 && r.data.value === 'uploader-own-tv-token-1', `The uploader sees their own token: ${r.status}`);
      r = await reveal(master, { secret: 'ai:gemini', password: 'Password123!' });
      assert(r.status === 200 && r.data.value === SECRETS.gemini, 'The Owner still sees their own AI key, not the uploader\'s');
      r = await reveal(master, { secret: 'thingiverse', password: 'Password123!' });
      assert(r.status === 200 && r.data.value === SECRETS.thingiverse, 'The Owner still sees their own token');
      // Another admin has none of their own and sees nobody else's.
      for (const secret of ['ai:gemini', 'thingiverse']) {
        r = await reveal(secondAdmin, { secret, password: 'Password123!' });
        assert(r.status === 404 && !r.data.value, `${secret}: another admin must see nothing: ${r.status} ${JSON.stringify(r.data)}`);
      }
      const adminView = JSON.stringify([(await sessionFetch(base, secondAdmin, '/api/ai/settings')).data, (await sessionFetch(base, secondAdmin, '/api/model-sites/settings')).data]);
      assert(!adminView.includes('"has_key":true') && /"thingiverse_token_set":false/.test(adminView), `Another admin should see no saved keys of their own: ${adminView.slice(0, 300)}`);
      await sessionFetch(base, uploader, '/api/ai/settings', { method: 'PUT', body: { providers: { gemini: { remove_key: true } } } });
      await sessionFetch(base, uploader, '/api/model-sites/settings', { method: 'POST', body: { remove_thingiverse_token: true } });
      assert((await reveal(uploader, { secret: 'ai:gemini', password: 'Password123!' })).status === 404, 'A removed key is gone');
    });

    await check('Secrets: no saved key, token or password is written to the logs', async () => {
      await new Promise(r => setTimeout(r, 300));
      const logs = server.logs() + JSON.stringify((await api('/api/system/logs')).data || '');
      for (const [what, value] of Object.entries(SECRETS)) assert(!logs.includes(value), `The ${what} secret is in the logs`);
      assert(!logs.includes('moonraker-new-key-4567') && !logs.includes('second-printer-key-890'), 'A printer key is in the logs');
      assert(!logs.includes('uploader-own-gemini-key-1') && !logs.includes('uploader-own-tv-token-1'), 'An account\'s own key is in the logs');
      assert(/showed the saved SMTP password/.test(server.logs()), 'Showing a key should be noted in the server log (without the key)');
    });

    await check('Secrets: the Show buttons are drawn for the Owner only', () => {
      const code = ['components.js', 'ai-tags.js', 'model-links.js'].map(f => fs.readFileSync(path.join(ROOT_DIR, 'public/js', f), 'utf8')).join('\n');
      for (const secret of ["`ai:${p.id}`", "'thingiverse'", "`printer:${e.id}`", "'smtp'", "'oidc'"]) {
        assert(code.includes(`secretReveal(${secret}`), `No Show button for ${secret}`);
      }
      const ctx = vm.createContext({ console });
      vm.runInContext(`${fs.readFileSync(path.join(ROOT_DIR, 'public/js/printer-info.js'), 'utf8')}\n${fs.readFileSync(path.join(ROOT_DIR, 'public/js/components.js'), 'utf8')}\nthis.UI = UI;`, ctx);
      const UI = ctx.UI;
      ctx.App = { currentUser: { id: 1, role: 'owner' } };
      assert(/secret-reveal-btn/.test(UI.secretReveal('smtp', 'password')) && /Show password/.test(UI.secretReveal('smtp', 'password')), 'The Owner should get a Show button');
      ctx.App = { currentUser: { id: 2, role: 'admin' } };
      assert(UI.secretReveal('smtp', 'password') === '', 'Another admin should get no Show button');
      assert(/secret-reveal-btn/.test(UI.secretReveal('printer:p1')) && /secret-reveal-btn/.test(UI.secretReveal('ai:gemini')) && /secret-reveal-btn/.test(UI.secretReveal('thingiverse')), 'Another admin should get a Show button for their own printer, AI and Thingiverse keys');
      ctx.App = { currentUser: null };
      assert(UI.secretReveal('smtp', 'password') === '', 'A guest should get no Show button');
    });
  } catch (e) {
    fail('Secrets: server tests', e);
  } finally {
    await server.stop();
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {}
  }
}

async function runLoginLimitTests() {
  console.log('\n\x1b[1m[Login limit] Only refused logins count toward the 5-try limit (issue #173)\x1b[0m');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-login-limit-'));
  const dataDir = path.join(tmpRoot, 'data');
  const libDir = path.join(tmpRoot, 'library');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(libDir, { recursive: true });
  const server = await startTestServer({ dataDir, libDir });
  try {
    assert(server.ready, `Server did not start. Logs:\n${server.logs()}`);
    const base = server.baseUrl;
    const reg = await fetch(`${base}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'limit_owner', email: 'limit@test.local', password: 'Password123!' }) });
    assert([200, 201].includes(reg.status), `Registering the Owner failed: ${reg.status}`);
    const login = password => fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'limit_owner', password }) });
    let owner;

    await check('Login limit: 8 good logins in a row from one address all work', async () => {
      for (let i = 1; i <= 8; i++) {
        const r = await login('Password123!');
        assert(r.status === 200, `Good login ${i} should work, got ${r.status} ${await r.text()}`);
      }
      owner = await loginSession(base, 'limit_owner', 'Password123!');
    });

    await check('Login limit: good logins between wrong passwords don\'t count, and the 6th wrong password is refused', async () => {
      for (let i = 1; i <= 4; i++) {
        const r = await login('WrongPassword1');
        assert(r.status === 401, `Wrong password ${i} should be "Invalid credentials" (401), got ${r.status}`);
      }
      for (let i = 1; i <= 3; i++) {
        const r = await login('Password123!');
        assert(r.status === 200, `A good login after 4 wrong ones should still work (${i}), got ${r.status}`);
      }
      let r = await login('WrongPassword1');
      assert(r.status === 401, `The 5th wrong password should still be answered (401), got ${r.status}`);
      r = await login('WrongPassword1');
      assert(r.status === 429, `The 6th wrong password should be refused by the limit (429), got ${r.status}`);
      const data = await r.json().catch(() => ({}));
      assert(/Too many login attempts/.test(data.error || ''), `The refusal should say why: ${JSON.stringify(data)}`);
    });

    await check('Login limit: once locked, even the right password waits, and the address shows in Blocked IPs right away', async () => {
      const r = await login('Password123!');
      assert(r.status === 429, `A locked address should be refused even with the right password, got ${r.status}`);
      const blocked = await sessionFetch(base, owner, '/api/system/blocked-ips');
      assert(blocked.status === 200 && Array.isArray(blocked.data) && blocked.data.length === 1, `The locked address should be listed: ${blocked.status} ${JSON.stringify(blocked.data)}`);
      const item = blocked.data[0];
      assert(item.attempts === 7, `It should count the 5 wrong passwords and the 2 refused tries, not the good logins: ${JSON.stringify(item)}`);
      const left = new Date(item.expiresAt).getTime() - Date.now();
      assert(left > 13 * 60 * 1000 && left <= 15 * 60 * 1000, `The lock should end about 15 minutes after the first wrong password: ${JSON.stringify(item)}`);
    });

    await check('Login limit: Unblock lets the address log in again straight away', async () => {
      const ip = (await sessionFetch(base, owner, '/api/system/blocked-ips')).data[0].ip;
      const r = await sessionFetch(base, owner, '/api/system/unblock-ip', { method: 'POST', body: { ip } });
      assert(r.status === 200, `Unblock failed: ${r.status} ${JSON.stringify(r.data)}`);
      const after = await sessionFetch(base, owner, '/api/system/blocked-ips');
      assert(after.status === 200 && after.data.length === 0, `The address should leave the list: ${JSON.stringify(after.data)}`);
      const again = await login('Password123!');
      assert(again.status === 200, `After Unblock the right password should work, got ${again.status}`);
      // The count starts over: 5 more wrong passwords are answered, the 6th is refused.
      for (let i = 1; i <= 5; i++) {
        const w = await login('WrongPassword1');
        assert(w.status === 401, `Wrong password ${i} after Unblock should be answered (401), got ${w.status}`);
      }
      assert((await login('WrongPassword1')).status === 429, 'The 6th wrong password after Unblock should be refused again');
    });
  } catch (e) {
    fail('Login limit: server tests', e);
  } finally {
    await server.stop();
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {}
  }
}

async function runTrustProxyTests() {
  console.log('\n\x1b[1m[Reverse proxy] TRUST_PROXY makes the login lock count each visitor\'s own address\x1b[0m');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-trust-proxy-'));
  const dataDir = path.join(tmpRoot, 'data');
  const libDir = path.join(tmpRoot, 'library');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(libDir, { recursive: true });
  const server = await startTestServer({ dataDir, libDir, extraEnv: { TRUST_PROXY: '1' } });
  try {
    assert(server.ready, `Server did not start. Logs:\n${server.logs()}`);
    const base = server.baseUrl;
    const reg = await fetch(`${base}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'proxy_owner', email: 'proxy_owner@example.com', password: 'Password123!' }) });
    assert([200, 201].includes(reg.status), `Registering the Owner failed: ${reg.status}`);
    const loginFrom = (ip, password) => fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip }, body: JSON.stringify({ username: 'proxy_owner', password }) });

    await check('Reverse proxy: with TRUST_PROXY=1, wrong passwords lock only the visitor\'s own address', async () => {
      for (let i = 1; i <= 6; i++) await loginFrom('203.0.113.9', 'WrongPassword1');
      assert((await loginFrom('203.0.113.9', 'Password123!')).status === 429, 'The visitor with the wrong passwords should be locked');
      const other = await loginFrom('198.51.100.4', 'Password123!');
      assert(other.status === 200, `Another visitor behind the same proxy should still log in, got ${other.status}`);
      const owner = { cookie: (other.headers.get('set-cookie') || '').split(';')[0], csrfToken: (await other.json()).csrfToken };
      const blocked = await sessionFetch(base, owner, '/api/system/blocked-ips');
      assert(blocked.data.length === 1 && blocked.data[0].ip === '203.0.113.9', `Blocked IPs should list the visitor's address: ${JSON.stringify(blocked.data)}`);
    });
  } catch (e) {
    fail('Reverse proxy: server tests', e);
  } finally {
    await server.stop();
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {}
  }
}

(async () => {
  console.log('\x1b[1;36m═══ LayerLoft Automated Pre-Release Verification Suite ═══\x1b[0m');
  const start = Date.now();
  await runStaticAndUiChecks();
  await runClientChecks();
  await runTestServerPortTests();
  await runMigrationTests();
  await runHashLibraryTests();
  await runStoreOnlyTests();
  await runAiTests();
  await runBackupTests();
  await runResetToStockTests();
  await runSavedSecretTests();
  await runOwnKeysUpgradeTests();
  await runLookTests();
  await runLoginLimitTests();
  await runTrustProxyTests();
  await runPermissionTests();
  await runRoleEditorTests();
  await runE2ETests();
  await runModelSiteTests();
  await runUpdateScriptTests();
  await runSmartCollectionTests();
  await runBedCheckTests();
  const elapsed = ((Date.now() - start) / 1000).toFixed(2);

  console.log(`\n\x1b[1mSummary:\x1b[0m \x1b[32m${passed} passed\x1b[0m, \x1b[31m${failed} failed\x1b[0m (${elapsed}s)`);
  if (failed > 0) {
    process.exit(1);
  }
})();