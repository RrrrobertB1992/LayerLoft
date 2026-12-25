/**
 * AI tag suggestions (issue #60): the AI settings and the suggestions kept for
 * each model. The calls to the AI providers are in ai.js.
 *
 * Settings start with "ai_". The question's texts, "Suggest tags for new uploads" and
 * the limit are the site's, in system_settings. The providers (which are on, their
 * order, models, the Ollama address and the API keys) belong to each account (#67),
 * in user_settings under the same keys, so nobody uses another account's keys or
 * computer. API keys are only read here, on the server: the settings answers give
 * has_key instead, and GET /api/settings/system leaves every "ai_" key out.
 *
 * Suggestions are kept in the ai_suggestions table (migration 8) until they are
 * accepted or ignored. They are never applied by themselves: a tag or category is
 * only given to a model when someone accepts it on the model's page.
 */
const fs = require('fs');
const path = require('path');
const { get, all, run } = require('../database');
const { UPLOADS_DIR } = require('../config');
const logger = require('./logger');
const ai = require('./ai');

// ─── Settings ───────────────────────────────────────────────────────────────

/** Whether a setting is one of an account's own provider settings (#67), not the site's. */
function isPersonalKey(key) {
  if (key === 'ai_provider_order' || key === 'ai_ollama_url') return true;
  const m = /^ai_([a-z0-9]+)_(enabled|model|text_model|api_key)$/.exec(key);
  return Boolean(m && ai.PROVIDER_IDS.includes(m[1]));
}

/** A setting: the site's, or for a provider setting, the account's own (none for no account). */
function setting(key, userId = null) {
  if (isPersonalKey(key)) {
    if (!userId) return null;
    const row = get('SELECT value FROM user_settings WHERE user_id = ? AND key = ?', [Number(userId), key]);
    return row ? row.value : null;
  }
  const row = get('SELECT value FROM system_settings WHERE key = ?', [key]);
  return row ? row.value : null;
}

function setSetting(key, value, userId = null) {
  if (isPersonalKey(key)) {
    if (!userId) throw new Error(`${key} belongs to an account`);
    if (value === null || value === undefined) run('DELETE FROM user_settings WHERE user_id = ? AND key = ?', [Number(userId), key]);
    else run("INSERT OR REPLACE INTO user_settings (user_id, key, value, updated_at) VALUES (?, ?, ?, datetime('now'))", [Number(userId), key, String(value)]);
    return;
  }
  if (value === null || value === undefined) run('DELETE FROM system_settings WHERE key = ?', [key]);
  else run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [key, String(value)]);
}

const isTrue = v => v === 'true' || v === '1';

function providerOrder(userId) {
  let order = [];
  try { order = JSON.parse(setting('ai_provider_order', userId) || '[]'); } catch (e) { order = []; }
  if (!Array.isArray(order)) order = [];
  order = order.filter((id, i) => ai.PROVIDER_IDS.includes(id) && order.indexOf(id) === i);
  for (const id of ai.PROVIDER_IDS) if (!order.includes(id)) order.push(id);
  return order;
}

// How many suggestions one person may ask for in RATE_WINDOW_MINUTES. The same for everyone for
// now; it is kept apart from the provider settings so it can become a setting of each user.
const RATE_WINDOW_MINUTES = 10;
const DEFAULT_RATE_LIMIT = 100;
const MAX_RATE_LIMIT = 10000;

function rateLimit() {
  const n = Number(setting('ai_rate_limit'));
  return Number.isInteger(n) && n >= 1 && n <= MAX_RATE_LIMIT ? n : DEFAULT_RATE_LIMIT;
}

/**
 * Every AI setting, API keys included: the site's, and the providers of the account
 * `userId` (all off for no account). Server-side only: never send this to a browser.
 */
