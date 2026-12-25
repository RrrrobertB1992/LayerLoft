/**
 * AI tag suggestions (issue #60): asks an AI that can look at pictures for tags
 * and a category for a model, from its picture, name and description.
 *
 * Only free providers are offered: Ollama, which runs on your own computer, and
 * the free tiers of Google Gemini, Groq and OpenRouter (OpenRouter's free models
 * only, whose names end in ":free"). Nothing here is called unless an admin has
 * turned a provider on. The calls are made by the server, so API keys never reach
 * the browser, and keys are taken out of every error message.
 *
 * This file has no database or settings code, so the tests can run it on its own
 * against a local test server. The settings and the stored suggestions are in
 * aiSuggestions.js.
 */

// Every request names LayerLoft. The bot check in front of some of these services (Groq's, for
// one) can turn away a request that carries a generic client's name, like Node's own "node",
// with a 403, which looked like a refused key.
const USER_AGENT = `LayerLoft/${require('../../package.json').version} (+https://github.com/RrrrobertB1992/LayerLoft)`;

const PROVIDERS = [
  { id: 'ollama', label: 'Ollama', needsKey: false, defaultModel: 'llava', timeoutMs: 120000 },
  { id: 'gemini', label: 'Gemini', needsKey: true, defaultModel: 'gemini-2.5-flash', timeoutMs: 45000 },
  { id: 'groq', label: 'Groq', needsKey: true, defaultModel: 'meta-llama/llama-4-scout-17b-16e-instruct', timeoutMs: 45000 },
  { id: 'openrouter', label: 'OpenRouter', needsKey: true, defaultModel: 'google/gemma-3-27b-it:free', timeoutMs: 45000 },
  // Paid: charged to the account that owns the key. Listed after the free ones.
  { id: 'claude', label: 'Claude', needsKey: true, paid: true, defaultModel: 'claude-haiku-5-5', timeoutMs: 45000 }
];
const PROVIDER_IDS = PROVIDERS.map(p => p.id);
const DEFAULT_OLLAMA_URL = 'http://localhost:11434';

// Where the online providers answer. The tests pass their own (opts.endpoints).
const ENDPOINTS = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  groq: 'https://api.groq.com/openai/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  claude: 'https://api.anthropic.com/v1'
};

// Anthropic asks every request to name the version of its API.
const CLAUDE_HEADERS = key => ({ 'x-api-key': key, 'anthropic-version': '2023-06-01' });

const MAX_TAGS = 8;
const MAX_TAG_LENGTH = 40;
const MAX_CATEGORY_LENGTH = 60;
const MAX_DESCRIPTION_LENGTH = 600;

class AiError extends Error {
  constructor(message, extra = {}) {
    super(message);
    this.name = 'AiError';
    Object.assign(this, extra);
  }
}

function providerInfo(id) {
  return PROVIDERS.find(p => p.id === id) || null;
}

/** True when an OpenRouter model name is one of its free models (ends in ":free"). */
function isFreeOpenRouterModel(model) {
  return typeof model === 'string' && /^[^\s:][^\s]*:free$/.test(model);
}

