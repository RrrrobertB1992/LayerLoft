// Account roles and what each may do. Every check in LayerLoft asks for a named
// permission ("may this account upload?"), not for a role by name.
//
// The Owner is the first account: it has every permission, can't be deleted and its
// role can't be changed. Two things only the Owner may do, whatever any role says:
// showing saved keys and resetting LayerLoft to stock (isOwner below). Accounts made
// before 4.2.5 may have the role 'user', which works like 'uploader'. Before 4.5.x the
// Owner was called the master admin: the account with ID 1 and the role 'admin'
// (database.js moves it over).
//
// The other roles are kept in the setting 'roles_list' (Settings > Users & Roles,
// Owner only). Admin, Uploader and Viewer are always there: their permissions and
// description can change but they can't be renamed or deleted, because new accounts
// start as Uploaders and an account whose role is deleted becomes a Viewer. Any other
// role can be added, changed and deleted. With no saved list, the roles are as they
// came (ROLE_PERMISSIONS).
const OWNER = 'owner';

/**
 * Every permission, in the order a page shows them. `key` is what the checks ask for;
 * `label` and `description` are for people. public/js/components.js keeps a copy
 * (UI.PERMISSIONS and UI.ROLE_PERMISSIONS), and a test checks that the two agree.
 */
const PERMISSIONS = [
  { key: 'upload', group: 'Models', label: 'Add models', description: 'Upload files, import them and use Add from link' },
  { key: 'editOwnModels', group: 'Models', label: 'Change their own models', description: 'Edit the models their account added: details, files, pictures, sizes, print log, share links and tag suggestions' },
  { key: 'deleteOwnModels', group: 'Models', label: 'Delete their own models', description: 'Delete the models their account added' },
  { key: 'editAnyModel', group: 'Models', label: 'Change any model', description: 'Edit every model, also ones other accounts added and ones with no owner' },
  { key: 'deleteAnyModel', group: 'Models', label: 'Delete any model', description: 'Delete every model, also ones other accounts added and ones with no owner' },
  { key: 'changeModelOwner', group: 'Models', label: 'Change a model\'s owner', description: 'Hand a model to another account with Change Owner' },
  { key: 'createCollections', group: 'Collections', label: 'Make collections', description: 'Make collections and smart collections, and change their own' },
  { key: 'manageAllCollections', group: 'Collections', label: 'Manage every collection', description: 'See and change every collection, private ones too, and open the models in them' },
  { key: 'addOwnPrinters', group: 'Printers', label: 'Add their own printers', description: 'Add, change and remove printers that only their account sees and uses, for the bed check and for sending files' },
  { key: 'sendToPrinter', group: 'Printers', label: 'Send files to a printer', description: 'Send a file to one of their own printers that has a Moonraker address' },
  { key: 'importFolder', group: 'Library', label: 'Import from a folder', description: 'Import Folder, and copying an old library folder into the store' },
  { key: 'organizeLibrary', group: 'Library', label: 'Organize the library', description: 'New folders, moves and bulk changes in the Folders view, sorting, Check Library and finding duplicates' },
  { key: 'manageTaxonomy', group: 'Library', label: 'Manage categories, tags and materials', description: 'Add, rename, recolor and delete them' },
  { key: 'addOwnKeys', group: 'Settings', label: 'Add their own AI and site keys', description: 'Set up AI providers with their own API keys for tag suggestions, and their own Thingiverse token for Add from link, that only their account uses' },
  { key: 'manageSettings', group: 'Settings', label: 'Change settings', description: 'User Interface, 3D Printers, AI, Model Sites, MCP Server, SMTP & Mail, System & Storage and Security' },
  { key: 'manageBackups', group: 'Settings', label: 'Backups and restore', description: 'Make, download, restore and delete backups, and export or import the info' },
  { key: 'viewLogs', group: 'Settings', label: 'Read the logs', description: 'Read and clear the system event logs' },
  { key: 'manageUsers', group: 'Settings', label: 'Manage accounts', description: 'Invite accounts, change their roles and delete them' }
];
const PERMISSION_KEYS = PERMISSIONS.map(p => p.key);