function readSettings(userId = null) {
  const providers = providerOrder(userId).map(id => {
    const info = ai.providerInfo(id);
    const p = {
      id,
      label: info.label,
      enabled: isTrue(setting(`ai_${id}_enabled`, userId)),
      model: setting(`ai_${id}_model`, userId) || info.defaultModel,
      // For a model with no picture. Empty: the same model as with a picture.
      textModel: setting(`ai_${id}_text_model`, userId) || ''
    };
    if (id === 'ollama') p.url = setting('ai_ollama_url', userId) || ai.DEFAULT_OLLAMA_URL;
    if (info.needsKey) p.apiKey = setting(`ai_${id}_api_key`, userId) || '';
    return p;
  });
  const prompts = {};
  for (const part of ai.PROMPT_PARTS) prompts[part] = setting(`ai_prompt_${part}`) || '';
  return { userId: userId ? Number(userId) : null, suggestNewUploads: isTrue(setting('ai_suggest_new_uploads')), providers, prompts };
}

/**
 * Whether these settings' account may use an Ollama on the local network: only the
 * Owner (#67). Everyone else points Ollama at a public address of their own.
 */
function localAllowed(s) {
  if (!s || !s.userId) return false;
  const row = get('SELECT role FROM users WHERE id = ?', [s.userId]);
  return Boolean(row && row.role === 'owner');
}
const withLocal = (s, opts = {}) => ({ ...opts, allowLocal: localAllowed(s) });

/**
 * How a saved key is shown: dots, plus its last 4 characters when the key is long
 * enough that they give nothing away. The key itself is never sent back.
 */
function keyHint(key) {
  const k = String(key || '');
  if (!k) return '';
  return k.length >= 16 ? `\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022${k.slice(-4)}` : '\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022';
}

/** The settings for a browser (the site's and the account's own providers): has_key and key_hint instead of the key. */
function publicSettings(s = readSettings()) {
  return {
    suggest_new_uploads: s.suggestNewUploads,
    rate_limit: rateLimit(),
    rate_limit_default: DEFAULT_RATE_LIMIT,
    rate_limit_max: MAX_RATE_LIMIT,
    rate_window_minutes: RATE_WINDOW_MINUTES,
    available: s.providers.some(p => p.enabled),
    // For each part of the question: the admin's own text ('' while the built-in one is used) and the built-in one.
    prompts: Object.fromEntries(ai.PROMPT_PARTS.map(part => [part, { value: (s.prompts || {})[part] || '', default: ai.PROMPT_DEFAULTS[part] }])),
    prompt_limit: ai.MAX_PROMPT_PART,
    order: s.providers.map(p => p.id),
    providers: s.providers.map(p => {
      const out = { id: p.id, label: p.label, enabled: p.enabled, model: p.model, text_model: p.textModel || '', needs_key: ai.providerInfo(p.id).needsKey, paid: Boolean(ai.providerInfo(p.id).paid), default_model: ai.providerInfo(p.id).defaultModel };
      if (p.id === 'ollama') out.url = p.url;
      if (out.needs_key) {
        out.has_key = Boolean(p.apiKey);
        if (out.has_key) out.key_hint = keyHint(p.apiKey);
      }
      return out;
    })
  };
}

/**
 * The question as it will be asked, for an admin to read, with the prompt texts of their form
 * (or the saved ones) and a made-up model. The library's own tags and categories are
 * added when a real question is sent.
 */
function previewPrompt(prompts) {
  const saved = readSettings(null);
  const rules = { ...saved.prompts, ...(prompts !== undefined ? checkPrompts(prompts) : {}) };
  return ai.buildPrompt({
    name: 'Example model',
    description: '',
    fileNames: ['example.stl'],
    existingTags: ['(your tags)'],
    existingCategories: ['(your categories)'],
    hasPicture: true,
    wantDescription: true,
    wantName: true,
    rules
  });
}

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

const MODEL_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@\-]{0,199}$/;

/** Checks the order an admin sent and returns it with every provider in it. */
function checkOrder(order) {
  if (!Array.isArray(order) || order.some(id => !ai.PROVIDER_IDS.includes(id))) {
    throw badRequest(`The provider order must list these providers: ${ai.PROVIDER_IDS.join(', ')}.`);
  }
  const out = order.filter((id, i) => order.indexOf(id) === i);
  for (const id of ai.PROVIDER_IDS) if (!out.includes(id)) out.push(id);
  return out;
}

/**
 * Checks what an admin sent for one provider and returns only the values that
 * were sent, cleaned: { enabled, model, url, apiKey, removeKey }. A model or
 * address of "" means "use the default"; an api_key of "" leaves the saved key.
 */
