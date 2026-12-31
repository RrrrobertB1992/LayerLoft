// The pages in the menu, shared by the sidebar, the tablet rail and the phone tab bar.
// Each person picks which of them show and in what order, in Look (#226), and the
// Owner picks the default in Settings, User interface. A page that a feature switch
// turns off (Collections, Tags) isn't shown.
import { mdiViewDashboardOutline, mdiCubeOutline, mdiFolderMultipleOutline, mdiTagMultipleOutline, mdiCogOutline } from '@mdi/js';

export const MENU_PAGES = [
  { id: 'dashboard', to: '/dashboard', title: 'Dashboard', icon: mdiViewDashboardOutline },
  { id: 'models', to: '/models', title: 'Models', icon: mdiCubeOutline },
  { id: 'collections', to: '/collections', title: 'Collections', icon: mdiFolderMultipleOutline, feature: 'enable_collections' },
  { id: 'tags', to: '/tags', title: 'Tags', icon: mdiTagMultipleOutline, feature: 'enable_tags' }
];
export const DEFAULT_MENU = 'dashboard,models,collections,tags';
export const DEFAULT_TABS = 'dashboard,models,collections';
/** The phone tab bar has room for four pages beside More. */
export const MAX_TABS = 4;

const featureOn = (page, config) => !page.feature || !config || !(config[page.feature] === false || config[page.feature] === 'false');

/** The pages of a list like "models,tags", in its order, without those a feature switch turns off. */
export function pagesOf(list, config = {}, fallback = DEFAULT_MENU) {
  const ids = (typeof list === 'string' && list ? list : fallback).split(',');
  return ids.map(id => MENU_PAGES.find(p => p.id === id)).filter(p => p && featureOn(p, config));
}
/** Whether a feature switch leaves this page on. */
export const pageOn = (id, config = {}) => {
  const page = MENU_PAGES.find(p => p.id === id);
  return Boolean(page) && featureOn(page, config);
};

/**
 * Whether a main link is the page you are on. A link's own highlight looks only at
 * the address without its ?category=, so Models counts a model's page as its own, and
 * Collections a collection's, but Models isn't lit while a category is picked.
 */
export function linkActive(link, route) {
  if (link.to === '/models') return route.path.startsWith('/models') && !(route.path === '/models' && route.query.category);
  return route.path === link.to || route.path.startsWith(`${link.to}/`);
}

export const SETTINGS_LINK = { to: '/settings', title: 'Settings', icon: mdiCogOutline };
