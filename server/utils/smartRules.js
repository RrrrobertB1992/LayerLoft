/**
 * Smart collections (#53): a collection that fills itself from saved rules instead
 * of models added by hand. The rules are kept as JSON in projects.smart_rules:
 *
 *   { "match": "all" | "any", "rules": [ { "field", "op", "value", "key" } ] }
 *
 * validateSmartRules() checks every rule against a fixed list of fields and
 * operators, and smartRulesCondition() turns them into one SQL condition on
 * `models m`, built from the same pieces as the Models page search
 * (utils/modelFilters.js). Values only ever go in as parameters.
 */

const { FILTERS, searchConditions, viewableModelCondition } = require('./modelFilters');

const MAX_RULES = 20;
const MAX_TEXT = 200;

function frag(sql, ...params) {
  return { sql, params };
}

// A model's size is the size of its files on disk (a file inside a ZIP is already
// counted in the ZIP), as the Models page's "Size" sort counts it.
const MODEL_SIZE_SQL = '(SELECT COALESCE(SUM(file_size),0) FROM files WHERE model_id=m.id AND COALESCE(is_archive_entry,0)=0)';
// A model's custom fields, as rows of key and value. Text that isn't JSON counts as no fields.
const CUSTOM_FIELDS_SQL = "json_each(CASE WHEN json_valid(m.custom_meta) THEN m.custom_meta ELSE '{}' END)";

const BYTES_PER_MB = 1024 * 1024;

/**
 * The fields a rule can use, each with its operators. `value` says what the value
 * must be: id (a whole number above 0), text, fileType, megabytes, days, date,
 * boolean, printer (a saved printer's id), or none (the operator takes no value).
 */
