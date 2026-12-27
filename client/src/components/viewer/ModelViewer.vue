<!--
  The 3D viewer (issue #67): a model's 3D files, drawn with three.js from npm, used
  plainly in this one part. It has everything today's viewer has: the size, every
  file or all of them on the plate together, spin, a 3MF's parts to show or hide,
  taking the cover picture, Upright, full screen, top, front, side and angled views,
  solid, wire and X-ray, colors (with the file's own), and the floor grid. three.js
  is loaded only when a viewer opens, so the other pages stay small, and it draws
  only while something moves, which saves a phone's battery.
-->
<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useTheme } from 'vuetify';
import { mdiRestore, mdiRotate3dVariant, mdiLayersOutline, mdiCameraOutline, mdiArrowUpBold, mdiFullscreen, mdiFullscreenExit, mdiEye, mdiEyeOff, mdiTuneVariant, mdiRuler, mdiFitToScreenOutline } from '@mdi/js';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import { defaultUpAxis, typeOf, upAxisOf } from '../../viewer/fileTypes.js';
import ViewerSwatch from './ViewerSwatch.vue';

const props = defineProps({
  files: { type: Array, required: true },
  shown: { type: [Number, String], default: null },
  modelId: { type: Number, default: null },
  canEdit: { type: Boolean, default: false },
  // Takes the cover picture by itself once the file is drawn (a model with none yet).
  autoCover: { type: Boolean, default: false },
  // Which of your printers the file shown fits on, after its size ("fits both your printers").
  fitText: { type: String, default: '' }
});
const emit = defineEmits(['update:shown', 'upright', 'cover-saved']);

const COLORS = [
  { color: '#00ccee', label: 'Cyan' }, { color: '#f97316', label: 'Orange' }, { color: '#10b981', label: 'Green' },
  { color: '#8b5cf6', label: 'Purple' }, { color: '#eab308', label: 'Gold' }, { color: '#f1f5f9', label: 'White' },
  { color: '#475569', label: 'Slate black' }
];
const PART_COLORS = [0x00ccee, 0xf97316, 0x10b981, 0x8b5cf6, 0xeab308, 0xec4899, 0x38bdf8, 0xa855f7];
const VIEWS = [['iso', 'Iso', 'Angled view'], ['top', 'Top', 'Top view'], ['front', 'Front', 'Front view'], ['side', 'Side', 'Side view']];
const SHADINGS = [['solid', 'Solid'], ['wireframe', 'Wire'], ['xray', 'X-Ray']];

const theme = useTheme();
const frame = ref(null);
const host = ref(null);
const state = ref('loading'); // loading, ready, error
const message = ref('');
const progress = ref('');
const triangles = ref(0);
const dims = ref('');
const spinning = ref(true);
const gridShown = ref(true);
const shading = ref('solid');
const view = ref('iso');
const color = ref('accent');
const hasOriginal = ref(false);
// What the parts are drawn as, read from their materials, for the browser tests.
const drawnShading = ref('');
const parts = ref([]); // a 3MF's objects: { name, color, visible }
const partsOpen = ref(false);
const fullscreen = ref(false);
const busy = ref(false);

const choice = computed({ get: () => props.shown, set: v => emit('update:shown', v) });
const single = computed(() => (choice.value === 'all' ? null : props.files.find(f => f.id === choice.value) || null));
const accent = computed(() => theme.current.value.colors.primary);
const sizeShown = ref(true);
const toolsOpen = ref(false);
const position = computed(() => {
  if (choice.value === 'all') return `All ${props.files.length} files on the plate`;
  const i = props.files.findIndex(f => f.id === choice.value);
  return props.files.length > 1 && i >= 0 ? `File ${i + 1} of ${props.files.length}` : '';
});

let THREE = null;
let loaders = null;
let renderer = null;
let scene = null;
let camera = null;
let controls = null;
let floor = null;
let content = null;
let meshes = [];
let resizer = null;
let frameId = null;
let destroyed = false;
let loadSeq = 0;
let span = 1;
let coverTaken = false;

function draw() {
  if (renderer && scene && camera) renderer.render(scene, camera);
}

/** Draws while it spins; otherwise only when something changes. */
function loop() {
  frameId = null;
  if (destroyed || !controls) return;
  controls.update();
  draw();
  if (spinning.value && !document.hidden) frameId = requestAnimationFrame(loop);
}
function startLoop() { if (frameId == null) frameId = requestAnimationFrame(loop); }

function colorHex() {
  return new THREE.Color(color.value === 'accent' || color.value === 'original' ? accent.value : color.value).getHex();
}

/** Puts the shading and color picked on every part. */
function paint() {
  if (!THREE) return;
  const hex = colorHex();
  for (const m of meshes) {
    const own = m.userData.original;
    const useOwn = color.value === 'original' && own;
    if (useOwn) {
      if (m.userData.painted) {
        m.material = Array.isArray(own) ? own.map(x => x.clone()) : own.clone();
        m.userData.painted = false;
      }
    } else {
      const base = m.userData.partColor != null && color.value === 'accent' ? m.userData.partColor : hex;
      (Array.isArray(m.material) ? m.material : [m.material]).forEach(mat => {
        if (mat.map) mat.map = null;
        mat.vertexColors = false;
        if (mat.color) mat.color.setHex(base);
        mat.needsUpdate = true;
      });
      m.userData.painted = true;
    }
    (Array.isArray(m.material) ? m.material : [m.material]).forEach(mat => {
      if (!('wireframe' in mat)) return;
      if (mat.userData.baseOpacity == null) mat.userData.baseOpacity = mat.opacity;
      const base = useOwn ? mat.userData.baseOpacity : 1;
      mat.wireframe = shading.value === 'wireframe';
      mat.opacity = shading.value === 'xray' ? 0.35 * base : base;
      mat.transparent = mat.opacity < 1;
      mat.depthWrite = shading.value !== 'xray';
      mat.needsUpdate = true;
    });
  }
  const mats = meshes.flatMap(m => [].concat(m.material)).filter(mat => mat && 'wireframe' in mat);
  const seeThrough = mat => !mat.wireframe && mat.transparent && mat.opacity < 1;
  drawnShading.value = !mats.length ? '' : mats.every(mat => mat.wireframe) ? 'wireframe'
    : mats.every(seeThrough) ? 'xray' : mats.every(mat => !mat.wireframe && !seeThrough(mat)) ? 'solid' : 'mixed';
  draw();
}

function setView(which) {
  view.value = which;
  if (!camera || !content) return;
  const box = new THREE.Box3().setFromObject(content);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const d = Math.max(size.x, size.y, size.z, 1) * 1.9;
  const at = { iso: [0.8, 0.7, 1], top: [0, 1, 0.0001], front: [0, 0.15, 1], side: [1, 0.15, 0] }[which];
  const dir = new THREE.Vector3(...at).normalize().multiplyScalar(d);
  camera.position.copy(center).add(dir);
  camera.near = d / 200;
  camera.far = d * 50;
  camera.updateProjectionMatrix();
  controls.target.copy(center);
  controls.update();
  viewDistance.value = Math.round(d * 10) / 10;
  fitDistance.value = 0;
  draw();
}

const fitView = () => setView(view.value);

// Zoom to fit: the model fills the view from the angle you turned it to, with a small
// margin, so a cover made after it is close up. The camera is moved along the way it
// looks and the model centered, by the corners of each part's own box as the camera
// sees them (a bounding sphere leaves a lot of empty room around a flat model).
const fitDistance = ref(0);
// How far the camera is after a view button or Zoom to fit, for the browser tests.
const viewDistance = ref(0);
const fitFill = ref(0);
const FIT_MARGIN = 0.94;
function fitPoints() {
  const points = [];
  const box = new THREE.Box3();
  content.updateMatrixWorld(true);
  for (const m of meshes) {
    if (!m.visible || !m.geometry) continue;
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    box.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld);
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) points.push(new THREE.Vector3(x, y, z));
  }
  if (!points.length) {
    box.setFromObject(content);
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) points.push(new THREE.Vector3(x, y, z));
  }
  return points;
}
function zoomToFit() {
  if (!camera || !content || !controls) return;
  const points = fitPoints();
  const back = camera.position.clone().sub(controls.target);
  if (back.lengthSq() < 1e-9) back.set(0.8, 0.7, 1);
  back.normalize();
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
  const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * FIT_MARGIN;
  const tanH = tanV * camera.aspect;
  const center = new THREE.Box3().setFromPoints(points).getCenter(new THREE.Vector3());
  let d = 1;
  // Find the distance, center what the camera sees, and find the distance again.
  for (let pass = 0; pass < 3; pass++) {
    d = 0;
    const rel = points.map(p => { const v = p.clone().sub(center); return { x: v.dot(right), y: v.dot(up), z: v.dot(back) }; });
    for (const r of rel) d = Math.max(d, r.z + Math.abs(r.x) / tanH, r.z + Math.abs(r.y) / tanV);
    if (pass === 2) break;
    let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
    for (const r of rel) {
      const k = d - r.z;
      minX = Math.min(minX, r.x / k); maxX = Math.max(maxX, r.x / k);
      minY = Math.min(minY, r.y / k); maxY = Math.max(maxY, r.y / k);
    }
    center.add(right.clone().multiplyScalar(((minX + maxX) / 2) * d)).add(up.clone().multiplyScalar(((minY + maxY) / 2) * d));
  }
  d = Math.max(d, 0.5);
  camera.position.copy(center).add(back.clone().multiplyScalar(d));
  camera.near = d / 200;
  camera.far = d * 50;
  camera.updateProjectionMatrix();
  controls.target.copy(center);
  controls.update();
  // How much of the view the model fills now (1 is edge to edge), for the browser tests.
  camera.updateMatrixWorld(true);
  let fill = 0;
  for (const p of points) {
    const n = p.clone().project(camera);
    fill = Math.max(fill, Math.abs(n.x), Math.abs(n.y));
  }
  fitFill.value = Math.round(fill * 100) / 100;
  fitDistance.value = Math.round(d * 10) / 10;
  viewDistance.value = fitDistance.value;
  draw();
}

