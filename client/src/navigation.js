// The pages in the menu, shared by the sidebar, the tablet rail and the phone tab bar.
import { mdiViewDashboardOutline, mdiCubeOutline, mdiFolderMultipleOutline, mdiTagMultipleOutline, mdiCogOutline } from '@mdi/js';

export const MAIN_LINKS = [
  { to: '/dashboard', title: 'Dashboard', icon: mdiViewDashboardOutline },
  { to: '/models', title: 'Models', icon: mdiCubeOutline },
  { to: '/collections', title: 'Collections', icon: mdiFolderMultipleOutline },
  // In the sidebar and the tablet rail; on a phone it is under More, until each
  // person picks their own menu (#226).
  { to: '/tags', title: 'Tags', icon: mdiTagMultipleOutline, tabBar: false }
];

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