const FIELDS = {
  category: {
    is: { value: 'id', sql: v => FILTERS.categoryId(v) },
    isNot: { value: 'id', sql: v => frag('(m.category_id IS NULL OR m.category_id<>?)', v) },
    contains: { value: 'text', sql: v => FILTERS.categoryNameContains(v) },
    isEmpty: { value: 'none', sql: () => FILTERS.uncategorized() }
  },
  tag: {
    is: { value: 'id', sql: v => FILTERS.tagId(v) },
    isNot: { value: 'id', sql: v => frag('m.id NOT IN (SELECT model_id FROM model_tags WHERE tag_id=?)', v) },
    contains: { value: 'text', sql: v => FILTERS.tagNameContains(v) },
    notContains: { value: 'text', sql: v => FILTERS.tagNameNotContains(v) },
    isEmpty: { value: 'none', sql: () => FILTERS.untagged() }
  },
  creator: {
    is: { value: 'text', sql: v => frag('lower(trim(COALESCE(m.creator,\'\'))) = lower(?)', v) },
    contains: { value: 'text', sql: v => frag('m.creator LIKE ?', `%${v}%`) },
    notContains: { value: 'text', sql: v => frag('(m.creator IS NULL OR m.creator NOT LIKE ?)', `%${v}%`) },
    isEmpty: { value: 'none', sql: () => frag("COALESCE(trim(m.creator),'')=''") }
  },
  license: {
    is: { value: 'text', sql: v => frag('lower(trim(COALESCE(m.license,\'\'))) = lower(?)', v) },
    contains: { value: 'text', sql: v => FILTERS.licenseContains(v) },
    notContains: { value: 'text', sql: v => frag('(m.license IS NULL OR m.license NOT LIKE ?)', `%${v}%`) },
    isEmpty: { value: 'none', sql: () => frag("COALESCE(trim(m.license),'')=''") }
  },
  fileType: {
    is: { value: 'fileType', sql: v => FILTERS.hasFileType(v) },
    isNot: { value: 'fileType', sql: v => frag('m.id NOT IN (SELECT DISTINCT model_id FROM files WHERE file_type=?)', v) }
  },
  fileSize: {
    greaterThan: { value: 'megabytes', sql: v => frag(`${MODEL_SIZE_SQL} > ?`, Math.round(v * BYTES_PER_MB)) },
    lessThan: { value: 'megabytes', sql: v => frag(`${MODEL_SIZE_SQL} < ?`, Math.round(v * BYTES_PER_MB)) }
  },
  dateAdded: {
    inLastDays: { value: 'days', sql: v => frag("datetime(m.created_at) >= datetime('now', ?)", `-${v} days`) },
    before: { value: 'date', sql: v => frag('date(m.created_at) < date(?)', v) },
    after: { value: 'date', sql: v => frag('date(m.created_at) > date(?)', v) }
  },
  uploader: {
    is: { value: 'id', sql: v => FILTERS.uploaderId(v) },
    isNot: { value: 'id', sql: v => frag('(m.user_id IS NULL OR m.user_id<>?)', v) }
  },
  customField: {
    is: { value: 'text', key: true, sql: (v, k) => frag(`EXISTS (SELECT 1 FROM ${CUSTOM_FIELDS_SQL} cf WHERE lower(cf.key) = lower(?) AND lower(trim(CAST(cf.value AS TEXT))) = lower(?))`, k, v) },
    contains: { value: 'text', key: true, sql: (v, k) => frag(`EXISTS (SELECT 1 FROM ${CUSTOM_FIELDS_SQL} cf WHERE lower(cf.key) = lower(?) AND CAST(cf.value AS TEXT) LIKE ?)`, k, `%${v}%`) },
    isSet: { value: 'none', key: true, sql: (v, k) => frag(`EXISTS (SELECT 1 FROM ${CUSTOM_FIELDS_SQL} cf WHERE lower(cf.key) = lower(?) AND trim(COALESCE(CAST(cf.value AS TEXT),'')) <> '')`, k) },
    isNotSet: { value: 'none', key: true, sql: (v, k) => frag(`NOT EXISTS (SELECT 1 FROM ${CUSTOM_FIELDS_SQL} cf WHERE lower(cf.key) = lower(?) AND trim(COALESCE(CAST(cf.value AS TEXT),'')) <> '')`, k) }
  },
  printed: {
    is: { value: 'boolean', sql: v => (v ? FILTERS.printed() : FILTERS.notPrinted()) }
  },
  // The bed check (#59): models that fit one of the saved printers.
  fitsOn: {
    is: { value: 'printer', sql: v => FILTERS.fitsOnPrinter(v) }
  },
  // The whole text of the Models page search box, typed filters (tag:, cat:...) included,
  // read exactly as the search reads it. "Save search as smart collection" uses it.
  search: {
    matches: {
      value: 'text',
      check: (v, what) => searchConditions(v).length > 0 || refuse(`${what} has nothing to search for`),
      sql: v => {
        const parts = searchConditions(v);
        return frag(`(${parts.map(p => p.sql).join(' AND ')})`, ...parts.reduce((all, p) => all.concat(p.params), []));
      }
    }
  }
};

class SmartRulesError extends Error {}

function refuse(message) {
  throw new SmartRulesError(message);
}

function cleanText(value, what) {
  if (typeof value !== 'string' && typeof value !== 'number') refuse(`${what} needs a text value`);
  const text = String(value).trim();
  if (!text) refuse(`${what} needs a value`);
  if (text.length > MAX_TEXT) refuse(`${what} is longer than ${MAX_TEXT} characters`);
  return text;
}

function cleanValue(kind, value, what) {
  switch (kind) {
    case 'none':
      return undefined;
    case 'id': {
      const n = Number(value);
      if (!Number.isInteger(n) || n < 1) refuse(`${what} needs a choice from the list`);
      return n;
    }
    case 'text':
      return cleanText(value, what);
    case 'fileType': {
      const t = cleanText(value, what).toLowerCase().replace(/^\./, '');
      if (!/^[a-z0-9]{1,10}$/.test(t)) refuse(`${what} needs a file type such as stl or 3mf`);
      return t;
    }
    case 'megabytes': {
      const n = Number(value);
      if (value === '' || value === null || !Number.isFinite(n) || n < 0 || n > 10000000) refuse(`${what} needs a size in MB (0 or more)`);
      return n;
    }
    case 'days': {
      const n = Number(value);
      if (!Number.isInteger(n) || n < 1 || n > 36500) refuse(`${what} needs a whole number of days (1 or more)`);
      return n;
    }
    case 'date': {
      const d = typeof value === 'string' ? value.trim() : '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`))) refuse(`${what} needs a date (YYYY-MM-DD)`);
      return d;
    }
    case 'printer': {
      const id = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
      if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) refuse(`${what} needs a printer from the list`);
      return id;
    }
    case 'boolean':
      if (value === true || value === 'true') return true;
      if (value === false || value === 'false') return false;
      return refuse(`${what} needs yes or no`);
    default:
      return refuse(`${what} has an unknown value`);
  }
}

