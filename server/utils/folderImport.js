/**
 * Import from a folder or USB drive into the hash store.
 *
 * Walks a source folder, groups its files into models the same way the library
 * scanner does, and copies each new model into the store. The source is only ever
 * read: nothing in it is created, changed, moved or deleted.
 *
 * A source file that was imported before (same path, size and modification time)
 * is skipped without being read again. A model whose main file is already in the
 * store is not copied again; only its files that the store lacks (by SHA-256) are
 * added to the stored model. A model imported before and then deleted is skipped.
 */
const fs = require('fs');
const fsPromises = fs.promises;
const path = require('path');

const db = require('../database');
const { DATA_DIR, STORE_PATH, UPLOADS_DIR } = require('../config');
const store = require('./store');
const {
  isModelInternalSubfolder,
  groupFilesByBaseName,
  directoryContainsModelFiles,
  MODEL_TRIGGER_EXTENSIONS
} = require('./library');

// Folders that operating systems put on drives, never models.
const SKIP_DIR_NAMES = new Set(['system volume information', '$recycle.bin', 'lost+found', '__macosx', 'node_modules']);

function isHidden(name) {
  return name.startsWith('.') || SKIP_DIR_NAMES.has(name.toLowerCase());
}

let job = null;
let cancelRequested = false;
let lastJob = null;

function freshStatus(sourcePath) {
  return {
    running: true,
    sourcePath,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    foldersScanned: 0,
    modelsFound: 0,
    imported: 0,
    duplicates: 0,
    filesAdded: 0,
    skipped: 0,
    failed: 0,
    current: '',
    cancelled: false,
    error: null,
    errors: [],
    importedModels: []
  };
}

/** Forgets the last import, after a reset to stock (it names models that are gone). */
function forgetLastImport() {
  if (!job) lastJob = null;
}

function getImportStatus() {
  return job ? { ...job, errors: [...job.errors], importedModels: [...job.importedModels] } : (lastJob ? { ...lastJob } : { running: false });
}

function cancelImport() {
  if (job && job.running) {
    cancelRequested = true;
    return true;
  }
  return false;
}

function isInside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** Checks a source folder before an import. Returns the resolved path or throws. */
async function validateSource(sourcePath) {
  if (!sourcePath || typeof sourcePath !== 'string') throw new Error('Give the full path of the folder to import from.');
  if (!path.isAbsolute(sourcePath)) throw new Error('Give the full path of the folder, for example /media/usb/models or E:\\Models.');
  const resolved = path.resolve(sourcePath);
  let stat;
  try {
    stat = await fsPromises.stat(resolved);
  } catch (e) {
    throw new Error(`Folder not found: ${resolved}. Is the drive plugged in?`);
  }
  if (!stat.isDirectory()) throw new Error(`Not a folder: ${resolved}`);
  for (const own of [STORE_PATH, DATA_DIR, UPLOADS_DIR]) {
    if (isInside(resolved, path.resolve(own)) || isInside(path.resolve(own), resolved)) {
      throw new Error(`This folder contains, or is inside, LayerLoft's own data folder (${path.resolve(own)}). Pick the folder with your original models.`);
    }
  }
  return resolved;
}

