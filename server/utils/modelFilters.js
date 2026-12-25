/**
 * The filters of the model list (GET /api/models), as SQL conditions on `models m`.
 *
 * Smart collections (#53) build their rules from the same pieces, so a smart
 * collection finds exactly the models the matching search finds. Every value goes
 * in as a parameter; the SQL text itself never holds anything a user typed.
 *
 * Each piece returns { sql, params }.
 */

function frag(sql, ...params) {
  return { sql, params };
}

// The search box's typed filters: tag:, -tag:, cat:, format:, user:, creator:, license:
// A new RegExp is made per call, because a global RegExp keeps its position.
const SEARCH_TOKEN_SOURCE = '(?:^|\\s)([-+]?[a-zA-Z_]+):(?:"([^"]+)"|\'([^\']+)\'|(\\S+))';

// The bed check (#59): a 3D file's measured size is in its metadata as
// size: { x, y, z, largest: { x, y, z } } (see public/js/bed-check.js, which the
// model page uses). These SQL pieces decide exactly as BedCheck.modelFit does.
const { can } = require('./roles');
const BedCheck = require('../../public/js/bed-check.js');
const BED_SLACK = 0.01;
const SIZED_TYPES_SQL = BedCheck.SIZED_TYPES.map(t => `'${t}'`).join(',');

/** One saved box (at '$.size' or '$.size.largest' of f.metadata) fits a bed, turned either way. */
function boxFitsSql(at) {
  const v = axis => `json_extract(CASE WHEN json_valid(f.metadata) THEN f.metadata ELSE '{}' END, '${at}.${axis}')`;
  const good = axis => `(typeof(${v(axis)}) IN ('integer','real') AND ${v(axis)} > 0)`;
  return `(${good('x')} AND ${good('y')} AND ${good('z')} AND ${v('z')} <= ?
    AND ((${v('x')} <= ? AND ${v('y')} <= ?) OR (${v('y')} <= ? AND ${v('x')} <= ?)))`;
}

/**
 * The bed of a saved printer by its id, as { x, y, z }, or null. Printers belong to
 * one account each (#67); a printer's id is unique and its bed size isn't private,
 * so a smart collection's rule still works for the people it is shared with.
 */
function printerBed(printerId) {
  try {
    const printers = require('./userSettings').everyonesPrinters();
    return BedCheck.bedOf(printers.find(p => p && String(p.id) === String(printerId)));
  } catch (e) {
    return null;
  }
}

/**
 * Models that fit a bed { x, y, z }: they have at least one 3D file (STL, 3MF, OBJ,
 * STEP), and every one of them is measured and fits, the whole plate or, for a file
 * with several objects, its largest object (printed in batches). A model with a file
 * not measured yet isn't counted, as the model page shows it as not checked yet.
 */
function fitsOnBed(bed) {
  const box = at => {
    const p = [bed.z + BED_SLACK, bed.x + BED_SLACK, bed.y + BED_SLACK, bed.x + BED_SLACK, bed.y + BED_SLACK];
    return { sql: boxFitsSql(at), params: p };
  };
  const whole = box('$.size');
  const largest = box('$.size.largest');
  return frag(`(EXISTS (SELECT 1 FROM files f WHERE f.model_id = m.id AND lower(f.file_type) IN (${SIZED_TYPES_SQL}))
    AND NOT EXISTS (SELECT 1 FROM files f WHERE f.model_id = m.id AND lower(f.file_type) IN (${SIZED_TYPES_SQL})
      AND NOT (${whole.sql} OR ${largest.sql})))`, ...whole.params, ...largest.params);
}