/** Takes every API key out of a text, so it can be shown or logged. */
function redact(text, secrets = []) {
  let out = String(text == null ? '' : text);
  for (const s of secrets) {
    if (s && typeof s === 'string' && s.length >= 4) out = out.split(s).join('[key hidden]');
  }
  // Anything that looks like a key in a URL (?key=...) too.
  return out.replace(/([?&](?:key|api_key|apikey)=)[^&\s"']+/gi, '$1[key hidden]');
}

// The parts of the question an admin can change in Settings > AI. The lists of the library's own
// tags and categories and the line that says how to answer (JSON) are not parts: they stay as
// they are, because the answer is read from that form.
const PROMPT_PARTS = ['tags', 'category', 'description', 'name', 'extra'];
const MAX_PROMPT_PART = 1500;
const PROMPT_DEFAULTS = {
  tags: `Suggest 3 to ${MAX_TAGS} short tags (one to three words each). Start with the subject, kept general ("cat", not "calico cat"; "dragon", "phone stand"), then what kind of print it is or what it is for ("figurine", "desk organizer", "cosplay"). Skip vague tags such as "toy", "model", "3d print" or "multicolor" unless nothing fits better.`,
  category: 'Also pick one category.',
  description: 'Also write two plain sentences: what the model is, then what makes it recognisable (its shape, parts, clothing, markings, pose, expression, or what it is from). Do not mention colours or materials: the picture shows them and many models have none. Be specific to this model, not generic ("a great display piece"), and say nothing about uses unless the name or description does. Describe only what the picture, name and description show: do not invent a size, material, print settings or designer. No markdown, title or list.',
  name: 'Also suggest a short name (two to five words, like a model on a 3D printing site). Keep the current name only if it is already specific; the file names may hint at it.',
  extra: ''
};

/** One part of the question: the admin's text when there is some, else the built-in one. */
function promptPart(rules, part) {
  const custom = rules && typeof rules[part] === 'string' ? rules[part].replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, ' ').trim().slice(0, MAX_PROMPT_PART) : '';
  return custom || PROMPT_DEFAULTS[part];
}

/** The question asked: tags (existing ones first), a category and, when wanted, a description and a name. */
function buildPrompt({ name = '', description = '', existingTags = [], existingCategories = [], hasPicture = false, wantDescription = false, wantName = false, fileNames = [], rules = {} } = {}) {
  const desc = String(description || '').replace(/\s+/g, ' ').trim().slice(0, 1500);
  const tagList = existingTags.slice(0, 300).join(', ');
  const catList = existingCategories.slice(0, 100).join(', ');
  return [
    'You sort a library of 3D printing models.',
    hasPicture ? 'Look at the picture of the model and read its name and description.' : 'Read the name and description of the model (there is no picture).',
    `Name: ${String(name || '').slice(0, 200)}`,
    `Description: ${desc || '(none)'}`,
    fileNames.length ? `Files: ${fileNames.slice(0, 20).map(f => String(f).slice(0, 120)).join(', ')}` : '',
    'If this is clearly something from a known film, game, show, comic or book, use its specific name there in the name, the tags (plus the franchise) and the description: "facehugger egg", not "alien egg". Only when you are confident; otherwise do not guess a franchise.',
    promptPart(rules, 'tags'),
    tagList ? `Use tags from this list of existing tags whenever they fit, written exactly as they are here: ${tagList}. Add a new tag only when none of them fits.` : 'There are no tags in the library yet, so suggest new ones.',
    catList ? `${promptPart(rules, 'category')} Prefer one of these existing categories, written exactly as here: ${catList}. Name a new category only when none of them fits.` : `${promptPart(rules, 'category')} There are no categories yet, so suggest one short category name.`,
    wantDescription ? promptPart(rules, 'description') : '',
    wantName ? promptPart(rules, 'name') : '',
    promptPart(rules, 'extra') ? `More instructions from the owner of this library: ${promptPart(rules, 'extra')}` : '',
    'Answer with JSON only, nothing else, in this form: ' + `{"tags": ["tag one", "tag two"], "category": "Category"${wantDescription ? ', "description": "One or two sentences."' : ''}${wantName ? ', "name": "Short Name"' : ''}}`
  ].filter(Boolean).join('\n');
}

/**
 * A suggested description: plain text on one paragraph, no HTML, no markdown marks, cut at a
 * sentence when it is too long. Symbols are fine (3 < 5 cm, M3 #4, snake_case, 50% & more):
 * only something that looks like an HTML tag leaves the whole description out.
 */
function cleanDescription(value) {
  if (typeof value !== 'string') return null;
  if (/<\/?[a-zA-Z!][^<>]*>/.test(value)) return null;
  let text = value.replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/[*`]+/g, '')                                    // bold, italic and code marks
    .replace(/(^|\s)_+([^_\s][^_]*?)_+(?=\s|$|[.,;:!?])/g, '$1$2') // _emphasis_ (snake_case stays)
    .replace(/^#{1,6}\s+/, '')                                // a heading mark at the start
    .replace(/\s+/g, ' ').trim();
  if (text.length > MAX_DESCRIPTION_LENGTH) {
    const cut = text.slice(0, MAX_DESCRIPTION_LENGTH);
    const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
    text = end > 80 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, '').trim() + '…';
  }
  return text.length >= 3 ? text : null;
}

function cleanText(value, maxLength) {
  // Markup is not a tag: leave it out instead of guessing what was meant.
  if (/[<>]/.test(String(value == null ? '' : value))) return '';
  const text = String(value == null ? '' : value)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/^[\s#"'`*\-•]+|[\s"'`*.,;:]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length && text.length <= maxLength ? text : '';
}

/**
 * Reads the AI's answer: {"tags": [...], "category": "..."}, also inside a ```json
 * block or with text around it. Returns { tags: [names], category: name|null }.
 */
function parseAnswer(text) {
  const raw = String(text == null ? '' : text).replace(/```(?:json)?/gi, '');
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  let obj = null;
  if (start !== -1 && end > start) {
    try { obj = JSON.parse(raw.slice(start, end + 1)); } catch (e) { obj = null; }
  }
  if (!obj || typeof obj !== 'object') {
    // An answer cut off before its closing brace still has its tags: they come first.
    const cut = raw.match(/"tags"\s*:\s*\[([^\]]*)\]/);
    if (cut) {
      try { obj = { tags: JSON.parse(`[${cut[1]}]`) }; } catch (e) { obj = null; }
      const cat = raw.match(/"category"\s*:\s*"([^"]*)"/);
      if (obj && cat) obj.category = cat[1];
    }
  }
  if (!obj || typeof obj !== 'object') return { tags: [], category: null, description: null, name: null };
  let tags = obj.tags;
  if (typeof tags === 'string') tags = tags.split(',');
  if (!Array.isArray(tags)) tags = [];
  const cleanTags = [];
  for (const t of tags.slice(0, 20)) {
    const name = cleanText(typeof t === 'object' && t ? t.name : t, MAX_TAG_LENGTH);
    if (name && !cleanTags.some(x => x.toLowerCase() === name.toLowerCase())) cleanTags.push(name);
  }
  let category = obj.category;
  if (Array.isArray(category)) category = category[0];
  if (category && typeof category === 'object') category = category.name;
  category = cleanText(category, MAX_CATEGORY_LENGTH) || null;
  return { tags: cleanTags, category, description: cleanDescription(obj.description), name: cleanText(obj.name, 100) || null };
}

/**
 * Matches suggested names with what the library already has, ignoring case, so an
 * existing tag or category keeps its own spelling. Tags and the category the model
 * already has are left out. Returns { tags: [{ name, existing }], category: { name, existing } | null }.
 */
function matchExisting({ tags = [], category = null } = {}, { existingTags = [], existingCategories = [], modelTags = [], modelCategory = null } = {}) {
  const byLower = list => new Map(list.filter(Boolean).map(n => [String(n).toLowerCase(), String(n)]));
  const tagMap = byLower(existingTags);
  const catMap = byLower(existingCategories);
  const has = new Set(modelTags.filter(Boolean).map(n => String(n).toLowerCase()));
  const out = [];
  for (const t of tags) {
    const lower = String(t).toLowerCase();
    if (has.has(lower) || out.some(x => x.name.toLowerCase() === lower)) continue;
    out.push(tagMap.has(lower) ? { name: tagMap.get(lower), existing: true } : { name: String(t), existing: false });
    if (out.length >= MAX_TAGS) break;
  }
  let cat = null;
  if (category) {
    const lower = String(category).toLowerCase();
    if (!modelCategory || String(modelCategory).toLowerCase() !== lower) {
      cat = catMap.has(lower) ? { name: catMap.get(lower), existing: true } : { name: String(category), existing: false };
    }
  }
  return { tags: out, category: cat };
}

function hostOf(url) {
  try { return new URL(url).host; } catch (e) { return String(url || ''); }
}

/**
 * The reason for a 401 or 403. Says which status came back and what the service said, so a
 * wrong key can be told from the service turning LayerLoft away (a page of HTML with a 403
 * comes from a bot check, not from the key).
 */
function keyRefusedReason(status, bodyText) {
  let message = '';
  try {
    const j = JSON.parse(bodyText);
    message = (j && (j.error && (j.error.message || j.error) || j.message)) || '';
    if (typeof message !== 'string') message = JSON.stringify(message);
  } catch (e) { message = ''; }
  message = String(message).replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!message && status === 403) return 'the service turned the request away (HTTP 403, not a message about the key)';
  // Groq answers a VPN or a blocked address with a 403 that talks about the network.
  if (status === 403 && /network|vpn|proxy|blocked|country|region|location/i.test(message)) {
    return `the service blocked this network (HTTP 403: ${message}), which is not about your key. Try without a VPN or proxy, or from another network`;
  }
  return `the API key was refused (HTTP ${status}${message ? `: ${message}` : ''})`;
}

/** A plain reason for a failed HTTP answer, without the key. */
function httpReason(provider, status, bodyText, cfg) {
  let message = '';
  try {
    const j = JSON.parse(bodyText);
    message = (j && (j.error && (j.error.message || j.error) || j.message)) || '';
    if (typeof message !== 'string') message = JSON.stringify(message);
  } catch (e) { message = bodyText || ''; }
  // OpenRouter puts the real cause (which upstream provider said no, and why) in error.metadata.raw.
  try {
    const raw = JSON.parse(bodyText).error.metadata.raw;
    if (raw) message = `${message ? message + ': ' : ''}${typeof raw === 'string' ? raw : JSON.stringify(raw)}`;
  } catch (e) { /* no extra detail */ }
  message = String(message).replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '').slice(0, 200);
  const said = message ? `: ${message}` : '';
  if (provider === 'ollama' && status === 404 && /model/i.test(message)) {
    return `the model "${cfg.model}" is not installed (run: ollama pull ${cfg.model})`;
  }
  if (status === 401 || status === 403 || (status === 400 && /api key|api_key/i.test(message))) return keyRefusedReason(status, bodyText);
  if (status === 429) {
    return provider === 'openrouter'
      ? `daily limit or rate limit reached${said} (OpenRouter's free models share one small daily allowance, about 50 requests without credit on the account, and a free model can also be busy; try another free model or wait)`
      : `daily limit or rate limit reached${said}`;
  }
  if (provider === 'claude' && status === 400 && /credit balance/i.test(message)) return 'the Anthropic account has no credit left (add credit in the Anthropic Console)';
  if (status === 402) return provider === 'openrouter' ? 'this model needs paid credits; use a free model' : 'the account has no credit left';
  if (status === 404) return `the model "${cfg.model}" was not found`;
  if (status >= 500) return `the service had a problem (HTTP ${status}${said})${provider === 'openrouter' ? '. A free model is often busy or down; try another' : ''}`;
  return `the request was refused (HTTP ${status}${message ? `: ${message}` : ''})`;
}

function networkReason(provider, err, cfg, timeoutMs) {
  if (err && err.code === 'ELOCALADDRESS') return err.message;
  if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) return `no answer within ${Math.max(1, Math.round(timeoutMs / 1000))} seconds`;
  const code = err && ((err.cause && err.cause.code) || err.code);
  if (provider === 'ollama') {
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return `could not find ${hostOf(cfg.url)}`;
    return `not running at ${hostOf(cfg.url)}`;
  }
  return `could not reach the service${code ? ` (${code})` : ''}`;
}

/**
 * The fetch for an address someone typed (Ollama's): only the Owner may use one on the
 * local network (#67), checked when LayerLoft connects (utils/netGuard.js).
 */
function typedFetch(allowLocal) {
  const { guardedFetch } = require('./netGuard');
  return (url, init) => guardedFetch(url, init, { allowLocal: allowLocal === true });
}

async function postJson(url, headers, body, signal, fetchFn = fetch) {
  const res = await fetchFn(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT, ...headers },
    body: JSON.stringify(body),
    signal
  });
  const text = await res.text();
  return { status: res.status, ok: res.ok, text };
}

