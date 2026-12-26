// The one Vuetify instance, so the look of the person logged in can be applied from
// anywhere (look.js), not only from inside a component.
import { createVuetify } from 'vuetify';
import { aliases, mdi } from 'vuetify/iconsets/mdi-svg';
import { DEFAULT_THEME, vuetifyThemes } from './theme.js';

const vuetify = createVuetify({
  theme: { defaultTheme: DEFAULT_THEME, themes: vuetifyThemes() },
  icons: { defaultSet: 'mdi', aliases, sets: { mdi } }
});

export default vuetify;
