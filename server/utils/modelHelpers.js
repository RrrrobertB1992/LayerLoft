const zlib = require('zlib');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { get, all, run, UPLOADS_DIR } = require('../database');
const { LIBRARY_PATH, STORE_PATH } = require('../config');

function encodeRelPath(relPath) {
  return relPath.split('/').map(segment => encodeURIComponent(segment)).join('/');
}

/**
 * Generates the public accessible URL for a given file record
 */
function getFileUrl(file) {
  if (file.is_archive_entry || (file.library_path && file.library_path.includes('::'))) {
    return `/api/files/${file.id}/stream`;
  }
  if (file.library_path) {
    const storeRel = path.relative(STORE_PATH, file.library_path);
    if (storeRel && !storeRel.startsWith('..') && !path.isAbsolute(storeRel)) {
      return `/store-files/${encodeRelPath(storeRel.replace(/\\/g, '/'))}`;
    }
    const relPath = path.relative(LIBRARY_PATH, file.library_path).replace(/\\/g, '/');
    return `/library-files/${encodeRelPath(relPath)}`;
  }
  return `/uploads/${file.filename}`;
}

/**
 * The .mtl files an OBJ can take its colors from, for the 3D preview: the ones in the
 * same ZIP as the OBJ, or the loose ones when the OBJ is loose. A .mtl with the OBJ's
 * file name (cube.obj and cube.mtl, upper or lower case) is marked same_name and comes
 * first, then the ones in the OBJ's own folder. The viewer uses the one the OBJ names
 * with "mtllib", else the same_name one.
 */
function mtlFilesForObj(objFileId) {
  const obj = get('SELECT id, model_id, filename, original_name, library_path, archive_entry_path, file_type FROM files WHERE id = ?', [objFileId]);
  if (!obj || obj.file_type !== 'obj') return [];
  const rows = all("SELECT id, filename, original_name, library_path, archive_entry_path, is_archive_entry FROM files WHERE model_id = ? AND (file_type = 'mtl' OR lower(filename) LIKE '%.mtl') ORDER BY id", [obj.model_id]);
  const containerOf = f => (f.library_path && f.library_path.includes('::')) ? f.library_path.split('::')[0] : '';
  const relOf = f => String(f.archive_entry_path || f.original_name || f.filename || '').replace(/\\/g, '/');
  const dirOf = f => path.posix.dirname(relOf(f));
  const stemOf = f => path.posix.parse(relOf(f)).name.trim().toLowerCase();
  const container = containerOf(obj);
  const dir = dirOf(obj);
  const stem = stemOf(obj);
  // Same file name in the OBJ's own folder, then same name elsewhere, then the OBJ's folder.
  const rank = f => (stemOf(f) === stem ? 0 : 2) + (dirOf(f) === dir ? 0 : 1);
  return rows
    .filter(f => containerOf(f) === container)
    .sort((a, b) => rank(a) - rank(b) || a.id - b.id)
    .slice(0, 20)
    .map(f => ({ name: path.posix.basename(relOf(f)), url: getFileUrl(f), same_name: stemOf(f) === stem }));
}

/**
 * The 3D file types the viewer and the model cards can draw, in the order a model's
 * preview file is picked when none is chosen. STEP is last: drawing it first needs
 * a 7.6 MB converter.
 */
const PREVIEW_FILE_TYPES = ['stl', '3mf', 'obj', 'amf', 'gltf', 'ply', 'step'];

/**
 * The files a .gltf can keep its parts in, for the 3D preview: its .bin files (the
 * mesh data) and pictures (textures), from the same ZIP as the .gltf, or the loose
 * ones when the .gltf is loose. The ones in the .gltf's own folder come first. The
 * viewer finds each part the .gltf names by its file name. A .glb carries its parts
 * inside, so it gets none.
 */