/** Sends the question to one provider and returns the text of its answer. */
async function askProvider(cfg, request, { endpoints = ENDPOINTS, signal, allowLocal = false } = {}) {
  const { prompt, image } = request;
  if (cfg.id === 'ollama') {
    const base = String(cfg.url || DEFAULT_OLLAMA_URL).replace(/\/+$/, '');
    const message = { role: 'user', content: prompt };
    if (image) message.images = [image.base64];
    const r = await postJson(`${base}/api/chat`, {}, { model: cfg.model, stream: false, format: 'json', options: { temperature: 0.2 }, messages: [message] }, signal, typedFetch(allowLocal));
    if (!r.ok) return { status: r.status, text: r.text };
    const j = JSON.parse(r.text);
    return { answer: j && j.message ? j.message.content : '' };
  }
  if (cfg.id === 'gemini') {
    const parts = [{ text: prompt }];
    if (image) parts.push({ inline_data: { mime_type: image.mime, data: image.base64 } });
    const url = `${endpoints.gemini}/models/${encodeURIComponent(cfg.model)}:generateContent`;
    const r = await postJson(url, { 'x-goog-api-key': cfg.apiKey }, {
      contents: [{ role: 'user', parts }],
      generationConfig: { temperature: 0.2, responseMimeType: 'application/json' }
    }, signal);
    if (!r.ok) return { status: r.status, text: r.text };
    const j = JSON.parse(r.text);
    if (j && j.promptFeedback && j.promptFeedback.blockReason) throw new AiError(`the answer was blocked (${j.promptFeedback.blockReason})`, { reason: true });
    const cand = j && j.candidates && j.candidates[0];
    return { answer: cand && cand.content && Array.isArray(cand.content.parts) ? cand.content.parts.map(p => p.text || '').join('') : '' };
  }
  if (cfg.id === 'claude') {
    const content = [];
    if (image) content.push({ type: 'image', source: { type: 'base64', media_type: image.mime, data: image.base64 } });
    content.push({ type: 'text', text: prompt });
    // No temperature: the current Claude models refuse it ("temperature is deprecated for this model").
    const r = await postJson(`${endpoints.claude}/messages`, CLAUDE_HEADERS(cfg.apiKey), { model: cfg.model, max_tokens: 900, messages: [{ role: 'user', content }] }, signal);
    if (!r.ok) return { status: r.status, text: r.text };
    const j = JSON.parse(r.text);
    const text = Array.isArray(j && j.content) ? j.content.filter(c => c && c.type === 'text').map(c => c.text || '').join('') : '';
    return { answer: text, why: j && j.stop_reason && !text ? `stopped: ${j.stop_reason}` : '' };
  }
  // Groq and OpenRouter take OpenAI's chat format. With a picture the content is a list of
  // parts; without one it is the plain text, which every model takes. A model that cannot
  // read pictures refuses the list ("content must be a string"), so it is asked again with
  // the text alone.
  const ask = async (withImage) => {
    const content = withImage
      ? [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: `data:${image.mime};base64,${image.base64}` } }]
      : prompt;
    return postJson(`${endpoints[cfg.id]}/chat/completions`, { Authorization: `Bearer ${cfg.apiKey}` }, {
      model: cfg.model,
      temperature: 0.2,
      max_tokens: 900,
      // gpt-oss thinks before it answers; a low effort leaves room for the answer itself.
      ...(cfg.id === 'groq' && /gpt-oss/i.test(cfg.model) ? { reasoning_effort: 'low' } : {}),
      messages: [{ role: 'user', content }]
    }, signal);
  };
  let r = await ask(Boolean(image));
  if (!r.ok && image && r.status === 400 && /content.*must be a string/i.test(r.text)) r = await ask(false);
  if (!r.ok) return { status: r.status, text: r.text };
  const j = JSON.parse(r.text);
  const choice = j && j.choices && j.choices[0];
  const msg = choice && choice.message;
  const why = [choice && choice.finish_reason ? `stopped: ${choice.finish_reason}` : '', msg && msg.refusal ? `refused: ${String(msg.refusal).slice(0, 80)}` : '', msg && !msg.content && (msg.reasoning || msg.reasoning_content) ? 'it only wrote its reasoning' : ''].filter(Boolean).join(', ');
  return { answer: msg ? msg.content : '', why };
}