function sizeText(s) {
  const n = v => (Math.round(v * 10) / 10).toFixed(1);
  return `${n(s.x)} × ${n(s.y)} × ${n(s.z)} mm`;
}

function clearContent() {
  if (content) {
    scene.remove(content);
    loaders.disposeObject(content);
  }
  content = null;
  meshes = [];
  parts.value = [];
  partsOpen.value = false;
}

/** Sets an object on the floor in the middle. */
function setOnFloor(object) {
  object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(object);
  object.position.y -= box.min.y;
}

async function show() {
  const seq = ++loadSeq;
  state.value = 'loading';
  message.value = '';
  progress.value = '';
  try {
    const list = choice.value === 'all' ? props.files : single.value ? [single.value] : [];
    if (!list.length) throw new Error('No 3D file to show');
    const loaded = [];
    for (let i = 0; i < list.length; i++) {
      const part = list.length > 1 ? PART_COLORS[i % PART_COLORS.length] : colorHex();
      try {
        loaded.push({ file: list[i], part: list.length > 1 ? part : null, ...(await loaders.loadFile(list[i], part, t => { if (seq === loadSeq) progress.value = t; })) });
      } catch (e) {
        if (list.length === 1) throw e;
      }
      if (destroyed || seq !== loadSeq) return;
    }
    if (!loaded.length) throw new Error('None of these files could be drawn');
    clearContent();
    content = new THREE.Group();
    let footprint = { x: 0, y: 0, z: 0 };
    if (loaded.length === 1) {
      const one = loaded[0];
      setOnFloor(one.object);
      content.add(one.object);
      footprint = one.rawSize;
    } else {
      // All of them on the plate in rows, 14 mm apart, each on the floor.
      const cols = Math.ceil(Math.sqrt(loaded.length));
      const boxes = loaded.map(l => new THREE.Box3().setFromObject(l.object).getSize(new THREE.Vector3()));
      const cell = Math.max(...boxes.map(b => Math.max(b.x, b.z))) + 14;
      loaded.forEach((l, i) => {
        const wrap = new THREE.Group();
        wrap.add(l.object);
        setOnFloor(l.object);
        wrap.position.set((i % cols - (cols - 1) / 2) * cell, 0, (Math.floor(i / cols) - (Math.ceil(loaded.length / cols) - 1) / 2) * cell);
        content.add(wrap);
      });
      content.updateMatrixWorld(true);
      const all = new THREE.Box3().setFromObject(content).getSize(new THREE.Vector3());
      footprint = { x: all.x, y: all.z, z: all.y };
    }
    meshes = loaded.flatMap(l => l.meshes.map(m => { m.userData.partColor = l.part; return m; }));
    hasOriginal.value = loaded.some(l => l.nativeColors);
    color.value = hasOriginal.value ? 'original' : (COLORS.some(c => c.color === color.value) ? color.value : 'accent');
    scene.add(content);
    triangles.value = meshes.reduce((n, m) => {
      const g = m.geometry;
      if (!m.isMesh || !g) return n;
      return n + (g.index ? g.index.count : g.attributes.position.count) / 3;
    }, 0);
    dims.value = sizeText(footprint) + (loaded.length > 1 ? ' (on the plate)' : '');
    // A 3MF with several objects lists them, to show or hide each.
    const one = loaded.length === 1 ? loaded[0] : null;
    parts.value = one && one.is3MF && one.meshes.length > 1
      ? one.meshes.map((m, i) => ({ name: m.name || `Object ${i + 1}`, color: `#${(Array.isArray(m.material) ? m.material[0] : m.material).color.getHexString()}`, visible: true }))
      : [];

    const size = new THREE.Box3().setFromObject(content).getSize(new THREE.Vector3());
    span = Math.max(size.x, size.z, size.y, 1);
    if (floor) { scene.remove(floor); floor.geometry.dispose(); floor.material.dispose(); }
    const line = new THREE.Color(theme.current.value.colors['on-surface-variant'] || '#888888');
    floor = new THREE.GridHelper(Math.ceil(span * 2.4 / 10) * 10, 24, line, line);
    floor.material.transparent = true;
    floor.material.opacity = 0.3;
    floor.visible = gridShown.value;
    scene.add(floor);
    paint();
    setView(view.value);
    state.value = 'ready';
    startLoop();
    if (props.autoCover && props.canEdit && !coverTaken) {
      coverTaken = true;
      setTimeout(() => { if (!destroyed && state.value === 'ready') takeCover(true); }, 2500);
    }
  } catch (e) {
    if (destroyed || seq !== loadSeq) return;
    clearContent();
    draw();
    state.value = 'error';
    message.value = e && e.message ? e.message : 'This file could not be shown';
  }
}

