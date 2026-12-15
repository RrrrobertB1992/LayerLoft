// Export and import of the library's organizing info (#54): categories, tags,
// materials, collections and, per model, its category, tags, collections, text
// fields, custom fields and print history. Info only: model files are never read,
// changed, moved or deleted here. Models are matched by the content hash of their
// main file (the name of their store folder), or by name for a model outside the store.
const db = require('../database');
const { validateSmartRules, SmartRulesError } = require('./smartRules');
const { version: APP_VERSION } = require('../../package.json');

const INFO_FORMAT = 'layerloft-info';
const INFO_VERSION = 1;
const MODES = ['merge', 'replace'];
const TEXT_FIELDS = [
  ['description', 'description'],
  ['printTips', 'print_tips'],
  ['creator', 'creator'],
  ['license', 'license'],
  ['sourceUrl', 'source_url']
];
const HASH_RE = /^[0-9a-f]{64}$/;
const MAX_TEXT = 100000;
// Smart collection rules whose value is a row id; the export adds the name, so the
// rule still points at the same category, tag or account after an import elsewhere.
const ID_RULES = { category: 'categories', tag: 'tags', uploader: 'users' };

class InfoImportError extends Error {}

function refuse(message) {
  throw new InfoImportError(message);
}

function parseJsonObject(text) {
  if (!text) return {};
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch (e) {
    return {};
  }
}

function nameOf(table, id) {
  if (id == null) return null;
  const col = table === 'users' ? 'username' : 'name';
  const row = db.get(`SELECT ${col} AS name FROM ${table} WHERE id = ?`, [id]);
  return row ? row.name : null;
}

/** Smart rules with a name beside every id, for the export. */
function portableRules(raw) {
  let rules;
  try { rules = validateSmartRules(raw); } catch (e) { return null; }
  return {
    match: rules.match,
    rules: rules.rules.map(r => {
      const table = ID_RULES[r.field];
      if (table && typeof r.value === 'number') return { ...r, valueName: nameOf(table, r.value) };
      return { ...r };
    })
  };
}

/** The organizing info of the whole library, as a plain object ready for JSON. */
function buildInfoExport() {
  const categories = db.all('SELECT id, name, color FROM categories ORDER BY name');
  const catName = new Map(categories.map(c => [c.id, c.name]));
  const tags = db.all('SELECT name FROM tags ORDER BY name').map(t => t.name);
  const materials = db.all('SELECT id, name, is_preset FROM materials ORDER BY name');
  const matName = new Map(materials.map(m => [m.id, m.name]));
  const users = new Map(db.all('SELECT id, username FROM users').map(u => [u.id, u.username]));
  const projects = db.all('SELECT id, name, description, visibility, user_id, smart_rules FROM projects ORDER BY name, id');
  const projectName = new Map(projects.map(p => [p.id, p.name]));

  const tagsByModel = new Map();
  for (const r of db.all('SELECT mt.model_id, t.name FROM model_tags mt JOIN tags t ON t.id = mt.tag_id ORDER BY t.name')) {
    if (!tagsByModel.has(r.model_id)) tagsByModel.set(r.model_id, []);
    tagsByModel.get(r.model_id).push(r.name);
  }
  const collectionsByModel = new Map();
  for (const r of db.all('SELECT project_id, model_id FROM project_models')) {
    if (!collectionsByModel.has(r.model_id)) collectionsByModel.set(r.model_id, []);
    collectionsByModel.get(r.model_id).push(projectName.get(r.project_id));
  }
  const printsByModel = new Map();
  for (const p of db.all('SELECT model_id, printed_at, material_id, user_id, successful, notes FROM print_history ORDER BY printed_at, id')) {
    if (!printsByModel.has(p.model_id)) printsByModel.set(p.model_id, []);
    printsByModel.get(p.model_id).push({
      printedAt: p.printed_at,
      material: p.material_id ? (matName.get(p.material_id) || null) : null,
      successful: Number(p.successful) !== 0,
      notes: p.notes || '',
      user: p.user_id ? (users.get(p.user_id) || null) : null
    });
  }

  const customFieldNames = new Set();
  const models = db.all('SELECT * FROM models ORDER BY name, id').map(m => {
    const customFields = parseJsonObject(m.custom_meta);
    Object.keys(customFields).forEach(k => customFieldNames.add(k));
    const entry = { hash: m.content_hash || null, name: m.name, category: m.category_id ? (catName.get(m.category_id) || null) : null };
    entry.tags = tagsByModel.get(m.id) || [];
    entry.collections = (collectionsByModel.get(m.id) || []).filter(Boolean).sort();
    for (const [key, col] of TEXT_FIELDS) entry[key] = m[col] || '';
    entry.customFields = customFields;
    entry.printHistory = printsByModel.get(m.id) || [];
    return entry;
  });

  return {
    format: INFO_FORMAT,
    version: INFO_VERSION,
    layerloftVersion: APP_VERSION,
    exportedAt: new Date().toISOString(),
    note: 'LayerLoft organizing info: categories, tags, materials, collections and each model\'s info. It holds no model files. Import it under Settings, Backup & Data Protection.',
    categories: categories.map(c => ({ name: c.name, color: c.color || null })),
    tags,
    materials: materials.map(m => ({ name: m.name, isPreset: Number(m.is_preset) === 1 })),
    customFields: [...customFieldNames].sort(),
    collections: projects.map(p => ({
      name: p.name,
      description: p.description || '',
      visibility: p.visibility === 'private' ? 'private' : 'public',
      owner: p.user_id ? (users.get(p.user_id) || null) : null,
      smartRules: p.smart_rules ? portableRules(p.smart_rules) : null
    })),
    models
  };
}

