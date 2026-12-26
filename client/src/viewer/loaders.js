// Reads a model's 3D files for the new viewer (issue #67), with three.js from npm.
// Each loader resolves to an object stood upright and centred on the origin, with its
// size in millimetres as width x depth x height on the bed, measured before it was
// turned. The rules are today's viewer's (public/js/viewer.js): STL, 3MF, AMF, PLY and
// STEP are Z-up, OBJ and glTF Y-up, or the axis saved with the Upright button; glTF is
// in metres and the rest in millimetres; a file's own colors are kept for the
// "Original" swatch. Only the files are read: nothing is ever written back.
import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { typeOf, upAxisOf } from './fileTypes.js';

export { VIEWABLE_TYPES, typeOf, defaultUpAxis, upAxisOf, canView } from './fileTypes.js';

const baseName = uri => {
  let name = String(uri || '').split(/[?#]/)[0];
  try { name = decodeURIComponent(name); } catch (e) { /* keep as is */ }
  return name.replace(/\\/g, '/').split('/').pop().toLowerCase();
};

async function fetchBuffer(url) {
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`The file could not be downloaded (${res.status})`);
  return res.arrayBuffer();
}

/** A file's size in its own axes, as width x depth x height on the bed. */
function bedSize(v, up) {
  return up === 'y' ? { x: v.x, y: v.z, z: v.y } : { x: v.x, y: v.y, z: v.z };
}

/** Smooths a mesh's shading except across sharp edges, as today's viewer does. */
function smooth(mesh) {
  const g = mesh.geometry;
  if (!g || !g.attributes || !g.attributes.position) return;
  try {
    if (g.attributes.position.count > 750000) { if (!g.attributes.normal) g.computeVertexNormals(); return; }
    mesh.geometry = toCreasedNormals(g.index ? g.toNonIndexed() : g, Math.PI / 4);
    if (mesh.geometry !== g) g.dispose();
  } catch (e) {
    g.computeVertexNormals();
  }
}

function material(color, extra = {}) {
  return new THREE.MeshStandardMaterial({ color, metalness: 0.05, roughness: 0.55, side: THREE.DoubleSide, ...extra });
}

/** Gives every mesh the viewer's material, keeping the file's own colors to go back to. */
function prepare(root, color, { nativeTest = m => Boolean(m && (m.map || m.vertexColors || (m.color && m.color.getHex() !== 0xffffff))) } = {}) {
  const meshes = [];
  let nativeColors = false;
  root.updateMatrixWorld(true);
  root.traverse(child => {
    if (child.isPoints && child.geometry && child.geometry.attributes.position) {
      const pointColors = Boolean(child.geometry.attributes.color);
      if (pointColors) nativeColors = true;
      child.material = new THREE.PointsMaterial({ color: pointColors ? 0xffffff : color, vertexColors: pointColors, size: 2, sizeAttenuation: false });
      child.userData.original = pointColors ? child.material.clone() : null;
      meshes.push(child);
      return;
    }
    if (!child.isMesh || !child.geometry || !child.geometry.attributes.position) return;
    const source = (Array.isArray(child.material) ? child.material : [child.material]).filter(Boolean);
    const vertexColors = Boolean(child.geometry.attributes.color) && source.some(m => m.vertexColors);
    const native = vertexColors || source.some(nativeTest);
    if (native) nativeColors = true;
    const made = (source.length ? source : [{}]).map(m => (native
      ? material(m.color ? m.color.getHex() : 0xffffff, { map: m.map || null, vertexColors: Boolean(m.vertexColors), transparent: Boolean(m.transparent), opacity: m.opacity != null ? m.opacity : 1 })
      : material(color)));
    child.material = Array.isArray(child.material) ? made : made[0];
    child.userData.original = native ? (Array.isArray(child.material) ? child.material.map(m => m.clone()) : child.material.clone()) : null;
    smooth(child);
    meshes.push(child);
  });
  return { meshes, nativeColors };
}

/** Centres what was read, measures it and stands it up. */
function finish(root, type, up, extra = {}) {
  const inner = new THREE.Group();
  inner.add(root);
  if (type === 'gltf') inner.scale.setScalar(1000);
  inner.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(inner);
  if (box.isEmpty()) throw new Error('This file has nothing to draw');
  const raw = box.getSize(new THREE.Vector3());
  inner.position.sub(box.getCenter(new THREE.Vector3()));
  const object = new THREE.Group();
  object.add(inner);
  object.rotation.set(up === 'y' ? 0 : -Math.PI / 2, 0, 0);
  object.updateMatrixWorld(true);
  return { object, rawSize: bedSize(raw, up), ...extra };
}

async function readStl(f, color) {
  const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
  const geometry = new STLLoader().parse(await fetchBuffer(f.url));
  const hasColors = Boolean(geometry.attributes.color) && geometry.hasColors;
  const mesh = new THREE.Mesh(geometry, material(hasColors ? 0xffffff : color, { vertexColors: hasColors }));
  if (hasColors) mesh.userData.original = mesh.material.clone();
  smooth(mesh);
  return { root: mesh, meshes: [mesh], nativeColors: hasColors };
}

async function readThreeMf(f, color) {
  const [{ ThreeMFLoader }, { readSlicerProject }] = await Promise.all([import('./ThreeMFLoader.js'), import('./slicerColors.js')]);
  const buffer = await fetchBuffer(f.url);
  // A slicer project with painted parts or several filaments gets their colors (#32).
  const root = readSlicerProject(buffer) || new ThreeMFLoader().parse(buffer);
  const { meshes, nativeColors } = prepare(root, color);
  // Each build item is one child: with several, the biggest has to fit when the
  // objects are printed in batches (the printer-fit check).
  const items = root.children.filter(c => { let m = false; c.traverse(x => { if (x.isMesh) m = true; }); return m; });
  return { root, meshes, nativeColors, items };
}

async function readAmf(f, color) {
  const { AMFLoader } = await import('three/examples/jsm/loaders/AMFLoader.js');
  const root = new AMFLoader().parse(await fetchBuffer(f.url));
  return { root, ...prepare(root, color, { nativeTest: m => Boolean(m && (m.vertexColors || (m.color && m.color.getHex() !== 0xaaaaff))) }) };
}

async function readPly(f, color) {
  const { PLYLoader } = await import('three/examples/jsm/loaders/PLYLoader.js');
  const geometry = new PLYLoader().parse(await fetchBuffer(f.url));
  const hasColors = Boolean(geometry.attributes.color);
  const root = new THREE.Group();
  if (geometry.index && geometry.index.count >= 3) {
    root.add(new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: hasColors })));
  } else {
    // A scan's point cloud: no faces to draw.
    root.add(new THREE.Points(geometry, new THREE.PointsMaterial({ color: 0xffffff, vertexColors: hasColors })));
  }
  return { root, ...prepare(root, color, { nativeTest: m => Boolean(m && m.vertexColors) }) };
}