function gltfFilesFor(gltfFileId) {
  const gltf = get('SELECT id, model_id, filename, original_name, library_path, archive_entry_path, file_type FROM files WHERE id = ?', [gltfFileId]);
  if (!gltf || gltf.file_type !== 'gltf' || !/\.gltf$/i.test(String(gltf.filename || ''))) return [];
  const rows = all(`SELECT id, filename, original_name, library_path, archive_entry_path, is_archive_entry FROM files WHERE model_id = ?
    AND (file_type IN ('bin', 'image') OR lower(filename) LIKE '%.bin' OR lower(filename) LIKE '%.png' OR lower(filename) LIKE '%.jpg'
      OR lower(filename) LIKE '%.jpeg' OR lower(filename) LIKE '%.webp') ORDER BY id`, [gltf.model_id]);
  const containerOf = f => (f.library_path && f.library_path.includes('::')) ? f.library_path.split('::')[0] : '';
  const relOf = f => String(f.archive_entry_path || f.original_name || f.filename || '').replace(/\\/g, '/');
  const dirOf = f => path.posix.dirname(relOf(f));
  const container = containerOf(gltf);
  const dir = dirOf(gltf);
  return rows
    .filter(f => containerOf(f) === container)
    .sort((a, b) => (dirOf(a) === dir ? 0 : 1) - (dirOf(b) === dir ? 0 : 1) || a.id - b.id)
    .slice(0, 50)
    .map(f => ({ name: path.posix.basename(relOf(f)), path: relOf(f), url: getFileUrl(f) }));
}

/**
 * Generates the thumbnail URL, checking uploads and folder paths
 */
function getThumbUrl(thumbnail, folderPath = null) {
  if (!thumbnail) return null;
  if (thumbnail.startsWith('http')) return thumbnail;
  
  if (fs.existsSync(path.join(UPLOADS_DIR, thumbnail))) {
    return `/uploads/${thumbnail}`;
  }
  
  if (folderPath) {
    let baseDir = folderPath;
    try {
      if (fs.existsSync(folderPath) && fs.statSync(folderPath).isFile()) {
        baseDir = path.dirname(folderPath);
      }
    } catch (e) {}
    const thumbPath = path.join(baseDir, thumbnail);
    if (fs.existsSync(thumbPath)) {
      return getFileUrl({ filename: thumbnail, library_path: thumbPath });
    }
  }
  
  return `/uploads/${thumbnail}`;
}

/**
 * The path of a file LayerLoft itself put in data/uploads, or null. Only a plain
 * file name counts, so a stored name can never point outside the uploads folder.
 */
function ownUploadPath(name) {
  if (!name || typeof name !== 'string' || name !== path.basename(name) || name === '.' || name === '..') return null;
  return path.join(UPLOADS_DIR, name);
}

/**
 * Deletes a file LayerLoft put in data/uploads. When the database row also names a
 * library path, the upload is only deleted if it is that same file, so a file of
 * yours that happens to share a name with an upload is never touched.
 */
function removeOwnUpload(name, libraryPath = null) {
  const p = ownUploadPath(name);
  if (!p) return false;
  if (libraryPath && path.resolve(String(libraryPath).split('::')[0]) !== path.resolve(p)) return false;
  try {
    if (fs.existsSync(p) && fs.statSync(p).isFile()) { fs.unlinkSync(p); return true; }
  } catch (err) { /* already gone */ }
  return false;
}

/**
 * The up axis set for a file with the viewer's Upright button: 'y' or 'z', or null
 * when none is set and the viewer uses the default for the file type (Y for OBJ
 * and glTF, Z for the rest). Takes a file row with its metadata, or a file id.
 */
function upAxisOf(fileOrId) {
  let metadata = null;
  if (fileOrId && typeof fileOrId === 'object' && 'metadata' in fileOrId) metadata = fileOrId.metadata;
  else if (fileOrId != null) {
    const id = typeof fileOrId === 'object' ? fileOrId.id : fileOrId;
    const row = get('SELECT metadata FROM files WHERE id = ?', [Number(id)]);
    metadata = row ? row.metadata : null;
  }
  try {
    const value = JSON.parse(metadata || '{}').upAxis;
    return value === 'y' || value === 'z' ? value : null;
  } catch (e) {
    return null;
  }
}

