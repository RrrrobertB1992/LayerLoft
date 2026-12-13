/**
 * Colors for 3MF projects saved by OrcaSlicer, Bambu Studio and PrusaSlicer.
 *
 * Those slicers keep the colors of a project outside the 3MF core format:
 * - which filament (extruder) each object and part prints with
 *   (Metadata/model_settings.config, or Metadata/Slic3r_PE_model.config),
 * - the filament colors (Metadata/project_settings.config, or Metadata/Slic3r_PE.config),
 * - colors painted onto triangles with the slicer's paint tool
 *   (paint_color="..." or slic3rpe:mmu_segmentation="..." on <triangle>).
 *
 * three.js's 3MFLoader doesn't know about any of it, so a painted model shows in one
 * color. This file wraps ThreeMFLoader.parse: for such a project it builds the model
 * itself, with each triangle colored by its filament, and returns it the way the
 * 3MFLoader would (a Group of Groups of meshes, in the file's own coordinates).
 * Modifiers, negative parts and support blockers or enforcers are left out, because
 * they are not printed. Any other 3MF, or one this can't read, goes to the 3MFLoader
 * as before. Nothing is written back to the file.
 */
(function (root) {
  'use strict';

  // ─── Painted triangles ─────────────────────────────────────────────────────
  // The slicers store a painted triangle as a tree: a triangle is either one
  // state (0 = the part's own filament, n = filament n) or split into 2, 3 or 4
  // smaller triangles, each again a tree. The tree is written as hex digits,
  // read from the last digit to the first, four bits each, lowest bit first
  // (PrusaSlicer's TriangleSelector::deserialize; OrcaSlicer and Bambu Studio
  // use the same code).

  const HEX = '0123456789ABCDEF';

  /**
   * Decodes one triangle's paint into a tree:
   * { state } for a leaf, or { sides, special, children: [...] } for a split triangle,
   * children in the order the slicer creates them. Returns null for a string it can't read.
   */
  function decodePaint(str) {
    if (!str) return null;
    // Every read takes four bits, lowest first, so each read is simply the next
    // hex digit, counting from the end of the string.
    let offset = str.length - 1;
    const nextNibble = () => {
      if (offset < 0) throw new Error('paint data ends early');
      const d = HEX.indexOf(str[offset--].toUpperCase());
      if (d < 0) throw new Error('not hex');
      return d;
    };
    try {
      let rootNode = null;
      const parents = []; // { node, processed }
      // Bounded, so broken data can't loop for ever.
      for (let guard = 0; guard < 1000000; guard++) {
        const code = nextNibble();
        const sides = code & 0b11;
        const childCount = sides === 0 ? 0 : sides + 1;
        const node = childCount
          ? { sides, special: code >> 2, children: new Array(childCount) }
          : { state: (code & 0b1100) === 0b1100 ? nextNibble() + 3 : code >> 2 };
        if (!parents.length) {
          if (rootNode) return rootNode;
          rootNode = node;
          if (!childCount) return rootNode;
          parents.push({ node, processed: 0 });
          continue;
        }
        const last = parents[parents.length - 1];
        // The children are written last one first.
        last.node.children[last.node.children.length - last.processed - 1] = node;
        if (childCount) {
          parents.push({ node, processed: 0 });
        } else {
          while (parents.length && ++parents[parents.length - 1].processed === parents[parents.length - 1].node.children.length) parents.pop();
          if (!parents.length) return rootNode;
        }
      }
    } catch (e) {
      return null;
    }
    return null;
  }

  /**
   * Walks a paint tree over the triangle (a, b, c) and calls emit(a, b, c, state) for
   * each painted piece. midpoint(p, q) returns the vertex halfway along an edge.
   */
  function walkPaint(node, a, b, c, midpoint, emit) {
    if (!node) return;
    if (!node.children) { emit(a, b, c, node.state); return; }
    // The split starts at the "special" corner.
    const corners = [a, b, c];
    const s = node.special % 3;
    const v = [corners[s], corners[(s + 1) % 3], corners[(s + 2) % 3]];
    let tris;
    if (node.sides === 1) {
      const p = [v[0], v[1], midpoint(v[1], v[2]), v[2]];
      tris = [[p[0], p[1], p[2]], [p[2], p[3], p[0]]];
    } else if (node.sides === 2) {
      const p = [v[0], midpoint(v[0], v[1]), v[1], v[2], midpoint(v[2], v[0])];
      tris = [[p[0], p[1], p[4]], [p[1], p[2], p[4]], [p[2], p[3], p[4]]];
    } else {
      const p = [v[0], midpoint(v[0], v[1]), v[1], midpoint(v[1], v[2]), v[2], midpoint(v[2], v[0])];
      tris = [[p[0], p[1], p[5]], [p[1], p[2], p[3]], [p[3], p[4], p[5]], [p[1], p[3], p[5]]];
    }
    for (let i = 0; i < tris.length; i++) walkPaint(node.children[i], tris[i][0], tris[i][1], tris[i][2], midpoint, emit);
  }

  // ─── Reading the files ─────────────────────────────────────────────────────

  const attrPatterns = {};
  function attr(text, name) {
    let re = attrPatterns[name];
    if (!re) re = attrPatterns[name] = new RegExp('(?:^|\\s)' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*=\\s*"([^"]*)"');
    const m = re.exec(text);
    return m ? m[1] : null;
  }

  /** A 3MF transform ("m00 m01 m02 m10 ... m32") as 12 numbers, or null. */
  function parseTransform(text) {
    if (!text) return null;
    const t = text.trim().split(/\s+/).map(Number);
    return t.length === 12 && t.every(Number.isFinite) ? t : null;
  }

  /** Filament colors as '#rrggbb' strings, from Orca/Bambu JSON or a PrusaSlicer .config. */
  function parseFilamentColours(text) {
    if (!text) return [];
    let list = null;
    const trimmed = text.trim();
    if (trimmed.startsWith('{')) {
      try {
        const json = JSON.parse(trimmed);
        list = json.filament_colour || json.filament_color || null;
        if (typeof list === 'string') list = list.split(';');
      } catch (e) { list = null; }
    } else {
      const m = /^\s*;\s*filament_colou?r\s*=\s*(.*)$/m.exec(text);
      if (m) list = m[1].split(';');
    }
    if (!Array.isArray(list)) return [];
    return list.map(c => {
      const s = String(c).trim();
      return /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(s) ? s.slice(0, 7).toLowerCase() : null;
    });
  }

  /**
   * Which filament each object and part prints with, and which parts are not printed.
   * Orca/Bambu: { kind: 'parts', objects: { id: { extruder, parts: { partId: { extruder, printed } } } } }
   * PrusaSlicer: { kind: 'volumes', objects: { id: { extruder, volumes: [{ first, last, extruder, printed }] } } }
   */
  function parseModelSettings(text, kind) {
    const objects = {};
    if (!text) return { kind, objects };
    const objRe = /<object\b([^>]*)>([\s\S]*?)<\/object>/g;
    let m;
    while ((m = objRe.exec(text)) !== null) {
      const id = attr(m[1], 'id');
      if (id === null) continue;
      const body = m[2];
      if (kind === 'parts') {
        const parts = {};
        const partRe = /<part\b([^>]*)>([\s\S]*?)<\/part>/g;
        let p;
        while ((p = partRe.exec(body)) !== null) {
          const subtype = attr(p[1], 'subtype') || 'normal_part';
          parts[attr(p[1], 'id')] = { extruder: metadataNumber(p[2], 'extruder'), printed: subtype === 'normal_part' };
        }
        const own = body.replace(/<part\b[\s\S]*?<\/part>/g, '');
        objects[id] = { extruder: metadataNumber(own, 'extruder'), parts };
      } else {
        const volumes = [];
        const volRe = /<volume\b([^>]*)>([\s\S]*?)<\/volume>/g;
        let v;
        while ((v = volRe.exec(body)) !== null) {
          const type = metadataValue(v[2], 'volume_type');
          const modifier = metadataValue(v[2], 'modifier');
          volumes.push({
            first: Number(attr(v[1], 'firstid')),
            last: Number(attr(v[1], 'lastid')),
            extruder: metadataNumber(v[2], 'extruder'),
            printed: type ? type === 'ModelPart' : modifier !== '1'
          });
        }
        const own = body.replace(/<volume\b[\s\S]*?<\/volume>/g, '');
        objects[id] = { extruder: metadataNumber(own, 'extruder'), volumes };
      }
    }
    return { kind, objects };
  }

  function metadataValue(text, key) {
    const re = /<metadata\b([^>]*)\/?>/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      if (attr(m[1], 'key') === key) return attr(m[1], 'value');
    }
    return null;
  }

  function metadataNumber(text, key) {
    const v = Number(metadataValue(text, key));
    return Number.isInteger(v) && v > 0 ? v : 0;
  }

  /**
   * Reads a .model part: its objects (meshes with their paint, or components) and
   * its build items. Returns null when it uses 3MF materials or colors, which the
   * 3MFLoader already shows.
   */
  function parseModel(text) {
    if (/<(?:\w+:)?(?:basematerials|colorgroup|texture2dgroup|compositematerials|multiproperties)\b/.test(text)) return null;
    const objects = {};
    const objRe = /<object\b([^>]*)>/g;
    let m;
    while ((m = objRe.exec(text)) !== null) {
      const id = attr(m[1], 'id');
      const end = text.indexOf('</object>', objRe.lastIndex);
      if (id === null || end < 0) continue;
      const object = { id, name: attr(m[1], 'name') || '', mesh: null, components: [] };
      const meshAt = text.indexOf('<mesh', objRe.lastIndex);
      if (meshAt >= 0 && meshAt < end) {
        object.mesh = parseMesh(text, meshAt, end);
      } else {
        const compRe = /<component\b([^>]*)\/?>/g;
        compRe.lastIndex = objRe.lastIndex;
        let c;
        while ((c = compRe.exec(text)) !== null && c.index < end) {
          object.components.push({
            objectId: attr(c[1], 'objectid'),
            path: attr(c[1], 'p:path'),
            transform: parseTransform(attr(c[1], 'transform'))
          });
        }
      }
      objects[id] = object;
      objRe.lastIndex = end;
    }
    const build = [];
    const buildAt = text.indexOf('<build');
    if (buildAt >= 0) {
      const itemRe = /<item\b([^>]*)\/?>/g;
      itemRe.lastIndex = buildAt;
      let it;
      while ((it = itemRe.exec(text)) !== null) {
        build.push({ objectId: attr(it[1], 'objectid'), path: attr(it[1], 'p:path'), transform: parseTransform(attr(it[1], 'transform')) });
      }
    }
    return { objects, build };
  }

  function parseMesh(text, start, end) {
    const positions = [];
    const vRe = /<vertex\b([^>]*)>/g;
    vRe.lastIndex = start;
    let m;
    const trianglesAt = text.indexOf('<triangles', start);
    const vertexEnd = trianglesAt >= 0 && trianglesAt < end ? trianglesAt : end;
    const fastVertex = /^\s*x="([^"]*)"\s+y="([^"]*)"\s+z="([^"]*)"/;
    while ((m = vRe.exec(text)) !== null && m.index < vertexEnd) {
      const a = m[1];
      const f = fastVertex.exec(a);
      if (f) positions.push(+f[1], +f[2], +f[3]);
      else positions.push(Number(attr(a, 'x')), Number(attr(a, 'y')), Number(attr(a, 'z')));
    }
    const indices = [];
    const paint = new Map(); // triangle number -> paint string
    if (trianglesAt >= 0 && trianglesAt < end) {
      const tRe = /<triangle\b([^>]*)>/g;
      tRe.lastIndex = trianglesAt;
      const fast = /^\s*v1="(\d+)"\s+v2="(\d+)"\s+v3="(\d+)"/;
      let t;
      while ((t = tRe.exec(text)) !== null && t.index < end) {
        const a = t[1];
        const f = fast.exec(a);
        if (f) indices.push(+f[1], +f[2], +f[3]);
        else indices.push(Number(attr(a, 'v1')), Number(attr(a, 'v2')), Number(attr(a, 'v3')));
        let pAt = a.indexOf('paint_color="');
        if (pAt >= 0) pAt += 13;
        else if ((pAt = a.indexOf('mmu_segmentation="')) >= 0) pAt += 18;
        if (pAt >= 0) {
          const value = a.slice(pAt, a.indexOf('"', pAt));
          if (value) paint.set(indices.length / 3 - 1, value);
        }
      }
    }
    return { positions, indices, paint };
  }

  // ─── Building the model ────────────────────────────────────────────────────

  function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }

  const UNKNOWN_FILAMENT = '#9aa0a6';
  // Thrown when a part uses 3MF materials or colors, which the 3MFLoader already shows.
  const LEAVE_TO_LOADER = { leaveToLoader: true };

  /**
   * Builds the colored geometry of one mesh. extruderOf(triangle) gives the filament of
   * an unpainted triangle (0 = leave the triangle out, it isn't printed).
   * Returns { positions, colors, indices, colorsUsed: Set }.
   */
  function buildColoredMesh(mesh, extruderOf, colours) {
    const src = mesh.positions;
    const positions = src.slice();
    const out = { positions, colors: [], indices: [], colorsUsed: new Set() };
    const midpoints = new Map();
    const midpoint = (p, q) => {
      const key = p < q ? p * 67108864 + q : q * 67108864 + p;
      let id = midpoints.get(key);
      if (id === undefined) {
        id = positions.length / 3;
        positions.push((positions[p * 3] + positions[q * 3]) / 2, (positions[p * 3 + 1] + positions[q * 3 + 1]) / 2, (positions[p * 3 + 2] + positions[q * 3 + 2]) / 2);
        midpoints.set(key, id);
      }
      return id;
    };
    // A vertex is copied once for each color it is used with, so colors don't blend.
    // Most vertices have one color, so that copy is kept in plain arrays; other
    // colors and the new corners of painted pieces go in a Map.
    const srcCount = src.length / 3;
    const firstColor = new Int16Array(srcCount).fill(-1);
    const firstId = new Int32Array(srcCount);
    const outIndex = new Map();
    const outPositions = [];
    const rgbCache = {};
    const vertexFor = (v, colorKey) => {
      if (v < srcCount) {
        if (firstColor[v] === colorKey) return firstId[v];
      }
      const key = v * 256 + colorKey;
      let id = v < srcCount && firstColor[v] === -1 ? undefined : outIndex.get(key);
      if (id === undefined) {
        id = outPositions.length / 3;
        outPositions.push(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]);
        const rgb = rgbCache[colorKey];
        out.colors.push(rgb[0], rgb[1], rgb[2]);
        if (v < srcCount && firstColor[v] === -1) { firstColor[v] = colorKey; firstId[v] = id; } else outIndex.set(key, id);
      }
      return id;
    };
    const colorKeyFor = (extruder) => {
      const k = Math.min(extruder, 255);
      if (!rgbCache[k]) rgbCache[k] = hexToRgb(colours[extruder - 1] || UNKNOWN_FILAMENT);
      out.colorsUsed.add(colours[extruder - 1] || UNKNOWN_FILAMENT);
      return k;
    };
    // Most painted triangles share a few short strings, so each is decoded once.
    const trees = new Map();
    const treeFor = (str) => {
      let tree = trees.get(str);
      if (tree === undefined) { tree = decodePaint(str); trees.set(str, tree); }
      return tree;
    };
    const triCount = mesh.indices.length / 3;
    for (let t = 0; t < triCount; t++) {
      const base = extruderOf(t);
      if (!base) continue;
      const a = mesh.indices[t * 3], b = mesh.indices[t * 3 + 1], c = mesh.indices[t * 3 + 2];
      const paint = mesh.paint.get(t);
      const tree = paint ? treeFor(paint) : null;
      if (!tree) {
        const k = colorKeyFor(base);
        out.indices.push(vertexFor(a, k), vertexFor(b, k), vertexFor(c, k));
        continue;
      }
      walkPaint(tree, a, b, c, midpoint, (p, q, r, state) => {
        const k = colorKeyFor(state > 0 ? state : base);
        out.indices.push(vertexFor(p, k), vertexFor(q, k), vertexFor(r, k));
      });
    }
    out.positions = outPositions;
    return out;
  }

  function matrixFrom(THREE, t) {
    const m = new THREE.Matrix4();
    m.set(t[0], t[3], t[6], t[9], t[1], t[4], t[7], t[10], t[2], t[5], t[8], t[11], 0, 0, 0, 1);
    return m;
  }

  function findFile(files, name) {
    if (!name) return null;
    const wanted = name.replace(/^\/+/, '').toLowerCase();
    const key = Object.keys(files).find(k => k.toLowerCase() === wanted);
    return key ? files[key] : null;
  }

  function decode(bytes) {
    return bytes ? new TextDecoder('utf-8').decode(bytes) : '';
  }

  /**
   * Builds a slicer project with its filament and painted colors, or returns null
   * when the 3MF is not one (the 3MFLoader then reads it as before).
   */
  function parseSlicerProject(data, THREE, fflate) {
    if (!THREE || !fflate || typeof TextDecoder === 'undefined') return null;
    const bytes = new Uint8Array(data);
    // First only the small files that say whether this is a slicer project.
    const meta = fflate.unzipSync(bytes, { filter: f => /^(_rels\/\.rels|metadata\/(model_settings\.config|slic3r_pe_model\.config|project_settings\.config|slic3r_pe\.config))$/i.test(f.name) });
    const bambuSettings = findFile(meta, 'Metadata/model_settings.config');
    const prusaSettings = findFile(meta, 'Metadata/Slic3r_PE_model.config');
    if (!bambuSettings && !prusaSettings) return null;
    const colours = parseFilamentColours(decode(findFile(meta, 'Metadata/project_settings.config') || findFile(meta, 'Metadata/Slic3r_PE.config')));
    if (!colours.length || colours.every(c => !c)) return null;
    const settings = bambuSettings
      ? parseModelSettings(decode(bambuSettings), 'parts')
      : parseModelSettings(decode(prusaSettings), 'volumes');

    const rels = decode(findFile(meta, '_rels/.rels'));
    const relMatch = /<Relationship\b[^>]*Type="[^"]*\/3dmodel"[^>]*>/i.exec(rels);
    const rootPath = ((relMatch && attr(relMatch[0].replace(/^<Relationship/i, ''), 'Target')) || '/3D/3dmodel.model').replace(/^\/+/, '');

    const files = fflate.unzipSync(bytes, { filter: f => /\.model$/i.test(f.name) });
    const models = {};
    const modelFor = (path) => {
      const key = (path || rootPath).replace(/^\/+/, '').toLowerCase();
      if (!(key in models)) {
        const raw = findFile(files, key);
        models[key] = raw ? parseModel(decode(raw)) : undefined;
      }
      return models[key];
    };
    const rootModel = modelFor(rootPath);
    if (!rootModel || !rootModel.build.length) return null;

    const colorsUsed = new Set();
    const meshes = [];
    const material = () => new THREE.MeshPhongMaterial({ vertexColors: true, flatShading: true });

    // Builds the object id of a model part. part is the Orca/Bambu part (sub-object)
    // the object belongs to, and topId the build object it sits under.
    const buildObject = (path, objectId, topId, depth) => {
      const model = modelFor(path);
      if (model === null) throw LEAVE_TO_LOADER;
      if (!model) throw new Error('3MF part missing: ' + path);
      const object = model.objects[objectId];
      if (!object || depth > 8) throw new Error('3MF object missing: ' + objectId);
      const top = settings.objects[topId] || { extruder: 0, parts: {}, volumes: [] };
      const group = new THREE.Group();
      group.name = object.name;
      if (object.mesh) {
        let extruderOf;
        if (settings.kind === 'parts') {
          const part = top.parts && top.parts[objectId];
          const printed = !part || part.printed;
          const extruder = (part && part.extruder) || top.extruder || 1;
          extruderOf = () => (printed ? extruder : 0);
        } else {
          const volumes = top.volumes || [];
          const objectExtruder = top.extruder || 1;
          extruderOf = (t) => {
            for (const v of volumes) {
              if (t >= v.first && t <= v.last) return v.printed ? (v.extruder || objectExtruder) : 0;
            }
            return objectExtruder;
          };
        }
        const built = buildColoredMesh(object.mesh, extruderOf, colours);
        if (built.indices.length) {
          built.colorsUsed.forEach(c => colorsUsed.add(c));
          const geometry = new THREE.BufferGeometry();
          const IndexArray = built.positions.length / 3 > 65535 ? Uint32Array : Uint16Array;
          geometry.setIndex(new THREE.BufferAttribute(new IndexArray(built.indices), 1));
          geometry.setAttribute('position', new THREE.Float32BufferAttribute(built.positions, 3));
          geometry.setAttribute('color', new THREE.Float32BufferAttribute(built.colors, 3));
          const mesh = new THREE.Mesh(geometry, material());
          mesh.name = object.name;
          meshes.push(mesh);
          group.add(mesh);
        }
      }
      for (const c of object.components) {
        const child = buildObject(c.path || path, c.objectId, topId, depth + 1);
        if (c.transform) child.applyMatrix4(matrixFrom(THREE, c.transform));
        group.add(child);
      }
      return group;
    };

    const result = new THREE.Group();
    try {
      for (const item of rootModel.build) {
        const object3D = buildObject(item.path || rootPath, item.objectId, item.objectId, 0);
        if (item.transform) object3D.applyMatrix4(matrixFrom(THREE, item.transform));
        result.add(object3D);
      }
    } catch (e) {
      if (e === LEAVE_TO_LOADER) return null;
      throw e;
    }
    if (!meshes.length) return null;
    // One color for everything: show it like any other 3MF, in the viewer's own color.
    if (colorsUsed.size < 2) {
      for (const mesh of meshes) {
        mesh.geometry.deleteAttribute('color');
        mesh.material = new THREE.MeshPhongMaterial({ color: 0xffffff, flatShading: true });
      }
    }
    result.userData.slicerColors = colorsUsed.size >= 2 ? [...colorsUsed] : [];
    return result;
  }

  const SlicerColors = { decodePaint, walkPaint, parseFilamentColours, parseModelSettings, parseModel, buildColoredMesh, parseSlicerProject };

  root.SlicerColors = SlicerColors;

  // Hook into the 3MFLoader, so the 3D viewer and the grid previews both get the colors.
  const THREE = root.THREE;
  const Loader = THREE && (THREE.ThreeMFLoader || THREE['3MFLoader']);
  if (Loader && Loader.prototype && !Loader.prototype.__slicerColors) {
    const originalParse = Loader.prototype.parse;
    Loader.prototype.parse = function (data) {
      try {
        const group = parseSlicerProject(data, THREE, root.fflate || THREE.fflate);
        if (group) return group;
      } catch (e) {
        console.warn('[3MF] Could not read the slicer colors, showing the model without them:', e && e.message);
      }
      return originalParse.call(this, data);
    };
    Loader.prototype.__slicerColors = true;
  }
})(typeof window !== 'undefined' ? window : globalThis);
