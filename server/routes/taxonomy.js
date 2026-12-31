const { can } = require('../utils/roles');
const express = require('express');
const router = express.Router();
const crypto = require('crypto');

const { get, all, run } = require('../database');
const { authenticate, canEditModel } = require('../middleware/auth');
const { safeInt } = require('../middleware/security');
const { getFileUrl, mtlFilesForObj, gltfFilesFor, upAxisOf } = require('../utils/modelHelpers');
const store = require('../utils/store');

// ─── CATEGORIES ─────────────────────────────────────────────────────────────
router.get('/categories', (req, res) => {
  try {
    res.json(all('SELECT c.*,(SELECT COUNT(*) FROM models WHERE category_id=c.id) as model_count FROM categories c ORDER BY c.name'));
  } catch (e) {
    res.status(500).json({ error: 'Failed' });
  }
});

router.post('/categories', authenticate, (req, res) => {
  if (!can(req.user, 'manageTaxonomy')) return res.status(403).json({ error: 'Forbidden' });
  try {
    const { name, color } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'Name is required' });
    // Names differ only in capital letters count as the same name, as when renaming.
    if (get('SELECT id FROM categories WHERE name=? COLLATE NOCASE', [name.trim()])) return res.status(409).json({ error: 'Already exists' });
    const r = run('INSERT INTO categories (name,color) VALUES (?,?)', [name.trim(), color || '#8b5cf6']);
    res.status(201).json(get('SELECT * FROM categories WHERE id=?', [r.lastId]));
  } catch (e) {
    res.status(e.message?.includes('UNIQUE') ? 409 : 500).json({ error: e.message?.includes('UNIQUE') ? 'Already exists' : 'Failed' });
  }
});

router.put('/categories/:id', authenticate, (req, res) => {
  if (!can(req.user, 'manageTaxonomy')) return res.status(403).json({ error: 'Forbidden' });
  try {
    const id = Number(req.params.id);
    if (!get('SELECT id FROM categories WHERE id=?', [id])) return res.status(404).json({ error: 'Not found' });
    const name = req.body.name === undefined ? null : String(req.body.name ?? '').trim();
    if (name === '') return res.status(400).json({ error: 'Name is required' });
    const color = req.body.color ?? null;
    if (name && get('SELECT id FROM categories WHERE name=? COLLATE NOCASE AND id<>?', [name, id])) {
      return res.status(409).json({ error: 'A category with that name already exists' });
    }
    run('UPDATE categories SET name=COALESCE(?,name),color=COALESCE(?,color) WHERE id=?', [name, color, id]);
    if (name) store.syncMetaForModels(store.storedModelIdsWhere('category', id));
    res.json(get('SELECT * FROM categories WHERE id=?', [id]));
  } catch (e) {
    res.status(e.message?.includes('UNIQUE') ? 409 : 500).json({ error: e.message?.includes('UNIQUE') ? 'A category with that name already exists' : 'Failed' });
  }
});

router.delete('/categories/:id', authenticate, (req, res) => {
  if (!can(req.user, 'manageTaxonomy')) return res.status(403).json({ error: 'Forbidden' });
  try {
    const affected = store.storedModelIdsWhere('category', Number(req.params.id));
    run('DELETE FROM categories WHERE id=?', [Number(req.params.id)]);
    store.syncMetaForModels(affected);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed' });
  }
});

// ─── TAGS ───────────────────────────────────────────────────────────────────
router.get('/tags', (req, res) => {
  try {
    res.json(all('SELECT t.*,(SELECT COUNT(*) FROM model_tags WHERE tag_id=t.id) as model_count FROM tags t ORDER BY t.name'));
  } catch (e) {
    res.status(500).json({ error: 'Failed' });
  }
});

// The Tags page (#227): every tag with how many models have it and the names of a
// few of them. Only models this account may open are named (#104).
router.get('/tags/overview', (req, res) => {
  try {
    const { viewableModelCondition } = require('../utils/modelFilters');
    const tags = all('SELECT t.*,(SELECT COUNT(*) FROM model_tags WHERE tag_id=t.id) as model_count FROM tags t ORDER BY t.name');
    const access = viewableModelCondition(req.user);
    const rows = all(`SELECT mt.tag_id, m.name FROM model_tags mt JOIN models m ON m.id = mt.model_id
      WHERE m.parent_id IS NULL${access ? ` AND ${access.sql}` : ''} ORDER BY m.updated_at DESC, m.id DESC`, access ? access.params : []);
    const names = new Map();
    for (const r of rows) {
      const list = names.get(r.tag_id) || [];
      if (list.length < 3) list.push(r.name);
      names.set(r.tag_id, list);
    }
    res.json(tags.map(t => ({ ...t, models: names.get(t.id) || [] })));
  } catch (e) {
    res.status(500).json({ error: 'Failed' });
  }
});

