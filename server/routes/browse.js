const { can, canEditSomeModels } = require('../utils/roles');
const express = require('express');
const router = express.Router();

const { get, run } = require('../database');
const { authenticate, canEditModel } = require('../middleware/auth');
const storeBrowse = require('../utils/storeBrowse');
const store = require('../utils/store');

// The Folders view shows LayerLoft's own library: paths starting with "@store" are
// its category and model folders (server/utils/storeBrowse.js). Moving a model
// changes its category, a new folder is a new category, and nothing here moves,
// renames or deletes anything on disk outside the store. Folders on disk are not
// listed: use Import Folder to copy models from one.
const isStorePath = storeBrowse.isStorePath;
const NOT_IN_LIBRARY = 'The Folders view only shows LayerLoft\'s own library. Folders on disk are not shown or changed: use Import Folder to copy models from one.';

function sendBrowseError(res, e, fallback) {
  if (e instanceof storeBrowse.BrowseError) return res.status(e.status).json({ error: e.message });
  console.error(`[Browse] ${fallback}:`, e);
  return res.status(500).json({ error: fallback });
}

// Refuses a request naming any path outside LayerLoft's library, before anything changes.
function onlyLibraryPaths(res, paths) {
  if (paths.every(p => isStorePath(String(p)))) return true;
  res.status(400).json({ error: NOT_IN_LIBRARY });
  return false;
}

// Model ids for a list of library paths.
function modelIdsForPaths(paths, res) {
  if (!onlyLibraryPaths(res, paths)) return null;
  const modelIds = new Set();
  for (const source of paths) {
    for (const id of storeBrowse.modelIdsFor(source)) modelIds.add(id);
  }
  return modelIds;
}

function syncStoredMeta(modelIds) {
  for (const id of modelIds) {
    const m = get('SELECT content_hash FROM models WHERE id = ?', [id]);
    if (m && m.content_hash) store.syncMetaFromDb(id);
  }
}

// ─── POST /api/browse/move ───────────────────────────────────────────────────
// Puts a model in another category. No file moves.
router.post('/move', authenticate, (req, res) => {
  if (!can(req.user, 'organizeLibrary')) return res.status(403).json({ error: 'Forbidden' });
  try {
    const { source, target } = req.body;
    if (!source || typeof target !== 'string') return res.status(400).json({ error: 'Missing source or target' });
    if (!onlyLibraryPaths(res, [source, target])) return;
    res.json({ success: true, ...storeBrowse.move(source, target) });
  } catch (e) {
    sendBrowseError(res, e, 'Failed to move model');
  }
});

// ─── POST /api/browse/mkdir ──────────────────────────────────────────────────
// Makes a category. No folder is made on disk.
router.post('/mkdir', authenticate, (req, res) => {
  if (!can(req.user, 'organizeLibrary')) return res.status(403).json({ error: 'Forbidden' });
  try {
    const { parentPath, folderName } = req.body;
    if (!folderName) return res.status(400).json({ error: 'Missing folder name' });
    const parent = parentPath ? String(parentPath) : storeBrowse.ROOT;
    if (!onlyLibraryPaths(res, [parent])) return;
    res.json({ success: true, ...storeBrowse.mkdir(parent, folderName) });
  } catch (e) {
    sendBrowseError(res, e, 'Failed to create category');
  }
});

// ─── POST /api/browse/bulk-move ──────────────────────────────────────────────
router.post('/bulk-move', authenticate, (req, res) => {
  if (!can(req.user, 'organizeLibrary')) return res.status(403).json({ error: 'Forbidden' });
  try {
    const { paths, target } = req.body;
    if (!Array.isArray(paths) || typeof target !== 'string') return res.status(400).json({ error: 'Missing paths or target' });
    if (!onlyLibraryPaths(res, [...paths, target])) return;
    for (const source of paths) storeBrowse.move(source, target);
    res.json({ success: true });
  } catch (e) {
    sendBrowseError(res, e, 'Failed to bulk move');
  }
});

// ─── POST /api/browse/bulk-delete ────────────────────────────────────────────
// Deletes models from the library (with LayerLoft's own copy in the store) and
// empty categories. Never touches anything outside the store.
router.post('/bulk-delete', authenticate, (req, res) => {
  if (!can(req.user, 'organizeLibrary') || !can(req.user, 'deleteAnyModel')) return res.status(403).json({ error: 'Forbidden' });
  try {
    const { paths } = req.body;
    if (!Array.isArray(paths)) return res.status(400).json({ error: 'Missing paths' });
    if (!onlyLibraryPaths(res, paths)) return;
    // removeAll checks the whole selection before deleting anything, so a refused
    // path stops the lot and nothing is deleted.
    storeBrowse.removeAll(paths);
    res.json({ success: true });
  } catch (e) {
    sendBrowseError(res, e, 'Failed to bulk delete');
  }
});

