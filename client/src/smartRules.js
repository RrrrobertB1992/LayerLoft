// The rules of a smart collection (#53), as today's Collections page has them: the
// fields, their operators and the kind of value each takes. The server checks the same
// list (server/utils/smartRules.js). Each operator is [id, label, value kind].

const TEXT = [['contains', 'contains', 'text'], ['notContains', 'does not contain', 'text'], ['is', 'is', 'text'], ['isEmpty', 'is empty', 'none']];

export const SMART_FIELDS = [
  { id: 'tag', label: 'Tag', ops: [['is', 'is', 'tag'], ['isNot', 'is not', 'tag'], ['contains', 'name contains', 'text'], ['notContains', 'name does not contain', 'text'], ['isEmpty', 'has no tags', 'none']] },
  { id: 'category', label: 'Category', ops: [['is', 'is', 'category'], ['isNot', 'is not', 'category'], ['contains', 'name contains', 'text'], ['isEmpty', 'is not set', 'none']] },
  { id: 'creator', label: 'Creator', ops: TEXT },
  { id: 'license', label: 'License', ops: TEXT },
  { id: 'fileType', label: 'File type', ops: [['is', 'has a file of type', 'fileType'], ['isNot', 'has no file of type', 'fileType']] },
  { id: 'fileSize', label: 'File size', ops: [['greaterThan', 'is over (MB)', 'megabytes'], ['lessThan', 'is under (MB)', 'megabytes']] },
  { id: 'dateAdded', label: 'Date added', ops: [['inLastDays', 'is in the last (days)', 'days'], ['before', 'is before', 'date'], ['after', 'is after', 'date']] },
  { id: 'uploader', label: 'Uploader account', ops: [['is', 'is', 'user'], ['isNot', 'is not', 'user']] },
  { id: 'customField', label: 'Custom field', key: true, ops: [['contains', 'contains', 'text'], ['is', 'is', 'text'], ['isSet', 'is filled in', 'none'], ['isNotSet', 'is empty', 'none']] },
  { id: 'printed', label: 'Has a printed log', ops: [['is', 'is', 'boolean']] },
  { id: 'fitsOn', label: 'Fits on printer', ops: [['is', 'is', 'printer']] },
  { id: 'search', label: 'Search text', ops: [['matches', 'finds the model', 'text']] }
];

export const SMART_FILE_TYPES = ['stl', '3mf', 'step', 'obj', 'amf', 'gltf', 'ply', 'gcode', 'f3d', 'scad', 'zip', 'image', 'document'];

export const fieldOf = id => SMART_FIELDS.find(f => f.id === id) || SMART_FIELDS[0];
export const opOf = (field, id) => field.ops.find(o => o[0] === id) || field.ops[0];

/** A starting value for a kind of value, from the lists the page has loaded. */
export function startValue(kind, lists) {
  const first = list => (list && list.length ? String(list[0].id) : '');
  if (kind === 'tag') return first(lists.tags);
  if (kind === 'category') return first(lists.categories);
  if (kind === 'user') return first(lists.users);
  if (kind === 'fileType') return SMART_FILE_TYPES[0];
  if (kind === 'boolean') return 'true';
  if (kind === 'printer') return first(lists.printers);
  return '';
}

/** A new rule for a field, with its first operator and a starting value. */
export function newRule(fieldId, lists) {
  const field = fieldOf(fieldId || 'tag');
  const rule = { field: field.id, op: field.ops[0][0], value: startValue(field.ops[0][2], lists) };
  if (field.key) rule.key = '';
  return rule;
}

/** True while a rule still needs its value or its custom field's name. */
export function incomplete(draft) {
  return (draft.rules || []).some(r => {
    const field = SMART_FIELDS.find(f => f.id === r.field);
    const op = field && field.ops.find(o => o[0] === r.op);
    if (!op) return true;
    if (field.key && !String(r.key || '').trim()) return true;
    return op[2] !== 'none' && !String(r.value === undefined || r.value === null ? '' : r.value).trim();
  });
}

