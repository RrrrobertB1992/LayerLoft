/**
 * "Add from link" (#65): adds a model from a model site's page, through the site's
 * official API. Thingiverse is the only site for now.
 *
 * Nothing here calls a site until an admin has turned the feature on in Settings and
 * the account adding the model has saved its own token. Whether the feature is on is
 * kept in DATA_DIR/model-sites.json, readable by the server's user only; each account's
 * token is kept in its own user_settings (#67), so nobody uses another account's token.
 * A token is never sent back to the browser or written to a log.
 *
 * The downloaded files go into data/uploads under temporary names, then into the store
 * through store.adoptModel, the same way an upload does. The temporary files are always
 * removed afterwards. Nothing is written anywhere else.
 *
 * The parts that don't need the database (link parsing, the API client, the mapping and
 * the downloads) load no other LayerLoft module, so the tests can use them directly.
 */
const fs = require('fs');
const path = require('path');
const net = require('net');
const crypto = require('crypto');
const { Transform, Readable } = require('stream');
const { pipeline } = require('stream/promises');

const THINGIVERSE_DEFAULT_API = 'https://api.thingiverse.com';
// Every request to Thingiverse names LayerLoft. A bot check in front of Thingiverse's
// API turns away requests that carry a generic client's name, like Node's own "node",
// with a 403 page, so LayerLoft never sends the default one.
const USER_AGENT = `LayerLoft/${require('../../package.json').version} (+https://github.com/RrrrobertB1992/LayerLoft)`;
const SETTINGS_FILE_NAME = 'model-sites.json';

// Limits for one import. Per file the same as an upload (500 MB).
const LIMITS = {
  apiTimeoutMs: 20 * 1000,
  downloadTimeoutMs: 10 * 60 * 1000,
  maxFileBytes: 500 * 1024 * 1024,
  maxTotalBytes: 2 * 1024 * 1024 * 1024,
  maxImageBytes: 20 * 1024 * 1024,
  maxFiles: 50,
  maxImages: 10,
  maxRedirects: 5,
  maxApiBytes: 5 * 1024 * 1024
};

const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.gif', '.webp'];

/** An error with a message for the person and the HTTP status LayerLoft answers with. */
class ModelSiteError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
    this.expose = true;
  }
}

// ─── Links ──────────────────────────────────────────────────────────────────

const UNSUPPORTED_SITES = [
  { site: 'printables', label: 'Printables', hosts: ['printables.com'] },
  { site: 'makerworld', label: 'MakerWorld', hosts: ['makerworld.com', 'makerworld.com.cn'] }
];

function hostIs(host, domain) {
  return host === domain || host.endsWith('.' + domain);
}

/**
 * Reads a pasted link. Returns { site: 'thingiverse', id, url } for a Thingiverse thing,
 * { site, label, unsupported: true } for Printables and MakerWorld, or null.
 * Takes thingiverse.com/thing:12345 with or without https:// and www., with a tab
 * after it (/files, /comments, #details) or a query.
 */
function parseModelLink(input) {
  if (typeof input !== 'string') return null;
  let text = input.trim();
  if (!text || text.length > 2000) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = 'https://' + text;
  let u;
  try { u = new URL(text); } catch (e) { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.toLowerCase();
  if (hostIs(host, 'thingiverse.com')) {
    const m = /^\/thing:(\d{1,12})(?:\/|$)/i.exec(u.pathname);
    if (!m) return null;
    const id = String(Number(m[1]));
    if (id === '0') return null;
    return { site: 'thingiverse', id, url: `https://www.thingiverse.com/thing:${id}` };
  }
  for (const s of UNSUPPORTED_SITES) {
    if (s.hosts.some(d => hostIs(host, d))) return { site: s.site, label: s.label, unsupported: true };
  }
  return null;
}

// ─── Text ───────────────────────────────────────────────────────────────────

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', deg: '°', times: '×', copy: '©', reg: '®', trade: '™', middot: '·', bull: '•'
};

/** &amp;, &#34; and &#x27; back to characters, in one pass. Unknown names stay. */
function decodeEntities(text) {
  return String(text).replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (whole, code) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      if (!Number.isFinite(n) || n <= 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return '';
      return String.fromCodePoint(n);
    }
    const v = NAMED_ENTITIES[code.toLowerCase()];
    return v !== undefined ? v : whole;
  });
}

/**
 * HTML as plain text: scripts, styles and comments go with their content, every tag is
 * removed (so nothing in it is ever loaded or run), paragraphs, line breaks and list
 * items become new lines, and a link keeps its address after its text.
 */
function htmlToText(input, maxLength = 20000) {
  if (typeof input !== 'string' || !input) return '';
  let s = input.slice(0, 500000);
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<\s*(script|style|iframe|object|embed|noscript|template|svg)\b[\s\S]*?<\s*\/\s*\1\s*>/gi, ' ');
  s = s.replace(/<\s*a\b[^>]*?\bhref\s*=\s*("([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\s*\/\s*a\s*>/gi, (whole, q, h1, h2, inner) => {
    const href = decodeEntities(h1 !== undefined ? h1 : h2).trim();
    const text = inner.replace(/<[^>]*>/g, '').trim();
    if (!/^https?:\/\//i.test(href)) return text;
    return !text || decodeEntities(text) === href ? href : `${text} (${href})`;
  });
  s = s.replace(/<\s*br\s*\/?\s*>/gi, '\n');
  s = s.replace(/<\s*li\b[^>]*>/gi, '\n- ');
  s = s.replace(/<\s*\/?\s*(p|div|h[1-6]|ul|ol|tr|table|blockquote|pre|section|article)\b[^>]*>/gi, '\n');
  s = s.replace(/<\s*\/?\s*[a-z!][^>]*>/gi, '');
  s = decodeEntities(s);
  s = s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
  s = s.split('\n').map(line => line.replace(/[ \t ]+/g, ' ').trim()).join('\n');
  s = s.replace(/\n{3,}/g, '\n\n').trim();
  if (s.length > maxLength) s = s.slice(0, maxLength).trimEnd() + '…';
  return s;
}

