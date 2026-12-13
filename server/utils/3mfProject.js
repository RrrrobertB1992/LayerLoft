/**
 * Reads the project information that a slicer or design program saved inside a
 * 3MF file: title, designer, description, license, copyright, dates and the
 * program that saved it.
 *
 * Only reads. The 3MF is opened, read and closed; it is never changed, moved or
 * written back. Only the top of the 3MF's main model part is unpacked, because the
 * project information comes before the model's shape there, and a slicer project
 * can hold hundreds of megabytes of shape.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const AdmZip = require('adm-zip');

const { LIBRARY_PATH, STORE_PATH, UPLOADS_DIR } = require('../config');
const { confineToAny, validatePathConfinement } = require('../middleware/security');
const { getZipEntryBuffer } = require('./modelHelpers');

// How much of the compressed model part is unpacked to find the project information.
const HEAD_COMPRESSED_BYTES = 64 * 1024;
const MAX_TEXT_LENGTH = 300;
const MAX_DESCRIPTION_LENGTH = 5000;

/**
 * Where a file row's 3MF is on disk, or null when it can't be found or is outside
 * the folders LayerLoft may read. A 3MF inside a ZIP gives the ZIP and the entry.
 * The key changes when the file on disk changes, so cached results go stale.
 */
function locate3mf(file) {
  if (!file) return null;
  try {
    if (file.is_archive_entry && file.library_path && file.library_path.includes('::')) {
      const [zipPath, entryPath] = file.library_path.split('::');
      const confined = confineToAny([LIBRARY_PATH, STORE_PATH], zipPath);
      if (!confined || !fs.existsSync(confined)) return null;
      const st = fs.statSync(confined);
      return { path: confined, entryPath, key: `${confined}:${st.size}:${st.mtimeMs}::${entryPath}` };
    }
    let confined = null;
    if (file.library_path) {
      confined = confineToAny([LIBRARY_PATH, STORE_PATH], file.library_path);
    } else if (file.filename) {
      confined = validatePathConfinement(UPLOADS_DIR, file.filename);
    }
    if (!confined || !fs.existsSync(confined)) return null;
    const st = fs.statSync(confined);
    if (!st.isFile()) return null;
    return { path: confined, entryPath: null, key: `${confined}:${st.size}:${st.mtimeMs}` };
  } catch (e) {
    return null;
  }
}

/** Opens a located 3MF as a ZIP, read only. */
function open3mf(location) {
  if (location.entryPath) {
    const outer = new AdmZip(location.path);
    const entry = outer.getEntry(location.entryPath);
    if (!entry) throw new Error('3MF not found in its ZIP');
    return new AdmZip(getZipEntryBuffer(entry));
  }
  return new AdmZip(location.path);
}

/** A ZIP entry by name, ignoring case and a leading slash. */
function findEntry(zip, name) {
  const wanted = String(name || '').replace(/^\/+/, '').toLowerCase();
  return zip.getEntries().find(e => !e.isDirectory && e.entryName.toLowerCase() === wanted) || null;
}

/** The 3MF's main model part, as its package relationships name it. */
function rootModelEntry(zip) {
  const rels = findEntry(zip, '_rels/.rels');
  if (rels) {
    const text = getZipEntryBuffer(rels).toString('utf8');
    const re = /<Relationship\b([^>]*)\/?>/gi;
    let m;
    while ((m = re.exec(text)) !== null) {
      const attrs = parseAttributes(m[1]);
      if (/\/3dmodel$/i.test(attrs.Type || '') && attrs.Target) {
        const entry = findEntry(zip, attrs.Target);
        if (entry) return entry;
      }
    }
  }
  return findEntry(zip, '3D/3dmodel.model') ||
    zip.getEntries().find(e => !e.isDirectory && /\.model$/i.test(e.entryName)) || null;
}

/** The first part of an entry's contents, unpacked, without unpacking the rest. */
function readEntryHead(entry) {
  const method = entry.header ? entry.header.method : 8;
  if (method === 0) return Buffer.from(entry.getCompressedData().subarray(0, HEAD_COMPRESSED_BYTES * 8));
  if (method === 8) {
    const compressed = entry.getCompressedData();
    const slice = compressed.subarray(0, Math.min(compressed.length, HEAD_COMPRESSED_BYTES));
    // Z_SYNC_FLUSH gives back what the cut-off data holds instead of failing on its end.
    return zlib.inflateRawSync(slice, { finishFlush: zlib.constants.Z_SYNC_FLUSH });
  }
  return getZipEntryBuffer(entry);
}

