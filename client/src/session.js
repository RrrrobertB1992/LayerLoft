// Who is logged in, their look, and the categories and collections the sidebar lists.
// Loaded once when LayerLoft opens; pages can call loadSession() again after a change.
import { reactive } from 'vue';
import { api } from './api.js';
import { applyLook } from './look.js';

export const session = reactive({
  loaded: false,
  user: null,
  look: {},
  // The site's public settings (/api/system/public-config): whether guests may look,
  // whether anyone may register, single sign-on.
  config: {},
  categories: [],
  collections: []
});

let loading = null;

export function loadSession() {
  loading = (async () => {
    const [user, categories, look, config] = await Promise.all([
      api('/api/auth/me').catch(() => null),
      api('/api/categories').catch(() => []),
      api('/api/me/look').catch(() => null),
      api('/api/system/public-config').catch(() => null)
    ]);
    session.user = user;
    session.config = config || {};
    session.categories = Array.isArray(categories) ? categories : [];
    if (look && look.look) {
      session.look = look.look;
      applyLook(look.look);
    }
    // Collections need a login.
    session.collections = user
      ? await api('/api/projects').then(list => (Array.isArray(list) ? list : [])).catch(() => [])
      : [];
    session.loaded = true;
  })();
  return loading;
}

/** Waits for the session that is loading, or loads it. */
export function sessionReady() {
  return loading || loadSession();
}

/** Whether the person logged in may do this (a permission key from server/utils/roles.js). */
export function can(permission) {
  const user = session.user;
  if (!user) return false;
  if (user.role === 'owner') return true;
  return Array.isArray(user.permissions) && user.permissions.includes(permission);
}

const mine = item => Boolean(session.user && item && item.user_id != null && Number(item.user_id) === Number(session.user.id));

/** Whether the person logged in may change this model (as canEditModel on the server). */
export function canEditModel(model) {
  if (!session.user || !model) return false;
  return can('editAnyModel') || (can('editOwnModels') && mine(model));
}

/** Whether the person logged in may delete this model. */
export function canDeleteModel(model) {
  if (!session.user || !model) return false;
  return can('deleteAnyModel') || (can('deleteOwnModels') && mine(model));
}

/** Whether the person logged in may change this collection. */
export function canEditCollection(collection) {
  if (!session.user || !collection) return false;
  return can('manageAllCollections') || (can('createCollections') && mine(collection));
}
