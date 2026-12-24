// Every page is its own file, loaded only when it is opened (issue #67). A page that
// fails to load or breaks shows an error box in its own place, and the rest of
// LayerLoft keeps working (components/PageBoundary.vue).
import { createRouter, createWebHashHistory } from 'vue-router';
import { ref } from 'vue';

/** The last page that couldn't be loaded, for PageBoundary to show. Cleared on the next page change. */
export const pageLoadError = ref(null);

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', name: 'home', component: () => import('./pages/HomePage.vue'), meta: { title: 'Welcome' } },
    { path: '/:rest(.*)*', name: 'not-found', component: () => import('./pages/NotFoundPage.vue'), meta: { title: 'Page not found' } }
  ]
});

router.beforeEach(() => { pageLoadError.value = null; });
router.afterEach(to => { document.title = to.meta.title ? `${to.meta.title} · LayerLoft` : 'LayerLoft'; });
// A page's file that couldn't be downloaded (offline, or a newer version was installed).
router.onError((error, to) => {
  pageLoadError.value = { error, path: to && to.fullPath };
});

export default router;
