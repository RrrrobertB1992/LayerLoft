<!--
  The G-code preview (issue #67): what a sliced file prints, line by line, with a
  slider to go through it layer by layer, as today's G-code preview does. The top
  layer is drawn in the accent color, the ones under it in grey, over the bed the
  file was sliced for.
-->
<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useTheme } from 'vuetify';
import { mdiFitToScreenOutline } from '@mdi/js';
import { bedFor, parseGcode } from '../../viewer/gcode.js';

const props = defineProps({
  file: { type: Object, required: true },
  printerModel: { type: String, default: '' }
});

const theme = useTheme();
const host = ref(null);
const state = ref('loading');
const message = ref('');
const layerCount = ref(0);
const layer = ref(1);
const zText = computed(() => (layers[layer.value - 1] ? `Z ${Number(layers[layer.value - 1].z).toFixed(2)} mm` : ''));

let THREE = null;
let renderer = null;
let scene = null;
let camera = null;
let controls = null;
let below = null;
let top = null;
let layers = [];
let resizer = null;
let destroyed = false;
let fit = () => {};

function draw() { if (renderer) renderer.render(scene, camera); }

function showLayer() {
  const n = layer.value;
  const l = layers[n - 1];
  if (!l || !below || !top) return;
  below.geometry.setDrawRange(0, l.start);
  top.geometry.setDrawRange(l.start, l.count);
  draw();
}

onMounted(async () => {
  try {
    const [three, { OrbitControls }] = await Promise.all([import('three'), import('three/examples/jsm/controls/OrbitControls.js')]);
    if (destroyed) return;
    THREE = three;
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    host.value.appendChild(renderer.domElement);
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(40, 1, 1, 10000);
    controls = new OrbitControls(camera, renderer.domElement);
    controls.addEventListener('change', draw);
    resizer = new ResizeObserver(() => {
      const w = host.value && host.value.clientWidth;
      const h = host.value && host.value.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      draw();
    });
    resizer.observe(host.value);

    const res = await fetch(props.file.url, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(`The file could not be downloaded (${res.status})`);
    const parsed = parseGcode(await res.text());
    if (destroyed) return;
    if (!parsed.layers.length) throw new Error('This G-code file has no printed lines to show');
    layers = parsed.layers;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(parsed.positions, 3));
    const grey = new THREE.Color(theme.current.value.colors['on-surface-variant'] || '#888888');
    below = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: grey, transparent: true, opacity: 0.7 }));
    top = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: new THREE.Color(theme.current.value.colors.primary) }));
    scene.add(below, top);

    const bed = bedFor(props.printerModel);
    const plate = new THREE.GridHelper(Math.max(bed.x, bed.y), Math.round(Math.max(bed.x, bed.y) / 10), grey, grey);
    plate.material.transparent = true;
    plate.material.opacity = 0.3;
    plate.position.set(bed.x / 2, 0, -bed.y / 2);
    scene.add(plate);

    const { min, max } = parsed.box;
    const center = new THREE.Vector3((min[0] + max[0]) / 2, (min[2] + max[2]) / 2, -(min[1] + max[1]) / 2);
    const span = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2], 30);
    fit = () => {
      camera.position.set(center.x, center.y + span * 0.9, center.z + span * 1.8);
      controls.target.copy(center);
      controls.update();
      draw();
    };
    layerCount.value = layers.length;
    layer.value = layers.length;
    fit();
    showLayer();
    state.value = 'ready';
  } catch (e) {
    if (destroyed) return;
    state.value = 'error';
    message.value = e && e.message ? e.message : 'The G-code preview could not be shown';
  }
});

watch(layer, showLayer);

onBeforeUnmount(() => {
  destroyed = true;
  if (resizer) resizer.disconnect();
  if (controls) controls.dispose();
  if (below) { below.geometry.dispose(); below.material.dispose(); top.material.dispose(); }
  if (renderer) { renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove(); }
});
</script>

<template>
  <div class="gcode" data-test="gcode-viewer" :data-state="state" :data-layers="layerCount">
    <div class="gcode__stage">
      <div ref="host" class="gcode__canvas" />
      <div v-if="state === 'loading'" class="gcode__overlay"><v-progress-circular indeterminate color="primary" aria-label="Loading the G-code preview" /></div>
      <div v-else-if="state === 'error'" class="gcode__overlay gcode__overlay--error" data-test="viewer-error">{{ message }}</div>
      <v-btn v-if="state === 'ready'" icon size="small" variant="tonal" class="gcode__fit" aria-label="Fit the print in view" @click="fit()"><v-icon :icon="mdiFitToScreenOutline" /></v-btn>
    </div>
    <div v-if="state === 'ready'" class="gcode__bar">
      <span class="gcode__layer" data-test="gcode-layer">Layer {{ layer }} / {{ layerCount }}</span>
      <v-slider v-model="layer" :min="1" :max="Math.max(1, layerCount)" :step="1" hide-details color="primary" class="gcode__slider" aria-label="Layer" data-test="gcode-slider" />
      <span class="gcode__z">{{ zText }}</span>
    </div>
    <div class="gcode__footer"><v-chip size="x-small" label>G-CODE</v-chip>{{ props.file.original_name || props.file.filename }}</div>
  </div>
</template>

<style scoped>
.gcode {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  border-radius: var(--ll-radius-lg);
  overflow: hidden;
  background: rgb(var(--v-theme-surface-variant));
}
.gcode__stage {
  position: relative;
  flex: 1;
  min-height: 240px;
}
.gcode__canvas {
  position: absolute;
  inset: 0;
  touch-action: none;
}
.gcode__canvas :deep(canvas) {
  display: block;
  width: 100%;
  height: 100%;
}
.gcode__overlay {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--ll-space-4);
  text-align: center;
}
.gcode__overlay--error {
  color: rgb(var(--v-theme-on-surface-variant));
}
.gcode__fit {
  position: absolute;
  right: var(--ll-space-2);
  bottom: var(--ll-space-2);
}
.gcode__bar {
  display: flex;
  align-items: center;
  gap: var(--ll-space-3);
  padding: var(--ll-space-1) var(--ll-space-3);
}
.gcode__layer {
  font-weight: 600;
  white-space: nowrap;
}
.gcode__slider {
  flex: 1;
}
.gcode__z,
.gcode__footer {
  font-size: var(--ll-text-xs);
  color: rgb(var(--v-theme-on-surface-variant));
  white-space: nowrap;
}
.gcode__footer {
  display: flex;
  align-items: center;
  gap: var(--ll-space-1);
  padding: var(--ll-space-2) var(--ll-space-3);
  border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  white-space: normal;
  overflow-wrap: anywhere;
}
</style>