/**
 * Checks rules sent by the browser or read from the database and returns them in
 * their stored form, or throws a SmartRulesError that says what is wrong.
 * Accepts the object or its JSON text.
 */
function validateSmartRules(input) {
  let data = input;
  if (typeof data === 'string') {
    try { data = JSON.parse(data); } catch (e) { refuse('The smart collection rules are not valid'); }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) refuse('The smart collection rules are not valid');
  const match = data.match === undefined ? 'all' : data.match;
  if (match !== 'all' && match !== 'any') refuse('Match must be "all" or "any" of the rules');
  if (!Array.isArray(data.rules) || data.rules.length === 0) refuse('A smart collection needs at least one rule');
  if (data.rules.length > MAX_RULES) refuse(`A smart collection can have at most ${MAX_RULES} rules`);

  const rules = data.rules.map((rule, i) => {
    const what = `Rule ${i + 1}`;
    if (!rule || typeof rule !== 'object') refuse(`${what} is not valid`);
    const field = Object.prototype.hasOwnProperty.call(FIELDS, rule.field) ? FIELDS[rule.field] : null;
    if (!field) refuse(`${what} has an unknown field`);
    const op = Object.prototype.hasOwnProperty.call(field, rule.op) ? field[rule.op] : null;
    if (!op) refuse(`${what} has an operator its field doesn't have`);
    const out = { field: rule.field, op: rule.op };
    if (op.key) out.key = cleanText(rule.key, `${what} (custom field name)`);
    const value = cleanValue(op.value, rule.value, what);
    if (op.check) op.check(value, what);
    if (value !== undefined) out.value = value;
    return out;
  });
  return { match, rules };
}

/** The SQL condition for checked rules (from validateSmartRules), as { sql, params }. */
function smartRulesCondition(checked) {
  const parts = checked.rules.map(r => FIELDS[r.field][r.op].sql(r.value, r.key));
  const joiner = checked.match === 'any' ? ' OR ' : ' AND ';
  return frag(`(${parts.map(p => `(${p.sql})`).join(joiner)})`, ...parts.reduce((all, p) => all.concat(p.params), []));
}

/**
 * The full WHERE text for the models of a smart collection as `viewer` sees them:
 * the rules, no older versions (as on the Models page), and only models the viewer
 * may open (see viewableModelCondition). Returns { where, params }.
 */
function smartCollectionWhere(checked, viewer) {
  const parts = [FILTERS.notAVersion(), smartRulesCondition(checked)];
  const access = viewableModelCondition(viewer);
  if (access) parts.push(access);
  return {
    where: parts.map(p => p.sql).join(' AND '),
    params: parts.reduce((all, p) => all.concat(p.params), [])
  };
}

/** The stored rules of a collection row, checked, or null for a normal collection (or rules that no longer check out). */
function storedSmartRules(project) {
  if (!project || project.smart_rules == null || project.smart_rules === '') return null;
  try {
    return validateSmartRules(project.smart_rules);
  } catch (e) {
    return null;
  }
}

function isSmartCollection(project) {
  return !!(project && project.smart_rules != null && project.smart_rules !== '');
}

module.exports = {
  FIELDS,
  MAX_RULES,
  SmartRulesError,
  validateSmartRules,
  smartRulesCondition,
  smartCollectionWhere,
  storedSmartRules,
  isSmartCollection
};