function checkProvider(id, p) {
  const info = ai.providerInfo(id);
  if (!info) throw badRequest(`Unknown AI provider: ${id}`);
  const out = {};
  if (!p || typeof p !== 'object') return out;
  if (p.enabled !== undefined) out.enabled = p.enabled === true || p.enabled === 'true';
  for (const [field, outName] of [['model', 'model'], ['text_model', 'textModel']]) {
    if (p[field] === undefined) continue;
    const model = String(p[field] || '').trim();
    if (model && !MODEL_NAME_RE.test(model)) throw badRequest(`${info.label}: "${model}" is not a model name.`);
    if (id === 'openrouter' && model && !ai.isFreeOpenRouterModel(model)) {
      throw badRequest(`OpenRouter: only free models can be used. Pick a model whose name ends in :free (for example ${info.defaultModel}).`);
    }
    out[outName] = model;
  }
  if (id === 'ollama' && p.url !== undefined) {
    const raw = String(p.url || '').trim();
    if (raw) {
      let u;
      try { u = new URL(raw); } catch (e) { throw badRequest('Ollama: the address must look like http://localhost:11434'); }
      if (u.protocol !== 'http:' && u.protocol !== 'https:') throw badRequest('Ollama: the address must start with http:// or https://');
      if (u.username || u.password) throw badRequest('Ollama: the address must not hold a user name or password');
    }
    out.url = raw.replace(/\/+$/, '');
  }
  if (info.needsKey) {
    if (p.remove_key === true) out.removeKey = true;
    else if (p.api_key !== undefined && p.api_key !== null && String(p.api_key).trim() !== '') {
      const key = String(p.api_key).trim();
      if (key.length > 300 || /[\s\u0000-\u001f\u007f]/.test(key)) throw badRequest(`${info.label}: that does not look like an API key.`);
      out.apiKey = key;
    }
  }
  return out;
}

/**
 * Checks the prompt texts an admin sent: { tags, category, description, name, extra }, each a
 * text of at most MAX_PROMPT_PART characters. Text that is empty or the same as the built-in
 * one means "use the built-in one" (null). Returns { part: text|null } for the parts sent.
 */
function checkPrompts(prompts) {
  if (!prompts || typeof prompts !== 'object' || Array.isArray(prompts)) throw badRequest('prompts must be an object');
  const out = {};
  for (const [part, raw] of Object.entries(prompts)) {
    if (!ai.PROMPT_PARTS.includes(part)) throw badRequest(`Unknown part of the question: ${part}`);
    if (raw !== null && typeof raw !== 'string') throw badRequest(`The text for "${part}" must be text`);
    const text = String(raw || '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, ' ').trim();
    if (text.length > ai.MAX_PROMPT_PART) throw badRequest(`The text for "${part}" is too long (${ai.MAX_PROMPT_PART} characters at most).`);
    out[part] = !text || text === ai.PROMPT_DEFAULTS[part] ? null : text;
  }
  return out;
}

function checkProviders(providers = {}) {
  if (!providers || typeof providers !== 'object' || Array.isArray(providers)) throw badRequest('providers must be an object');
  return Object.entries(providers).map(([id, p]) => [id, checkProvider(id, p)]);
}

/** Whether a patch changes the site's settings, and whether it changes the account's own providers. */
function patchParts(patch = {}) {
  return {
    sitewide: ['suggest_new_uploads', 'rate_limit', 'prompts'].some(k => patch[k] !== undefined),
    personal: patch.order !== undefined || patch.providers !== undefined
  };
}

/**
 * Saves the AI settings sent. Only what is in the patch changes:
 *   { suggest_new_uploads, rate_limit, prompts } are the site's;
 *   { order: [ids], providers: { <id>: { enabled, model, url, api_key, remove_key } } } are
 *   the account `userId`'s own.
 * Everything is checked before anything is saved, so a bad value changes nothing.
 * Returns the settings as that account sees them.
 */
function saveSettings(patch = {}, userId = null) {
  if (patchParts(patch).personal && !userId) throw badRequest('Log in to set up your own AI providers');
  const writes = [];
  if (patch.suggest_new_uploads !== undefined) {
    writes.push(['ai_suggest_new_uploads', patch.suggest_new_uploads === true || patch.suggest_new_uploads === 'true' ? 'true' : 'false']);
  }
  if (patch.rate_limit !== undefined) {
    const raw = patch.rate_limit === null ? '' : String(patch.rate_limit).trim();
    if (raw === '') writes.push(['ai_rate_limit', null]);
    else {
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 1 || n > MAX_RATE_LIMIT) throw badRequest(`The limit must be a whole number from 1 to ${MAX_RATE_LIMIT}.`);
      writes.push(['ai_rate_limit', n === DEFAULT_RATE_LIMIT ? null : String(n)]);
    }
  }
  if (patch.order !== undefined) writes.push(['ai_provider_order', JSON.stringify(checkOrder(patch.order))]);
  if (patch.prompts !== undefined) {
    for (const [part, text] of Object.entries(checkPrompts(patch.prompts))) writes.push([`ai_prompt_${part}`, text]);
  }
  for (const [id, c] of checkProviders(patch.providers || {})) {
    if (c.enabled !== undefined) writes.push([`ai_${id}_enabled`, c.enabled ? 'true' : 'false']);
    if (c.model !== undefined) writes.push([`ai_${id}_model`, c.model || null]);
    if (c.textModel !== undefined) writes.push([`ai_${id}_text_model`, c.textModel || null]);
    if (c.url !== undefined) writes.push(['ai_ollama_url', c.url || null]);
    if (c.removeKey) writes.push([`ai_${id}_api_key`, null]);
    else if (c.apiKey) writes.push([`ai_${id}_api_key`, c.apiKey]);
  }
  for (const [key, value] of writes) setSetting(key, value, userId);
  return publicSettings(readSettings(userId));
}