/** An address that is safe to keep in a Markdown link or picture: http(s) (or mailto for a link), nothing that breaks the Markdown. */
function markdownUrl(value, { mail = false } = {}) {
  const url = decodeEntities(String(value || '')).trim().replace(/[\u0000-\u001f\u007f]+/g, '').replace(/\s+/g, '%20').slice(0, 2000);
  if (!(mail ? /^(https?:\/\/|mailto:)/i : /^https?:\/\//i).test(url)) return '';
  return url.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/\*/g, '%2A').replace(/`/g, '%60').replace(/~/g, '%7E').replace(/\[/g, '%5B').replace(/\]/g, '%5D').replace(/</g, '%3C').replace(/>/g, '%3E').replace(/"/g, '%22');
}

/**
 * HTML as the Markdown LayerLoft shows (headings, bold, italic, strikethrough, lists, links,
 * pictures, code, rules), so a description keeps its look. Nothing of the HTML is kept:
 * scripts, styles, frames, comments, event attributes, inline CSS and every tag that has no
 * Markdown form are removed, and a link or picture is kept only with an http(s) address (a
 * mailto for a link). LayerLoft also escapes the text when it shows it.
 */
function htmlToMarkdown(input, maxLength = 20000) {
  if (typeof input !== 'string' || !input) return '';
  let s = input.slice(0, 500000);
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<\s*(script|style|iframe|object|embed|noscript|template|svg|form|textarea|select|button|head)\b[\s\S]*?<\s*\/\s*\1\s*>/gi, ' ');
  // Code first, kept apart so nothing below changes what is inside it.
  const kept = [];
  const keep = text => `\u0000${kept.push(text) - 1}\u0000`;
  const plain = html => decodeEntities(html.replace(/<[^>]*>/g, '')).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
  s = s.replace(/<\s*pre\b[^>]*>([\s\S]*?)<\s*\/\s*pre\s*>/gi, (m, code) => `\n\n${keep('```\n' + plain(code.replace(/<\s*br\s*\/?\s*>/gi, '\n')).replace(/```/g, "'''").replace(/\r\n?/g, '\n').trim() + '\n```')}\n\n`);
  s = s.replace(/<\s*code\b[^>]*>([\s\S]*?)<\s*\/\s*code\s*>/gi, (m, code) => { const t = plain(code).replace(/`/g, "'").replace(/\s+/g, ' ').trim(); return t ? keep('`' + t + '`') : ''; });
  // Links and pictures.
  s = s.replace(/<\s*img\b([^>]*)>/gi, (m, attrs) => {
    const src = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    const alt = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    const url = src ? markdownUrl(src[1] !== undefined ? src[1] : src[2]) : '';
    if (!url) return '';
    const text = decodeEntities(alt ? (alt[1] !== undefined ? alt[1] : alt[2]) : '').replace(/[\[\]()*`~\n\r]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150);
    return `\n\n![${text}](${url})\n\n`;
  });
  s = s.replace(/<\s*a\b([^>]*)>([\s\S]*?)<\s*\/\s*a\s*>/gi, (m, attrs, inner) => {
    const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    const url = href ? markdownUrl(href[1] !== undefined ? href[1] : href[2], { mail: true }) : '';
    const text = inner.replace(/<\s*br\s*\/?\s*>/gi, ' ');
    // A picture inside a link stays a picture (its own line); the text of other links is plain.
    const pictures = text.match(/!\[[^\]]*\]\([^)]*\)/g);
    const label = decodeEntities(text.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/<[^>]*>/g, '')).replace(/[\[\]*`~]+/g, '').replace(/\s+/g, ' ').trim();
    const link = !url ? label : (pictures && !label ? '' : `[${label || url}](${url})`);
    return pictures ? `\n\n${pictures.join('\n\n')}\n\n${link}` : link;
  });
  // Emphasis (the text inside is trimmed, so no mark sits next to a space).
  const mark = (re, open, close) => { s = s.replace(re, (m, a, b) => { const t = (b === undefined ? a : b).trim(); return t ? `${open}${t}${close}` : ''; }); };
  mark(/<\s*(strong|b)\b[^>]*>([\s\S]*?)<\s*\/\s*\1\s*>/gi, '**', '**');
  mark(/<\s*(em|i)\b[^>]*>([\s\S]*?)<\s*\/\s*\1\s*>/gi, '*', '*');
  mark(/<\s*(del|s|strike)\b[^>]*>([\s\S]*?)<\s*\/\s*\1\s*>/gi, '~~', '~~');
  // Headings (LayerLoft shows four levels).
  s = s.replace(/<\s*h([1-6])\b[^>]*>([\s\S]*?)<\s*\/\s*h\1\s*>/gi, (m, n, inner) => {
    const t = inner.replace(/<\s*br\s*\/?\s*>/gi, ' ').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    return t ? `\n\n${'#'.repeat(Math.min(Number(n), 4))} ${t}\n\n` : '';
  });
  // Lists: numbers for an ordered list, dashes for the rest. Nested lists are flattened.
  s = s.replace(/<\s*ol\b[^>]*>([\s\S]*?)<\s*\/\s*ol\s*>/gi, (m, inner) => { let n = 0; return '\n\n' + inner.replace(/<\s*li\b[^>]*>/gi, () => `\n${++n}. `) + '\n\n'; });
  s = s.replace(/<\s*li\b[^>]*>/gi, '\n- ');
  s = s.replace(/<\s*hr\b[^>]*>/gi, '\n\n---\n\n');
  s = s.replace(/<\s*br\s*\/?\s*>/gi, '\n');
  s = s.replace(/<\s*(td|th)\b[^>]*>/gi, '').replace(/<\s*\/\s*(td|th)\s*>/gi, ' | ');
  s = s.replace(/<\s*\/?\s*(p|div|ul|ol|tr|table|thead|tbody|blockquote|section|article|figure|figcaption|h[1-6]|dl|dt|dd)\b[^>]*>/gi, '\n\n');
  s = s.replace(/<\s*\/?\s*[a-z!][^>]*>/gi, '');
  s = decodeEntities(s);
  s = s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, c => (c === '\u0000' ? c : ''));
  s = s.split('\n').map(line => line.replace(/[ \t\u00a0]+/g, ' ').trim().replace(/ ?\|$/, '')).join('\n');
  s = s.replace(/\u0000(\d+)\u0000/g, (m, i) => kept[Number(i)] || '');
  s = s.replace(/\n{3,}/g, '\n\n').trim();
  if (s.length > maxLength) {
    const cut = s.slice(0, maxLength);
    const at = cut.lastIndexOf('\n');
    s = (at > maxLength / 2 ? cut.slice(0, at) : cut).trimEnd() + '\n…';
    // A code block cut in half is closed again.
    if ((s.match(/```/g) || []).length % 2) s = s.replace(/\n…$/, '\n```\n…');
  }
  return s;
}

/** One line of plain text, at most max characters, or ''. */
function oneLine(value, max = 200) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return htmlToText(String(value)).replace(/\s+/g, ' ').trim().slice(0, max);
}

