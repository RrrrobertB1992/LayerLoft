#!/usr/bin/env node
/**
 * Release helper, used by .github/workflows/release.yml.
 *
 *   node scripts/release.js plan <version before a push> <version after it>
 *       Prints the version to publish a release for, or nothing. A release is made when a
 *       minor or major version lands (4.13.0, 5.0.0): it is for the last version before it
 *       (4.12.1), which closes the series of the minor version that is over.
 *   node scripts/release.js notes <version> [owner/repo]
 *       Prints the release notes: every CHANGELOG.md entry of that version's series
 *       (4.12.0 and 4.12.1 for 4.12.1), newest first, and a link to the full changelog.
 */
const fs = require('fs');
const path = require('path');
const { parseVersion, compareVersions } = require('./version.js');

/** The version to release when `after` replaces `before` on main, or null. */
function planRelease(before, after) {
  if (!before || !after) return null;
  let b;
  let a;
  try { b = parseVersion(before); a = parseVersion(after); } catch (e) { return null; }
  if (compareVersions(before, after) >= 0) return null;
  // A patch version belongs to a series that is still going.
  return a[2] === 0 ? before : null;
}

/** The LayerLoft entries of CHANGELOG.md: [{ version, heading, body }], newest first. */
function changelogEntries(changelogText) {
  const lines = changelogText.split('\n');
  const start = lines.findIndex(l => /^## LayerLoft\s*$/.test(l));
  if (start === -1) throw new Error('CHANGELOG.md has no "## LayerLoft" section');
  let end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  if (end === -1) end = lines.length;
  const entries = [];
  let current = null;
  for (const line of lines.slice(start + 1, end)) {
    const m = /^### (\d+\.\d+\.\d+) \(([^)]+)\)(?::\s*(.*))?$/.exec(line);
    if (m) {
      current = { version: m[1], heading: line, body: [] };
      entries.push(current);
    } else if (current) {
      current.body.push(line);
    }
  }
  return entries.map(e => ({ ...e, body: e.body.join('\n').trim() }));
}

/** The release notes of `version`: its whole minor series, and the link to the full changelog. */
function releaseNotes(changelogText, version, repo = 'RrrrobertB1992/LayerLoft') {
  const [major, minor] = parseVersion(version);
  const series = changelogEntries(changelogText)
    .filter(e => { const [ma, mi] = parseVersion(e.version); return ma === major && mi === minor && compareVersions(e.version, version) <= 0; });
  if (!series.length) throw new Error(`CHANGELOG.md has no entry for ${version}`);
  const parts = [`## What changed in LayerLoft ${major}.${minor}`, ''];
  for (const e of series) parts.push(e.heading, '', e.body, '');
  parts.push('---', '', `The full list of changes, back to the first version, is in the [CHANGELOG](https://github.com/${repo}/blob/main/CHANGELOG.md).`);
  return parts.join('\n').replace(/\n{3,}/g, '\n\n') + '\n';
}

function main(argv) {
  const [cmd, ...args] = argv;
  if (cmd === 'plan') {
    const v = planRelease(args[0], args[1]);
    if (v) process.stdout.write(v + '\n');
    return 0;
  }
  if (cmd === 'notes') {
    const file = path.join(__dirname, '..', 'CHANGELOG.md');
    process.stdout.write(releaseNotes(fs.readFileSync(file, 'utf8'), args[0], args[1] || undefined));
    return 0;
  }
  console.error('Usage: node scripts/release.js plan <before> <after> | notes <version> [owner/repo]');
  return 1;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { planRelease, changelogEntries, releaseNotes };