// The picture sent by a test: LayerLoft's own logo, so nothing from the library leaves.
const TEST_PICTURE = path.join(__dirname, '..', '..', 'public', 'img', 'logo-icon-64.png');

/**
 * Tries the AI with the settings in an admin's form, without saving them. A key
 * left empty in the form uses the saved one. With only, that one provider is tried
 * (even when it is turned off); otherwise the providers that are turned on are
 * tried in order, as for a model. Nothing about any model is sent: the request is
 * a made-up name and LayerLoft's logo.
 * Returns { ok, provider, label, tags, category, failures, message, seconds }.
 */
async function testSettings(patch = {}, { only = null, mode = 'picture', userId = null, opts = {} } = {}) {
  if (only !== null && only !== undefined && !ai.providerInfo(only)) throw badRequest(`Unknown AI provider: ${only}`);
  const saved = readSettings(userId);
  const order = patch.order !== undefined ? checkOrder(patch.order) : saved.providers.map(p => p.id);
  const changes = new Map(checkProviders(patch.providers || {}));
  const providers = order.map(id => {
    const base = saved.providers.find(p => p.id === id);
    const info = ai.providerInfo(id);
    const c = changes.get(id) || {};
    const p = { ...base };
    if (c.enabled !== undefined) p.enabled = c.enabled;
    if (c.model !== undefined) p.model = c.model || info.defaultModel;
    if (c.textModel !== undefined) p.textModel = c.textModel;
    if (c.url !== undefined) p.url = c.url || ai.DEFAULT_OLLAMA_URL;
    if (info.needsKey) p.apiKey = c.removeKey ? '' : (c.apiKey || base.apiKey || '');
    return p;
  });
  const tried = only ? providers.filter(p => p.id === only).map(p => ({ ...p, enabled: true })) : providers;
  const secrets = [...savedKeys(saved), ...providers.map(p => p.apiKey)].filter(Boolean);
  let image = null;
  // mode 'text' tries the text model with no picture, as a model without one is asked.
  if (mode !== 'text') {
    try { image = { mime: 'image/png', base64: fs.readFileSync(TEST_PICTURE).toString('base64') }; } catch (e) { image = null; }
  }
  const rules = { ...saved.prompts, ...(patch.prompts !== undefined ? checkPrompts(patch.prompts) : {}) };
  const request = {
    prompt: ai.buildPrompt({ name: 'Test cube', description: 'A test from the LayerLoft settings.' + (image ? ' The picture is the LayerLoft logo.' : ''), hasPicture: Boolean(image), rules }),
    image
  };
  const started = Date.now();
  try {
    const r = await ai.suggestWith(tried, request, withLocal(saved, opts));
    return {
      ok: true,
      provider: r.provider,
      label: r.label,
      tags: r.tags,
      category: r.category,
      failures: r.failures,
      message: r.failures.length ? ai.redact(ai.failureMessage(r.failures), secrets) : '',
      seconds: Math.round((Date.now() - started) / 100) / 10
    };
  } catch (err) {
    const failures = (err.failures || []).map(f => ({ ...f, reason: ai.redact(f.reason, secrets) }));
    return { ok: false, failures, message: ai.redact(err.message, secrets), seconds: Math.round((Date.now() - started) / 100) / 10 };
  }
}