/** The tag ids of a request body: whole numbers, each once. */
function tagIdsOf(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(Number).filter(n => Number.isInteger(n) && n > 0))];
}

// How many models have at least one of these tags (the Tags page, before a merge).
router.get('/tags/together', (req, res) => {
  try {
    const ids = tagIdsOf(String(req.query.ids || '').split(','));
    if (!ids.length) return res.json({ models: 0 });
    const { viewableModelCondition } = require('../utils/modelFilters');
    const access = viewableModelCondition(req.user);
    const row = get(`SELECT COUNT(DISTINCT mt.model_id) as n FROM model_tags mt JOIN models m ON m.id = mt.model_id
      WHERE mt.tag_id IN (${ids.map(() => '?').join(',')})${access ? ` AND ${access.sql}` : ''}`, [...ids, ...(access ? access.params : [])]);
    res.json({ models: Number(row && row.n) || 0 });
  } catch (e) {
    res.status(500).json({ error: 'Failed' });
  }
});

// Merges tags into one (#227): { ids: [tag ids], into: a tag id, name?: new name }.
// Every model with any of them gets the tag `into`, and the others are deleted. With a
// name, the tag that is kept is renamed too. The models themselves stay as they are.
router.post('/tags/merge', authenticate, (req, res) => {
  if (!can(req.user, 'manageTaxonomy')) return res.status(403).json({ error: 'Forbidden' });
  try {
    const body = req.body || {};
    const into = Number(body.into);
    const ids = tagIdsOf(body.ids);
    const target = Number.isInteger(into) ? get('SELECT * FROM tags WHERE id=?', [into]) : null;
    if (!target) return res.status(400).json({ error: 'Pick the tag to keep' });
    const others = ids.filter(id => id !== into);
    if (!others.length) return res.status(400).json({ error: 'Pick at least one other tag to merge into it' });
    const found = all(`SELECT id FROM tags WHERE id IN (${others.map(() => '?').join(',')})`, others).map(r => r.id);
    if (found.length !== others.length) return res.status(404).json({ error: 'One of the tags was deleted. Reload the page.' });
    const name = body.name === undefined || body.name === null ? '' : String(body.name).trim();
    if (name && name.length > 100) return res.status(400).json({ error: 'The name is too long (100 characters at most).' });
    if (name && get(`SELECT id FROM tags WHERE name=? COLLATE NOCASE AND id NOT IN (${[into, ...others].map(() => '?').join(',')})`, [name, into, ...others])) {
      return res.status(409).json({ error: 'A tag with that name already exists' });
    }
    const placeholders = others.map(() => '?').join(',');
    const affected = new Set(store.storedModelIdsWhere('tag', into));
    for (const id of others) for (const m of store.storedModelIdsWhere('tag', id)) affected.add(m);
    const moved = get(`SELECT COUNT(DISTINCT model_id) as n FROM model_tags WHERE tag_id IN (${placeholders}) AND model_id NOT IN (SELECT model_id FROM model_tags WHERE tag_id=?)`, [...others, into]);
    run(`INSERT OR IGNORE INTO model_tags (model_id, tag_id) SELECT model_id, ? FROM model_tags WHERE tag_id IN (${placeholders})`, [into, ...others]);
    run(`DELETE FROM model_tags WHERE tag_id IN (${placeholders})`, others);
    run(`DELETE FROM tags WHERE id IN (${placeholders})`, others);
    if (name && name !== target.name) run('UPDATE tags SET name=? WHERE id=?', [name, into]);
    store.syncMetaForModels([...affected]);
    const tag = get('SELECT t.*,(SELECT COUNT(*) FROM model_tags WHERE tag_id=t.id) as model_count FROM tags t WHERE t.id=?', [into]);
    res.json({ tag, merged: others.length, added: Number(moved && moved.n) || 0 });
  } catch (e) {
    res.status(500).json({ error: 'Failed' });
  }
});