/** A file name with no folders, no characters a file system refuses, and a length limit. */
function safeFileName(value) {
  let name = typeof value === 'string' ? value : '';
  name = name.split(/[\\/]/).pop().replace(/[<>:"|?*\u0000-\u001f\u007f]/g, '_').trim();
  if (!name || name === '.' || name === '..') return '';
  if (name.length > 150) {
    const ext = path.extname(name).slice(0, 12);
    name = name.slice(0, 150 - ext.length) + ext;
  }
  return name;
}

// ─── Thingiverse API ────────────────────────────────────────────────────────

/** The API address: https://api.thingiverse.com, or THINGIVERSE_API_URL (for tests). */
function thingiverseApiBase() {
  const raw = process.env.THINGIVERSE_API_URL;
  if (raw) {
    try {
      const u = new URL(raw);
      if (u.protocol === 'https:' || u.protocol === 'http:') return u.origin + u.pathname.replace(/\/+$/, '');
    } catch (e) { /* not an address: use the real API */ }
  }
  return THINGIVERSE_DEFAULT_API;
}

/**
 * Whether an answer came from the bot check in front of Thingiverse (Cloudflare's
 * "Just a moment..." page) and not from Thingiverse's API. Such an answer says nothing
 * about the thing or the token. Cloudflare marks it with cf-mitigated: challenge; the
 * API itself always answers with JSON, so a 403 or 503 with an HTML page is one too.
 */
function isBotCheck(res) {
  if (/challenge/i.test(res.headers.get('cf-mitigated') || '')) return true;
  if (res.status !== 403 && res.status !== 503) return false;
  return /text\/html/i.test(res.headers.get('content-type') || '');
}

const BOT_CHECK_MESSAGE = 'Thingiverse\'s bot protection stopped LayerLoft\'s request before it reached Thingiverse, so this says nothing about the thing or the App Token. Try again in a few minutes. If it keeps happening, the server\'s internet address may be blocked by Thingiverse.';

/** The error text in a JSON answer, or ''. Never more than one short line. */
async function errorText(res) {
  try {
    const text = (await res.text()).slice(0, 4000);
    const data = JSON.parse(text);
    if (data && typeof data === 'object') {
      for (const key of ['error', 'message', 'detail']) {
        if (typeof data[key] === 'string' && data[key].trim()) return oneLine(data[key], 200);
      }
    }
  } catch (e) { /* not JSON */ }
  return '';
}

async function readJsonLimited(res, maxBytes) {
  const len = Number(res.headers.get('content-length'));
  if (Number.isFinite(len) && len > maxBytes) {
    if (res.body) res.body.cancel().catch(() => {});
    throw new ModelSiteError(502, 'Thingiverse sent an answer that is too large.');
  }
  const text = await res.text();
  if (text.length > maxBytes) throw new ModelSiteError(502, 'Thingiverse sent an answer that is too large.');
  try { return JSON.parse(text); } catch (e) {
    throw new ModelSiteError(502, 'Thingiverse sent an answer LayerLoft could not read. Try again later.');
  }
}

/**
 * A client for Thingiverse's REST API. Every call sends the App Token as a bearer token
 * and is answered with JSON, or fails with a ModelSiteError that says what went wrong.
 */
function thingiverseClient({ token, baseUrl = thingiverseApiBase(), limits = LIMITS } = {}) {
  if (!token) throw new ModelSiteError(400, 'There is no Thingiverse App Token. Add your own in Settings, Model Sites.');

  async function apiGet(apiPath, { what = 'thing' } = {}) {
    let res;
    try {
      res = await fetch(baseUrl + apiPath, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'User-Agent': USER_AGENT },
        redirect: 'error',
        signal: AbortSignal.timeout(limits.apiTimeoutMs)
      });
    } catch (e) {
      if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw new ModelSiteError(504, 'Thingiverse did not answer in time. Try again later.');
      throw new ModelSiteError(502, 'LayerLoft could not reach Thingiverse. Check the server\'s internet connection and try again.');
    }
    if (isBotCheck(res)) {
      if (res.body) res.body.cancel().catch(() => {});
      throw new ModelSiteError(502, BOT_CHECK_MESSAGE);
    }
    if (res.status === 401) {
      if (res.body) res.body.cancel().catch(() => {});
      throw new ModelSiteError(502, 'Thingiverse turned down the App Token: it is wrong or no longer valid. Check your token in Settings, Model Sites. It has to be the App Token from your app on thingiverse.com/apps, not the Client ID or the Client Secret.');
    }
    if (res.status === 403) {
      // Thingiverse's own refusal. Its words go in the message, so the person sees
      // what Thingiverse said and not only LayerLoft's guess.
      const said = await errorText(res);
      const because = said && !/^forbidden$/i.test(said) ? ` Thingiverse said: "${said}".` : '';
      throw new ModelSiteError(403, (what === 'files'
        ? 'Thingiverse doesn\'t let this thing\'s files be downloaded: it may be private, or only for people signed in to Thingiverse.'
        : 'Thingiverse doesn\'t let LayerLoft see this thing: it may be private, or only for people signed in to Thingiverse.') + because);
    }
    if (res.status === 404 || res.status === 410) {
      if (res.body) res.body.cancel().catch(() => {});
      throw new ModelSiteError(404, 'Thingiverse has no thing at this link. It may have been removed, or the link is wrong.');
    }
    if (res.status === 429) {
      if (res.body) res.body.cancel().catch(() => {});
      throw new ModelSiteError(429, 'Thingiverse is limiting requests right now. Try again in a few minutes.');
    }
    if (!res.ok) {
      if (res.body) res.body.cancel().catch(() => {});
      throw new ModelSiteError(502, `Thingiverse answered with an error (${res.status}). Try again later.`);
    }
    const data = await readJsonLimited(res, limits.maxApiBytes);
    // Some answers say what went wrong in the body.
    if (data && typeof data === 'object' && !Array.isArray(data) && typeof data.error === 'string' && data.error) {
      if (/not\s*found/i.test(data.error)) throw new ModelSiteError(404, 'Thingiverse has no thing at this link. It may have been removed, or the link is wrong.');
      throw new ModelSiteError(502, `Thingiverse could not give this thing: ${oneLine(data.error, 200)}`);
    }
    return data;
  }

  const id = value => encodeURIComponent(String(value));
  return {
    baseUrl,
    getThing: thingId => apiGet(`/things/${id(thingId)}`),
    getFiles: thingId => apiGet(`/things/${id(thingId)}/files`, { what: 'files' }),
    getImages: thingId => apiGet(`/things/${id(thingId)}/images`),
    getTags: thingId => apiGet(`/things/${id(thingId)}/tags`)
  };
}

