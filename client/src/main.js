// The new LayerLoft front end (issue #67): Vue, Vuetify and one file per page.
import { createApp } from 'vue';
import { createVuetify } from 'vuetify';
import { aliases, mdi } from 'vuetify/iconsets/mdi-svg';
import 'vuetify/styles';
import './styles/tokens.css';
import App from './App.vue';
import router from './router.js';
import { BUILT_IN_THEMES, DEFAULT_THEME, applyTheme, vuetifyThemes } from './theme.js';

const vuetify = createVuetify({
  theme: { defaultTheme: DEFAULT_THEME, themes: vuetifyThemes() },
  icons: { defaultSet: 'mdi', aliases, sets: { mdi } }
});

// Themes are data, applied while LayerLoft runs, so a person's own theme can be
// loaded the same way once each account has one (issue #67).
applyTheme(vuetify, BUILT_IN_THEMES.find(t => t.name === DEFAULT_THEME));

const app = createApp(App).use(router).use(vuetify);
// For the browser tests: switching themes without a page for it yet.
window.LayerLoftTheme = { apply: theme => applyTheme(vuetify, theme), builtIn: BUILT_IN_THEMES };
app.mount('#app');
