/**
 * Automatic sorting: keyword rules that give an imported model a category and tags.
 *
 * The rules live in DATA_DIR/sorting-rules.json, which is copied from
 * server/sorting/default-rules.json the first time it is needed and is then the
 * owner's to edit. A broken file is reported and the shipped rules are used instead.
 */
const fs = require('fs');
const path = require('path');

const DEFAULT_RULES_PATH = path.join(__dirname, '..', 'sorting', 'default-rules.json');
const DEFAULT_UNSORTED = 'Unsorted';

function rulesPath() {
  // config is loaded here, not at the top, so tests can use classify() without it.
  return process.env.SORTING_RULES_PATH || path.join(require('../config').DATA_DIR, 'sorting-rules.json');
}

/** Lowercase words of a name: splits on anything but letters and digits, and on camelCase. */
function tokenize(text) {
  const spaced = String(text || '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase();
  const words = spaced.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  // "Ender3" or "v2bracket" also count as their letter and number parts.
  const out = [];
  for (const w of words) {
    out.push(w);
    const parts = w.split(/(?<=\p{L})(?=\p{N})|(?<=\p{N})(?=\p{L})/u);
    if (parts.length > 1) out.push(...parts);
  }
  return out;
}

// The words of a keyword, in order. Unlike tokenize(), no extra letter/number parts,
// so "3d printer" stays two words in sequence.
function keywordTokens(text) {
  return String(text || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

function wordMatches(token, kw) {
  return token === kw || token === kw + 's' || token === kw + 'es';
}

/** Does a keyword (one or more words) appear in a list of tokens? */
function containsKeyword(tokens, kwTokens) {
  if (!kwTokens.length) return false;
  const n = kwTokens.length;
  for (let i = 0; i + n <= tokens.length; i++) {
    let ok = true;
    for (let j = 0; j < n; j++) {
      const t = tokens[i + j];
      const k = kwTokens[j];
      if (j === n - 1 ? !wordMatches(t, k) : t !== k) { ok = false; break; }
    }
    if (ok) return true;
  }
  // Also match a two-word keyword written as one word ("board game" in "boardgame").
  if (n > 1) {
    const joined = kwTokens.join('');
    return tokens.some(t => wordMatches(t, joined));
  }
  return false;
}

function cleanList(list) {
  return Array.isArray(list) ? list.map(x => String(x || '').trim()).filter(Boolean) : [];
}

/** Checks and normalises a rules object. Throws with a readable message when it is unusable. */
function compileRules(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('The rules file must hold one JSON object');
  if (raw.rules !== undefined && !Array.isArray(raw.rules)) throw new Error('"rules" must be a list');
  if (raw.tagRules !== undefined && !Array.isArray(raw.tagRules)) throw new Error('"tagRules" must be a list');
  const rules = (raw.rules || []).map((r, i) => {
    if (!r || typeof r.category !== 'string' || !r.category.trim()) throw new Error(`Rule ${i + 1} has no "category"`);
    const keywords = cleanList(r.keywords);
    if (!keywords.length) throw new Error(`Rule ${i + 1} (${r.category}) has no "keywords"`);
    return {
      category: r.category.trim(),
      tags: cleanList(r.tags).map(t => t.toLowerCase()),
      keywords: keywords.map(k => ({ text: k, tokens: keywordTokens(k) }))
    };
  });
  const tagRules = (raw.tagRules || []).map((r, i) => {
    if (!r || typeof r.tag !== 'string' || !r.tag.trim()) throw new Error(`Tag rule ${i + 1} has no "tag"`);
    const keywords = cleanList(r.keywords);
    if (!keywords.length) throw new Error(`Tag rule ${i + 1} (${r.tag}) has no "keywords"`);
    return { tag: r.tag.trim().toLowerCase(), keywords: keywords.map(k => ({ text: k, tokens: keywordTokens(k) })) };
  });
  const unsorted = typeof raw.unsortedCategory === 'string' && raw.unsortedCategory.trim() ? raw.unsortedCategory.trim() : DEFAULT_UNSORTED;
  return { unsortedCategory: unsorted, rules, tagRules };
}

let cache = null; // { mtimeMs, compiled, error, source }

/** Copies the shipped rules into the data folder if there is no rules file yet. */
function ensureRulesFile() {
  const p = rulesPath();
  if (!fs.existsSync(p)) {
    try {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.copyFileSync(DEFAULT_RULES_PATH, p, fs.constants.COPYFILE_EXCL);
    } catch (e) {
      if (e.code !== 'EEXIST') console.warn(`[Sorting] Could not create ${p}: ${e.message}`);
    }
  }
  return p;
}

function compileFrom(raw) {
  return compileRules(raw);
}

/** The rules in use, read again whenever the file changes. */
function loadRules() {
  const p = ensureRulesFile();
  let mtimeMs = -1;
  try { mtimeMs = fs.statSync(p).mtimeMs; } catch (e) { /* missing */ }
  if (cache && cache.path === p && cache.mtimeMs === mtimeMs) return cache;
  let compiled;
  let error = null;
  let source = 'file';
  try {
    compiled = compileFrom(JSON.parse(fs.readFileSync(p, 'utf8')));
  } catch (e) {
    error = `${path.basename(p)}: ${e.message}`;
    console.warn(`[Sorting] ${error}. Using the built-in rules until the file is fixed.`);
    compiled = compileFrom(JSON.parse(fs.readFileSync(DEFAULT_RULES_PATH, 'utf8')));
    source = 'default';
  }
  cache = { path: p, mtimeMs, compiled, error, source };
  return cache;
}

/**
 * The names a model is matched by, nearest first: its own name, its main file name,
 * then its folders from the closest outwards.
 */
function namesFor({ name, mainFile, folders }) {
  const out = [];
  if (name) out.push(String(name));
  if (mainFile) out.push(path.parse(String(mainFile).split(/[\\/]/).pop()).name);
  const parts = [];
  for (const f of folders || []) {
    if (!f) continue;
    for (const seg of String(f).split(/[\\/]+/)) if (seg) parts.push(seg);
  }
  for (const seg of parts.reverse()) if (!out.includes(seg)) out.push(seg);
  return out;
}

/**
 * Sorts one model. Returns { category, tags, matched, reason } where matched is false
 * when no rule matched and category is the unsorted category.
 */
function classify(input, compiled = loadRules().compiled) {
  const names = namesFor(input);
  let category = null;
  let reason = null;
  const tags = new Set();

  for (const n of names) {
    const tokens = tokenize(n);
    if (!tokens.length) continue;
    let best = null;
    compiled.rules.forEach((rule, idx) => {
      for (const kw of rule.keywords) {
        if (!containsKeyword(tokens, kw.tokens)) continue;
        const score = kw.tokens.length;
        if (!best || score > best.score || (score === best.score && idx < best.idx)) {
          best = { score, idx, rule, keyword: kw.text };
        }
      }
    });
    for (const tr of compiled.tagRules) {
      if (tr.keywords.some(kw => containsKeyword(tokens, kw.tokens))) tags.add(tr.tag);
    }
    if (!category && best) {
      category = best.rule.category;
      for (const t of best.rule.tags) tags.add(t);
      reason = `"${best.keyword}" in "${n}"`;
    }
  }
  return {
    category: category || compiled.unsortedCategory,
    tags: [...tags].filter(Boolean).sort(),
    matched: !!category,
    reason
  };
}

function rulesInfo() {
  const c = loadRules();
  return {
    path: c.path,
    source: c.source,
    error: c.error,
    unsortedCategory: c.compiled.unsortedCategory,
    rules: c.compiled.rules.length,
    tagRules: c.compiled.tagRules.length
  };
}

module.exports = {
  tokenize,
  containsKeyword,
  compileRules: compileFrom,
  loadRules,
  classify,
  rulesInfo,
  rulesPath,
  DEFAULT_RULES_PATH
};