/**
 * Says why a thing can't be added, or null when it can. Thingiverse marks things that
 * are private, not published yet, or removed by a moderator.
 */
function thingProblem(thing) {
  if (!thing || typeof thing !== 'object' || Array.isArray(thing)) return 'Thingiverse sent no details for this thing.';
  const yes = v => v === true || v === 1 || v === '1' || v === 'true';
  const no = v => v === false || v === 0 || v === '0' || v === 'false';
  if (yes(thing.is_private)) return 'This thing is private on Thingiverse, so it can\'t be added.';
  if (no(thing.is_published)) return 'This thing isn\'t published on Thingiverse yet, so it can\'t be added.';
  if (yes(thing.is_banned) || yes(thing.is_deleted) || yes(thing.deleted)) return 'This thing was removed from Thingiverse, so it can\'t be added.';
  if (yes(thing.is_purchase_required) || yes(thing.requires_purchase)) return 'This thing has to be bought on Thingiverse, so it can\'t be added.';
  return null;
}

function asArray(value) {
  if (Array.isArray(value)) return value;
  // Some list answers come wrapped, e.g. { hits: [...] } or { items: [...] }.
  if (value && typeof value === 'object') {
    for (const key of ['hits', 'items', 'files', 'images', 'tags', 'data']) {
      if (Array.isArray(value[key])) return value[key];
    }
  }
  return [];
}

function httpUrl(value) {
  if (typeof value !== 'string' || !value) return null;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch (e) { return null; }
}

/** The best picture address of a Thingiverse image: the large display size, else the largest given. */
function imageUrl(image) {
  if (!image || typeof image !== 'object') return null;
  const sizes = Array.isArray(image.sizes) ? image.sizes.filter(s => s && typeof s === 'object' && httpUrl(s.url)) : [];
  const order = ['large', 'medium', 'small', 'tiny'];
  for (const type of ['display', 'preview']) {
    for (const size of order) {
      const hit = sizes.find(s => s.type === type && s.size === size);
      if (hit) return httpUrl(hit.url);
    }
  }
  if (sizes.length) return httpUrl(sizes[0].url);
  return null;
}

/**
 * The "Post-Printing" part of a thing (Thingiverse lists the parts of a thing's page in
 * details_parts), as Markdown, or ''. The part is found by its name; its text may be one HTML
 * string or a list or object holding strings, so every text inside it is used.
 */
const POST_PART = /post[\s_-]*(print|process)/i;
const PICTURE_ADDRESS = /^https?:\/\/\S+\.(png|jpe?g|gif|webp)(\?\S*)?$/i;

function postProcessingOf(thing) {
  const texts = [];
  // A picture (an address, or an object with sizes like the thing's own pictures) becomes an <img>
  // for htmlToMarkdown, which keeps only http(s) addresses.
  const picture = url => { if (httpUrl(url)) texts.push(`<img src="${String(url).replace(/"/g, '%22')}">`); };
  const gather = (v, depth = 0) => {
    if (depth > 5 || texts.length > 50) return;
    if (typeof v === 'string') { if (PICTURE_ADDRESS.test(v.trim())) picture(v.trim()); else if (v.trim() && !/^(?!https?:)[a-z][a-z0-9+.-]*:\S*$/i.test(v.trim())) texts.push(v); return; }
    if (Array.isArray(v)) { for (const x of v) gather(x, depth + 1); return; }
    if (v && typeof v === 'object') {
      const own = imageUrl(v);
      if (own) { picture(own); return; }
      for (const k of ['title', 'body', 'text', 'content', 'description', 'html', 'value', 'data', 'image', 'images', 'url', 'src', 'image_url', 'full_url', 'large', 'display_url']) if (k in v) gather(v[k], depth + 1);
    }
  };
  for (const part of asArray(thing && thing.details_parts)) {
    if (!part || typeof part !== 'object') continue;
    if (POST_PART.test(`${part.name || ''} ${part.type || ''}`)) gather(part.data !== undefined ? part.data : part, 0);
  }
  return htmlToMarkdown(texts.join('\n\n'));
}

/**
 * What a Post-Printing part is made of, with no content: names and kinds only ("data: array(1) of
 * object{image_id: number}"). Logged when a part gave nothing, so its real form can be learned.
 */
