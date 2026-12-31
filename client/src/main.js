// The new LayerLoft front end (issue #67): Vue, Vuetify and one file per page.
import { createApp } from 'vue';
import 'vuetify/styles';
// Roboto, the font of the dark and light themes (the mockup's look), from LayerLoft itself.
import '@fontsource/roboto/latin-400.css';
import '@fontsource/roboto/latin-500.css';
import '@fontsource/roboto/latin-700.css';
import './styles/tokens.css';
import App from './App.vue';
import router from './router.js';
import vuetify from './vuetify.js';
import { BUILT_IN_THEMES, DEFAULT_THEME, applyTheme } from './theme.js';

// Themes are data, applied while LayerLoft runs: the default first, then the look of
// the person logged in once it has loaded (session.js).
applyTheme(vuetify, BUILT_IN_THEMES.find(t => t.name === DEFAULT_THEME));

// The router listens to the address only once the first page has opened, which waits
// for the login (router.js), and it then writes the first page's address back. So an
// address changed in that time, as by a link opened right away, is kept here and
// opened once the first page is there, instead of being lost.
let changedTo = null;
const keepChange = () => { changedTo = window.location.hash; };
window.addEventListener('hashchange', keepChange);

const app = createApp(App).use(router).use(vuetify);
// For the browser tests: switching themes, and reading which one is drawn.
window.LayerLoftTheme = { apply: theme => applyTheme(vuetify, theme), builtIn: BUILT_IN_THEMES, current: () => vuetify.theme.global.name.value, primary: () => vuetify.theme.current.value.colors.primary };
app.mount('#app');
router.isReady().then(() => {
  window.removeEventListener('hashchange', keepChange);
  if (changedTo !== null) {
    const asked = router.resolve(changedTo.replace(/^#/, '') || '/');
    if (asked.fullPath !== router.currentRoute.value.fullPath) router.replace(asked.fullPath);
  }
  // For the browser tests: the first page has opened.
  document.documentElement.dataset.ready = 'true';
}).catch(() => {});
