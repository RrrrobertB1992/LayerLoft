/**
 * The Folders view of LayerLoft's own library (the hash store).
 *
 * Hash folders mean nothing to a person, so the store is shown as virtual folders
 * built from the database: "@store" holds one folder per category, and each
 * category folder holds one folder per model ("<name> #<id>") with its files.
 * Moving a model between category folders changes its category; nothing on disk
 * moves. Folders on disk are not shown here.
 */
const path = require('path');
const fs = require('fs');

const { get, all, run, UPLOADS_DIR } = require('../database');
const { getFileUrl, deleteModelInternal } = require('./modelHelpers');
const store = require('./store');
const { viewableModelCondition } = require('./modelFilters');

const ROOT = '@store';
const NONE = '@none';
const ROOT_NAME = 'LayerLoft Library';
const NONE_NAME = 'No category';

class BrowseError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function isStorePath(p) {
  const s = String(p || '').replace(/^\/+/, '');
  return s === ROOT || s.startsWith(ROOT + '/');
}

// A category or model name as one path segment: no slashes, and no quotes or angle
// brackets, because the page puts paths into onclick handlers.
function segment(name) {
  return String(name || '').replace(/[\\/'"`<>]/g, '-').trim() || '-';
}

// A model's size is its files on disk (a file inside a ZIP is already counted in the
// ZIP), and its prints are its print history, as in the model grid's sort.
const MODEL_SIZE = '(SELECT COALESCE(SUM(file_size),0) FROM files WHERE model_id = m.id AND COALESCE(is_archive_entry,0) = 0)';
const MODEL_PRINTS = '(SELECT COUNT(*) FROM print_history WHERE model_id = m.id)';

function categorySegment(cat) {
  return cat ? segment(cat.name) : NONE;
}

function modelSegment(m) {
  return `${segment(m.name)} #${m.id}`;
}

function modelPath(m) {
  const cat = m.category_id ? get('SELECT id, name FROM categories WHERE id = ?', [m.category_id]) : null;
  return `${ROOT}/${categorySegment(cat)}/${modelSegment(m)}`;
}

function findCategoryBySegment(seg) {
  if (seg === NONE) return { none: true };
  const cats = all('SELECT id, name FROM categories');
  const hit = cats.find(c => c.name === seg) || cats.find(c => segment(c.name) === seg);
  if (!hit) throw new BrowseError(404, `Category not found: ${seg}`);
  return hit;
}

/** Splits a store path into what it points at. */
function parse(p) {
  const parts = String(p || '').replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
  if (parts[0] !== ROOT) throw new BrowseError(400, 'Not a library path');
  if (parts.length === 1) return { kind: 'root' };
  const category = findCategoryBySegment(parts[1]);
  if (parts.length === 2) return { kind: 'category', category };
  const m = /#(\d+)$/.exec(parts[2]);
  if (!m) throw new BrowseError(404, `Model not found: ${parts[2]}`);
  const model = get('SELECT * FROM models WHERE id = ? AND content_hash IS NOT NULL', [Number(m[1])]);
  if (!model) throw new BrowseError(404, `Model not found: ${parts[2]}`);
  if (parts.length === 3) return { kind: 'model', category, model };
  return { kind: 'file', category, model, fileName: parts.slice(3).join('/') };
}

// The models an account may see here: the same rule as the Models page, so a model
// only in someone else's private collection is left out (#111). Gives an extra
// " AND ..." for a query on models m, or nothing for an admin.
function viewable(user) {
  const c = viewableModelCondition(user);
  return c ? { sql: ` AND ${c.sql}`, params: c.params } : { sql: '', params: [] };
}

function categoryWhere(category) {
  return category.none ? 'category_id IS NULL' : 'category_id = ?';
}
function categoryArgs(category) {
  return category.none ? [] : [category.id];
}

/**
 * The address of a picture LayerLoft made, only when its file is there: in one of the
 * folders given (the model's own folder first), or in data/uploads. A picture whose file
 * is gone gets no address, so the Folders view draws the 3D file instead of asking for
 * a picture that isn't there.
 */
function thumbIfThere(thumbnail, bases) {
  if (!thumbnail || typeof thumbnail !== 'string') return null;
  if (/^https?:\/\//.test(thumbnail)) return thumbnail;
  for (const base of bases) {
    if (!base) continue;
    let dir = base;
    try { if (fs.statSync(dir).isFile()) dir = path.dirname(dir); } catch (e) { continue; }
    const abs = path.resolve(dir, thumbnail);
    if (!abs.startsWith(path.resolve(dir) + path.sep)) continue;
    if (fs.existsSync(abs)) return getFileUrl({ filename: thumbnail, library_path: abs });
  }
  if (thumbnail === path.basename(thumbnail) || /^thumbs\/[^/\\]+$/.test(thumbnail)) {
    if (fs.existsSync(path.join(UPLOADS_DIR, thumbnail))) return `/uploads/${thumbnail}`;
  }
  return null;
}

/**
 * A picture LayerLoft took from a 3MF, G-code or F3D file into the model's thumbs/
 * folder, made again when its file is gone, from the same file and under the same
 * name, so the record is right again and the next visit shows it straight away.
 * Only LayerLoft's own thumbs/ folder is written; the model's files are only read.
 */
function remakeThumb(thumbnail, sourceAbs) {
  if (!thumbnail || !sourceAbs || !/^thumbs\/thumb_(3mf|gcode|f3d)_[A-Za-z0-9_-]+\.png$/.test(thumbnail)) return false;
  const hashDir = store.hashDirOf(sourceAbs);
  if (!hashDir || !fs.existsSync(sourceAbs)) return false;
  const dest = path.join(hashDir, thumbnail);
  if (fs.existsSync(dest)) return true;
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'layerloft-thumb-'));
  try {
    const made = store.extractThumbnail(sourceAbs, tmp);
      if (!made) return false;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(tmp, path.basename(made)), dest);
    return true;
  } catch (e) {
      return false;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function modelThumb(m) {
  const url = thumbIfThere(m.thumbnail, [m.library_path]);
  if (url || !m.thumbnail || !m.id) return url;
  const from = get("SELECT library_path FROM files WHERE model_id = ? AND thumbnail = ? AND COALESCE(is_archive_entry,0) = 0 AND library_path IS NOT NULL AND library_path NOT LIKE '%::%' LIMIT 1", [m.id, m.thumbnail]);
  return from && remakeThumb(m.thumbnail, from.library_path) ? thumbIfThere(m.thumbnail, [m.library_path, store.hashDirOf(from.library_path)]) : null;
}

function fileThumb(f, modelBase) {
  const url = thumbIfThere(f.thumbnail, [thumbBase(f), modelBase]);
  if (url || !f.thumbnail || f.is_archive_entry || String(f.library_path || '').includes('::')) return url;
  return remakeThumb(f.thumbnail, f.library_path) ? thumbIfThere(f.thumbnail, [thumbBase(f), modelBase]) : null;
}

function categoryFolder(category, count, user) {
  const seg = category.none ? NONE : segment(category.name);
  const vis = viewable(user);
  const thumbs = all(
    `SELECT m.id, m.thumbnail, m.library_path FROM models m WHERE m.content_hash IS NOT NULL AND m.${categoryWhere(category)} AND m.thumbnail IS NOT NULL${vis.sql} ORDER BY m.updated_at DESC LIMIT 4`,
    [...categoryArgs(category), ...vis.params]
  ).map(modelThumb).filter(Boolean);
  const totals = get(
    `SELECT COALESCE(SUM(${MODEL_SIZE}),0) AS size, MAX(m.created_at) AS created_at, MAX(m.updated_at) AS updated_at, COALESCE(SUM(${MODEL_PRINTS}),0) AS print_count
     FROM models m WHERE m.content_hash IS NOT NULL AND m.${categoryWhere(category)}${vis.sql}`,
    [...categoryArgs(category), ...vis.params]
  );
  return {
    name: category.none ? NONE_NAME : category.name,
    path: `${ROOT}/${seg}`,
    itemCount: count,
    thumbnails: thumbs,
    model_id: null,
    virtual: 'category',
    size: totals.size || 0,
    created_at: totals.created_at || null,
    updated_at: totals.updated_at || null,
    print_count: totals.print_count || 0,
    creator: null
  };
}

function modelFolder(m, categoryPath) {
  const thumb = modelThumb(m);
  const count = get('SELECT COUNT(*) AS c FROM files WHERE model_id = ? AND (is_archive_entry IS NULL OR is_archive_entry = 0)', [m.id]).c;
  const totals = get(`SELECT ${MODEL_SIZE} AS size, ${MODEL_PRINTS} AS print_count FROM models m WHERE m.id = ?`, [m.id]);
  return {
    name: m.name,
    path: `${categoryPath}/${modelSegment(m)}`,
    itemCount: count,
    thumbnails: thumb ? [thumb] : [],
    model_id: m.id,
    virtual: 'model',
    // What the Folders view sorts by, the same as the model grid's sort.
    size: totals.size || 0,
    created_at: m.created_at || null,
    updated_at: m.updated_at || null,
    print_count: totals.print_count || 0,
    creator: m.creator || null
  };
}

// Where a file's thumbnail value is relative to. In the hash store a file sits in
// <hash>/files/ and its thumbnail in <hash>/thumbs/, so the value "thumbs/<name>" is
// relative to the model's hash folder, not to the file's own folder (#185).
function thumbBase(f) {
  if (!f.library_path) return null;
  return store.hashDirOf(f.library_path) || path.dirname(f.library_path);
}

function fileEntry(f, folderPath, modelBase = null) {
  let metadata = null;
  if (f.metadata) { try { metadata = JSON.parse(f.metadata); } catch (e) { /* ignore */ } }
  const ext = path.extname(f.original_name || f.filename).toLowerCase().replace('.', '');
  let size = f.file_size || 0;
  return {
    id: f.id,
    name: path.basename(f.original_name || f.filename),
    size,
    type: f.file_type === 'other' && ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext) ? 'image' : f.file_type,
    ext,
    url: getFileUrl(f),
    thumbnailUrl: fileThumb(f, modelBase),
    metadata,
    folderPath,
    model_id: f.model_id,
    created_at: f.uploaded_at || null,
    updated_at: f.uploaded_at || null,
    virtual: 'file'
  };
}

/** The categories that hold stored models, as folders. */
function categoryFolders(user) {
  const vis = viewable(user);
  const rows = all(`SELECT m.category_id, COUNT(*) AS c FROM models m WHERE m.content_hash IS NOT NULL${vis.sql} GROUP BY m.category_id`, vis.params);
  const out = [];
  for (const r of rows) {
    if (r.category_id == null) { out.push(categoryFolder({ none: true }, r.c, user)); continue; }
    const cat = get('SELECT id, name FROM categories WHERE id = ?', [r.category_id]);
    out.push(categoryFolder(cat || { none: true }, r.c, user));
  }
  // Empty categories too, so a new one made here shows up and can take models.
  for (const c of all('SELECT id, name FROM categories ORDER BY name')) {
    if (!out.some(f => f.path === `${ROOT}/${segment(c.name)}`)) out.push(categoryFolder(c, 0, user));
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function storeModelCount(user) {
  const vis = viewable(user);
  return get(`SELECT COUNT(*) AS c FROM models m WHERE m.content_hash IS NOT NULL${vis.sql}`, vis.params).c;
}

/** The root folder card that leads into the library. */
function rootFolder(user) {
  const vis = viewable(user);
  const thumbs = all(`SELECT m.thumbnail, m.library_path FROM models m WHERE m.content_hash IS NOT NULL AND m.thumbnail IS NOT NULL${vis.sql} ORDER BY m.updated_at DESC LIMIT 4`, vis.params)
    .map(modelThumb).filter(Boolean);
  return { name: ROOT_NAME, path: ROOT, itemCount: storeModelCount(user), thumbnails: thumbs, model_id: null, virtual: 'root' };
}

/** Whether the account may see this model here. */
function canSee(user, modelId) {
  const vis = viewable(user);
  return !!get(`SELECT 1 AS ok FROM models m WHERE m.id = ?${vis.sql}`, [modelId, ...vis.params]);
}

function list(p, user) {
  const target = parse(p);
  let folders = [];
  let files = [];
  let currentPath;
  let parentPath;
  if (target.kind === 'root') {
    currentPath = ROOT;
    parentPath = '';
    folders = categoryFolders(user);
  } else if (target.kind === 'category') {
    currentPath = `${ROOT}/${categorySegment(target.category.none ? null : target.category)}`;
    parentPath = ROOT;
    const vis = viewable(user);
    const models = all(`SELECT m.* FROM models m WHERE m.content_hash IS NOT NULL AND m.${categoryWhere(target.category)}${vis.sql} ORDER BY m.name COLLATE NOCASE`, [...categoryArgs(target.category), ...vis.params]);
    folders = models.map(m => modelFolder(m, currentPath));
  } else if (target.kind === 'model') {
    if (!canSee(user, target.model.id)) throw new BrowseError(403, 'Access denied to private model');
    currentPath = `${ROOT}/${categorySegment(target.category.none ? null : target.category)}/${modelSegment(target.model)}`;
    parentPath = currentPath.slice(0, currentPath.lastIndexOf('/'));
    const rows = all('SELECT * FROM files WHERE model_id = ? AND (is_archive_entry IS NULL OR is_archive_entry = 0) ORDER BY original_name', [target.model.id]);
    files = rows.map(f => fileEntry(f, currentPath, target.model.library_path));
  } else {
    throw new BrowseError(400, 'That is a file, not a folder');
  }
  return { currentPath, parentPath, folders, files, model_id: target.model ? target.model.id : null, virtual: true };
}

function tree(user) {
  return {
    name: ROOT_NAME,
    path: ROOT,
    children: categoryFolders(user).map(f => ({ name: f.name, path: f.path, children: [] }))
  };
}

/** Model ids a store path stands for: one model, or every model in a category. */
function modelIdsFor(p) {
  const target = parse(p);
  if (target.kind === 'model' || target.kind === 'file') return [target.model.id];
  if (target.kind === 'category') {
    return all(`SELECT id FROM models WHERE content_hash IS NOT NULL AND ${categoryWhere(target.category)}`, categoryArgs(target.category)).map(r => r.id);
  }
  return all('SELECT id FROM models WHERE content_hash IS NOT NULL').map(r => r.id);
}

/** Moves a model folder into a category folder: its category changes, no file moves. */
function move(source, target) {
  if (!isStorePath(source) || !isStorePath(target)) {
    throw new BrowseError(400, 'Only models in the LayerLoft library can be moved, into one of its category folders. Use Import Folder to copy models from a folder on disk.');
  }
  const src = parse(source);
  const dst = parse(target);
  if (src.kind !== 'model') {
    throw new BrowseError(400, src.kind === 'category' ? 'Categories can\'t be put inside each other.' : 'Files stay with their model. Open the model to manage its files.');
  }
  if (dst.kind !== 'category') throw new BrowseError(400, 'Drop a model onto a category folder to change its category.');
  const catId = dst.category.none ? null : dst.category.id;
  run("UPDATE models SET category_id = ?, updated_at = datetime('now') WHERE id = ?", [catId, src.model.id]);
  store.syncMetaFromDb(src.model.id);
  return { modelId: src.model.id, category: dst.category.none ? null : dst.category.name };
}

/** Makes a category, from the library root. */
function mkdir(parentPath, folderName) {
  const parent = parse(parentPath || ROOT);
  if (parent.kind !== 'root') throw new BrowseError(400, 'New folders in the library are categories, so they can only be made at the top of the library.');
  const name = String(folderName || '').trim();
  if (!name || /[\\/]/.test(name) || name.startsWith('@') || name.startsWith('.')) {
    throw new BrowseError(400, 'A category name can\'t be empty, contain / or \\, or start with @ or a dot.');
  }
  if (get('SELECT id FROM categories WHERE name = ?', [name])) throw new BrowseError(409, `A category named ${name} already exists.`);
  run('INSERT INTO categories (name) VALUES (?)', [name]);
  return { category: name };
}

/**
 * Deletes what the store paths in a selection point at. A model is removed from the
 * app together with its hash folder (the same as "delete from disk" on the model
 * page). A category is only removed when no model is left in it, so no model is ever
 * deleted by deleting its category; a category whose models are all in the same
 * selection counts as empty, because they go first.
 *
 * The whole selection is checked before anything is deleted, so one refused path
 * leaves every model, category and hash folder as it was.
 */
function removeAll(paths) {
  const plan = planRemove(paths);
  for (const target of plan.models) deleteModelInternal(target.model.id, true);
  for (const target of plan.categories) run('DELETE FROM categories WHERE id = ?', [target.category.id]);
  return { deletedModels: plan.models.length, deletedCategories: plan.categories.length };
}

/** Checks a selection for removeAll without changing anything. Throws on the first refused path. */
function planRemove(paths) {
  const models = new Map();
  const categories = new Map();
  for (const p of paths) {
    const target = parse(p);
    if (target.kind === 'model') { models.set(target.model.id, target); continue; }
    if (target.kind === 'category') {
      if (target.category.none) throw new BrowseError(400, 'This folder holds the models without a category and can\'t be deleted.');
      categories.set(target.category.id, target);
      continue;
    }
    if (target.kind === 'root') throw new BrowseError(400, 'The library itself can\'t be deleted.');
    throw new BrowseError(400, 'Files stay with their model. Open the model to delete one of its files.');
  }
  for (const target of categories.values()) {
    const ids = all('SELECT id FROM models WHERE category_id = ?', [target.category.id]).map(r => r.id);
    const n = ids.filter(id => !models.has(id)).length;
    if (n > 0) throw new BrowseError(409, `${target.category.name} still holds ${n} model${n === 1 ? '' : 's'}. Move or delete them first.`);
  }
  return { models: [...models.values()], categories: [...categories.values()] };
}

/** Deletes what one store path points at, with the same checks as removeAll. */
function remove(p) {
  return removeAll([p]);
}

/** Stored models whose name, description, category or tags match, as folders. */
function search(q, user) {
  const like = `%${String(q || '').toLowerCase()}%`;
  const vis = viewable(user);
  const rows = all(`
    SELECT m.* FROM models m
    WHERE m.content_hash IS NOT NULL AND (
      LOWER(m.name) LIKE ? OR LOWER(m.description) LIKE ?
      OR m.category_id IN (SELECT id FROM categories WHERE LOWER(name) LIKE ?)
      OR m.id IN (SELECT mt.model_id FROM model_tags mt JOIN tags t ON mt.tag_id = t.id WHERE LOWER(t.name) LIKE ?)
    )${vis.sql} ORDER BY m.name COLLATE NOCASE LIMIT 500`, [like, like, like, like, ...vis.params]);
  return rows.map(m => {
    const p = modelPath(m);
    return modelFolder(m, p.slice(0, p.lastIndexOf('/')));
  });
}

module.exports = {
  ROOT,
  NONE,
  ROOT_NAME,
  BrowseError,
  isStorePath,
  parse,
  list,
  tree,
  rootFolder,
  storeModelCount,
  modelIdsFor,
  modelPath,
  move,
  mkdir,
  remove,
  removeAll,
  search
};