function postPartShapes(thing) {
  const shape = (v, depth = 0) => {
    if (v === null) return 'null';
    if (Array.isArray(v)) return `array(${v.length})${v.length && depth < 4 ? ` of ${shape(v[0], depth + 1)}` : ''}`;
    if (typeof v === 'object') return depth < 4 ? `object{${Object.keys(v).slice(0, 12).map(k => `${String(k).slice(0, 30)}: ${shape(v[k], depth + 1)}`).join(', ')}}` : 'object';
    return typeof v;
  };
  return asArray(thing && thing.details_parts).filter(p => p && typeof p === 'object' && POST_PART.test(`${p.name || ''} ${p.type || ''}`)).map(p => shape(p));
}

/**
 * Turns Thingiverse's answers into what LayerLoft keeps. Field names are checked one by
 * one, so a missing or odd field is left out instead of breaking the import.
 */
function mapThing(thingId, thing, { files = [], images = [], tags = [] } = {}) {
  const creatorObj = thing && typeof thing.creator === 'object' && thing.creator ? thing.creator : {};
  const fullName = [creatorObj.first_name, creatorObj.last_name].filter(v => typeof v === 'string' && v.trim()).join(' ');
  const creator = oneLine(creatorObj.name || creatorObj.username || fullName || (typeof thing.creator === 'string' ? thing.creator : ''), 200);

  const descriptionRaw = typeof thing.description_html === 'string' && thing.description_html.trim()
    ? thing.description_html
    : (typeof thing.description === 'string' ? thing.description : '');
  const instructionsRaw = typeof thing.instructions_html === 'string' && thing.instructions_html.trim()
    ? thing.instructions_html
    : (typeof thing.instructions === 'string' ? thing.instructions : '');

  const tagNames = [];
  const seenTags = new Set();
  const tagSource = asArray(tags).length ? asArray(tags) : asArray(thing.tags);
  for (const t of tagSource) {
    const name = oneLine(typeof t === 'string' ? t : (t && (t.name || t.tag)) || '', 50);
    if (!name || seenTags.has(name.toLowerCase())) continue;
    seenTags.add(name.toLowerCase());
    tagNames.push(name);
    if (tagNames.length >= 30) break;
  }

  const defaultImageId = thing.default_image && typeof thing.default_image === 'object' ? thing.default_image.id : null;
  const pictures = [];
  for (const img of asArray(images)) {
    const url = imageUrl(img);
    if (!url) continue;
    const given = safeFileName(img.name);
    let ext = path.extname(new URL(url).pathname).toLowerCase();
    if (!IMAGE_EXTENSIONS.includes(ext)) ext = path.extname(given).toLowerCase();
    if (!IMAGE_EXTENSIONS.includes(ext)) continue;
    const stem = (given ? path.basename(given, path.extname(given)) : '') || 'picture';
    pictures.push({ url, name: `${stem}${ext}`, isDefault: defaultImageId != null && img.id === defaultImageId });
  }
  // The main picture first, so it is kept when there are more than the limit.
  pictures.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
  if (pictures.length) pictures[0].isDefault = true;

  const fileList = [];
  for (const f of asArray(files)) {
    if (!f || typeof f !== 'object') continue;
    const name = safeFileName(f.name);
    // download_url goes through the API (with the token); direct_url, when given, is
    // the file host's own address, tried if the first one fails.
    const urls = [...new Set([httpUrl(f.download_url), httpUrl(f.direct_url)].filter(Boolean))];
    const size = f.size != null && f.size !== '' && Number.isFinite(Number(f.size)) && Number(f.size) >= 0 ? Number(f.size) : null;
    fileList.push({ name, url: urls[0] || null, fallbackUrl: urls[1] || null, size });
  }

  return {
    thingId: String(thingId),
    name: oneLine(thing.name, 200) || `Thingiverse thing ${thingId}`,
    description: htmlToMarkdown(descriptionRaw),
    printTips: [htmlToMarkdown(instructionsRaw), (() => { const post = postProcessingOf(thing); return post ? `## Post-Processing\n\n${post}` : ''; })()].filter(Boolean).join('\n\n'),
    creator,
    license: oneLine(thing.license, 200),
    sourceUrl: `https://www.thingiverse.com/thing:${thingId}`,
    tags: tagNames,
    pictures: pictures.slice(0, LIMITS.maxImages),
    files: fileList
  };
}

// ─── Downloads ──────────────────────────────────────────────────────────────

/**
 * The headers for one download request: LayerLoft's name always, and the App Token to
 * the API's own address only.
 */
