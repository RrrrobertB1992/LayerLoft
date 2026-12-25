// The pages in the menu, shared by the sidebar, the tablet rail and the phone tab bar.
import { mdiViewDashboardOutline, mdiCubeOutline, mdiFolderMultipleOutline, mdiCogOutline } from '@mdi/js';

export const MAIN_LINKS = [
  { to: '/dashboard', title: 'Dashboard', icon: mdiViewDashboardOutline },
  { to: '/models', title: 'Models', icon: mdiCubeOutline },
  { to: '/collections', title: 'Collections', icon: mdiFolderMultipleOutline }
];

export const SETTINGS_LINK = { to: '/settings', title: 'Settings', icon: mdiCogOutline };