/**
 * The models a provider offers, for the Model box in Settings > AI. Uses the address and
 * key typed in the form, else the saved ones, and changes nothing.
 * patch: { provider, url, api_key }. Returns { ok, models } or { ok: false, reason }.
 */
async function modelsFor(patch = {}, { userId = null, opts = {} } = {}) {
  const id = patch.provider;
  const info = ai.providerInfo(id);
  if (!info) throw badRequest(`Unknown AI provider: ${id}`);
  const saved = readSettings(userId);
  const base = saved.providers.find(p => p.id === id) || {};
  const c = checkProvider(id, { url: patch.url, api_key: patch.api_key });
  const cfg = { id, url: c.url !== undefined ? (c.url || ai.DEFAULT_OLLAMA_URL) : base.url, apiKey: c.apiKey || base.apiKey || '' };
  const r = await ai.listModels(cfg, withLocal(saved, opts));
  return r.ok ? r : { ...r, reason: ai.redact(r.reason, [...savedKeys(saved), cfg.apiKey]) };
}

/** The providers that are turned on and have what they need (a key), for the buttons: [{ id, label }]. */
function readyProviders(s = readSettings()) {
  return s.providers.filter(p => p.enabled && (!ai.providerInfo(p.id).needsKey || p.apiKey)).map(p => ({ id: p.id, label: p.label }));
}

function isAvailable(s = readSettings()) {
  return s.providers.some(p => p.enabled);
}

/**
 * The API keys to take out of messages before they are shown or logged: those of `s`,
 * and with no `s`, every account's saved keys.
 */
function savedKeys(s = null) {
  if (s) return s.providers.map(p => p.apiKey).filter(Boolean);
  return all("SELECT value FROM user_settings WHERE key GLOB 'ai_*_api_key' AND value IS NOT NULL AND value <> ''").map(r => r.value);
}

// ─── The model's picture ────────────────────────────────────────────────────

const PICTURE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
// Groq takes pictures up to 4 MB once encoded; the others take more.
const MAX_PICTURE_BYTES = 3 * 1024 * 1024;

/** A path inside base, or null if name would leave it. */
function inside(base, name) {
  const p = path.resolve(base, name);
  return p === base || p.startsWith(base + path.sep) ? p : null;
}

/** The file of a model's cover picture (its thumbnail, else its first picture file), or null. Only read. */
function picturePath(model) {
  const candidates = [];
  if (model.thumbnail && !/^https?:/i.test(model.thumbnail)) {
    const name = String(model.thumbnail);
    if (name === path.basename(name)) candidates.push(path.join(UPLOADS_DIR, name));
    if (model.library_path) {
      let base = path.resolve(model.library_path);
      try { if (fs.statSync(base).isFile()) base = path.dirname(base); } catch (e) { /* missing */ }
      const p = inside(base, name);
      if (p) candidates.push(p);
    }
  }
  for (const f of all("SELECT library_path FROM files WHERE model_id = ? AND file_type = 'image' AND (is_archive_entry IS NULL OR is_archive_entry = 0) ORDER BY id", [model.id])) {
    if (f.library_path) candidates.push(f.library_path);
  }
  for (const p of candidates) {
    if (!PICTURE_TYPES[path.extname(p).toLowerCase()]) continue;
    try {
      const st = fs.statSync(p);
      if (st.isFile() && st.size > 0 && st.size <= MAX_PICTURE_BYTES) return p;
    } catch (e) { /* not there */ }
  }
  return null;
}