// ─── The models a provider offers ───────────────────────────────────────────

// Names that are not models for reading a picture and answering in text.
const NOT_CHAT_MODEL = /whisper|tts|guard|embed|moderation|rerank|imagen|veo|lyria/i;

async function getJson(url, headers, signal, fetchFn = fetch) {
  const res = await fetchFn(url, { headers: { 'User-Agent': USER_AGENT, ...headers }, signal });
  const text = await res.text();
  return { status: res.status, ok: res.ok, text };
}

// Gemini models that are not for answering in text from a picture and a question.
const GEMINI_NOT_FOR_TAGS = /image|tts|audio|live|robotics|computer-use|embedding|aqa|learnlm|veo|imagen|lyria|deep-research/i;

/**
 * One Gemini model for the list: its name, a short note on how much free use it is likely
 * to give (Google's list has no limits in it, only the model's kind), and an order that
 * puts the light, stable models first. Returns null for a model that is not for this.
 */
function describeGeminiModel(m) {
  const id = String(m.name || '').replace(/^models\//, '');
  if (!id || GEMINI_NOT_FOR_TAGS.test(id)) return null;
  const preview = /preview|exp/i.test(id);
  let group = 'Other';
  let note = '';
  let rank = 5;
  if (/flash-lite/i.test(id)) { group = 'Flash-Lite: lightest, the most free use'; rank = 1; }
  else if (/flash/i.test(id)) { group = 'Flash: balanced, a good default'; rank = 2; }
  else if (/pro/i.test(id)) { group = 'Pro: strongest, the least free use (some keys get none)'; rank = 3; }
  else if (/gemma/i.test(id)) { group = 'Gemma: open models, usually generous free use'; rank = 4; }
  if (preview) note = 'preview: limits can be tighter and it may go away';
  const tokens = Number(m.inputTokenLimit);
  const size = Number.isFinite(tokens) && tokens > 0 ? `${tokens >= 1000000 ? Math.round(tokens / 1000000) + 'M' : Math.round(tokens / 1000) + 'K'} tokens in` : '';
  return {
    id,
    label: m.displayName ? String(m.displayName) : id,
    group,
    note: [note, size].filter(Boolean).join(', '),
    rank: rank + (preview ? 0.5 : 0)
  };
}

/**
 * Asks one provider which models it offers (and, for the online ones, which the API key
 * may use). Returns { ok: true, models: [{ id, vision }] } or { ok: false, reason }.
 * `vision` is true when the provider says the model takes pictures, false when it says
 * it doesn't, and left out when it doesn't say. OpenRouter lists only free models,
 * because only those can be used. cfg: { id, url (Ollama), apiKey }.
 */
async function listModels(cfg, opts = {}) {
  const info = providerInfo(cfg.id);
  if (!info) return { ok: false, reason: 'unknown provider' };
  if (info.needsKey && !cfg.apiKey && cfg.id !== 'openrouter') return { ok: false, reason: 'no API key' };
  const secrets = [cfg.apiKey].filter(Boolean);
  const endpoints = opts.endpoints || ENDPOINTS;
  const timeoutMs = opts.timeoutMs || 20000;
  try {
    const signal = AbortSignal.timeout(timeoutMs);
    let r;
    let models = [];
    if (cfg.id === 'ollama') {
      const base = String(cfg.url || DEFAULT_OLLAMA_URL).replace(/\/+$/, '');
      r = await getJson(`${base}/api/tags`, {}, signal, typedFetch(opts.allowLocal));
      if (r.ok) models = (JSON.parse(r.text).models || []).map(m => ({ id: m && (m.name || m.model) }));
    } else if (cfg.id === 'gemini') {
      r = await getJson(`${endpoints.gemini}/models?pageSize=1000`, { 'x-goog-api-key': cfg.apiKey }, signal);
      if (r.ok) {
        models = (JSON.parse(r.text).models || [])
          .filter(m => m && Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
          .map(m => describeGeminiModel(m))
          .filter(Boolean);
      }
    } else if (cfg.id === 'claude') {
      r = await getJson(`${endpoints.claude}/models?limit=1000`, CLAUDE_HEADERS(cfg.apiKey), signal);
      if (r.ok) models = (JSON.parse(r.text).data || []).filter(m => m && m.id).map(m => ({ id: m.id, ...(m.display_name ? { label: String(m.display_name) } : {}) }));
    } else if (cfg.id === 'groq') {
      r = await getJson(`${endpoints.groq}/models`, { Authorization: `Bearer ${cfg.apiKey}` }, signal);
      if (r.ok) models = (JSON.parse(r.text).data || []).filter(m => m && m.active !== false).map(m => ({ id: m.id, ...(/llama-4|vision|scout|maverick/i.test(m.id) ? { vision: true } : /gpt-oss|llama-3|llama3|mixtral|allam/i.test(m.id) ? { vision: false } : {}) }));
    } else {
      // OpenRouter: the list is public; a key is sent when there is one.
      r = await getJson(`${endpoints.openrouter}/models`, cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}, signal);
      if (r.ok) {
        models = (JSON.parse(r.text).data || []).filter(m => m && isFreeOpenRouterModel(m.id)).map(m => {
          const input = m.architecture && m.architecture.input_modalities;
          return { id: m.id, ...(m.name ? { label: String(m.name) } : {}), ...(Array.isArray(input) ? { vision: input.includes('image') } : {}) };
        });
      }
    }
    if (!r.ok) {
      const reason = (r.status === 401 || r.status === 403) ? keyRefusedReason(r.status, r.text)
        : r.status === 429 ? 'daily limit or rate limit reached'
        : r.status >= 500 ? `the service had a problem (HTTP ${r.status})`
        : `the list was refused (HTTP ${r.status})`;
      return { ok: false, reason: redact(reason, secrets) };
    }
    const seen = new Set();
    models = models.filter(m => typeof m.id === 'string' && m.id && !NOT_CHAT_MODEL.test(m.id) && !seen.has(m.id) && seen.add(m.id));
    models.sort((a, b) => (a.rank || 0) - (b.rank || 0) || a.id.localeCompare(b.id));
    return { ok: true, models, ...(cfg.id === 'gemini' ? { help_url: 'https://ai.google.dev/gemini-api/docs/rate-limits', help: 'Google does not list free limits in the model list. They differ per model and per project: see the link for the numbers, or AI Studio for yours.' } : {}) };
  } catch (err) {
    if (err instanceof SyntaxError) return { ok: false, reason: 'the list could not be read' };
    return { ok: false, reason: redact(networkReason(cfg.id, err, cfg, timeoutMs), secrets) };
  }
}

/**
 * Tries one provider. Returns { ok: true, tags, category } or { ok: false, reason }.
 * cfg: { id, label, model, url (Ollama), apiKey (online providers) }.
 */
async function tryProvider(cfgIn, request, opts = {}) {
  // A model with a picture goes to the picture model (cfg.model). One without goes to the
  // text model when one is set, so a picture is never sent to a model that cannot read it
  // and a plain text question does not use up a picture model's allowance.
  const cfg = (!request.image && cfgIn.textModel) ? { ...cfgIn, model: cfgIn.textModel } : cfgIn;
  const info = providerInfo(cfg.id);
  if (!info) return { ok: false, reason: 'unknown provider' };
  const secrets = [cfg.apiKey].filter(Boolean);
  if (info.needsKey && !cfg.apiKey) return { ok: false, reason: 'no API key' };
  if (!cfg.model) return { ok: false, reason: 'no model name' };
  if (cfg.id === 'openrouter' && !isFreeOpenRouterModel(cfg.model)) {
    return { ok: false, reason: `only free models can be used; "${cfg.model}" does not end in :free` };
  }
  const timeoutMs = (opts.timeouts && opts.timeouts[cfg.id]) || info.timeoutMs;
  try {
    const result = await askProvider(cfg, request, { endpoints: opts.endpoints || ENDPOINTS, signal: AbortSignal.timeout(timeoutMs), allowLocal: opts.allowLocal === true });
    if (result.status) return { ok: false, reason: redact(httpReason(cfg.id, result.status, result.text, cfg), secrets) };
    const parsed = parseAnswer(result.answer);
    if (!parsed.tags.length) {
      const began = String(result.answer || '').replace(/\s+/g, ' ').trim().slice(0, 80);
      return { ok: false, reason: redact(`the answer had no tags${began ? ` (it began: "${began}")` : ` (it was empty${result.why ? `; ${result.why}` : ''})`}`, secrets) };
    }
    return { ok: true, tags: parsed.tags, category: parsed.category, description: parsed.description, name: parsed.name };
  } catch (err) {
    if (err instanceof AiError) return { ok: false, reason: redact(err.message, secrets) };
    if (err instanceof SyntaxError) return { ok: false, reason: 'the answer could not be read' };
    return { ok: false, reason: redact(networkReason(cfg.id, err, cfg, timeoutMs), secrets) };
  }
}

/** One message for every provider that failed: "Ollama: not running at localhost:11434. Groq: no API key." */
function failureMessage(failures) {
  return failures.map(f => `${f.label}: ${f.reason}.`).join(' ');
}

/**
 * Tries the providers that are turned on, in the order given, until one answers
 * with tags. Returns { provider, label, tags, category, failures }. Throws an
 * AiError listing why each one failed, or saying that none is turned on.
 */
async function suggestWith(providers, request, opts = {}) {
  // Free providers are always tried before paid ones, whatever the saved order says, so a paid
  // provider is only asked on its own (its button) or once every free one has failed.
  const isPaid = p => Boolean((providerInfo(p.id) || {}).paid);
  const enabled = providers.filter(p => p && p.enabled).sort((a, b) => isPaid(a) - isPaid(b));
  if (!enabled.length) {
    throw new AiError('No AI provider of yours is turned on. Set one up in Settings > AI.', { code: 'none', failures: [] });
  }
  const failures = [];
  for (const cfg of enabled) {
    const info = providerInfo(cfg.id);
    const label = cfg.label || (info && info.label) || cfg.id;
    const r = await tryProvider(cfg, request, opts);
    if (r.ok) return { provider: cfg.id, label, tags: r.tags, category: r.category, description: r.description || null, name: r.name || null, failures };
    failures.push({ provider: cfg.id, label, reason: r.reason });
  }
  throw new AiError(`No AI provider could suggest tags. ${failureMessage(failures)}`, { code: 'failed', failures });
}

module.exports = {
  PROVIDERS,
  PROVIDER_IDS,
  DEFAULT_OLLAMA_URL,
  ENDPOINTS,
  MAX_TAGS,
  AiError,
  providerInfo,
  PROMPT_PARTS,
  PROMPT_DEFAULTS,
  MAX_PROMPT_PART,
  isFreeOpenRouterModel,
  httpReason,
  cleanDescription,
  redact,
  buildPrompt,
  parseAnswer,
  matchExisting,
  tryProvider,
  listModels,
  suggestWith,
  failureMessage
};
