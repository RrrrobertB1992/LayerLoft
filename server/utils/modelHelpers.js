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
 * Safely extracts an AdmZip entry buffer, falling back to raw zlib inflate + central directory
 * CRC32 check when streaming ZIP64 data descriptors cause ADM-ZIP DESCRIPTOR_FAULTY (#77).
 */
function getZipEntryBuffer(entry) {
  try {
    return entry.getData();
  } catch (err) {
    const compressed = entry.getCompressedData();
    const method = entry.header ? entry.header.method : 8;
    let out;
    if (method === 0) {
      out = Buffer.from(compressed);
    } else if (method === 8) {
      out = zlib.inflateRawSync(compressed);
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
  getZipEntryBuffer,
  getFileUrl,
  getThumbUrl,
  deleteModelInternal,
  ownUploadPath,
  removeOwnUpload,
  getSettingBool,
  logEvent,
  hashFileStream
};
