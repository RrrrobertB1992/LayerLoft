<!-- What a page shows until it is rebuilt (issue #67): its name and a link to today's version. -->
<script setup>
import { mdiOpenInNew } from '@mdi/js';

const props = defineProps({
  title: { type: String, required: true },
  oldPage: { type: String, required: true }
});
</script>

<template>
  <div class="coming-soon">
    <h1 class="coming-soon__title">{{ props.title }}</h1>
    <p class="coming-soon__text">This page is being rebuilt for LayerLoft 5.0. Today's version still works.</p>
    <v-btn color="primary" :href="props.oldPage" :append-icon="mdiOpenInNew" class="coming-soon__button">Open today's {{ props.title }}</v-btn>
  </div>
</template>

<style scoped>
.coming-soon {
  max-width: 760px;
  margin: 0 auto;
  padding: var(--ll-space-6) var(--ll-space-4);
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-3);
}
.coming-soon__title {
  margin: 0;
  font-size: var(--ll-text-xl);
}
.coming-soon__text {
  margin: 0;
  color: rgb(var(--v-theme-on-surface-variant));
}
.coming-soon__button {
  align-self: flex-start;
  min-height: var(--ll-touch-target);
}
</style>
