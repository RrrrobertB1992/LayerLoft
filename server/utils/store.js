/**
 * Hash store: LayerLoft's own copy of imported models.
 *
 * Every imported model lives in one folder named by the SHA-256 of its main file:
 *
 *   <STORE_PATH>/ab/<hash>/
 *     files/<path>     the model's files, with their folder structure kept
 *     thumbs/<name>    thumbnails LayerLoft made (from G-code, 3MF, F3D or the browser)
 *     meta.json        name, description, category, tags and the file list
 *
 * The database maps names, categories and tags to the hash (models.content_hash).
 * meta.json holds the same facts, so the database can be rebuilt from the store.
 * Importing a file whose hash is already in the store never makes a second copy.
 */
const fs = require('fs');
const fsPromises = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');
const AdmZip = require('adm-zip');

const db = require('../database');
const { STORE_PATH } = require('../config');

const META_FILE = 'meta.json';
const META_SCHEMA = 1;
const STAGING_DIR = '.staging';
const HASH_RE = /^[0-9a-f]{64}$/;

// Main file choice, most important first. Same order the folder scanner uses.
// AMF, glTF and PLY came later and are at the end, so a model already in the store
// that has one of them beside its main file keeps the same main file and hash.
const MAIN_FILE_PRIORITY = ['.stl', '.3mf', '.step', '.stp', '.obj', '.f3d', '.scad', '.zip', '.7z', '.rar', '.gcode', '.bgcode', '.amf', '.glb', '.gltf', '.ply'];
const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif'];
const COVER_NAMES = ['cover', 'thumbnail', 'thumb', 'preview', 'image'];

function getFileType(filename) {
  return require('./library').getFileType(filename);
}

function storeRoot() {
  return path.resolve(STORE_PATH);
}

function hashDirFor(hash) {
  if (!HASH_RE.test(hash)) throw new Error(`Not a SHA-256 hash: ${hash}`);
  return path.join(storeRoot(), hash.slice(0, 2), hash);
}

/** True when an absolute path is inside the hash store. */
function isInStore(absPath) {
  if (!absPath) return false;
  const root = storeRoot();
  const resolved = path.resolve(String(absPath).split('::')[0]);
  return resolved.startsWith(root + path.sep);
}

