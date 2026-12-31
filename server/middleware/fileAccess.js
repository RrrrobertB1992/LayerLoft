// Who may read a file that LayerLoft serves straight from a folder: /store-files,
// /library-files and /uploads. Each file belongs to a model, and it follows the same
// rule as the model's page: a model only in private collections is for admins, the
// owner of one of those collections and the model's owner (see
// server/utils/modelFilters.js). A file that belongs to no model is not served.
// A share link (?share=) opens the files of the model it shares, as in /api/files.
const path = require('path');
const { get, all } = require('../database');
const { validatePathConfinement } = require('./security');
const { viewableModelCondition } = require('../utils/modelFilters');
const { getSettingBool } = require('../utils/modelHelpers');

function canOpenModel(user, modelId) {
  const c = viewableModelCondition(user);
  if (!c) return true;
  return !!get(`SELECT 1 AS ok FROM models m WHERE m.id = ? AND ${c.sql}`, [modelId, ...c.params]);
}

function shareOpens(shareSlug, modelIds) {
  if (!shareSlug || typeof shareSlug !== 'string') return false;
  const share = get("SELECT model_id FROM shares WHERE id = ? AND (expires_at IS NULL OR expires_at > datetime('now'))", [shareSlug]);
  return !!share && modelIds.includes(share.model_id);
}

// The models a file in a folder belongs to: the file's own row, and any model whose
// folder holds it (its thumbnails and meta.json have no row of their own).
function modelIdsForFolderFile(absPath, storeHash) {
  const ids = new Set();
  for (const r of all('SELECT model_id FROM files WHERE library_path = ?', [absPath])) ids.add(r.model_id);
  const folders = all("SELECT id, library_path FROM models WHERE library_path IS NOT NULL AND library_path <> '' AND substr(?, 1, length(library_path)) = library_path", [absPath]);
  for (const m of folders) {
    if (absPath === m.library_path || absPath[m.library_path.length] === path.sep) ids.add(m.id);
  }
  if (storeHash && /^[a-f0-9]{64}$/i.test(storeHash)) {
    for (const r of all('SELECT id FROM models WHERE content_hash = ?', [storeHash.toLowerCase()])) ids.add(r.id);
  }
  return [...ids];
}

function modelIdsForUpload(name) {
  const ids = new Set();
  for (const r of all('SELECT model_id FROM files WHERE filename = ? OR thumbnail = ?', [name, name])) ids.add(r.model_id);
  for (const r of all('SELECT id FROM models WHERE thumbnail = ?', [name])) ids.add(r.id);
  return [...ids];
}

/**
 * Express middleware for a folder mounted at /store-files, /library-files or /uploads.
 * `kind` is 'store', 'library' or 'uploads'; `root` the folder. Lets the request on to
 * express.static when the account may open the file, and answers 404 or 403 itself otherwise.
 */
function guardFiles(kind, root) {
  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    let rel;
    try { rel = decodeURIComponent(req.path).replace(/^\/+/, ''); } catch (e) { return res.status(400).json({ error: 'Bad file address' }); }
    if (!rel || rel.includes('\0')) return res.status(404).json({ error: 'File not found' });
    // No step up out of a folder: the file is checked by the folder it is really in.
    if (rel.split(/[\\/]/).includes('..')) return res.status(404).json({ error: 'File not found' });
    const abs = validatePathConfinement(root, rel);
    if (!abs || abs === path.resolve(root)) return res.status(404).json({ error: 'File not found' });
    try {
      let ids;
      if (kind === 'uploads') ids = modelIdsForUpload(path.basename(abs));
      else ids = modelIdsForFolderFile(abs, kind === 'store' ? path.relative(path.resolve(root), abs).split(path.sep)[1] : null);
      if (!ids.length) return res.status(404).json({ error: 'File not found' });
      // On a private LayerLoft a guest gets in only with a share link of this file's model
      // (a request with ?share= skips the login check in server/index.js).
      const loginNeeded = !req.user && getSettingBool('require_login_to_view');
      if ((!loginNeeded && ids.some(id => canOpenModel(req.user, id))) || shareOpens(req.query.share, ids)) return next();
      return res.status(403).json({ error: 'Access denied to private file' });
    } catch (e) {
      console.error('File access check failed:', e);
      return res.status(500).json({ error: 'Failed to open the file' });
    }
  };
}

/**
 * Lets the browser keep a model file instead of downloading it again each time the 3D
 * viewer or a card opens it. `private` keeps shared caches (a proxy in front of
 * LayerLoft) from storing a file that may belong to a private collection. After the
 * time is up the browser asks again and gets a short "not changed" answer (the files
 * have an ETag), and that request goes through guardFiles, so a lost access counts
 * from then on. Files in the store sit in a folder named after their content, so
 * they keep a day; the rest an hour.
 */
const CACHE_STORE_SECONDS = 24 * 60 * 60;
const CACHE_OTHER_SECONDS = 60 * 60;
function cacheModelFile(seconds = CACHE_OTHER_SECONDS) {
  return (res) => res.setHeader('Cache-Control', `private, max-age=${seconds}`);
}

module.exports = { guardFiles, cacheModelFile, CACHE_STORE_SECONDS, CACHE_OTHER_SECONDS };
