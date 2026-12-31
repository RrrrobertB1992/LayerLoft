// Each person's look (issue #67, the User Interface choices of #168): theme, accent
// color, the page that opens first, the Models view, the grid size and what the model
// cards show. Each choice an account hasn't made follows the site's default, which the
// Owner sets in Settings > User Interface; a guest gets the site's defaults. Kept in the
// account's user_settings under 'look', as JSON. The feature switches (Collections,
// Tags and the rest) are not here: they stay the site's.
const { get } = require('../database');
const { getUserSetting, setUserSetting, deleteUserSetting } = require('./userSettings');

const NAME_RE = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
// The pages the menu can list (#226), in the sidebar and tablet rail, and in the phone
// tab bar (which has room for four, beside More). A list is the pages shown, in order,
// written as "models,tags,dashboard".
const MENU_PAGES = ['dashboard', 'models', 'collections', 'tags'];
const pageList = max => v => {
  if (typeof v !== 'string') return false;
  const ids = v.split(',');
  return ids.length >= 1 && ids.length <= max && new Set(ids).size === ids.length && ids.every(id => MENU_PAGES.includes(id));
};
const HEX_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * Each choice: the system setting that holds the site's default, the default when there
 * is none, and what a value may be. Themes and accents are names (a theme can be added
 * or made later, #223), and an accent may also be a color like #2563eb.
 */
const LOOK = {
  theme: { site: 'default_theme', fallback: 'glass', check: v => typeof v === 'string' && NAME_RE.test(v) },
  accent: { site: 'default_accent', fallback: 'blue', check: v => typeof v === 'string' && (NAME_RE.test(v) || HEX_RE.test(v)) },
  start_page: { site: 'default_landing_page', fallback: 'dashboard', check: v => ['dashboard', 'models', 'browse', 'collections', 'tags'].includes(v) },
  library_view: { site: 'library_view_mode', fallback: 'grid', check: v => ['grid', 'folder'].includes(v) },
  grid_size: { site: 'default_grid_density', fallback: 'comfortable', check: v => ['compact', 'comfortable', 'large'].includes(v) },
  card_format_badges: { site: 'show_card_format_badges', fallback: true, bool: true },
  card_file_count: { site: 'show_card_file_count', fallback: true, bool: true },
  card_print_status: { site: 'show_card_print_status', fallback: true, bool: true },
  menu: { site: 'default_menu', fallback: 'dashboard,models,collections,tags', check: pageList(MENU_PAGES.length) },
  tabs: { site: 'default_tabs', fallback: 'dashboard,models,collections', check: pageList(4) }
};
const LOOK_KEYS = Object.keys(LOOK);

function siteValue(key) {
  const spec = LOOK[key];
  const row = get('SELECT value FROM system_settings WHERE key = ?', [spec.site]);
  const raw = row && row.value != null ? String(row.value) : null;
  if (spec.bool) return raw === null || raw === '' ? spec.fallback : !(raw === 'false' || raw === '0');
  return raw && spec.check(raw) ? raw : spec.fallback;
}

/** The site's defaults, for guests and for every choice an account hasn't made. */
function siteLook() {
  return Object.fromEntries(LOOK_KEYS.map(k => [k, siteValue(k)]));
}

/** The choices this account made itself (only valid ones, so a bad saved value falls back). */
function ownLook(userId) {
  if (!userId) return {};
  let saved = {};
  try { saved = JSON.parse(getUserSetting(userId, 'look') || '{}') || {}; } catch (e) { saved = {}; }
  if (typeof saved !== 'object' || Array.isArray(saved)) return {};
  const out = {};
  for (const k of LOOK_KEYS) {
    if (!(k in saved)) continue;
    const v = saved[k];
    if (LOOK[k].bool ? typeof v === 'boolean' : LOOK[k].check(v)) out[k] = v;
  }
  return out;
}

/** What the account sees: { look, own, defaults }. `look` is its own choice, else the site's. */
function lookFor(userId) {
  const defaults = siteLook();
  const own = ownLook(userId);
  return { look: { ...defaults, ...own }, own, defaults };
}

function badRequest(message) {
  const e = new Error(message);
  e.status = 400;
  return e;
}

/**
 * Saves this account's choices. Only what is sent changes; null takes a choice back to
 * the site's default. Everything is checked before anything is saved.
 */
function saveLook(userId, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw badRequest('Send the look as an object');
  const next = ownLook(userId);
  for (const [k, v] of Object.entries(patch)) {
    const spec = LOOK[k];
    if (!spec) throw badRequest(`Unknown look setting: ${k}`);
    if (v === null) { delete next[k]; continue; }
    if (spec.bool ? typeof v !== 'boolean' : !spec.check(v)) throw badRequest(`That isn't a value for ${k}`);
    next[k] = v;
  }
  if (Object.keys(next).length) setUserSetting(userId, 'look', JSON.stringify(next));
  else deleteUserSetting(userId, 'look');
  return lookFor(userId);
}

module.exports = { LOOK_KEYS, MENU_PAGES, siteLook, ownLook, lookFor, saveLook };