/** The hash folder that holds an absolute path in the store, or null. */
function hashDirOf(absPath) {
  if (!isInStore(absPath)) return null;
  const rel = path.relative(storeRoot(), path.resolve(String(absPath).split('::')[0])).split(path.sep);
  if (rel.length < 2 || !HASH_RE.test(rel[1]) || rel[0] !== rel[1].slice(0, 2)) return null;
  return path.join(storeRoot(), rel[0], rel[1]);
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath, { highWaterMark: 1024 * 1024 });
    stream.on('data', chunk => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function sha256FileSync(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(1024 * 1024);
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) hash.update(buf.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

/** Copies a file and hashes what was read, in one pass. Never touches the source. */
async function copyAndHash(src, dest) {
  await fsPromises.mkdir(path.dirname(dest), { recursive: true });
  const hash = crypto.createHash('sha256');
  const read = fs.createReadStream(src, { highWaterMark: 1024 * 1024 });
  read.on('data', chunk => hash.update(chunk));
  await pipeline(read, fs.createWriteStream(dest, { flags: 'wx' }));
  return hash.digest('hex');
}

/** Turns a relative path from a source folder or upload into a safe path below files/. */
function safeRelPath(relPath, fallbackName) {
  const parts = String(relPath || '')
    .replace(/\\/g, '/')
    .split('/')
    .map(p => p.replace(/[<>:"|?*\x00-\x1f]/g, '_').trim())
    .filter(p => p && p !== '.' && p !== '..');
  if (!parts.length) parts.push(path.basename(String(fallbackName || 'file')) || 'file');
  return parts.join('/');
}

function extOf(name) {
  return path.extname(name).toLowerCase();
}

/**
 * Picks the main file of a model: the most important model format first, then the
 * file nearest the top of the folder, then the first by name. The same set of files
 * always gives the same main file, so the same model always gets the same hash.
 */
function chooseMainFile(files) {
  const candidates = files.filter(f => MAIN_FILE_PRIORITY.includes(extOf(f.relPath)));
  if (!candidates.length) return null;
  const depth = f => f.relPath.split('/').length;
  return [...candidates].sort((a, b) =>
    MAIN_FILE_PRIORITY.indexOf(extOf(a.relPath)) - MAIN_FILE_PRIORITY.indexOf(extOf(b.relPath)) ||
    depth(a) - depth(b) ||
    (a.relPath.toLowerCase() < b.relPath.toLowerCase() ? -1 : a.relPath.toLowerCase() > b.relPath.toLowerCase() ? 1 : 0)
  )[0];
}

/** Picks the image to show for a model: one named like the main file or "cover", else the first. */
function chooseCoverImage(files, mainFile) {
  const images = files.filter(f => IMAGE_EXTENSIONS.includes(extOf(f.relPath)));
  if (!images.length) return null;
  const mainStem = mainFile ? path.parse(mainFile.relPath).name.toLowerCase() : null;
  const stem = f => path.parse(f.relPath).name.toLowerCase();
  return images.find(f => mainStem && (stem(f) === mainStem || stem(f).startsWith(mainStem + '_') || stem(f).startsWith(mainStem + '-')))
    || images.find(f => COVER_NAMES.includes(stem(f)))
    || [...images].sort((a, b) => a.relPath.localeCompare(b.relPath))[0];
}

function readMeta(hashDir) {
  const raw = fs.readFileSync(path.join(hashDir, META_FILE), 'utf8');
  const meta = JSON.parse(raw);
  if (!meta || typeof meta !== 'object' || !HASH_RE.test(meta.hash || '')) {
    throw new Error(`${path.join(hashDir, META_FILE)} is not a LayerLoft meta.json`);
  }
  return meta;
}

/** Writes meta.json through a temporary file, so a crash never leaves half a file. */
function writeMeta(hashDir, meta) {
  const target = path.join(hashDir, META_FILE);
  const tmp = path.join(hashDir, `.${META_FILE}.${process.pid}.${Date.now()}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(meta, null, 2) + '\n');
  fs.renameSync(tmp, target);
}

// Serialises imports so two imports of the same file can't race for one hash folder.
let importQueue = Promise.resolve();
function serialised(fn) {
  const run = importQueue.then(fn, fn);
  importQueue = run.catch(() => {});
  return run;
}

function categoryIdForName(name) {
  if (!name) return null;
  const existing = db.get('SELECT id FROM categories WHERE name = ?', [name]);
  if (existing) return existing.id;
  const r = db.run('INSERT INTO categories (name) VALUES (?)', [name], true);
  return r.lastId;
}

function setModelTags(modelId, tagNames) {
  for (const raw of tagNames || []) {
    const t = String(raw || '').trim();
    if (!t) continue;
    db.run('INSERT OR IGNORE INTO tags (name) VALUES (?)', [t], true);
    const tag = db.get('SELECT id FROM tags WHERE name = ?', [t]);
    if (tag) db.run('INSERT OR IGNORE INTO model_tags (model_id, tag_id) VALUES (?, ?)', [modelId, tag.id], true);
  }
}

function zipScanningEnabled() {
  const row = db.get("SELECT value FROM system_settings WHERE key = 'scan_zip_archives'");
  return !row || row.value === 'true' || row.value === '1';
}

/** Adds the files inside a stored ZIP as entries of the model, like the folder scanner does. */
function indexZipEntries(modelId, zipAbs, userId) {
  if (!zipScanningEnabled()) return;
  let stat;
  try { stat = fs.statSync(zipAbs); } catch (e) { return; }
  if (stat.size > 300 * 1024 * 1024) return;
  const { SUPPORTED_EXTENSIONS, IMAGE_EXTENSIONS: IMG } = require('./library');
  try {
    const zip = new AdmZip(zipAbs);
    for (const entry of zip.getEntries()) {
      if (entry.isDirectory) continue;
      const ext = extOf(entry.entryName);
      if (!SUPPORTED_EXTENSIONS.includes(ext) && !IMG.includes(ext)) continue;
      const virtualPath = zipAbs + '::' + entry.entryName;
      if (db.get('SELECT id FROM files WHERE library_path = ?', [virtualPath])) continue;
      db.run('INSERT INTO files (model_id, filename, original_name, file_type, file_size, library_path, is_archive_entry, archive_entry_path, user_id) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)',
        [modelId, entry.name, entry.entryName, getFileType(entry.name), entry.header.size, virtualPath, entry.entryName, userId || null], true);
    }
  } catch (e) {
    console.warn(`[Store] Could not read ZIP ${zipAbs}: ${e.message}`);
  }
}

/**
 * Adds a database entry for a hash folder from its meta.json. Used when a folder is in
 * the store but not in the database (an import that was interrupted after copying, a
 * model deleted without its files, or a database rebuild).
 */
function registerFromMeta(hashDir, { userId = null } = {}) {
  const meta = readMeta(hashDir);
  if (path.basename(hashDir) !== meta.hash) {
    throw new Error(`meta.json in ${hashDir} names hash ${meta.hash}, which does not match its folder`);
  }
  const existing = db.get('SELECT id FROM models WHERE content_hash = ?', [meta.hash]);
  if (existing) return { modelId: existing.id, created: false, meta };

  const owner = userId != null ? userId : (meta.userId != null && db.get('SELECT id FROM users WHERE id = ?', [meta.userId]) ? meta.userId : null);
  const categoryId = categoryIdForName(meta.category);
  const r = db.run(
    `INSERT INTO models (name, description, print_tips, source_url, category_id, custom_meta, user_id, library_path, thumbnail, content_hash${meta.importedAt ? ', created_at' : ''})
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?${meta.importedAt ? ', ?' : ''})`,
    [
      meta.name || meta.hash.slice(0, 12),
      meta.description || '',
      meta.printTips || '',
      meta.sourceUrl || '',
      categoryId,
      JSON.stringify(meta.customMeta || {}),
      owner,
      hashDir,
      meta.thumbnail || null,
      meta.hash,
      ...(meta.importedAt ? [String(meta.importedAt).replace('T', ' ').replace(/\.\d+Z$|Z$/, '')] : [])
    ],
    true
  );
  const modelId = r.lastId;
  if (meta.creator || meta.license) {
    db.run('UPDATE models SET creator = ?, license = ? WHERE id = ?', [meta.creator || null, meta.license || null, modelId]);
  }
  setModelTags(modelId, meta.tags);

  for (const f of meta.files || []) {
    const rel = safeRelPath(f.path);
    const abs = path.join(hashDir, rel);
    if (!abs.startsWith(hashDir + path.sep)) continue;
    if (db.get('SELECT id FROM files WHERE library_path = ?', [abs])) continue;
    db.run(
      'INSERT INTO files (model_id, filename, original_name, file_type, file_size, metadata, library_path, thumbnail, content_hash, user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [modelId, path.basename(rel), f.originalName || path.basename(rel), f.type || getFileType(rel), f.size || 0,
        f.metadata ? JSON.stringify(f.metadata) : null, abs, f.thumbnail || null, f.sha256 || null, owner],
      true
    );
    if ((f.type || getFileType(rel)) === 'zip') indexZipEntries(modelId, abs, owner);
  }
  if (meta.previewFile) {
    const preview = db.get('SELECT id FROM files WHERE model_id = ? AND library_path = ?', [modelId, path.join(hashDir, safeRelPath(meta.previewFile))]);
    if (preview) db.run('UPDATE models SET preview_file_id = ? WHERE id = ?', [preview.id, modelId], true);
  }
  return { modelId, created: true, meta };
}

/** Makes a thumbnail from a G-code, 3MF or F3D file into thumbs/. Returns 'thumbs/<name>' or null. */
function extractThumbnail(absFile, thumbsDir) {
  const ft = getFileType(absFile);
  let name = null;
  try {
    fs.mkdirSync(thumbsDir, { recursive: true });
    if (ft === 'gcode') name = require('./gcode').extractGcodeThumbnail(absFile, thumbsDir);
    else if (ft === '3mf') name = require('./3mf').extract3mfThumbnail(absFile, thumbsDir);
    else if (ft === 'f3d') name = require('./f3d').extractF3dThumbnail(absFile, thumbsDir);
  } catch (e) {
    name = null;
  }
  return name ? `thumbs/${name}` : null;
}

/** Folders and files a ZIP made on a Mac or by a tool carries but nobody meant as content. */
function isHiddenZipEntry(entryName) {
  return String(entryName).replace(/\\/g, '/').split('/').some(p => p.startsWith('.') || p === '__MACOSX');
}

const ZIP_COVER_MAX_BYTES = 20 * 1024 * 1024;

/**
 * Copies a picture from inside a ZIP into thumbs/, for a model that has no other
 * cover. A picture named like a cover (cover, thumbnail, thumb, preview, image)
 * wins, then the one nearest the top of the ZIP, then the first by name.
 * Returns 'thumbs/<name>' or null. Only reads the ZIP.
 */
function extractZipCover(zipAbs, thumbsDir) {
  try {
    if (fs.statSync(zipAbs).size > 300 * 1024 * 1024) return null;
    const zip = new AdmZip(zipAbs);
    const norm = e => e.entryName.replace(/\\/g, '/');
    const images = zip.getEntries().filter(e => !e.isDirectory
      && IMAGE_EXTENSIONS.includes(extOf(e.entryName))
      && !isHiddenZipEntry(e.entryName)
      && e.header.size > 0 && e.header.size <= ZIP_COVER_MAX_BYTES);
    if (!images.length) return null;
    const rank = e => {
      const i = COVER_NAMES.indexOf(path.posix.parse(norm(e)).name.toLowerCase());
      return i === -1 ? COVER_NAMES.length : i;
    };
    const depth = e => norm(e).split('/').length;
    images.sort((a, b) => rank(a) - rank(b) || depth(a) - depth(b) || norm(a).localeCompare(norm(b)));
    const pick = images[0];
    const data = pick.getData();
    if (!data || !data.length) return null;
    fs.mkdirSync(thumbsDir, { recursive: true });
    const base = safeRelPath(path.posix.basename(norm(pick)), 'cover.png').split('/').pop();
    let name = `zip-${base}`;
    for (let n = 1; fs.existsSync(path.join(thumbsDir, name)); n++) {
      const ext = path.extname(base);
      name = `zip-${base.slice(0, base.length - ext.length)}_${n}${ext}`;
    }
    fs.writeFileSync(path.join(thumbsDir, name), data);
    return `thumbs/${name}`;
  } catch (e) {
    console.warn(`[Store] Could not take a cover picture from ZIP ${zipAbs}: ${e.message}`);
    return null;
  }
}

/**
 * Imports one model into the store.
 *
 * @param {object} opts
 * @param {string} opts.name          display name
 * @param {Array<{path:string, relPath:string}>} opts.files  source files; relPath is kept below files/
 * @param {object} [opts.source]      where it came from, written to meta.json
 * @param {number} [opts.userId]
 * @param {string} [opts.description]
 * @param {string} [opts.category]    category name
 * @param {string[]} [opts.tags]
 * @returns {Promise<{status:'imported'|'duplicate'|'restored', modelId:number, hash:string, name:string}>}
 */
function importModel(opts) {
  return serialised(() => importModelNow(opts));
}

async function importModelNow({ name, files, source = null, userId = null, description = '', category = null, tags = [], autoSort = true }) {
  if (!Array.isArray(files) || !files.length) throw new Error('No files to import');
  const items = files.map(f => ({ path: path.resolve(f.path), relPath: safeRelPath(f.relPath, f.path) }));

  // Two source files that map to the same name below files/ get a number added.
  const seen = new Set();
  for (const it of items) {
    let rel = it.relPath;
    let n = 1;
    while (seen.has(rel.toLowerCase())) {
      const ext = path.extname(it.relPath);
      rel = `${it.relPath.slice(0, it.relPath.length - ext.length)}_${n++}${ext}`;
    }
    seen.add(rel.toLowerCase());
    it.relPath = rel;
  }

  const main = chooseMainFile(items);
  if (!main) throw new Error('None of these files is a 3D model, so there is nothing to identify the model by');

  const hash = await sha256File(main.path);
  const hashDir = hashDirFor(hash);

  const existing = db.get('SELECT id, name FROM models WHERE content_hash = ?', [hash]);
  if (existing) {
    return { status: 'duplicate', modelId: existing.id, hash, name: existing.name };
  }

  if (fs.existsSync(path.join(hashDir, META_FILE))) {
    const { modelId, meta } = registerFromMeta(hashDir, { userId });
    db.saveDb();
    return { status: 'restored', modelId, hash, name: meta.name };
  }

  // Copy into a staging folder first, then move it into place in one rename, so the
  // store never holds a half-copied model under its real hash.
  const stagingRoot = path.join(storeRoot(), STAGING_DIR);
  await fsPromises.mkdir(stagingRoot, { recursive: true });
  const staging = path.join(stagingRoot, `${hash}-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
  await fsPromises.mkdir(path.join(staging, 'files'), { recursive: true });

  try {
    const metaFiles = [];
    for (const it of items) {
      const dest = path.join(staging, 'files', it.relPath);
      if (!dest.startsWith(path.join(staging, 'files') + path.sep)) throw new Error(`Unsafe file name: ${it.relPath}`);
      const fileHash = await copyAndHash(it.path, dest);
      if (it === main && fileHash !== hash) {
        throw new Error(`${it.path} changed while it was being copied. Nothing was imported.`);
      }
      const stat = await fsPromises.stat(dest);
      const entry = { path: `files/${it.relPath}`, originalName: it.relPath, type: getFileType(it.relPath), size: stat.size, sha256: fileHash };
      if (entry.type === 'gcode') {
        try {
          const gmeta = require('./gcode').parseGcodeMetadata(dest);
          if (gmeta) entry.metadata = gmeta;
        } catch (e) { /* no metadata */ }
      }
      metaFiles.push(entry);
    }

    // Thumbnail: an image that came with the model, else one made from a sliced or 3MF file.
    let thumbnail = null;
    const cover = chooseCoverImage(items, main);
    if (cover) thumbnail = `files/${cover.relPath}`;
    for (const entry of metaFiles) {
      if (!['gcode', '3mf', 'f3d'].includes(entry.type)) continue;
      const t = extractThumbnail(path.join(staging, entry.path), path.join(staging, 'thumbs'));
      if (t) {
        entry.thumbnail = t;
        if (!thumbnail) thumbnail = t;
      }
    }
    // Else a picture inside a ZIP (for example thumbnail.png), the main file's ZIP first.
    if (!thumbnail) {
      const zips = metaFiles.filter(e => e.type === 'zip').sort((x, y) => (y.path === `files/${main.relPath}`) - (x.path === `files/${main.relPath}`));
      for (const entry of zips) {
        thumbnail = extractZipCover(path.join(staging, entry.path), path.join(staging, 'thumbs'));
        if (thumbnail) break;
      }
    }

    // Automatic sorting: rules fill in the category when none was given, and add tags.
    let autoSorted = null;
    if (autoSort) {
      try {
        const sorted = require('./sorting').classify({
          name: name || path.parse(main.relPath).name,
          mainFile: main.relPath,
          folders: [source && source.folder, path.posix.dirname(main.relPath) === '.' ? null : path.posix.dirname(main.relPath)]
        });
        autoSorted = { category: sorted.category, matched: sorted.matched, reason: sorted.reason, tags: sorted.tags };
        if (!category) category = sorted.category;
        tags = [...(tags || []), ...sorted.tags];
      } catch (e) {
        console.warn(`[Store] Automatic sorting failed for ${main.relPath}: ${e.message}`);
      }
    }

    const now = new Date().toISOString();
    const meta = {
      layerloft: META_SCHEMA,
      hash,
      name: String(name || path.parse(main.relPath).name).trim() || path.parse(main.relPath).name,
      description: description || '',
      category: category || null,
      tags: [...new Set((tags || []).map(t => String(t).trim()).filter(Boolean))].sort(),
      mainFile: `files/${main.relPath}`,
      thumbnail,
      importedAt: now,
      updatedAt: now,
      userId: userId || null,
      source: source || null,
      autoSorted,
      files: metaFiles
    };
    writeMeta(staging, meta);

    await fsPromises.mkdir(path.dirname(hashDir), { recursive: true });
    try {
      await fsPromises.rename(staging, hashDir);
    } catch (err) {
      if (fs.existsSync(path.join(hashDir, META_FILE))) {
        // Another process stored the same model a moment ago: keep that copy.
        await fsPromises.rm(staging, { recursive: true, force: true });
      } else {
        throw err;
      }
    }
  } catch (err) {
    await fsPromises.rm(staging, { recursive: true, force: true }).catch(() => {});
    throw err;
  }

  const { modelId, meta } = registerFromMeta(hashDir, { userId });
  db.saveDb();
  return { status: 'imported', modelId, hash, name: meta.name };
}

/**
 * Writes meta.json again from the database, for a model in the store, so that the
 * store keeps the current name, description, category, tags, thumbnail and files.
 * Facts the database does not hold (the import source, the import time) are kept.
 */
function syncMetaFromDb(modelId) {
  const model = db.get('SELECT m.*, c.name AS category_name FROM models m LEFT JOIN categories c ON m.category_id = c.id WHERE m.id = ?', [modelId]);
  if (!model || !model.content_hash || !model.library_path) return false;
  const hashDir = hashDirOf(path.join(model.library_path, META_FILE));
  if (!hashDir || !fs.existsSync(hashDir)) return false;

  let meta;
  try { meta = readMeta(hashDir); } catch (e) { meta = { layerloft: META_SCHEMA, hash: model.content_hash }; }

  const files = db.all('SELECT * FROM files WHERE model_id = ? AND (is_archive_entry IS NULL OR is_archive_entry = 0) ORDER BY id', [modelId]);
  const oldByPath = new Map((meta.files || []).map(f => [f.path, f]));
  meta.files = files
    .filter(f => f.library_path && f.library_path.startsWith(hashDir + path.sep))
    .map(f => {
      const rel = path.relative(hashDir, f.library_path).split(path.sep).join('/');
      const old = oldByPath.get(rel) || {};
      const entry = { ...old, path: rel, originalName: f.original_name || old.originalName || path.basename(rel), type: f.file_type, size: f.file_size };
      if (f.content_hash) entry.sha256 = f.content_hash;
      if (f.thumbnail && /^thumbs\//.test(f.thumbnail)) entry.thumbnail = f.thumbnail;
      if (f.metadata) { try { entry.metadata = JSON.parse(f.metadata); } catch (e) { /* keep old */ } }
      return entry;
    });

  meta.name = model.name;
  meta.description = model.description || '';
  meta.printTips = model.print_tips || '';
  meta.sourceUrl = model.source_url || '';
  meta.creator = model.creator || '';
  meta.license = model.license || '';
  try { meta.customMeta = JSON.parse(model.custom_meta || '{}'); } catch (e) { meta.customMeta = {}; }
  meta.category = model.category_name || null;
  meta.tags = db.all('SELECT t.name FROM tags t JOIN model_tags mt ON mt.tag_id = t.id WHERE mt.model_id = ? ORDER BY t.name', [modelId]).map(t => t.name);
  if (!model.thumbnail) meta.thumbnail = null;
  else if (/^(files|thumbs)\//.test(model.thumbnail)) meta.thumbnail = model.thumbnail;
  // A thumbnail kept in uploads/ can't be restored from the store, so meta.json keeps the last one it can.
  const preview = model.preview_file_id ? db.get('SELECT library_path FROM files WHERE id = ? AND model_id = ?', [model.preview_file_id, modelId]) : null;
  if (preview && preview.library_path && preview.library_path.startsWith(hashDir + path.sep)) {
    meta.previewFile = path.relative(hashDir, preview.library_path).split(path.sep).join('/');
  } else delete meta.previewFile;
  const parent = model.parent_id ? db.get('SELECT content_hash FROM models WHERE id = ?', [model.parent_id]) : null;
  if (parent && parent.content_hash) meta.parentHash = parent.content_hash; else delete meta.parentHash;
  meta.userId = model.user_id || null;
  meta.updatedAt = new Date().toISOString();
  writeMeta(hashDir, meta);
  return true;
}

/**
 * Adds to a stored model the files of another copy of it that the store does not hold
 * yet (compared by SHA-256), for example a G-code that sits next to the same STL on a
 * drive. Files already there are left alone. Returns the number of files added.
 */
function addMissingFiles(modelId, files) {
  return serialised(() => addMissingFilesNow(modelId, files));
}

async function addMissingFilesNow(modelId, files) {
  const model = db.get('SELECT id, user_id, library_path, content_hash, thumbnail FROM models WHERE id = ?', [modelId]);
  if (!model || !model.content_hash || !model.library_path) return 0;
  const hashDir = hashDirOf(path.join(model.library_path, META_FILE));
  if (!hashDir || !fs.existsSync(hashDir)) return 0;
  const filesRoot = path.join(hashDir, 'files');

  const have = new Set(db.all('SELECT content_hash FROM files WHERE model_id = ? AND content_hash IS NOT NULL', [modelId]).map(r => r.content_hash));
  let added = 0;
  let newThumb = null;
  for (const f of files) {
    const src = path.resolve(f.path);
    const fileHash = await sha256File(src);
    if (have.has(fileHash)) continue;

    let rel = safeRelPath(f.relPath, f.path);
    let n = 1;
    while (fs.existsSync(path.join(filesRoot, rel))) {
      const base = safeRelPath(f.relPath, f.path);
      const ext = path.extname(base);
      rel = `${base.slice(0, base.length - ext.length)}_${n++}${ext}`;
    }
    const dest = path.join(filesRoot, rel);
    if (!dest.startsWith(filesRoot + path.sep)) continue;
    const copiedHash = await copyAndHash(src, dest);
    if (copiedHash !== fileHash) {
      await fsPromises.rm(dest, { force: true });
      throw new Error(`${src} changed while it was being copied`);
    }
    const stat = await fsPromises.stat(dest);
    const type = getFileType(rel);
    let metadata = null;
    if (type === 'gcode') {
      try { metadata = require('./gcode').parseGcodeMetadata(dest) || null; } catch (e) { /* no metadata */ }
    }
    let thumb = null;
    if (['gcode', '3mf', 'f3d'].includes(type)) thumb = extractThumbnail(dest, path.join(hashDir, 'thumbs'));
    if (!newThumb) newThumb = thumb || (IMAGE_EXTENSIONS.includes(extOf(rel)) ? `files/${rel}` : null);
    if (!newThumb && !model.thumbnail && type === 'zip') newThumb = extractZipCover(dest, path.join(hashDir, 'thumbs'));
    db.run(
      'INSERT INTO files (model_id, filename, original_name, file_type, file_size, metadata, library_path, thumbnail, content_hash, user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [modelId, path.basename(rel), rel, type, stat.size, metadata ? JSON.stringify(metadata) : null, dest, thumb, fileHash, model.user_id || null],
      true
    );
    if (type === 'zip') indexZipEntries(modelId, dest, model.user_id);
    have.add(fileHash);
    added++;
  }
  if (added) {
    if (!model.thumbnail && newThumb) db.run('UPDATE models SET thumbnail = ? WHERE id = ?', [newThumb, modelId], true);
    syncMetaFromDb(modelId);
    db.saveDb();
  }
  return added;
}

/**
 * Runs the sorting rules again over stored models that are in the unsorted category
 * (or have none), for example after the rules were edited. Models that now match a
 * rule get its category and tags; the rest stay where they are. Models in any other
 * category are never touched.
 */
function sortUnsorted() {
  return serialised(async () => {
    const sorting = require('./sorting');
    const { compiled } = sorting.loadRules();
    const unsortedId = db.get('SELECT id FROM categories WHERE name = ?', [compiled.unsortedCategory]);
    const models = db.all(
      `SELECT id, name, library_path FROM models WHERE content_hash IS NOT NULL AND (category_id IS NULL${unsortedId ? ' OR category_id = ?' : ''})`,
      unsortedId ? [unsortedId.id] : []
    );
    const result = { checked: models.length, sorted: 0, stillUnsorted: 0, categories: {} };
    for (const m of models) {
      let meta = null;
      try { meta = readMeta(m.library_path); } catch (e) { /* use the database only */ }
      const main = meta && meta.mainFile ? meta.mainFile.replace(/^files\//, '') : null;
      const sorted = sorting.classify({
        name: m.name,
        mainFile: main,
        folders: [meta && meta.source && meta.source.folder, main && path.posix.dirname(main) !== '.' ? path.posix.dirname(main) : null]
      }, compiled);
      if (!sorted.matched) {
        db.run('UPDATE models SET category_id = ? WHERE id = ? AND category_id IS NULL', [categoryIdForName(compiled.unsortedCategory), m.id], true);
        syncMetaFromDb(m.id);
        result.stillUnsorted++;
        continue;
      }
      db.run('UPDATE models SET category_id = ?, updated_at = datetime(\'now\') WHERE id = ?', [categoryIdForName(sorted.category), m.id], true);
      setModelTags(m.id, sorted.tags);
      if (meta) {
        try {
          meta.autoSorted = { category: sorted.category, matched: true, reason: sorted.reason, tags: sorted.tags };
          writeMeta(m.library_path, meta);
        } catch (e) { /* syncMetaFromDb below still updates category and tags */ }
      }
      syncMetaFromDb(m.id);
      result.sorted++;
      result.categories[sorted.category] = (result.categories[sorted.category] || 0) + 1;
    }
    db.saveDb();
    return result;
  });
}

/**
 * Where an existing file row's file is now: its library_path, or its name in uploads/.
 * Returns null for a file that can't be read (for example on a drive that is unplugged).
 */
function legacyFileSource(file) {
  const { UPLOADS_DIR } = require('../config');
  const candidates = [];
  if (file.library_path && !file.library_path.includes('::')) candidates.push(file.library_path);
  if (file.filename) candidates.push(path.join(UPLOADS_DIR, path.basename(file.filename)));
  for (const c of candidates) {
    try { if (fs.statSync(c).isFile()) return c; } catch (e) { /* try the next */ }
  }
  return null;
}

/** The path a legacy file keeps below files/: its path inside the model's old folder, else its name. */
function legacyRelPath(file, src, oldDir) {
  if (oldDir) {
    const rel = path.relative(oldDir, src);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return safeRelPath(rel.split(path.sep).join('/'), src);
  }
  return safeRelPath(path.basename(file.original_name || file.filename || src), src);
}

/** A thumbnail kept in uploads/ (or next to the model's old files), as an absolute path. */
function legacyThumbSource(thumb, oldDir) {
  if (!thumb || /^https?:/.test(thumb) || /^(files|thumbs)\//.test(thumb)) return null;
  const { UPLOADS_DIR } = require('../config');
  const candidates = [path.join(UPLOADS_DIR, path.basename(thumb))];
  if (oldDir) candidates.push(path.join(oldDir, thumb));
  for (const c of candidates) {
    try { if (fs.statSync(c).isFile()) return c; } catch (e) { /* next */ }
  }
  return null;
}

/**
 * Moves a model that is not in the store yet into the store, keeping its id, so its
 * tags, collections, print history and shares stay as they are. Used for files
 * uploaded to a model (the Upload button) and for copying models from the old
 * library folder into the store.
 *
 * Every file is copied, never moved: the old copies in the library folder or in
 * uploads/ stay where they are. The database only changes after the hash folder is
 * complete, so a failure leaves the model exactly as it was.
 *
 * @param {number} modelId
 * @param {object} [opts]
 * @param {Array<{path:string, relPath:string}>} [opts.newFiles]  files uploaded just now
 * @param {boolean} [opts.autoSort]  run the sorting rules (category only when it has none)
 * @param {object} [opts.source]     written to meta.json
 * @returns {Promise<{status:'stored'|'duplicate'|'skipped', modelId:number, hash?:string, reason?:string, added?:number, removedModelId?:number, fileIds?:number[]}>}
 */
function adoptModel(modelId, opts) {
  return serialised(() => adoptModelNow(modelId, opts));
}

async function adoptModelNow(modelId, { newFiles = [], autoSort = true, source = null } = {}) {
  const model = db.get('SELECT m.*, c.name AS category_name FROM models m LEFT JOIN categories c ON c.id = m.category_id WHERE m.id = ?', [modelId]);
  if (!model) throw new Error('Model not found');
  if (model.content_hash) return { status: 'skipped', modelId, reason: 'already in the store' };

  let oldDir = null;
  if (model.library_path) {
    try { oldDir = fs.statSync(model.library_path).isDirectory() ? path.resolve(model.library_path) : path.dirname(path.resolve(model.library_path)); } catch (e) { oldDir = null; }
  }

  const legacyRows = db.all('SELECT * FROM files WHERE model_id = ? AND (is_archive_entry IS NULL OR is_archive_entry = 0) ORDER BY id', [modelId]);
  const items = [];
  const missing = [];
  for (const row of legacyRows) {
    const src = legacyFileSource(row);
    if (!src) { missing.push(row.original_name || row.filename); continue; }
    items.push({ path: src, relPath: legacyRelPath(row, src, oldDir), row });
  }
  if (missing.length) {
    return { status: 'skipped', modelId, reason: `${missing.length} of its files can't be read (${missing.slice(0, 3).join(', ')}${missing.length > 3 ? ', …' : ''})` };
  }
  for (const f of newFiles) items.push({ path: path.resolve(f.path), relPath: safeRelPath(f.relPath, f.path), row: null });
  if (!items.length) return { status: 'skipped', modelId, reason: 'it has no files' };

  // Two files that map to the same name below files/ get a number added.
  const seen = new Set();
  for (const it of items) {
    let rel = it.relPath;
    let n = 1;
    while (seen.has(rel.toLowerCase())) {
      const ext = path.extname(it.relPath);
      rel = `${it.relPath.slice(0, it.relPath.length - ext.length)}_${n++}${ext}`;
    }
    seen.add(rel.toLowerCase());
    it.relPath = rel;
  }

  const main = chooseMainFile(items);
  if (!main) {
    return { status: 'skipped', modelId, reason: 'none of its files is a 3D model, so there is nothing to identify it by' };
  }
  const hash = await sha256File(main.path);
  const hashDir = hashDirFor(hash);

  // The same main file is already in the store under another model.
  let other = db.get('SELECT id, name FROM models WHERE content_hash = ?', [hash]);
  if (!other && fs.existsSync(path.join(hashDir, META_FILE))) {
    const { modelId: restoredId } = registerFromMeta(hashDir, { userId: model.user_id });
    other = db.get('SELECT id, name FROM models WHERE id = ?', [restoredId]);
  }
  if (other) {
    if (legacyRows.length) {
      // A model with files of its own is never merged away: it stays where it is.
      return { status: 'skipped', modelId, duplicateOf: other.id, reason: `its main file is already in the store as "${other.name}"` };
    }
    // A model made a moment ago for this upload: the files go to the model that has them,
    // with the tags typed in for the new one, and the empty new model is removed.
    const added = await addMissingFilesNow(other.id, newFiles);
    const tagNames = db.all('SELECT t.name FROM tags t JOIN model_tags mt ON mt.tag_id = t.id WHERE mt.model_id = ?', [modelId]).map(t => t.name);
    if (tagNames.length) { setModelTags(other.id, tagNames); syncMetaFromDb(other.id); }
    const inUse = db.get('SELECT (SELECT COUNT(*) FROM files WHERE model_id = ?) + (SELECT COUNT(*) FROM project_models WHERE model_id = ?) + (SELECT COUNT(*) FROM print_history WHERE model_id = ?) + (SELECT COUNT(*) FROM shares WHERE model_id = ?) + (SELECT COUNT(*) FROM models WHERE parent_id = ?) AS n', [modelId, modelId, modelId, modelId, modelId]);
    let removedModelId;
    if (!inUse || !inUse.n) {
      db.run('DELETE FROM model_tags WHERE model_id = ?', [modelId], true);
      db.run('DELETE FROM models WHERE id = ?', [modelId], true);
      removedModelId = modelId;
    }
    db.saveDb();
    return { status: 'duplicate', modelId: other.id, name: other.name, hash, added, removedModelId };
  }

  const stagingRoot = path.join(storeRoot(), STAGING_DIR);
  await fsPromises.mkdir(stagingRoot, { recursive: true });
  const staging = path.join(stagingRoot, `${hash}-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
  await fsPromises.mkdir(path.join(staging, 'files'), { recursive: true });

  const thumbCopies = new Map(); // old thumbnail value -> 'thumbs/<name>'
  const copyThumb = async (thumb) => {
    if (!thumb) return null;
    if (thumbCopies.has(thumb)) return thumbCopies.get(thumb);
    let value = null;
    const imageItem = items.find(it => it.row && (it.row.filename === thumb || path.basename(it.path) === thumb));
    if (imageItem) value = `files/${imageItem.relPath}`;
    else {
      const src = legacyThumbSource(thumb, oldDir);
      if (src) {
        const name = path.basename(src);
        await fsPromises.mkdir(path.join(staging, 'thumbs'), { recursive: true });
        await fsPromises.copyFile(src, path.join(staging, 'thumbs', name));
        value = `thumbs/${name}`;
      }
    }
    thumbCopies.set(thumb, value);
    return value;
  };

  let meta;
  try {
    const metaFiles = [];
    for (const it of items) {
      const dest = path.join(staging, 'files', it.relPath);
      if (!dest.startsWith(path.join(staging, 'files') + path.sep)) throw new Error(`Unsafe file name: ${it.relPath}`);
      it.sha256 = await copyAndHash(it.path, dest);
      if (it === main && it.sha256 !== hash) throw new Error(`${it.path} changed while it was being copied. Nothing was changed.`);
      it.size = (await fsPromises.stat(dest)).size;
      it.dest = path.join(hashDir, 'files', it.relPath);
      it.type = getFileType(it.relPath);
      const entry = { path: `files/${it.relPath}`, originalName: it.row ? (it.row.original_name || it.relPath) : it.relPath, type: it.type, size: it.size, sha256: it.sha256 };
      if (it.type === 'gcode') {
        try {
          const g = it.row && it.row.metadata ? JSON.parse(it.row.metadata) : require('./gcode').parseGcodeMetadata(dest);
          if (g) { entry.metadata = g; it.metadata = g; }
        } catch (e) { /* no metadata */ }
      }
      // Thumbnails: the file's own one (copied from uploads/), else one made now.
      it.thumbnail = it.row ? await copyThumb(it.row.thumbnail) : null;
      if (!it.thumbnail && ['gcode', '3mf', 'f3d'].includes(it.type)) it.thumbnail = extractThumbnail(dest, path.join(staging, 'thumbs'));
      if (it.thumbnail) entry.thumbnail = it.thumbnail;
      metaFiles.push(entry);
    }

    let thumbnail = await copyThumb(model.thumbnail);
    if (!thumbnail) {
      const cover = chooseCoverImage(items, main);
      if (cover) thumbnail = `files/${cover.relPath}`;
      else { const t = items.find(it => it.thumbnail); if (t) thumbnail = t.thumbnail; }
    }
    if (!thumbnail) {
      for (const it of [main, ...items.filter(x => x !== main)].filter(x => x.type === 'zip')) {
        thumbnail = extractZipCover(path.join(staging, 'files', it.relPath), path.join(staging, 'thumbs'));
        if (thumbnail) break;
      }
    }

    let category = model.category_name || null;
    const tags = db.all('SELECT t.name FROM tags t JOIN model_tags mt ON mt.tag_id = t.id WHERE mt.model_id = ?', [modelId]).map(t => t.name);
    let autoSorted = null;
    if (autoSort) {
      try {
        const { LIBRARY_PATH } = require('../config');
        let folder = null;
        if (oldDir) {
          const rel = path.relative(LIBRARY_PATH, oldDir);
          if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) folder = rel.split(path.sep).join('/');
        }
        const sorted = require('./sorting').classify({
          name: model.name,
          mainFile: main.relPath,
          folders: [folder, path.posix.dirname(main.relPath) === '.' ? null : path.posix.dirname(main.relPath)]
        });
        autoSorted = { category: sorted.category, matched: sorted.matched, reason: sorted.reason, tags: sorted.tags };
        if (!category) category = sorted.category;
        tags.push(...sorted.tags);
      } catch (e) {
        console.warn(`[Store] Automatic sorting failed for ${model.name}: ${e.message}`);
      }
    }

    const now = new Date().toISOString();
    meta = {
      layerloft: META_SCHEMA,
      hash,
      name: model.name,
      description: model.description || '',
      category,
      tags: [...new Set(tags.map(t => String(t).trim()).filter(Boolean))].sort(),
      mainFile: `files/${main.relPath}`,
      thumbnail,
      importedAt: now,
      updatedAt: now,
      userId: model.user_id || null,
      source: source || { kind: oldDir ? 'libraryFolder' : 'upload', folder: oldDir || undefined },
      autoSorted,
      files: metaFiles
    };
    writeMeta(staging, meta);

    await fsPromises.mkdir(path.dirname(hashDir), { recursive: true });
    await fsPromises.rename(staging, hashDir);
  } catch (err) {
    await fsPromises.rm(staging, { recursive: true, force: true }).catch(() => {});
    throw err;
  }

  // The store now holds a complete copy. Point the database at it.
  const fileIds = [];
  const newFileIds = [];
  try {
    const owner = model.user_id || null;
    for (const it of items) {
      if (it.row) {
        const oldAbs = it.row.library_path;
        db.run('UPDATE files SET filename = ?, library_path = ?, content_hash = ?, thumbnail = ?, file_size = ? WHERE id = ?',
          [path.basename(it.relPath), it.dest, it.sha256, it.thumbnail || null, it.size, it.row.id], true);
        fileIds.push(it.row.id);
        // Entries inside a ZIP keep their ids, so a preview set on one stays.
        if (oldAbs && it.type === 'zip') {
          for (const e of db.all('SELECT id, library_path FROM files WHERE model_id = ? AND is_archive_entry = 1 AND library_path LIKE ?', [modelId, oldAbs + '::%'])) {
            db.run('UPDATE files SET library_path = ? WHERE id = ?', [it.dest + e.library_path.slice(oldAbs.length), e.id], true);
          }
          indexZipEntries(modelId, it.dest, owner);
        }
      } else {
        const r = db.run(
          'INSERT INTO files (model_id, filename, original_name, file_type, file_size, metadata, library_path, thumbnail, content_hash, user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [modelId, path.basename(it.relPath), it.relPath, it.type, it.size, it.metadata ? JSON.stringify(it.metadata) : null, it.dest, it.thumbnail || null, it.sha256, owner],
          true
        );
        it.newId = r.lastId;
        fileIds.push(r.lastId);
        newFileIds.push(r.lastId);
        if (it.type === 'zip') indexZipEntries(modelId, it.dest, owner);
      }
    }
    db.run("UPDATE models SET content_hash = ?, library_path = ?, thumbnail = ?, updated_at = datetime('now') WHERE id = ?", [hash, hashDir, meta.thumbnail || null, modelId], true);
    if (!model.category_id && meta.category) db.run('UPDATE models SET category_id = ? WHERE id = ?', [categoryIdForName(meta.category), modelId], true);
    setModelTags(modelId, meta.tags);
    if (!model.preview_file_id) {
      const firstPreview = items.find(it => ['stl', '3mf'].includes(it.type));
      if (firstPreview) db.run('UPDATE models SET preview_file_id = ? WHERE id = ?', [firstPreview.row ? firstPreview.row.id : firstPreview.newId, modelId], true);
    }
  } catch (err) {
    // Put the database back the way it was; the old files were never touched.
    console.error(`[Store] Could not point model ${modelId} at the store: ${err.message}`);
    for (const it of items) {
      if (it.row) db.run('UPDATE files SET filename = ?, library_path = ?, content_hash = ?, thumbnail = ?, file_size = ? WHERE id = ?',
        [it.row.filename, it.row.library_path, it.row.content_hash, it.row.thumbnail, it.row.file_size, it.row.id], true);
      else if (it.newId) db.run('DELETE FROM files WHERE id = ?', [it.newId], true);
    }
    db.run('UPDATE models SET content_hash = NULL, library_path = ?, thumbnail = ?, category_id = ? WHERE id = ?', [model.library_path, model.thumbnail, model.category_id, modelId], true);
    await fsPromises.rm(hashDir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
  rememberAdoptedSources(items, hash);
  syncMetaFromDb(modelId);
  db.saveDb();
  return { status: 'stored', modelId, hash, fileIds, newFileIds };
}

/**
 * Notes where each copied library-folder file came from, so importing that folder
 * later with Import Folder knows it is already in the store and does not add it
 * again as a second model. Files from uploads/ are not noted. Best effort: if this
 * fails, the worst case is that Import Folder reports it as already in the library.
 */
function rememberAdoptedSources(items, hash) {
  const { UPLOADS_DIR } = require('../config');
  const uploadsRoot = path.resolve(UPLOADS_DIR) + path.sep;
  for (const it of items) {
    if (!it.row) continue;
    const src = path.resolve(it.path);
    if (src.startsWith(uploadsRoot)) continue;
    try {
      const st = fs.statSync(src);
      db.run(`INSERT INTO import_sources (source_key, file_size, file_mtime, content_hash) VALUES (?, ?, ?, ?)
              ON CONFLICT(source_key) DO UPDATE SET file_size=excluded.file_size, file_mtime=excluded.file_mtime, content_hash=excluded.content_hash, imported_at=datetime('now')`,
      [src, st.size, Math.floor(st.mtimeMs), hash], true);
    } catch (e) {
      console.warn(`[Store] Could not note where ${src} came from: ${e.message}`);
    }
  }
}

/** Models that are not in the store yet: made by the old library scan, or with files in uploads/. */
function modelsOutsideStore() {
  return db.all(`SELECT m.id, m.name, m.library_path,
      (SELECT COUNT(*) FROM files f WHERE f.model_id = m.id AND (f.is_archive_entry IS NULL OR f.is_archive_entry = 0)) AS file_count
    FROM models m WHERE m.content_hash IS NULL ORDER BY m.id`).filter(m => m.file_count > 0);
}

// ─── Copy every model that is still outside the store into it ──────────────
let adoptStatus = { running: false, total: 0, done: 0, stored: 0, duplicates: 0, skipped: 0, failed: 0, current: '', problems: [], startedAt: null, finishedAt: null };

/** Forgets the last "copy into the store", after a reset to stock (it names models that are gone). */
function forgetAdoptStatus() {
  if (!adoptStatus.running) adoptStatus = { running: false, total: 0, done: 0, stored: 0, duplicates: 0, skipped: 0, failed: 0, current: '', problems: [], startedAt: null, finishedAt: null };
}

function getAdoptStatus() {
  return { ...adoptStatus, remaining: modelsOutsideStore().length, problems: adoptStatus.problems.slice(-50) };
}

/** Starts copying every model outside the store into it, in the background. */
function startAdoptAll({ autoSort = true } = {}) {
  if (adoptStatus.running) {
    const err = new Error('Models are already being copied into the store');
    err.code = 'RUNNING';
    throw err;
  }
  const models = modelsOutsideStore();
  adoptStatus = { running: true, total: models.length, done: 0, stored: 0, duplicates: 0, skipped: 0, failed: 0, current: '', problems: [], startedAt: new Date().toISOString(), finishedAt: null };
  const finished = (async () => {
    for (const m of models) {
      adoptStatus.current = m.name;
      try {
        const r = await adoptModel(m.id, { autoSort });
        if (r.status === 'stored') adoptStatus.stored++;
        else {
          if (r.duplicateOf) adoptStatus.duplicates++; else adoptStatus.skipped++;
          adoptStatus.problems.push({ modelId: m.id, name: m.name, reason: r.reason });
        }
      } catch (e) {
        adoptStatus.failed++;
        adoptStatus.problems.push({ modelId: m.id, name: m.name, reason: e.message });
      }
      adoptStatus.done++;
    }
    adoptStatus.running = false;
    adoptStatus.current = '';
    adoptStatus.finishedAt = new Date().toISOString();
    db.saveDb(true);
  })();
  return { status: getAdoptStatus(), finished };
}

/** Removes a model's whole hash folder. Only ever removes a folder that is really in the store. */
function removeHashDir(hashDirPath) {
  const hashDir = hashDirOf(path.join(hashDirPath, META_FILE));
  if (!hashDir || path.resolve(hashDirPath) !== hashDir) return false;
  fs.rmSync(hashDir, { recursive: true, force: true });
  try { fs.rmdirSync(path.dirname(hashDir)); } catch (e) { /* not empty */ }
  return true;
}

/** Writes meta.json again for each stored model in the list (other ids are ignored). */
function syncMetaForModels(modelIds) {
  let synced = 0;
  for (const id of new Set((modelIds || []).map(Number))) {
    const m = db.get('SELECT content_hash FROM models WHERE id = ?', [id]);
    if (!m || !m.content_hash) continue;
    try { if (syncMetaFromDb(id)) synced++; } catch (e) { console.warn(`[Store] Could not update meta.json of model ${id}: ${e.message}`); }
  }
  return synced;
}

/** Ids of the stored models in a category, or with a tag, for syncing meta.json after a change. */
function storedModelIdsWhere(column, value) {
  const sql = column === 'tag'
    ? 'SELECT m.id FROM models m JOIN model_tags mt ON mt.model_id = m.id WHERE mt.tag_id = ? AND m.content_hash IS NOT NULL'
    : 'SELECT id FROM models WHERE category_id = ? AND content_hash IS NOT NULL';
  return db.all(sql, [value]).map(r => r.id);
}

/**
 * Adds every model in the store that the database doesn't have, from its meta.json.
 * Models already in the database are left as they are. Used by `npm run rebuild`.
 */
function restoreFromStore({ onModel = () => {} } = {}) {
  const result = { found: 0, restored: 0, existing: 0, failed: 0, linkedVersions: 0, errors: [] };
  const metas = [];
  for (const dir of listHashDirs()) {
    result.found++;
    try {
      const r = registerFromMeta(dir);
      metas.push(r);
      if (r.created) result.restored++; else result.existing++;
      onModel({ dir, ...r });
    } catch (e) {
      result.failed++;
      result.errors.push({ dir, error: e.message });
      onModel({ dir, error: e.message });
    }
  }
  // Versions point at their parent by hash, so they are linked once every model is in.
  for (const { modelId, created, meta } of metas) {
    if (!created || !meta.parentHash) continue;
    const parent = db.get('SELECT id FROM models WHERE content_hash = ?', [meta.parentHash]);
    if (parent && parent.id !== modelId) {
      db.run('UPDATE models SET parent_id = ? WHERE id = ?', [parent.id, modelId], true);
      result.linkedVersions++;
    }
  }
  db.saveDb(true);
  return result;
}

/** Folder in the store where a restore puts what it rolls back, so nothing is lost. */
const RESTORED_AWAY_DIR = '.restored-away';

/**
 * Makes the store match the database, after a database restore that rolled the
 * library back. Every stored model the database knows gets its meta.json written
 * again from the database, so `npm run rebuild` gives the restored names, categories
 * and tags. A model folder the database doesn't know (added after the backup) is moved
 * into <store>/.restored-away/<time>/models, so a rebuild can't bring it back.
 * The meta.json files that were replaced are kept there too. Nothing is deleted.
 */
function matchStoreToDb() {
  return serialised(() => matchStoreToDbNow());
}

function matchStoreToDbNow() {
  const result = { updated: 0, movedAway: 0, failed: 0, missingFolders: 0, keptIn: null, errors: [] };
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const awayRoot = path.join(storeRoot(), RESTORED_AWAY_DIR, stamp);
  const ensureAway = sub => {
    const dir = path.join(awayRoot, sub);
    fs.mkdirSync(dir, { recursive: true });
    result.keptIn = awayRoot;
    return dir;
  };

  const byHash = new Map(db.all('SELECT id, content_hash FROM models WHERE content_hash IS NOT NULL').map(m => [m.content_hash, m.id]));
  const seen = new Set();
  for (const dir of listHashDirs()) {
    const hash = path.basename(dir);
    seen.add(hash);
    const modelId = byHash.get(hash);
    try {
      if (modelId) {
        // Keep the meta.json being replaced, then write it again from the database.
        fs.copyFileSync(path.join(dir, META_FILE), path.join(ensureAway('meta'), `${hash}.json`));
        if (syncMetaFromDb(modelId)) result.updated++;
        else throw new Error('the database does not place this model in the store');
      } else {
        const target = path.join(ensureAway('models'), hash.slice(0, 2), hash);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.renameSync(dir, target);
        try { fs.rmdirSync(path.dirname(dir)); } catch (e) { /* not empty */ }
        result.movedAway++;
      }
    } catch (e) {
      result.failed++;
      result.errors.push({ dir, error: e.message });
    }
  }
  for (const hash of byHash.keys()) if (!seen.has(hash)) result.missingFolders++;
  return result;
}

/** Every hash folder in the store that has a meta.json. */
function listHashDirs() {
  const root = storeRoot();
  const out = [];
  let prefixes = [];
  try { prefixes = fs.readdirSync(root, { withFileTypes: true }); } catch (e) { return out; }
  for (const p of prefixes) {
    if (!p.isDirectory() || !/^[0-9a-f]{2}$/.test(p.name)) continue;
    let dirs = [];
    try { dirs = fs.readdirSync(path.join(root, p.name), { withFileTypes: true }); } catch (e) { continue; }
    for (const d of dirs) {
      if (d.isDirectory() && HASH_RE.test(d.name) && d.name.startsWith(p.name) && fs.existsSync(path.join(root, p.name, d.name, META_FILE))) {
        out.push(path.join(root, p.name, d.name));
      }
    }
  }
  return out.sort();
}

/**
 * How much the store holds: model folders (hash folders with meta.json), files and
 * bytes on disk, for the System & Storage page. Only reads; links are not followed.
 */
async function storeUsage() {
  const usage = { models: listHashDirs().length, files: 0, bytes: 0 };
  const walk = async dir => {
    let entries;
    try { entries = await fsPromises.readdir(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        try {
          usage.bytes += (await fsPromises.stat(full)).size;
          usage.files++;
        } catch (e) { /* removed while counting */ }
      }
    }
  };
  await walk(storeRoot());
  return usage;
}

module.exports = {
  storeUsage,
  adoptModel,
  modelsOutsideStore,
  getAdoptStatus,
  forgetAdoptStatus,
  startAdoptAll,
  sortUnsorted,
  syncMetaForModels,
  storedModelIdsWhere,
  restoreFromStore,
  matchStoreToDb,
  RESTORED_AWAY_DIR,
  addMissingFiles,
  META_FILE,
  storeRoot,
  hashDirFor,
  hashDirOf,
  isInStore,
  sha256File,
  sha256FileSync,
  safeRelPath,
  chooseMainFile,
  chooseCoverImage,
  readMeta,
  writeMeta,
  importModel,
  registerFromMeta,
  syncMetaFromDb,
  removeHashDir,
  listHashDirs,
  extractThumbnail
};
