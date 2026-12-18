// Account roles and what each may do. Every check in LayerLoft asks for a named
// permission ("may this account upload?"), not for a role by name, and the table
// below says which permissions each role has.
//
// The Owner is the first account: it has every permission, can't be deleted and its
// role can't be changed. Two things only the Owner may do, whatever any table says:
// showing saved keys and resetting LayerLoft to stock (isOwner below). Accounts made
// before 4.2.5 may have the role 'user', which works like 'uploader'. Before 4.5.x the
// Owner was called the master admin: the account with ID 1 and the role 'admin'
// (database.js moves it over).
const OWNER = 'owner';
const ROLES_AN_ADMIN_CAN_GIVE = ['admin', 'uploader', 'viewer'];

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
  { key: 'sendToPrinter', group: 'Printers', label: 'Send files to a printer', description: 'Send a file to a printer that has a Moonraker address' },
  { key: 'importFolder', group: 'Library', label: 'Import from a folder', description: 'Import Folder, and copying an old library folder into the store' },
  { key: 'organizeLibrary', group: 'Library', label: 'Organize the library', description: 'New folders, moves and bulk changes in the Folders view, sorting, Check Library and finding duplicates' },
  { key: 'manageTaxonomy', group: 'Library', label: 'Manage categories, tags and materials', description: 'Add, rename, recolor and delete them' },
  { key: 'manageSettings', group: 'Settings', label: 'Change settings', description: 'User Interface, 3D Printers, AI, Model Sites, MCP Server, SMTP & Mail, System & Storage and Security' },
  { key: 'manageBackups', group: 'Settings', label: 'Backups and restore', description: 'Make, download, restore and delete backups, and export or import the info' },
  { key: 'viewLogs', group: 'Settings', label: 'Read the logs', description: 'Read and clear the system event logs' },
  { key: 'manageUsers', group: 'Settings', label: 'Manage accounts', description: 'Invite accounts, change their roles and delete them' }
];
const PERMISSION_KEYS = PERMISSIONS.map(p => p.key);

const UPLOADER_PERMISSIONS = ['upload', 'editOwnModels', 'deleteOwnModels', 'createCollections', 'sendToPrinter'];

/** What each built-in role may do. The Owner always has every permission. */
const ROLE_PERMISSIONS = {
  [OWNER]: PERMISSION_KEYS,
  admin: PERMISSION_KEYS,
  uploader: UPLOADER_PERMISSIONS,
  user: UPLOADER_PERMISSIONS,
  viewer: []
};

/** The permissions a role has: every one for the Owner, none for a role nobody knows. */
function permissionsForRole(role) {
  if (role === OWNER) return [...PERMISSION_KEYS];
  return [...(ROLE_PERMISSIONS[role] || [])];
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

/** May this account change anything at all? A role with no permissions only looks. */
function canChangeAnything(user) {
  return permissionsOf(user).length > 0;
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
  ROLES_AN_ADMIN_CAN_GIVE,
  PERMISSIONS,
  PERMISSION_KEYS,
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
