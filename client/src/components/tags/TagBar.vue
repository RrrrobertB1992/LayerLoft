<!-- How many models have a tag, as a short bar against the most used tag (the Tags page). -->
<script setup>
import { computed } from 'vue';

const props = defineProps({ part: { type: Number, default: 0 } });
const width = computed(() => `${Math.round(Math.min(1, Math.max(0, props.part)) * 100)}%`);
</script>

<template>
  <span class="bar" aria-hidden="true"><span class="bar__fill" /></span>
</template>

<style scoped>
.bar {
  display: block;
  height: 4px;
  border-radius: 2px;
  background: rgba(var(--v-theme-on-surface), 0.08);
}
.bar__fill {
  display: block;
  height: 4px;
  border-radius: 2px;
  width: v-bind(width);
  background: rgb(var(--v-theme-primary));
}
</style>
