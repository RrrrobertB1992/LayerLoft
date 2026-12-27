// LayerLoft's themes (issue #67). A theme is plain data: a name, light or dark, a
// list of colors, and a few shape choices. Nothing about a theme is baked into the
// build, so themes can be added, saved for one person, or made in a theme editor
// later, and applied while LayerLoft runs with applyTheme().
//
// What a theme can change:
// - colors: every Vuetify color (background, surface, primary and the rest)
// - rounded: corner rounding of buttons, fields, cards and chips ('0', 'sm', 'md', 'lg', 'xl', 'pill')
// - density: how tight controls are ('default', 'comfortable', 'compact')
// - font: the body and heading fonts
// What stays Material: the kinds of parts, how they move and behave, their
// layout, and the shadows Vuetify draws for raised parts.
//
// Sizes that every theme shares (gaps, text sizes) are in styles/tokens.css.

const ACCENT = {
  primary: '#2563eb',
  secondary: '#3b82f6',
  success: '#10b981',
  warning: '#f59e0b',
  error: '#ef4444',
  info: '#0ea5e9'
};

// The mockup Joey picked (issue #67) is Material's own look: Roboto on dark grey.
const DEFAULT_FONT = "'Roboto', system-ui, -apple-system, 'Segoe UI', sans-serif";

/** LayerLoft's own themes, taken from the ones it has today (public/css/style.css). */
export const BUILT_IN_THEMES = [
  {
    name: 'layerloftDark',
    label: 'Dark',
    dark: true,
    colors: {
      ...ACCENT,
      background: '#121212',
      surface: '#1e1e1e',
      'surface-bright': '#2c2c2c',
      'surface-variant': '#2c2c2c',
      'on-background': '#f3f4f6',
      'on-surface': '#f3f4f6',
      'on-surface-variant': '#9ca3af',
      // Behind the 3D viewer: dark in every theme, as today's viewer.
      media: '#161625'
    },
    rounded: 'md',
    density: 'default',
    font: { body: DEFAULT_FONT, heading: DEFAULT_FONT }
  },
  {
    name: 'layerloftIndustrial',
    label: 'Industrial',
    dark: true,
    colors: {
      ...ACCENT,
      background: '#000000',
      surface: '#111111',
      'surface-bright': '#141414',
      'surface-variant': '#141414',
      'on-background': '#ffffff',
      'on-surface': '#ffffff',
      'on-surface-variant': '#aaaaaa',
      media: '#0a0a0a'
    },
    rounded: 'sm',
    density: 'compact',
    font: { body: "'Roboto Mono', ui-monospace, monospace", heading: "'Roboto Mono', ui-monospace, monospace" }
  },
  {
    name: 'layerloftLight',
    label: 'Light',
    dark: false,
    colors: {
      ...ACCENT,
      background: '#f8fafc',
      surface: '#ffffff',
      'surface-bright': '#f1f5f9',
      'surface-variant': '#e2e8f0',
      'on-background': '#0f172a',
      'on-surface': '#0f172a',
      'on-surface-variant': '#475569',
      media: '#161625'
    },
    rounded: 'md',
    density: 'default',
    font: { body: DEFAULT_FONT, heading: DEFAULT_FONT }
  }
];

export const DEFAULT_THEME = 'layerloftDark';

const ROUNDED = ['0', 'sm', 'md', 'lg', 'xl', 'pill'];
const DENSITY = ['default', 'comfortable', 'compact'];
// The parts that take a theme's corner rounding and density.
const SHAPED_PARTS = ['VBtn', 'VCard', 'VChip', 'VTextField', 'VSelect', 'VAutocomplete', 'VTextarea', 'VAlert', 'VSheet', 'VListItem'];

/** The themes in the form createVuetify() takes them. */
export function vuetifyThemes(themes = BUILT_IN_THEMES) {
  return Object.fromEntries(themes.map(t => [t.name, { dark: !!t.dark, colors: { ...t.colors } }]));
}

/**
 * Switches LayerLoft to a theme, which may be one that isn't built in (for example
 * one saved for the person who is logged in). Adds it to Vuetify if it's new, and
 * sets its rounding, density and fonts.
 */
export function applyTheme(vuetify, theme) {
  if (!theme || typeof theme.name !== 'string' || !theme.colors) throw new Error('A theme needs a name and colors');
  vuetify.theme.themes.value[theme.name] = { dark: !!theme.dark, colors: { ...theme.colors } };
  vuetify.theme.change(theme.name);

  const rounded = ROUNDED.includes(theme.rounded) ? theme.rounded : 'md';
  const density = DENSITY.includes(theme.density) ? theme.density : 'default';
  const defaults = { ...(vuetify.defaults.value || {}) };
  for (const part of SHAPED_PARTS) defaults[part] = { ...(defaults[part] || {}), rounded, density };
  vuetify.defaults.value = defaults;

  // Fonts go through Vuetify's own font variables, in a style element of their own.
  const font = theme.font || {};
  let el = document.getElementById('ll-theme-fonts');
  if (!el) {
    el = document.createElement('style');
    el.id = 'll-theme-fonts';
    document.head.appendChild(el);
  }
  const safe = value => String(value || DEFAULT_FONT).replace(/[;{}<>]/g, '');
  el.textContent = `:root{--v-font-body:${safe(font.body)};--v-font-heading:${safe(font.heading || font.body)};}`;
}