async function readObj(f, color) {
  const [{ OBJLoader }, { MTLLoader }] = await Promise.all([import('three/examples/jsm/loaders/OBJLoader.js'), import('three/examples/jsm/loaders/MTLLoader.js')]);
  let text = new TextDecoder().decode(await fetchBuffer(f.url));
  const loader = new OBJLoader();
  const mtls = (Array.isArray(f.mtl_files) ? f.mtl_files : []).filter(m => m && m.url && m.name);
  const named = [];
  text.replace(/^[ \t]*mtllib[ \t]+(.+?)[ \t\r]*$/gm, (line, rest) => { named.push(rest, ...rest.split(/\s+/)); return line; });
  const mtl = named.map(baseName).map(n => mtls.find(m => baseName(m.name) === n)).find(Boolean)
    || mtls.find(m => m.same_name) || (named.length && mtls.length === 1 ? mtls[0] : null);
  let usesMtl = false;
  if (mtl) {
    try {
      // Only a .mtl's colors are used: its picture maps name files the store can't serve by name.
      const mtlText = new TextDecoder().decode(await fetchBuffer(mtl.url)).split(/\r?\n/)
        .filter(l => !/^\s*(map_\S*|bump|disp|decal|refl|norm)(\s|$)/i.test(l)).join('\n');
      const materials = new MTLLoader().parse(mtlText, '');
      materials.preload();
      const names = Object.keys(materials.materialsInfo || {});
      if (names.length === 1 && !/^[ \t]*usemtl[ \t]/m.test(text)) text = `usemtl ${names[0]}\n${text}`;
      loader.setMaterials(materials);
      usesMtl = names.length > 0;
    } catch (e) { /* drawn without its colors */ }
  }
  const root = loader.parse(text);
  // Lines and points in an OBJ are left out.
  const drop = [];
  root.traverse(c => { if ((c.isLine || c.isPoints) && c !== root) drop.push(c); });
  drop.forEach(c => c.parent && c.parent.remove(c));
  return { root, ...prepare(root, color, { nativeTest: m => usesMtl && Boolean(m && m.color) }) };
}