router.post('/tags', authenticate, (req, res) => {
  if (!can(req.user, 'manageTaxonomy')) return res.status(403).json({ error: 'Forbidden' });
  try {
    const { name } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'Name is required' });
    // Names differ only in capital letters count as the same name, as when renaming.
    if (get('SELECT id FROM tags WHERE name=? COLLATE NOCASE', [name.trim()])) return res.status(409).json({ error: 'Already exists' });
    const r = run('INSERT INTO tags (name) VALUES (?)', [name.trim()]);
    res.status(201).json(get('SELECT * FROM tags WHERE id=?', [r.lastId]));
  } catch (e) {
    res.status(e.message?.includes('UNIQUE') ? 409 : 500).json({ error: e.message?.includes('UNIQUE') ? 'Already exists' : 'Failed' });
  }
});

// Renames a tag. Every model with the tag keeps it, under the new name.
router.put('/tags/:id', authenticate, (req, res) => {
  if (!can(req.user, 'manageTaxonomy')) return res.status(403).json({ error: 'Forbidden' });
  try {
    const id = Number(req.params.id);
    if (!get('SELECT id FROM tags WHERE id=?', [id])) return res.status(404).json({ error: 'Not found' });
    const name = String(req.body.name ?? '').trim();
    if (!name) return res.status(400).json({ error: 'Name is required' });
    if (get('SELECT id FROM tags WHERE name=? COLLATE NOCASE AND id<>?', [name, id])) {
      return res.status(409).json({ error: 'A tag with that name already exists' });
    }
    run('UPDATE tags SET name=? WHERE id=?', [name, id]);
    store.syncMetaForModels(store.storedModelIdsWhere('tag', id));
    res.json(get('SELECT * FROM tags WHERE id=?', [id]));
  } catch (e) {
    res.status(e.message?.includes('UNIQUE') ? 409 : 500).json({ error: e.message?.includes('UNIQUE') ? 'A tag with that name already exists' : 'Failed' });
  }
});

router.delete('/tags/:id', authenticate, (req, res) => {
  if (!can(req.user, 'manageTaxonomy')) return res.status(403).json({ error: 'Forbidden' });
  try {
    const affected = store.storedModelIdsWhere('tag', Number(req.params.id));
    run('DELETE FROM tags WHERE id=?', [Number(req.params.id)]);
    store.syncMetaForModels(affected);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed' });
  }
});

// ─── MATERIALS ──────────────────────────────────────────────────────────────
router.get('/materials', (req, res) => {
  try {
    res.json(all('SELECT mat.*,(SELECT COUNT(*) FROM print_history WHERE material_id=mat.id) as usage_count FROM materials mat ORDER BY mat.is_preset DESC,mat.name'));
  } catch (e) {
    res.status(500).json({ error: 'Failed' });
  }
});

router.post('/materials', authenticate, (req, res) => {
  if (!can(req.user, 'manageTaxonomy')) return res.status(403).json({ error: 'Forbidden' });
  try {
    const { name } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'Name is required' });
    // Names differ only in capital letters count as the same name, as when renaming.
    if (get('SELECT id FROM materials WHERE name=? COLLATE NOCASE', [name.trim()])) return res.status(409).json({ error: 'Already exists' });
    const r = run('INSERT INTO materials (name,is_preset) VALUES (?,0)', [name.trim()]);
    res.status(201).json(get('SELECT * FROM materials WHERE id=?', [r.lastId]));
  } catch (e) {
    res.status(e.message?.includes('UNIQUE') ? 409 : 500).json({ error: e.message?.includes('UNIQUE') ? 'Already exists' : 'Failed' });
  }
});

// Renames a material you added. The materials that come with LayerLoft keep their names.
router.put('/materials/:id', authenticate, (req, res) => {
  if (!can(req.user, 'manageTaxonomy')) return res.status(403).json({ error: 'Forbidden' });
  try {
    const m = get('SELECT * FROM materials WHERE id=?', [Number(req.params.id)]);
    if (!m) return res.status(404).json({ error: 'Not found' });
    if (m.is_preset) return res.status(403).json({ error: 'Materials that come with LayerLoft can\'t be renamed' });
    const name = String(req.body.name ?? '').trim();
    if (!name) return res.status(400).json({ error: 'Name is required' });
    if (get('SELECT id FROM materials WHERE name=? COLLATE NOCASE AND id<>?', [name, m.id])) {
      return res.status(409).json({ error: 'A material with that name already exists' });
    }
    run('UPDATE materials SET name=? WHERE id=?', [name, m.id]);
    res.json(get('SELECT * FROM materials WHERE id=?', [m.id]));
  } catch (e) {
    res.status(e.message?.includes('UNIQUE') ? 409 : 500).json({ error: e.message?.includes('UNIQUE') ? 'A material with that name already exists' : 'Failed' });
  }
});

