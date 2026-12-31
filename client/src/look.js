// Each person's look (issue #67): /api/me/look gives the theme, accent, start page,
// Models view, grid size and card details of the person logged in, each one either
// their own choice or the site's default. This file turns those choices into the
// theme the pages are drawn with and the page that opens first.
import { BUILT_IN_THEMES, DEFAULT_THEME, applyTheme } from './theme.js';
import vuetify from './vuetify.js';

/** The themes a person can pick. The ids are the ones today's pages save too. */
export const THEME_CHOICES = [
  { id: 'glass', theme: 'layerloftDark', label: 'Dark' },
  { id: 'industrial', theme: 'layerloftIndustrial', label: 'Industrial' },
  { id: 'light', theme: 'layerloftLight', label: 'Light' }
];

/** The accent colors a person can pick (the same as today's pages). An empty color keeps the theme's own. */
export const ACCENT_CHOICES = [
  { id: 'blue', label: 'Studio Blue', color: '#2563eb' },
  { id: 'emerald', label: 'Emerald Green', color: '#10b981' },
  { id: 'amber', label: 'Amber Gold', color: '#f59e0b' },
  { id: 'rose', label: 'Coral Rose', color: '#f43f5e' },
  { id: 'violet', label: 'Studio Violet', color: '#8b5cf6' },
  { id: 'teal', label: 'Teal Sage', color: '#14b8a6' }
];
// Older names today's pages still understand.
const ACCENT_ALIASES = { cyan: 'blue', green: 'emerald', orange: 'amber', red: 'rose', purple: 'violet' };

export const START_PAGES = [
  { id: 'dashboard', label: 'Dashboard', path: '/dashboard' },
  { id: 'models', label: 'Models', path: '/models' },
  { id: 'browse', label: 'Models in folders', path: '/models?view=folder' },
  { id: 'collections', label: 'Collections', path: '/collections' },
  { id: 'tags', label: 'Tags', path: '/tags' }
];

/** The accent's color, from a name or a #rrggbb value; null for an unknown one. */
export function accentColor(accent) {
  if (typeof accent !== 'string') return null;
  if (/^#[0-9a-fA-F]{6}$/.test(accent)) return accent;
  const id = ACCENT_ALIASES[accent] || accent;
  const choice = ACCENT_CHOICES.find(a => a.id === id);
  return choice ? choice.color : null;
}

/** The built-in theme a look's theme id stands for (Dark for one that isn't known). */
export function themeFor(id) {
  const choice = THEME_CHOICES.find(t => t.id === id || t.theme === id);
  const name = choice ? choice.theme : DEFAULT_THEME;
  return BUILT_IN_THEMES.find(t => t.name === name) || BUILT_IN_THEMES[0];
}

/** Draws the pages with a look's theme and accent. */
export function applyLook(look = {}) {
  const base = themeFor(look.theme);
  const color = accentColor(look.accent);
  applyTheme(vuetify, color ? { ...base, colors: { ...base.colors, primary: color } } : base);
}

/** Where LayerLoft opens for this look. */
export function startPath(look = {}) {
  const page = START_PAGES.find(p => p.id === look.start_page);
  return page ? page.path : '/dashboard';
}
