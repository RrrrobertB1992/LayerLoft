// Account roles. The Owner is the first account: it can do everything with no
// limits, can't be deleted and its role can't be changed. An Admin can do everything
// an Owner can except showing saved keys, resetting LayerLoft to stock and changing
// or deleting the Owner. Uploaders add models and change the ones their account
// added; viewers look and download. Accounts made before 4.2.5 may have the role
// 'user', which works like 'uploader'. Before 4.5.x the Owner was called the master
// admin: the account with ID 1 and the role 'admin' (database.js moves it over).
const OWNER = 'owner';
const ROLES_AN_ADMIN_CAN_GIVE = ['admin', 'uploader', 'viewer'];

/** The Owner: the first account, with no limits. */
const isOwner = user => !!user && user.role === OWNER;

/** An Admin or the Owner: may open Settings and change anyone's models. */
const isAdmin = user => !!user && (user.role === 'admin' || user.role === OWNER);

/** May add models: the Owner, Admins and Uploaders (and the old 'user' role). */
const canUpload = user => !!user && (isAdmin(user) || user.role === 'uploader' || user.role === 'user');

module.exports = { OWNER, ROLES_AN_ADMIN_CAN_GIVE, isOwner, isAdmin, canUpload };
