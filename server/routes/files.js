const { can, canEditSomeModels } = require('../utils/roles');
const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const { read3mfProjectInfo, list3mfPictures, read3mfPicture } = require('../utils/3mfProject');

const { get, all, run } = require('../database');
const { LIBRARY_PATH, STORE_PATH, UPLOADS_DIR } = require('../config');
const { authenticate, requirePermission, canEditModel } = require('../middleware/auth');
const { heavyLimiter } = require('../middleware/rateLimit');
const { cacheModelFile, CACHE_STORE_SECONDS } = require('../middleware/fileAccess');
const { isInStore } = require('../utils/store');
const { upload, getFileType } = require('../middleware/upload');
const { validatePathConfinement, confineToAny } = require('../middleware/security');
const { contentDisposition, getSettingBool, getZipEntryBuffer, removeOwnUpload, upAxisOf, clearSnapshotThumbnail, getFileUrl, gltfFilesFor, PREVIEW_FILE_TYPES } = require('../utils/modelHelpers');
const BedCheck = require('../../public/js/bed-check.js');
const { viewableModelCondition } = require('../utils/modelFilters');

// A model's files follow the same rule as the model page (#113): a model only in
// private collections is for admins, the owner of one of those collections and the
// model's owner; a model that is also in a public collection is for everyone.
function canSeeModel(user, modelId) {
  const c = viewableModelCondition(user);
  if (!c) return true;
  return !!get(`SELECT 1 AS ok FROM models m WHERE m.id = ? AND ${c.sql}`, [modelId, ...c.params]);
}

// ─── GET /api/files/:id/stream ────────────────────────────────────────────────
router.get('/:id/stream', (req, res, next) => {
  const shareSlug = req.query.share;
  const doStream = () => {
    try {
      const id = Number(req.params.id);
      const file = get('SELECT * FROM files WHERE id=?', [id]);
      if (!file) return res.status(404).json({ error: 'File not found' });

      if (shareSlug) {
        const share = get("SELECT * FROM shares WHERE id=? AND (expires_at IS NULL OR expires_at > datetime('now'))", [shareSlug]);
        if (!share || file.model_id !== share.model_id) {
          return res.status(403).json({ error: 'Invalid or expired share link' });
        }
      } else {
        // Enforce privacy check: if model is in private project(s), ensure user is owner or admin
        if (!canSeeModel(req.user, file.model_id)) {
          return res.status(403).json({ error: 'Access denied to private file' });
        }
      }

      if (file.is_archive_entry && file.library_path && file.library_path.includes('::')) {
        const [zipPath, entryPath] = file.library_path.split('::');
        const confinedZip = confineToAny([LIBRARY_PATH, STORE_PATH], zipPath);
        if (!confinedZip || !fs.existsSync(confinedZip)) return res.status(404).json({ error: 'Archive file not found' });

        const AdmZip = require('adm-zip');
        const zip = new AdmZip(confinedZip);
        const entry = zip.getEntry(entryPath);
        if (!entry) return res.status(404).json({ error: 'File not found in archive' });

        const mimeMap = {
          '.stl': 'model/stl',
          '.3mf': 'model/3mf',
          '.obj': 'model/obj',
          '.mtl': 'model/mtl',
          '.amf': 'application/x-amf',
          '.glb': 'model/gltf-binary',
          '.gltf': 'model/gltf+json',
          '.bin': 'application/octet-stream',
          '.ply': 'application/x-ply',
          '.step': 'model/step',
          '.stp': 'model/step',
          '.f3d': 'application/octet-stream',
          '.gcode': 'text/x-gcode',
          '.bgcode': 'application/octet-stream',
          '.png': 'image/png',
          '.jpg': 'image/jpeg',
          '.jpeg': 'image/jpeg',
          '.webp': 'image/webp',
          '.pdf': 'application/pdf',
          '.txt': 'text/plain',
          '.md': 'text/markdown'
        };
        const ext = path.extname(file.filename).toLowerCase();
        const contentType = mimeMap[ext] || 'application/octet-stream';

        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Disposition', contentDisposition('inline', file.filename));
        const entryData = getZipEntryBuffer(entry);
        cacheModelFile(CACHE_STORE_SECONDS)(res);
        return res.send(entryData);
      }

      if (file.library_path && fs.existsSync(file.library_path)) {
        const confined = confineToAny([LIBRARY_PATH, STORE_PATH], file.library_path);
        if (!confined) return res.status(403).json({ error: 'Access denied' });
        cacheModelFile(isInStore(confined) ? CACHE_STORE_SECONDS : undefined)(res);
        return res.sendFile(confined);
      }
      const uploadPath = path.join(UPLOADS_DIR, file.filename);
      if (fs.existsSync(uploadPath)) {
        const confined = validatePathConfinement(UPLOADS_DIR, path.relative(UPLOADS_DIR, uploadPath));
        if (!confined) return res.status(403).json({ error: 'Access denied' });
        cacheModelFile()(res);
        return res.sendFile(confined);
      }

      res.status(404).json({ error: 'File data not found on disk' });
    } catch (e) {
      if (e && e.code === 'ZIP_ENTRY_TOO_LARGE') return res.status(413).json({ error: e.message });
      console.error('Stream error:', e);
      res.status(500).json({ error: 'Failed to stream file' });
    }
  };

  if (shareSlug) {
    doStream();
  } else if (getSettingBool('require_login_to_view')) {
    authenticate(req, res, doStream);
  } else {
    doStream();
  }
});

