// Reads a G-code file into its printed lines, layer by layer, for the new viewer's
// G-code preview (issue #67). Only moves that extrude are kept; travel moves are left
// out. Arcs (G2 and G3) are drawn as straight lines from start to end. The bed's X and
// Y lie flat and Z points up, as the viewer's world is Y-up.

/** { positions: Float32Array (pairs of points), layers: [{ start, count, z }], box } */
export function parseGcode(text) {
  const out = [];
  const layers = [];
  let x = 0, y = 0, z = 0, e = 0;
  let absolute = true;
  let absoluteE = true;
  let layer = null;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    const semi = line.indexOf(';');
    if (semi >= 0) line = line.slice(0, semi);
    line = line.trim().toUpperCase();
    if (!line) continue;
    const words = line.split(/\s+/);
    const cmd = words[0];
    if (cmd === 'G90') { absolute = true; absoluteE = true; continue; }
    if (cmd === 'G91') { absolute = false; absoluteE = false; continue; }
    if (cmd === 'M82') { absoluteE = true; continue; }
    if (cmd === 'M83') { absoluteE = false; continue; }
    if (cmd === 'G92') {
      for (const w of words.slice(1)) if (w[0] === 'E') e = Number(w.slice(1)) || 0;
      continue;
    }
    if (cmd !== 'G0' && cmd !== 'G1' && cmd !== 'G2' && cmd !== 'G3' && cmd !== 'G00' && cmd !== 'G01') continue;
    let nx = x, ny = y, nz = z, ne = null;
    for (const w of words.slice(1)) {
      const v = Number(w.slice(1));
      if (!Number.isFinite(v)) continue;
      if (w[0] === 'X') nx = absolute ? v : x + v;
      else if (w[0] === 'Y') ny = absolute ? v : y + v;
      else if (w[0] === 'Z') nz = absolute ? v : z + v;
      else if (w[0] === 'E') ne = v;
    }
    let extrudes = false;
    if (ne !== null) {
      extrudes = absoluteE ? ne > e + 1e-6 : ne > 1e-6;
      e = absoluteE ? ne : e + ne;
    }
    if (extrudes && (nx !== x || ny !== y)) {
      if (!layer || Math.abs(layer.z - nz) > 1e-4) {
        if (layer) layer.count = out.length / 3 - layer.start;
        layer = { start: out.length / 3, count: 0, z: nz };
        layers.push(layer);
      }
      out.push(x, z, -y, nx, nz, -ny);
      if (nx < min[0]) min[0] = nx; if (nx > max[0]) max[0] = nx;
      if (ny < min[1]) min[1] = ny; if (ny > max[1]) max[1] = ny;
      if (nz < min[2]) min[2] = nz; if (nz > max[2]) max[2] = nz;
      if (x < min[0]) min[0] = x; if (x > max[0]) max[0] = x;
      if (y < min[1]) min[1] = y; if (y > max[1]) max[1] = y;
    }
    x = nx; y = ny; z = nz;
  }
  if (layer) layer.count = out.length / 3 - layer.start;
  // Layers are kept in the order they are printed, merged when Z comes back to one.
  return {
    positions: new Float32Array(out),
    layers: layers.filter(l => l.count > 0),
    box: out.length ? { min, max } : null
  };
}

/** The bed to draw under a G-code file, from the printer it was sliced for. */
export function bedFor(printerModel) {
  const pm = String(printerModel || '').toLowerCase();
  if (/bambu|x1|p1|a1/.test(pm)) return { x: 256, y: 256 };
  if (/prusa mk|mk3|mk4/.test(pm)) return { x: 250, y: 210 };
  if (/ender|v2/.test(pm)) return { x: 220, y: 220 };
  if (/voron/.test(pm)) return { x: 300, y: 300 };
  if (/snapmaker u1/.test(pm)) return { x: 270, y: 270 };
  return { x: 250, y: 250 };
}
