<!--
  LayerLoft's color picker, for a category's color (as today's, public/js/components.js):
  the chosen color with its name and hex code on top, a Custom color button, then the
  preset colors. Custom color shows Hue, Saturation and Lightness sliders and a hex box,
  set to the chosen color, in place of the presets; the button then reads Preset colors.
  Arrow keys move along the presets and choose one, and only the chosen one is in the
  Tab order. A color that isn't a preset opens with Custom color shown.
-->
<script setup>
import { computed, nextTick, ref, watch } from 'vue';
import { COLOR_PRESETS, DEFAULT_COLOR, normalizeHex, presetName, hexToHsl, hslToHex } from '../../color.js';
import ColorSwatch from './ColorSwatch.vue';

const props = defineProps({
  modelValue: { type: String, default: DEFAULT_COLOR },
  label: { type: String, default: 'Color' }
});
const emit = defineEmits(['update:modelValue']);

const hex = computed(() => normalizeHex(props.modelValue) || DEFAULT_COLOR);
const name = computed(() => presetName(hex.value) || 'Custom color');
const custom = ref(!presetName(hex.value));
const hsl = ref(hexToHsl(hex.value));
const hexText = ref(hex.value);
const hexBad = ref(false);
const root = ref(null);

// The sliders and the hex box follow a color set from elsewhere, but not the control
// that set it while someone drags or types in it.
let from = '';
watch(hex, value => {
  if (from !== 'slider') hsl.value = hexToHsl(value);
  if (from !== 'hex') { hexText.value = value; hexBad.value = false; }
  from = '';
});

function set(value, source = '') {
  const v = normalizeHex(value);
  if (!v) return;
  from = source;
  if (v === hex.value) { from = ''; return; }
  emit('update:modelValue', v);
}

const tabStop = computed(() => (presetName(hex.value) ? hex.value : COLOR_PRESETS[0][0]));

function onSwatchKey(event, index) {
  const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
  let next = null;
  if (event.key in keys) next = (index + keys[event.key] + COLOR_PRESETS.length) % COLOR_PRESETS.length;
  else if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = COLOR_PRESETS.length - 1;
  if (next === null) return;
  event.preventDefault();
  set(COLOR_PRESETS[next][0]);
  nextTick(() => root.value?.querySelectorAll('[role="radio"]')[next]?.focus());
}

async function toggleCustom() {
  custom.value = !custom.value;
  await nextTick();
  if (custom.value) root.value?.querySelector('[data-slider="h"]')?.focus();
  else (root.value?.querySelector('[role="radio"][aria-checked="true"]') || root.value?.querySelector('[role="radio"][tabindex="0"]'))?.focus();
}

function slide(key, event) {
  hsl.value = { ...hsl.value, [key]: Number(event.target.value) };
  set(hslToHex(hsl.value.h, hsl.value.s, hsl.value.l), 'slider');
}

function typeHex(value) {
  hexText.value = value;
  const v = normalizeHex(value);
  hexBad.value = !v;
  if (v) set(v, 'hex');
}
function leaveHex() {
  hexText.value = hex.value;
  hexBad.value = false;
}

// The tracks show the colors each slider would give.
const satTrack = computed(() => `linear-gradient(to right, hsl(${hsl.value.h} 0% ${hsl.value.l}%), hsl(${hsl.value.h} 100% ${hsl.value.l}%))`);
const lightTrack = computed(() => `linear-gradient(to right, hsl(0 0% 0%), hsl(${hsl.value.h} ${hsl.value.s}% 50%), hsl(0 0% 100%))`);
const sliders = computed(() => [
  { key: 'h', text: 'Hue', max: 360, unit: '°' },
  { key: 's', text: 'Saturation', max: 100, unit: '%' },
  { key: 'l', text: 'Lightness', max: 100, unit: '%' }
]);
</script>

<template>
  <div ref="root" class="picker" :class="{ 'picker--custom': custom }" data-test="color-picker">
    <div class="picker__current">
      <span class="picker__preview" data-test="color-preview" aria-hidden="true" />
      <span class="picker__text">
        <span class="picker__name" data-test="color-name">{{ name }}</span>
        <span class="picker__hex" data-test="color-hex">{{ hex.toUpperCase() }}</span>
      </span>
    </div>
    <v-btn variant="tonal" class="picker__custom-btn" :aria-expanded="String(custom)" data-test="color-custom" @click="toggleCustom">
      <span class="picker__rainbow" aria-hidden="true" />{{ custom ? 'Preset colors' : 'Custom color' }}
    </v-btn>
    <div v-show="!custom" class="picker__swatches" role="radiogroup" :aria-label="props.label" data-test="color-swatches">
      <ColorSwatch v-for="([h, n], i) in COLOR_PRESETS" :key="h" :color="h" :label="n" :checked="h === hex" :focusable="h === tabStop" @pick="set(h)" @keydown="onSwatchKey($event, i)" />
    </div>
    <div v-show="custom" class="picker__custom">
      <label v-for="s in sliders" :key="s.key" class="picker__slider">
        <span class="picker__slider-label">{{ s.text }}<span class="picker__slider-value">{{ hsl[s.key] }}{{ s.unit }}</span></span>
        <input type="range" min="0" :max="s.max" step="1" :value="hsl[s.key]" :aria-label="s.text" :data-slider="s.key" class="picker__range" :class="`picker__range--${s.key}`" @input="slide(s.key, $event)">
      </label>
      <v-text-field :model-value="hexText" label="Hex code" maxlength="7" spellcheck="false" autocomplete="off" placeholder="#8b5cf6" :error="hexBad" :error-messages="hexBad ? 'Type a code like #8b5cf6' : []" hint="Type a code like #8b5cf6, or drag the sliders." persistent-hint data-test="color-hex-input" @update:model-value="typeHex" @blur="leaveHex" />
    </div>
  </div>
</template>

<style scoped>
.picker {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-3);
  min-width: 0;
}
.picker__current {
  display: flex;
  align-items: center;
  gap: var(--ll-space-3);
}
.picker__preview {
  width: 40px;
  height: 40px;
  border-radius: var(--ll-radius-md);
  flex: none;
  background: v-bind(hex);
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.picker__text {
  display: flex;
  flex-direction: column;
}
.picker__name {
  font-weight: 600;
}
.picker__hex {
  font-family: monospace;
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.picker__custom-btn {
  align-self: flex-start;
  min-height: var(--ll-touch-target);
}
.picker__rainbow {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  margin-right: var(--ll-space-2);
  background: conic-gradient(#ef4444, #eab308, #22c55e, #06b6d4, #3b82f6, #a855f7, #ef4444);
}
.picker__swatches {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ll-space-3);
  padding: var(--ll-space-1);
}
.picker__custom {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-3);
}
.picker__slider {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-1);
}
.picker__slider-label {
  display: flex;
  justify-content: space-between;
  font-size: var(--ll-text-sm);
}
.picker__slider-value {
  color: rgb(var(--v-theme-on-surface-variant));
}
.picker__range {
  width: 100%;
  height: 28px;
  appearance: none;
  background: transparent;
  cursor: pointer;
}
.picker__range::-webkit-slider-runnable-track {
  height: 12px;
  border-radius: 6px;
  background: var(--track);
}
.picker__range::-moz-range-track {
  height: 12px;
  border-radius: 6px;
  background: var(--track);
}
.picker__range--h {
  --track: linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00);
}
.picker__range--s {
  --track: v-bind(satTrack);
}
.picker__range--l {
  --track: v-bind(lightTrack);
}
.picker__range::-webkit-slider-thumb {
  appearance: none;
  width: 20px;
  height: 20px;
  margin-top: -4px;
  border-radius: 50%;
  background: rgb(var(--v-theme-surface));
  border: 2px solid rgb(var(--v-theme-on-surface));
}
.picker__range::-moz-range-thumb {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: rgb(var(--v-theme-surface));
  border: 2px solid rgb(var(--v-theme-on-surface));
}
.picker__range:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}
</style>