/**
 * A 3D file's measured size for the bed check (#59), from its metadata:
 * { x, y, z } in mm after its up axis, plus `largest` for a file with several
 * objects, or null when it hasn't been measured. Takes a file row with its metadata.
 */
function sizeOf(file) {
  try {
    const metadata = JSON.parse((file && file.metadata) || '{}') || {};
    return require('../../public/js/bed-check.js').cleanSize(metadata.size);
  } catch (e) {
    return null;
  }
}

/**
 * A model thumbnail that is a picture LayerLoft rendered of the 3D model (a grid
 * preview, or the viewer's Cover button), not an image from the model's files.
 * Those are uploaded as "<time>-<16 hex>.png", in uploads/ or in the model's thumbs/.
 */
const SNAPSHOT_RE = /^(thumbs\/)?\d{10,}-[0-9a-f]{16}\.png$/;
function isSnapshotThumbnail(model) {
  if (!model || !model.thumbnail || !SNAPSHOT_RE.test(model.thumbnail)) return false;
  return !get('SELECT 1 AS x FROM files WHERE model_id = ? AND filename = ?', [model.id, model.thumbnail]);
}

/**
 * Removes a model's rendered thumbnail so the grid renders the model again (after
 * its up axis changed). Only a picture LayerLoft rendered is removed, never an image
 * of the model's files. Returns true when one was removed.
 */
function clearSnapshotThumbnail(model) {
  if (!isSnapshotThumbnail(model)) return false;
  if (/^thumbs\//.test(model.thumbnail)) {
    if (model.library_path) {
      const thumbsDir = path.join(model.library_path, 'thumbs');
      const p = path.join(model.library_path, model.thumbnail);
      try { if (p.startsWith(thumbsDir + path.sep) && fs.existsSync(p)) fs.unlinkSync(p); } catch (e) { /* already gone */ }
    }
  } else {
    removeOwnUpload(model.thumbnail);
  }
  run('UPDATE models SET thumbnail = NULL WHERE id = ?', [model.id]);
  return true;
}

/**
 * Internal deletion helper for models and their underlying files on disk
 */
function deleteModelInternal(id, deleteDisk = false) {
  const model = get('SELECT * FROM models WHERE id=?', [id]);
  if (!model) return false;

  // A model in the hash store owns its whole folder. Deleting it from disk removes
  // that folder; deleting it only from the app leaves the folder, so importing the
  // same file again (or a rebuild) brings the model back.
  if (model.content_hash) {
    const store = require('./store');
    if (model.thumbnail) removeOwnUpload(model.thumbnail);
    // deleteDisk removes LayerLoft's own copy, the hash folder, and nothing else.
    if (deleteDisk && model.library_path) {
      try { store.removeHashDir(model.library_path); } catch (err) { console.error('Failed to delete hash folder:', err); }
    }
    run('DELETE FROM files WHERE model_id=?', [id], true);
    run('DELETE FROM model_tags WHERE model_id=?', [id], true);
    run('DELETE FROM project_models WHERE model_id=?', [id], true);
    run('DELETE FROM print_history WHERE model_id=?', [id], true);
    run('DELETE FROM shares WHERE model_id=?', [id], true);
    run('DELETE FROM models WHERE id=?', [id]);
    return true;
  }
  // A model outside the store (from the old library folder, or uploaded before the
  // store) is only removed from the app. Its files are your own originals: they are
  // never deleted, even with deleteDisk. Only LayerLoft's own copies in data/uploads go.
  const files = all('SELECT filename, library_path FROM files WHERE model_id=?', [id]);
  for (const f of files) removeOwnUpload(f.filename, f.library_path);
  if (model.thumbnail) removeOwnUpload(model.thumbnail);
  // Explicitly remove child records in addition to FK cascade (#74)
  run('DELETE FROM files WHERE model_id=?', [id], true);
  run('DELETE FROM model_tags WHERE model_id=?', [id], true);
  run('DELETE FROM project_models WHERE model_id=?', [id], true);
  run('DELETE FROM print_history WHERE model_id=?', [id], true);
  run('DELETE FROM shares WHERE model_id=?', [id], true);
  run('DELETE FROM models WHERE id=?', [id]);
  return true;
}