function readPicture(model) {
  const p = picturePath(model);
  if (!p) return null;
  try {
    return { mime: PICTURE_TYPES[path.extname(p).toLowerCase()], base64: fs.readFileSync(p).toString('base64') };
  } catch (e) {
    return null;
  }
}

// ─── Suggestions ────────────────────────────────────────────────────────────

const running = new Map(); // model id -> promise of the suggestion being made

function libraryContext(model) {
  return {
    existingTags: all('SELECT t.name FROM tags t LEFT JOIN model_tags mt ON mt.tag_id = t.id GROUP BY t.id ORDER BY COUNT(mt.model_id) DESC, t.name').map(r => r.name),
    existingCategories: all('SELECT name FROM categories ORDER BY name').map(r => r.name),
    modelTags: all('SELECT t.name FROM tags t JOIN model_tags mt ON mt.tag_id = t.id WHERE mt.model_id = ?', [model.id]).map(r => r.name),
    modelCategory: model.category_id ? (get('SELECT name FROM categories WHERE id = ?', [model.category_id]) || {}).name || null : null
  };
}

function storedRow(modelId) {
  return get('SELECT * FROM ai_suggestions WHERE model_id = ?', [modelId]);
}

function parseList(json) {
  try { const v = JSON.parse(json || '[]'); return Array.isArray(v) ? v.map(String) : []; } catch (e) { return []; }
}

/** What the model page shows: the stored suggestions, matched with today's tags and categories. */
function suggestionView(modelId, s = readSettings()) {
  const row = storedRow(modelId);
  const view = {
    available: isAvailable(s),
    providers: readyProviders(s),
    suggest_new_uploads: s.suggestNewUploads,
    status: row ? row.status : null,
    running: running.has(Number(modelId)),
    tags: [],
    category: null,
    description: null,
    provider: row ? row.provider : null,
    error: row ? row.error : null,
    updated_at: row ? row.updated_at : null
  };
  if (row && row.status === 'ready') {
    const model = get('SELECT * FROM models WHERE id = ?', [modelId]);
    if (model) {
      const m = ai.matchExisting({ tags: parseList(row.tags), category: row.category }, libraryContext(model));
      view.tags = m.tags;
      view.category = m.category;
      // Not shown once the model has a description of its own.
      view.description = row.description && !String(model.description || '').trim() ? row.description : null;
    }
  }
  return view;
}

function saveRow(modelId, { status, tags = [], category = null, description = null, provider = null, error = null }) {
  run(`INSERT INTO ai_suggestions (model_id, status, tags, category, description, provider, error, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(model_id) DO UPDATE SET status = excluded.status, tags = excluded.tags, category = excluded.category,
         description = excluded.description, provider = excluded.provider, error = excluded.error, updated_at = excluded.updated_at`,
  [modelId, status, JSON.stringify(tags), category, description, provider, error]);
}

/**
 * The providers to ask: all that are turned on, in order, or only the one named (a button
 * for one provider). A name that is not a provider is a 400; one that is turned off, a 409.
 */
function providersToAsk(s, only) {
  if (only === undefined || only === null || only === '') return s.providers;
  if (!ai.PROVIDER_IDS.includes(only)) throw badRequest(`Unknown AI provider: ${only}`);
  const p = s.providers.find(x => x.id === only && x.enabled);
  if (!p) { const e = new Error(`${ai.providerInfo(only).label} is not turned on`); e.status = 409; throw e; }
  return [p];
}

/**
 * Asks the AI for a model's tags and category now, and keeps the answer for the
 * model page. Nothing is given to the model. Throws an AiError (with every
 * provider's reason) when none could answer.
 */
