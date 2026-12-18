const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');

const { get } = require('../database');
const { authenticate, requirePermission } = require('../middleware/auth');
const { upload } = require('../middleware/upload');
const store = require('../utils/store');

function parseList(value) {
  if (value === undefined || value === null || value === '') return [];
  if (Array.isArray(value)) return value.map(String);
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.map(String);
  } catch (e) { /* not JSON */ }
  return String(value).split(',').map(s => s.trim()).filter(Boolean);
}

function looksExecutable(filePath) {
  try {
    const buffer = Buffer.alloc(4);
    const fd = fs.openSync(filePath, 'r');
    fs.readSync(fd, buffer, 0, 4, 0);
    fs.closeSync(fd);
    const hex = buffer.toString('hex').toUpperCase();
    return hex.startsWith('4D5A') || hex.startsWith('7F454C46') || hex.startsWith('2321');
  } catch (e) {
    return false;
  }
}

// ─── POST /api/store/import ───────────────────────────────────────────────────
// Imports the uploaded files as one model into the hash store.
// Fields: files (the files), paths (optional JSON list of relative paths, one per
// file, to keep a folder structure), name, description, category (name), tags.
router.post('/import', authenticate, requirePermission('upload'), upload.array('files', 200), async (req, res) => {
  const uploaded = req.files || [];
  try {
    if (!uploaded.length) return res.status(400).json({ error: 'No files uploaded' });

    const relPaths = parseList(req.body.paths);
    const files = [];
    for (let i = 0; i < uploaded.length; i++) {
      const f = uploaded[i];
      if (looksExecutable(f.path)) {
        console.error(`[SECURITY] Blocked import of ${f.originalname}: executable magic bytes`);
        continue;
      }
      files.push({ path: f.path, relPath: relPaths[i] || path.basename(f.originalname) });
    }
    if (!files.length) return res.status(400).json({ error: 'None of the uploaded files can be imported' });

    const result = await store.importModel({
      name: req.body.name,
      files,
      description: req.body.description || '',
      category: req.body.category || null,
      tags: parseList(req.body.tags),
      userId: req.user.id,
      source: { kind: 'upload', names: files.map(f => f.relPath) }
    });

    if (result.status === 'imported') {
      // AI tag suggestions for new uploads (#60): only kept for the model page.
      const aiSuggestions = require('../utils/aiSuggestions');
      if (aiSuggestions.noteNewModel(result.modelId)) aiSuggestions.suggestWhenReady(result.modelId);
    }
    res.status(result.status === 'imported' ? 201 : 200).json({
      status: result.status,
      model_id: result.modelId,
      hash: result.hash,
      name: result.name
    });
  } catch (e) {
    console.error('[Store] Import failed:', e);
    res.status(400).json({ error: e.message || 'Import failed' });
  } finally {
    for (const f of uploaded) {
      fs.promises.unlink(f.path).catch(() => {});
    }
  }
});

// ─── GET /api/store/models/:id/meta ───────────────────────────────────────────
// The meta.json of a model in the hash store.
router.get('/models/:id/meta', authenticate, (req, res) => {
  try {
    const model = get('SELECT content_hash, library_path FROM models WHERE id=?', [Number(req.params.id)]);
    if (!model) return res.status(404).json({ error: 'Model not found' });
    if (!model.content_hash) return res.status(404).json({ error: 'This model is not in the hash store' });
    res.json(store.readMeta(store.hashDirFor(model.content_hash)));
  } catch (e) {
    res.status(500).json({ error: 'Could not read meta.json: ' + e.message });
  }
});

// ─── Folder / USB import ─────────────────────────────────────────────────────
// Admin only: it reads any folder the server can see. The source folder is only
// ever read; new models are copied into the hash store.
router.post('/import-folder', authenticate, requirePermission('importFolder'), async (req, res) => {
  const folderImport = require('../utils/folderImport');
  try {
    const { status } = await folderImport.startImport(req.body && req.body.path, { userId: req.user.id });
    res.status(202).json(status);
  } catch (e) {
    if (e.code === 'RUNNING') return res.status(409).json({ error: e.message, status: folderImport.getImportStatus() });
    res.status(400).json({ error: e.message });
  }
});

router.get('/import-folder/status', authenticate, requirePermission('importFolder'), (req, res) => {
  res.json(require('../utils/folderImport').getImportStatus());
});

router.post('/import-folder/cancel', authenticate, requirePermission('importFolder'), (req, res) => {
  const folderImport = require('../utils/folderImport');
  res.json({ cancelled: folderImport.cancelImport(), status: folderImport.getImportStatus() });
});

// ─── Models still outside the store ──────────────────────────────────────────
// Models from GyroidVault's library folder (or with files in uploads/) are copied
// into the store, keeping their ids, tags, collections and print history. The old
// files are only read and stay where they are.
router.get('/adopt-library/status', authenticate, requirePermission('importFolder'), (req, res) => {
  res.json(store.getAdoptStatus());
});

router.post('/adopt-library', authenticate, requirePermission('importFolder'), (req, res) => {
  try {
    const { status } = store.startAdoptAll();
    res.status(202).json(status);
  } catch (e) {
    if (e.code === 'RUNNING') return res.status(409).json({ error: e.message, status: store.getAdoptStatus() });
    res.status(500).json({ error: e.message });
  }
});

// ─── Automatic sorting ───────────────────────────────────────────────────────
// Where the rules file is, and whether it could be read.
router.get('/sorting-rules', authenticate, requirePermission('organizeLibrary'), (req, res) => {
  try {
    res.json(require('../utils/sorting').rulesInfo());
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Runs the rules again over stored models that are still unsorted.
router.post('/sort-unsorted', authenticate, requirePermission('organizeLibrary'), async (req, res) => {
  try {
    const result = await store.sortUnsorted();
    res.json({ ...result, rules: require('../utils/sorting').rulesInfo() });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ─── Library check ───────────────────────────────────────────────────────────
// The store is LayerLoft's own library. The check compares it with the database and
// reports what doesn't match; it never changes or removes anything.
router.get('/check', authenticate, requirePermission('organizeLibrary'), (req, res) => {
  const { getStatus } = require('../utils/storeCheck');
  res.json({ ...getStatus(), interval_hours: require('../services/backgroundTasks').storeCheckHours() });
});

router.post('/check', authenticate, requirePermission('organizeLibrary'), (req, res) => {
  const storeCheck = require('../utils/storeCheck');
  const { alreadyRunning } = storeCheck.startCheck({ reason: 'manual' });
  if (alreadyRunning) return res.status(409).json({ error: 'A library check is already running', ...storeCheck.getStatus() });
  res.status(202).json(storeCheck.getStatus());
});

// Adds models that are in the store but not in the library back from their
// meta.json, for the hash folders the admin picked.
router.post('/check/add-back', authenticate, requirePermission('organizeLibrary'), (req, res) => {
  const hashes = parseList(req.body && req.body.hashes);
  if (!hashes.length) return res.status(400).json({ error: 'No models picked' });
  try {
    res.json(require('../utils/storeCheck').addBackToLibrary(hashes));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