// ─── Reading a file ────────────────────────────────────────────────────────

function text(value, what, max = MAX_TEXT) {
  if (value == null) return '';
  if (typeof value !== 'string' && typeof value !== 'number') refuse(`${what} must be text`);
  const s = String(value);
  if (s.length > max) refuse(`${what} is longer than ${max} characters`);
  return s;
}

function nameList(value, what) {
  if (value == null) return [];
  if (!Array.isArray(value)) refuse(`${what} must be a list`);
  const out = [];
  const seen = new Set();
  for (const v of value) {
    const s = text(v, what, 500).trim();
    if (s && !seen.has(s)) { seen.add(s); out.push(s); }
  }
  return out;
}

/** Checks an info file (JSON text or object) and returns it in a clean form, or throws InfoImportError. */
function readInfoFile(input) {
  let data = input;
  if (Buffer.isBuffer(data)) data = data.toString('utf8');
  if (typeof data === 'string') {
    try { data = JSON.parse(data.replace(/^﻿/, '')); } catch (e) { refuse('The file is not JSON. Pick a LayerLoft info export (.json).'); }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.format !== INFO_FORMAT) {
    refuse('This is not a LayerLoft info export. Pick a file made with "Export Info".');
  }
  if (!Number.isInteger(data.version) || data.version < 1) refuse('The info export has no valid version number');
  if (data.version > INFO_VERSION) refuse(`This info export was made by a newer LayerLoft (format ${data.version}). Update LayerLoft to import it.`);

  const list = (v, what) => {
    if (v == null) return [];
    if (!Array.isArray(v)) refuse(`${what} must be a list`);
    return v;
  };
  const obj = (v, what) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) refuse(`${what} is not valid`);
    return v;
  };

  const categories = list(data.categories, 'categories').map((c, i) => {
    obj(c, `Category ${i + 1}`);
    const name = text(c.name, `Category ${i + 1}`, 500).trim();
    if (!name) refuse(`Category ${i + 1} has no name`);
    const color = c.color == null ? null : text(c.color, `The colour of category "${name}"`, 50).trim();
    return { name, color: color && /^#[0-9a-fA-F]{3,8}$/.test(color) ? color : null };
  });
  const materials = list(data.materials, 'materials').map((m, i) => {
    if (typeof m === 'string') m = { name: m };
    obj(m, `Material ${i + 1}`);
    const name = text(m.name, `Material ${i + 1}`, 500).trim();
    if (!name) refuse(`Material ${i + 1} has no name`);
    return { name, isPreset: m.isPreset === true };
  });
  const collections = list(data.collections, 'collections').map((c, i) => {
    obj(c, `Collection ${i + 1}`);
    const name = text(c.name, `Collection ${i + 1}`, 500).trim();
    if (!name) refuse(`Collection ${i + 1} has no name`);
    let smartRules = null;
    if (c.smartRules != null) {
      const r = obj(c.smartRules, `The rules of collection "${name}"`);
      if (!Array.isArray(r.rules)) refuse(`The rules of collection "${name}" are not valid`);
      smartRules = { match: r.match, rules: r.rules.map(x => obj(x, `A rule of collection "${name}"`)) };
    }
    return {
      name,
      description: text(c.description, `The description of collection "${name}"`),
      visibility: c.visibility === 'private' ? 'private' : 'public',
      owner: c.owner == null ? null : text(c.owner, `The owner of collection "${name}"`, 500),
      smartRules
    };
  });
  const models = list(data.models, 'models').map((m, i) => {
    obj(m, `Model ${i + 1}`);
    const hash = m.hash == null || m.hash === '' ? null : String(m.hash).toLowerCase();
    if (hash !== null && !HASH_RE.test(hash)) refuse(`Model ${i + 1} has a hash that is not a SHA-256`);
    const name = text(m.name, `Model ${i + 1}`, 1000).trim();
    if (!hash && !name) refuse(`Model ${i + 1} has neither a hash nor a name`);
    const label = `Model "${name || hash}"`;
    const entry = { hash, name, has: {} };
    if ('category' in m) { entry.has.category = true; entry.category = m.category == null ? null : (text(m.category, `${label} category`, 500).trim() || null); }
    if ('tags' in m) { entry.has.tags = true; entry.tags = nameList(m.tags, `${label} tags`); }
    if ('collections' in m) { entry.has.collections = true; entry.collections = nameList(m.collections, `${label} collections`); }
    for (const [key] of TEXT_FIELDS) {
      if (key in m) { entry.has[key] = true; entry[key] = text(m[key], `${label} ${key}`); }
    }
    if ('customFields' in m) {
      entry.has.customFields = true;
      const cf = m.customFields == null ? {} : obj(m.customFields, `${label} custom fields`);
      entry.customFields = {};
      for (const [k, v] of Object.entries(cf)) {
        const key = text(k, `${label} custom field name`, 500).trim();
        if (key) entry.customFields[key] = v == null ? '' : (typeof v === 'object' ? JSON.stringify(v) : text(v, `${label} custom field "${key}"`));
      }
    }
    entry.printHistory = list(m.printHistory, `${label} print history`).map((p, j) => {
      obj(p, `${label} print ${j + 1}`);
      const printedAt = text(p.printedAt, `${label} print ${j + 1} date`, 50).trim();
      if (!printedAt || Number.isNaN(Date.parse(printedAt.replace(' ', 'T')))) refuse(`${label} print ${j + 1} has no valid date`);
      return {
        printedAt,
        material: p.material == null ? null : (text(p.material, `${label} print material`, 500).trim() || null),
        successful: p.successful !== false,
        notes: text(p.notes, `${label} print notes`),
        user: p.user == null ? null : text(p.user, `${label} print user`, 500)
      };
    });
    return entry;
  });

  return {
    version: data.version,
    exportedAt: typeof data.exportedAt === 'string' ? data.exportedAt : null,
    categories,
    tags: nameList(data.tags, 'tags'),
    materials,
    collections,
    models
  };
}

