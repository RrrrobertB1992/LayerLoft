<!-- One accent color to pick (Settings, Look). Its color comes from look.js, so the page itself holds no color. -->
<script setup>
import { mdiCheck } from '@mdi/js';

const props = defineProps({
  color: { type: String, required: true },
  label: { type: String, required: true },
  picked: { type: Boolean, default: false }
});
defineEmits(['pick']);
</script>

<template>
  <v-btn icon size="large" class="swatch" :aria-label="props.label" :aria-pressed="props.picked" @click="$emit('pick')">
    <v-icon v-if="props.picked" :icon="mdiCheck" />
  </v-btn>
</template>

<style scoped>
.swatch {
  background: v-bind('props.color');
  color: rgb(var(--v-theme-on-primary));
}
</style>