/** Every file in a model folder (hidden ones left out), with paths relative to the folder's parent. */
async function collectModelFolderFiles(modelDir) {
  const out = [];
  const base = path.dirname(modelDir);
  async function walk(dir) {
    let entries;
    try { entries = await fsPromises.readdir(dir, { withFileTypes: true }); } catch (e) { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (isHidden(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) await walk(full);
      else if (e.isFile()) out.push({ path: full, relPath: path.relative(base, full).split(path.sep).join('/') });
    }
  }
  await walk(modelDir);
  return out;
}

/**
 * Finds the models in a source folder. Folder mode (the default): a folder that holds
 * model files, or generic subfolders like "stl files" with model files, is one model.
 * Loose files at the top of the source become one model per file name. File mode:
 * one model per file name, in every folder.
 */
async function findModels(root, { fileMode = false, onFolder = () => {}, isCancelled = () => false } = {}) {
  const models = [];

  async function walk(dir) {
    if (isCancelled()) return;
    let items;
    try {
      items = await fsPromises.readdir(dir, { withFileTypes: true });
    } catch (e) {
      return;
    }
    items = items.filter(i => !isHidden(i.name)).sort((a, b) => a.name.localeCompare(b.name));
    onFolder(dir);
    const isRoot = dir === root;
    const relDir = path.relative(root, dir).split(path.sep).join('/');

    const groupLoose = () => {
      for (const group of groupFilesByBaseName(items.filter(i => i.isFile()), dir)) {
        models.push({
          // Named after the model file, so Vase.MTL or Vase.png next to vase.obj doesn't name it.
          name: (group.modelFiles[0] || group).stem,
          folder: relDir,
          files: group.files.map(f => ({ path: f.filePath, relPath: f.filename }))
        });
      }
    };

    if (fileMode) {
      groupLoose();
      for (const item of items) if (item.isDirectory()) await walk(path.join(dir, item.name));
      return;
    }

    const hasDirectModelFiles = items.some(i => i.isFile() && MODEL_TRIGGER_EXTENSIONS.includes(path.extname(i.name).toLowerCase()));
    let hasInternalSubfolders = false;
    if (!isRoot && !hasDirectModelFiles) {
      for (const item of items) {
        if (item.isDirectory() && isModelInternalSubfolder(item.name) && await directoryContainsModelFiles(path.join(dir, item.name), 3)) {
          hasInternalSubfolders = true;
          break;
        }
      }
    }

    if (!isRoot && (hasDirectModelFiles || hasInternalSubfolders)) {
      models.push({
        name: path.basename(dir),
        folder: path.dirname(relDir) === '.' ? '' : path.dirname(relDir).split(path.sep).join('/'),
        modelFolder: relDir,
        files: await collectModelFolderFiles(dir)
      });
      return;
    }

    if (isRoot && hasDirectModelFiles) groupLoose();
    for (const item of items) if (item.isDirectory()) await walk(path.join(dir, item.name));
  }

  await walk(root);
  return models;
}

/** The main file of a found model, with its size and modification time. */
async function mainFileInfo(model) {
  const main = store.chooseMainFile(model.files.map(f => ({ ...f, relPath: store.safeRelPath(f.relPath) })));
  if (!main) return null;
  const stat = await fsPromises.stat(main.path);
  return { path: main.path, size: stat.size, mtime: Math.floor(stat.mtimeMs) };
}

function rememberSource(info, hash) {
  db.run(`INSERT INTO import_sources (source_key, file_size, file_mtime, content_hash) VALUES (?, ?, ?, ?)
          ON CONFLICT(source_key) DO UPDATE SET file_size=excluded.file_size, file_mtime=excluded.file_mtime, content_hash=excluded.content_hash, imported_at=datetime('now')`,
  [info.path, info.size, info.mtime, hash], true);
}

/**
 * Runs an import of one source folder to the end. Used by the background job and
 * by tests. Returns the final status.
 */
async function runImport(sourcePath, { userId = null, onModelImported = null } = {}) {
  if (job && job.running) {
    const err = new Error('An import is already running');
    err.code = 'RUNNING';
    throw err;
  }
  // Claim the job before the first await, so two imports can never run at once.
  const status = freshStatus(sourcePath);
  job = status;
  cancelRequested = false;
  const isCancelled = () => cancelRequested;

  let root;
  try {
    root = await validateSource(sourcePath);
    status.sourcePath = root;
    const modeRow = db.get("SELECT value FROM system_settings WHERE key = 'scan_grouping_mode'");
    const fileMode = !!(modeRow && String(modeRow.value).toLowerCase() === 'file');

    const models = await findModels(root, {
      fileMode,
      isCancelled,
      onFolder: dir => { status.foldersScanned++; status.current = path.relative(root, dir) || path.basename(root); }
    });
    status.modelsFound = models.length;
    // Model folders first: when a loose file is a copy of a folder's main file, the
    // stored model then takes the folder's name and all its files.
    models.sort((a, b) => (a.modelFolder ? 0 : 1) - (b.modelFolder ? 0 : 1));

    for (const model of models) {
      if (isCancelled()) break;
      status.current = model.modelFolder || model.files[0].relPath;
      try {
        const info = await mainFileInfo(model);
        if (!info) { status.skipped++; continue; }

        // Seen before with the same size and time: skip without reading it again.
        const seen = db.get('SELECT content_hash, file_size, file_mtime FROM import_sources WHERE source_key = ?', [info.path]);
        if (seen && seen.file_size === info.size && seen.file_mtime === info.mtime) {
          status.skipped++;
          continue;
        }

        const hash = await store.sha256File(info.path);
        const inDb = db.get('SELECT id FROM models WHERE content_hash = ?', [hash]);
        if (inDb) {
          // Same main file as a stored model: copy only files the store lacks.
          status.filesAdded += await store.addMissingFiles(inDb.id, model.files);
          rememberSource(info, hash);
          status.duplicates++;
          continue;
        }
        if (db.get('SELECT id FROM import_sources WHERE content_hash = ?', [hash])) {
          // Imported before and deleted in the app since then: leave it deleted.
          rememberSource(info, hash);
          status.skipped++;
          continue;
        }

        const result = await store.importModel({
          name: model.name,
          files: model.files,
          userId,
          source: {
            kind: 'folder',
            root,
            folder: model.folder,
            modelFolder: model.modelFolder || null,
            mainFile: path.relative(root, info.path).split(path.sep).join('/')
          }
        });
        if (result.status === 'duplicate') {
          status.filesAdded += await store.addMissingFiles(result.modelId, model.files);
        }
        rememberSource(info, result.hash);
        if (result.status === 'duplicate') {
          status.duplicates++;
        } else {
          status.imported++;
          if (status.importedModels.length < 200) status.importedModels.push({ id: result.modelId, name: result.name, hash: result.hash });
          if (onModelImported) await onModelImported(result, model);
        }
      } catch (err) {
        status.failed++;
        if (status.errors.length < 50) status.errors.push({ path: status.current, error: err.message });
        console.warn(`[Import] Could not import ${status.current}: ${err.message}`);
      }
      await new Promise(setImmediate);
    }
    status.cancelled = isCancelled();
  } catch (err) {
    status.error = err.message;
  } finally {
    db.saveDb();
    status.running = false;
    status.finishedAt = new Date().toISOString();
    status.current = '';
    lastJob = status;
    job = null;
    cancelRequested = false;
  }
  return status;
}

/** Starts an import in the background. Throws if the folder is unusable or an import is running. */
async function startImport(sourcePath, opts = {}) {
  if (job && job.running) {
    const err = new Error('An import is already running');
    err.code = 'RUNNING';
    throw err;
  }
  await validateSource(sourcePath);
  if (job && job.running) {
    const err = new Error('An import is already running');
    err.code = 'RUNNING';
    throw err;
  }
  const p = runImport(sourcePath, opts).catch(err => console.error('[Import] Import failed:', err));
  return { promise: p, status: getImportStatus() };
}

module.exports = {
  startImport,
  runImport,
  getImportStatus,
  forgetLastImport,
  cancelImport,
  findModels,
  validateSource
};
