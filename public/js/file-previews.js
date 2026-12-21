/**
 * Small pictures of files that are picked in the New Model dialog but not uploaded yet.
 * Everything happens in the browser: the file never leaves it. The picture is also what
 * "Suggest with AI" sends (a small copy, never the file itself).
 *
 *   image files      the picture itself
 *   3MF              the preview the slicer saved inside the file
 *   G-code / BGCODE  the preview the slicer wrote into the file
 *   STL, OBJ, ...    drawn here with the same code as the model grid (Viewer.generateThumbnails)
 *   anything else    no picture (the dialog shows the file type instead)
 */
const FilePreview = {
  PICTURE_SIZE: 768,            // longest side of the picture kept for the AI
  MAX_ZIP_BYTES: 150 * 1024 * 1024,
  MAX_RENDER_BYTES: 80 * 1024 * 1024,
  RENDER_TYPES: ['stl', 'obj', 'step', 'stp', 'amf', 'glb', 'ply'],
  IMAGE_TYPES: ['png', 'jpg', 'jpeg', 'gif', 'webp'],

  ext(file) {
    const m = /\.([^.]+)$/.exec(file && file.name ? file.name : '');
    return m ? m[1].toLowerCase() : '';
  },

  /** What kind of picture a file can give: 'image', 'embedded', 'render' or null. */
  kind(file) {
    const ext = this.ext(file);
    if (this.IMAGE_TYPES.includes(ext)) return 'image';
    if (['3mf', 'gcode', 'bgcode'].includes(ext)) return 'embedded';
    if (this.RENDER_TYPES.includes(ext)) return file.size <= this.MAX_RENDER_BYTES ? 'render' : null;
    return null;
  },

  blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(r.error || new Error('Could not read the file'));
      r.readAsDataURL(blob);
    });
  },

  loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Not a picture'));
      img.src = src;
    });
  },

  /** A smaller JPEG copy of a picture, on a white background (a transparent one would turn black). */
  async shrink(source, max = this.PICTURE_SIZE) {
    const src = typeof source === 'string' ? source : await this.blobToDataUrl(source);
    const img = await this.loadImage(src);
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', 0.85);
  },

  bytesToDataUrl(bytes, mime = 'image/png') {
    return this.blobToDataUrl(new Blob([bytes], { type: mime }));
  },

  /** The preview inside a 3MF (a zip file): the same names the server looks for. */
  async from3mf(file) {
    if (file.size > this.MAX_ZIP_BYTES || typeof fflate === 'undefined') return null;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const found = fflate.unzipSync(bytes, { filter: f => /^(metadata\/thumbnail\.png|thumbnail\.png|metadata\/plate_\d+\.png)$/i.test(f.name) });
    const names = Object.keys(found);
    if (!names.length) return null;
    // thumbnail.png first, else the first plate.
    names.sort((a, b) => (/thumbnail\.png$/i.test(b) ? 1 : 0) - (/thumbnail\.png$/i.test(a) ? 1 : 0) || a.localeCompare(b));
    return this.shrink(await this.bytesToDataUrl(found[names[0]]));
  },

  /** The preview a slicer writes as comments at the start of a G-code file; the largest one. */
  async fromGcode(file) {
    const text = await file.slice(0, 2 * 1024 * 1024).text();
    const re = /;\s*thumbnail(?:_[A-Z]+)?\s+begin\s+(\d+)x(\d+)\s+(\d+)\s*([\s\S]+?);\s*thumbnail(?:_[A-Z]+)?\s+end/gi;
    let best = null;
    let m;
    while ((m = re.exec(text))) {
      const area = Number(m[1]) * Number(m[2]);
      if (!best || area > best.area) best = { area, data: m[4].replace(/;\s*/g, '').replace(/\s+/g, '') };
    }
    if (!best || !best.data) return null;
    return this.shrink(`data:image/png;base64,${best.data}`);
  },

  /** The PNG inside a binary G-code (BGCODE) file, found by its header in the first 512 KB. */
  async fromBgcode(file) {
    const buf = new Uint8Array(await file.slice(0, 512 * 1024).arrayBuffer());
    const sig = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
    let start = -1;
    for (let i = 0; i + 8 < buf.length; i++) {
      if (sig.every((b, k) => buf[i + k] === b)) { start = i; break; }
    }
    if (start < 0) return null;
    let end = buf.length;
    for (let i = start + 8; i + 8 <= buf.length; i++) {
      if (buf[i] === 0x49 && buf[i + 1] === 0x45 && buf[i + 2] === 0x4E && buf[i + 3] === 0x44) { end = i + 8; break; }
    }
    return this.shrink(await this.bytesToDataUrl(buf.slice(start, end)));
  },

  /**
   * Draws a 3D file with the model grid's own code. `box` is an element in the page that
   * holds the work while it runs; it ends up holding the picture.
   */
  render(file, box) {
    return new Promise((resolve) => {
      if (typeof Viewer === 'undefined' || typeof Viewer.generateThumbnails !== 'function') return resolve(null);
      const url = URL.createObjectURL(file);
      const target = document.createElement('div');
      target.className = 'stl-thumb-target';
      target.dataset.stlUrl = url;
      // The model grid calls a GLB a glTF and a .stp a STEP file.
      const ext = this.ext(file);
      target.dataset.fileType = ext === 'stp' ? 'step' : ext === 'glb' ? 'gltf' : ext;
      target.style.cssText = 'width:100%;height:100%';
      box.appendChild(target);
      let done = false;
      let observer = null;
      let timer = null;
      const finish = (dataUrl) => {
        if (done) return;
        done = true;
        if (observer) observer.disconnect();
        clearTimeout(timer);
        URL.revokeObjectURL(url);
        resolve(dataUrl);
      };
      observer = new MutationObserver(() => {
        const img = target.querySelector('img');
        if (img && img.src) finish(img.src);
      });
      observer.observe(target, { childList: true });
      timer = setTimeout(() => finish(null), 120000);
      // The grid's code skips a file it cannot draw without saying so: when it is through and
      // no picture has appeared a little later, there is none.
      Viewer.generateThumbnails().then(() => setTimeout(() => finish(null), 8000), () => finish(null));
    });
  },

  /**
   * The picture for a file, as a data URL, or null when it has none or it could not be
   * made. `box` is where a drawn picture is made (see render).
   */
  async make(file, box) {
    try {
      const kind = this.kind(file);
      const ext = this.ext(file);
      if (kind === 'image') return await this.shrink(file);
      if (ext === '3mf') {
        const embedded = await this.from3mf(file).catch(() => null);
        if (embedded) return embedded;
        return file.size <= this.MAX_RENDER_BYTES ? await this.shrinkRendered(await this.render(file, box)) : null;
      }
      if (ext === 'gcode') return await this.fromGcode(file);
      if (ext === 'bgcode') return await this.fromBgcode(file);
      if (kind === 'render') return await this.shrinkRendered(await this.render(file, box));
      return null;
    } catch (e) {
      return null;
    }
  },

  /** A drawn picture has a dark background; keep it, but at the size the AI gets. */
  async shrinkRendered(dataUrl) {
    return dataUrl ? this.shrink(dataUrl) : null;
  }
};