// ─── Planning and applying an import ───────────────────────────────────────

function sameText(a, b) {
  return String(a || '') === String(b || '');
}

/** The models of the library, looked up by hash and by name. */
function libraryIndex() {
  const byHash = new Map();
  const byName = new Map();
  for (const m of db.all('SELECT id, name, content_hash FROM models')) {
    if (m.content_hash) byHash.set(m.content_hash, m.id);
    if (!byName.has(m.name)) byName.set(m.name, []);
    byName.get(m.name).push(m.id);
  }
  return { byHash, byName };
}

/** The library model an entry is for, or null. A model with a hash only matches by hash. */
function matchModel(entry, index) {
  if (entry.hash) return index.byHash.get(entry.hash) || null;
  const ids = index.byName.get(entry.name) || [];
  return ids.length === 1 ? ids[0] : null;
}

/**
 * Works out what an import would do, without changing anything. Returns the summary
 * shown before the import and the steps applyInfoImport runs.
 */
function planInfoImport(info, mode) {
  if (!MODES.includes(mode)) refuse('Unknown import mode: use merge or replace');
  const index = libraryIndex();
  const existing = {
    categories: new Map(db.all('SELECT id, name, color FROM categories').map(c => [c.name, c])),
    tags: new Set(db.all('SELECT name FROM tags').map(t => t.name)),
    materials: new Set(db.all('SELECT name FROM materials').map(m => m.name)),
    collections: new Map()
  };
  for (const p of db.all('SELECT id, name FROM projects ORDER BY id')) {
    if (!existing.collections.has(p.name)) existing.collections.set(p.name, p.id);
  }

  const newCategories = new Map();
  const addCategory = (name, color = null) => {
    if (!name || existing.categories.has(name)) return;
    if (!newCategories.has(name) || (color && !newCategories.get(name))) newCategories.set(name, color);
  };
  const newTags = new Set();
  const addTag = name => { if (name && !existing.tags.has(name)) newTags.add(name); };
  const newMaterials = new Map();
  const addMaterial = (name, isPreset = false) => { if (name && !existing.materials.has(name) && !newMaterials.has(name)) newMaterials.set(name, isPreset); };
  const newCollections = new Map();

  info.categories.forEach(c => addCategory(c.name, c.color));
  info.tags.forEach(addTag);
  info.materials.forEach(m => addMaterial(m.name, m.isPreset));
  const recolor = mode === 'replace'
    ? info.categories.filter(c => c.color && existing.categories.has(c.name) && existing.categories.get(c.name).color !== c.color)
    : [];
  const collectionInfo = new Map();
  for (const c of info.collections) {
    if (collectionInfo.has(c.name)) continue;
    collectionInfo.set(c.name, c);
    if (!existing.collections.has(c.name)) newCollections.set(c.name, c);
  }

  const matched = [];
  const notFound = [];
  const seenModels = new Set();
  for (const entry of info.models) {
    const modelId = matchModel(entry, index);
    if (!modelId) { notFound.push(entry.name || entry.hash); continue; }
    if (seenModels.has(modelId)) continue;
    seenModels.add(modelId);
    matched.push({ entry, modelId });
    if (entry.has.category) addCategory(entry.category);
    (entry.tags || []).forEach(addTag);
    for (const name of entry.collections || []) {
      if (!existing.collections.has(name) && !newCollections.has(name)) {
        newCollections.set(name, collectionInfo.get(name) || { name, description: '', visibility: 'public', owner: null, smartRules: null });
      }
    }
    entry.printHistory.forEach(p => addMaterial(p.material));
  }

  // Smart collections fill themselves, so no model is put in one by hand.
  const smartNames = new Set(db.all("SELECT name FROM projects WHERE smart_rules IS NOT NULL AND smart_rules <> ''").map(p => p.name));
  for (const c of newCollections.values()) if (c.smartRules) smartNames.add(c.name);

  // Which matched models would change, so the summary can say so.
  let willChange = 0;
  let printsToAdd = 0;
  for (const { entry, modelId } of matched) {
    const changes = modelChanges(entry, modelId, mode, smartNames);
    if (changes.any) willChange++;
    printsToAdd += changes.prints.length;
  }

  const warnings = [];

  return {
    mode,
    summary: {
      modelsInFile: info.models.length,
      matched: matched.length,
      notFound: notFound.length,
      notFoundNames: notFound.slice(0, 20),
      willChange,
      printsToAdd,
      newCategories: [...newCategories.keys()],
      newTags: [...newTags],
      newMaterials: [...newMaterials.keys()],
      newCollections: [...newCollections.keys()],
      recoloredCategories: recolor.map(c => c.name),
      warnings
    },
    steps: { newCategories, newTags, newMaterials, newCollections, collectionInfo, recolor, matched, smartNames }
  };
}