// ─── GET /api/files/:id/3mf-info ─────────────────────────────────────────────
// The project information saved inside a 3MF: title, designer, description,
// license, copyright, dates and the program that saved it. Only reads the file.
// Runs read(file) for a 3MF file row, with the same login and private
// collection checks as downloads.
function with3mfFile(req, res, label, read) {
  const doRead = () => {
    try {
      const file = get('SELECT * FROM files WHERE id=?', [Number(req.params.id)]);
      if (!file || file.file_type !== '3mf') return res.status(404).json({ error: '3MF file not found' });
      if (!canSeeModel(req.user, file.model_id)) {
        return res.status(403).json({ error: 'Access denied to private file' });
      }
      read(file);
    } catch (e) {
      console.error(`3MF ${label} error:`, e);
      res.status(500).json({ error: `Failed to read the 3MF ${label}` });
    }
  };

  if (getSettingBool('require_login_to_view')) {
    authenticate(req, res, doRead);
  } else {
    doRead();
  }
}

router.get('/:id/3mf-info', (req, res) => {
  with3mfFile(req, res, 'information', (file) => {
    const result = read3mfProjectInfo(file);
    if (result.error) return res.status(422).json({ error: result.error });
    res.json({ file_id: file.id, info: result.info });
  });
});

// ─── GET /api/files/:id/3mf-pictures[/:index] ────────────────────────────────
// The pictures saved in a 3MF project (Auxiliaries/Model Pictures and the like),
// PNG, JPEG or WebP up to 4 MB each. Slicer plate previews are not included.
router.get('/:id/3mf-pictures', (req, res) => {
  with3mfFile(req, res, 'pictures', (file) => {
    const result = list3mfPictures(file);
    if (result.error) return res.status(422).json({ error: result.error });
    res.json({
      file_id: file.id,
      pictures: result.pictures.map((p, index) => ({ index, name: p.name, folder: p.folder, size: p.size, type: p.type })),
      skipped: result.skipped
    });
  });
});

