const { can, mayChangeCollection } = require('../utils/roles');
const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');

const { get, all, run } = require('../database');
const { UPLOADS_DIR } = require('../config');
const { authenticate, requirePermission } = require('../middleware/auth');
const { heavyLimiter } = require('../middleware/rateLimit');
const { viewableModelCondition } = require('../utils/modelFilters');
const { getFileUrl, getThumbUrl, mtlFilesForObj, gltfFilesFor, PREVIEW_FILE_TYPES, upAxisOf } = require('../utils/modelHelpers');

// The 3D file types a card can draw, as an SQL list: 'stl','3mf',...
const PREVIEW_TYPES_SQL = PREVIEW_FILE_TYPES.map(t => `'${t}'`).join(',');
// The types after STL, 3MF and OBJ, in the order a card's preview is picked.
const OTHER_PREVIEW_TYPES = PREVIEW_FILE_TYPES.filter(t => !['stl', '3mf', 'obj'].includes(t));

/** A model's newest AMF, glTF, PLY or STEP file (in that order of type), or null. */
function otherPreviewFile(modelId) {
  const rank = OTHER_PREVIEW_TYPES.map((t, i) => `WHEN '${t}' THEN ${i}`).join(' ');
  return get(`SELECT id, filename, library_path, file_type, is_archive_entry FROM files WHERE model_id=? AND file_type IN (${OTHER_PREVIEW_TYPES.map(t => `'${t}'`).join(',')})
    ORDER BY CASE file_type ${rank} END, uploaded_at DESC LIMIT 1`, [modelId]) || null;
}
const { SmartRulesError, validateSmartRules, smartCollectionWhere, storedSmartRules, isSmartCollection } = require('../utils/smartRules');

// Only a collection's owner (with "Make collections") and accounts that may manage
// every collection may change which models are in it.
// Answers the request itself and returns null when the user may not.
function editableProject(req, res) {
  const project = get('SELECT id, user_id, visibility, smart_rules FROM projects WHERE id=?', [Number(req.params.id)]);
  if (!project) { res.status(404).json({ error: 'Collection not found' }); return null; }
  if (!mayChangeCollection(req.user, project)) {
    res.status(403).json({ error: 'Only the owner of this collection, or an account that may manage every collection, can change it' });
    return null;
  }
  // A smart collection's models come from its rules (#53), so none are added or taken out by hand.
  if (isSmartCollection(project)) {
    res.status(400).json({ error: "This is a smart collection: its models come from its rules, so models can't be added to it or removed from it by hand. Edit its rules instead." });
    return null;
  }
  return project;
}

// ─── Smart collections (#53) ──────────────────────────────────────────────────

// Which models (`models m`) a smart collection holds for this viewer, as { where, params }.
// Worked out each time it is asked for, so the collection is always up to date. Rules
// that no longer check out find nothing.
function smartModelsWhere(project, viewer) {
  const checked = storedSmartRules(project);
  if (!checked) return { where: '0', params: [] };
  return smartCollectionWhere(checked, viewer);
}

function countSmartModels(checked, viewer) {
  const { where, params } = smartCollectionWhere(checked, viewer);
  return get(`SELECT COUNT(m.id) AS total FROM models m WHERE ${where}`, params).total;
}

// What the API answers for a collection's smart rules: the rules, or null for a normal collection.
function describeSmart(project) {
  const smart = isSmartCollection(project);
  project.is_smart = smart;
  project.smart_rules = smart ? storedSmartRules(project) : null;
  // Stored rules that no longer check out show no models, and say so.
  if (smart && !project.smart_rules) project.smart_rules_error = 'The rules of this smart collection are not valid any more. Edit them to fix it.';
  return project;
}