async function readGltf(f, color) {
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const buffer = await fetchBuffer(f.url);
  let json = null;
  try {
    const view = new DataView(buffer);
    if (buffer.byteLength >= 20 && view.getUint32(0, true) === 0x46546C67) {
      if (view.getUint32(16, true) === 0x4E4F534A) json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, view.getUint32(12, true))));
    } else {
      json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer)));
    }
  } catch (e) { json = null; }
  if (!json) throw new Error('This glTF file could not be read');
  const compressed = ['KHR_draco_mesh_compression', 'KHR_texture_basisu', 'EXT_meshopt_compression']
    .filter(n => (json.extensionsRequired || []).includes(n) || (json.extensionsUsed || []).includes(n));
  if (compressed.length) throw new Error("This glTF file is compressed (Draco, KTX2 or meshopt), which the preview can't show yet. It can still be downloaded.");
  const parts = new Map();
  (Array.isArray(f.gltf_files) ? f.gltf_files : []).forEach(p => { const k = baseName(p.name); if (k && !parts.has(k)) parts.set(k, p.url); });
  const inline = u => /^(data|blob):/i.test(String(u || ''));
  const missing = (json.buffers || []).filter(b => b.uri && !inline(b.uri) && !parts.has(baseName(b.uri))).map(b => b.uri);
  if (missing.length) throw new Error(`This glTF file keeps its mesh in ${missing.join(', ')}, which isn't in this model. Add it to the model to see the preview.`);
  // A missing texture leaves the model white instead of stopping the preview.
  const WHITE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC';
  const manager = new THREE.LoadingManager();
  manager.setURLModifier(u => (inline(u) ? u : parts.get(baseName(u)) || WHITE));
  const gltf = await new Promise((resolve, reject) => new GLTFLoader(manager).parse(buffer, '', resolve,
    err => reject(err instanceof Error ? err : new Error('This glTF file could not be read'))));
  const root = gltf.scene || (gltf.scenes && gltf.scenes[0]);
  if (!root) throw new Error('This glTF file has no scene to show');
  return { root, ...prepare(root, color) };
}

/**
 * A STEP file, turned into meshes by occt-import-js (OpenCascade as wasm) in a worker,
 * the same one today's viewer uses. A file too big for it says so.
 */
