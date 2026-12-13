#!/usr/bin/env node
/**
 * LayerLoft's version number lives in one place: "version" in package.json.
 * Everything else (the About page, the update check, /healthz, the public
 * config, the welcome window, the MCP server) reads it from there.
 *
 * Every pull request raises it once (see "Version numbers" in AGENTS.md):
 *
 *   npm run version:bump -- patch "Short title"   bug fixes, docs, tests, small UI fixes
 *   npm run version:bump -- minor "Short title"   a new feature or new behavior
 *   npm run version:bump -- major "Short title"   updating needs action, or something is removed
 *
 * The new version is worked out from the version on the branch the pull request
 * will merge into (origin/main unless --from names another ref), so running it
 * again after main has moved on gives the right number. It updates package.json,
 * package-lock.json and the heading of the newest entry in CHANGELOG.md.
 *
 *   npm run version:check                        package.json, the lockfile and CHANGELOG.md agree
 *   npm run version:check -- --base origin/main  ...and the version is higher than on origin/main
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
const BUMPS = ['major', 'minor', 'patch'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function parseVersion(v) {
  const m = SEMVER.exec(String(v || '').trim());
  if (!m) throw new Error(`"${v}" is not a version number like 1.2.3`);
  return m.slice(1).map(Number);
}

function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

function bumpVersion(version, type) {
  const [major, minor, patch] = parseVersion(version);
  if (type === 'major') return `${major + 1}.0.0`;
  if (type === 'minor') return `${major}.${minor + 1}.0`;
  if (type === 'patch') return `${major}.${minor}.${patch + 1}`;
  throw new Error(`Unknown bump "${type}". Use one of: ${BUMPS.join(', ')}`);
}

function formatDate(date) {
  return `${MONTHS[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`;
}

// The "## LayerLoft" section of CHANGELOG.md holds LayerLoft's own versions,
// newest first, each under a heading like "### 3.0.0 (December 13, 2026): Title".
function findLayerLoftSection(lines) {
  const start = lines.findIndex(l => /^## LayerLoft\s*$/.test(l));
  if (start === -1) throw new Error('CHANGELOG.md has no "## LayerLoft" section');
  let end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  if (end === -1) end = lines.length;
  return { start, end };
}

/** The newest entry in the LayerLoft section: its version, heading line and bullet count. */
function newestChangelogEntry(changelogText) {
  const lines = changelogText.split('\n');
  const { start, end } = findLayerLoftSection(lines);
  const headingIndex = lines.findIndex((l, i) => i > start && i < end && /^### /.test(l));
  if (headingIndex === -1) return null;
  const heading = lines[headingIndex];
  const m = /^### (\d+\.\d+\.\d+) \(([^)]+)\)(?::\s*(.*))?$/.exec(heading);
  let next = lines.findIndex((l, i) => i > headingIndex && /^#{2,3} /.test(l));
  if (next === -1) next = lines.length;
  const bullets = lines.slice(headingIndex + 1, next).filter(l => /^\s*- \S/.test(l)).length;
  return {
    lineIndex: headingIndex,
    heading,
    version: m ? m[1] : null,
    date: m ? m[2] : null,
    title: m ? (m[3] || '').trim() : null,
    bullets
  };
}

/**
 * Puts `newVersion` at the top of the LayerLoft section. If the newest entry is
 * this branch's own (its heading is not in the base branch's CHANGELOG.md), it
 * is renumbered instead of adding a second entry.
 */
function updateChangelog(changelogText, { newVersion, baseChangelogText = '', title, date }) {
  const lines = changelogText.split('\n');
  const { start } = findLayerLoftSection(lines);
  const newest = newestChangelogEntry(changelogText);
  const dateText = formatDate(date);
  const baseHeadings = new Set(baseChangelogText.split('\n').filter(l => /^### /.test(l)));
  if (newest && newest.version && !baseHeadings.has(newest.heading)) {
    const keepTitle = title || newest.title;
    lines[newest.lineIndex] = `### ${newVersion} (${dateText})${keepTitle ? `: ${keepTitle}` : ''}`;
    return { text: lines.join('\n'), added: false };
  }
  if (!title) throw new Error('Give a short title for the new CHANGELOG.md entry, for example: npm run version:bump -- patch "Fix the sidebar"');
  lines.splice(start + 1, 0, '', `### ${newVersion} (${dateText}): ${title}`);
  return { text: lines.join('\n'), added: true };
}

/** Problems with the version files in `rootDir`, as a list of messages (empty when all is well). */
function checkVersionFiles(rootDir) {
  const problems = [];
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  try { parseVersion(pkg.version); } catch (e) { problems.push(`package.json: ${e.message}`); return problems; }

  const lockPath = path.join(rootDir, 'package-lock.json');
  if (fs.existsSync(lockPath)) {
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    if (lock.version !== pkg.version) problems.push(`package-lock.json says ${lock.version}, package.json says ${pkg.version}`);
    const root = lock.packages && lock.packages[''];
    if (root && root.version !== pkg.version) problems.push(`package-lock.json (packages[""]) says ${root.version}, package.json says ${pkg.version}`);
  }

  const newest = newestChangelogEntry(fs.readFileSync(path.join(rootDir, 'CHANGELOG.md'), 'utf8'));
  if (!newest || !newest.version) {
    problems.push(`The newest entry in CHANGELOG.md's LayerLoft section should start with "### ${pkg.version} (Month D, YYYY): Title"`);
  } else {
    if (newest.version !== pkg.version) problems.push(`The newest CHANGELOG.md entry is ${newest.version}, but package.json says ${pkg.version}`);
    if (newest.bullets === 0) problems.push(`The CHANGELOG.md entry for ${newest.version} has no "- " lines saying what changed`);
  }
  return problems;
}

function fileAtRef(rootDir, ref, file) {
  return execFileSync('git', ['show', `${ref}:${file}`], { cwd: rootDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function versionAtRef(rootDir, ref) {
  return JSON.parse(fileAtRef(rootDir, ref, 'package.json')).version;
}

function writeJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
}

function bump(rootDir, type, { title = '', from = 'origin/main', date = new Date(), log = console.log } = {}) {
  if (!BUMPS.includes(type)) throw new Error(`Unknown bump "${type}". Use one of: ${BUMPS.join(', ')}`);
  const pkgPath = path.join(rootDir, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  let baseVersion;
  let baseChangelogText;
  try {
    baseVersion = versionAtRef(rootDir, from);
    baseChangelogText = fileAtRef(rootDir, from, 'CHANGELOG.md');
  } catch (e) {
    throw new Error(`Couldn't read package.json on ${from}. Fetch it first (git fetch origin), or name the branch this pull request merges into with --from.`);
  }
  const newVersion = bumpVersion(baseVersion, type);

  pkg.version = newVersion;
  writeJson(pkgPath, pkg);
  const lockPath = path.join(rootDir, 'package-lock.json');
  if (fs.existsSync(lockPath)) {
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    lock.version = newVersion;
    if (lock.packages && lock.packages['']) lock.packages[''].version = newVersion;
    writeJson(lockPath, lock);
  }
  const changelogPath = path.join(rootDir, 'CHANGELOG.md');
  const result = updateChangelog(fs.readFileSync(changelogPath, 'utf8'), { newVersion, baseChangelogText, title, date });
  fs.writeFileSync(changelogPath, result.text);

  log(`Version ${baseVersion} on ${from} -> ${newVersion} (${type}).`);
  log(result.added
    ? `Added "### ${newVersion}" to CHANGELOG.md. Now add a "- " line under it for each change, with a link to the pull request.`
    : `Renumbered this branch's CHANGELOG.md entry to ${newVersion}.`);
  return newVersion;
}

function main(argv) {
  const rootDir = path.resolve(__dirname, '..');
  const [command, ...rest] = argv;
  const opt = name => {
    const i = rest.indexOf(name);
    if (i === -1) return null;
    const value = rest[i + 1];
    rest.splice(i, 2);
    return value;
  };

  if (command === 'bump') {
    const from = opt('--from') || 'origin/main';
    const [type, ...titleWords] = rest;
    bump(rootDir, type, { title: titleWords.join(' ').trim(), from });
    return 0;
  }

  if (command === 'check') {
    const base = opt('--base');
    const problems = checkVersionFiles(rootDir);
    const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
    if (base && problems.length === 0) {
      const baseVersion = versionAtRef(rootDir, base);
      if (compareVersions(pkg.version, baseVersion) <= 0) {
        problems.push(`This pull request keeps version ${pkg.version}, the same as ${base} (${baseVersion}) or lower. Raise it with npm run version:bump (see "Version numbers" in AGENTS.md).`);
      }
    }
    if (problems.length) {
      problems.forEach(p => console.error(`✗ ${p}`));
      return 1;
    }
    console.log(`✓ Version ${pkg.version}: package.json, package-lock.json and CHANGELOG.md agree${base ? `, and it is higher than ${base}` : ''}.`);
    return 0;
  }

  console.error('Usage:\n  node scripts/version.js bump <patch|minor|major> "Short title" [--from <ref>]\n  node scripts/version.js check [--base <ref>]');
  return 1;
}

if (require.main === module) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (e) {
    console.error(`✗ ${e.message}`);
    process.exit(1);
  }
}

module.exports = { parseVersion, compareVersions, bumpVersion, formatDate, newestChangelogEntry, updateChangelog, checkVersionFiles, bump };