/**
 * Permissions about the account's own things only (#67), which change nothing that
 * anyone else sees. A role with only these still only looks at the library, and
 * giving one is no say over other accounts.
 */
const PERSONAL_PERMISSIONS = ['addOwnPrinters', 'addOwnKeys'];

const UPLOADER_PERMISSIONS = ['upload', 'editOwnModels', 'deleteOwnModels', 'createCollections', 'addOwnPrinters', 'sendToPrinter', 'addOwnKeys'];
// Every role may add printers of its own by default, and uploaders and up their own
// AI and site keys (the Owner's choices, #67).
const VIEWER_PERMISSIONS = ['addOwnPrinters'];

/** What each built-in role may do. The Owner always has every permission. */
const ROLE_PERMISSIONS = {
  [OWNER]: PERMISSION_KEYS,
  admin: PERMISSION_KEYS,
  uploader: UPLOADER_PERMISSIONS,
  user: UPLOADER_PERMISSIONS,
  viewer: VIEWER_PERMISSIONS
};

const ROLES_SETTING = 'roles_list';
const NEW_ACCOUNT_ROLE = 'uploader';
const FALLBACK_ROLE = 'viewer';
const ROLE_NAME_MAX = 40;
const ROLE_DESCRIPTION_MAX = 200;

/** The built-in roles as they came. */
const BUILT_IN_ROLES = [
  { id: 'admin', name: 'Admin', description: 'Everything, including Settings and other accounts, except what only the Owner can do', permissions: PERMISSION_KEYS },
  { id: 'uploader', name: 'Uploader', description: 'Adds models and changes the ones their account added', permissions: UPLOADER_PERMISSIONS },
  { id: 'viewer', name: 'Viewer', description: 'Looks at and downloads models, and can add their own printers', permissions: VIEWER_PERMISSIONS }
];
const BUILT_IN_IDS = BUILT_IN_ROLES.map(r => r.id);
/** Role ids a new role can never take. */
const RESERVED_IDS = [OWNER, 'user', ...BUILT_IN_IDS];

const cleanPermissions = list => PERMISSION_KEYS.filter(k => Array.isArray(list) && list.includes(k));

/** The saved list, or null when there is none (or the database isn't open yet). */
function savedRoleList() {
  try {
    const row = require('../database').get('SELECT value FROM system_settings WHERE key = ?', [ROLES_SETTING]);
    if (!row || !row.value) return null;
    const list = JSON.parse(row.value);
    return Array.isArray(list) ? list : null;
  } catch (e) {
    return null;
  }
}

/**
 * Every role but the Owner, in order: Admin, Uploader, Viewer, then the added ones by
 * name. Each is { id, name, description, permissions, builtIn }.
 */