/** What importing one entry would change on its model. */
function modelChanges(entry, modelId, mode, smartNames = new Set()) {
  const model = db.get('SELECT m.*, c.name AS category_name FROM models m LEFT JOIN categories c ON c.id = m.category_id WHERE m.id = ?', [modelId]);
  const out = { fields: {}, category: undefined, addTags: [], removeTags: [], addCollections: [], removeCollections: [], customFields: undefined, prints: [], any: false };
  const replace = mode === 'replace';

  for (const [key, col] of TEXT_FIELDS) {
    if (!entry.has[key]) continue;
    const current = model[col] || '';
    const wanted = entry[key] || '';
    if (replace ? !sameText(current, wanted) : (!current && wanted)) out.fields[col] = wanted;
  }
  if (entry.has.category) {
    const current = model.category_name || null;
    if (replace ? current !== entry.category : (!current && entry.category)) out.category = entry.category;
  }
  if (entry.has.tags) {
    const current = db.all('SELECT t.name FROM tags t JOIN model_tags mt ON mt.tag_id = t.id WHERE mt.model_id = ?', [modelId]).map(t => t.name);
    out.addTags = entry.tags.filter(t => !current.includes(t));
    if (replace) out.removeTags = current.filter(t => !entry.tags.includes(t));
  }
  if (entry.has.collections) {
    // Only normal collections hold models by hand; a smart collection fills itself.
    const current = db.all('SELECT p.name FROM projects p JOIN project_models pm ON pm.project_id = p.id WHERE pm.model_id = ? AND (p.smart_rules IS NULL OR p.smart_rules = \'\')', [modelId]).map(p => p.name);
    out.addCollections = entry.collections.filter(c => !current.includes(c) && !smartNames.has(c));
    if (replace) out.removeCollections = current.filter(c => !entry.collections.includes(c));
  }
  if (entry.has.customFields) {
    const current = parseJsonObject(model.custom_meta);
    let next;
    if (replace) next = { ...entry.customFields };
    else {
      next = { ...current };
      const lower = new Set(Object.keys(current).map(k => k.toLowerCase()));
      for (const [k, v] of Object.entries(entry.customFields)) if (!lower.has(k.toLowerCase())) next[k] = v;
    }
    if (JSON.stringify(next) !== JSON.stringify(current)) out.customFields = next;
  }
  // Print history is only ever added to, in both modes: a print already there
  // (same date, result and notes) is not added twice.
  if (entry.printHistory.length) {
    const have = new Set(db.all('SELECT printed_at, successful, notes FROM print_history WHERE model_id = ?', [modelId])
      .map(p => `${p.printed_at}|${Number(p.successful) !== 0}|${p.notes || ''}`));
    for (const p of entry.printHistory) {
      const key = `${p.printedAt}|${p.successful}|${p.notes || ''}`;
      if (!have.has(key)) { have.add(key); out.prints.push(p); }
    }
  }
  out.any = Object.keys(out.fields).length > 0 || out.category !== undefined || out.addTags.length > 0 || out.removeTags.length > 0
    || out.addCollections.length > 0 || out.removeCollections.length > 0 || out.customFields !== undefined || out.prints.length > 0;
  return out;
}