// ─── POST /api/browse/bulk-tag ───────────────────────────────────────────────
router.post('/bulk-tag', authenticate, (req, res) => {
  if (!can(req.user, 'organizeLibrary')) return res.status(403).json({ error: 'Forbidden' });
  try {
    const { paths, tags } = req.body;
    if (!Array.isArray(paths) || !Array.isArray(tags)) return res.status(400).json({ error: 'Missing paths or tags' });

    const modelIds = modelIdsForPaths(paths, res);
    if (!modelIds) return;

    if (modelIds.size > 0) {
      const finalTagIds = [];
      // Numbers are tag ids; text is a tag name (made if new), with or
      // without a NEW: prefix, as in /api/models/bulk-update (#80).
      for (const t of tags) {
        if (typeof t === 'number') {
          if (Number.isInteger(t) && get('SELECT id FROM tags WHERE id = ?', [t])) finalTagIds.push(t);
        } else if (typeof t === 'string') {
          const tagName = (t.startsWith('NEW:') ? t.substring(4) : t).trim();
          if (tagName) {
            run('INSERT OR IGNORE INTO tags (name) VALUES (?)', [tagName]);
            const row = get('SELECT id FROM tags WHERE name = ?', [tagName]);
            if (row) finalTagIds.push(row.id);
          }
        }
      }

      for (const modelId of modelIds) {
        for (const tagId of finalTagIds) {
          run('INSERT OR IGNORE INTO model_tags (model_id, tag_id) VALUES (?, ?)', [modelId, tagId]);
        }
        run("UPDATE models SET updated_at=datetime('now') WHERE id=?", [modelId]);
      }
      syncStoredMeta(modelIds);
    }

    res.json({ success: true });
  } catch (e) {
    sendBrowseError(res, e, 'Failed to bulk tag');
  }
});

// ─── POST /api/browse/bulk-category ──────────────────────────────────────────
router.post('/bulk-category', authenticate, (req, res) => {
  if (!canEditSomeModels(req.user)) return res.status(403).json({ error: 'Forbidden' });
  try {
    const { paths, category_id } = req.body;
    if (!Array.isArray(paths) || paths.length === 0) return res.status(400).json({ error: 'Missing paths' });

    const catVal = category_id ? Number(category_id) : null;
    const modelIds = modelIdsForPaths(paths, res);
    if (!modelIds) return;
    // The edit lock (#48): an uploader may only change models their account added.
    // One model that isn't theirs refuses the whole request, before anything changes.
    for (const modelId of modelIds) {
      if (!canEditModel(req.user, get('SELECT user_id FROM models WHERE id = ?', [modelId]))) {
        return res.status(403).json({ error: 'Only the account that added a model, or an admin, can change its category' });
      }
    }

    for (const modelId of modelIds) {
      run("UPDATE models SET category_id=?, updated_at=datetime('now') WHERE id=?", [catVal, modelId]);
    }
    syncStoredMeta(modelIds);

    res.json({ success: true, updated: modelIds.size });
  } catch (e) {
    sendBrowseError(res, e, 'Failed to bulk update category');
  }
});

// ─── GET /api/browse ─────────────────────────────────────────────────────────
router.get('/', authenticate, (req, res) => {
  try {
    const reqPath = req.query.path || '';
    if (!reqPath) return res.json(storeBrowse.list(storeBrowse.ROOT, req.user));
    if (!isStorePath(reqPath)) return res.status(404).json({ error: NOT_IN_LIBRARY });
    res.json(storeBrowse.list(reqPath, req.user));
  } catch (e) {
    sendBrowseError(res, e, 'Failed to browse library');
  }
});

// ─── GET /api/browse/tree ────────────────────────────────────────────────────
router.get('/tree', authenticate, (req, res) => {
  try {
    res.json(storeBrowse.storeModelCount(req.user) > 0 ? [storeBrowse.tree(req.user)] : []);
  } catch (e) {
    sendBrowseError(res, e, 'Failed to load folder tree');
  }
});

// ─── GET /api/browse/search ──────────────────────────────────────────────────
router.get('/search', authenticate, (req, res) => {
  try {
    const q = (req.query.q || '').toLowerCase();
    if (!q) return res.json({ folders: [], files: [] });
    res.json({ folders: storeBrowse.search(q, req.user), files: [] });
  } catch (e) {
    sendBrowseError(res, e, 'Failed to search library');
  }
});

module.exports = router;
