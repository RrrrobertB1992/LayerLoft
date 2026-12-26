<!--
  The 3D viewer (issue #67): one file of a model, drawn with three.js from npm, used
  plainly in this one part. It takes STL, 3MF, OBJ (colored from its .mtl), glTF and
  GLB, PLY and AMF. three.js is loaded only when a viewer opens, so the other pages
  stay small. A file is turned so its up axis points up (STL, 3MF, AMF and PLY are
  Z-up, OBJ and glTF Y-up, or the axis saved with today's Upright button), set on
  the floor and fitted in view. It draws only when something changes, which saves a
  phone's battery.
-->
<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useTheme } from 'vuetify';
import { mdiFitToScreenOutline } from '@mdi/js';

const props = defineProps({
  file: { type: Object, required: true }
});

const TYPES = ['stl', '3mf', 'obj', 'gltf', 'glb', 'ply', 'amf'];
const theme = useTheme();
const host = ref(null);
const state = ref('loading'); // loading, ready, error
const message = ref('');
const triangles = ref(0);

let three = null;
let renderer = null;
let scene = null;
let camera = null;
let controls = null;
let model = null;
let resizer = null;
let fitView = () => {};
let destroyed = false;

const typeOf = f => String(f.file_type || '').toLowerCase();
const defaultUp = type => (['obj', 'gltf', 'glb'].includes(type) ? 'y' : 'z');
const upAxis = f => (f.up_axis === 'y' || f.up_axis === 'z' ? f.up_axis : defaultUp(typeOf(f)));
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

function colorMaterial(THREE) {
  return new THREE.MeshStandardMaterial({ color: new THREE.Color(theme.current.value.colors.primary), metalness: 0.1, roughness: 0.6 });
}

/** Reads the file into a three.js object. */
async function load(THREE, f) {
  const type = typeOf(f);
  const url = f.url;
  if (type === 'stl') {
    const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
    const geometry = new STLLoader().parse(await fetchBuffer(url));
    geometry.computeVertexNormals();
    return new THREE.Mesh(geometry, colorMaterial(THREE));
  }
  if (type === 'ply') {
    const { PLYLoader } = await import('three/examples/jsm/loaders/PLYLoader.js');
    const geometry = new PLYLoader().parse(await fetchBuffer(url));
    if (!geometry.index) {
      // A scan's point cloud: no faces to draw.
      return new THREE.Points(geometry, new THREE.PointsMaterial({ size: 0.5, vertexColors: Boolean(geometry.attributes.color), color: geometry.attributes.color ? 0xffffff : theme.current.value.colors.primary }));
    }
    if (!geometry.attributes.normal) geometry.computeVertexNormals();
    const material = colorMaterial(THREE);
    if (geometry.attributes.color) { material.vertexColors = true; material.color.set(0xffffff); }
    return new THREE.Mesh(geometry, material);
  }
  if (type === '3mf') {
    const { ThreeMFLoader } = await import('three/examples/jsm/loaders/3MFLoader.js');
    return new ThreeMFLoader().parse(await fetchBuffer(url));
  }
  if (type === 'amf') {
    const { AMFLoader } = await import('three/examples/jsm/loaders/AMFLoader.js');
    return new AMFLoader().parse(await fetchBuffer(url));
  }
  if (type === 'obj') {
    const [{ OBJLoader }, { MTLLoader }] = await Promise.all([import('three/examples/jsm/loaders/OBJLoader.js'), import('three/examples/jsm/loaders/MTLLoader.js')]);
    const text = new TextDecoder().decode(await fetchBuffer(url));
    const loader = new OBJLoader();
    // Its colors come from the .mtl it names, when the model has it.
    const named = (text.match(/^\s*mtllib\s+(.+)$/m) || [])[1];
    const mtls = Array.isArray(f.mtl_files) ? f.mtl_files : [];
    const mtl = (named && mtls.find(m => baseName(m.name) === baseName(named.trim()))) || mtls.find(m => m.same_name) || null;
    let colored = false;
    if (mtl) {
      try {
        // Textures are left out: the .mtl's own colors are used.
        const mtlText = new TextDecoder().decode(await fetchBuffer(mtl.url)).replace(/^\s*(map_\w+|bump|disp|decal|refl)\b.*$/gim, '');
        const materials = new MTLLoader().parse(mtlText, '');
        materials.preload();
        loader.setMaterials(materials);
        colored = true;
      } catch (e) { /* drawn in the theme's color instead */ }
    }
    const group = loader.parse(text);
    if (!colored) group.traverse(o => { if (o.isMesh) o.material = colorMaterial(THREE); });
    return group;
  }
  if (type === 'gltf' || type === 'glb') {
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
    const parts = new Map((Array.isArray(f.gltf_files) ? f.gltf_files : []).map(p => [baseName(p.name), p.url]));
    const manager = new THREE.LoadingManager();
    const WHITE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC';
    manager.setURLModifier(u => (/^(data|blob):/i.test(u) ? u : parts.get(baseName(u)) || WHITE));
    const buffer = await fetchBuffer(url);
    const gltf = await new Promise((resolve, reject) => new GLTFLoader(manager).parse(buffer, '', resolve, err => reject(err instanceof Error ? err : new Error('This glTF file could not be read'))));
    const root = gltf.scene || (gltf.scenes && gltf.scenes[0]);
    if (!root) throw new Error('This glTF file has no scene to show');
    return root;
  }
  throw new Error(`The viewer can't show ${type.toUpperCase() || 'this'} files yet. Open today's model page to see it.`);
}

function countTriangles(object) {
  let n = 0;
  object.traverse(o => {
    if (!o.isMesh || !o.geometry) return;
    const g = o.geometry;
    n += g.index ? g.index.count / 3 : (g.attributes.position ? g.attributes.position.count / 3 : 0);
  });
  return Math.round(n);
}

function draw() {
  if (renderer && scene && camera) renderer.render(scene, camera);
}

async function show(f) {
  state.value = 'loading';
  message.value = '';
  try {
    const THREE = three;
    if (!TYPES.includes(typeOf(f))) throw new Error(`The viewer can't show ${typeOf(f).toUpperCase() || 'this'} files yet. Open today's model page to see it.`);
    const object = await load(THREE, f);
    if (destroyed) return;
    if (model) {
      scene.remove(model);
      disposeObject(model);
    }
    // Turned so its up axis points up, then set on the floor in the middle.
    const holder = new THREE.Group();
    object.rotation.set(upAxis(f) === 'y' ? 0 : -Math.PI / 2, 0, 0);
    holder.add(object);
    holder.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(holder);
    if (box.isEmpty()) throw new Error('This file has nothing to draw');
    const center = box.getCenter(new THREE.Vector3());
    object.position.sub(new THREE.Vector3(center.x, box.min.y, center.z));
    holder.updateMatrixWorld(true);
    model = holder;
    scene.add(model);
    triangles.value = countTriangles(model);

    const size = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3());
    const largest = Math.max(size.x, size.y, size.z) || 1;
    const grid = scene.getObjectByName('floor');
    if (grid) scene.remove(grid);
    const line = new THREE.Color(theme.current.value.colors['on-surface-variant'] || '#888888');
    const floor = new THREE.GridHelper(largest * 2, 20, line, line);
    floor.name = 'floor';
    floor.material.transparent = true;
    floor.material.opacity = 0.35;
    scene.add(floor);
    fitView = () => {
      const distance = largest * 1.8;
      camera.near = largest / 100;
      camera.far = largest * 100;
      camera.position.set(distance * 0.8, distance * 0.7, distance);
      controls.target.set(0, size.y / 2, 0);
      camera.updateProjectionMatrix();
      controls.update();
      draw();
    };
    fitView();
    state.value = 'ready';
  } catch (e) {
    if (destroyed) return;
    state.value = 'error';
    message.value = e && e.message ? e.message : 'This file could not be shown';
  }
}

