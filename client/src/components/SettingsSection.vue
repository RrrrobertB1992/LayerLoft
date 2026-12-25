<!-- The frame of one part of Settings: a way back to Settings, its title and what it is for. -->
<script setup>
import { mdiArrowLeft } from '@mdi/js';

const props = defineProps({
  title: { type: String, required: true },
  text: { type: String, default: '' }
});
</script>

<template>
  <div class="section">
    <v-btn variant="text" to="/settings" :prepend-icon="mdiArrowLeft" class="section__back">Settings</v-btn>
    <h1 class="section__title">{{ props.title }}</h1>
    <p v-if="props.text" class="section__text">{{ props.text }}</p>
    <slot />
  </div>
</template>

<style scoped>
.section {
  max-width: 760px;
  margin: 0 auto;
  padding: var(--ll-space-4) var(--ll-space-4) var(--ll-space-7);
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-4);
}
.section__back {
  align-self: flex-start;
  min-height: var(--ll-touch-target);
  margin-left: calc(-1 * var(--ll-space-3));
}
.section__title {
  margin: 0;
  font-size: var(--ll-text-xl);
}
.section__text {
  margin: 0;
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