/**
 * Fetches boolean system setting by key
 */
function getSettingBool(key, defaultValue = false) {
  const row = get('SELECT value FROM system_settings WHERE key=?', [key]);
  if (!row) return defaultValue;
  return row.value === 'true' || row.value === '1';
}

/**
 * Records system event log in SQLite
 */
function logEvent(level, message) {
  try {
    run('INSERT INTO system_logs (level, message) VALUES (?, ?)', [level, message]);
  } catch (e) {
    console.error('Failed to log event:', e);
  }
}

/**
 * Stream-based SHA256 file hashing
 */
function hashFileStream(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 });
    stream.on('data', chunk => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', err => reject(err));
  });
}


/**
 * A Content-Disposition value that works for any file name: a plain ASCII name for old
 * programs and the real name (UTF-8) in filename*. Put raw in the header, a name outside
 * Latin-1 makes Node throw, and encodeURIComponent inside quotes saves "My%20Model.zip".
 */
function contentDisposition(type, name) {
  const clean = String(name || 'file').replace(/[\r\n]/g, ' ');
  const ascii = clean.replace(/[^\x20-\x7e]/g, '_').replace(/["\\%]/g, '_');
  const utf8 = encodeURIComponent(clean).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return `${type}; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}

/** The largest file LayerLoft unpacks from inside a ZIP: the upload limit (500 MB). */
const MAX_ZIP_ENTRY_BYTES = 500 * 1024 * 1024;

/**
 * Safely extracts an AdmZip entry buffer, falling back to raw zlib inflate + central directory
 * CRC32 check when streaming ZIP64 data descriptors cause ADM-ZIP DESCRIPTOR_FAULTY (#77).
 */
function getZipEntryBuffer(entry) {
  // A small ZIP can unpack to a huge file (a "ZIP bomb"): refuse before unpacking.
  const declared = entry && entry.header ? Number(entry.header.size) : 0;
  if (declared > MAX_ZIP_ENTRY_BYTES) {
    throw Object.assign(new Error(`This file inside the ZIP is larger than ${MAX_ZIP_ENTRY_BYTES / (1024 * 1024)} MB`), { code: 'ZIP_ENTRY_TOO_LARGE' });
  }
  try {
    return entry.getData();
  } catch (err) {
    const compressed = entry.getCompressedData();
    const method = entry.header ? entry.header.method : 8;
    let out;
    if (method === 0) {
      out = Buffer.from(compressed);
    } else if (method === 8) {
      out = zlib.inflateRawSync(compressed, { maxOutputLength: MAX_ZIP_ENTRY_BYTES });
    } else {
      throw err;
    }
    if (entry.header && entry.header.crc && typeof zlib.crc32 === 'function') {
      const actualCrc = zlib.crc32(out) >>> 0;
      const expectedCrc = entry.header.crc >>> 0;
      if (actualCrc !== expectedCrc) {
        throw new Error('ZIP entry CRC32 mismatch');
      }
    }
    return out;
  }
}

module.exports = {
  MAX_ZIP_ENTRY_BYTES,
  contentDisposition,
  getZipEntryBuffer,
  getFileUrl,
  getThumbUrl,
  mtlFilesForObj,
  gltfFilesFor,
  PREVIEW_FILE_TYPES,
  upAxisOf,
  sizeOf,
  SNAPSHOT_RE,
  isSnapshotThumbnail,
  clearSnapshotThumbnail,
  deleteModelInternal,
  ownUploadPath,
  removeOwnUpload,
  getSettingBool,
  logEvent,
  hashFileStream
};