function disposeObject(object) {
  object.traverse(o => {
    if (o.geometry) o.geometry.dispose();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    mats.forEach(m => { Object.values(m).forEach(v => { if (v && v.isTexture) v.dispose(); }); m.dispose(); });
  });
}

onMounted(async () => {
  try {
    const [THREE, { OrbitControls }] = await Promise.all([import('three'), import('three/examples/jsm/controls/OrbitControls.js')]);
    if (destroyed) return;
    three = THREE;
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    host.value.appendChild(renderer.domElement);
    scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 2);
    sun.position.set(1, 2, 1.5);
    scene.add(sun);
    camera = new THREE.PerspectiveCamera(40, 1, 0.1, 1000);
    controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = false;
    controls.addEventListener('change', draw);
    const resize = () => {
      if (!host.value) return;
      const w = host.value.clientWidth;
      const h = host.value.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      draw();
    };
    resizer = new ResizeObserver(resize);
    resizer.observe(host.value);
    resize();
    await show(props.file);
  } catch (e) {
    state.value = 'error';
    message.value = 'The 3D viewer could not start on this device.';
  }
});

watch(() => props.file && props.file.id, () => { if (three) show(props.file); });
// A new theme or accent recolors what is drawn in the theme's color.
watch(() => theme.current.value.colors.primary, () => { if (three && model) show(props.file); });

onBeforeUnmount(() => {
  destroyed = true;
  if (resizer) resizer.disconnect();
  if (controls) controls.dispose();
  if (model) disposeObject(model);
  if (renderer) {
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.remove();
  }
});
</script>

<template>
  <div class="viewer" data-test="model-viewer" :data-state="state" :data-triangles="triangles">
    <div ref="host" class="viewer__canvas" />
    <div v-if="state === 'loading'" class="viewer__overlay"><v-progress-circular indeterminate color="primary" aria-label="Loading the 3D view" /></div>
    <div v-else-if="state === 'error'" class="viewer__overlay viewer__overlay--error" data-test="viewer-error">{{ message }}</div>
    <v-btn v-if="state === 'ready'" icon variant="tonal" size="small" class="viewer__fit" aria-label="Fit the model in view" data-test="viewer-fit" @click="fitView()"><v-icon :icon="mdiFitToScreenOutline" /></v-btn>
  </div>
</template>

<style scoped>
.viewer {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 280px;
  border-radius: var(--ll-radius-lg);
  overflow: hidden;
  background: rgb(var(--v-theme-surface-variant));
}
.viewer__canvas {
  position: absolute;
  inset: 0;
  touch-action: none;
}
.viewer__canvas :deep(canvas) {
  display: block;
  width: 100%;
  height: 100%;
}
.viewer__overlay {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--ll-space-4);
  text-align: center;
}
.viewer__overlay--error {
  color: rgb(var(--v-theme-on-surface-variant));
}
.viewer__fit {
  position: absolute;
  right: var(--ll-space-2);
  bottom: var(--ll-space-2);
}
</style>
