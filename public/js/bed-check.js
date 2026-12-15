/**
 * The bed check (issue #59): which of your printers a model fits on.
 *
 * A 3D file's size is measured in the browser the first time its model page opens
 * (Viewer.measureFile) and saved in the file's metadata as
 *   size: { x, y, z, largest: { x, y, z } }
 * in mm, after the file's up axis: x is the width, y the depth and z the height.
 * `largest` is only there for a file with several objects (a 3MF plate): the
 * object with the biggest bounding box.
 *
 * A printer's bed is its bed_width, bed_depth and bed_height (issue #58).
 *
 * Loaded by the page as window.BedCheck, and by the server with require(), so the
 * Models page filter and the smart collection rule decide exactly as the page does.
 */
(function (root, nodeExports) {
  // The kinds of 3D file that have a size. G-code is already sliced for one printer.
  const SIZED_TYPES = ['stl', '3mf', 'obj', 'step', 'amf', 'gltf', 'ply'];
  // Rounding in the measurement, so a 220.0004 mm part still fits a 220 mm bed.
  const SLACK = 0.01;
  const MAX_MM = 100000;

  function num(v) {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 && n <= MAX_MM ? n : null;
  }

  /** A printer's bed as { x, y, z } in mm, or null when it has no full bed size. */
  function bedOf(printer) {
    if (!printer) return null;
    const x = num(printer.bed_width), y = num(printer.bed_depth), z = num(printer.bed_height);
    return x && y && z ? { x, y, z } : null;
  }

  /** A size { x, y, z } with every number above 0, or null. */
  function cleanBox(box) {
    if (!box || typeof box !== 'object') return null;
    const x = num(box.x), y = num(box.y), z = num(box.z);
    return x && y && z ? { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100, z: Math.round(z * 100) / 100 } : null;
  }

  /** A saved or measured size, checked: { x, y, z } plus `largest` when it has one, or null. */
  function cleanSize(size) {
    const box = cleanBox(size);
    if (!box) return null;
    const largest = cleanBox(size.largest);
    if (largest) box.largest = largest;
    return box;
  }

  /**
   * One box on one bed: 'fits', 'rotated' (fits only turned 90° on the bed),
   * 'tooTall', or 'tooBig' (its footprint doesn't fit either way round).
   */
  function fitBox(box, bed) {
    const flat = box.x <= bed.x + SLACK && box.y <= bed.y + SLACK;
    const turned = box.y <= bed.x + SLACK && box.x <= bed.y + SLACK;
    if (!flat && !turned) return 'tooBig';
    if (box.z > bed.z + SLACK) return 'tooTall';
    return flat ? 'fits' : 'rotated';
  }

  /**
   * One file on one printer. Returns { status, rotated }:
   *   fits      - the whole file (plate) fits; rotated says it only fits turned 90°
   *   batches   - the whole plate doesn't fit, but its largest object does, so the
   *               objects can be printed in batches
   *   tooTall / tooBig - doesn't fit
   *   unknown   - the file or the printer has no size
   */
  function fileFit(size, printer) {
    const bed = bedOf(printer);
    const box = cleanSize(size);
    if (!bed || !box) return { status: 'unknown', rotated: false };
    const whole = fitBox(box, bed);
    if (whole === 'fits' || whole === 'rotated') return { status: 'fits', rotated: whole === 'rotated' };
    if (box.largest) {
      const one = fitBox(box.largest, bed);
      if (one === 'fits' || one === 'rotated') return { status: 'batches', rotated: one === 'rotated' };
      return { status: one, rotated: false };
    }
    return { status: whole, rotated: false };
  }

  /** The 3D files of a model that have (or can have) a size. */
  function sizedFiles(files) {
    return (files || []).filter(f => f && SIZED_TYPES.includes(String(f.file_type || '').toLowerCase()));
  }

  /**
   * A whole model on one printer: 'fits' when every 3D file has a size and fits
   * (whole or in batches), 'no' when any 3D file doesn't fit, and 'unknown' when
   * the model has no 3D file, a file isn't measured yet, or the printer has no bed size.
   */
  function modelFit(files, printer) {
    const list = sizedFiles(files);
    if (!bedOf(printer) || list.length === 0) return 'unknown';
    let unknown = false;
    for (const f of list) {
      const { status } = fileFit(f.size, printer);
      if (status === 'tooTall' || status === 'tooBig') return 'no';
      if (status === 'unknown') unknown = true;
    }
    return unknown ? 'unknown' : 'fits';
  }

  /** "120 × 80 × 45 mm" */
  function sizeText(box) {
    const n = v => (Math.round(Number(v) * 10) / 10).toFixed(1);
    return `${n(box.x)} × ${n(box.y)} × ${n(box.z)} mm`;
  }

  const api = { SIZED_TYPES, bedOf, cleanSize, fitBox, fileFit, sizedFiles, modelFit, sizeText };
  // In Node (no window) the top-level `this` is module.exports.
  if (nodeExports) Object.assign(nodeExports, api);
  else root.BedCheck = api;
})(globalThis, typeof window === 'undefined' ? this : null);
