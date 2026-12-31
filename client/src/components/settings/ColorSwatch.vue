<!-- One preset color in the color picker: a round button with a check mark when it is the chosen one. -->
<script setup>
import { computed } from 'vue';
import { mdiCheck } from '@mdi/js';
import { inkFor } from '../../color.js';

const props = defineProps({
  color: { type: String, required: true },
  label: { type: String, required: true },
  checked: { type: Boolean, default: false },
  focusable: { type: Boolean, default: false }
});
defineEmits(['pick']);
const ink = computed(() => inkFor(props.color));
</script>

<template>
  <button type="button" class="swatch" :class="{ 'swatch--on': props.checked }" role="radio" :aria-checked="String(props.checked)" :aria-label="props.label" :title="props.label" :tabindex="props.focusable ? 0 : -1" :data-color="props.color" @click="$emit('pick')">
    <v-icon :icon="mdiCheck" size="20" class="swatch__check" aria-hidden="true" />
  </button>
</template>

<style scoped>
.swatch {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  border: 0;
  padding: 0;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: v-bind('props.color');
  color: v-bind(ink);
  transition: box-shadow 0.15s;
}
.swatch:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: 3px;
}
.swatch--on {
  box-shadow: 0 0 0 3px rgb(var(--v-theme-surface)), 0 0 0 5px v-bind('props.color');
}
.swatch__check {
  opacity: 0;
}
.swatch--on .swatch__check {
  opacity: 1;
}
</style>