async function suggestForModel(modelId, { auto = false, provider = null, userId = null, opts = {} } = {}) {
  const id = Number(modelId);
  if (running.has(id)) return running.get(id);
  const job = (async () => {
    // The providers of the account asking; for a new upload, of the account that added it.
    const s = readSettings(userId);
    const toAsk = providersToAsk(s, provider);
    const model = get('SELECT * FROM models WHERE id = ?', [id]);
    if (!model) { const e = new Error('Model not found'); e.status = 404; throw e; }
    const ctx = libraryContext(model);
    const image = readPicture(model);
    // A model that already has a description keeps it: one is only asked for when it has none.
    const wantDescription = !String(model.description || '').trim();
    // The file names often say more than the model's name does ("Brutus the Buckeye.3mf").
    const fileNames = all('SELECT original_name FROM files WHERE model_id = ? AND (is_archive_entry IS NULL OR is_archive_entry = 0) ORDER BY id LIMIT 20', [id]).map(r => r.original_name).filter(Boolean);
    const request = {
      prompt: ai.buildPrompt({ name: model.name, description: model.description, existingTags: ctx.existingTags, existingCategories: ctx.existingCategories, hasPicture: Boolean(image), wantDescription, fileNames, rules: s.prompts }),
      image
    };
    try {
      const r = await ai.suggestWith(toAsk, request, withLocal(s, opts));
      const matched = ai.matchExisting({ tags: r.tags, category: r.category }, ctx);
      saveRow(id, { status: 'ready', tags: matched.tags.map(t => t.name), category: matched.category ? matched.category.name : null, description: wantDescription ? r.description : null, provider: r.label });
      if (r.failures.length) logger.info('AI', `Model ${id}: ${r.label} suggested tags after: ${ai.redact(ai.failureMessage(r.failures), savedKeys(s))}`);
      return { ...suggestionView(id, s), running: false, used_picture: Boolean(image) };
    } catch (err) {
      const message = ai.redact(err.message, savedKeys(s));
      const row = storedRow(id);
      // A failed try keeps suggestions that are still waiting to be picked.
      if (!(row && row.status === 'ready' && !auto)) saveRow(id, { status: 'failed', error: message });
      logger.warn('AI', `Model ${id}: no tag suggestions. ${message}`);
      const e = new ai.AiError(message, { code: err.code, failures: err.failures });
      e.status = err.code === 'none' ? 409 : 502;
      throw e;
    }
  })();
  running.set(id, job);
  try { return await job; } finally { running.delete(id); }
}

const DRAFT_PICTURE_TYPES = {
  'image/png': b => b.length > 8 && b[0] === 0x89 && b[1] === 0x50,
  'image/jpeg': b => b.length > 3 && b[0] === 0xff && b[1] === 0xd8,
  'image/webp': b => b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP',
  'image/gif': b => b.length > 6 && b.toString('ascii', 0, 3) === 'GIF'
};

/**
 * Suggestions for a model that is not made yet (the New Model dialog): the picture the
 * browser made of its files, the name and description typed so far and the file names.
 * Nothing is stored. A description is asked for only when none was typed. Returns
 * { name, description, tags: [{name, existing}], category, provider, used_picture }.
 */
async function suggestDraft({ name = '', description = '', fileNames = [], picture = null, provider = null, userId = null, opts = {} } = {}) {
  const s = readSettings(userId);
  const toAsk = providersToAsk(s, provider);
  let image = null;
  if (picture && picture.buffer && picture.buffer.length) {
    const check = DRAFT_PICTURE_TYPES[picture.mimetype];
    if (!check || !check(picture.buffer)) { const e = new Error('The picture must be a PNG, JPEG, WebP or GIF image'); e.status = 400; throw e; }
    image = { mime: picture.mimetype, base64: picture.buffer.toString('base64') };
  }
  const ctx = {
    existingTags: all('SELECT t.name FROM tags t LEFT JOIN model_tags mt ON mt.tag_id = t.id GROUP BY t.id ORDER BY COUNT(mt.model_id) DESC, t.name').map(r => r.name),
    existingCategories: all('SELECT name FROM categories ORDER BY name').map(r => r.name),
    modelTags: [],
    modelCategory: null
  };
  const wantDescription = !String(description || '').trim();
  const request = {
    prompt: ai.buildPrompt({ name, description, existingTags: ctx.existingTags, existingCategories: ctx.existingCategories, hasPicture: Boolean(image), wantDescription, wantName: true, fileNames, rules: s.prompts }),
    image
  };
  try {
    const r = await ai.suggestWith(toAsk, request, withLocal(s, opts));
    const matched = ai.matchExisting({ tags: r.tags, category: r.category }, ctx);
    return {
      name: r.name || null,
      description: wantDescription ? r.description : null,
      tags: matched.tags,
      category: matched.category,
      provider: r.label,
      // Providers tried before the one that answered, and why each failed.
      skipped: r.failures.length ? ai.redact(ai.failureMessage(r.failures), savedKeys(s)) : '',
      used_picture: Boolean(image)
    };
  } catch (err) {
    const message = ai.redact(err.message, savedKeys(s));
    logger.warn('AI', `No suggestions for a new model. ${message}`);
    const e = new ai.AiError(message, { code: err.code, failures: err.failures });
    e.status = err.code === 'none' ? 409 : 502;
    throw e;
  }
}