/** The rules to send to the server: operators that take no value go without one. */
export function rulesToSend(draft) {
  return {
    match: draft.match === 'any' ? 'any' : 'all',
    rules: (draft.rules || []).map(r => {
      const field = SMART_FIELDS.find(f => f.id === r.field);
      const op = field && field.ops.find(o => o[0] === r.op);
      const out = { field: r.field, op: r.op };
      if (field && field.key) out.key = r.key || '';
      if (!op || op[2] !== 'none') out.value = r.value;
      return out;
    })
  };
}

/** The rules as one line, as on today's collection page: "All of: Tag is pla; …". */
export function rulesSummary(smart, lists) {
  if (!smart || !Array.isArray(smart.rules)) return '';
  const nameOf = (list, id, prop) => {
    const item = (list || []).find(x => String(x.id) === String(id));
    return item ? item[prop] : '(deleted)';
  };
  const parts = smart.rules.map(r => {
    const field = SMART_FIELDS.find(f => f.id === r.field);
    if (!field) return '';
    const op = field.ops.find(o => o[0] === r.op) || ['', r.op, 'text'];
    let value = r.value;
    if (op[2] === 'tag') value = nameOf(lists.tags, r.value, 'name');
    else if (op[2] === 'category') value = nameOf(lists.categories, r.value, 'name');
    else if (op[2] === 'user') {
      const name = nameOf(lists.users, r.value, 'username');
      value = name === '(deleted)' && !lists.allUsers ? `account #${r.value}` : name;
    } else if (op[2] === 'boolean') value = r.value === true || r.value === 'true' ? 'yes' : 'no';
    else if (op[2] === 'printer') value = nameOf(lists.printers, r.value, 'name').replace('(deleted)', '(removed printer)');
    else if (op[2] === 'fileType') value = String(value || '').toUpperCase();
    const label = field.key ? `${field.label} "${r.key}"` : field.label;
    return `${label} ${op[1]}${op[2] === 'none' ? '' : ` ${value}`}`;
  }).filter(Boolean);
  return `${smart.match === 'any' ? 'Any' : 'All'} of: ${parts.join('; ')}`;
}

/**
 * The Models page's search and filters (its address), as the rules of a smart
 * collection, so the collection finds the same models the search does (Save search).
 */
export function rulesFromModelsQuery(q) {
  const rules = [];
  const val = k => String(q[k] || '').trim();
  if (val('search')) rules.push({ field: 'search', op: 'matches', value: val('search') });
  if (val('category')) rules.push(val('category') === 'uncategorized' ? { field: 'category', op: 'isEmpty' } : { field: 'category', op: 'is', value: val('category') });
  if (val('tag')) rules.push(val('tag') === 'untagged' ? { field: 'tag', op: 'isEmpty' } : { field: 'tag', op: 'is', value: val('tag') });
  if (val('format')) rules.push({ field: 'fileType', op: 'is', value: val('format') });
  if (val('user')) rules.push({ field: 'uploader', op: 'is', value: val('user') });
  if (val('printed') === 'true' || val('printed') === 'false') rules.push({ field: 'printed', op: 'is', value: val('printed') });
  if (val('fits')) rules.push({ field: 'fitsOn', op: 'is', value: val('fits') });
  return rules;
}

/** The lists the rule boxes pick from: tags, categories, accounts and printers. */
export async function loadRuleLists(api, me) {
  const [tags, categories, users, printers] = await Promise.all([
    api('/api/tags').catch(() => []),
    api('/api/categories').catch(() => []),
    api('/api/users').catch(() => null),
    api('/api/printers').catch(() => [])
  ]);
  const allUsers = Array.isArray(users) && users.length > 0;
  return {
    tags: Array.isArray(tags) ? tags : [],
    categories: Array.isArray(categories) ? categories : [],
    // Only admins get the list of accounts; anyone else can pick their own.
    users: allUsers ? users : (me ? [me] : []),
    allUsers,
    printers: (Array.isArray(printers) ? printers : []).filter(p => p && p.id != null)
  };
}