function listRoles() {
  const saved = savedRoleList() || [];
  const savedById = new Map(saved.filter(r => r && typeof r.id === 'string').map(r => [r.id, r]));
  const builtIns = BUILT_IN_ROLES.map(r => {
    const s = savedById.get(r.id);
    return {
      id: r.id,
      name: r.name,
      description: s && typeof s.description === 'string' ? s.description : r.description,
      permissions: s ? cleanPermissions(s.permissions) : [...r.permissions],
      builtIn: true
    };
  });
  const added = saved
    .filter(r => r && typeof r.id === 'string' && !RESERVED_IDS.includes(r.id) && typeof r.name === 'string' && r.name.trim())
    .map(r => ({ id: r.id, name: r.name.trim(), description: typeof r.description === 'string' ? r.description : '', permissions: cleanPermissions(r.permissions), builtIn: false }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  return [...builtIns, ...added];
}

/** One role by id ('user' is the Uploader), or null. Never the Owner. */
function findRole(id) {
  const wanted = id === 'user' ? 'uploader' : id;
  return listRoles().find(r => r.id === wanted) || null;
}

function saveRoleList(list) {
  const value = JSON.stringify(list.map(r => ({ id: r.id, name: r.name, description: r.description, permissions: r.permissions })));
  require('../database').run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [ROLES_SETTING, value]);
}

/** Thrown for a role change that isn't allowed; `status` is the HTTP status to answer. */
class RoleError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

function checkRoleFields({ name, description, permissions }, { list, id = null }) {
  const out = {};
  if (name !== undefined) {
    const clean = String(name).replace(/\s+/g, ' ').trim();
    if (!clean) throw new RoleError('Give the role a name');
    if (clean.length > ROLE_NAME_MAX) throw new RoleError(`A role's name can be at most ${ROLE_NAME_MAX} characters`);
    if (clean.toLowerCase() === 'owner') throw new RoleError('Owner is taken: there is only one Owner');
    const clash = list.find(r => r.id !== id && r.name.toLowerCase() === clean.toLowerCase());
    if (clash) throw new RoleError(`There is already a role called ${clash.name}`);
    out.name = clean;
  }
  if (description !== undefined) {
    const clean = String(description || '').replace(/\s+/g, ' ').trim();
    if (clean.length > ROLE_DESCRIPTION_MAX) throw new RoleError(`A role's description can be at most ${ROLE_DESCRIPTION_MAX} characters`);
    out.description = clean;
  }
  if (permissions !== undefined) {
    if (!Array.isArray(permissions)) throw new RoleError('Permissions must be a list');
    const unknown = permissions.filter(p => !PERMISSION_KEYS.includes(p));
    if (unknown.length) throw new RoleError(`Unknown permission: ${unknown.map(String).join(', ')}`);
    out.permissions = cleanPermissions(permissions);
  }
  return out;
}

/** A role id made from its name: lower case letters, digits and dashes, never a reserved one. */
function roleIdFor(name, list) {
  const base = String(name).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'role';
  const taken = new Set([...RESERVED_IDS, ...list.map(r => r.id)]);
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/** Add a role. Returns it. */
function addRole(fields) {
  const list = listRoles();
  const clean = checkRoleFields({ description: '', permissions: [], ...fields }, { list });
  if (clean.name === undefined) throw new RoleError('Give the role a name');
  const role = { id: roleIdFor(clean.name, list), name: clean.name, description: clean.description, permissions: clean.permissions, builtIn: false };
  saveRoleList([...list, role]);
  return role;
}

/** Change a role's name (not a built-in's), description or permissions. Returns it. */
function updateRole(id, fields) {
  if (id === OWNER) throw new RoleError('The Owner always has every permission and can\'t be changed');
  const list = listRoles();
  const role = list.find(r => r.id === id);
  if (!role) throw new RoleError('That role no longer exists', 404);
  const clean = checkRoleFields(fields, { list, id });
  if (role.builtIn && clean.name !== undefined && clean.name !== role.name) throw new RoleError(`${role.name} is built in, so its name can't change`);
  Object.assign(role, clean, { name: role.builtIn ? role.name : (clean.name ?? role.name) });
  saveRoleList(list);
  return role;
}

/** Delete an added role. Its accounts become Viewers. Returns how many moved. */
function deleteRole(id) {
  if (id === OWNER) throw new RoleError('The Owner role can\'t be deleted');
  const list = listRoles();
  const role = list.find(r => r.id === id);
  if (!role) throw new RoleError('That role no longer exists', 404);
  if (role.builtIn) throw new RoleError(`${role.name} is built in and can't be deleted`);
  const db = require('../database');
  const moved = (db.get('SELECT COUNT(*) AS n FROM users WHERE role = ?', [id]) || {}).n || 0;
  db.run('UPDATE users SET role = ? WHERE role = ?', [FALLBACK_ROLE, id]);
  saveRoleList(list.filter(r => r.id !== id));
  return Number(moved);
}

/** Put a built-in role back as it came. Returns it. */
function resetBuiltInRole(id) {
  const stock = BUILT_IN_ROLES.find(r => r.id === id);
  if (!stock) throw new RoleError('Only Admin, Uploader and Viewer can be put back as they came');
  return updateRole(id, { description: stock.description, permissions: stock.permissions });
}

/** The permissions a role has: every one for the Owner, none for a role nobody knows. */
function permissionsForRole(role) {
  if (role === OWNER) return [...PERMISSION_KEYS];
  const found = findRole(role);
  return found ? [...found.permissions] : [];
}

/** The name people see for a role ('Owner', 'Admin', an added role's name). */
function roleName(role) {
  if (role === OWNER) return 'Owner';
  const found = findRole(role);
  return found ? found.name : String(role || '');
}

/** Is it a role an account can be given (any role but the Owner)? */
const isAssignableRole = role => role !== OWNER && role !== 'user' && !!findRole(role);

/**
 * May `actor` give `role` to someone? The Owner may give any role. Anyone else with
 * "Manage accounts" may give only a role that has nothing they don't have
 * themselves, so nobody can hand out (or take) more than they have.
 */
function mayGiveRole(actor, role) {
  if (!actor || !isAssignableRole(role)) return false;
  if (actor.role === OWNER) return true;
  if (!can(actor, 'manageUsers')) return false;
  const mine = permissionsOf(actor);
  // A personal permission (like adding your own printers) gives no say over anyone else.
  return permissionsForRole(role).every(p => mine.includes(p) || PERSONAL_PERMISSIONS.includes(p));
}

/** The permissions an account has, as a list of keys (none for a guest). */
function permissionsOf(user) {
  return user ? permissionsForRole(user.role) : [];
}

/** May this account do it? `permission` is a key from PERMISSIONS. */
function can(user, permission) {
  if (!PERMISSION_KEYS.includes(permission)) throw new Error(`Unknown permission "${permission}"`);
  if (!user) return false;
  if (user.role === OWNER) return true;
  return permissionsForRole(user.role).includes(permission);
}

/** May this account change some models: its own, or any? */
function canEditSomeModels(user) {
  return can(user, 'editOwnModels') || can(user, 'editAnyModel');
}

/** May this account delete some models: its own, or any? */
function canDeleteSomeModels(user) {
  return can(user, 'deleteOwnModels') || can(user, 'deleteAnyModel');
}

/**
 * May this account change a collection: rename it, set who sees it, delete it or
 * change which models are in it? Every collection with "Manage every collection",
 * its own with "Make collections".
 */
function mayChangeCollection(user, collection) {
  if (!user || !collection) return false;
  if (can(user, 'manageAllCollections')) return true;
  return can(user, 'createCollections') && collection.user_id != null && Number(collection.user_id) === Number(user.id);
}

/** May this account change anything in the library? A role with no permissions (or only personal ones) only looks. */
function canChangeAnything(user) {
  return permissionsOf(user).some(p => !PERSONAL_PERMISSIONS.includes(p));
}

/** The permissions that a Settings tab is for: an account with one of them may open Settings. */
const SETTINGS_PERMISSIONS = ['manageTaxonomy', 'manageSettings', 'manageBackups', 'viewLogs', 'manageUsers', 'organizeLibrary'];
function canOpenSettings(user) {
  return SETTINGS_PERMISSIONS.some(p => can(user, p));
}

/** The Owner: the first account, with no limits. */
const isOwner = user => !!user && user.role === OWNER;

module.exports = {
  OWNER,
  NEW_ACCOUNT_ROLE,
  FALLBACK_ROLE,
  BUILT_IN_ROLES,
  RoleError,
  listRoles,
  findRole,
  addRole,
  updateRole,
  deleteRole,
  resetBuiltInRole,
  roleName,
  isAssignableRole,
  mayGiveRole,
  PERMISSIONS,
  PERMISSION_KEYS,
  PERSONAL_PERMISSIONS,
  ROLE_PERMISSIONS,
  SETTINGS_PERMISSIONS,
  permissionsForRole,
  permissionsOf,
  can,
  canEditSomeModels,
  canDeleteSomeModels,
  mayChangeCollection,
  canChangeAnything,
  canOpenSettings,
  isOwner
};