// Reads smart_rules from a request body: undefined when it isn't there, null for none,
// or the checked rules. Answers the request itself (400) and returns false when they are wrong.
function smartRulesFromBody(req, res) {
  if (!Object.prototype.hasOwnProperty.call(req.body || {}, 'smart_rules')) return undefined;
  const raw = req.body.smart_rules;
  if (raw === null || raw === '') return null;
  try {
    return validateSmartRules(raw);
  } catch (e) {
    if (e instanceof SmartRulesError) { res.status(400).json({ error: e.message }); return false; }
    throw e;
  }
}

// ─── POST /api/projects/smart-preview ─────────────────────────────────────────
// How many models the rules of a smart collection would hold for this user, for the
// live count in the rule builder. Nothing is saved.
router.post('/smart-preview', authenticate, requirePermission('createCollections'), (req, res) => {
  try {
    const checked = smartRulesFromBody(req, res);
    if (checked === false) return;
    if (!checked) return res.status(400).json({ error: 'A smart collection needs at least one rule' });
    res.json({ count: countSmartModels(checked, req.user) });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Failed to count the matching models' }); }
});

// ─── GET /api/projects ────────────────────────────────────────────────────────
router.get('/', authenticate, (req, res) => {
  try {
    let query = 'SELECT p.*, COUNT(pm.model_id) as model_count FROM projects p LEFT JOIN project_models pm ON p.id=pm.project_id ';
    if (!can(req.user, 'manageAllCollections')) {
      query += 'WHERE p.visibility="public" OR p.user_id=? ';
    }
    query += 'GROUP BY p.id ORDER BY p.created_at DESC';
    
    const projects = can(req.user, 'manageAllCollections') ? all(query) : all(query, [req.user.id]);

    // Attach up to 4 sample model thumbnails for rich collage cards
    if (projects.length > 0) {
      const projectIds = projects.map(p => p.id);
      const placeholders = projectIds.map(() => '?').join(',');
      const sampleModels = all(`
        SELECT pm.project_id, m.thumbnail, m.name, m.library_path
        FROM project_models pm
        JOIN models m ON pm.model_id = m.id
        WHERE pm.project_id IN (${placeholders})
        ORDER BY pm.rowid DESC
      `, projectIds);

      const samplesByProject = {};
      sampleModels.forEach(sm => {
        if (!samplesByProject[sm.project_id]) samplesByProject[sm.project_id] = [];
        // The card shows these as pictures, so they are links like a model card's thumbnail.
        const url = sm.thumbnail ? getThumbUrl(sm.thumbnail, sm.library_path) : null;
        if (samplesByProject[sm.project_id].length < 4 && url) {
          samplesByProject[sm.project_id].push(url);
        }
      });

      projects.forEach(p => {
        p.sample_thumbnails = samplesByProject[p.id] || [];
      });

      // A smart collection's count and pictures come from its rules (#53), as this user sees them.
      projects.filter(isSmartCollection).forEach(p => {
        const { where, params } = smartModelsWhere(p, req.user);
        p.model_count = get(`SELECT COUNT(m.id) AS total FROM models m WHERE ${where}`, params).total;
        const withPictures = all(`SELECT m.thumbnail, m.library_path FROM models m WHERE ${where} AND m.thumbnail IS NOT NULL AND m.thumbnail != '' ORDER BY m.updated_at DESC, m.id DESC LIMIT 8`, params);
        p.sample_thumbnails = withPictures.map(t => getThumbUrl(t.thumbnail, t.library_path)).filter(Boolean).slice(0, 4);
      });
      projects.forEach(describeSmart);
    }

    res.json(projects);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Failed to fetch projects' }); }
});

// ─── GET /api/projects/:id ────────────────────────────────────────────────────
router.get('/:id', authenticate, (req, res) => {
  try {
    const project = get('SELECT * FROM projects WHERE id=?', [Number(req.params.id)]);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    if (project.visibility === 'private' && !can(req.user, 'manageAllCollections') && project.user_id !== req.user.id) {
      return res.status(403).json({ error: 'Forbidden: Private project' });
    }
    // A smart collection (#53) holds the models its rules find right now, that this user may open.
 const smart = isSmartCollection(project) ? smartModelsWhere(project, req.user) : null;
    const modelSource = smart
      ? `FROM models m
      LEFT JOIN categories c ON m.category_id=c.id
      WHERE ${smart.where}
      ORDER BY m.updated_at DESC, m.id DESC`
      : `FROM models m 
      JOIN project_models pm ON m.id=pm.model_id 
      LEFT JOIN categories c ON m.category_id=c.id 
      WHERE pm.project_id=?`;
    describeSmart(project);
    project.models = all(`
      SELECT m.*, c.name as category_name, c.color as category_color,
      (SELECT COUNT(*) FROM files WHERE model_id=m.id) as file_count,
      (SELECT COUNT(*) FROM print_history WHERE model_id=m.id) as print_count,
      (SELECT GROUP_CONCAT(DISTINCT file_type) FROM files WHERE model_id=m.id) as file_types,
      COALESCE(
        (SELECT filename FROM files WHERE id=m.preview_file_id AND file_type IN (${PREVIEW_TYPES_SQL})),
        (SELECT filename FROM files WHERE model_id=m.id AND file_type='stl' ORDER BY uploaded_at DESC LIMIT 1)
      ) as stl_file,
      COALESCE(
        (SELECT library_path FROM files WHERE id=m.preview_file_id AND file_type IN (${PREVIEW_TYPES_SQL})),
        (SELECT library_path FROM files WHERE model_id=m.id AND file_type='stl' ORDER BY uploaded_at DESC LIMIT 1)
      ) as stl_library_path,
      COALESCE(
        (SELECT id FROM files WHERE id=m.preview_file_id AND file_type IN (${PREVIEW_TYPES_SQL})),
        (SELECT id FROM files WHERE model_id=m.id AND file_type='stl' ORDER BY uploaded_at DESC LIMIT 1)
      ) as stl_file_id,
      COALESCE(
        (SELECT file_type FROM files WHERE id=m.preview_file_id AND file_type IN (${PREVIEW_TYPES_SQL})),
        (SELECT file_type FROM files WHERE model_id=m.id AND file_type='stl' ORDER BY uploaded_at DESC LIMIT 1)
      ) as stl_file_type,
      (SELECT filename FROM files WHERE model_id=m.id AND file_type='3mf' ORDER BY uploaded_at DESC LIMIT 1) as mf_file,
      (SELECT library_path FROM files WHERE model_id=m.id AND file_type='3mf' ORDER BY uploaded_at DESC LIMIT 1) as mf_library_path,
      (SELECT id FROM files WHERE model_id=m.id AND file_type='3mf' ORDER BY uploaded_at DESC LIMIT 1) as mf_file_id,
      (SELECT filename FROM files WHERE model_id=m.id AND file_type='obj' ORDER BY uploaded_at DESC LIMIT 1) as obj_file,
      (SELECT library_path FROM files WHERE model_id=m.id AND file_type='obj' ORDER BY uploaded_at DESC LIMIT 1) as obj_library_path,
      (SELECT id FROM files WHERE model_id=m.id AND file_type='obj' ORDER BY uploaded_at DESC LIMIT 1) as obj_file_id
      ${modelSource}`, smart ? smart.params : [project.id]);

    project.models = project.models.map(m => {
      let stl_url = null;
      // The id is needed for files inside a ZIP, which are streamed by id.
      // A model with no STL, 3MF or OBJ: its newest AMF, glTF, PLY or STEP file, in that order.
      const other = !m.stl_file && !m.mf_file && !m.obj_file ? otherPreviewFile(m.id) : null;
      if (m.stl_file) {
        stl_url = getFileUrl({ id: m.stl_file_id, filename: m.stl_file, library_path: m.stl_library_path });
      } else if (m.mf_file) {
        stl_url = getFileUrl({ id: m.mf_file_id, filename: m.mf_file, library_path: m.mf_library_path });
      } else if (m.obj_file) {
        stl_url = getFileUrl({ id: m.obj_file_id, filename: m.obj_file, library_path: m.obj_library_path });
      } else if (other) {
        stl_url = getFileUrl(other);
      }
      const previewType = m.stl_file ? m.stl_file_type : (m.mf_file ? '3mf' : (m.obj_file ? 'obj' : (other ? other.file_type : null)));
      // An OBJ preview gets the .mtl files it can take its colors from.
      const previewFileId = m.stl_file ? m.stl_file_id : (m.mf_file ? m.mf_file_id : (m.obj_file ? m.obj_file_id : (other ? other.id : null)));
      const mtl_files = previewType === 'obj' ? mtlFilesForObj(previewFileId) : [];
      // A .gltf preview gets the .bin files and pictures it keeps its parts in.
      const gltf_files = previewType === 'gltf' ? gltfFilesFor(previewFileId) : [];
      // The up axis set for the preview file with the Upright button, if any.
      const up_axis = previewFileId ? upAxisOf(previewFileId) : null;
      // Thumbnails of library and hash-store models are stored next to the model, not in uploads.
      const thumbUrl = m.thumbnail ? getThumbUrl(m.thumbnail, m.library_path) : null;
      return {
        ...m,
        thumbnail: thumbUrl,
        thumbnail_url: thumbUrl,
        // The model card loads its 3D preview from stl_file, as on the Models page.
        stl_file: stl_url,
        // The card picks the 3D loader from this: a file inside a ZIP has no extension in its URL.
        stl_file_type: previewType,
        mtl_files,
        gltf_files,
        up_axis,
        stl_url,
        has_printed: (m.print_count || 0) > 0,
        file_types: m.file_types ? m.file_types.split(',') : []
      };
    });

    // Compute collection file stats
    const modelIds = project.models.map(m => m.id);
    if (modelIds.length > 0) {
      const placeholders = modelIds.map(() => '?').join(',');
      const stats = get(`
        SELECT COUNT(id) as total_files, SUM(file_size) as total_size, GROUP_CONCAT(DISTINCT file_type) as file_types
        FROM files
        WHERE model_id IN (${placeholders})
      `, modelIds);
      project.total_files = stats?.total_files || 0;
      project.total_size = stats?.total_size || 0;
      project.file_types = (stats?.file_types || '').split(',').filter(Boolean);
    } else {
      project.total_files = 0;
      project.total_size = 0;
      project.file_types = [];
    }

    res.json(project);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Failed to fetch project' }); }
});

// ─── POST /api/projects ───────────────────────────────────────────────────────
router.post('/', authenticate, requirePermission('createCollections'), (req, res) => {
  try {
    const { name, description, visibility } = req.body;
    if (!name) return res.status(400).json({ error: 'Name is required' });
    const vis = visibility === 'private' ? 'private' : 'public';
    // Smart collections (#53) are made with their rules; a normal one has none.
    const smart = smartRulesFromBody(req, res);
    if (smart === false) return;
    const r = run('INSERT INTO projects (name, description, user_id, visibility, smart_rules) VALUES (?, ?, ?, ?, ?)', [name, description||'', req.user.id, vis, smart ? JSON.stringify(smart) : null]);
    res.status(201).json({ id: r.lastId, name, description, visibility: vis, is_smart: !!smart, smart_rules: smart || null });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Failed to create project' }); }
});

// ─── PUT /api/projects/:id ────────────────────────────────────────────────────
router.put('/:id', authenticate, (req, res) => {
  try {
    const id = Number(req.params.id);
    const project = get('SELECT * FROM projects WHERE id=?', [id]);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    if (!mayChangeCollection(req.user, project)) return res.status(403).json({ error: 'Forbidden' });

    const { name, description, visibility } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'Name is required' });
    const vis = visibility === 'private' ? 'private' : (visibility || project.visibility || 'public');

    // A smart collection's rules can be changed, but a collection stays the kind it was made as (#53).
    const smart = smartRulesFromBody(req, res);
    if (smart === false) return;
    if (smart !== undefined && !!smart !== isSmartCollection(project)) {
      return res.status(400).json({ error: isSmartCollection(project)
        ? 'A smart collection keeps its rules. Make a normal collection to add models by hand.'
        : 'A normal collection can\'t be turned into a smart collection. Make a new smart collection instead.' });
    }

    run('UPDATE projects SET name=?, description=?, visibility=? WHERE id=?', [name.trim(), description !== undefined ? description : project.description, vis, id]);
    if (smart) run('UPDATE projects SET smart_rules=? WHERE id=?', [JSON.stringify(smart), id]);
    res.json(describeSmart(get('SELECT * FROM projects WHERE id=?', [id])));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed to update project' });
  }
});

// ─── DELETE /api/projects/:id ─────────────────────────────────────────────────
router.delete('/:id', authenticate, (req, res) => {
  try {
    const id = Number(req.params.id);
    const p = get('SELECT user_id FROM projects WHERE id=?', [id]);
    if (!p) return res.status(404).json({ error: 'Project not found' });
    if (!mayChangeCollection(req.user, p)) return res.status(403).json({ error: 'Forbidden' });

    run('DELETE FROM projects WHERE id=?', [id]);
    res.json({ success: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Failed to delete project' }); }
});

// ─── POST /api/projects/bulk-delete ───────────────────────────────────────────
router.post('/bulk-delete', authenticate, (req, res) => {
  try {
    const { project_ids } = req.body;
    if (!Array.isArray(project_ids) || project_ids.length === 0) {
      return res.status(400).json({ error: 'project_ids array required' });
    }
    let deletedCount = 0;
    for (const id of project_ids) {
      const p = get('SELECT user_id FROM projects WHERE id=?', [Number(id)]);
      if (p && mayChangeCollection(req.user, p)) {
        run('DELETE FROM projects WHERE id=?', [Number(id)]);
        deletedCount++;
      }
    }
    res.json({ success: true, count: deletedCount });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed bulk delete projects' });
  }
});

// ─── POST /api/projects/bulk-visibility ───────────────────────────────────────
router.post('/bulk-visibility', authenticate, (req, res) => {
  try {
    const { project_ids, visibility } = req.body;
    if (!Array.isArray(project_ids) || !visibility) {
      return res.status(400).json({ error: 'project_ids array and visibility required' });
    }
    const vis = visibility === 'private' ? 'private' : 'public';
    let updatedCount = 0;
    for (const id of project_ids) {
      const p = get('SELECT user_id FROM projects WHERE id=?', [Number(id)]);
      if (p && mayChangeCollection(req.user, p)) {
        run('UPDATE projects SET visibility=? WHERE id=?', [vis, Number(id)]);
        updatedCount++;
      }
    }
    res.json({ success: true, count: updatedCount });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed bulk update visibility' });
  }
});

// A model may only be put in a collection by an account that may open it. Without
// this, adding a model that is only in someone else's private collection to your own
// collection would make it open to you (or to everyone, in a public one).
function canSeeModelId(user, modelId) {
  const c = viewableModelCondition(user);
  if (!get('SELECT 1 AS ok FROM models WHERE id=?', [modelId])) return false;
  if (!c) return true;
  return !!get(`SELECT 1 AS ok FROM models m WHERE m.id = ? AND ${c.sql}`, [modelId, ...c.params]);
}

// ─── POST /api/projects/:id/models ────────────────────────────────────────────
router.post('/:id/models', authenticate, (req, res) => {
  try {
    if (!editableProject(req, res)) return;
    const { model_id } = req.body;
    if (!canSeeModelId(req.user, Number(model_id))) return res.status(404).json({ error: 'Model not found' });
    run('INSERT OR IGNORE INTO project_models (project_id, model_id) VALUES (?, ?)', [Number(req.params.id), Number(model_id)]);
    res.json({ success: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Failed to add model to project' }); }
});

// ─── POST /api/projects/:id/models/bulk ───────────────────────────────────────
router.post('/:id/models/bulk', authenticate, (req, res) => {
  try {
    if (!editableProject(req, res)) return;
    const { model_ids } = req.body;
    if (!Array.isArray(model_ids)) return res.status(400).json({ error: 'model_ids array required' });
    const projectId = Number(req.params.id);
    for (const mid of model_ids) {
      if (!canSeeModelId(req.user, Number(mid))) continue;
      run('INSERT OR IGNORE INTO project_models (project_id, model_id) VALUES (?, ?)', [projectId, Number(mid)]);
    }
    res.json({ success: true, count: model_ids.length });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Failed bulk add to project' }); }
});

// ─── POST /api/projects/:id/models/bulk-remove ────────────────────────────────
router.post('/:id/models/bulk-remove', authenticate, (req, res) => {
  try {
    if (!editableProject(req, res)) return;
    const { model_ids } = req.body;
    if (!Array.isArray(model_ids)) return res.status(400).json({ error: 'model_ids array required' });
    const projectId = Number(req.params.id);
    for (const mid of model_ids) {
      run('DELETE FROM project_models WHERE project_id=? AND model_id=?', [projectId, Number(mid)]);
    }
    res.json({ success: true, count: model_ids.length });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Failed bulk remove from project' }); }
});

// ─── DELETE /api/projects/:id/models/:modelId ─────────────────────────────────
router.delete('/:id/models/:modelId', authenticate, (req, res) => {
  try {
    if (!editableProject(req, res)) return;
    run('DELETE FROM project_models WHERE project_id=? AND model_id=?', [Number(req.params.id), Number(req.params.modelId)]);
    res.json({ success: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Failed to remove model from project' }); }
});

// ─── GET /api/projects/:id/download ───────────────────────────────────────────
router.get('/:id/download', authenticate, heavyLimiter, (req, res) => {
  try {
    const AdmZip = require('adm-zip');
    const projectId = Number(req.params.id);
    const project = get('SELECT * FROM projects WHERE id=?', [projectId]);
    if (!project) return res.status(404).json({ error: 'Collection not found' });
    if (project.visibility === 'private' && !can(req.user, 'manageAllCollections') && project.user_id !== req.user.id) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    // A smart collection (#53) downloads the models its rules find now, that this user may open.
    const smart = isSmartCollection(project) ? smartModelsWhere(project, req.user) : null;
    const models = smart
      ? all(`SELECT m.id, m.name FROM models m WHERE ${smart.where}`, smart.params)
      : all(`
      SELECT m.id, m.name
      FROM models m
      JOIN project_models pm ON m.id = pm.model_id
      WHERE pm.project_id = ?
    `, [projectId]);

    if (!models.length) return res.status(400).json({ error: 'No models in this collection to download' });

    const zip = new AdmZip();

    for (const model of models) {
      const files = all('SELECT filename, library_path FROM files WHERE model_id=?', [model.id]);
      const folderName = model.name.replace(/[/\\?%*:|"<>]/g, '_');
      for (const file of files) {
        const filePath = (file.library_path && fs.existsSync(file.library_path))
          ? file.library_path
          : (file.filename && fs.existsSync(path.join(UPLOADS_DIR, file.filename)) ? path.join(UPLOADS_DIR, file.filename) : null);
        if (filePath) {
          zip.addLocalFile(filePath, folderName);
        }
      }
    }

    const zipBuffer = zip.toBuffer();
    const safeName = (project.name || 'collection').replace(/[/\\?%*:|"<>]/g, '_');
    // res.attachment writes a header that also works for names outside Latin-1.
    res.attachment(`${safeName}.zip`);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Length', zipBuffer.length);
    res.send(zipBuffer);
  } catch (e) {
    console.error('Error creating collection zip:', e);
    res.status(500).json({ error: 'Failed to create collection zip' });
  }
});

module.exports = router;