const FILTERS = {
  notAVersion: () => frag('m.parent_id IS NULL'),

  // Typed filters in the search box. These match names with LIKE, as the search does.
  tagNameContains: t => frag('m.id IN (SELECT mt.model_id FROM model_tags mt JOIN tags t ON mt.tag_id = t.id WHERE t.name LIKE ?)', `%${t}%`),
  tagNameNotContains: t => frag('m.id NOT IN (SELECT mt.model_id FROM model_tags mt JOIN tags t ON mt.tag_id = t.id WHERE t.name LIKE ?)', `%${t}%`),
  categoryNameContains: c => frag('m.category_id IN (SELECT id FROM categories WHERE name LIKE ?)', `%${c}%`),
  hasFileTypeToken: f => frag('m.id IN (SELECT DISTINCT model_id FROM files WHERE file_type = ?)', f),
  uploaderNameContains: u => frag('m.user_id IN (SELECT id FROM users WHERE username LIKE ?)', `%${u}%`),
  // creator: is the model's own Creator field, and still finds the uploader as it used to.
  creatorOrUploaderContains: c => frag('(m.creator LIKE ? OR m.user_id IN (SELECT id FROM users WHERE username LIKE ?))', `%${c}%`, `%${c}%`),
  licenseContains: l => frag('m.license LIKE ?', `%${l}%`),
  freeText: text => {
    const s = `%${text}%`;
    return frag(`(
          m.name LIKE ?
          OR m.description LIKE ?
          OR m.creator LIKE ?
          OR m.license LIKE ?
          OR m.category_id IN (SELECT id FROM categories WHERE name LIKE ?)
          OR m.id IN (SELECT mt.model_id FROM model_tags mt JOIN tags t ON mt.tag_id = t.id WHERE t.name LIKE ?)
          OR m.id IN (SELECT pm.model_id FROM project_models pm JOIN projects p ON pm.project_id = p.id WHERE p.name LIKE ?)
        )`, s, s, s, s, s, s, s);
  },

  // The drop-downs and buttons beside the search box.
  uncategorized: () => frag('m.category_id IS NULL'),
  categoryId: id => frag('m.category_id=?', Number(id)),
  untagged: () => frag('m.id NOT IN (SELECT model_id FROM model_tags)'),
  tagId: id => frag('m.id IN (SELECT model_id FROM model_tags WHERE tag_id=?)', Number(id)),
  hasFileType: f => frag('m.id IN (SELECT DISTINCT model_id FROM files WHERE file_type=?)', f.toLowerCase()),
  uploaderId: id => frag('m.user_id=?', Number(id)),
  printed: () => frag('m.id IN (SELECT DISTINCT model_id FROM print_history)'),
  notPrinted: () => frag('m.id NOT IN (SELECT DISTINCT model_id FROM print_history)'),
  inCollection: id => frag('m.id IN (SELECT model_id FROM project_models WHERE project_id=?)', Number(id)),
  // The bed check (#59): models that fit a saved printer. A printer with no bed size,
  // or one that was removed, matches no model.
  fitsOnPrinter: id => {
    const bed = printerBed(id);
    return bed ? fitsOnBed(bed) : frag('0');
  }
};