/** Removes one tag or the category from a model's stored suggestions. */
function dropFromSuggestions(modelId, { tag, category, description }) {
  const row = storedRow(modelId);
  if (!row) return;
  let tags = parseList(row.tags);
  let cat = row.category;
  if (tag) tags = tags.filter(t => t.toLowerCase() !== String(tag).toLowerCase());
  if (category && cat && cat.toLowerCase() === String(category).toLowerCase()) cat = null;
  const desc = description ? null : row.description || null;
  if (!tags.length && !cat && !desc) run('DELETE FROM ai_suggestions WHERE model_id = ?', [modelId]);
  else run("UPDATE ai_suggestions SET tags = ?, category = ?, description = ?, updated_at = datetime('now') WHERE model_id = ?", [JSON.stringify(tags), cat, desc, modelId]);
}

function clearSuggestions(modelId) {
  run('DELETE FROM ai_suggestions WHERE model_id = ?', [modelId]);
}

// ─── New uploads ────────────────────────────────────────────────────────────

/**
 * Called when a model is made by an upload. With "Suggest tags for new uploads" on
 * and a provider turned on, the model waits for suggestions. They are made once it
 * has a picture (see suggestWhenReady), and only kept for its page.
 */
function noteNewModel(modelId) {
  try {
    // The account that added the model asks with its own providers (#67).
    const owner = get('SELECT user_id FROM models WHERE id = ?', [Number(modelId)]);
    const s = readSettings(owner && owner.user_id);
    if (!s.suggestNewUploads || !isAvailable(s)) return false;
    run("INSERT OR IGNORE INTO ai_suggestions (model_id, status) VALUES (?, 'waiting')", [modelId]);
    return true;
  } catch (e) {
    logger.warn('AI', `Could not note model ${modelId} for tag suggestions: ${e.message}`);
    return false;
  }
}

const RENDERED_TYPES = ['stl', '3mf', 'obj', 'step', 'amf', 'glb', 'gltf', 'ply'];

/**
 * Starts the suggestions of a new model that waits for them, once it has a picture.
 * A model with a 3D file but no picture yet waits for the picture the browser
 * makes of it; a model with nothing to draw goes ahead with its name and description.
 */
function suggestWhenReady(modelId) {
  try {
    const id = Number(modelId);
    const row = storedRow(id);
    if (!row || row.status !== 'waiting' || running.has(id)) return false;
    const model = get('SELECT * FROM models WHERE id = ?', [id]);
    if (!model) return false;
    if (!picturePath(model)) {
      const types = all('SELECT DISTINCT file_type FROM files WHERE model_id = ?', [id]).map(r => r.file_type);
      if (!types.length || types.some(t => RENDERED_TYPES.includes(t))) return false;
    }
    suggestForModel(id, { auto: true, userId: model.user_id }).catch(() => { /* kept as failed, and logged */ });
    return true;
  } catch (e) {
    logger.warn('AI', `Could not start tag suggestions for model ${modelId}: ${e.message}`);
    return false;
  }
}

module.exports = {
  rateLimit,
  RATE_WINDOW_MINUTES,
  readSettings,
  patchParts,
  isPersonalKey,
  publicSettings,
  saveSettings,
  testSettings,
  previewPrompt,
  readyProviders,
  modelsFor,
  keyHint,
  isAvailable,
  savedKeys,
  picturePath,
  suggestionView,
  suggestForModel,
  suggestDraft,
  dropFromSuggestions,
  clearSuggestions,
  noteNewModel,
  suggestWhenReady,
  _running: running
};