function readStep(f, color, onProgress) {
  return new Promise((resolve, reject) => {
    let worker;
    try { worker = new Worker('/js/vendor/occt/occt-import-js-worker.js'); } catch (e) { reject(new Error('The STEP importer could not start')); return; }
    let settled = false;
    let sent = false;
    const done = (fn, arg) => { if (settled) return; settled = true; clearTimeout(timer); worker.terminate(); fn(arg); };
    const timer = setTimeout(() => done(reject, new Error('This STEP file is too complex to show here: converting it took too long. It can still be downloaded and opened in a slicer or CAD program.')), 120000);
    worker.onerror = () => done(reject, new Error(sent
      ? 'This STEP file is too complex to show here. It can still be downloaded and opened in a slicer or CAD program.'
      : 'The STEP importer could not start'));
    worker.onmessage = ev => {
      try {
        const result = ev.data;
        if (!result || !result.success) throw new Error('This file could not be read as STEP');
        if (!result.meshes || !result.meshes.length) throw new Error('This STEP file has no shapes to draw');
        const root = new THREE.Group();
        const meshes = [];
        let nativeColors = false;
        for (const m of result.meshes) {
          const g = new THREE.BufferGeometry();
          g.setAttribute('position', new THREE.Float32BufferAttribute(m.attributes.position.array, 3));
          if (m.attributes.normal && m.attributes.normal.array) g.setAttribute('normal', new THREE.Float32BufferAttribute(m.attributes.normal.array, 3));
          if (m.index && m.index.array) g.setIndex(new THREE.Uint32BufferAttribute(m.index.array, 1));
          if (!g.attributes.normal) g.computeVertexNormals();
          const own = m.color && m.color.length === 3;
          if (own) nativeColors = true;
          const mesh = new THREE.Mesh(g, material(own ? new THREE.Color(m.color[0], m.color[1], m.color[2]) : color));
          mesh.name = m.name || '';
          mesh.userData.original = own ? mesh.material.clone() : null;
          root.add(mesh);
          meshes.push(mesh);
        }
        done(resolve, { root, meshes, nativeColors });
      } catch (err) { done(reject, err); }
    };
    if (onProgress) onProgress('Downloading the STEP file…');
    fetchBuffer(f.url).then(buffer => {
      if (settled) return;
      if (onProgress) onProgress('Turning the STEP file into shapes…');
      sent = true;
      worker.postMessage({ format: 'step', buffer: new Uint8Array(buffer), params: null });
    }).catch(err => done(reject, err));
  });
}

const READERS = { stl: readStl, '3mf': readThreeMf, amf: readAmf, ply: readPly, obj: readObj, gltf: readGltf, step: readStep };

/**
 * Reads one 3D file: { object, rawSize, meshes, nativeColors, is3MF, largest }.
 * color is the color for parts that have none of their own.
 */
export async function loadFile(f, color = 0x00ccee, onProgress = null) {
  const type = typeOf(f);
  const read = READERS[type];
  if (!read) throw new Error(`The viewer can't show ${type.toUpperCase() || 'this kind of'} files.`);
  const up = upAxisOf(f);
  const got = await read(f, color, onProgress);
  if (!got.meshes || !got.meshes.length) throw new Error('This file has nothing to draw');
  let largest = null;
  if (got.items && got.items.length > 1) {
    for (const item of got.items) {
      item.updateMatrixWorld(true);
      const s = bedSize(new THREE.Box3().setFromObject(item).getSize(new THREE.Vector3()), up);
      if (!largest || s.x * s.y * s.z > largest.x * largest.y * largest.z) largest = s;
    }
  }
  return finish(got.root, type, up, { meshes: got.meshes, nativeColors: got.nativeColors, is3MF: type === '3mf', largest });
}

/** Frees what a loaded object holds on the graphics card. */
export function disposeObject(object) {
  if (!object) return;
  object.traverse(o => {
    if (o.geometry) o.geometry.dispose();
    const mats = [o.material, o.userData && o.userData.original].flat().filter(Boolean);
    mats.forEach(m => { Object.values(m).forEach(v => { if (v && v.isTexture) v.dispose(); }); if (m.dispose) m.dispose(); });
  });
}

/**
 * The printer-fit check (#59): a file's size in mm after its up axis, { x, y, z } plus
 * `largest` for a 3MF with several objects. The file is only read.
 */
export async function measureFile(f) {
  const loaded = await loadFile(f);
  const size = { ...loaded.rawSize };
  if (loaded.largest) size.largest = loaded.largest;
  disposeObject(loaded.object);
  return size;
}
