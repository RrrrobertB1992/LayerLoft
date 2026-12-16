/**
 * Library check for the hash store.
 *
 * The store is LayerLoft's own library: models get in only through Upload, Import
 * Folder, slicer sends and "Copy into the store", never by copying files into it by
 * hand. So this check is upkeep, not a scan for new models. It compares the database
 * with the store and reports:
 *
 *   - missingFiles         files the library lists that are gone from the store
 *   - modelsMissingFolder  models whose whole hash folder is gone
 *   - notInLibrary         hash folders with a meta.json the database has no model for
 *                          (a model removed from the app but kept on disk, or one lost
 *                          from the database). Added back only when someone asks.
 *   - strayFiles           files inside a hash folder that the library doesn't list
 *   - unknownEntries       anything in the store that isn't a LayerLoft hash folder
 *   - brokenMeta           meta.json files that can't be read
 *
 * The check only reads. It never deletes, moves or adds a file, and never removes a
 * model or file from the database; problems are reported for a person to decide on.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

const db = require('../database');
const store = require('./store');
const logger = require('./logger');

const HASH_RE = /^[0-9a-f]{64}$/;
const PREFIX_RE = /^[0-9a-f]{2}$/;
// Most problems found are listed by name; past this many, only the count is kept.
const LIST_LIMIT = 200;
// Files an operating system leaves behind when someone opens the folder.
const OS_JUNK = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);
const HASH_DIR_PARTS = new Set(['files', 'thumbs', store.META_FILE]);

let running = null;
let lastReport = null;

async function exists(p) {
  try { await fsp.access(p); return true; } catch (e) { return false; }
}

async function readdirSafe(dir) {
  try { return await fsp.readdir(dir, { withFileTypes: true }); } catch (e) { return null; }
}

function emptyReport(root) {
  return {
    storePath: root,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    models: 0,
    filesChecked: 0,
    foldersChecked: 0,
    counts: { missingFiles: 0, modelsMissingFolder: 0, notInLibrary: 0, strayFiles: 0, unknownEntries: 0, brokenMeta: 0 },
    missingFiles: [],
    modelsMissingFolder: [],
    notInLibrary: [],
    strayFiles: [],
    unknownEntries: [],
    brokenMeta: [],
    error: null
  };
}

function add(report, list, item) {
  report.counts[list]++;
  if (report[list].length < LIST_LIMIT) report[list].push(item);
}

/** Path relative to the store, with forward slashes, for showing in the app. */
function rel(root, p) {
  return path.relative(root, p).split(path.sep).join('/');
}

async function walkFiles(dir, out) {
  const entries = await readdirSafe(dir);
  if (!entries) return;
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await walkFiles(full, out);
    else if (e.isFile() && !OS_JUNK.has(e.name)) out.push(full);
  }
}

async function runCheckNow() {
  const root = store.storeRoot();
  const report = emptyReport(root);

  // 1. Everything the library lists for stored models must be in the store.
  const models = db.all('SELECT id, name, library_path, content_hash FROM models WHERE content_hash IS NOT NULL');
  report.models = models.length;
  const modelsByHash = new Map(models.map(m => [m.content_hash, m]));
  const missingFolderIds = new Set();
  for (const m of models) {
    if (!m.library_path || !(await exists(m.library_path))) {
      missingFolderIds.add(m.id);
      add(report, 'modelsMissingFolder', { modelId: m.id, name: m.name, hash: m.content_hash });
    }
  }

  const files = db.all(`SELECT f.id, f.model_id, f.original_name, f.library_path, m.name AS model_name
    FROM files f JOIN models m ON m.id = f.model_id
    WHERE m.content_hash IS NOT NULL AND f.library_path IS NOT NULL
      AND (f.is_archive_entry IS NULL OR f.is_archive_entry = 0)
    ORDER BY m.name, f.original_name`);
  const listedPaths = new Set();
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    listedPaths.add(path.resolve(f.library_path));
    report.filesChecked++;
    // A model whose whole folder is gone is reported once, not once per file.
    if (!missingFolderIds.has(f.model_id) && !(await exists(f.library_path))) {
      add(report, 'missingFiles', { fileId: f.id, modelId: f.model_id, modelName: f.model_name, file: f.original_name });
    }
    if (i % 200 === 199) await new Promise(resolve => setImmediate(resolve));
  }

  // 2. Everything in the store should be a hash folder the library knows.
  const top = await readdirSafe(root);
  if (top === null) throw new Error(`The store folder ${root} can't be read`);
  for (const p of top) {
    // .staging holds imports in progress; .restored-away is what a database restore set aside.
    if (p.name === '.staging' || p.name === store.RESTORED_AWAY_DIR || OS_JUNK.has(p.name)) continue;
    const prefixDir = path.join(root, p.name);
    if (!p.isDirectory() || !PREFIX_RE.test(p.name)) {
      add(report, 'unknownEntries', { path: p.name });
      continue;
    }
    const children = (await readdirSafe(prefixDir)) || [];
    for (const c of children) {
      if (OS_JUNK.has(c.name)) continue;
      const hashDir = path.join(prefixDir, c.name);
      if (!c.isDirectory() || !HASH_RE.test(c.name) || !c.name.startsWith(p.name)) {
        add(report, 'unknownEntries', { path: rel(root, hashDir) });
        continue;
      }
      report.foldersChecked++;
      if (!(await exists(path.join(hashDir, store.META_FILE)))) {
        add(report, 'unknownEntries', { path: rel(root, hashDir), reason: 'no meta.json' });
        continue;
      }
      let meta;
      try {
        meta = store.readMeta(hashDir);
        if (meta.hash !== c.name) throw new Error(`it names hash ${meta.hash}, not its folder's`);
      } catch (e) {
        add(report, 'brokenMeta', { path: rel(root, hashDir), error: e.message });
        continue;
      }
      const model = modelsByHash.get(c.name);
      if (!model) {
        add(report, 'notInLibrary', {
          hash: c.name,
          name: meta.name || c.name.slice(0, 12),
          category: meta.category || null,
          files: Array.isArray(meta.files) ? meta.files.length : 0
        });
        continue;
      }
      // Files someone put into a hash folder by hand are not part of the model.
      const entries = (await readdirSafe(hashDir)) || [];
      for (const e of entries) {
        if (HASH_DIR_PARTS.has(e.name) || OS_JUNK.has(e.name) || e.name.startsWith(`.${store.META_FILE}.`)) continue;
        add(report, 'strayFiles', { modelId: model.id, modelName: model.name, path: rel(root, path.join(hashDir, e.name)) });
      }
      const onDisk = [];
      await walkFiles(path.join(hashDir, 'files'), onDisk);
      for (const f of onDisk) {
        if (!listedPaths.has(path.resolve(f))) {
          add(report, 'strayFiles', { modelId: model.id, modelName: model.name, path: rel(root, f) });
        }
      }
    }
  }

  report.finishedAt = new Date().toISOString();
  return report;
}

