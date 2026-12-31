// Small pictures of files picked in the New model window but not uploaded yet, as
// today's window makes them. Everything happens in this browser: the file never
// leaves it. The picture is also what Suggest with AI sends (a small copy, never the
// file itself).
//   pictures         the picture itself
//   3MF              the preview the slicer saved inside it, else drawn
//   G-code, BGCODE   the preview the slicer wrote into it
//   STL, OBJ, ...    drawn here, as the model cards' pictures are
//   anything else    no picture (the window shows the file type)
const PICTURE_SIZE = 768;
const MAX_ZIP = 150 * 1024 * 1024;
const MAX_DRAW = 80 * 1024 * 1024;
const IMAGES = ['png', 'jpg', 'jpeg', 'gif', 'webp'];
const DRAWN = ['stl', 'obj', 'step', 'stp', 'amf', 'glb', 'ply', '3mf'];

export const extOf = file => {
  const m = /\.([^.]+)$/.exec((file && file.name) || '');
  return m ? m[1].toLowerCase() : '';
};

/** Whether a picture can be made of this file at all. */
export function hasPicture(file) {
  const ext = extOf(file);
  return IMAGES.includes(ext) || ['gcode', 'bgcode'].includes(ext) || (DRAWN.includes(ext) && file.size <= MAX_DRAW);
}

function readAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error || new Error('Could not read the file'));
    r.readAsDataURL(blob);
  });
}
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Not a picture'));
    img.src = src;
  });
}

/** A smaller JPEG copy of a picture, on a white background (a transparent one would turn black). */
async function shrink(source, max = PICTURE_SIZE) {
  const src = typeof source === 'string' ? source : await readAsDataUrl(source);
  const img = await loadImage(src);
  const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', 0.85);
}

async function from3mf(file) {
  if (file.size > MAX_ZIP) return null;
  const fflate = await import('three/examples/jsm/libs/fflate.module.js');
  const found = fflate.unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: f => /^(metadata\/thumbnail\.png|thumbnail\.png|metadata\/plate_\d+\.png)$/i.test(f.name) });
  const names = Object.keys(found);
  if (!names.length) return null;
  // thumbnail.png first, else the first plate.
  names.sort((a, b) => (/thumbnail\.png$/i.test(b) ? 1 : 0) - (/thumbnail\.png$/i.test(a) ? 1 : 0) || a.localeCompare(b));
  return shrink(await readAsDataUrl(new Blob([found[names[0]]], { type: 'image/png' })));
}

/** The largest preview a slicer wrote as comments at the start of a G-code file. */
async function fromGcode(file) {
  const text = await file.slice(0, 2 * 1024 * 1024).text();
  const re = /;\s*thumbnail(?:_[A-Z]+)?\s+begin\s+(\d+)x(\d+)\s+(\d+)\s*([\s\S]+?);\s*thumbnail(?:_[A-Z]+)?\s+end/gi;
  let best = null;
  let m;
  while ((m = re.exec(text))) {
    const area = Number(m[1]) * Number(m[2]);
    if (!best || area > best.area) best = { area, data: m[4].replace(/;\s*/g, '').replace(/\s+/g, '') };
  }
  return best && best.data ? shrink(`data:image/png;base64,${best.data}`) : null;
}

/** The PNG inside a binary G-code file, found by its header in the first 512 KB. */
async function fromBgcode(file) {
  const buf = new Uint8Array(await file.slice(0, 512 * 1024).arrayBuffer());
  const sig = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
  let start = -1;
  for (let i = 0; i + 8 < buf.length; i++) if (sig.every((b, k) => buf[i + k] === b)) { start = i; break; }
  if (start < 0) return null;
  let end = buf.length;
  for (let i = start + 8; i + 8 <= buf.length; i++) if (buf[i] === 0x49 && buf[i + 1] === 0x45 && buf[i + 2] === 0x4E && buf[i + 3] === 0x44) { end = i + 8; break; }
  return shrink(await readAsDataUrl(new Blob([buf.slice(start, end)], { type: 'image/png' })));
}

let drawn = 0;
/** Draws a 3D file, as a model card's picture is drawn (one at a time). */
async function draw(file) {
  const { cardPicture } = await import('./cardPictures.js');
  const url = URL.createObjectURL(file);
  try {
    const picture = await cardPicture({ id: `picked-${++drawn}`, file: { url, file_type: extOf(file), original_name: file.name } });
    return picture ? shrink(picture) : null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The picture for a picked file, as a data: address, or null when it has none. */
export async function pictureOf(file) {
  try {
    const ext = extOf(file);
    if (IMAGES.includes(ext)) return await shrink(file);
    if (ext === '3mf') return (await from3mf(file).catch(() => null)) || (file.size <= MAX_DRAW ? await draw(file) : null);
    if (ext === 'gcode') return await fromGcode(file);
    if (ext === 'bgcode') return await fromBgcode(file);
    if (DRAWN.includes(ext) && file.size <= MAX_DRAW) return await draw(file);
    return null;
  } catch (e) {
    return null;
  }
}