/** The conditions of a search-box text: its typed filters, then the free text left over. */
function searchConditions(search) {
  const out = [];
  if (!search) return out;
  const tokenRegex = new RegExp(SEARCH_TOKEN_SOURCE, 'g');
  let match;
  const includeTags = [];
  const excludeTags = [];
  const searchCats = [];
  const searchFormats = [];
  const searchUsers = [];
  const searchCreators = [];
  const searchLicenses = [];

  while ((match = tokenRegex.exec(search)) !== null) {
    const key = match[1].toLowerCase();
    const val = (match[2] !== undefined ? match[2] : match[3] !== undefined ? match[3] : match[4] || '').trim();
    if (!val) continue;

    if (key === 'tag') {
      includeTags.push(val);
    } else if (key === '-tag' || key === '!tag') {
      excludeTags.push(val);
    } else if (key === 'cat' || key === 'category') {
      searchCats.push(val);
    } else if (key === 'format' || key === 'ext') {
      // .glb files are type gltf and .stp files are type step, so ext:glb finds them too.
      const ext = val.toLowerCase().replace(/^\./, '');
      searchFormats.push({ glb: 'gltf', stp: 'step', bgcode: 'gcode' }[ext] || ext);
    } else if (key === 'user' || key === 'uploader') {
      searchUsers.push(val);
    } else if (key === 'creator' || key === 'author' || key === 'designer') {
      searchCreators.push(val);
    } else if (key === 'license' || key === 'licence') {
      searchLicenses.push(val);
    }
  }

  includeTags.forEach(t => out.push(FILTERS.tagNameContains(t)));
  excludeTags.forEach(t => out.push(FILTERS.tagNameNotContains(t)));
  searchCats.forEach(c => out.push(FILTERS.categoryNameContains(c)));
  searchFormats.forEach(f => out.push(FILTERS.hasFileTypeToken(f)));
  searchUsers.forEach(u => out.push(FILTERS.uploaderNameContains(u)));
  searchCreators.forEach(c => out.push(FILTERS.creatorOrUploaderContains(c)));
  searchLicenses.forEach(l => out.push(FILTERS.licenseContains(l)));

  const freeText = search.replace(new RegExp(SEARCH_TOKEN_SOURCE, 'g'), ' ').replace(/\s+/g, ' ').trim();
  if (freeText) out.push(FILTERS.freeText(freeText));
  return out;
}

/**
 * The WHERE conditions of GET /api/models for its query string (search, category,
 * tag, format, user, printed, project_id, fits). Returns { conds, params }.
 */
function modelListConditions(query = {}) {
  const { search, category, tag, format, user, printed, project_id, fits } = query;
  const parts = [];

  // Versions are left out of the main list.
  if (!project_id) parts.push(FILTERS.notAVersion());
  if (search) parts.push(...searchConditions(search));
  if (category) {
    parts.push(category === 'uncategorized' || category === 'none' ? FILTERS.uncategorized() : FILTERS.categoryId(category));
  }
  if (tag) {
    parts.push(tag === 'untagged' || tag === 'none' ? FILTERS.untagged() : FILTERS.tagId(tag));
  }
  if (format && format !== 'all') parts.push(FILTERS.hasFileType(format));
  if (user) parts.push(FILTERS.uploaderId(user));
  if (printed === 'true') parts.push(FILTERS.printed());
  else if (printed === 'false') parts.push(FILTERS.notPrinted());
  if (project_id) parts.push(FILTERS.inCollection(project_id));
  if (fits) parts.push(FILTERS.fitsOnPrinter(String(fits)));

  return {
    conds: parts.map(p => p.sql),
    params: parts.reduce((all, p) => all.concat(p.params), [])
  };
}

/**
 * Who may open a model that is in collections (GET /api/models/:id): a model that is
 * only in private collections opens for accounts that may manage every collection
 * (admins), the owner of one of those collections
 * and the model's owner. This is that rule as a condition on `models m`, or null when
 * the viewer may open every model ("Manage every collection").
 */
function viewableModelCondition(user) {
  if (user && can(user, 'manageAllCollections')) return null;
  const inPrivate = "EXISTS (SELECT 1 FROM project_models vpm JOIN projects vp ON vp.id = vpm.project_id WHERE vpm.model_id = m.id AND vp.visibility = 'private')";
  const inPublic = "EXISTS (SELECT 1 FROM project_models vpm JOIN projects vp ON vp.id = vpm.project_id WHERE vpm.model_id = m.id AND vp.visibility = 'public')";
  if (!user) return frag(`(NOT ${inPrivate} OR ${inPublic})`);
  const ownsPrivate = "EXISTS (SELECT 1 FROM project_models vpm JOIN projects vp ON vp.id = vpm.project_id WHERE vpm.model_id = m.id AND vp.visibility = 'private' AND vp.user_id = ?)";
  return frag(`(NOT ${inPrivate} OR ${inPublic} OR m.user_id = ? OR ${ownsPrivate})`, user.id, user.id);
}

module.exports = { FILTERS, searchConditions, modelListConditions, viewableModelCondition, fitsOnBed };