function downloadHeaders(url, apiOrigin, token) {
  const headers = { 'User-Agent': USER_AGENT };
  if (new URL(url).origin === apiOrigin && token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

function isLocalHost(hostname) {
  const h = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return h === 'localhost' || h.endsWith('.localhost') || net.isIP(h) !== 0;
}

/**
 * Downloads one file to dest. Redirects are followed by hand, at most limits.maxRedirects
 * times, and only to https addresses on a named host (or to the API's own address). The
 * App Token is only sent to the API itself, never to the host a redirect leads to.
 * Stops with an error when the file is larger than maxBytes or takes too long.
 */
async function downloadFile(url, dest, { token = null, apiBase = thingiverseApiBase(), maxBytes = LIMITS.maxFileBytes, timeoutMs = LIMITS.downloadTimeoutMs, maxRedirects = LIMITS.maxRedirects } = {}) {
  const apiOrigin = new URL(apiBase).origin;
  const signal = AbortSignal.timeout(timeoutMs);
  let current = url;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    let u;
    try { u = new URL(current); } catch (e) { throw new Error('the download address is not valid'); }
    const fromApi = u.origin === apiOrigin;
    if (!fromApi && (u.protocol !== 'https:' || isLocalHost(u.hostname))) {
      throw new Error('the download leads to an address that isn\'t https on a named host');
    }
    let res;
    try {
      res = await fetch(u.href, {
        headers: downloadHeaders(u.href, apiOrigin, token),
        redirect: 'manual',
        signal
      });
    } catch (e) {
      if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw new Error('the download took too long');
      throw new Error('the file could not be downloaded');
    }
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (res.body) res.body.cancel().catch(() => {});
      if (!location) throw new Error('the download was redirected without an address');
      current = new URL(location, u).href;
      continue;
    }
    if (isBotCheck(res)) {
      if (res.body) res.body.cancel().catch(() => {});
      throw new Error('Thingiverse\'s bot protection stopped the download, so this says nothing about the file. Try again in a few minutes');
    }
    if (res.status === 401 || res.status === 403) {
      if (res.body) res.body.cancel().catch(() => {});
      throw new Error('Thingiverse doesn\'t allow this download (it may be only for people signed in to Thingiverse)');
    }
    if (res.status === 404 || res.status === 410) {
      if (res.body) res.body.cancel().catch(() => {});
      throw new Error('the file is no longer on Thingiverse');
    }
    if (!res.ok || !res.body) {
      if (res.body) res.body.cancel().catch(() => {});
      throw new Error(`the download failed (${res.status})`);
    }
    const len = Number(res.headers.get('content-length'));
    if (Number.isFinite(len) && len > maxBytes) {
      res.body.cancel().catch(() => {});
      throw Object.assign(new Error(`it is larger than ${formatMb(maxBytes)}`), { tooLarge: true });
    }
    let bytes = 0;
    const counter = new Transform({
      transform(chunk, enc, cb) {
        bytes += chunk.length;
        if (bytes > maxBytes) cb(Object.assign(new Error(`it is larger than ${formatMb(maxBytes)}`), { tooLarge: true }));
        else cb(null, chunk);
      }
    });
    try {
      await pipeline(Readable.fromWeb(res.body), counter, fs.createWriteStream(dest, { flags: 'wx' }));
    } catch (e) {
      fs.rmSync(dest, { force: true });
      if (e && e.tooLarge) throw e;
      if (signal.aborted) throw new Error('the download took too long');
      throw new Error('the download was cut off');
    }
    return bytes;
  }
  throw new Error('the download was redirected too many times');
}

function formatMb(bytes) {
  return bytes >= 1024 * 1024 * 1024 ? `${Math.round(bytes / (1024 * 1024 * 1024))} GB` : `${Math.round(bytes / (1024 * 1024))} MB`;
}

// ─── Settings ───────────────────────────────────────────────────────────────

function settingsFile() {
  const { DATA_DIR } = require('../config');
  return path.join(DATA_DIR, SETTINGS_FILE_NAME);
}

const THINGIVERSE_TOKEN_KEY = 'thingiverse_token';

/**
 * The site-wide part (Thingiverse on or off, the Owner's choice) is kept in the file.
 * Each account's own App Token is kept in its user_settings (#67), so nobody uses
 * another account's token. `userId` picks whose token comes back ('' for none).
 */
function readSettings(userId = null) {
  let raw = {};
  try { raw = JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) || {}; } catch (e) { raw = {}; }
  const tv = raw.thingiverse && typeof raw.thingiverse === 'object' ? raw.thingiverse : {};
  return {
    thingiverse: {
      enabled: tv.enabled === true,
      token: userId ? (require('./userSettings').getUserSetting(userId, THINGIVERSE_TOKEN_KEY) || '') : ''
    }
  };
}