function togglePart(i) {
  const p = parts.value[i];
  p.visible = !p.visible;
  if (meshes[i]) meshes[i].visible = p.visible;
  draw();
}

/** Saves what the viewer shows now as the model's cover picture. */
async function takeCover(quiet = false) {
  if (!renderer || !props.modelId) return;
  busy.value = true;
  try {
    draw();
    const blob = await new Promise(resolve => renderer.domElement.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('The picture could not be made');
    const form = new FormData();
    form.append('thumbnail', new File([blob], `thumb_${props.modelId}.png`, { type: 'image/png' }));
    const headers = {};
    const csrf = localStorage.getItem('pv_csrf_token');
    if (csrf) headers['X-CSRF-Token'] = csrf;
    const res = await fetch(`/api/models/${Number(props.modelId)}/thumbnail`, { method: 'POST', body: form, headers, credentials: 'same-origin' });
    if (!res.ok) throw new Error(((await res.json().catch(() => ({}))).error) || 'The cover picture could not be saved');
    if (!quiet) notify('This view is the cover picture now.');
    emit('cover-saved');
  } catch (e) {
    if (!quiet) notify(e.message, 'error');
  } finally {
    busy.value = false;
  }
}

/** Turns the file shown the other way up (Y-up or Z-up) and saves that for it. */
async function upright() {
  const f = single.value;
  if (!f) return;
  const next = upAxisOf(f) === 'y' ? 'z' : 'y';
  // The type's own default is saved as no setting.
  const saved = next === defaultUpAxis(typeOf(f)) ? null : next;
  busy.value = true;
  try {
    await api(`/api/files/${Number(f.id)}/up-axis`, { method: 'PUT', body: JSON.stringify({ up_axis: saved }) });
    emit('upright', f.id, saved);
    notify(`${f.original_name || 'The file'} is turned ${next === 'y' ? 'Y' : 'Z'}-up now.`);
  } catch (e) {
    notify(e.message, 'error');
  } finally {
    busy.value = false;
  }
}

async function toggleFullscreen() {
  if (document.fullscreenElement) { await document.exitFullscreen().catch(() => {}); return; }
  if (frame.value && frame.value.requestFullscreen) {
    try { await frame.value.requestFullscreen(); return; } catch (e) { /* falls back to filling the window */ }
  }
  fullscreen.value = !fullscreen.value;
}
const onFullscreen = () => { fullscreen.value = Boolean(document.fullscreenElement); };
const onVisible = () => { if (!document.hidden && spinning.value) startLoop(); };

onMounted(async () => {
  try {
    const [three, { OrbitControls }, l] = await Promise.all([
      import('three'), import('three/examples/jsm/controls/OrbitControls.js'), import('../../viewer/loaders.js')
    ]);
    if (destroyed) return;
    THREE = three;
    loaders = l;
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    host.value.appendChild(renderer.domElement);
    scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 2);
    sun.position.set(1, 2, 1.5);
    scene.add(sun);
    const back = new THREE.DirectionalLight(0xffffff, 0.8);
    back.position.set(-1, 1, -1.5);
    scene.add(back);
    camera = new THREE.PerspectiveCamera(40, 1, 0.1, 1000);
    controls = new OrbitControls(camera, renderer.domElement);
    controls.autoRotate = spinning.value;
    controls.autoRotateSpeed = 1.2;
    controls.addEventListener('change', () => { if (!spinning.value) draw(); });
    // Turning it by hand stops the spin.
    controls.addEventListener('start', () => { fitDistance.value = 0; if (spinning.value) { spinning.value = false; } });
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
    document.addEventListener('fullscreenchange', onFullscreen);
    document.addEventListener('visibilitychange', onVisible);
    await show();
  } catch (e) {
    state.value = 'error';
    message.value = 'The 3D viewer could not start on this device.';
  }
});