/** Smart rules from a file with the ids of this library, or null when a rule can't be matched. */
function localRules(rules) {
  if (!rules) return null;
  const mapped = { match: rules.match, rules: [] };
  for (const r of rules.rules) {
    const table = ID_RULES[r.field];
    const rule = { field: r.field, op: r.op };
    if (r.key !== undefined) rule.key = r.key;
    if (r.value !== undefined) rule.value = r.value;
    if (table && (r.op === 'is' || r.op === 'isNot')) {
      const col = table === 'users' ? 'username' : 'name';
      const row = r.valueName != null ? db.get(`SELECT id FROM ${table} WHERE ${col} = ?`, [String(r.valueName)]) : null;
      if (!row) return null;
      rule.value = row.id;
    }
    mapped.rules.push(rule);
  }
  try { return validateSmartRules(mapped); } catch (e) { if (e instanceof SmartRulesError) return null; throw e; }
}

/**
 * Applies an import planned by planInfoImport, in one transaction. Only database
 * info changes; afterwards the store's meta.json files of the changed models are
 * written again, as after any edit. Returns { summary, changedModels, warnings }.
 */
function applyInfoImport(info, mode, { userId = null } = {}) {
  const plan = planInfoImport(info, mode);
  const s = plan.steps;
  const warnings = [];
  const changedModels = [];
  const raw = db.getDb();
  raw.run('BEGIN TRANSACTION');
  try {
    for (const [name, color] of s.newCategories) {
      db.run('INSERT INTO categories (name, color) VALUES (?, ?)', [name, color || '#8b5cf6'], true);
    }
    for (const c of s.recolor) db.run('UPDATE categories SET color = ? WHERE name = ?', [c.color, c.name], true);
    for (const name of s.newTags) db.run('INSERT OR IGNORE INTO tags (name) VALUES (?)', [name], true);
    for (const [name, isPreset] of s.newMaterials) db.run('INSERT OR IGNORE INTO materials (name, is_preset) VALUES (?, ?)', [name, isPreset ? 1 : 0], true);

    const userIdFor = username => {
      if (!username) return null;
      const u = db.get('SELECT id FROM users WHERE username = ?', [username]);
      return u ? u.id : null;
    };

    // Collections: new ones are added; with replace, the ones there take the file's
    // description, visibility and smart rules. Rules are set after the categories and
    // tags they name exist.
    const collectionId = new Map(db.all('SELECT id, name FROM projects ORDER BY id DESC').map(p => [p.name, p.id]));
    for (const c of s.newCollections.values()) {
      const owner = userIdFor(c.owner) || userId;
      const r = db.run('INSERT INTO projects (name, description, user_id, visibility) VALUES (?, ?, ?, ?)', [c.name, c.description || '', owner, c.visibility], true);
      collectionId.set(c.name, r.lastId);
    }
    for (const c of s.collectionInfo.values()) {
      const id = collectionId.get(c.name);
      const isNew = s.newCollections.has(c.name);
      if (!id || (!isNew && mode !== 'replace')) continue;
      if (!isNew) db.run('UPDATE projects SET description = ?, visibility = ? WHERE id = ?', [c.description || '', c.visibility, id], true);
      if (c.smartRules) {
        const rules = localRules(c.smartRules);
        if (rules) db.run('UPDATE projects SET smart_rules = ? WHERE id = ?', [JSON.stringify(rules), id], true);
        else warnings.push(`The rules of smart collection "${c.name}" name a category, tag or account this library doesn't have, so they were not imported.`);
      } else if (!isNew) {
        db.run('UPDATE projects SET smart_rules = NULL WHERE id = ?', [id], true);
      }
    }

    const categoryId = name => {
      if (!name) return null;
      const row = db.get('SELECT id FROM categories WHERE name = ?', [name]);
      return row ? row.id : null;
    };
    for (const { entry, modelId } of s.matched) {
      const ch = modelChanges(entry, modelId, mode, s.smartNames);
      if (!ch.any) continue;
      changedModels.push(modelId);
      for (const [col, value] of Object.entries(ch.fields)) db.run(`UPDATE models SET ${col} = ? WHERE id = ?`, [value, modelId], true);
      if (ch.category !== undefined) db.run('UPDATE models SET category_id = ? WHERE id = ?', [categoryId(ch.category), modelId], true);
      for (const t of ch.addTags) {
        const tag = db.get('SELECT id FROM tags WHERE name = ?', [t]);
        if (tag) db.run('INSERT OR IGNORE INTO model_tags (model_id, tag_id) VALUES (?, ?)', [modelId, tag.id], true);
      }
      for (const t of ch.removeTags) {
        db.run('DELETE FROM model_tags WHERE model_id = ? AND tag_id = (SELECT id FROM tags WHERE name = ?)', [modelId, t], true);
      }
      for (const name of ch.addCollections) {
        const id = collectionId.get(name);
        const p = id ? db.get('SELECT smart_rules FROM projects WHERE id = ?', [id]) : null;
        if (p && !p.smart_rules) db.run('INSERT OR IGNORE INTO project_models (project_id, model_id) VALUES (?, ?)', [id, modelId], true);
      }
      for (const name of ch.removeCollections) {
        db.run('DELETE FROM project_models WHERE model_id = ? AND project_id IN (SELECT id FROM projects WHERE name = ? AND (smart_rules IS NULL OR smart_rules = \'\'))', [modelId, name], true);
      }
      if (ch.customFields !== undefined) db.run('UPDATE models SET custom_meta = ? WHERE id = ?', [JSON.stringify(ch.customFields), modelId], true);
      for (const p of ch.prints) {
        const mat = p.material ? db.get('SELECT id FROM materials WHERE name = ?', [p.material]) : null;
        db.run('INSERT INTO print_history (model_id, printed_at, material_id, user_id, successful, notes) VALUES (?, ?, ?, ?, ?, ?)',
          [modelId, p.printedAt, mat ? mat.id : null, userIdFor(p.user), p.successful ? 1 : 0, p.notes || ''], true);
      }
      db.run("UPDATE models SET updated_at = datetime('now') WHERE id = ?", [modelId], true);
    }
    raw.run('COMMIT');
  } catch (e) {
    try { raw.run('ROLLBACK'); } catch (e2) { /* already rolled back */ }
    throw e;
  }
  db.saveDb();

  // Keep the store's meta.json files in step, as after any edit, so a rebuild keeps the import.
  try { require('./store').syncMetaForModels(changedModels); } catch (e) { warnings.push(`The store's model info files could not all be updated: ${e.message}`); }

  return { summary: { ...plan.summary, willChange: changedModels.length, warnings: plan.summary.warnings.concat(warnings) }, changedModels };
}

/** One line that sums up an import, e.g. "120 models matched, 3 not found, 15 new tags". */
function summaryText(summary) {
  const n = (count, word, plural = `${word}s`) => `${count} ${count === 1 ? word : plural}`;
  const parts = [`${n(summary.matched, 'model')} matched`, `${summary.notFound} not found`];
  if (summary.newCategories.length) parts.push(`${n(summary.newCategories.length, 'new category', 'new categories')}`);
  if (summary.newTags.length) parts.push(`${n(summary.newTags.length, 'new tag')}`);
  if (summary.newMaterials.length) parts.push(`${n(summary.newMaterials.length, 'new material')}`);
  if (summary.newCollections.length) parts.push(`${n(summary.newCollections.length, 'new collection')}`);
  if (summary.printsToAdd) parts.push(`${n(summary.printsToAdd, 'print')} to add`);
  return parts.join(', ');
}

module.exports = {
  INFO_FORMAT,
  INFO_VERSION,
  MODES,
  InfoImportError,
  buildInfoExport,
  readInfoFile,
  planInfoImport,
  applyInfoImport,
  summaryText
};
