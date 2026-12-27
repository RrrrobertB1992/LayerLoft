/* ─── 3D STL Viewer ───────────────────────────────────────────────────── */
const Viewer = {
  activeViewers: [],

  // The 3D file types the viewer and the grid pictures can show. A .glb and a .gltf
  // are both type 'gltf' (like .step and .stp are both 'step').
  MODEL_TYPES: ['stl', '3mf', 'step', 'obj', 'amf', 'gltf', 'ply'],

  isModelType(type) {
    return Viewer.MODEL_TYPES.includes(String(type || '').toLowerCase());
  },

  // A file's type from its name or URL, for a file whose type isn't known.
  typeFromUrl(url) {
    const m = /\.([a-z0-9]+)(?:[?#].*)?$/i.exec(String(url || ''));
    const ext = m ? m[1].toLowerCase() : '';
    if (ext === 'stp') return 'step';
    if (ext === 'glb') return 'gltf';
    if (ext === 'bgcode') return 'gcode';
    return ['3mf', 'obj', 'step', 'amf', 'gltf', 'ply', 'gcode'].includes(ext) ? ext : 'stl';
  },

  /** Stops and frees one viewer whose canvas has left the page. */
  release(v) {
    this.activeViewers = this.activeViewers.filter(other => other !== v);
    if (v.animId) cancelAnimationFrame(v.animId);
    if (v.resizeObserver) v.resizeObserver.disconnect();
    if (v.onKeyDown) window.removeEventListener('keydown', v.onKeyDown);
    if (v.controls) v.controls.dispose();
    if (v.renderer) {
      v.renderer.dispose();
      if (v.renderer.forceContextLoss) v.renderer.forceContextLoss();
    }
  },

  /**
   * Stops and frees only the viewers inside el (a dialog being closed), and leaves the
   * others drawing: closing the Full Screen preview keeps the viewer in the file
   * dialog under it (#178).
   */
  releaseIn(el) {
    if (!el) return;
    for (const v of this.activeViewers.slice()) {
      if (v.container && el.contains(v.container)) this.release(v);
    }
  },

  cleanup() {
    for (const v of this.activeViewers) {
      if (v.animId) cancelAnimationFrame(v.animId);
      if (v.renderer) { v.renderer.dispose(); }
      if (v.controls) v.controls.dispose();
      if (v.resizeObserver) v.resizeObserver.disconnect();
      if (v.onKeyDown) window.removeEventListener('keydown', v.onKeyDown);
    }
    document.body.style.overflow = '';
    this.activeViewers = [];
  },

  // White lights for the 3D viewer and the grid pictures, so a model shows its own
  // colours. GyroidVault lit models with a cyan and a purple light over a blue-grey
  // ambient light, which turned white models light blue and shifted painted, .mtl
  // and vertex colours. The directions are GyroidVault's: a key light from above,
  // a dimmer fill from below and behind, and a light from the front.
  addLights(scene) {
    scene.add(new THREE.AmbientLight(0xffffff, 0.35));

    const key = new THREE.DirectionalLight(0xffffff, 0.75);
    key.position.set(1, 2, 1);
    scene.add(key);

    const fill = new THREE.DirectionalLight(0xffffff, 0.3);
    fill.position.set(-2, -1, -1);
    scene.add(fill);

    const front = new THREE.DirectionalLight(0xffffff, 0.3);
    front.position.set(0, -1, 2);
    scene.add(front);
  },

  // STEP/STP is B-rep, not a mesh, so it has to be tessellated before three.js
  // can draw it. occt-import-js (OpenCascade compiled to wasm) does that in a
  // worker: the ~7.6 MB wasm is fetched here and nowhere else, so it only costs
  // anything when someone actually opens a STEP file, and a heavy part tying up
  // OpenCascade for a while does not lock up the tab.
  // timeoutMs: how long the conversion may take (the grid pictures wait less than the viewer).
  loadStepGeometry(url, colorHex = 0x00ccee, onProgress = null, upAxis = 'z', { timeoutMs = 120000 } = {}) {
    return new Promise((resolve, reject) => {
      let worker;
      try {
        worker = new Worker('/js/vendor/occt/occt-import-js-worker.js');
      } catch (e) {
        reject(new Error('STEP importer failed to start'));
        return;
      }
      let settled = false;
      let timer = null;
      // Set once the file is in the worker: an error after that is the file, not the importer.
      let sent = false;
      const finish = (fn, arg) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        worker.terminate();
        fn(arg);
      };
      timer = setTimeout(
        () => finish(reject, new Error('This STEP file is too complex to show here: converting it took too long. It can still be downloaded and opened in a slicer or CAD program.')),
        timeoutMs
      );

      // A worker that dies while converting (usually out of memory) had a file too big for it.
      worker.onerror = () => finish(reject, new Error(sent
        ? 'This STEP file is too complex to show here. It can still be downloaded and opened in a slicer or CAD program.'
        : 'Could not load the STEP importer'));
      worker.onmessage = (ev) => {
        try {
          const result = ev.data;
          if (!result || !result.success) throw new Error('This file could not be read as STEP');
          if (!result.meshes || result.meshes.length === 0) throw new Error('No displayable geometry in this STEP file');

          const inner = new THREE.Group();
          for (const m of result.meshes) {
            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute('position', new THREE.Float32BufferAttribute(m.attributes.position.array, 3));
            if (m.attributes.normal && m.attributes.normal.array) {
              geometry.setAttribute('normal', new THREE.Float32BufferAttribute(m.attributes.normal.array, 3));
            }
            if (m.index && m.index.array) {
              geometry.setIndex(new THREE.Uint32BufferAttribute(m.index.array, 1));
            }
            if (!geometry.attributes.normal) geometry.computeVertexNormals();
            const color = (m.color && m.color.length === 3)
              ? new THREE.Color(m.color[0], m.color[1], m.color[2])
              : new THREE.Color(colorHex);
            inner.add(new THREE.Mesh(geometry, new THREE.MeshPhongMaterial({
              color, specular: 0x333333, shininess: 35, flatShading: false, side: THREE.DoubleSide
            })));
          }

          // Real-world millimetres, measured before the Z-up → Y-up rotation.
          const fileSize = new THREE.Vector3();
          const modelBox = new THREE.Box3().setFromObject(inner);
          modelBox.getSize(fileSize);
          const rawSize = Viewer.bedSize(fileSize, upAxis);
          inner.position.sub(modelBox.getCenter(new THREE.Vector3()));

          // CAD is Z-up, the viewer world is Y-up.
          const object = new THREE.Group();
          object.add(inner);
          Viewer.orientUp(object, upAxis);

          finish(resolve, { object, rawSize });
        } catch (err) {
          finish(reject, err);
        }
      };

      if (onProgress) onProgress('Downloading STEP file…');
      fetch(url, { credentials: 'same-origin' })
        .then(r => {
          if (!r.ok) throw new Error('Could not download the file (HTTP ' + r.status + ')');
          return r.arrayBuffer();
        })
        .then(buffer => {
          if (settled) return;
          if (onProgress) onProgress('Tessellating STEP geometry…');
          sent = true;
          worker.postMessage({ format: 'step', buffer: new Uint8Array(buffer), params: null });
        })
        .catch(err => finish(reject, err));
    });
  },

  // The name of the loader that reads a file, for the "[Viewer] Using loader:" log.
  // It follows the same file-type choice as loadGeometryPromise, so an OBJ or STEP
  // file is not logged as read by the STL loader.
  loaderNameFor(fileUrl, fileType = null) {
    const url = String(fileUrl || '');
    const type = fileType ? String(fileType).toLowerCase() : null;
    const is = (ext, re) => type ? type === ext : re.test(url);
    if (type === 'gcode' || type === 'bgcode' || (!type && /\.b?gcode(\?|$)/i.test(url))) return 'GCodePreview';
    if (is('step', /\.(step|stp)(\?|$)/i)) return 'STEP worker (occt-import-js)';
    if (is('obj', /\.obj(\?|$)/i)) return THREE.OBJLoader ? 'OBJLoader' : 'Unknown';
    if (is('amf', /\.amf(\?|$)/i)) return THREE.AMFLoader ? 'AMFLoader' : 'Unknown';
    if (is('gltf', /\.(glb|gltf)(\?|$)/i)) return THREE.GLTFLoader ? 'GLTFLoader' : 'Unknown';
    if (is('ply', /\.ply(\?|$)/i)) return THREE.PLYLoader ? 'PLYLoader' : 'Unknown';
    if (is('3mf', /\.3mf(\?|$)/i)) {
      const cls = THREE.ThreeMFLoader || THREE['3MFLoader'] || THREE.MFLoader;
      return cls ? (cls.name || '3MFLoader') : 'Unknown';
    }
    return THREE.STLLoader ? (THREE.STLLoader.name || 'STLLoader') : 'Unknown';
  },

  // The .mtl file for an OBJ, from the .mtl files kept with the model
  // ({ name, url, same_name }): the one the OBJ names with "mtllib", else the one with
  // the OBJ's own file name (cube.obj and cube.mtl), else, when the OBJ names a .mtl
  // that isn't there and the model has exactly one, that one.
  pickMtlFile(objText, mtlFiles) {
    const files = Array.isArray(mtlFiles) ? mtlFiles.filter(f => f && f.url && f.name) : [];
    if (!files.length) return null;
    const names = [];
    String(objText).replace(/^[ \t]*mtllib[ \t]+(.+?)[ \t\r]*$/gm, (line, rest) => {
      names.push(rest, ...rest.split(/\s+/));
      return line;
    });
    const base = n => String(n).replace(/\\/g, '/').split('/').pop().toLowerCase();
    for (const wanted of names.map(base)) {
      const hit = files.find(f => base(f.name) === wanted);
      if (hit) return hit;
    }
    const sameName = files.find(f => f.same_name);
    if (sameName) return sameName;
    return names.length && files.length === 1 ? files[0] : null;
  },

  // Only the colors of a .mtl are used: picture maps (map_Kd, bump, ...) point to
  // image files by name, which a ZIP or the store can't serve by that name.
  /**
   * Gives a mesh normals it can be lit with. A file's own normals are kept, but some exporters
   * write an STL with every normal zero (or none at all) and the mesh then draws black or flat.
   */
  ensureNormals(geometry) {
    const n = geometry.attributes && geometry.attributes.normal;
    let usable = Boolean(n && n.count > 0);
    if (usable) {
      usable = false;
      for (let i = 0; i < n.array.length; i++) { if (n.array[i] !== 0) { usable = true; break; } }
    }
    if (!usable) geometry.computeVertexNormals();
    return !usable;
  },

  stripMtlTextures(text) {
    return String(text).split(/\r?\n/).filter(l => !/^\s*(map_\S*|bump|disp|decal|refl|norm)(\s|$)/i.test(l)).join('\n');
  },

  // Loads an OBJ, with the colors of its .mtl when pickMtlFile finds one in
  // mtlFiles. An OBJ that uses no material ("usemtl") takes the material of a .mtl
  // that has only one. A .mtl that can't be read only costs the colors. Resolves to
  // { group, usesMtl, materialNames }.
  loadObjGroup(url, mtlFiles = []) {
    if (!THREE.OBJLoader) return Promise.reject(new Error('Loader not found'));
    const hasMtl = Array.isArray(mtlFiles) && mtlFiles.length > 0;
    if (!hasMtl || !THREE.MTLLoader || typeof fetch !== 'function') {
      return new Promise((resolve, reject) => new THREE.OBJLoader().load(url, group => resolve({ group, usesMtl: false, materialNames: [] }), undefined, reject));
    }
    return (async () => {
      const res = await fetch(url, { credentials: 'same-origin' });
      if (!res.ok) throw new Error(`Could not load the OBJ file (${res.status})`);
      let text = await res.text();
      const loader = new THREE.OBJLoader();
      let usesMtl = false;
      let materialNames = [];
      const mtl = Viewer.pickMtlFile(text, mtlFiles);
      if (mtl) {
        try {
          const r = await fetch(mtl.url, { credentials: 'same-origin' });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const materials = new THREE.MTLLoader().parse(Viewer.stripMtlTextures(await r.text()), '');
          materials.preload();
          materialNames = Object.keys(materials.materialsInfo || {});
          if (materialNames.length === 1 && !/^[ \t]*usemtl[ \t]/m.test(text)) text = `usemtl ${materialNames[0]}\n${text}`;
          loader.setMaterials(materials);
          usesMtl = materialNames.length > 0;
        } catch (e) {
          console.warn(`[Viewer] Could not use ${mtl.name}, showing the OBJ without its colors: ${e.message}`);
        }
      }
      return { group: loader.parse(text), usesMtl, materialNames };
    })();
  },

  // Writes the colors of a mesh's .mtl materials onto its vertices, so one material
  // with vertex colors shows them (and the color swatches and "original" work as for
  // other colored files). With materialNames, a part whose material the .mtl doesn't
  // have gets fallbackColor. Returns false when no part has a .mtl color.
  colorFromMaterials(geometry, material, materialNames = null, fallbackColor = 0x00ccee) {
    const mats = (Array.isArray(material) ? material : [material]).filter(Boolean);
    const known = Array.isArray(materialNames) ? new Set(materialNames) : null;
    const fromMtl = m => m && m.color && (!known || known.has(m.name));
    if (!mats.some(fromMtl)) return false;
    const pos = geometry.attributes.position;
    const index = geometry.index;
    const total = index ? index.count : pos.count;
    const fb = new THREE.Color(fallbackColor);
    const colors = new Float32Array(pos.count * 3);
    for (let v = 0; v < pos.count; v++) { colors[v * 3] = fb.r; colors[v * 3 + 1] = fb.g; colors[v * 3 + 2] = fb.b; }
    const groups = geometry.groups && geometry.groups.length ? geometry.groups : [{ start: 0, count: total, materialIndex: 0 }];
    for (const g of groups) {
      const m = (Array.isArray(material) ? material[g.materialIndex] : material) || mats[0];
      if (!fromMtl(m)) continue;
      const c = m.color;
      const end = Math.min(g.start + g.count, total);
      for (let i = g.start; i < end; i++) {
        const v = index ? index.getX(i) : i;
        colors[v * 3] = c.r; colors[v * 3 + 1] = c.g; colors[v * 3 + 2] = c.b;
      }
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return true;
  },

  // Which way is up in a file. The viewer world is Y-up. STL, STEP, 3MF and AMF are
  // Z-up (the 3MF and AMF specifications say so). glTF is Y-up (its specification
  // says so). An OBJ has no rule, and most programs (Blender, SketchUp, Meshmixer,
  // scanners) write it Y-up, so an OBJ is read Y-up. A PLY has no rule either; it is
  // read Z-up like an STL, as Blender writes it. A file that is the other way round
  // keeps the up axis set for it with the Upright button (upAxis 'y' or 'z' in the
  // file's metadata).
  defaultUpAxis(fileType) {
    return ['obj', 'gltf'].includes(String(fileType || '').toLowerCase()) ? 'y' : 'z';
  },

  upAxisFor(fileType, upAxis = null) {
    return upAxis === 'y' || upAxis === 'z' ? upAxis : Viewer.defaultUpAxis(fileType);
  },

  // Turns an object read from a file so its up axis points up in the viewer.
  orientUp(object, upAxis) {
    object.rotation.set(upAxis === 'y' ? 0 : -Math.PI / 2, 0, 0);
    return object;
  },

  // A size measured in the file's own axes, as width × depth × height on the bed.
  bedSize(size, upAxis) {
    return upAxis === 'y' ? new THREE.Vector3(size.x, size.z, size.y) : size;
  },

  /**
   * The bed check (#59): measures a 3D file (STL, 3MF, OBJ, STEP) with the same
   * loaders the viewer uses and resolves to its size in mm after its up axis:
   * { x, y, z } (width, depth, height on the bed), plus `largest` for a 3MF with
   * several objects: the one with the biggest bounding box. The file is only read.
   * file: { url, file_type, up_axis, mtl_files }.
   */
  async measureFile(file) {
    const type = String(file.file_type || '').toLowerCase();
    const up = Viewer.upAxisFor(type, file.up_axis);
    const sizeOf = obj => {
      obj.updateMatrixWorld(true);
      const v = new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3());
      return Viewer.bedSize(v, up);
    };
    const plain = v => ({ x: v.x, y: v.y, z: v.z });
    const dispose = obj => obj && obj.traverse && obj.traverse(c => {
      if (c.geometry) c.geometry.dispose();
      (Array.isArray(c.material) ? c.material : [c.material]).forEach(m => m && m.dispose && m.dispose());
    });
    if (type === 'step') {
      // loadStepGeometry measures the file itself, after the up axis.
      const { object, rawSize } = await Viewer.loadStepGeometry(file.url, 0x00ccee, null, up);
      dispose(object);
      return plain(rawSize);
    }
    if (type === 'obj') {
      const { group } = await Viewer.loadObjGroup(file.url, []);
      const size = sizeOf(group);
      dispose(group);
      return plain(size);
    }
    if (type === 'stl') {
      const geometry = await new Promise((resolve, reject) => new THREE.STLLoader().load(file.url, resolve, undefined, reject));
      geometry.computeBoundingBox();
      const v = geometry.boundingBox.getSize(new THREE.Vector3());
      geometry.dispose();
      return plain(Viewer.bedSize(v, up));
    }
    if (type === '3mf') {
      const Loader = THREE.ThreeMFLoader || THREE['3MFLoader'] || THREE.MFLoader;
      if (!Loader) throw new Error('Loader not found');
      const object = await new Promise((resolve, reject) => new Loader().load(file.url, resolve, undefined, reject));
      const out = plain(sizeOf(object));
      // Each build item of a 3MF is one child: with several, the biggest is the one
      // that has to fit when the objects are printed in batches.
      const items = (object.children || []).filter(c => {
        let mesh = false;
        c.traverse(x => { if (x.isMesh) mesh = true; });
        return mesh;
      });
      if (items.length > 1) {
        let best = null;
        for (const item of items) {
          const v = sizeOf(item);
          if (!best || v.x * v.y * v.z > best.x * best.y * best.z) best = v;
        }
        out.largest = plain(best);
      }
      dispose(object);
      return out;
    }
    if (type === 'amf' || type === 'gltf' || type === 'ply') {
      // buildMeshObject measures the file in millimetres, after the up axis.
      const { object, rawSize } = await Viewer.loadModelObject(file.url, type, 0x00ccee, { gltfFiles: file.gltf_files || [], upAxis: file.up_axis || null });
      dispose(object);
      return plain(rawSize);
    }
    throw new Error('This kind of file has no size');
  },

  // Turns what THREE.OBJLoader returns into an object the viewer and the grid
  // thumbnails can show. It is turned so its up axis (Y unless set) points up. Colors written on the vertices ("v x y z r g b") are kept. With
  // useMaterialColors (the OBJ was read with its .mtl), the .mtl colors are kept too.
  // Without a .mtl the mesh gets the viewer color, so an OBJ whose .mtl is missing
  // still shows. Lines and points in the file are left out.
  buildObjObject(group, colorHex = 0x00ccee, { useMaterialColors = false, materialNames = null, upAxis = null } = {}) {
    const inner = new THREE.Group();
    const meshes = [];
    let hasNativeColors = false;
    group.traverse(child => {
      if (!child.isMesh || !child.geometry) return;
      const geometry = child.geometry;
      const pos = geometry.attributes && geometry.attributes.position;
      if (!pos || pos.count < 3) return;
      let vertexColors = Boolean(geometry.attributes.color);
      if (!vertexColors && useMaterialColors) vertexColors = Viewer.colorFromMaterials(geometry, child.material, materialNames, colorHex);
      if (vertexColors) hasNativeColors = true;
      if (!geometry.attributes.normal) geometry.computeVertexNormals();
      const mesh = new THREE.Mesh(geometry, new THREE.MeshPhongMaterial({
        color: vertexColors ? 0xffffff : colorHex,
        vertexColors,
        specular: 0x333333,
        shininess: 35,
        flatShading: false,
        side: THREE.DoubleSide
      }));
      mesh.name = child.name || '';
      inner.add(mesh);
      meshes.push(mesh);
    });
    if (meshes.length === 0) throw new Error('No displayable geometry in this OBJ file');

    // Real-world size, measured before the object is turned upright.
    const fileSize = new THREE.Vector3();
    const box = new THREE.Box3().setFromObject(inner);
    box.getSize(fileSize);
    inner.position.sub(box.getCenter(new THREE.Vector3()));

    const up = Viewer.upAxisFor('obj', upAxis);
    const rawSize = Viewer.bedSize(fileSize, up);
    const object = new THREE.Group();
    object.add(inner);
    Viewer.orientUp(object, up);
    return { object, rawSize, hasNativeColors, meshes };
  },

  // The bytes of a file, for the loaders that parse what they're given.
  fetchBuffer(url) {
    return fetch(url, { credentials: 'same-origin' }).then(res => {
      if (!res.ok) throw new Error(`Could not download the file (${res.status})`);
      return res.arrayBuffer();
    });
  },

  // The JSON part of a .gltf or .glb file, or null when it can't be read.
  gltfJson(buffer) {
    try {
      const view = new DataView(buffer);
      let text;
      if (buffer.byteLength >= 20 && view.getUint32(0, true) === 0x46546C67) {
        // A .glb: a 12-byte header, then the JSON chunk (its length, its type, the JSON).
        const length = view.getUint32(12, true);
        if (view.getUint32(16, true) !== 0x4E4F534A) return null;
        text = new TextDecoder().decode(new Uint8Array(buffer, 20, length));
      } else {
        text = new TextDecoder().decode(new Uint8Array(buffer));
      }
      return JSON.parse(text);
    } catch (e) {
      return null;
    }
  },

  // An AMF file as a group of meshes. A zipped AMF is opened with fflate.
  loadAmfRoot(url) {
    if (!THREE.AMFLoader) return Promise.reject(new Error('AMF loader not found'));
    return Viewer.fetchBuffer(url).then(buffer => new THREE.AMFLoader().parse(buffer));
  },

  // A .glb or .gltf file as a scene. A .gltf can keep its mesh data (.bin) and
  // textures in files of their own; gltfFiles lists the ones the model has
  // ({ name, url }), and each part the .gltf names is found by its file name.
  loadGltfRoot(url, gltfFiles = []) {
    if (!THREE.GLTFLoader) return Promise.reject(new Error('glTF loader not found'));
    return Viewer.fetchBuffer(url).then(buffer => new Promise((resolve, reject) => {
      const json = Viewer.gltfJson(buffer);
      if (!json) throw new Error('This glTF file could not be read');
      const compressed = ['KHR_draco_mesh_compression', 'KHR_texture_basisu', 'EXT_meshopt_compression']
        .filter(name => (json.extensionsRequired || []).includes(name) || (json.extensionsUsed || []).includes(name));
      if (compressed.length) throw new Error("This glTF file is compressed (Draco, KTX2 or meshopt), which the preview can't show yet. It can still be downloaded.");

      const byName = new Map();
      (gltfFiles || []).forEach(f => {
        const key = String(f.name || '').toLowerCase();
        if (key && !byName.has(key)) byName.set(key, f.url);
      });
      const baseName = uri => {
        let name = String(uri || '').split(/[?#]/)[0];
        try { name = decodeURIComponent(name); } catch (e) {}
        return name.replace(/\\/g, '/').split('/').pop().toLowerCase();
      };
      const isInline = uri => /^(data|blob):/i.test(String(uri || ''));
      const missingBuffers = (json.buffers || [])
        .filter(b => b.uri && !isInline(b.uri) && !byName.has(baseName(b.uri)))
        .map(b => b.uri);
      if (missingBuffers.length) {
        throw new Error(`This glTF file keeps its mesh in ${missingBuffers.join(', ')}, which isn't in this model. Add it to the model to see the preview.`);
      }
      // A missing texture leaves the model white instead of stopping the preview.
      const WHITE_PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC';
      const manager = new THREE.LoadingManager();
      manager.setURLModifier(requested => {
        if (isInline(requested)) return requested;
        const found = byName.get(baseName(requested));
        if (found) return found;
        console.warn('[Viewer] glTF texture not in this model:', requested);
        return WHITE_PIXEL;
      });
      const loader = new THREE.GLTFLoader(manager);
      loader.parse(buffer, '', gltf => {
        const root = gltf.scene || (gltf.scenes && gltf.scenes[0]);
        if (!root) return reject(new Error('This glTF file has no scene to show'));
        resolve(root);
      }, err => reject(err instanceof Error ? err : new Error(String(err && err.message || err || 'This glTF file could not be read'))));
    }));
  },

  // A PLY file as a mesh, or as points when it has no faces (a scan's point cloud).
  loadPlyRoot(url) {
    if (!THREE.PLYLoader) return Promise.reject(new Error('PLY loader not found'));
    return Viewer.fetchBuffer(url).then(buffer => {
      const geometry = new THREE.PLYLoader().parse(buffer);
      const hasColors = Boolean(geometry.attributes.color);
      const group = new THREE.Group();
      if (geometry.index && geometry.index.count >= 3) {
        group.add(new THREE.Mesh(geometry, new THREE.MeshPhongMaterial({ color: 0xffffff, vertexColors: hasColors })));
      } else {
        group.add(new THREE.Points(geometry, new THREE.PointsMaterial({ color: 0xffffff, vertexColors: hasColors, size: 2, sizeAttenuation: false })));
      }
      return group;
    });
  },

  // Gets an AMF, glTF or PLY file ready to show: the viewer's material on every mesh
  // (keeping the file's own colors and textures, which the "Original" swatch shows),
  // normals where the file has none, measured in millimetres, centred and stood
  // upright. Meshes that need smoothing are marked userData.needsSmoothing.
  buildMeshObject(root, colorHex = 0x00ccee, { fileType = 'stl', upAxis = null } = {}) {
    const type = String(fileType || '').toLowerCase();
    // glTF is in metres; AMF and PLY are in millimetres (the AMF loader applies the file's unit).
    const unitScale = type === 'gltf' ? 1000 : 1;
    const meshes = [];
    let hasNativeColors = false;
    const isNativeColor = (material) => {
      if (!material) return false;
      if (material.map || material.vertexColors) return true;
      if (!material.color) return false;
      const hex = material.color.getHex();
      if (type === 'amf') return hex !== 0xaaaaff;
      return hex !== 0xffffff;
    };
    const toPhong = (material, native) => {
      if (!native) {
        return new THREE.MeshPhongMaterial({ color: colorHex, specular: 0x333333, shininess: 35, flatShading: false, side: THREE.DoubleSide });
      }
      const phong = new THREE.MeshPhongMaterial({
        color: material.color ? material.color.getHex() : 0xffffff,
        map: material.map || null,
        vertexColors: Boolean(material.vertexColors),
        transparent: Boolean(material.transparent),
        opacity: material.opacity != null ? material.opacity : 1,
        specular: 0x333333,
        shininess: 35,
        flatShading: false,
        side: THREE.DoubleSide
      });
      return phong;
    };

    root.updateMatrixWorld(true);
    root.traverse(child => {
      if (child.isPoints && child.geometry && child.geometry.attributes.position) {
        const pointColors = Boolean(child.geometry.attributes.color);
        if (pointColors) hasNativeColors = true;
        child.material = new THREE.PointsMaterial({
          color: pointColors ? 0xffffff : colorHex,
          vertexColors: pointColors,
          size: 2,
          sizeAttenuation: false
        });
        if (pointColors) child.userData.origMaterial = child.material.clone();
        meshes.push(child);
        return;
      }
      if (!child.isMesh || !child.geometry || !child.geometry.attributes.position) return;
      let geometry = child.geometry;
      if (!geometry.attributes.normal) {
        // Shared corners would round off sharp edges, so small meshes are split and
        // smoothed by angle later; a very big one keeps its shared corners.
        if (geometry.index && geometry.index.count <= 750000) {
          geometry = geometry.toNonIndexed();
          child.geometry = geometry;
        }
        geometry.computeVertexNormals();
        child.userData.needsSmoothing = true;
      }
      const source = Array.isArray(child.material) ? child.material : [child.material];
      const hasVertexColors = Boolean(geometry.attributes.color);
      const native = source.some(isNativeColor) || (hasVertexColors && source.some(m => m && m.vertexColors));
      if (native) hasNativeColors = true;
      const replaced = source.map(m => toPhong(m || {}, native));
      child.material = Array.isArray(child.material) ? replaced : replaced[0];
      if (native) {
        try { child.userData.origMaterial = Array.isArray(child.material) ? child.material.map(m => m.clone()) : child.material.clone(); } catch (e) {}
      }
      meshes.push(child);
    });
    if (meshes.length === 0) throw new Error(`No displayable geometry in this ${type === 'gltf' ? 'glTF' : type.toUpperCase()} file`);

    const inner = new THREE.Group();
    inner.add(root);
    if (unitScale !== 1) inner.scale.setScalar(unitScale);
    inner.updateMatrixWorld(true);

    // Real-world size, measured before the object is turned upright.
    const fileSize = new THREE.Vector3();
    const box = new THREE.Box3().setFromObject(inner);
    if (box.isEmpty()) throw new Error(`No displayable geometry in this ${type === 'gltf' ? 'glTF' : type.toUpperCase()} file`);
    box.getSize(fileSize);
    inner.position.sub(box.getCenter(new THREE.Vector3()));

    const up = Viewer.upAxisFor(type, upAxis);
    const rawSize = Viewer.bedSize(fileSize, up);
    const object = new THREE.Group();
    object.add(inner);
    Viewer.orientUp(object, up);
    return { object, rawSize, hasNativeColors, meshes };
  },

  // An AMF, glTF or PLY file, ready to show (see buildMeshObject).
  loadModelObject(url, fileType, colorHex = 0x00ccee, { gltfFiles = [], upAxis = null } = {}) {
    const type = String(fileType || '').toLowerCase();
    const load = type === 'amf' ? Viewer.loadAmfRoot(url)
      : type === 'gltf' ? Viewer.loadGltfRoot(url, gltfFiles)
      : type === 'ply' ? Viewer.loadPlyRoot(url)
      : Promise.reject(new Error(`Unsupported file type: ${fileType}`));
    return load.then(root => Viewer.buildMeshObject(root, colorHex, { fileType: type, upAxis }));
  },

  create(containerId, fileUrl, fileType = null, meta = {}) {
    const container = document.getElementById(containerId);
    if (!container || typeof THREE === 'undefined') return;
    const is3MF = fileType === '3mf' || (!fileType && fileUrl.toLowerCase().includes('.3mf'));
    const isGcode = fileType === 'gcode' || fileType === 'bgcode' || (!fileType && (fileUrl.toLowerCase().includes('.gcode') || fileUrl.toLowerCase().includes('.bgcode')));
    console.log('[Viewer] Create:', { fileUrl, fileType, is3MF, isGcode });
    
    if (isGcode && typeof GCodePreview !== 'undefined') {
      container.style.position = 'relative';
      container.innerHTML = `
        <canvas style="width:100%;height:100%;display:block;"></canvas>
        <div class="gcode-controls-bar" style="position:absolute;bottom:12px;left:12px;right:12px;background:color-mix(in srgb, var(--media-panel) 85%, transparent);backdrop-filter:blur(8px);border:1px solid var(--border);border-radius:8px;padding:8px 14px;display:flex;align-items:center;gap:12px;color:var(--on-media);z-index:10;font-size:0.85rem;box-shadow:0 4px 12px color-mix(in srgb, var(--shade) 30%, transparent);">
          <span id="gcode-layer-label" style="font-weight:600;white-space:nowrap;min-width:110px;">Loading G-Code...</span>
          <input type="range" id="gcode-layer-slider" min="1" max="1" value="1" disabled style="flex:1;cursor:pointer;accent-color:var(--accent-cyan);">
          <span id="gcode-z-label" style="font-size:0.75rem;color:var(--text-muted);white-space:nowrap;">Z: -- mm</span>
        </div>
      `;

      // Determine dynamic build volume grid based on printer model or metadata
      let buildVol = { x: 250, y: 250, z: 250 };
      if (meta && meta.printerModel) {
        const pm = String(meta.printerModel).toLowerCase();
        if (pm.includes('bambu') || pm.includes('x1') || pm.includes('p1') || pm.includes('a1')) buildVol = { x: 256, y: 256, z: 256 };
        else if (pm.includes('prusa mk') || pm.includes('mk3') || pm.includes('mk4')) buildVol = { x: 250, y: 210, z: 220 };
        else if (pm.includes('ender') || pm.includes('v2')) buildVol = { x: 220, y: 220, z: 250 };
        else if (pm.includes('voron')) buildVol = { x: 300, y: 300, z: 300 };
      }

      // Determine top layer highlight color based on filament color if provided
      let layerColor = 0x00d4ff;
      if (meta && meta.filamentColor && /^#[0-9A-F]{6}$/i.test(meta.filamentColor)) {
        layerColor = new THREE.Color(meta.filamentColor).getHex();
      }

      const canvas = container.querySelector('canvas');
      const preview = GCodePreview.init({
        canvas: canvas,
        topLayerColor: layerColor,
        lastSegmentColor: new THREE.Color(0xffffff).getHex(),
        buildVolume: buildVol,
        initialCameraPosition: [0, 400, 450],
        backgroundColor: 0x161625
      });
      
      const viewer = { preview, isGcode: true, animId: null, container, renderer: { dispose: () => preview.dispose && preview.dispose() } };
      this.activeViewers.push(viewer);
      
      const layerLabel = container.querySelector('#gcode-layer-label');
      const layerSlider = container.querySelector('#gcode-layer-slider');
      const zLabel = container.querySelector('#gcode-z-label');

      // Load G-Code via fetch and process chunks
      fetch(fileUrl)
        .then(response => {
          if (!response.body) throw new Error('ReadableStream not supported.');
          return preview._readFromStream(response.body);
        })
        .then(() => {
          console.log('G-Code loaded');
          const layers = preview.layers || [];
          const totalLayers = layers.length || 1;
          
          // Auto-center camera on model bounding box
          if (preview.group && typeof THREE !== 'undefined') {
            try {
              const box = new THREE.Box3().setFromObject(preview.group);
              if (!box.isEmpty()) {
                const center = box.getCenter(new THREE.Vector3());
                const size = box.getSize(new THREE.Vector3());
                if (preview.controls) {
                  preview.controls.target.copy(center);
                  const maxDim = Math.max(size.x, size.y, size.z, 30);
                  preview.camera.position.set(center.x, center.y + maxDim * 0.8, center.z + maxDim * 1.8);
                  preview.controls.update();
                }
              }
            } catch (e) { console.error('Auto-center camera error:', e); }
          }

          if (totalLayers > 1) {
            layerSlider.max = totalLayers;
            layerSlider.value = totalLayers;
            layerSlider.disabled = false;
            
            const updateLayerUI = () => {
              const val = parseInt(layerSlider.value, 10);
              preview.endLayer = val;
              preview.render();
              
              const currentLayer = layers[val - 1];
              let currentZ = 0;
              if (currentLayer) {
                if (currentLayer.commands) {
                  const cmdWithZ = currentLayer.commands.find(c => c.params && c.params.z !== undefined);
                  if (cmdWithZ) currentZ = cmdWithZ.params.z;
                }
                if (currentZ === 0 && currentLayer.height) currentZ = currentLayer.height;
              }
              if (!currentZ && preview.parser && preview.parser.curZ) currentZ = preview.parser.curZ;

              layerLabel.innerText = `Layer ${val} / ${totalLayers}`;
              zLabel.innerText = currentZ ? `Z: ${(Number(currentZ)).toFixed(2)} mm` : '';
            };

            layerSlider.oninput = updateLayerUI;
            updateLayerUI();
          } else {
            layerLabel.innerText = 'G-Code Preview';
            zLabel.innerText = '';
          }
        })
        .catch(err => {
          console.error('GCode load error:', err);
          container.innerHTML = `<div style="display:flex;align-items:center;justify-content:center;height:100%;color:var(--text-muted);font-size:.85rem;flex-direction:column;gap:8px">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color:var(--warning)"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
            <span>Could not load 3D G-Code preview</span>
          </div>`;
        });
        
      return viewer;
    }

    if (typeof fflate !== 'undefined') { 
      window.fflate = fflate; 
      THREE.fflate = fflate; 
    }
    const loaderClass = is3MF ? (THREE.ThreeMFLoader || THREE['3MFLoader'] || THREE.MFLoader) : (THREE.STLLoader);
    console.log('[Viewer] Using loader:', Viewer.loaderNameFor(fileUrl, fileType));
    if (!loaderClass) return;
    const loader = new loaderClass();

    const width = container.clientWidth;
    const height = container.clientHeight;
    if (!width || !height) return;

    // Scene
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x161625);

    // Camera
    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 5000);

    // Renderer
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.innerHTML = '';
    container.style.position = 'relative';
    container.appendChild(renderer.domElement);

    // Extract model ID if in model detail container id format (stl-viewer-123)
    const modelIdMatch = containerId.match(/stl-viewer-(\d+)/);
    const modelId = modelIdMatch ? parseInt(modelIdMatch[1], 10) : (meta?.modelId || null);

    // Controls
    const controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.rotateSpeed = 0.8;
    controls.autoRotate = true;
    controls.autoRotateSpeed = 1.0;

    // Lighting
    Viewer.addLights(scene);

    // Grid
    const grid = new THREE.GridHelper(200, 30, 0x252545, 0x1a1a35);
    scene.add(grid);

    // Multi-part assembly setup
    const modelFiles = (meta?.modelFiles || []).filter(f => Viewer.isModelType(f.file_type));
    let activePartVal = meta?.activeFileId ? String(meta.activeFileId) : (modelFiles.length > 1 ? 'all' : (modelFiles[0] ? String(modelFiles[0].id) : null));
    const partPalette = [0x00ccee, 0xf97316, 0x10b981, 0x8b5cf6, 0xeab308, 0xec4899, 0x38bdf8, 0xa855f7];

    // Interactive Overlay DOM Structure
    const overlayHtml = `
      <div class="viewer-overlay-top">
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
          <div class="viewer-pill" id="${containerId}-dims" style="display:none;font-weight:600">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;opacity:0.8"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></svg> <span class="dims-text">-- × -- × -- mm</span>
          </div>
          ${modelFiles.length > 1 ? `
            <div class="viewer-pill" style="display:inline-flex;align-items:center;gap:5px">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;opacity:0.8"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>
              <select id="${containerId}-part-select" style="background:transparent;border:none;color:var(--on-media);font-size:0.75rem;font-weight:600;cursor:pointer;outline:none;padding-right:2px">
                <option value="all" ${activePartVal === 'all' ? 'selected' : ''} style="background:var(--media-bg);color:var(--on-media)">✦ All Parts on Build Plate (${modelFiles.length})</option>
                ${modelFiles.map(f => `<option value="${f.id}" ${String(f.id) === activePartVal ? 'selected' : ''} style="background:var(--media-bg);color:var(--on-media)">${UI.esc(f.original_name || f.filename)}</option>`).join('')}
              </select>
            </div>
          ` : ''}
        </div>
        <div class="viewer-pill" style="display:flex;gap:4px">
          <button class="viewer-tool-btn active" id="${containerId}-btn-rotate" title="Toggle Auto-Rotate">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"/></svg>
            <span>Spin</span>
          </button>
          <button class="viewer-tool-btn" id="${containerId}-btn-tree" style="display:none" title="3MF Object Tree / Parts">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>
            <span>Parts</span>
          </button>
          ${modelId ? `
            <button class="viewer-tool-btn" id="${containerId}-btn-thumb" title="Capture current 3D view as model thumbnail">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
              <span>Cover</span>
            </button>
          ` : ''}
          ${modelId && meta?.canEdit ? `
            <button class="viewer-tool-btn" id="${containerId}-btn-upright" style="display:none" title="Lying on its side? Turn this file the other way up (Y-up or Z-up). LayerLoft remembers it; the file is not changed.">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="20" x2="12" y2="4"/><polyline points="6 10 12 4 18 10"/><line x1="5" y1="20" x2="19" y2="20"/></svg>
              <span>Upright</span>
            </button>
          ` : ''}
          <button class="viewer-tool-btn" id="${containerId}-btn-fullscreen" title="Fullscreen 3D Studio">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>
          </button>
        </div>
      </div>

      <!-- 3MF Object Tree / Parts Drawer -->
      <div id="${containerId}-parts-drawer" style="display:none;position:absolute;top:48px;left:10px;width:240px;max-height:280px;background:color-mix(in srgb, var(--media-panel) 94%, transparent);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border:1px solid color-mix(in srgb, var(--on-media) 18%, transparent);border-radius:8px;padding:12px;z-index:25;box-shadow:0 8px 24px color-mix(in srgb, var(--shade) 50%, transparent);overflow-y:auto;font-size:0.75rem;color:var(--on-media)">
        <div style="font-weight:700;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;padding-bottom:6px;border-bottom:1px solid color-mix(in srgb, var(--on-media) 8%, transparent)">
          <span>3MF Objects & Parts</span>
          <span id="${containerId}-parts-count" style="color:var(--text-muted);font-weight:normal;font-size:0.7rem"></span>
        </div>
        <div id="${containerId}-parts-list" style="display:flex;flex-direction:column;gap:6px"></div>
      </div>

      <!-- Bottom Interactive Studio Dock -->
      <div class="viewer-bottom-dock">
        <!-- Camera Angle Presets -->
        <button class="viewer-tool-btn active" data-view="iso" title="Isometric View">Iso</button>
        <button class="viewer-tool-btn" data-view="top" title="Top View">Top</button>
        <button class="viewer-tool-btn" data-view="front" title="Front View">Front</button>
        <button class="viewer-tool-btn" data-view="side" title="Side View">Side</button>

        <div class="viewer-dock-sep"></div>

        <!-- Shading Modes -->
        <button class="viewer-tool-btn active" data-shading="solid" title="Solid Shading">Solid</button>
        <button class="viewer-tool-btn" data-shading="wireframe" title="Wireframe Mesh">Wire</button>
        <button class="viewer-tool-btn" data-shading="xray" title="X-Ray Inspection">X-Ray</button>

        <div class="viewer-dock-sep"></div>

        <!-- Color Palette -->
        <div style="display:flex;align-items:center;gap:4px">
          <div class="viewer-swatch" id="${containerId}-swatch-orig" data-color="original" style="background:conic-gradient(from 0deg, #ff0055, #ffaa00, #22cc88, #00d4ff, #8800ff, #ff0055);display:none;box-shadow:0 0 6px rgba(0,212,255,0.4)" title="Original Colors"></div>
          <div class="viewer-swatch active" data-color="#00ccee" style="background:#00ccee" title="Cyan"></div>
          <div class="viewer-swatch" data-color="#f97316" style="background:#f97316" title="Orange"></div>
          <div class="viewer-swatch" data-color="#10b981" style="background:#10b981" title="Green"></div>
          <div class="viewer-swatch" data-color="#8b5cf6" style="background:#8b5cf6" title="Purple"></div>
          <div class="viewer-swatch" data-color="#eab308" style="background:#eab308" title="Gold"></div>
          <div class="viewer-swatch" data-color="#f1f5f9" style="background:#f1f5f9" title="White"></div>
          <div class="viewer-swatch" data-color="#475569" style="background:#475569" title="Slate Black"></div>
        </div>

        <div class="viewer-dock-sep"></div>

        <!-- Grid Toggle -->
        <button class="viewer-tool-btn active" id="${containerId}-btn-grid" title="Toggle Grid Floor">
          <span>Grid</span>
        </button>
      </div>
    `;

    const overlayEl = document.createElement('div');
    overlayEl.innerHTML = overlayHtml;
    container.appendChild(overlayEl);

    let targetObject = null;
    let initialCameraDist = 100;
    let modelCenter = new THREE.Vector3();
    let currentShadingMode = 'solid';
    let currentColorHex = '#00ccee';

    // Wire up Auto-Rotate Toggle
    const rotateBtn = container.querySelector(`#${containerId}-btn-rotate`);
    if (rotateBtn) {
      rotateBtn.onclick = () => {
        controls.autoRotate = !controls.autoRotate;
        rotateBtn.classList.toggle('active', controls.autoRotate);
      };
    }
    controls.addEventListener('start', () => {
      controls.autoRotate = false;
      if (rotateBtn) rotateBtn.classList.remove('active');
    });

    // Wire up Grid Toggle
    const gridBtn = container.querySelector(`#${containerId}-btn-grid`);
    if (gridBtn) {
      gridBtn.onclick = () => {
        grid.visible = !grid.visible;
        gridBtn.classList.toggle('active', grid.visible);
      };
    }

    // Wire up Fullscreen Toggle
    const fsBtn = container.querySelector(`#${containerId}-btn-fullscreen`);
    const parentStage = container.closest('.detail-stage-box') || container;
    const toggleFullscreen = () => {
      const isFs = parentStage.classList.toggle('viewer-fullscreen-active');
      document.body.style.overflow = isFs ? 'hidden' : '';
      if (fsBtn) {
        fsBtn.innerHTML = isFs
          ? `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg>`
          : `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>`;
      }
      setTimeout(() => {
        const w = container.clientWidth;
        const h = container.clientHeight;
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }, 50);
    };
    if (fsBtn) fsBtn.onclick = toggleFullscreen;

    const onKeyDown = (e) => {
      if (e.key === 'Escape' && parentStage.classList.contains('viewer-fullscreen-active')) {
        toggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    // Wire up Snapshot Button
    const thumbBtn = container.querySelector(`#${containerId}-btn-thumb`);
    if (thumbBtn && modelId) {
      thumbBtn.onclick = async () => {
        thumbBtn.disabled = true;
        thumbBtn.innerHTML = `<span>Saving...</span>`;
        const res = await Viewer.takeSnapshot(modelId, renderer, scene, camera);
        thumbBtn.disabled = false;
        thumbBtn.innerHTML = `
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
          <span>Cover ✓</span>
        `;
        if (typeof App !== 'undefined' && App.toast) {
          App.toast('3D view saved as model thumbnail!');
        }
      };
    }

    // Wire up the Upright button: turns the shown file the other way up (Y-up or
    // Z-up) and saves that for the file, for a file that lies on its side.
    const uprightBtn = container.querySelector(`#${containerId}-btn-upright`);
    let uprightFile = null;
    const showUpright = (file) => {
      uprightFile = file && file.id && Viewer.isModelType(file.file_type) ? file : null;
      if (uprightBtn) uprightBtn.style.display = uprightFile ? '' : 'none';
    };
    // Camera Angle Presets
    const viewButtons = container.querySelectorAll('.viewer-bottom-dock [data-view]');
    const setCameraView = (viewName) => {
      viewButtons.forEach(b => b.classList.toggle('active', b.dataset.view === viewName));
      controls.autoRotate = false;
      if (rotateBtn) rotateBtn.classList.remove('active');

      const dist = initialCameraDist;
      controls.target.copy(modelCenter);

      if (viewName === 'iso') {
        camera.position.set(modelCenter.x + dist * 0.65, modelCenter.y + dist * 0.55, modelCenter.z + dist * 0.95);
      } else if (viewName === 'top') {
        camera.position.set(modelCenter.x, modelCenter.y + dist * 1.35, modelCenter.z + 0.001);
      } else if (viewName === 'front') {
        camera.position.set(modelCenter.x, modelCenter.y + dist * 0.15, modelCenter.z + dist * 1.25);
      } else if (viewName === 'side') {
        camera.position.set(modelCenter.x + dist * 1.25, modelCenter.y + dist * 0.15, modelCenter.z);
      }
      controls.update();
    };

    viewButtons.forEach(btn => {
      btn.onclick = () => setCameraView(btn.dataset.view);
    });

    // Shading Mode Switcher
    const shadingButtons = container.querySelectorAll('.viewer-bottom-dock [data-shading]');
    // What the parts are drawn as, read from them, for the browser tests.
    const markDrawnShading = () => {
      const mats = [];
      if (targetObject) targetObject.traverse(c => { if (c.isMesh && c.material) mats.push(...[].concat(c.material)); });
      if (!mats.length) return;
      const seeThrough = m => !m.wireframe && m.transparent && m.opacity < 1;
      if (mats.every(m => m.wireframe)) container.dataset.drawnShading = 'wireframe';
      else if (mats.every(seeThrough)) container.dataset.drawnShading = 'xray';
      else if (mats.every(m => !m.wireframe && !seeThrough(m))) container.dataset.drawnShading = 'solid';
      else container.dataset.drawnShading = 'mixed';
    };
    const setShadingMode = (mode) => {
      currentShadingMode = mode;
      shadingButtons.forEach(b => b.classList.toggle('active', b.dataset.shading === mode));
      if (!targetObject) return;

      targetObject.traverse((child) => {
        if (child.isMesh && child.material) {
          // A part with several materials (a colored 3MF) has a list of them.
          (Array.isArray(child.material) ? child.material : [child.material]).forEach(m => {
            if (mode === 'solid') {
              m.wireframe = false;
              m.transparent = false;
              m.opacity = 1.0;
              m.depthWrite = true;
            } else if (mode === 'wireframe') {
              m.wireframe = true;
              m.transparent = false;
              m.opacity = 1.0;
              m.depthWrite = true;
            } else if (mode === 'xray') {
              m.wireframe = false;
              m.transparent = true;
              m.opacity = 0.35;
              m.depthWrite = false;
            }
            m.needsUpdate = true;
          });
        }
      });
      markDrawnShading();
    };

    shadingButtons.forEach(btn => {
      btn.onclick = () => setShadingMode(btn.dataset.shading);
    });

    // Color Swatches
    const swatches = container.querySelectorAll('.viewer-bottom-dock .viewer-swatch');
    const setModelColor = (hex) => {
      currentColorHex = hex;
      swatches.forEach(s => s.classList.toggle('active', s.dataset.color === hex));
      if (!targetObject) return;
      if (hex === 'original') {
        targetObject.traverse((child) => {
          if ((child.isMesh || child.isPoints) && child.userData.origMaterial) {
            const orig = child.userData.origMaterial;
            try { child.material = Array.isArray(orig) ? orig.map(m => m.clone()) : orig.clone(); } catch(e){}
            (Array.isArray(child.material) ? child.material : [child.material]).forEach(m => { m.needsUpdate = true; });
          }
        });
        // The file's own materials come back fresh, so Wire or X-Ray is put on them again.
        setShadingMode(currentShadingMode);
        return;
      }
      targetObject.traverse((child) => {
        if ((child.isMesh || child.isPoints) && child.material) {
          (Array.isArray(child.material) ? child.material : [child.material]).forEach(m => {
            // Colors on the vertices or a texture would tint the picked color; "original" brings them back.
            if (m.vertexColors) m.vertexColors = false;
            if (m.map) m.map = null;
            if (m.color) m.color.set(hex);
            m.needsUpdate = true;
          });
        }
      });
      markDrawnShading();
    };

    swatches.forEach(swatch => {
      swatch.onclick = () => setModelColor(swatch.dataset.color);
    });

    // Smooth Surface Normal Computation for curved CAD geometry (eliminates faceted triangle artifacts)
    const smoothGeometryNormals = (geometry, maxAngleDeg = 45) => {
      try {
        // If geometry is indexed (e.g. 3MF files), use native area-weighted vertex normals
        if (geometry.index) {
          geometry.computeVertexNormals();
          return;
        }
        const pos = geometry.attributes.position;
        if (!pos || pos.count < 3) return;
        const count = pos.count;
        if (count > 250000) {
          geometry.computeVertexNormals();
          return;
        }

        const maxCos = Math.cos(maxAngleDeg * Math.PI / 180);
        const pA = new THREE.Vector3(), pB = new THREE.Vector3(), pC = new THREE.Vector3();
        const cb = new THREE.Vector3(), ab = new THREE.Vector3();
        const faceNormals = new Float32Array(count * 3);
        const vertexMap = new Map();
        const precision = 20; // 0.05mm spatial hashing tolerance

        for (let i = 0; i < count; i += 3) {
          pA.fromBufferAttribute(pos, i);
          pB.fromBufferAttribute(pos, i + 1);
          pC.fromBufferAttribute(pos, i + 2);

          cb.subVectors(pC, pB);
          ab.subVectors(pA, pB);
          cb.cross(ab).normalize();

          for (let j = 0; j < 3; j++) {
            const idx = i + j;
            faceNormals[idx * 3] = cb.x;
            faceNormals[idx * 3 + 1] = cb.y;
            faceNormals[idx * 3 + 2] = cb.z;

            const p = (j === 0) ? pA : (j === 1 ? pB : pC);
            const key = `${Math.round(p.x * precision)},${Math.round(p.y * precision)},${Math.round(p.z * precision)}`;
            let list = vertexMap.get(key);
            if (!list) {
              list = [];
              vertexMap.set(key, list);
            }
            list.push(idx);
          }
        }

        const normals = new Float32Array(count * 3);
        const vNorm = new THREE.Vector3();
        const fNorm = new THREE.Vector3();
        const nOther = new THREE.Vector3();

        for (let i = 0; i < count; i++) {
          fNorm.set(faceNormals[i * 3], faceNormals[i * 3 + 1], faceNormals[i * 3 + 2]);
          vNorm.copy(fNorm);

          pA.fromBufferAttribute(pos, i);
          const key = `${Math.round(pA.x * precision)},${Math.round(pA.y * precision)},${Math.round(pA.z * precision)}`;
          const neighbors = vertexMap.get(key);

          if (neighbors && neighbors.length > 1) {
            for (let k = 0; k < neighbors.length; k++) {
              const nIdx = neighbors[k];
              if (nIdx !== i) {
                nOther.set(faceNormals[nIdx * 3], faceNormals[nIdx * 3 + 1], faceNormals[nIdx * 3 + 2]);
                if (fNorm.dot(nOther) >= maxCos) {
                  vNorm.add(nOther);
                }
              }
            }
            vNorm.normalize();
          }

          normals[i * 3] = vNorm.x;
          normals[i * 3 + 1] = vNorm.y;
          normals[i * 3 + 2] = vNorm.z;
        }

        geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
        geometry.attributes.normal.needsUpdate = true;
      } catch (e) {
        console.warn('Smooth normals fallback:', e);
        geometry.computeVertexNormals();
      }
    };

    // Viewer status overlay — a load that fails has to say so instead of
    // leaving an empty canvas behind.
    const setStatus = (text, isError = false) => {
      let el = container.querySelector('.viewer-status');
      if (!text) { if (el) el.remove(); return; }
      if (!el) {
        el = document.createElement('div');
        el.className = 'viewer-status';
        el.style.cssText = 'position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;text-align:center;padding:16px;pointer-events:none;font-size:.8rem;background:color-mix(in srgb, var(--media-bg) 72%, transparent)';
        container.appendChild(el);
      }
      el.style.color = isError ? 'var(--on-media-warning)' : 'var(--text-muted)';
      el.textContent = text;
    };

    // Geometry Loader Helper
    // upAxis is the up axis set for the file ('y' or 'z'), or null for its type's default.
    // gltfFiles are the files a .gltf keeps its parts in ({ name, url }).
    const loadGeometryPromise = (url, type, colorHex = 0x00ccee, mtlFiles = [], upAxis = null, gltfFiles = []) => {
      const kind = type || Viewer.typeFromUrl(url);
      if (kind === 'amf' || kind === 'gltf' || kind === 'ply') {
        return Viewer.loadModelObject(url, kind, colorHex, { gltfFiles, upAxis }).then(built => {
          built.meshes.forEach(m => {
            if (m.userData.needsSmoothing && m.isMesh) smoothGeometryNormals(m.geometry);
          });
          return { ...built, is3MF: false };
        });
      }
      if (type === 'step' || /\.(step|stp)(\?|$)/i.test(url)) {
        return Viewer.loadStepGeometry(url, colorHex, setStatus, Viewer.upAxisFor('step', upAxis))
          .then(({ object, rawSize }) => ({ object, rawSize, is3MF: false }));
      }
      if (type === 'obj' || (!type && /\.obj(\?|$)/i.test(url))) {
        return Viewer.loadObjGroup(url, mtlFiles).then(({ group, usesMtl, materialNames }) => {
          const built = Viewer.buildObjObject(group, colorHex, { useMaterialColors: usesMtl, materialNames, upAxis });
          built.meshes.forEach(m => {
            smoothGeometryNormals(m.geometry);
            if (built.hasNativeColors) { try { m.userData.origMaterial = m.material.clone(); } catch(e){} }
          });
          return { ...built, is3MF: false };
        });
      }
      return new Promise((resolve, reject) => {
        const is3D3MF = type === '3mf' || url.toLowerCase().includes('.3mf');
        const lClass = is3D3MF ? (THREE.ThreeMFLoader || THREE['3MFLoader'] || THREE.MFLoader) : THREE.STLLoader;
        if (!lClass) return reject(new Error('Loader not found'));
        const l = new lClass();

        l.load(
          url,
          (object) => {
            const rawSize = new THREE.Vector3();
            if (is3D3MF) {
              const meshes = [];
              let hasNativeColors = false;
              object.traverse(child => {
                if (child.isMesh && child.geometry) {
                  smoothGeometryNormals(child.geometry);
                  meshes.push(child);
                  if (child.material) {
                    child.material.flatShading = false;
                    child.material.needsUpdate = true;
                    try { child.userData.origMaterial = child.material.clone(); } catch(e){}
                    if (child.material.vertexColors || (child.material.color && child.material.color.getHexString().toLowerCase() !== 'ffffff')) {
                      hasNativeColors = true;
                    }
                  }
                }
              });
              // Real-world size, measured before the model is turned upright.
              const box = new THREE.Box3().setFromObject(object);
              box.getSize(rawSize);
              // A 3MF is Z-up, the viewer world is Y-up: stand it up like an STL.
              const up = Viewer.upAxisFor('3mf', upAxis);
              const upright = Viewer.orientUp(new THREE.Group(), up);
              upright.add(object);
              resolve({ object: upright, rawSize: Viewer.bedSize(rawSize, up), is3MF: true, hasNativeColors, meshes });
            } else {
              const geometry = object;
              smoothGeometryNormals(geometry);
              geometry.computeBoundingBox();
              if (geometry.boundingBox) geometry.boundingBox.getSize(rawSize);
              geometry.center();

              const material = new THREE.MeshPhongMaterial({
                color: colorHex,
                specular: 0x333333,
                shininess: 35,
                flatShading: false,
              });
              const mesh = new THREE.Mesh(geometry, material);
              const up = Viewer.upAxisFor('stl', upAxis);
              Viewer.orientUp(mesh, up);
              resolve({ object: mesh, rawSize: Viewer.bedSize(rawSize, up), is3MF: false });
            }
          },
          undefined,
          reject
        );
      });
    };

    // Render Part(s) Function
    let viewer = null;
    const renderPartSelection = async (selection) => {
      // Clean previous object
      if (targetObject) {
        scene.remove(targetObject);
        targetObject.traverse(child => {
          if (child.isMesh) {
            if (child.geometry) child.geometry.dispose();
            if (child.material) child.material.dispose();
          }
        });
        targetObject = null;
      }

      const dimsEl = container.querySelector(`#${containerId}-dims`);
      const footerEl = container.parentElement.querySelector('.detail-stage-footer');
      setStatus(null);
      showUpright(null);

      try {
        if (selection === 'all' && modelFiles.length > 1) {
          // Combined Multi-part Assembly
          const group = new THREE.Group();
          let combinedRawSize = new THREE.Vector3();

          const loadedParts = await Promise.all(
            modelFiles.map((f, idx) => {
              const u = `${f.url || '/uploads/'+f.filename}`;
              const col = partPalette[idx % partPalette.length];
              return loadGeometryPromise(u, f.file_type, col, f.mtl_files || [], f.up_axis || null, f.gltf_files || []).catch(err => {
                console.warn('Failed to load part:', f.filename, err);
                return null;
              });
            })
          );

          const validParts = loadedParts.filter(Boolean);
          const count = validParts.length;
          if (count === 0) throw new Error('None of the parts in this model could be displayed');

          if (count > 1) {
            // Wrap each part in an identity container to ensure standard world axis positioning
            const partWrappers = validParts.map(p => {
              const wrapper = new THREE.Group();
              wrapper.add(p.object);
              const b = new THREE.Box3().setFromObject(wrapper);
              const s = new THREE.Vector3();
              b.getSize(s);
              const c = new THREE.Vector3();
              b.getCenter(c);
              return { wrapper, box: b, size: s, center: c };
            });

            // Grid distribution: arrange into 2D layout (e.g. 2x2 for 4 parts)
            const cols = Math.ceil(Math.sqrt(count));
            const gap = 14; // 14mm spacing between parts on the print bed

            const colWidths = [];
            const rowDepths = [];
            partWrappers.forEach((item, idx) => {
              const col = idx % cols;
              const row = Math.floor(idx / cols);
              colWidths[col] = Math.max(colWidths[col] || 0, Math.max(item.size.x, 15));
              rowDepths[row] = Math.max(rowDepths[row] || 0, Math.max(item.size.z, 15));
            });

            const totalWidth = colWidths.reduce((a, b) => a + b, 0) + (colWidths.length - 1) * gap;
            const totalDepth = rowDepths.reduce((a, b) => a + b, 0) + (rowDepths.length - 1) * gap;

            const startX = -totalWidth / 2;
            const startZ = -totalDepth / 2;

            partWrappers.forEach((item, idx) => {
              const col = idx % cols;
              const row = Math.floor(idx / cols);

              let cellCenterX = startX;
              for (let c = 0; c < col; c++) cellCenterX += colWidths[c] + gap;
              cellCenterX += colWidths[col] / 2;

              let cellCenterZ = startZ;
              for (let r = 0; r < row; r++) cellCenterZ += rowDepths[r] + gap;
              cellCenterZ += rowDepths[row] / 2;

              // Position wrapper so it sits centered in the cell and rests flat on the bed (Y=0)
              item.wrapper.position.x = cellCenterX - item.center.x;
              item.wrapper.position.z = cellCenterZ - item.center.z;
              item.wrapper.position.y = -item.box.min.y;

              group.add(item.wrapper);
            });
          } else if (count === 1) {
            group.add(validParts[0].object);
          }

          const groupBoundingBox = new THREE.Box3().setFromObject(group);
          groupBoundingBox.getSize(combinedRawSize);
          const center = new THREE.Vector3();
          groupBoundingBox.getCenter(center);

          const maxDim = Math.max(combinedRawSize.x, combinedRawSize.y, combinedRawSize.z, 1);
          const scale = 70 / maxDim;
          group.scale.set(scale, scale, scale);

          group.position.x = -center.x * scale;
          group.position.y = 0; // Bottom rests flat on build plate grid!
          group.position.z = -center.z * scale;

          targetObject = group;
          scene.add(group);

          // Update Dimensions
          if (dimsEl && (combinedRawSize.x > 0 || combinedRawSize.y > 0 || combinedRawSize.z > 0)) {
            const dimsText = dimsEl.querySelector('.dims-text');
            if (dimsText) {
              const dx = (Math.round(combinedRawSize.x * 10) / 10).toFixed(1);
              const dy = (Math.round(combinedRawSize.y * 10) / 10).toFixed(1);
              const dz = (Math.round(combinedRawSize.z * 10) / 10).toFixed(1);
              dimsText.innerText = `${dx} × ${dy} × ${dz} mm (Plate footprint)`;
            }
            dimsEl.style.display = 'inline-flex';
          }

          if (footerEl) {
            footerEl.innerHTML = `
              <span style="display:flex;align-items:center;gap:6px">
                <span class="badge badge-category" style="background:color-mix(in srgb, var(--accent-cyan) 15%, transparent);color:var(--accent-cyan)">BUILD PLATE</span>
                <span style="color:var(--text-secondary);font-weight:500">Plate View (${validParts.length} parts arranged)</span>
              </span>
              <span style="opacity:0.6;font-size:0.7rem;display:inline-flex;align-items:center;gap:4px"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="6" y="3" width="12" height="18" rx="6"/><line x1="12" y1="7" x2="12" y2="11"/></svg>Drag to rotate · Scroll to zoom · Right-click to pan</span>
            `;
          }
        } else {
          // Single Part
          const singleFile = modelFiles.find(f => String(f.id) === String(selection)) || modelFiles[0];
          const singleUrl = singleFile ? `${singleFile.url || '/uploads/'+singleFile.filename}` : fileUrl;
          const singleType = singleFile ? singleFile.file_type : fileType;

          const singleMtl = singleFile ? (singleFile.mtl_files || []) : (meta?.mtlFiles || []);
          const singleUp = singleFile ? (singleFile.up_axis || null) : (meta?.upAxis || null);
          const singleGltf = singleFile ? (singleFile.gltf_files || []) : (meta?.gltfFiles || []);
          showUpright(singleFile);
          const loaded = await loadGeometryPromise(singleUrl, singleType, new THREE.Color(currentColorHex).getHex(), singleMtl, singleUp, singleGltf);
          
          if (loaded.is3MF) {
            const box = new THREE.Box3().setFromObject(loaded.object);
            const size = new THREE.Vector3();
            box.getSize(size);
            const center = new THREE.Vector3();
            box.getCenter(center);

            const maxDim = Math.max(size.x, size.y, size.z, 1);
            const scale = 60 / maxDim;
            loaded.object.scale.set(scale, scale, scale);

            loaded.object.position.x = -center.x * scale;
            loaded.object.position.y = (-center.y * scale) + (size.y * scale) / 2;
            loaded.object.position.z = -center.z * scale;
            targetObject = loaded.object;
          } else {
            const box = new THREE.Box3().setFromObject(loaded.object);
            const size = new THREE.Vector3();
            box.getSize(size);
            const maxDim = Math.max(size.x, size.y, size.z, 1);
            const scale = 60 / maxDim;
            loaded.object.scale.set(scale, scale, scale);
            loaded.object.position.y = (size.y * scale) / 2;
            targetObject = loaded.object;
          }

          scene.add(targetObject);

          // 3MF Multi-Color and Object Tree handling (Issue #6)
          const origSwatch = container.querySelector(`#${containerId}-swatch-orig`);
          const treeBtn = container.querySelector(`#${containerId}-btn-tree`);
          const drawer = container.querySelector(`#${containerId}-parts-drawer`);
          const drawerCount = container.querySelector(`#${containerId}-parts-count`);
          const drawerList = container.querySelector(`#${containerId}-parts-list`);

          if (loaded.hasNativeColors && origSwatch) {
            origSwatch.style.display = 'inline-block';
            setModelColor('original');
          } else if (origSwatch) {
            origSwatch.style.display = 'none';
          }

          if (loaded.is3MF && loaded.meshes && loaded.meshes.length > 1 && treeBtn && drawerList) {
            treeBtn.style.display = 'inline-flex';
            if (drawerCount) drawerCount.innerText = `${loaded.meshes.length} parts`;
            drawerList.innerHTML = loaded.meshes.map((mesh, idx) => {
              const partName = mesh.name || `Object #${idx + 1}`;
              const hexColor = mesh.material?.color ? '#' + mesh.material.color.getHexString() : '#00d4ff';
              return `
                <div style="display:flex;align-items:center;justify-content:space-between;padding:4px 6px;border-radius:4px;background:color-mix(in srgb, var(--on-media) 4%, transparent)">
                  <div style="display:flex;align-items:center;gap:6px;min-width:0;flex:1">
                    <span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${hexColor};flex-shrink:0"></span>
                    <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${UI.esc(partName)}">${UI.esc(partName)}</span>
                  </div>
                  <button type="button" class="part-eye-btn" data-part-idx="${idx}" style="background:none;border:none;color:var(--accent-cyan);cursor:pointer;padding:2px;display:flex;align-items:center">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                  </button>
                </div>
              `;
            }).join('');

            drawerList.querySelectorAll('.part-eye-btn').forEach(btn => {
              btn.onclick = (e) => {
                e.stopPropagation();
                const idx = Number(btn.dataset.partIdx);
                const m = loaded.meshes[idx];
                if (m) {
                  m.visible = !m.visible;
                  btn.style.color = m.visible ? 'var(--accent-cyan)' : 'var(--text-muted)';
                  btn.style.opacity = m.visible ? '1' : '0.4';
                }
              };
            });

            treeBtn.onclick = () => {
              const isShown = drawer.style.display !== 'none';
              drawer.style.display = isShown ? 'none' : 'block';
              treeBtn.classList.toggle('active', !isShown);
            };
          } else {
            if (treeBtn) treeBtn.style.display = 'none';
            if (drawer) drawer.style.display = 'none';
          }

          // Update Dimensions
          if (dimsEl && (loaded.rawSize.x > 0 || loaded.rawSize.y > 0 || loaded.rawSize.z > 0)) {
            const dimsText = dimsEl.querySelector('.dims-text');
            if (dimsText) {
              const dx = (Math.round(loaded.rawSize.x * 10) / 10).toFixed(1);
              const dy = (Math.round(loaded.rawSize.y * 10) / 10).toFixed(1);
              const dz = (Math.round(loaded.rawSize.z * 10) / 10).toFixed(1);
              dimsText.innerText = `${dx} × ${dy} × ${dz} mm`;
            }
            dimsEl.style.display = 'inline-flex';
          }

          if (footerEl && singleFile) {
            footerEl.innerHTML = `
              <span style="display:flex;align-items:center;gap:6px">
                <span class="badge badge-${UI.esc(singleFile.file_type)}">${UI.esc(String(singleFile.file_type).toUpperCase())}</span>
                <span style="color:var(--text-secondary);font-weight:500">${UI.esc(singleFile.original_name || singleFile.filename)}</span>
              </span>
              <span style="opacity:0.6;font-size:0.7rem;display:inline-flex;align-items:center;gap:4px"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="6" y="3" width="12" height="18" rx="6"/><line x1="12" y1="7" x2="12" y2="11"/></svg>Drag to rotate · Scroll to zoom · Right-click to pan</span>
            `;
          }
        }

        // Apply active shading mode
        setShadingMode(currentShadingMode);

        // Auto-frame camera
        if (targetObject) {
          const finalBox = new THREE.Box3().setFromObject(targetObject);
          finalBox.getCenter(modelCenter);
          const finalSize = new THREE.Vector3();
          finalBox.getSize(finalSize);

          const maxDim = Math.max(finalSize.x, finalSize.y, finalSize.z, 1);
          const fov = camera.fov * (Math.PI / 180);
          let cameraZ = Math.abs(maxDim / 2 / Math.tan(fov / 2));
          cameraZ *= 2.2;
          initialCameraDist = cameraZ;

          camera.position.set(modelCenter.x + cameraZ * 0.65, modelCenter.y + cameraZ * 0.55, modelCenter.z + cameraZ * 0.95);
          controls.target.copy(modelCenter);
          controls.update();

          if (viewer) viewer.targetObject = targetObject;
          if (modelId && viewer && !viewer.autoThumbTaken) {
            const hasExistingThumb = container.getAttribute('data-fallback-thumbnail');
            if (!hasExistingThumb && (typeof App === 'undefined' || App.isFeatureEnabled('auto_generate_thumbnail') !== false)) {
              viewer.autoThumbTaken = true;
              setTimeout(async () => {
                try {
                  await Viewer.takeSnapshot(modelId, renderer, scene, camera);
                } catch(e){}
              }, 1200);
            }
          }
        }
        setStatus(null);
      } catch (err) {
        console.error('Part loading error:', err);
        setStatus((err && err.message) ? err.message : 'This file could not be displayed', true);
      }
    };

    // The Upright button re-renders the shown file, so it is wired after renderPartSelection.
    if (uprightBtn) {
      uprightBtn.onclick = async () => {
        if (!uprightFile) return;
        const file = uprightFile;
        const next = Viewer.upAxisFor(file.file_type, file.up_axis) === 'y' ? 'z' : 'y';
        uprightBtn.disabled = true;
        try {
          // The type's own default is saved as "no setting".
          const res = await API.setFileUpAxis(file.id, next === Viewer.defaultUpAxis(file.file_type) ? null : next);
          file.up_axis = res ? res.up_axis : null;
          await renderPartSelection(String(file.id));
          // The size for the bed check is measured again the new way up (#59).
          if (typeof App !== 'undefined' && App.refreshBedCheck) App.refreshBedCheck(file);
          if (typeof App !== 'undefined' && App.toast) {
            App.toast(`${file.original_name || 'This file'} is now shown ${next === 'y' ? 'Y' : 'Z'}-up`);
          }
        } catch (e) {
          if (typeof App !== 'undefined' && App.toast) App.toast(e.message || 'Could not save the up axis', 'error');
        } finally {
          uprightBtn.disabled = false;
        }
      };
    }

    // Wire up Part Selector Dropdown
    const partSelectEl = container.querySelector(`#${containerId}-part-select`);
    if (partSelectEl) {
      partSelectEl.onchange = (e) => {
        renderPartSelection(e.target.value);
      };
    }

    // Initial Load
    const initialLoad = renderPartSelection(activePartVal || 'all');

    // Animation loop
    viewer = { renderer, controls, animId: null, resizeObserver: null, onKeyDown, ready: initialLoad, container };
    window.addEventListener('error', (e) => {
      const msg = e.message || (e.error && e.error.message);
      if (msg && (msg.includes('signalUnknownCredential') || msg.includes('webauthnInterceptor'))) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return true;
      }
    }, true);

    const animate = () => {
      // Once the viewer is no longer on the page (another page or dialog replaced it),
      // stop drawing and let its WebGL context go. Otherwise it keeps drawing a model
      // nobody sees, for as long as the tab is open.
      if (!renderer.domElement.isConnected) {
        viewer.animId = null;
        Viewer.release(viewer);
        return;
      }
      viewer.animId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    // Resize handler
    const resizeObserver = new ResizeObserver(() => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w > 0 && h > 0) {
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    resizeObserver.observe(container);
    viewer.resizeObserver = resizeObserver;

    this.activeViewers.push(viewer);
    return { ...viewer, scene, camera, targetObject };
  },

  async takeSnapshot(modelId, renderer, scene, camera) {
    if (!renderer || !scene || !camera) return;
    // A viewer that has left the page (the page changed while it waited) saves nothing.
    if (!renderer.domElement || !renderer.domElement.isConnected) return;
    
    // Render one frame with specific settings for thumbnail
    renderer.render(scene, camera);
    
    return new Promise((resolve) => {
      renderer.domElement.toBlob(async (blob) => {
        if (!blob) return resolve(null);
        const file = new File([blob], `thumb_${modelId}.png`, { type: 'image/png' });
        try {
          const res = await API.uploadThumbnail(modelId, file);
          resolve(res);
        } catch(e) {
          console.error('Snapshot upload failed:', e);
          resolve(null);
        }
      }, 'image/png');
    });
  },

  async generateThumbnails() {
    if (typeof THREE === 'undefined' || !THREE.STLLoader) return;
    const targets = document.querySelectorAll('.stl-thumb-target');
    if (targets.length === 0) return;
    // Claim every card now, so a second call (the grid drawn again while this one is
    // still drawing) doesn't draw and save the same pictures again.
    targets.forEach(target => target.classList.remove('stl-thumb-target'));

    // Create a single off-screen renderer
    const width = 300;
    const height = 200;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x161625);
    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 5000);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setSize(width, height);
    
    // Lighting (the same lights as the viewer, so grid pictures match it)
    Viewer.addLights(scene);
    const grid = new THREE.GridHelper(200, 30, 0x252545, 0x1a1a35);
    scene.add(grid);

    if (typeof fflate !== 'undefined') { window.fflate = fflate; THREE.fflate = fflate; }

    for (const target of targets) {
      // A card that left the page (the page changed while earlier pictures were drawn) is skipped.
      if (!target.isConnected) continue;
      const url = target.dataset.stlUrl;
      if (!url) continue;

      try {
        if (typeof fflate !== 'undefined') { window.fflate = fflate; THREE.fflate = fflate; }
        // A file inside a ZIP is streamed from /api/files/<id>/stream, a URL with no
        // extension, so the card passes the file's type. Fall back to the URL otherwise.
        const fileType = target.dataset.fileType || Viewer.typeFromUrl(url);
        const isOBJ = fileType === 'obj';
        const is3MF = fileType === '3mf';
        // STEP, AMF, glTF and PLY come back as a centred, upright group, like an OBJ.
        const isGroupType = ['step', 'amf', 'gltf', 'ply'].includes(fileType);
        // The up axis set for the file, if any (see upAxisFor).
        const setUp = target.dataset.upAxis || null;
        const loaderClass = isOBJ ? THREE.OBJLoader : (is3MF ? (THREE.ThreeMFLoader || THREE['3MFLoader'] || THREE.MFLoader) : THREE.STLLoader);
        if (!loaderClass && !isGroupType) continue;
        let object;
        if (fileType === 'step') {
          // A grid picture waits less for a STEP file than the viewer does.
          object = (await Viewer.loadStepGeometry(url, 0x00ccee, null, Viewer.upAxisFor('step', setUp), { timeoutMs: 60000 })).object;
        } else if (isGroupType) {
          let gltfFiles = [];
          try { gltfFiles = JSON.parse(target.dataset.gltfFiles || '[]'); } catch (e) { gltfFiles = []; }
          object = (await Viewer.loadModelObject(url, fileType, 0x00ccee, { gltfFiles, upAxis: setUp })).object;
        } else if (isOBJ) {
          // An OBJ takes its colors from the .mtl it names, when the card lists one.
          let mtlFiles = [];
          try { mtlFiles = JSON.parse(target.dataset.mtlFiles || '[]'); } catch (e) { mtlFiles = []; }
          const { group, usesMtl, materialNames } = await Viewer.loadObjGroup(url, mtlFiles);
          object = Viewer.buildObjObject(group, undefined, { useMaterialColors: usesMtl, materialNames, upAxis: setUp }).object;
        } else {
          const loader = new loaderClass();
          object = await new Promise((resolve, reject) => loader.load(url, resolve, undefined, reject));
          if (is3MF) {
            // A 3MF is Z-up, the viewer world is Y-up: stand it up like an STL.
            const upright = Viewer.orientUp(new THREE.Group(), Viewer.upAxisFor('3mf', setUp));
            upright.add(object);
            object = upright;
          }
        }
        
        // Remove previous objects
        while(scene.children.length > 0){ 
          const child = scene.children[0];
          if (child.type === 'Mesh' || child.type === 'Group') {
            scene.remove(child);
          } else {
            break; // Keep lights/grid
          }
        }
        // Re-add lights and grid if they were at the end, but better to just filter
        scene.children.filter(c => c.type === 'Mesh' || c.type === 'Group').forEach(c => scene.remove(c));

        let maxDim = 0;
        let modelCenterY = 0;

        if (is3MF || isOBJ || isGroupType) {
          const box = new THREE.Box3().setFromObject(object);
          const size = new THREE.Vector3();
          box.getSize(size);
          const center = new THREE.Vector3();
          box.getCenter(center);
          
          const maxDim = Math.max(size.x, size.y, size.z);
          const scale = 60 / maxDim;
          object.scale.set(scale, scale, scale);
          
          object.position.x = -center.x * scale;
          object.position.y = (-center.y * scale) + (size.y * scale) / 2;
          object.position.z = -center.z * scale;
          
          modelCenterY = (size.y * scale) / 2;
          scene.add(object);
        } else {
          const geometry = object;
          Viewer.ensureNormals(geometry);
          geometry.center();
          
          const material = new THREE.MeshPhongMaterial({ color: 0x00ccee, specular: 0x333333, shininess: 35 });
          const mesh = new THREE.Mesh(geometry, material);
          
          geometry.computeBoundingBox();
          const box = geometry.boundingBox;
          const size = new THREE.Vector3();
          box.getSize(size);
          
          const maxDim = Math.max(size.x, size.y, size.z);
          const scale = 60 / maxDim;
          mesh.scale.set(scale, scale, scale);
          
          const up = Viewer.upAxisFor('stl', setUp);
          Viewer.orientUp(mesh, up);
          modelCenterY = ((up === 'y' ? size.y : size.z) * scale) / 2;
          mesh.position.y = modelCenterY;
          scene.add(mesh);
        }
        
        // Position camera consistently for normalized object size (60)
        camera.position.set(50, 45 + modelCenterY, 65);
        camera.lookAt(0, modelCenterY, 0);
        
        renderer.render(scene, camera);
        const dataUrl = renderer.domElement.toDataURL('image/png');
        
        target.innerHTML = `<img src="${dataUrl}" style="width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity 0.3s" onload="this.style.opacity=1">`;
        target.style.background = 'transparent';

        const modelId = target.closest('[data-model-id]')?.dataset.modelId;
        if (modelId) {
          fetch(dataUrl).then(res => res.blob()).then(blob => {
            const file = new File([blob], `thumb_${modelId}.png`, { type: 'image/png' });
            API.uploadThumbnail(modelId, file).catch(() => {});
          });
        }
      } catch (e) {
        console.error('Failed to generate thumb for', url, e);
      }
    }
    
    renderer.dispose();
    renderer.forceContextLoss();
  }
};