watch(() => [choice.value, single.value && single.value.up_axis], () => { if (THREE) show(); });
watch(spinning, v => { if (controls) { controls.autoRotate = v; if (v) startLoop(); } });
watch(gridShown, v => { if (floor) { floor.visible = v; draw(); } });
watch([shading, color], paint);
watch(accent, () => paint());

onBeforeUnmount(() => {
  destroyed = true;
  if (frameId != null) cancelAnimationFrame(frameId);
  document.removeEventListener('fullscreenchange', onFullscreen);
  document.removeEventListener('visibilitychange', onVisible);
  if (resizer) resizer.disconnect();
  if (controls) controls.dispose();
  if (content && loaders) loaders.disposeObject(content);
  if (renderer) {
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.remove();
  }
});

defineExpose({ takeCover });
</script>

<template>
  <div ref="frame" class="viewer" :class="{ 'viewer--full': fullscreen }" data-test="model-viewer" :data-state="state" :data-triangles="Math.round(triangles)" :data-own-colors="hasOriginal ? 'true' : 'false'" :data-drawn-shading="drawnShading" :data-fit-distance="fitDistance || undefined" :data-fit-fill="fitDistance ? fitFill : undefined" :data-view-distance="viewDistance || undefined">
    <div ref="host" class="viewer__canvas" />

    <div class="viewer__chips">
      <span v-if="single" class="viewer__chip viewer__chip--strong" data-test="viewer-file">{{ single.original_name || single.filename }}</span>
      <span v-if="position" class="viewer__chip" data-test="viewer-position">{{ position }}</span>
    </div>

    <div class="viewer__tools" role="toolbar" aria-label="Viewer tools">
      <button type="button" class="viewer__tool" aria-label="Reset the view" title="Reset the view" data-test="viewer-fit" @click="fitView()"><v-icon :icon="mdiRestore" size="20" /></button>
      <button type="button" class="viewer__tool" :class="{ 'viewer__tool--on': sizeShown }" :aria-pressed="sizeShown" aria-label="Size" title="Size" data-test="viewer-measure" @click="sizeShown = !sizeShown"><v-icon :icon="mdiRuler" size="20" /></button>
      <button type="button" class="viewer__tool" :class="{ 'viewer__tool--on': spinning }" :aria-pressed="spinning" aria-label="Spin" title="Spin" data-test="viewer-spin" @click="spinning = !spinning"><v-icon :icon="mdiRotate3dVariant" size="20" /></button>
      <button v-if="parts.length" type="button" class="viewer__tool" :class="{ 'viewer__tool--on': partsOpen }" :aria-pressed="partsOpen" aria-label="Parts" title="Parts" data-test="viewer-parts" @click="partsOpen = !partsOpen"><v-icon :icon="mdiLayersOutline" size="20" /></button>
      <v-menu v-model="toolsOpen" location="start top" :close-on-content-click="false" :attach="fullscreen ? frame : undefined">
        <template #activator="{ props: menu }">
          <button v-bind="menu" type="button" class="viewer__tool" aria-label="More viewer tools" title="More viewer tools" data-test="viewer-more"><v-icon :icon="mdiTuneVariant" size="20" /></button>
        </template>
        <v-card class="viewer__menu" data-test="viewer-menu">
          <div class="viewer__menu-label">Color</div>
          <div class="viewer__swatches" role="group" aria-label="Model color">
            <ViewerSwatch v-if="hasOriginal" color="original" label="The file's own colors" :picked="color === 'original'" @pick="color = 'original'" />
            <ViewerSwatch :color="accent" label="Accent color" :picked="color === 'accent'" @pick="color = 'accent'" />
            <ViewerSwatch v-for="c in COLORS" :key="c.color" :color="c.color" :label="c.label" :picked="color === c.color" @pick="color = c.color" />
          </div>
          <v-switch v-model="gridShown" label="Floor grid" density="compact" hide-details color="primary" data-test="viewer-grid" />
          <div class="viewer__menu-actions">
            <v-btn v-if="props.modelId && props.canEdit && state === 'ready'" size="small" variant="tonal" :prepend-icon="mdiCameraOutline" :loading="busy" title="Make this view the model's cover picture" data-test="viewer-cover" @click="takeCover()">Make cover</v-btn>
            <v-btn v-if="props.canEdit && single && state !== 'loading'" size="small" variant="tonal" :prepend-icon="mdiArrowUpBold" :disabled="busy" title="Lying on its side? Turn this file the other way up. LayerLoft remembers it; the file itself isn't changed." data-test="viewer-upright" @click="upright">Upright</v-btn>
          </div>
          <div v-if="state === 'ready'" class="viewer__menu-label viewer__menu-count">{{ Math.round(triangles).toLocaleString() }} triangles</div>
        </v-card>
      </v-menu>
      <button type="button" class="viewer__tool" :aria-label="fullscreen ? 'Leave full screen' : 'Full screen'" :title="fullscreen ? 'Leave full screen' : 'Full screen'" data-test="viewer-fullscreen" @click="toggleFullscreen"><v-icon :icon="fullscreen ? mdiFullscreenExit : mdiFullscreen" size="20" /></button>
    </div>

    <!-- The views and the shading along the bottom, as on today's viewer. -->
    <div class="viewer__dock" role="toolbar" aria-label="Views and shading" data-test="viewer-dock">
      <button v-for="[id, label, title] in VIEWS" :key="id" type="button" class="viewer__dock-btn" :class="{ 'viewer__dock-btn--on': view === id }" :aria-pressed="view === id" :title="title" :data-test="`viewer-view-${id}`" @click="view = id; setView(id)">{{ label }}</button>
      <span class="viewer__dock-sep" aria-hidden="true" />
      <button v-for="[id, label] in SHADINGS" :key="id" type="button" class="viewer__dock-btn" :class="{ 'viewer__dock-btn--on': shading === id }" :aria-pressed="shading === id" :data-test="`viewer-shading-${id}`" @click="shading = id">{{ label }}</button>
      <span class="viewer__dock-sep" aria-hidden="true" />
      <button type="button" class="viewer__dock-btn viewer__dock-btn--icon" aria-label="Zoom to fit" title="Zoom to fit" data-test="viewer-zoom-fit" @click="zoomToFit"><v-icon :icon="mdiFitToScreenOutline" size="20" /></button>
    </div>

    <v-card v-if="partsOpen && parts.length" class="viewer__drawer" data-test="viewer-parts-list">
      <v-card-subtitle class="viewer__drawer-title">3MF objects · {{ parts.length }} parts</v-card-subtitle>
      <v-list density="compact" class="viewer__drawer-list">
        <v-list-item v-for="(p, i) in parts" :key="i" :title="p.name">
          <template #prepend><ViewerSwatch :color="p.color" :label="p.name" class="viewer__part-dot" /></template>
          <template #append>
            <v-btn icon size="x-small" variant="text" :aria-label="p.visible ? `Hide ${p.name}` : `Show ${p.name}`" @click="togglePart(i)"><v-icon :icon="p.visible ? mdiEye : mdiEyeOff" /></v-btn>
          </template>
        </v-list-item>
      </v-list>
    </v-card>

    <div v-if="state === 'loading'" class="viewer__overlay">
      <v-progress-circular indeterminate color="primary" aria-label="Loading the 3D view" />
      <span v-if="progress" class="viewer__progress">{{ progress }}</span>
    </div>
    <div v-else-if="state === 'error'" class="viewer__overlay viewer__overlay--error" data-test="viewer-error">{{ message }}</div>

    <span v-if="state === 'ready' && dims && sizeShown" class="viewer__chip viewer__size" data-test="viewer-size">{{ dims }}<template v-if="props.fitText"> · {{ props.fitText }}</template></span>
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
  background: rgb(var(--v-theme-media));
  box-shadow: 0 2px 4px rgba(0, 0, 0, 0.4), 0 1px 10px rgba(0, 0, 0, 0.3);
}
.viewer--full,
.viewer:fullscreen {
  position: fixed;
  inset: 0;
  z-index: 3000;
  border-radius: 0;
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
.viewer__chips {
  position: absolute;
  top: var(--ll-space-3);
  left: var(--ll-space-3);
  right: 72px;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  pointer-events: none;
}
.viewer__chip {
  padding: 6px 10px;
  border-radius: 6px;
  font-size: var(--ll-text-xs);
  color: #cbd5e1;
  background: rgba(0, 0, 0, 0.55);
  overflow-wrap: anywhere;
}
.viewer__chip--strong {
  font-weight: 600;
  color: #ffffff;
}
.viewer__size {
  position: absolute;
  left: var(--ll-space-3);
  bottom: 64px;
  max-width: calc(100% - 24px);
}
.viewer__dock {
  /* Across the whole width of the viewer, 8 px in from each side. */
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: var(--ll-space-3);
  display: flex;
  align-items: center;
  gap: 1px;
  padding: 3px;
  overflow-x: auto;
  scrollbar-width: none;
  background: rgba(18, 18, 30, 0.85);
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: var(--ll-radius-md);
}
.viewer__dock-btn {
  /* The row spans the viewer, its buttons sharing the width. */
  flex: 1 1 0;
  display: flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  min-width: 36px;
  height: 40px;
  padding: 0 7px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #cbd5e1;
  font: inherit;
  font-size: var(--ll-text-xs);
  font-weight: 600;
  cursor: pointer;
}
.viewer__dock-btn--on {
  background: rgb(var(--v-theme-primary));
  color: rgb(var(--v-theme-on-primary));
}
.viewer__dock-btn--icon {
  flex: 0 0 auto;
  min-width: 44px;
}
/* On a phone the buttons fit across a 360 px screen. */
@media (max-width: 599px) {
  .viewer__dock-btn {
    min-width: 32px;
    padding: 0 4px;
  }
}
.viewer__dock-sep {
  flex: none;
  width: 1px;
  height: 24px;
  margin: 0 3px;
  background: rgba(255, 255, 255, 0.18);
}
.viewer__tools {
  position: absolute;
  top: var(--ll-space-3);
  right: var(--ll-space-3);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.viewer__tool {
  width: var(--ll-touch-target);
  height: var(--ll-touch-target);
  display: flex;
  align-items: center;
  justify-content: center;
  color: #ffffff;
  background: rgba(18, 18, 30, 0.85);
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: var(--ll-radius-md);
  cursor: pointer;
}
.viewer__tool--on {
  background: rgb(var(--v-theme-primary));
  border-color: rgb(var(--v-theme-primary));
}
.viewer__menu {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
  padding: var(--ll-space-3);
  max-width: 320px;
}
.viewer__menu-label {
  font-size: var(--ll-text-xs);
  color: rgb(var(--v-theme-on-surface-variant));
}
.viewer__menu-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ll-space-2);
}
.viewer__swatches {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.viewer__drawer {
  position: absolute;
  top: 56px;
  left: var(--ll-space-3);
  width: 250px;
  max-height: 60%;
  overflow-y: auto;
  z-index: 2;
}
.viewer__drawer-title {
  padding-top: var(--ll-space-2);
}
.viewer__part-dot {
  width: 12px;
  height: 12px;
  margin-right: var(--ll-space-2);
}
.viewer__overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--ll-space-2);
  padding: var(--ll-space-4) 72px;
  text-align: center;
}
.viewer__progress,
.viewer__overlay--error {
  color: #cbd5e1;
}
</style>
