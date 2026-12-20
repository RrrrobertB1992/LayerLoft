const { can, canDeleteSomeModels } = require('../utils/roles');
const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');

const { get, all, run } = require('../database');
const { modelListConditions, viewableModelCondition } = require('../utils/modelFilters');
const { LIBRARY_PATH, STORE_PATH, UPLOADS_DIR } = require('../config');
const { authenticate, requirePermission, canEditModel, canDeleteModel } = require('../middleware/auth');
const { upload, getFileType } = require('../middleware/upload');
const { validatePathConfinement, confineToAny, safeUrl } = require('../middleware/security');
const { contentDisposition, getFileUrl, getThumbUrl, mtlFilesForObj, gltfFilesFor, PREVIEW_FILE_TYPES, upAxisOf, sizeOf, clearSnapshotThumbnail, SNAPSHOT_RE, deleteModelInternal, getZipEntryBuffer, getSettingBool, removeOwnUpload } = require('../utils/modelHelpers');
const { SIZED_TYPES: BED_CHECK_TYPES } = require('../../public/js/bed-check.js');
// AI tag suggestions for new uploads (#60): only kept for the model page, never applied.
const aiSuggestions = require('../utils/aiSuggestions');
// The 3D file types a card can draw, as an SQL list: 'stl','3mf',...
const PREVIEW_TYPES_SQL = PREVIEW_FILE_TYPES.map(t => `'${t}'`).join(',');