function parseAttributes(text) {
  const attrs = {};
  const re = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(text)) !== null) attrs[m[1]] = decodeEntities(m[2] !== undefined ? m[2] : m[3]);
  return attrs;
}

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Turns &amp;, &#34;, &#x27; and the like back into characters. Unknown names stay. */
function decodeEntities(text) {
  return String(text).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      if (!Number.isFinite(n) || n <= 0 || n > 0x10ffff) return whole;
      try { return String.fromCodePoint(n); } catch (e) { return whole; }
    }
    const v = NAMED_ENTITIES[code.toLowerCase()];
    return v !== undefined ? v : whole;
  });
}

/**
 * A description as plain text. Bambu Studio and MakerWorld save descriptions as
 * HTML, often escaped once more. The tags are removed, so links and pictures in it
 * are never loaded; paragraphs, line breaks and list items become new lines.
 */
function descriptionToText(value) {
  let t = String(value || '');
  if (/&lt;\/?[a-z][\s\S]*?&gt;/i.test(t)) t = decodeEntities(t);
  if (/<\/?[a-z][^>]*>/i.test(t)) {
    t = t
      .replace(/<\s*(script|style)\b[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
      .replace(/<\s*br\s*\/?\s*>/gi, '\n')
      .replace(/<\s*li\b[^>]*>/gi, '\n• ')
      .replace(/<\s*\/\s*(p|div|h[1-6]|ul|ol|tr|blockquote)\s*>/gi, '\n')
      .replace(/<[^>]*>/g, '');
  }
  t = decodeEntities(t).replace(/ /g, ' ');
  t = t.split('\n').map(line => line.replace(/[ \t]+/g, ' ').trim()).join('\n');
  t = t.replace(/\n+• /g, '\n• ').replace(/\n{3,}/g, '\n\n').trim();
  if (t.length > MAX_DESCRIPTION_LENGTH) t = t.slice(0, MAX_DESCRIPTION_LENGTH).trimEnd() + '…';
  return t;
}

/** A short field as one line of plain text, or null when it is empty. */
function cleanText(value) {
  if (value == null) return null;
  let t = descriptionToText(value).replace(/\s*\n\s*/g, ' ').trim();
  // Bambu Studio writes an empty list, "[]", when there is no copyright.
  if (!t || t === '[]' || t === '{}') return null;
  if (t.length > MAX_TEXT_LENGTH) t = t.slice(0, MAX_TEXT_LENGTH).trimEnd() + '…';
  return t;
}

/** "BambuStudio-02.06.00.51" becomes "BambuStudio 02.06.00.51". */
function programName(meta) {
  if (meta.orcaslicer) return cleanText(`OrcaSlicer ${meta.orcaslicer}`);
  const app = cleanText(meta.application);
  if (!app) return null;
  return app.replace(/^([A-Za-z][A-Za-z .]*?)-(\d)/, '$1 $2');
}

/**
 * The project information from the start of a 3MF's main model part. Only the
 * <metadata> elements before the model's shape are read.
 */
function parseProjectInfo(xmlHead) {
  let text = String(xmlHead || '');
  const resourcesAt = text.search(/<(?:\w+:)?resources\b/);
  if (resourcesAt >= 0) text = text.slice(0, resourcesAt);

  const meta = {};
  const re = /<(?:\w+:)?metadata\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?metadata\s*>)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const attrs = parseAttributes(m[1]);
    const name = String(attrs.name || '').toLowerCase();
    if (!name || name in meta) continue;
    meta[name] = m[2] !== undefined ? decodeEntities(m[2]) : (attrs.value || '');
  }

  const info = {
    title: cleanText(meta.title),
    designer: cleanText(meta.designer),
    description: meta.description ? (descriptionToText(meta.description) || null) : null,
    license: cleanText(meta.license),
    copyright: cleanText(meta.copyright),
    creationDate: cleanText(meta.creationdate),
    modificationDate: cleanText(meta.modificationdate),
    application: programName(meta)
  };
  for (const k of Object.keys(info)) if (info[k] == null) delete info[k];
  return info;
}

/** Reads the project information of an opened 3MF. */
function read3mfInfoFromZip(zip) {
  const entry = rootModelEntry(zip);
  if (!entry) return {};
  return parseProjectInfo(readEntryHead(entry).toString('utf8'));
}

// Results by file key, so a model page does not unpack the same 3MF again.
// A file that could not be read is remembered too, until it changes.
const cache = new Map();
const CACHE_LIMIT = 200;

function remember(key, value) {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
  return value;
}

/**
 * The project information of a file row's 3MF: { info } when it was read
 * ({} if the 3MF has none), or { error } when it could not be read.
 */