router.get('/:id/3mf-pictures/:index', (req, res) => {
  with3mfFile(req, res, 'picture', (file) => {
    const index = /^\d+$/.test(req.params.index) ? Number(req.params.index) : -1;
    const result = index >= 0 ? read3mfPicture(file, index) : { status: 404, error: 'Picture not found' };
    if (result.error) return res.status(result.status).json({ error: result.error });
    res.setHeader('Content-Type', `image/${result.type}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(result.data);
  });
});

// ─── GET /api/files/:id/download/:filename? ──────────────────────────────────
router.get('/:id/download/:filename?', heavyLimiter, (req, res, next) => {
  const shareSlug = req.query.share;
  const doDownload = () => {
    try {
      const file = get('SELECT * FROM files WHERE id=?', [Number(req.params.id)]);
      if (!file) return res.status(404).json({ error: 'File not found' });

      if (shareSlug) {
        const share = get("SELECT * FROM shares WHERE id=? AND (expires_at IS NULL OR expires_at > datetime('now'))", [shareSlug]);
        if (!share || file.model_id !== share.model_id) {
          return res.status(403).json({ error: 'Invalid or expired share link' });
        }
      } else {
        if (!canSeeModel(req.user, file.model_id)) {
          return res.status(403).json({ error: 'Access denied to private file' });
        }
      }

      if (file.is_archive_entry && file.library_path && file.library_path.includes('::')) {
        const [zipPath, entryPath] = file.library_path.split('::');
        const confinedZip = confineToAny([LIBRARY_PATH, STORE_PATH], zipPath);
        if (!confinedZip || !fs.existsSync(confinedZip)) return res.status(404).json({ error: 'Archive file not found' });
        const AdmZip = require('adm-zip');
        const zip = new AdmZip(confinedZip);
        const entry = zip.getEntry(entryPath);
        if (!entry) return res.status(404).json({ error: 'File not found in archive' });
        const data = getZipEntryBuffer(entry);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Disposition', contentDisposition('attachment', file.filename));
        return res.send(data);
      }

      const p = file.library_path || path.join(UPLOADS_DIR, file.filename);
      if (!fs.existsSync(p)) return res.status(404).json({ error: 'File not found on disk' });

      const confined = file.library_path
        ? confineToAny([LIBRARY_PATH, STORE_PATH], p)
        : validatePathConfinement(UPLOADS_DIR, path.relative(UPLOADS_DIR, p));
      if (!confined) return res.status(403).json({ error: 'Access denied' });

      res.download(confined, file.original_name);
    } catch (e) {
      if (e && e.code === 'ZIP_ENTRY_TOO_LARGE') return res.status(413).json({ error: e.message });
      console.error(e); res.status(500).json({ error: 'Failed to download' });
    }
  };

  if (shareSlug) {
    doDownload();
  } else if (getSettingBool('require_login_to_view')) {
    authenticate(req, res, doDownload);
  } else {
    doDownload();
  }
});

// ─── GET /api/files/:id/3mf/:filename? ───────────────────────────────────────
// Serve any STL or 3MF as a 3MF. Bambu Studio's bambustudio:// handler refuses a
// URL that does not end in .3mf, so a plain STL has to be wrapped server-side.
router.get('/:id/3mf/:filename?', heavyLimiter, (req, res) => {
  const shareSlug = req.query.share;
  const doConvert = () => {
    try {
      const { stlToMesh, meshTo3mf } = require('../utils/3mf');
      const file = get('SELECT * FROM files WHERE id=?', [Number(req.params.id)]);
      if (!file) return res.status(404).json({ error: 'File not found' });

      if (shareSlug) {
        const share = get("SELECT * FROM shares WHERE id=? AND (expires_at IS NULL OR expires_at > datetime('now'))", [shareSlug]);
        if (!share || file.model_id !== share.model_id) {
          return res.status(403).json({ error: 'Invalid or expired share link' });
        }
      } else {
        if (!canSeeModel(req.user, file.model_id)) {
          return res.status(403).json({ error: 'Access denied to private file' });
        }
      }

      if (file.file_type !== 'stl' && file.file_type !== '3mf') {
        return res.status(415).json({ error: 'Only STL and 3MF files can be served as 3MF' });
      }

      const name = String(file.original_name || file.filename).replace(/\.[^.]+$/, '').replace(/[/\\?%*:|"<>]/g, '_');
      let rawBuffer = null;

      if (file.is_archive_entry && file.library_path && file.library_path.includes('::')) {
        const [zipPath, entryPath] = file.library_path.split('::');
        const confinedZip = confineToAny([LIBRARY_PATH, STORE_PATH], zipPath);
        if (!confinedZip || !fs.existsSync(confinedZip)) return res.status(404).json({ error: 'Archive file not found' });
        const AdmZip = require('adm-zip');
        const zip = new AdmZip(confinedZip);
        const entry = zip.getEntry(entryPath);
        if (!entry) return res.status(404).json({ error: 'File not found in archive' });
        rawBuffer = getZipEntryBuffer(entry);
        res.setHeader('Content-Type', 'model/3mf');
        if (file.file_type === '3mf') {
          res.setHeader('Content-Disposition', contentDisposition('attachment', `${name}.3mf`));
          return res.send(rawBuffer);
        }
      } else {
        const p = file.library_path || path.join(UPLOADS_DIR, file.filename);
        if (!fs.existsSync(p)) return res.status(404).json({ error: 'File not found on disk' });

        const confined = file.library_path
          ? confineToAny([LIBRARY_PATH, STORE_PATH], p)
          : validatePathConfinement(UPLOADS_DIR, path.relative(UPLOADS_DIR, p));
        if (!confined) return res.status(403).json({ error: 'Access denied' });

        res.setHeader('Content-Type', 'model/3mf');
        if (file.file_type === '3mf') return res.download(confined, `${name}.3mf`);

        if (fs.statSync(confined).size > 300 * 1024 * 1024) {
          return res.status(413).json({ error: 'File too large to convert to 3MF' });
        }
        rawBuffer = fs.readFileSync(confined);
      }

      const mesh = stlToMesh(rawBuffer);
      if (!mesh.tris.length) return res.status(422).json({ error: 'No triangles found in STL' });

      const buffer = meshTo3mf(mesh);
      res.setHeader('Content-Disposition', contentDisposition('attachment', `${name}.3mf`));
      res.setHeader('Content-Length', buffer.length);
      res.send(buffer);
    } catch (e) { console.error(e); res.status(500).json({ error: 'Failed to build 3MF' }); }
  };

  if (shareSlug) {
    doConvert();
  } else if (getSettingBool('require_login_to_view')) {
    authenticate(req, res, doConvert);
  } else {
    doConvert();
  }
});

// ─── DELETE /api/files/:id ────────────────────────────────────────────────────
router.delete('/:id', authenticate, (req, res) => {
  try {
    if (!canEditSomeModels(req.user)) return res.status(403).json({ error: 'Your role can\'t change models' });
    const file = get('SELECT f.*, m.user_id as model_owner, m.content_hash as model_hash FROM files f JOIN models m ON f.model_id = m.id WHERE f.id=?', [Number(req.params.id)]);
    if (!file) return res.status(404).json({ error: 'File not found' });
    if (!canEditModel(req.user, { user_id: file.model_owner })) return res.status(403).json({ error: 'Forbidden' });
    if (file.model_hash && file.content_hash === file.model_hash && !file.is_archive_entry) {
      return res.status(409).json({ error: 'This is the file the model is identified by in the hash store. Delete the whole model instead.' });
    }
    
    const deleteDisk = req.query.deleteDisk === 'true';
    
    // LayerLoft's own copy in data/uploads goes.
    removeOwnUpload(file.filename, file.library_path);
    
    // deleteDisk only ever deletes LayerLoft's own copy in the store. A file anywhere
    // else (the old library folder, a folder of yours) is only removed from the app.
    const store = require('../utils/store');
    if (deleteDisk && file.library_path && !file.is_archive_entry && store.isInStore(file.library_path)
        && fs.existsSync(file.library_path) && fs.statSync(file.library_path).isFile()) {
      try { fs.unlinkSync(file.library_path); } catch (err) { console.error('Failed to delete stored file:', err); }
    }
    
    run('DELETE FROM files WHERE id=?', [file.id]);
    if (file.model_hash && file.library_path && !file.is_archive_entry) {
      // Entries listed from inside a stored ZIP go with it.
      run('DELETE FROM files WHERE model_id=? AND library_path LIKE ?', [file.model_id, file.library_path + '::%']);
    }
    run("UPDATE models SET updated_at=datetime('now') WHERE id=?", [file.model_id]);
    if (file.model_hash) require('../utils/store').syncMetaFromDb(file.model_id);
    res.json({ success: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Failed to delete file' }); }
});

// ─── PUT /api/files/:id/up-axis ───────────────────────────────────────────────
// The viewer's Upright button: which axis of a 3D file points up ('y' or 'z'), for a
// file that is the other way round from the default of its type (Y for OBJ and glTF,
// Z for STL, 3MF, AMF, PLY and STEP). null goes back to the default. Only the database and the
// model's meta.json change, never the file itself. The model's rendered thumbnail
// is removed, so the grid renders it again standing the new way.
router.put('/:id/up-axis', authenticate, (req, res) => {
  try {
    if (!canEditSomeModels(req.user)) return res.status(403).json({ error: 'Your role can\'t change models' });
    const file = get('SELECT f.*, m.user_id as model_owner, m.content_hash as model_hash FROM files f JOIN models m ON f.model_id = m.id WHERE f.id=?', [Number(req.params.id)]);
    if (!file) return res.status(404).json({ error: 'File not found' });
    if (!canEditModel(req.user, { user_id: file.model_owner })) return res.status(403).json({ error: 'Forbidden' });
    if (!PREVIEW_FILE_TYPES.includes(file.file_type)) return res.status(400).json({ error: 'Only a 3D model file has an up axis' });
    const value = req.body ? req.body.up_axis : undefined;
    if (value !== 'y' && value !== 'z' && value !== null) return res.status(400).json({ error: "up_axis must be 'y', 'z' or null" });

    let metadata = {};
    try { metadata = JSON.parse(file.metadata || '{}') || {}; } catch (e) { metadata = {}; }
    if (typeof metadata !== 'object' || Array.isArray(metadata)) metadata = {};
    if (value === null) delete metadata.upAxis; else metadata.upAxis = value;
    // The size was measured the old way up; the model page measures it again (#59).
    delete metadata.size;
    // Saved as {} rather than NULL when empty, so meta.json drops an old upAxis too.
    run('UPDATE files SET metadata=? WHERE id=?', [JSON.stringify(metadata), file.id]);

    const model = get('SELECT * FROM models WHERE id=?', [file.model_id]);
    const thumbnail_cleared = clearSnapshotThumbnail(model);
    if (file.model_hash) require('../utils/store').syncMetaFromDb(file.model_id);
    res.json({ up_axis: upAxisOf(file.id), thumbnail_cleared });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Failed to save the up axis' }); }
});

// ─── GET /api/files/unmeasured ────────────────────────────────────────────────
// The bed check (#59): 3D files this account may change that have no size yet, so
// the Models page's "Measure now" button can measure them in the browser. At most
// `limit` files (up to 200) come back; total says how many there are.
router.get('/unmeasured', authenticate, (req, res) => {
  try {
    if (!canEditSomeModels(req.user)) return res.json({ total: 0, files: [] });
    const types = BedCheck.SIZED_TYPES.map(() => '?').join(',');
    const conds = [
      'm.parent_id IS NULL',
      `lower(f.file_type) IN (${types})`,
      "json_extract(CASE WHEN json_valid(f.metadata) THEN f.metadata ELSE '{}' END, '$.size') IS NULL"
    ];
    const params = [...BedCheck.SIZED_TYPES];
    if (!can(req.user, 'editAnyModel')) {
      // The edit lock (#48): an uploader measures only the models their account added.
      conds.push('m.user_id = ?');
      params.push(req.user.id);
    }
    const where = conds.join(' AND ');
    const total = get(`SELECT COUNT(*) as n FROM files f JOIN models m ON f.model_id = m.id WHERE ${where}`, params).n;
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 200));
    const rows = all(`SELECT f.* FROM files f JOIN models m ON f.model_id = m.id WHERE ${where} ORDER BY f.id LIMIT ?`, [...params, limit]);
    res.json({
      total,
      files: rows.map(f => ({
        id: f.id,
        model_id: f.model_id,
        file_type: String(f.file_type).toLowerCase(),
        original_name: f.original_name || f.filename,
        url: getFileUrl(f),
        up_axis: upAxisOf(f),
        ...(String(f.file_type).toLowerCase() === 'gltf' ? { gltf_files: gltfFilesFor(f.id) } : {})
      }))
    });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Failed to list the files to measure' }); }
});

// ─── PUT /api/files/:id/size ──────────────────────────────────────────────────
// The bed check (#59): a 3D file's size in mm, measured by the model page's viewer
// the first time it opens, after the file's up axis: { x, y, z } and, for a file with
// several objects, `largest` (the biggest one). up_axis is the up axis it was measured
// with, so a size measured before an Upright change isn't saved over the new one.
// Only the database and the model's meta.json change, never the file itself.
router.put('/:id/size', authenticate, (req, res) => {
  try {
    if (!canEditSomeModels(req.user)) return res.status(403).json({ error: 'Your role can\'t change models' });
    const file = get('SELECT f.*, m.user_id as model_owner, m.content_hash as model_hash FROM files f JOIN models m ON f.model_id = m.id WHERE f.id=?', [Number(req.params.id)]);
    if (!file) return res.status(404).json({ error: 'File not found' });
    if (!canEditModel(req.user, { user_id: file.model_owner })) return res.status(403).json({ error: 'Forbidden' });
    if (!BedCheck.SIZED_TYPES.includes(file.file_type)) return res.status(400).json({ error: 'Only a 3D model file has a size' });
    const body = req.body || {};
    const size = BedCheck.cleanSize(body);
    if (!size) return res.status(400).json({ error: 'The size needs x, y and z in mm, each above 0' });
    if (body.largest !== undefined && body.largest !== null && !size.largest) return res.status(400).json({ error: 'The largest object needs x, y and z in mm, each above 0' });
    const measuredUp = body.up_axis === undefined ? null : body.up_axis;
    if (measuredUp !== 'y' && measuredUp !== 'z' && measuredUp !== null) return res.status(400).json({ error: "up_axis must be 'y', 'z' or null" });
    if (measuredUp !== upAxisOf(file)) return res.status(409).json({ error: 'The file was turned upright another way since it was measured' });

    let metadata = {};
    try { metadata = JSON.parse(file.metadata || '{}') || {}; } catch (e) { metadata = {}; }
    if (typeof metadata !== 'object' || Array.isArray(metadata)) metadata = {};
    metadata.size = size;
    run('UPDATE files SET metadata=? WHERE id=?', [JSON.stringify(metadata), file.id]);
    if (file.model_hash) require('../utils/store').syncMetaFromDb(file.model_id);
    res.json({ size });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Failed to save the size' }); }
});

// ─── POST /api/files/:id/send-to-printer ──────────────────────────────────────
router.post('/:id/send-to-printer', authenticate, requirePermission('sendToPrinter'), async (req, res) => {
  try {
    const { printer_id } = req.body;
    // Start printing right after the upload (off unless the request asks for it).
    const startPrint = req.body.start_print === true || req.body.start_print === 'true';
    if (!printer_id) return res.status(400).json({ error: 'Printer ID required' });
    
    const file = get('SELECT f.*, m.user_id as model_owner FROM files f JOIN models m ON f.model_id = m.id WHERE f.id=?', [Number(req.params.id)]);
    if (!file) return res.status(404).json({ error: 'File not found' });
    if (!canSeeModel(req.user, file.model_id)) return res.status(403).json({ error: 'Access denied to private file' });
    
    // Only the account's own printers (#67).
    const printers = require('../utils/userSettings').userPrinters(req.user.id);
    if (!printers.length) return res.status(400).json({ error: 'No printers configured' });
    const printer = printers.find(p => String(p.id) === String(printer_id));
    if (!printer) return res.status(404).json({ error: 'Printer not found' });
    // A printer can be saved with only a bed size, for the bed check (issue #58).
    if (!printer.url) return res.status(400).json({ error: 'This printer has no Moonraker URL, so files can\'t be sent to it' });
    // Only the Owner may send to a printer on the local network (#67), checked on the
    // address the connection really uses.
    const netGuard = require('../utils/netGuard');
    const allowLocal = netGuard.mayUseLocal(req.user);
    const printerFetch = (url, init) => netGuard.guardedFetch(url, init, { allowLocal });
    
    const targetPath = file.library_path || path.join(UPLOADS_DIR, file.filename);
    if (!fs.existsSync(targetPath)) return res.status(404).json({ error: 'Physical file not found on disk' });
    
    const fileData = fs.readFileSync(targetPath);
    const blob = new Blob([fileData]);
    
    const headers = {};
    if (printer.api_key) {
      headers['X-Api-Key'] = printer.api_key;
    }

    // Only start the print when the printer is not busy. If its state can't be read,
    // Moonraker decides: it refuses to start a print while one is running.
    let startNow = startPrint;
    let notStartedReason = null;
    if (startNow) {
      try {
        const statusRes = await printerFetch(`${printer.url}/printer/objects/query?print_stats`, { headers, signal: AbortSignal.timeout(5000) });
        if (statusRes.ok) {
          const state = (await statusRes.json())?.result?.status?.print_stats?.state;
          if (state === 'printing' || state === 'paused') {
            startNow = false;
            notStartedReason = `The printer is ${state}, so the file was sent but not started.`;
          }
        }
      } catch (e) {
        if (e && e.code === 'ELOCALADDRESS') throw e;
        /* state unknown: let Moonraker decide */
      }
    }

    const fd = new FormData();
    fd.append('file', blob, file.original_name || file.filename);
    fd.append('root', 'gcodes');
    if (startNow) fd.append('print', 'true');

    const moonrakerUrl = `${printer.url}/server/files/upload`;

    const response = await printerFetch(moonrakerUrl, {
      method: 'POST',
      headers,
      body: fd
    });
    
    if (!response.ok) {
      const txt = await response.text();
      return res.status(response.status).json({ error: 'Moonraker error: ' + txt });
    }
    
    const result = await response.json();
    res.json({ success: true, result, started: startNow, ...(notStartedReason ? { message: notStartedReason } : {}) });
  } catch (e) {
    if (e && e.code === 'ELOCALADDRESS') return res.status(400).json({ error: `Can't send to this printer: ${e.message}` });
    console.error('Send to printer error:', e);
    res.status(500).json({ error: 'Failed to send to printer: ' + e.message });
  }
});

// ─── Slicer Upload Handler (mounted at /api/upload-slicer) ───────────────────
// A file sent from a slicer is imported into the store like any other upload and
// sorted by the rules. Sending the same file again finds the model it is already in.
const uploadSlicerHandler = [authenticate, upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  try {
    const filename = path.basename(req.file.originalname);
    if (looksExecutable(req.file.path)) {
      console.error(`[SECURITY] Blocked slicer upload of ${filename}: executable magic bytes`);
      return res.status(400).json({ error: 'This file can not be imported' });
    }
    const store = require('../utils/store');
    const result = await store.importModel({
      name: path.parse(filename).name,
      files: [{ path: req.file.path, relPath: filename }],
      userId: req.user.id,
      source: { kind: 'slicer', names: [filename] }
    });
    res.status(result.status === 'imported' ? 201 : 200).json({
      success: true,
      status: result.status,
      model_id: result.modelId,
      name: result.name,
      message: result.status === 'imported' ? 'Uploaded successfully' : `Already in your library as "${result.name}"`
    });
  } catch (e) {
    console.error('Slicer upload failed:', e);
    res.status(400).json({ error: e.message || 'Failed to process slicer upload' });
  } finally {
    fs.promises.unlink(req.file.path).catch(() => {});
  }
}];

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

module.exports = {
  router,
  uploadSlicerHandler
};