// ─── GET /api/models ──────────────────────────────────────────────────────────
router.get('/', (req, res) => {
  try {
    const { sort = 'updated', order, page = 1, limit = 24 } = req.query;
    const needsFileCountSort = sort === 'files';
    const needsPrintCountSort = sort === 'prints';
    // Size = the model's files on disk. A file inside a ZIP is already counted in the ZIP.
    const needsSizeSort = sort === 'size';
    let query = `SELECT m.*, c.name as category_name, c.color as category_color, u.username as uploader_name,
      (SELECT id FROM models WHERE parent_id=m.id ORDER BY created_at DESC, id DESC LIMIT 1) as latest_version_id,
      (SELECT COUNT(*) FROM models WHERE parent_id=m.id) as version_count
      ${needsFileCountSort ? ',(SELECT COUNT(*) FROM files WHERE model_id=m.id) as file_count' : ''}
      ${needsPrintCountSort ? ',(SELECT COUNT(*) FROM print_history WHERE model_id=m.id) as print_count' : ''}
      ${needsSizeSort ? ',(SELECT COALESCE(SUM(file_size),0) FROM files WHERE model_id=m.id AND COALESCE(is_archive_entry,0)=0) as total_size' : ''}
      FROM models m
      LEFT JOIN categories c ON m.category_id=c.id
      LEFT JOIN users u ON m.user_id=u.id`;
    
    // The filters are shared with smart collections (#53), so both find the same models.
    const { conds, params } = modelListConditions(req.query);
    // Only the models this account may open (#104): a model that is only in private
    // collections is listed for admins, the owner of one of those collections and the
    // model's owner, the same rule as opening it (GET /api/models/:id).
    const access = viewableModelCondition(req.user);
    if (access) {
      conds.push(access.sql);
      params.push(...access.params);
    }
    // A private collection's models are listed only for its owner and admins, as its page is.
    if (req.query.project_id) {
      const collection = get('SELECT visibility, user_id FROM projects WHERE id=?', [Number(req.query.project_id)]);
      if (collection && collection.visibility === 'private' && !(req.user && (can(req.user, 'manageAllCollections') || collection.user_id === req.user.id))) {
        return res.status(403).json({ error: 'Forbidden: Private project' });
      }
    }

    let countQuery = 'SELECT COUNT(m.id) as total FROM models m';
    if (conds.length) {
      const whereClause = ' WHERE ' + conds.join(' AND ');
      query += whereClause;
      countQuery += whereClause;
    }
    
    const totalItems = get(countQuery, params).total;
    // Space the models found take on disk. A file inside a ZIP is already counted in the ZIP.
    const whereFound = conds.length ? ' WHERE ' + conds.join(' AND ') : '';
    const totalSizeObj = get(`SELECT COALESCE(SUM(f.file_size),0) as total_bytes FROM files f WHERE COALESCE(f.is_archive_entry,0)=0 AND f.model_id IN (SELECT m.id FROM models m${whereFound})`, params);
    const parsedLimit = Math.min(500, Math.max(1, Math.floor(Number(limit)) || 24));
    const parsedPage = Math.max(1, Number(page) || 1);
    const totalPages = Math.ceil(totalItems / parsedLimit);
    const offset = (parsedPage - 1) * parsedLimit;

    // Creator sorts A to Z, with models that have no creator last.
    const sortMap = { name:'m.name', created:'m.created_at', updated:'m.updated_at', prints:'print_count', files:'file_count', size:'total_size', creator:"(COALESCE(m.creator,'')='') ASC, m.creator COLLATE NOCASE" };
    const sqlOrder = order ? (order === 'asc' ? 'ASC' : 'DESC') : (sort === 'name' || sort === 'creator' ? 'ASC' : 'DESC');
    query += ` ORDER BY ${sortMap[sort]||'m.updated_at'} ${sqlOrder} LIMIT ? OFFSET ?`;
    params.push(parsedLimit, offset);
    
    const rawModels = all(query, params);
    const modelIds = rawModels.map(m => m.id);

    // High-performance batched tag, project, file stats, and preview fetching for current page
    const tagsByModel = {};
    const projectsByModel = {};
    const fileStatsByModel = {};
    const printCountByModel = {};
    // Each model's newest 3D file of each type, for its card's preview.
    const newestByModelAndType = {};
    const previewFileById = {};

    if (modelIds.length) {
      const placeholders = modelIds.map(() => '?').join(',');
      const allTags = all(`SELECT mt.model_id, t.id, t.name FROM tags t JOIN model_tags mt ON mt.tag_id=t.id WHERE mt.model_id IN (${placeholders})`, modelIds);
      allTags.forEach(t => {
        if (!tagsByModel[t.model_id]) tagsByModel[t.model_id] = [];
        tagsByModel[t.model_id].push({ id: t.id, name: t.name });
      });

      // Someone else's private collections are left out, as on the model page.
      const allProjects = all(`SELECT pm.model_id, p.id, p.name, p.visibility, p.user_id FROM projects p JOIN project_models pm ON pm.project_id=p.id WHERE pm.model_id IN (${placeholders})`, modelIds)
        .filter(p => p.visibility === 'public' || (req.user && (can(req.user, 'manageAllCollections') || p.user_id === req.user.id)));
      allProjects.forEach(p => {
        if (!projectsByModel[p.model_id]) projectsByModel[p.model_id] = [];
        projectsByModel[p.model_id].push({ id: p.id, name: p.name, visibility: p.visibility });
      });

      const fileCounts = all(`SELECT model_id, COUNT(*) as file_count, GROUP_CONCAT(DISTINCT file_type) as file_types FROM files WHERE model_id IN (${placeholders}) GROUP BY model_id`, modelIds);
      fileCounts.forEach(r => { fileStatsByModel[r.model_id] = r; });

      const printCounts = all(`SELECT model_id, COUNT(*) as print_count FROM print_history WHERE model_id IN (${placeholders}) GROUP BY model_id`, modelIds);
      printCounts.forEach(r => { printCountByModel[r.model_id] = r.print_count; });

      // The newest 3D file of each type per model, in one pass (newest-first)
      const previewCandidates = all(`SELECT id, model_id, filename, library_path, file_type, is_archive_entry, uploaded_at FROM files WHERE model_id IN (${placeholders}) AND file_type IN (${PREVIEW_TYPES_SQL}) ORDER BY uploaded_at DESC`, modelIds);
      previewCandidates.forEach(f => {
        const byType = newestByModelAndType[f.model_id] || (newestByModelAndType[f.model_id] = {});
        if (!byType[f.file_type]) byType[f.file_type] = f;
        previewFileById[f.id] = f;
      });

      // Handle any explicit preview_file_id not already fetched
      const previewIds = [...new Set(rawModels.map(m => m.preview_file_id).filter(id => id != null && !previewFileById[id]))];
      if (previewIds.length) {
        const pPlaceholders = previewIds.map(() => '?').join(',');
        const extraPreview = all(`SELECT id, filename, library_path, file_type, is_archive_entry FROM files WHERE id IN (${pPlaceholders}) AND file_type IN (${PREVIEW_TYPES_SQL})`, previewIds);
        extraPreview.forEach(f => { previewFileById[f.id] = f; });
      }
    }

    const models = rawModels.map(m => {
      // The chosen preview file, else the newest file of the first type in
      // PREVIEW_FILE_TYPES the model has (STL, then 3MF, OBJ, AMF, glTF, PLY, STEP).
      const preview = m.preview_file_id != null ? previewFileById[m.preview_file_id] : null;
      const byType = newestByModelAndType[m.id] || {};
      const fallbackType = PREVIEW_FILE_TYPES.find(t => byType[t]);
      // Pass the whole file row: a file inside a ZIP is streamed by its id.
      const previewRow = preview || (fallbackType ? byType[fallbackType] : null);
      let stl_url = null;
      let stl_file_type = null;
      if (previewRow) {
        stl_url = getFileUrl(previewRow);
        stl_file_type = previewRow.file_type;
      }
      // An OBJ preview gets the .mtl files it can take its colors from.
      const mtl_files = stl_file_type === 'obj' ? mtlFilesForObj(previewRow.id) : [];
      // A .gltf preview gets the .bin files and pictures it keeps its parts in.
      const gltf_files = stl_file_type === 'gltf' ? gltfFilesFor(previewRow.id) : [];
      // The up axis set for the preview file with the Upright button, if any.
      const up_axis = previewRow ? upAxisOf(previewRow) : null;
      
      let thumb_url = getThumbUrl(m.thumbnail, m.library_path);

      const fstats = fileStatsByModel[m.id];
      const print_count = printCountByModel[m.id] || 0;

      return {
        ...m,
        thumbnail: thumb_url,
        stl_file: stl_url,
        // The card picks the 3D loader from this: a file inside a ZIP has no extension in its URL.
        stl_file_type,
        mtl_files,
        gltf_files,
        up_axis,
        file_count: fstats ? fstats.file_count : 0,
        file_types: fstats && fstats.file_types ? [...new Set(fstats.file_types.split(','))] : [],
        print_count,
        tags: tagsByModel[m.id] || [],
        projects: projectsByModel[m.id] || [],
        has_printed: print_count > 0,
      };
    });

    const totalStorageBytes = totalSizeObj?.total_bytes || 0;
    
    res.json({
      models,
      totalItems,
      totalPages,
      currentPage: parsedPage,
      limit: parsedLimit,
      totalStorageBytes
    });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Failed to fetch models' }); }
});

// ─── GET /api/models/:id ──────────────────────────────────────────────────────
router.get('/:id', (req, res) => {
  try {
    const id = Number(req.params.id);
    const model = get('SELECT m.*,c.name as category_name,c.color as category_color, u.username as uploader_name FROM models m LEFT JOIN categories c ON m.category_id=c.id LEFT JOIN users u ON m.user_id=u.id WHERE m.id=?', [id]);
    if (!model) return res.status(404).json({ error: 'Model not found' });

    // Enforce private collection access control
    const privateProjects = all('SELECT p.id, p.user_id FROM projects p JOIN project_models pm ON p.id=pm.project_id WHERE pm.model_id=? AND p.visibility="private"', [id]);
    const publicProjects = all('SELECT p.id FROM projects p JOIN project_models pm ON p.id=pm.project_id WHERE pm.model_id=? AND p.visibility="public"', [id]);
    if (privateProjects.length > 0 && publicProjects.length === 0) {
      if (!req.user || (!can(req.user, 'manageAllCollections') && !privateProjects.some(p => p.user_id === req.user.id) && model.user_id !== req.user.id)) {
        return res.status(403).json({ error: 'Access denied to private model' });
      }
    }

    if (model.thumbnail) {
      model.thumbnail_url = getThumbUrl(model.thumbnail, model.library_path);
    }

    model.files = all('SELECT f.*, u.username as uploader_name FROM files f LEFT JOIN users u ON f.user_id=u.id WHERE f.model_id=? ORDER BY (CASE WHEN f.id = ? THEN 0 ELSE 1 END), f.uploaded_at DESC', [model.id, model.preview_file_id || 0]).map(f => ({
      ...f,
      is_preview: Boolean(model.preview_file_id && f.id === model.preview_file_id),
      url: getFileUrl(f),
      // The viewer colors an OBJ from the .mtl file it names.
      ...(f.file_type === 'obj' ? { mtl_files: mtlFilesForObj(f.id) } : {}),
      // The viewer reads a .gltf's separate .bin files and pictures from these.
      ...(f.file_type === 'gltf' ? { gltf_files: gltfFilesFor(f.id) } : {}),
      // The up axis set with the viewer's Upright button, or null for the file type's default.
      up_axis: upAxisOf(f),
      // The measured size for the bed check (#59), or null until the page measures it.
      ...(BED_CHECK_TYPES.includes(f.file_type) ? { size: sizeOf(f) } : {})
    }));
    model.prints = all('SELECT ph.*,mat.name as material_name, u.username as printer_name FROM print_history ph LEFT JOIN materials mat ON ph.material_id=mat.id LEFT JOIN users u ON ph.user_id=u.id WHERE ph.model_id=? ORDER BY ph.printed_at DESC', [model.id]);
    model.tags = all('SELECT t.id,t.name FROM tags t JOIN model_tags mt ON mt.tag_id=t.id WHERE mt.model_id=?', [model.id]);
    model.projects = all('SELECT p.id, p.name, p.visibility, p.user_id FROM projects p JOIN project_models pm ON p.id=pm.project_id WHERE pm.model_id=?', [model.id])
      .filter(p => p.visibility === 'public' || (req.user && (can(req.user, 'manageAllCollections') || p.user_id === req.user.id)));
    model.has_printed = model.prints.length > 0;
    
    // Versions (Issue #87)
    const rootId = model.parent_id || model.id;
    const allVersionsInFamily = all(`
      SELECT id, name, created_at, parent_id,
      (SELECT COUNT(*) FROM files WHERE model_id = models.id) as file_count 
      FROM models 
      WHERE id = ? OR parent_id = ? 
      ORDER BY created_at DESC, id DESC`, [rootId, rootId]);

    const latest = allVersionsInFamily[0];
    model.is_latest_version = latest ? (latest.id === model.id) : true;
    model.latest_version = (latest && latest.id !== model.id) ? { id: latest.id, name: latest.name, created_at: latest.created_at } : null;
    model.versions = allVersionsInFamily
      .filter(v => v.id !== model.id)
      .map(v => ({
        ...v,
        is_latest: (v.id === latest?.id),
        is_newer: new Date(v.created_at).getTime() > new Date(model.created_at).getTime()
      }));

    res.json(model);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Failed to fetch model' }); }
});

// ─── PUT /api/models/:id/preview-file ─────────────────────────────────────────
// ??? GET /api/models/:id/download (Issue #75) ?????????????????????????????????
router.get('/:id/download', (req, res) => {
  try {
    const id = Number(req.params.id);
    const model = get('SELECT * FROM models WHERE id=?', [id]);
    if (!model) return res.status(404).json({ error: 'Model not found' });

    const shareSlug = req.query.share;
    if (shareSlug) {
      const share = get("SELECT * FROM shares WHERE id=? AND (expires_at IS NULL OR expires_at > datetime('now'))", [shareSlug]);
      if (!share || share.model_id !== id) {
        return res.status(403).json({ error: 'Invalid or expired share link' });
      }
    } else {
      if (!req.user) {
        return res.status(401).json({ error: 'Authentication required to download model archives' });
      }
      const privateProjects = all('SELECT p.id, p.user_id FROM projects p JOIN project_models pm ON p.id=pm.project_id WHERE pm.model_id=? AND p.visibility="private"', [id]);
      const publicProjects = all('SELECT p.id FROM projects p JOIN project_models pm ON p.id=pm.project_id WHERE pm.model_id=? AND p.visibility="public"', [id]);
      if (privateProjects.length > 0 && publicProjects.length === 0) {
        if (!req.user || (!can(req.user, 'manageAllCollections') && !privateProjects.some(p => p.user_id === req.user.id) && model.user_id !== req.user.id)) {
          return res.status(403).json({ error: 'Access denied to private model' });
        }
      }
    }

    const files = all('SELECT * FROM files WHERE model_id=? ORDER BY uploaded_at ASC', [id]);
    if (!files.length) return res.status(400).json({ error: 'No files in this model to download' });

    const AdmZip = require('adm-zip');
    const zip = new AdmZip();
    const physicalZipPaths = new Set(
      files.filter(f => !f.is_archive_entry && f.file_type === 'zip' && f.library_path).map(f => f.library_path)
    );

    let addedCount = 0;
    for (const file of files) {
      if (file.is_archive_entry && file.library_path && file.library_path.includes('::')) {
        const [zipPath, entryPath] = file.library_path.split('::');
        if (physicalZipPaths.has(zipPath)) continue;
        const confinedZip = confineToAny([LIBRARY_PATH, STORE_PATH], zipPath);
        if (confinedZip && fs.existsSync(confinedZip)) {
          try {
            const srcZip = new AdmZip(confinedZip);
            const entry = srcZip.getEntry(entryPath);
            if (entry) {
              const entryName = (file.archive_entry_path || file.original_name || file.filename).replace(/^[/\\]+/, '');
              zip.addFile(entryName, getZipEntryBuffer(entry));
              addedCount++;
            }
          } catch (e) {}
        }
        continue;
      }

      let filePath = null;
      if (file.library_path && fs.existsSync(file.library_path)) {
        filePath = confineToAny([LIBRARY_PATH, STORE_PATH], file.library_path);
      } else if (file.filename) {
        const upCandidate = path.join(UPLOADS_DIR, file.filename);
        if (fs.existsSync(upCandidate)) {
          filePath = validatePathConfinement(UPLOADS_DIR, path.relative(UPLOADS_DIR, upCandidate));
        }
      }
      if (filePath) {
        zip.addLocalFile(filePath, '', file.original_name || file.filename);
        addedCount++;
      }
    }

    if (addedCount === 0) {
      return res.status(404).json({ error: 'No physical files found on disk for this model' });
    }

    const zipBuffer = zip.toBuffer();
    const safeName = (model.name || 'model').replace(/[/\\?%*:|"<>]/g, '_');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', contentDisposition('attachment', `${safeName}.zip`));
    res.setHeader('Content-Length', zipBuffer.length);
    res.send(zipBuffer);
  } catch (e) {
    console.error('Error creating model zip:', e);
    res.status(500).json({ error: 'Failed to create model zip' });
  }
});

router.put('/:id/preview-file', authenticate, (req, res) => {
  try {
    const id = Number(req.params.id);
    const { file_id } = req.body;
    const model = get('SELECT * FROM models WHERE id=?', [id]);
    if (!model) return res.status(404).json({ error: 'Model not found' });
    if (!canEditModel(req.user, model)) return res.status(403).json({ error: 'Forbidden' });

    const file = get('SELECT * FROM files WHERE id=? AND model_id=?', [Number(file_id), id]);
    if (!file) return res.status(404).json({ error: 'File not found on this model' });

    run("UPDATE models SET preview_file_id=?, updated_at=datetime('now') WHERE id=?", [file.id, id]);

    // If file has a thumbnail or is an image, update model thumbnail; if 3D, clear old snapshot so 3D preview renders
    if (file.thumbnail) {
      run('UPDATE models SET thumbnail=? WHERE id=?', [file.thumbnail, id]);
    } else if (file.file_type === 'image' && model.content_hash && model.library_path && file.library_path && file.library_path.startsWith(model.library_path + path.sep)) {
      // An image in the hash store is used where it is, so meta.json can point at it.
      run('UPDATE models SET thumbnail=? WHERE id=?', [path.relative(model.library_path, file.library_path).split(path.sep).join('/'), id]);
    } else if (file.file_type === 'image') {
      let thumbName = file.filename;
      if (file.library_path && fs.existsSync(file.library_path) && !fs.existsSync(path.join(UPLOADS_DIR, thumbName))) {
        try {
          const dest = path.join(UPLOADS_DIR, `thumb_${file.id}_${path.basename(file.library_path)}`);
          fs.copyFileSync(file.library_path, dest);
          thumbName = path.basename(dest);
        } catch (e) {
          console.warn('[preview-file] Could not copy library image to uploads:', e.message);
        }
      }
      run('UPDATE models SET thumbnail=? WHERE id=?', [thumbName, id]);
    } else if (PREVIEW_FILE_TYPES.includes(file.file_type)) {
      run('UPDATE models SET thumbnail=NULL WHERE id=?', [id]);
    }

    if (model.content_hash) require('../utils/store').syncMetaFromDb(id);
    res.json({ success: true, preview_file_id: file.id });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed to set preview file' });
  }
});

// ─── POST /api/models/:id/versions ───────────────────────────────────────────
router.post('/:id/versions', authenticate, (req, res) => {
  try {
    const id = Number(req.params.id);
    const parent = get('SELECT * FROM models WHERE id = ?', [id]);
    if (!parent) return res.status(404).json({ error: 'Parent model not found' });
    // A new version goes under the model, so it takes the same edit lock (#48).
    if (!canEditModel(req.user, parent)) return res.status(403).json({ error: 'Forbidden' });

    const rootId = parent.parent_id || parent.id;
    const { name, description } = req.body;
    
    const r = run(`
      INSERT INTO models (name, description, category_id, user_id, parent_id) 
      VALUES (?, ?, ?, ?, ?)`, 
      [name || `${parent.name} (New Version)`, description || parent.description, parent.category_id, req.user.id, rootId]
    );
    
    // Copy tags
    const tags = all('SELECT tag_id FROM model_tags WHERE model_id = ?', [id]);
    for (const t of tags) {
      run('INSERT INTO model_tags (model_id, tag_id) VALUES (?, ?)', [r.lastId, t.tag_id]);
    }

    res.status(201).json({ id: r.lastId });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Failed to create version' }); }
});

/** A Creator or License value: one line of plain text, at most 200 characters, or null. */
function cleanCreditText(value) {
  if (value === undefined || value === null) return null;
  const text = String(value).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
  return text || null;
}

// ─── POST /api/models ─────────────────────────────────────────────────────────
router.post('/', authenticate, requirePermission('upload'), (req, res) => {
  const userId = req.user.id;
  try {
    let { name, description, print_tips, source_url, creator, license, category_id, tags, custom_meta, parent_folder, create_subfolder, auto_rename } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'Name is required' });
    
    let trimmedName = name.trim();

    // New models live in LayerLoft's own store: their files go there when they are
    // uploaded, so no folder is made in the library folder. In the Folders view,
    // "@store/<category>" is a category: a model made there gets that category.
    if (parent_folder && String(parent_folder).startsWith('@store') && !category_id) {
      try {
        const parsed = require('../utils/storeBrowse').parse(String(parent_folder));
        if (parsed && parsed.category && parsed.category.id) category_id = parsed.category.id;
      } catch (e) { /* not a category folder */ }
    }
    const libPath = null;

    if (source_url) {
      source_url = safeUrl(source_url);
    }

    // Check if a model with this name already exists
    const existingModel = get('SELECT id, name FROM models WHERE name = ?', [trimmedName]);
    if (existingModel) {
      const isAvailable = (candidate) => !get('SELECT id FROM models WHERE name = ?', [candidate]);

      const suggestions = [];
      const currentYear = new Date().getFullYear();

      // 1. Versioning: detect if name ends with v1, v2, etc.
      let versionMatch = null;
    const vMatch = /(?:[\s_.-]+\(?v(\d+)\)?|\s+v(\d+))$/i.exec(trimmedName);
    if (vMatch) {
      const vNum = vMatch[1] || vMatch[2];
      const base = trimmedName.slice(0, vMatch.index).trim();
      versionMatch = [trimmedName, base, vNum];
    }
      if (versionMatch) {
        const base = versionMatch[1].trim();
        const nextVer = parseInt(versionMatch[2], 10) + 1;
        const vCandidate = `${base} v${nextVer}`;
        if (isAvailable(vCandidate)) suggestions.push(vCandidate);
      } else {
        const vCandidate = `${trimmedName} (v2)`;
        if (isAvailable(vCandidate)) suggestions.push(vCandidate);
      }

      // 2. Creative / Workflow suffixes
      const contextualVariants = [
        `${trimmedName} - Remix`,
        `${trimmedName} (Mod)`,
        `${trimmedName} - Variant`,
        `${trimmedName} [${currentYear}]`,
        `${trimmedName} (Copy)`
      ];

      for (const v of contextualVariants) {
        if (isAvailable(v) && !suggestions.includes(v)) {
          suggestions.push(v);
        }
      }

      // 3. Numbered fallback
      let counter = 2;
      while (suggestions.length < 5 && counter < 100) {
        const numCandidate = `${trimmedName} (${counter})`;
        if (isAvailable(numCandidate) && !suggestions.includes(numCandidate)) {
          suggestions.push(numCandidate);
        }
        counter++;
      }

      const primarySuggestion = suggestions[0] || `${trimmedName} (2)`;

      if (auto_rename !== true && auto_rename !== 'true') {
        return res.status(409).json({
          error: `A model with the name "${trimmedName}" already exists.`,
          suggested_name: primarySuggestion,
          suggested_names: suggestions
        });
      }

      trimmedName = primarySuggestion;
    }

    let metaStr = '{}';
    if (custom_meta !== undefined) {
      metaStr = typeof custom_meta === 'string' ? custom_meta : JSON.stringify(custom_meta);
    }

    const r = run('INSERT INTO models (name,description,print_tips,source_url,creator,license,category_id,custom_meta,user_id,library_path) VALUES (?,?,?,?,?,?,?,?,?,?)',
      [trimmedName, description||'', print_tips||'', source_url||'', cleanCreditText(creator), cleanCreditText(license), category_id||null, metaStr, userId, libPath]);
    if (tags?.length) { 
      for (const t of tags) {
        let tagId = t;
        if (typeof t === 'string') {
          const cleanTag = t.startsWith('NEW:') ? t.substring(4).trim() : t.trim();
          if (!cleanTag) continue;
          run('INSERT OR IGNORE INTO tags (name) VALUES (?)', [cleanTag]);
          tagId = get('SELECT id FROM tags WHERE name=?', [cleanTag]).id;
        }
        run('INSERT OR IGNORE INTO model_tags (model_id,tag_id) VALUES (?,?)', [r.lastId, tagId]); 
      }
    }
    aiSuggestions.noteNewModel(r.lastId);
    res.status(201).json(get('SELECT * FROM models WHERE id=?', [r.lastId]));
  } catch (e) {
    console.error('Failed to create model:', e);
    res.status(500).json({ error: 'Failed to create model' });
  }
});

// ─── PUT /api/models/:id ──────────────────────────────────────────────────────
router.put('/:id', authenticate, (req, res) => {
  try {
    const id = Number(req.params.id);
    const model = get('SELECT * FROM models WHERE id=?', [id]);
    if (!model) return res.status(404).json({ error: 'Model not found' });
    if (!canEditModel(req.user, model)) return res.status(403).json({ error: 'Forbidden' });
    const { name, description, print_tips, source_url, creator, license, category_id, tags, custom_meta } = req.body;
    
    let metaStr = model.custom_meta;
    if (custom_meta !== undefined) {
      metaStr = typeof custom_meta === 'string' ? custom_meta : JSON.stringify(custom_meta);
    }

    let cleanSourceUrl = model.source_url;
    if (source_url !== undefined) {
      cleanSourceUrl = safeUrl(source_url);
    }

    run("UPDATE models SET name=?,description=?,print_tips=?,source_url=?,creator=?,license=?,category_id=?,custom_meta=?,updated_at=datetime('now') WHERE id=?",
      [name||model.name, description!==undefined?description:model.description, print_tips!==undefined?print_tips:model.print_tips, cleanSourceUrl,
        creator!==undefined?cleanCreditText(creator):model.creator, license!==undefined?cleanCreditText(license):model.license,
        category_id!==undefined?category_id:model.category_id, metaStr, id]);
    if (tags !== undefined) {
      run('DELETE FROM model_tags WHERE model_id=?', [id]);
      if (tags?.length) {
        for (const t of tags) {
          let tagId = t;
          if (typeof t === 'string') {
          const cleanTag = t.startsWith('NEW:') ? t.substring(4).trim() : t.trim();
          if (!cleanTag) continue;
          run('INSERT OR IGNORE INTO tags (name) VALUES (?)', [cleanTag]);
          tagId = get('SELECT id FROM tags WHERE name=?', [cleanTag]).id;
        }
          run('INSERT OR IGNORE INTO model_tags (model_id,tag_id) VALUES (?,?)', [id, tagId]);
        }
      }
    }
    if (model.content_hash) require('../utils/store').syncMetaFromDb(id);
    res.json(get('SELECT * FROM models WHERE id=?', [id]));
  } catch (e) { console.error(e); res.status(500).json({ error: 'Failed to update model' }); }
});

// ─── PUT /api/models/:id/owner ────────────────────────────────────────────────
// Accounts that may change a model's owner (#48; admins): hands a model to another account, which may then change it.
// Also gives an owner back to a model left without one when its account was deleted.
router.put('/:id/owner', authenticate, requirePermission('changeModelOwner'), (req, res) => {
  try {
    const id = Number(req.params.id);
    const model = get('SELECT id, user_id, content_hash FROM models WHERE id=?', [id]);
    if (!model) return res.status(404).json({ error: 'Model not found' });
    const userId = Number(req.body ? req.body.user_id : NaN);
    if (!Number.isInteger(userId) || userId <= 0) return res.status(400).json({ error: 'Choose an account to own the model' });
    const account = get('SELECT id, username FROM users WHERE id=?', [userId]);
    if (!account) return res.status(404).json({ error: 'That account no longer exists' });
    run("UPDATE models SET user_id=?, updated_at=datetime('now') WHERE id=?", [account.id, id]);
    // meta.json keeps the owner too, so `npm run rebuild` gives it back.
    if (model.content_hash) require('../utils/store').syncMetaFromDb(id);
    res.json({ success: true, user_id: account.id, owner_name: account.username });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Failed to change the owner' }); }
});

// ─── DELETE /api/models/:id ───────────────────────────────────────────────────
router.delete('/:id', authenticate, (req, res) => {
  try {
    if (!canDeleteSomeModels(req.user)) return res.status(403).json({ error: 'Your role can\'t delete models' });
    const id = Number(req.params.id);
    const model = get('SELECT user_id FROM models WHERE id=?', [id]);
    if (!model) return res.status(404).json({ error: 'Model not found' });
    if (!canDeleteModel(req.user, model)) return res.status(403).json({ error: 'Forbidden' });
    const deleteDisk = req.query.deleteDisk === 'true';
    const success = deleteModelInternal(id, deleteDisk);
    if (!success) return res.status(404).json({ error: 'Model not found' });
    res.json({ success: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Failed to delete model' }); }
});

// ─── POST /api/models/bulk-delete ─────────────────────────────────────────────
router.post('/bulk-delete', authenticate, (req, res) => {
  try {
    if (!canDeleteSomeModels(req.user)) return res.status(403).json({ error: 'Your role can\'t delete models' });
    const { ids, deleteDisk } = req.body;
    if (!Array.isArray(ids)) return res.status(400).json({ error: 'IDs array required' });
    let count = 0;
    for (const id of ids) {
      const numId = Number(id);
      const model = get('SELECT user_id FROM models WHERE id=?', [numId]);
      if (model && canDeleteModel(req.user, model)) {
        if (deleteModelInternal(numId, !!deleteDisk)) count++;
      }
    }
    res.json({ success: true, count });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Failed bulk delete' }); }
});

// ─── POST /api/models/bulk-update ─────────────────────────────────────────────
router.post('/bulk-update', authenticate, (req, res) => {
  try {
    const { ids, category_id, tags, add_tags, remove_tags } = req.body;
    if (!Array.isArray(ids)) return res.status(400).json({ error: 'IDs array required' });
    
    const updated = [];
    for (const id of ids) {
      const model = get('SELECT user_id FROM models WHERE id=?', [id]);
      if (!model || !canEditModel(req.user, model)) continue;
      updated.push(id);
      
      if (category_id !== undefined) {
        run("UPDATE models SET category_id=?, updated_at=datetime('now') WHERE id=?", [category_id || null, id]);
      }

      if (add_tags && Array.isArray(add_tags)) {
        for (const rawTag of add_tags) {
          if (!rawTag) continue;
          const t = typeof rawTag === 'string' ? (rawTag.startsWith('NEW:') ? rawTag.substring(4).trim() : rawTag.trim()) : rawTag;
          if (!t) continue;
          if (typeof t === 'number') {
            run('INSERT OR IGNORE INTO model_tags (model_id,tag_id) VALUES (?,?)', [id, t]);
          } else {
            run('INSERT OR IGNORE INTO tags (name) VALUES (?)', [t]);
            const tagRow = get('SELECT id FROM tags WHERE name=?', [t]);
            if (tagRow) {
              run('INSERT OR IGNORE INTO model_tags (model_id,tag_id) VALUES (?,?)', [id, tagRow.id]);
            }
          }
        }
      }

      if (remove_tags && Array.isArray(remove_tags)) {
        for (const t of remove_tags) {
          if (!t) continue;
          const tagRow = get('SELECT id FROM tags WHERE name=?', [t]);
          if (tagRow) {
            run('DELETE FROM model_tags WHERE model_id=? AND tag_id=?', [id, tagRow.id]);
          }
        }
      }

      if (tags !== undefined) {
        run('DELETE FROM model_tags WHERE model_id=?', [id]);
        if (tags?.length) {
          for (const t of tags) {
            let tagId = t;
            if (typeof t === 'string') {
              const cleanTag = t.startsWith('NEW:') ? t.substring(4).trim() : t.trim();
              if (!cleanTag) continue;
              run('INSERT OR IGNORE INTO tags (name) VALUES (?)', [cleanTag]);
              const tagRow = get('SELECT id FROM tags WHERE name=?', [cleanTag]);
              tagId = tagRow ? tagRow.id : null;
            }
            if (tagId) {
              run('INSERT OR IGNORE INTO model_tags (model_id,tag_id) VALUES (?,?)', [id, tagId]);
            }
          }
        }
      }
    }
    require('../utils/store').syncMetaForModels(updated);
    res.json({ success: true, count: updated.length });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Failed bulk update' }); }
});

function looksExecutable(filePath) {
  try {
    const buffer = Buffer.alloc(4);
    const fd = fs.openSync(filePath, 'r');
    fs.readSync(fd, buffer, 0, 4, 0);
    fs.closeSync(fd);
    const hex = buffer.toString('hex').toUpperCase();
    // MZ = 4D5A, ELF = 7F454C46, Script = 2321 (#!...)
    return hex.startsWith('4D5A') || hex.startsWith('7F454C46') || hex.startsWith('2321');
  } catch (e) {
    return false;
  }
}

function removeTempUploads(files) {
  for (const f of files || []) fs.promises.unlink(f.path).catch(() => {});
}

async function uploadIntoStore(req, res, model) {
  const store = require('../utils/store');
  const newFiles = [];
  for (const file of req.files) {
    if (looksExecutable(file.path)) {
      console.error(`[SECURITY] Blocked upload of ${file.originalname}: Executable magic bytes detected`);
      continue;
    }
    newFiles.push({ path: file.path, relPath: path.basename(file.originalname) });
  }
  try {
    if (!newFiles.length) return res.status(400).json({ error: 'None of the uploaded files can be added' });
    const result = await store.adoptModel(model.id, { newFiles, source: { kind: 'upload', names: newFiles.map(f => f.relPath) } });
    if (result.status === 'duplicate') {
      return res.status(200).json({
        duplicate: true,
        model_id: result.modelId,
        name: result.name,
        added: result.added,
        removed_model_id: result.removedModelId || null,
        message: `This model is already in your library as "${result.name}".` + (result.added ? ` ${result.added} new file(s) were added to it.` : '')
      });
    }
    if (result.status !== 'stored') {
      return res.status(409).json({ error: `These files could not be added: ${result.reason}.` });
    }
    const ids = result.newFileIds || [];
    aiSuggestions.suggestWhenReady(model.id);
    const rows = ids.length
      ? all(`SELECT id, model_id, filename, original_name, file_type, file_size, metadata, library_path, thumbnail FROM files WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY id`, ids)
      : [];
    return res.status(201).json(rows);
  } finally {
    removeTempUploads(req.files);
  }
}

// ─── POST /api/models/:id/files ───────────────────────────────────────────────
router.post('/:id/files', authenticate, upload.array('files', 20), async (req, res) => {
  try {
    const id = Number(req.params.id);
    const model = get('SELECT * FROM models WHERE id=?', [id]);
    if (!model) { removeTempUploads(req.files); return res.status(404).json({ error: 'Model not found' }); }
    if (!canEditModel(req.user, model)) { removeTempUploads(req.files); return res.status(403).json({ error: 'Forbidden' }); }
    if (!req.files?.length) return res.status(400).json({ error: 'No files uploaded' });

    // A model that is not in the store yet (a new one, or one from the old library
    // folder) moves into the store with these files. Its existing files are copied,
    // never moved, and nothing changes in the database until the copy is complete.
    if (!model.content_hash) return await uploadIntoStore(req, res, model);
    const { parseGcodeMetadata, extractGcodeThumbnail } = require('../utils/gcode');
    const { extract3mfThumbnail } = require('../utils/3mf');
    const { extractF3dThumbnail } = require('../utils/f3d');
    const uploaded = [];

    // Only models in the store get this far. Their folder is store/ab/<hash>/.
    const libPath = require('../utils/store').hashDirFor(model.content_hash);
    if (path.resolve(model.library_path || '') !== libPath) {
      run('UPDATE models SET library_path=? WHERE id=?', [libPath, id]);
      model.library_path = libPath;
    }

    // A model in the hash store keeps its files below files/ and its thumbnails in thumbs/.
    const inStore = Boolean(model.content_hash);
    const destDir = inStore ? path.join(libPath, 'files') : libPath;
    const thumbDir = inStore ? path.join(libPath, 'thumbs') : UPLOADS_DIR;
    const thumbValue = name => (name && inStore ? `thumbs/${name}` : name);
    if (inStore && !fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });

    for (const file of req.files) {
      // Malware Scanning / Magic Bytes validation
      try {
        const buffer = Buffer.alloc(4);
        const fd = fs.openSync(file.path, 'r');
        fs.readSync(fd, buffer, 0, 4, 0);
        fs.closeSync(fd);
        const hex = buffer.toString('hex').toUpperCase();
        // MZ = 4D5A, ELF = 7F454C46, Script = 2321 (#!...)
        if (hex.startsWith('4D5A') || hex.startsWith('7F454C46') || hex.startsWith('2321')) {
          fs.unlinkSync(file.path);
          console.error(`[SECURITY] Blocked upload of ${file.originalname}: Executable magic bytes detected (${hex})`);
          continue;
        }
      } catch (err) {
        console.error('Failed to validate magic bytes for', file.originalname, err);
      }
      
      const safeOriginalName = path.basename(file.originalname);
      const ft = getFileType(safeOriginalName);
      
      // Move file into library folder with strict path confinement
      let finalDest = path.join(destDir, safeOriginalName);
      try {
        let counter = 1;
        while (fs.existsSync(finalDest)) {
          const ext = path.extname(safeOriginalName);
          const base = path.basename(safeOriginalName, ext);
          finalDest = path.join(destDir, `${base}_${counter}${ext}`);
          counter++;
        }
        const confinedDest = validatePathConfinement(destDir, path.relative(destDir, finalDest));
        if (!confinedDest) {
          fs.unlinkSync(file.path);
          continue;
        }
        fs.copyFileSync(file.path, confinedDest);
        finalDest = confinedDest;
        fs.unlinkSync(file.path);
      } catch (err) {
        console.error('Failed to move uploaded file to library:', err);
        finalDest = file.path;
      }

      let metadata = null;
      let fileThumbnail = null;

      if (ft === 'gcode') {
        const meta = parseGcodeMetadata(finalDest);
        if (meta) metadata = JSON.stringify(meta);
        if (inStore) fs.mkdirSync(thumbDir, { recursive: true });
        fileThumbnail = thumbValue(extractGcodeThumbnail(finalDest, thumbDir));
        if (fileThumbnail && !model.thumbnail) {
          run('UPDATE models SET thumbnail=? WHERE id=?', [fileThumbnail, id]);
          model.thumbnail = fileThumbnail;
        }
      } else if (ft === '3mf') {
        if (inStore) fs.mkdirSync(thumbDir, { recursive: true });
        fileThumbnail = thumbValue(extract3mfThumbnail(finalDest, thumbDir));
        if (fileThumbnail && !model.thumbnail) {
          run('UPDATE models SET thumbnail=? WHERE id=?', [fileThumbnail, id]);
          model.thumbnail = fileThumbnail;
        }
      } else if (ft === 'f3d') {
        if (inStore) fs.mkdirSync(thumbDir, { recursive: true });
        fileThumbnail = thumbValue(extractF3dThumbnail(finalDest, thumbDir));
        if (fileThumbnail && !model.thumbnail) {
          run('UPDATE models SET thumbnail=? WHERE id=?', [fileThumbnail, id]);
          model.thumbnail = fileThumbnail;
        }
      } else if (ft === 'image') {
        fileThumbnail = inStore ? path.relative(libPath, finalDest).split(path.sep).join('/') : path.basename(finalDest);
        if (!model.thumbnail) {
          run('UPDATE models SET thumbnail=? WHERE id=?', [fileThumbnail, id]);
          model.thumbnail = fileThumbnail;
        }
      }

      const fileHash = inStore ? require('../utils/store').sha256FileSync(finalDest) : null;
      const r = run('INSERT INTO files (model_id,filename,original_name,file_type,file_size,metadata,library_path,thumbnail,content_hash) VALUES (?,?,?,?,?,?,?,?,?)',
        [id, path.basename(finalDest), inStore ? path.relative(destDir, finalDest).split(path.sep).join('/') : file.originalname, ft, file.size, metadata, finalDest, fileThumbnail, fileHash]);
      
      // If model has no preview file set, default to first STL or 3MF
      if (!model.preview_file_id && (ft === 'stl' || ft === '3mf')) {
        run('UPDATE models SET preview_file_id=? WHERE id=?', [r.lastId, id]);
        model.preview_file_id = r.lastId;
      }

      uploaded.push({ id: r.lastId, model_id: id, filename: path.basename(finalDest), original_name: file.originalname, file_type: ft, file_size: file.size, metadata, library_path: finalDest, thumbnail: fileThumbnail });

      // Inspect internal files in uploaded ZIP archive without full disk extraction (when enabled, #78)
      if (ft === 'zip' && getSettingBool('scan_zip_archives', true)) {
        try {
          const AdmZip = require('adm-zip');
          const zip = new AdmZip(finalDest);
          const entries = zip.getEntries();
          const { SUPPORTED_EXTENSIONS, IMAGE_EXTENSIONS } = require('../utils/library');
          for (const entry of entries) {
            if (entry.isDirectory) continue;
            const entryExt = path.extname(entry.entryName).toLowerCase();
            if (SUPPORTED_EXTENSIONS.includes(entryExt) || IMAGE_EXTENSIONS.includes(entryExt)) {
              const entryVirtualPath = finalDest + '::' + entry.entryName;
              const entryFt = getFileType(entry.name);
              let entryThumb = null;

              if (entryFt === 'image' && !model.thumbnail) {
                try {
                  const thumbFilename = `thumb_${Date.now()}_${path.basename(entry.entryName)}`;
                  if (inStore) fs.mkdirSync(thumbDir, { recursive: true });
                  const outPath = path.join(thumbDir, thumbFilename);
                  fs.writeFileSync(outPath, getZipEntryBuffer(entry));
                  entryThumb = thumbValue(thumbFilename);
                  run('UPDATE models SET thumbnail=? WHERE id=?', [entryThumb, id]);
                  model.thumbnail = entryThumb;
                } catch (e) {}
              }

              const entryR = run('INSERT INTO files (model_id, filename, original_name, file_type, file_size, library_path, is_archive_entry, archive_entry_path, thumbnail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [id, entry.name, entry.entryName, entryFt, entry.header.size, entryVirtualPath, 1, entry.entryName, entryThumb]);

              if (!model.preview_file_id && (entryFt === 'stl' || entryFt === '3mf')) {
                run('UPDATE models SET preview_file_id=? WHERE id=?', [entryR.lastId, id]);
                model.preview_file_id = entryR.lastId;
              }

              uploaded.push({ id: entryR.lastId, model_id: id, filename: entry.name, original_name: entry.entryName, file_type: entryFt, file_size: entry.header.size, library_path: entryVirtualPath, thumbnail: entryThumb });
            }
          }
        } catch (zipErr) {
          console.warn('Could not inspect uploaded zip archive:', zipErr);
        }
      }
    }
    run("UPDATE models SET updated_at=datetime('now') WHERE id=?", [id]);
    if (inStore) require('../utils/store').syncMetaFromDb(id);
    aiSuggestions.suggestWhenReady(id);
    res.status(201).json(uploaded);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) res.status(500).json({ error: 'Failed to upload files: ' + e.message });
  }
});

// ─── POST /api/models/:id/thumbnail ───────────────────────────────────────────
router.post('/:id/thumbnail', authenticate, upload.single('thumbnail'), (req, res) => {
  try {
    const id = Number(req.params.id);
    const model = get('SELECT * FROM models WHERE id=?', [id]);
    if (!model) return res.status(404).json({ error: 'Model not found' });
    if (!canEditModel(req.user, model)) return res.status(403).json({ error: 'Forbidden' });
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    // Only an old thumbnail LayerLoft put in data/uploads is deleted, never an image of yours.
    if (model.thumbnail) removeOwnUpload(model.thumbnail);
    if (model.content_hash && model.library_path && fs.existsSync(model.library_path)) {
      // Keep the thumbnail with the model in the hash store, so a rebuild finds it.
      const thumbsDir = path.join(model.library_path, 'thumbs');
      fs.mkdirSync(thumbsDir, { recursive: true });
      const name = path.basename(req.file.filename);
      fs.copyFileSync(req.file.path, path.join(thumbsDir, name));
      fs.unlinkSync(req.file.path);
      if (model.thumbnail && /^thumbs\//.test(model.thumbnail) && model.thumbnail !== `thumbs/${name}`) {
        const old = path.join(model.library_path, model.thumbnail);
        if (old.startsWith(thumbsDir + path.sep) && fs.existsSync(old)) fs.unlinkSync(old);
      }
      // A model keeps one rendered picture: an older one left behind when its
      // thumbnail was cleared (so the grid rendered it again) goes too.
      for (const entry of fs.readdirSync(thumbsDir)) {
        if (entry !== name && SNAPSHOT_RE.test(`thumbs/${entry}`)) {
          try { fs.unlinkSync(path.join(thumbsDir, entry)); } catch (e) { /* already gone */ }
        }
      }
      run("UPDATE models SET thumbnail=? WHERE id=?", [`thumbs/${name}`, id]);
      require('../utils/store').syncMetaFromDb(id);
      aiSuggestions.suggestWhenReady(id);
      return res.json({ thumbnail: `thumbs/${name}` });
    }
    run("UPDATE models SET thumbnail=? WHERE id=?", [req.file.filename, id]);
    aiSuggestions.suggestWhenReady(id);
    res.json({ thumbnail: req.file.filename });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Failed to upload thumbnail' }); }
});

// ─── PUT /api/models/:id/projects ─────────────────────────────────────────────
router.put('/:id/projects', authenticate, (req, res) => {
  try {
    const modelId = Number(req.params.id);
    const model = get('SELECT id FROM models WHERE id=?', [modelId]);
    if (!model) return res.status(404).json({ error: 'Model not found' });

    const { project_ids } = req.body;
    if (!Array.isArray(project_ids)) return res.status(400).json({ error: 'project_ids array required' });

    // Only the collections this user may change are touched: the model stays in
    // other people's collections (which they may not even see), and is not added to them.
    const mayChangeAll = can(req.user, 'manageAllCollections');
    const mayChangeOwn = can(req.user, 'createCollections');
    const mayChange = pid => {
      const p = get('SELECT user_id FROM projects WHERE id=?', [Number(pid)]);
      return !!p && (mayChangeAll || (mayChangeOwn && p.user_id === req.user.id));
    };
    const current = all('SELECT project_id FROM project_models WHERE model_id=?', [modelId]).map(r => r.project_id);
    const wanted = new Set(project_ids.map(Number));
    // Only a model this account may open can be put in a collection: otherwise a model
    // only in someone else's private collection could be opened by adding it to your own.
    const access = viewableModelCondition(req.user);
    if (access && !get(`SELECT 1 AS ok FROM models m WHERE m.id = ? AND ${access.sql}`, [modelId, ...access.params])) {
      return res.status(404).json({ error: 'Model not found' });
    }
    // A smart collection's models come from its rules (#53), so a model isn't put in one by hand.
    const smartIds = [...wanted].filter(pid => !current.includes(pid) && get("SELECT 1 AS smart FROM projects WHERE id=? AND smart_rules IS NOT NULL AND smart_rules != ''", [pid]));
    if (smartIds.length) {
      return res.status(400).json({ error: "Smart collections fill themselves from their rules, so a model can't be added to one by hand", project_ids: smartIds });
    }
    for (const pid of current) {
      if (!wanted.has(pid) && mayChange(pid)) run('DELETE FROM project_models WHERE project_id=? AND model_id=?', [pid, modelId]);
    }
    const refused = [];
    for (const pid of wanted) {
      if (current.includes(pid)) continue;
      if (mayChange(pid)) run('INSERT OR IGNORE INTO project_models (project_id, model_id) VALUES (?, ?)', [pid, modelId]);
      else refused.push(pid);
    }
    if (refused.length) {
      return res.status(403).json({ error: 'Only the owner of a collection, or an account that may manage every collection, can add models to it', project_ids: refused });
    }

    const updatedProjects = all('SELECT p.id, p.name, p.visibility FROM projects p JOIN project_models pm ON p.id=pm.project_id WHERE pm.model_id=?', [modelId]);
    res.json({ success: true, projects: updatedProjects });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed to sync model projects' });
  }
});

// ─── POST /api/models/:id/prints ──────────────────────────────────────────────
router.post('/:id/prints', authenticate, (req, res) => {
  try {
    const id = Number(req.params.id);
    const model = get('SELECT id, user_id FROM models WHERE id=?', [id]);
    if (!model) return res.status(404).json({ error: 'Model not found' });
    // The model page only offers Log Print to whoever may change the model (#48).
    if (!canEditModel(req.user, model)) return res.status(403).json({ error: 'Forbidden' });
    const { material_id, successful = true, notes = '', printed_at } = req.body;
    const date = printed_at || new Date().toISOString();
    const r = run('INSERT INTO print_history (model_id,material_id,successful,notes,printed_at) VALUES (?,?,?,?,?)',
      [id, material_id||null, (successful === false || successful === 'false' || successful === 0 || successful === '0') ? 0 : 1, notes, date]);
    run("UPDATE models SET updated_at=datetime('now') WHERE id=?", [id]);
    res.status(201).json(get('SELECT ph.*,mat.name as material_name FROM print_history ph LEFT JOIN materials mat ON ph.material_id=mat.id WHERE ph.id=?', [r.lastId]));
  } catch (e) { console.error(e); res.status(500).json({ error: 'Failed to add print' }); }
});

module.exports = router;

