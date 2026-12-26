<!-- One color to draw the model in, in the 3D viewer's bar. "Original" shows the file's own colors. -->
<script setup>
const props = defineProps({
  color: { type: String, required: true },
  label: { type: String, required: true },
  picked: { type: Boolean, default: false }
});
defineEmits(['pick']);
</script>

<template>
  <button type="button" class="swatch" :class="{ 'swatch--picked': props.picked, 'swatch--original': props.color === 'original' }" :aria-label="props.label" :title="props.label" :aria-pressed="props.picked" @click="$emit('pick')" />
</template>

<style scoped>
.swatch {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  border: 2px solid transparent;
  background: v-bind('props.color');
  cursor: pointer;
  flex: none;
}
.swatch--original {
  background: conic-gradient(#ff0055, #ffaa00, #22cc88, #00d4ff, #8800ff, #ff0055);
}
.swatch--picked {
  border-color: rgb(var(--v-theme-on-surface));
  outline: 2px solid rgb(var(--v-theme-surface));
  outline-offset: -4px;
}
</style>