function read3mfProjectInfo(file) {
  const location = locate3mf(file);
  if (!location) return { error: 'The 3MF file was not found.' };
  const key = `info:${location.key}`;
  if (cache.has(key)) return cache.get(key);
  try {
    return remember(key, { info: read3mfInfoFromZip(open3mf(location)) });
  } catch (e) {
    return remember(key, { error: 'The 3MF file could not be read.' });
  }
}

// ─── Project pictures ───────────────────────────────────────────────────────
// OrcaSlicer and Bambu Studio keep pictures that the designer or the user added
// under Auxiliaries/ (for example "Auxiliaries/Model Pictures/"). Slicer plate
// previews (Metadata/), the cached thumbnails (Auxiliaries/.thumbnails/) and the
// designer's avatar (Auxiliaries/Profile Pictures/) are not project pictures.

const MAX_PICTURE_BYTES = 4 * 1024 * 1024;
const MAX_PICTURES = 20;

/** 'png', 'jpeg' or 'webp' from a picture's first bytes, or null. */
function pictureType(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf.subarray(1, 4).toString('latin1') === 'PNG' && buf[4] === 0x0d && buf[5] === 0x0a) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}

/** The entries under Auxiliaries/ that may be project pictures, Model Pictures first. */
function pictureCandidates(zip) {
  return zip.getEntries().filter(e => {
    if (e.isDirectory) return false;
    const parts = e.entryName.replace(/\\/g, '/').replace(/^\/+/, '').split('/');
    if (parts.length < 2 || parts[0].toLowerCase() !== 'auxiliaries') return false;
    if (parts.slice(1, -1).some(p => p.startsWith('.') || p.toLowerCase() === 'profile pictures')) return false;
    return /\.(png|jpe?g|webp)$/i.test(parts[parts.length - 1]);
  }).sort((a, b) => {
    const am = /\/model pictures\//i.test(a.entryName) ? 0 : 1;
    const bm = /\/model pictures\//i.test(b.entryName) ? 0 : 1;
    return am - bm || a.entryName.localeCompare(b.entryName);
  });
}

/**
 * The project pictures of an opened 3MF: { pictures: [{ entryName, name, folder, size, type }], skipped }.
 * A picture over 4 MB, or one that is not really a PNG, JPEG or WebP, is skipped.
 */
function list3mfPicturesFromZip(zip) {
  const pictures = [];
  let skipped = 0;
  for (const entry of pictureCandidates(zip)) {
    const size = entry.header ? entry.header.size : 0;
    if (size > MAX_PICTURE_BYTES || pictures.length >= MAX_PICTURES) { skipped++; continue; }
    let type = null;
    try { type = pictureType(getZipEntryBuffer(entry)); } catch (e) { type = null; }
    if (!type) { skipped++; continue; }
    const parts = entry.entryName.split('/');
    pictures.push({ entryName: entry.entryName, name: parts[parts.length - 1], folder: parts.length > 2 ? parts[parts.length - 2] : '', size, type });
  }
  return { pictures, skipped };
}

/** The project pictures of a file row's 3MF: { pictures, skipped } or { error }. */
function list3mfPictures(file) {
  const location = locate3mf(file);
  if (!location) return { error: 'The 3MF file was not found.' };
  const key = `pictures:${location.key}`;
  if (cache.has(key)) return cache.get(key);
  try {
    return remember(key, list3mfPicturesFromZip(open3mf(location)));
  } catch (e) {
    return remember(key, { error: 'The 3MF file could not be read.' });
  }
}

/** One project picture of a file row's 3MF, by its place in the list: { data, type } or { status, error }. */
function read3mfPicture(file, index) {
  const listed = list3mfPictures(file);
  if (listed.error) return { status: 422, error: listed.error };
  const picture = listed.pictures[index];
  if (!picture) return { status: 404, error: 'Picture not found' };
  try {
    const entry = open3mf(locate3mf(file)).getEntry(picture.entryName);
    const data = entry ? getZipEntryBuffer(entry) : null;
    if (!data || data.length > MAX_PICTURE_BYTES || pictureType(data) !== picture.type) return { status: 404, error: 'Picture not found' };
    return { data, type: picture.type };
  } catch (e) {
    return { status: 422, error: 'The 3MF file could not be read.' };
  }
}

module.exports = {
  MAX_PICTURE_BYTES,
  pictureType,
  list3mfPicturesFromZip,
  list3mfPictures,
  read3mfPicture,
  locate3mf,
  open3mf,
  findEntry,
  parseProjectInfo,
  descriptionToText,
  read3mfInfoFromZip,
  read3mfProjectInfo
};