router.delete('/materials/:id', authenticate, (req, res) => {
  if (!can(req.user, 'manageTaxonomy')) return res.status(403).json({ error: 'Forbidden' });
  try {
    const m = get('SELECT * FROM materials WHERE id=?', [Number(req.params.id)]);
    if (!m) return res.status(404).json({ error: 'Not found' });
    if (m.is_preset) return res.status(403).json({ error: 'Cannot delete preset materials' });
    run('DELETE FROM materials WHERE id=?', [m.id]);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed' });
  }
});

// ─── SHARES ─────────────────────────────────────────────────────────────────
router.post('/shares', authenticate, (req, res) => {
  try {
    const { model_id, expires_days } = req.body;
    const modelId = safeInt(model_id, 0);
    if (!modelId) return res.status(400).json({ error: 'Valid model_id is required' });

    const model = get('SELECT id, user_id FROM models WHERE id=?', [modelId]);
    if (!model) return res.status(404).json({ error: 'Model not found' });
    if (!canEditModel(req.user, model)) return res.status(403).json({ error: 'Forbidden' });

    const slug = crypto.randomBytes(6).toString('hex');
    const days = (expires_days !== undefined && expires_days !== null && expires_days !== '') 
      ? safeInt(expires_days, 7, 1, 365) 
      : null;
    
    if (days !== null) {
      run("INSERT INTO shares (id, model_id, expires_at) VALUES (?, ?, datetime('now', '+' || ? || ' days'))", [slug, modelId, days]);
    } else {
      run('INSERT INTO shares (id, model_id, expires_at) VALUES (?, ?, NULL)', [slug, modelId]);
    }
    
    res.json({ slug });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed to create share' });
  }
});

router.get('/shares/:slug', (req, res) => {
  try {
    const share = get("SELECT * FROM shares WHERE id=? AND (expires_at IS NULL OR expires_at > datetime('now'))", [req.params.slug]);
    if (!share) return res.status(404).json({ error: 'Share not found or expired' });
    
    const model = get('SELECT m.*,c.name as category_name,c.color as category_color FROM models m LEFT JOIN categories c ON m.category_id=c.id WHERE m.id=?', [share.model_id]);
    if (!model) return res.status(404).json({ error: 'Share not found or expired' });
    // The server's folder paths stay on the server.
    delete model.library_path;
    model.share_slug = req.params.slug;
    const shared = url => url + (url.includes('?') ? '&' : '?') + 'share=' + encodeURIComponent(req.params.slug);
    model.files = all('SELECT * FROM files WHERE model_id=? ORDER BY uploaded_at DESC', [model.id]).map(row => { const { library_path, ...f } = row; return {
      ...f,
      url: shared(getFileUrl(row)),
      // The viewer shows an OBJ's .mtl colors and a file's saved up axis here too.
      ...(f.file_type === 'obj' ? { mtl_files: mtlFilesForObj(f.id).map(m => ({ ...m, url: shared(m.url) })) } : {}),
      ...(f.file_type === 'gltf' ? { gltf_files: gltfFilesFor(f.id).map(m => ({ ...m, url: shared(m.url) })) } : {}),
      up_axis: upAxisOf(f)
    }; });
    res.json(model);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed to fetch shared model' });
  }
});

// ─── PRINT HISTORY DELETION ─────────────────────────────────────────────────
router.delete('/prints/:id', authenticate, (req, res) => {
  try {
    const p = get('SELECT * FROM print_history WHERE id=?', [Number(req.params.id)]);
    if (!p) return res.status(404).json({ error: 'Not found' });
    // The model page only offers this to whoever may change the model (#48).
    if (!canEditModel(req.user, get('SELECT user_id FROM models WHERE id=?', [p.model_id]))) return res.status(403).json({ error: 'Forbidden' });
    run('DELETE FROM print_history WHERE id=?', [p.id]);
    run("UPDATE models SET updated_at=datetime('now') WHERE id=?", [p.model_id]);
    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed to delete print' });
  }
});

// ─── VIEW MODE SETTING ──────────────────────────────────────────────────────
router.get('/settings/view-mode', (req, res) => {
  const row = get("SELECT value FROM system_settings WHERE key='library_view_mode'");
  res.json({ library_view_mode: row?.value || 'grid' });
});

module.exports = router;