function summary(report) {
  const c = report.counts;
  const problems = c.missingFiles + c.modelsMissingFolder + c.brokenMeta;
  const notes = c.notInLibrary + c.strayFiles + c.unknownEntries;
  return { problems, notes, text: `${report.models} models checked: ${c.missingFiles} missing files, ${c.modelsMissingFolder} missing model folders, ${c.notInLibrary} folders not in the library, ${c.strayFiles} files added by hand, ${c.unknownEntries} other entries, ${c.brokenMeta} unreadable meta.json` };
}

/**
 * Starts a check unless one is running. Resolves with the report; the result is also
 * kept for getStatus(). Never throws: a failed check is a report with an error.
 */
function startCheck({ reason = 'manual' } = {}) {
  if (running) return { alreadyRunning: true, promise: running };
  running = (async () => {
    let report;
    try {
      report = await runCheckNow();
      const s = summary(report);
      const { logEvent } = require('./modelHelpers');
      if (s.problems || s.notes) {
        logger.warn('LibraryCheck', s.text);
        logEvent('warning', `Library check: ${s.text}. Details in Settings, System & Storage.`);
      } else {
        logger.info('LibraryCheck', `${report.models} models checked, all files are in the store.`);
        if (reason === 'manual') logEvent('info', `Library check: ${report.models} models checked, all files are in the store.`);
      }
    } catch (e) {
      report = { ...emptyReport(store.storeRoot()), finishedAt: new Date().toISOString(), error: e.message };
      logger.error('LibraryCheck', `Library check failed: ${e.message}`);
    }
    report.reason = reason;
    lastReport = report;
    running = null;
    return report;
  })();
  return { alreadyRunning: false, promise: running };
}

/** Forgets the last report, after a reset to stock (it names models that are gone). */
function forgetLastReport() {
  if (!running) lastReport = null;
}

function getStatus() {
  return { running: !!running, report: lastReport };
}

/**
 * Adds stored models the library is missing back from their meta.json, for the hashes
 * a person picked. Only hash folders with a readable meta.json and no model are added;
 * nothing on disk is changed.
 */
function addBackToLibrary(hashes) {
  const result = { added: [], skipped: [] };
  for (const hash of new Set((hashes || []).map(String))) {
    if (!HASH_RE.test(hash)) { result.skipped.push({ hash, reason: 'not a hash' }); continue; }
    const dir = store.hashDirFor(hash);
    if (!fs.existsSync(path.join(dir, store.META_FILE))) { result.skipped.push({ hash, reason: 'not in the store' }); continue; }
    if (db.get('SELECT id FROM models WHERE content_hash = ?', [hash])) { result.skipped.push({ hash, reason: 'already in the library' }); continue; }
    try {
      const r = store.registerFromMeta(dir);
      if (r.meta.parentHash) {
        const parent = db.get('SELECT id FROM models WHERE content_hash = ?', [r.meta.parentHash]);
        if (parent && parent.id !== r.modelId) db.run('UPDATE models SET parent_id = ? WHERE id = ?', [parent.id, r.modelId], true);
      }
      result.added.push({ hash, modelId: r.modelId, name: r.meta.name });
    } catch (e) {
      result.skipped.push({ hash, reason: e.message });
    }
  }
  if (result.added.length) {
    db.saveDb(true);
    if (lastReport) {
      const added = new Set(result.added.map(a => a.hash));
      const before = lastReport.notInLibrary.length;
      lastReport.notInLibrary = lastReport.notInLibrary.filter(n => !added.has(n.hash));
      lastReport.counts.notInLibrary -= before - lastReport.notInLibrary.length;
    }
  }
  return result;
}

module.exports = { startCheck, getStatus, forgetLastReport, addBackToLibrary, LIST_LIMIT };