function writeSettings(settings) {
  const file = settingsFile();
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  // Only the site-wide part: a token is never written to the file again.
  const out = { thingiverse: { enabled: Boolean(settings.thingiverse && settings.thingiverse.enabled) } };
  fs.writeFileSync(tmp, JSON.stringify(out, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch (e) { /* not supported here */ }
}

/**
 * Before 5.0 the token was the site's, in the file. It becomes the Owner's own (#67)
 * and leaves the file. Runs once at start; does nothing when the file holds no token.
 */
function moveSavedTokenToOwner() {
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch (e) { return false; }
  const token = raw && raw.thingiverse && typeof raw.thingiverse.token === 'string' ? raw.thingiverse.token : '';
  if (!raw || !raw.thingiverse || !('token' in raw.thingiverse)) return false;
  const { get } = require('../database');
  const owner = get("SELECT id FROM users ORDER BY CASE WHEN role = 'owner' THEN 0 ELSE 1 END, id LIMIT 1");
  if (token && !owner) return false; // no account yet: keep it until there is one
  const userSettings = require('./userSettings');
  if (token && !userSettings.getUserSetting(owner.id, THINGIVERSE_TOKEN_KEY)) userSettings.setUserSetting(owner.id, THINGIVERSE_TOKEN_KEY, token);
  writeSettings({ thingiverse: { enabled: raw.thingiverse.enabled === true } });
  return Boolean(token);
}

/** What the Settings page sees: whether Thingiverse is on, and whether this account has saved a token (never the token). */
function settingsForAdmin(userId = null) {
  const s = readSettings(userId);
  return { thingiverse_enabled: s.thingiverse.enabled, thingiverse_token_set: Boolean(s.thingiverse.token) };
}

function checkToken(body) {
  if (body.remove_thingiverse_token === true || body.remove_thingiverse_token === 'true') return { remove: true };
  if (body.thingiverse_token === undefined || body.thingiverse_token === null) return {};
  const token = String(body.thingiverse_token).trim();
  if (!token) return {};
  if (!/^[\x21-\x7e]{8,512}$/.test(token)) {
    throw new ModelSiteError(400, 'That doesn\'t look like a Thingiverse App Token. Copy the App Token from your app on thingiverse.com/apps.');
  }
  return { token };
}

/** Whether the body changes this account's own token. */
function changesToken(body = {}) {
  return body.remove_thingiverse_token !== undefined || (body.thingiverse_token !== undefined && body.thingiverse_token !== null && String(body.thingiverse_token).trim() !== '');
}

/**
 * Saves the changes. thingiverse_enabled is the site-wide switch (needs `sitewide`);
 * thingiverse_token replaces this account's own token (an empty value keeps it) and
 * remove_thingiverse_token removes it. Everything is checked before anything is saved.
 */
function updateSettings(body = {}, { userId = null, sitewide = true } = {}) {
  const tokenChange = checkToken(body);
  if (body.thingiverse_enabled !== undefined && !sitewide) throw new ModelSiteError(403, 'Only an admin can turn Add from link on or off');
  if ((tokenChange.token || tokenChange.remove) && !userId) throw new ModelSiteError(401, 'Log in to save a token');
  if (body.thingiverse_enabled !== undefined) {
    const s = readSettings();
    s.thingiverse.enabled = body.thingiverse_enabled === true || body.thingiverse_enabled === 'true';
    writeSettings(s);
  }
  const userSettings = require('./userSettings');
  if (tokenChange.remove) userSettings.deleteUserSetting(userId, THINGIVERSE_TOKEN_KEY);
  else if (tokenChange.token) userSettings.setUserSetting(userId, THINGIVERSE_TOKEN_KEY, tokenChange.token);
  return settingsForAdmin(userId);
}

/** Whether this account can use Add from link: it is on, and the account has its own token. */
function status(userId = null) {
  const s = readSettings(userId);
  return { thingiverse: Boolean(s.thingiverse.enabled && s.thingiverse.token), thingiverse_enabled: s.thingiverse.enabled };
}

// ─── Import ─────────────────────────────────────────────────────────────────

function looksExecutable(filePath) {
  try {
    const buffer = Buffer.alloc(4);
    const fd = fs.openSync(filePath, 'r');
    try { fs.readSync(fd, buffer, 0, 4, 0); } finally { fs.closeSync(fd); }
    const hex = buffer.toString('hex').toUpperCase();
    // MZ, ELF and #! (the same check as uploads)
    return hex.startsWith('4D5A') || hex.startsWith('7F454C46') || hex.startsWith('2321');
  } catch (e) {
    return false;
  }
}

/** A name for the new model that no other model has: "Name", else "Name (2)", "Name (3)", ... */
function freeModelName(name, get) {
  if (!get('SELECT id FROM models WHERE name = ?', [name])) return name;
  for (let n = 2; n < 1000; n++) {
    const candidate = `${name} (${n})`;
    if (!get('SELECT id FROM models WHERE name = ?', [candidate])) return candidate;
  }
  return `${name} (${crypto.randomBytes(3).toString('hex')})`;
}

/**
 * Adds the model at a pasted link. Returns { status: 'stored', modelId, name, files,
 * pictures, skipped } or { status: 'duplicate', modelId, name, added, message }.
 * Throws a ModelSiteError with a message for the person when it can't.
 */
async function importFromLink({ link, userId, categoryId = null }) {
  const parsed = parseModelLink(link);
  if (!parsed) {
    throw new ModelSiteError(400, 'Paste the link of a Thingiverse thing, like https://www.thingiverse.com/thing:12345.');
  }
  if (parsed.unsupported) {
    throw new ModelSiteError(400, `Links from ${parsed.label} aren't supported yet. Only Thingiverse links work for now.`);
  }
  const settings = readSettings(userId);
  if (!settings.thingiverse.enabled) {
    throw new ModelSiteError(403, 'Add from link is turned off. An admin can turn it on in Settings, Model Sites.');
  }
  if (!settings.thingiverse.token) {
    throw new ModelSiteError(403, 'Add from link needs your own Thingiverse App Token. Add it in Settings, Model Sites.');
  }

  const { get, run } = require('../database');
  const { UPLOADS_DIR } = require('../config');
  const { ALLOWED_EXTENSIONS, isRefusedName } = require('../middleware/upload');
  const store = require('./store');

  const token = settings.thingiverse.token;
  const apiBase = thingiverseApiBase();
  const client = thingiverseClient({ token, baseUrl: apiBase });
  const thing = await client.getThing(parsed.id);
  const problem = thingProblem(thing);
  if (problem) throw new ModelSiteError(403, problem);
  const [files, images, tags] = await Promise.all([
    client.getFiles(parsed.id),
    client.getImages(parsed.id).catch(() => []),
    client.getTags(parsed.id).catch(() => [])
  ]);
  const info = mapThing(parsed.id, thing, { files, images, tags });
  const postShapes = postPartShapes(thing);
  if (postShapes.length && !/## Post-Processing/.test(info.printTips)) {
    // The part exists but gave nothing: its make-up (no content) goes to the log to learn from.
    require('./logger').info('Model sites', `Thingiverse thing ${parsed.id}: a Post-Printing part gave no text or picture. Its make-up: ${postShapes.join(' | ')}`);
  }

  // Only the file types an upload takes. The others are listed back as skipped.
  const skipped = [];
  const wanted = [];
  let plannedBytes = 0;
  for (const f of info.files) {
    const label = f.name || '(a file with no name)';
    const ext = path.extname(f.name).toLowerCase();
    if (!f.name || !ALLOWED_EXTENSIONS.includes(ext)) {
      skipped.push({ name: label, reason: `LayerLoft doesn't take ${ext || 'files with no extension'}` });
    } else if (isRefusedName(f.name)) {
      skipped.push({ name: label, reason: 'its name has a program\'s extension in it' });
    } else if (!f.url) {
      skipped.push({ name: label, reason: 'Thingiverse gave no download link for it' });
    } else if (f.size != null && f.size > LIMITS.maxFileBytes) {
      skipped.push({ name: label, reason: `it is larger than ${formatMb(LIMITS.maxFileBytes)}` });
    } else if (wanted.length >= LIMITS.maxFiles) {
      skipped.push({ name: label, reason: `only the first ${LIMITS.maxFiles} files are added` });
    } else if (f.size != null && plannedBytes + f.size > LIMITS.maxTotalBytes) {
      skipped.push({ name: label, reason: `the files together would be larger than ${formatMb(LIMITS.maxTotalBytes)}` });
    } else {
      plannedBytes += f.size || 0;
      wanted.push(f);
    }
  }
  if (!wanted.length) {
    const list = skipped.length ? ` Skipped: ${skipped.map(s => `${s.name} (${s.reason})`).join('; ')}.` : '';
    throw new ModelSiteError(422, `This thing has no files LayerLoft can add.${list}`);
  }

  const temps = [];
  const tempPath = ext => {
    const p = path.join(UPLOADS_DIR, `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${ext}`);
    temps.push(p);
    return p;
  };
  try {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    const newFiles = [];
    const usedNames = new Set();
    const uniqueName = (name, folder = '') => {
      let rel = folder + name;
      const ext = path.extname(name);
      for (let n = 2; usedNames.has(rel.toLowerCase()); n++) rel = `${folder}${name.slice(0, name.length - ext.length)}_${n}${ext}`;
      usedNames.add(rel.toLowerCase());
      return rel;
    };

    let totalBytes = 0;
    for (const f of wanted) {
      const dest = tempPath(path.extname(f.name).toLowerCase());
      const left = LIMITS.maxTotalBytes - totalBytes;
      const opts = { token, apiBase, maxBytes: Math.min(LIMITS.maxFileBytes, left) };
      let bytes;
      try {
        try {
          bytes = await downloadFile(f.url, dest, opts);
        } catch (e) {
          if (e.tooLarge || !f.fallbackUrl) throw e;
          bytes = await downloadFile(f.fallbackUrl, dest, opts);
        }
      } catch (e) {
        if (e.tooLarge) {
          skipped.push({ name: f.name, reason: left < LIMITS.maxFileBytes ? `the files together would be larger than ${formatMb(LIMITS.maxTotalBytes)}` : e.message });
          continue;
        }
        throw new ModelSiteError(502, `LayerLoft could not download ${f.name}: ${e.message}. Nothing was added.`);
      }
      totalBytes += bytes;
      if (looksExecutable(dest)) {
        skipped.push({ name: f.name, reason: 'it looks like a program, not a model file' });
        continue;
      }
      newFiles.push({ path: dest, relPath: uniqueName(f.name) });
    }

    // Pictures are extras: one that can't be downloaded is skipped.
    let coverRel = null;
    let pictureCount = 0;
    for (const pic of info.pictures) {
      const dest = tempPath(path.extname(pic.name).toLowerCase());
      try {
        await downloadFile(pic.url, dest, { token, apiBase, maxBytes: LIMITS.maxImageBytes, timeoutMs: LIMITS.apiTimeoutMs * 3 });
      } catch (e) {
        skipped.push({ name: pic.name, reason: `the picture could not be downloaded: ${e.message}` });
        continue;
      }
      if (looksExecutable(dest)) continue;
      const rel = uniqueName(pic.name, 'images/');
      newFiles.push({ path: dest, relPath: rel });
      pictureCount++;
      if (pic.isDefault || !coverRel) coverRel = rel;
    }

    const modelFiles = newFiles.filter(f => !f.relPath.startsWith('images/'));
    if (!modelFiles.length) {
      throw new ModelSiteError(422, `None of this thing's files could be added. Skipped: ${skipped.map(s => `${s.name} (${s.reason})`).join('; ')}.`);
    }

    // The model, made like the New Model dialog makes one, then its files go into the
    // store the way an upload's do.
    let category = null;
    if (categoryId != null && categoryId !== '') {
      const row = get('SELECT id FROM categories WHERE id = ?', [Number(categoryId)]);
      if (row) category = row.id;
    }
    const name = freeModelName(info.name, get);
    const r = run('INSERT INTO models (name,description,print_tips,source_url,creator,license,category_id,custom_meta,user_id,library_path) VALUES (?,?,?,?,?,?,?,?,?,?)',
      [name, info.description, info.printTips, info.sourceUrl, info.creator || null, info.license || null, category, '{}', userId, null]);
    const modelId = r.lastId;
    for (const tag of info.tags) {
      run('INSERT OR IGNORE INTO tags (name) VALUES (?)', [tag]);
      const t = get('SELECT id FROM tags WHERE name = ?', [tag]);
      if (t) run('INSERT OR IGNORE INTO model_tags (model_id, tag_id) VALUES (?, ?)', [modelId, t.id]);
    }

    let result;
    try {
      result = await store.adoptModel(modelId, {
        newFiles,
        source: { kind: 'modelSite', site: 'thingiverse', thingId: info.thingId, url: info.sourceUrl, names: newFiles.map(f => f.relPath) }
      });
    } catch (e) {
      removeEmptyModel(modelId, run);
      throw e;
    }
    if (result.status === 'duplicate') {
      return {
        status: 'duplicate',
        modelId: result.modelId,
        name: result.name,
        added: result.added || 0,
        skipped,
        message: `This model is already in your library as "${result.name}".` + (result.added ? ` ${result.added} new file(s) were added to it.` : '')
      };
    }
    if (result.status !== 'stored') {
      removeEmptyModel(modelId, run);
      throw new ModelSiteError(409, `These files could not be added: ${result.reason}.`);
    }
    // The thing's main picture is the model's picture.
    if (coverRel) {
      run('UPDATE models SET thumbnail = ? WHERE id = ?', [`files/${coverRel}`, modelId]);
      store.syncMetaFromDb(modelId);
    }
    return { status: 'stored', modelId, name, files: modelFiles.length, pictures: pictureCount, skipped };
  } finally {
    for (const p of temps) fs.rm(p, { force: true }, () => {});
  }
}

/** Removes the model row made for an import that didn't go through (it has no files). */
function removeEmptyModel(modelId, run) {
  try {
    run('DELETE FROM model_tags WHERE model_id = ?', [modelId]);
    run('DELETE FROM models WHERE id = ? AND content_hash IS NULL AND NOT EXISTS (SELECT 1 FROM files WHERE model_id = ?)', [modelId, modelId]);
  } catch (e) { /* leave it */ }
}

module.exports = {
  LIMITS,
  THINGIVERSE_DEFAULT_API,
  USER_AGENT,
  SETTINGS_FILE_NAME,
  ModelSiteError,
  parseModelLink,
  htmlToText,
  htmlToMarkdown,
  postPartShapes,
  decodeEntities,
  thingiverseApiBase,
  thingiverseClient,
  thingProblem,
  isBotCheck,
  mapThing,
  downloadFile,
  downloadHeaders,
  readSettings,
  moveSavedTokenToOwner,
  changesToken,
  settingsFile,
  settingsForAdmin,
  updateSettings,
  status,
  importFromLink
};
