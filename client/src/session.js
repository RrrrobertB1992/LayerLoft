// Who is logged in, and the categories and collections the sidebar lists. Loaded
// once when LayerLoft opens; pages can call loadSession() again after a change.
import { reactive } from 'vue';
import { api } from './api.js';

export const session = reactive({
  loaded: false,
  user: null,
  categories: [],
  collections: []
});

export async function loadSession() {
  const [user, categories] = await Promise.all([
    api('/api/auth/me').catch(() => null),
    api('/api/categories').catch(() => [])
  ]);
  session.user = user;
  session.categories = Array.isArray(categories) ? categories : [];
  // Collections need a login.
  session.collections = user
    ? await api('/api/projects').then(list => (Array.isArray(list) ? list : [])).catch(() => [])
    : [];
  session.loaded = true;
}
