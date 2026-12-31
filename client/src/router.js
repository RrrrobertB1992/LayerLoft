// Every page is its own file, loaded only when it is opened (issue #67). A page that
// fails to load or breaks shows an error box in its own place, and the rest of
// LayerLoft keeps working (components/PageBoundary.vue).
import { createRouter, createWebHashHistory } from 'vue-router';
import { ref } from 'vue';
import { session, sessionReady } from './session.js';
import { startPath } from './look.js';

/** The last page that couldn't be loaded, for PageBoundary to show. Cleared on the next page change. */
export const pageLoadError = ref(null);

const router = createRouter({
  history: createWebHashHistory(),
  // A new page opens at its top; Back goes to where you were; a change of only the
  // search or filters (on Models) keeps the page where it is.
  scrollBehavior(to, from, saved) {
    if (saved) return saved;
    if (to.path === from.path) return false;
    return { top: 0 };
  },
  routes: [
    // The page that opens first is part of each person's look (#67).
    { path: '/', name: 'start', component: () => import('./pages/StartPage.vue'), beforeEnter: async () => { await sessionReady(); return startPath(session.look); } },
    { path: '/dashboard', name: 'dashboard', component: () => import('./pages/DashboardPage.vue'), meta: { title: 'Dashboard' } },
    { path: '/models', name: 'models', component: () => import('./pages/ModelsPage.vue'), meta: { title: 'Models' } },
    { path: '/models/:id(\\d+)', name: 'model', component: () => import('./pages/ModelPage.vue'), meta: { title: 'Model' } },
    { path: '/collections', name: 'collections', component: () => import('./pages/CollectionsPage.vue'), meta: { title: 'Collections' } },
    { path: '/tags', name: 'tags', component: () => import('./pages/TagsPage.vue'), meta: { title: 'Tags' } },
    { path: '/collections/:id', name: 'collection', component: () => import('./pages/CollectionPage.vue'), meta: { title: 'Collection' } },
    // Settings is one page with its parts listed on the left (the mockup); each part is
    // a page of its own (#67), shown beside the list, or on its own on a phone.
    {
      path: '/settings',
      component: () => import('./pages/SettingsPage.vue'),
      children: [
        { path: '', name: 'settings', component: () => import('./pages/settings/SettingsHome.vue'), meta: { title: 'Settings' } },
        { path: 'profile', name: 'settings-profile', component: () => import('./pages/settings/ProfileSettings.vue'), meta: { title: 'Profile' } },
        { path: 'look', name: 'settings-look', component: () => import('./pages/settings/LookSettings.vue'), meta: { title: 'Look' } },
        { path: 'printers', name: 'settings-printers', component: () => import('./pages/settings/PrinterSettings.vue'), meta: { title: 'My printers' } },
        { path: 'ai', name: 'settings-ai', component: () => import('./pages/settings/AiSettings.vue'), meta: { title: 'My AI providers' } },
        { path: 'model-sites', name: 'settings-model-sites', component: () => import('./pages/settings/ModelSiteSettings.vue'), meta: { title: 'My model site token' } },
        // The site's settings, as today's Settings tabs.
        { path: 'categories', name: 'settings-categories', component: () => import('./pages/settings/TaxonomySettings.vue'), props: { kind: 'categories' }, meta: { title: 'Categories' } },
        { path: 'tags', name: 'settings-tags', component: () => import('./pages/settings/TaxonomySettings.vue'), props: { kind: 'tags' }, meta: { title: 'Tags' } },
        { path: 'materials', name: 'settings-materials', component: () => import('./pages/settings/TaxonomySettings.vue'), props: { kind: 'materials' }, meta: { title: 'Materials' } },
        { path: 'user-interface', name: 'settings-ui', component: () => import('./pages/settings/UserInterfaceSettings.vue'), meta: { title: 'User interface' } },
        { path: 'site-printers', name: 'settings-site-printers', component: () => import('./pages/settings/SitePrinterSettings.vue'), meta: { title: '3D printers' } },
        { path: 'site-ai', name: 'settings-site-ai', component: () => import('./pages/settings/SiteAiSettings.vue'), meta: { title: 'AI' } },
        { path: 'site-model-sites', name: 'settings-site-model-sites', component: () => import('./pages/settings/SiteModelSiteSettings.vue'), meta: { title: 'Model sites' } },
        { path: 'mcp', name: 'settings-mcp', component: () => import('./pages/settings/McpSettings.vue'), meta: { title: 'MCP server' } },
        { path: 'email', name: 'settings-email', component: () => import('./pages/settings/SmtpSettings.vue'), meta: { title: 'Email (SMTP)' } },
        { path: 'system', name: 'settings-system', component: () => import('./pages/settings/SystemSettings.vue'), meta: { title: 'System and storage' } },
        { path: 'backups', name: 'settings-backups', component: () => import('./pages/settings/BackupSettings.vue'), meta: { title: 'Backups' } },
        { path: 'maintenance', name: 'settings-maintenance', component: () => import('./pages/settings/MaintenanceSettings.vue'), meta: { title: 'Maintenance and logs' } },
        { path: 'users', name: 'settings-users', component: () => import('./pages/settings/UsersSettings.vue'), meta: { title: 'Users and roles' } },
        { path: 'security', name: 'settings-security', component: () => import('./pages/settings/SecuritySettings.vue'), meta: { title: 'Security' } },
        { path: 'about', name: 'settings-about', component: () => import('./pages/settings/AboutSettings.vue'), meta: { title: 'About LayerLoft' } }
      ]
    },
    // Logging in, registering and a new password: pages of their own, with no menu.
    { path: '/login', name: 'login', component: () => import('./pages/LoginPage.vue'), meta: { title: 'Log in', bare: true, guest: true } },
    { path: '/register', name: 'register', component: () => import('./pages/RegisterPage.vue'), meta: { title: 'Register', bare: true, guest: true } },
    { path: '/forgot-password', name: 'forgot-password', component: () => import('./pages/ForgotPasswordPage.vue'), meta: { title: 'Forgot password', bare: true, guest: true } },
    { path: '/reset-password', name: 'reset-password', component: () => import('./pages/ResetPasswordPage.vue'), meta: { title: 'Choose a new password', bare: true, guest: true } },
    // A model shared with a public link, for anyone: no menu, and no login asked for.
    { path: '/share/:slug', name: 'share', component: () => import('./pages/SharePage.vue'), meta: { title: 'Shared model', bare: true, guest: true } },
    // Today's address for the profile.
    { path: '/profile', redirect: '/settings/profile' },
    { path: '/:rest(.*)*', name: 'not-found', component: () => import('./pages/NotFoundPage.vue'), meta: { title: 'Page not found' } }
  ]
});

router.beforeEach(() => { pageLoadError.value = null; });
// A private LayerLoft (Settings, Security: require a login to view) shows a guest only
// the pages for logging in; anything else opens Log in, then the page asked for.
router.beforeEach(async to => {
  if (to.meta.guest) return true;
  await sessionReady();
  const config = session.config || {};
  if (config.require_login_to_view && !session.user) return { path: '/login', query: { next: to.fullPath, why: 'private' } };
  return true;
});
router.afterEach(to => { document.title = to.meta.title ? `${to.meta.title} · LayerLoft` : 'LayerLoft'; });
// A page's file that couldn't be downloaded (offline, or a newer version was installed).
router.onError((error, to) => {
  pageLoadError.value = { error, path: to && to.fullPath };
});

export default router;
