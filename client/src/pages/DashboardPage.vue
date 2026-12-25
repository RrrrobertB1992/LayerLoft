<!-- The Dashboard. Until it is rebuilt (issue #67), it says what the new LayerLoft will bring. -->
<script setup>
import { mdiCheckCircleOutline } from '@mdi/js';

const steps = [
  'The base: Vue, Vuetify and LayerLoft\u2019s themes',
  'The menu: sidebar, tablet rail and phone tab bar',
  'Each person\u2019s own printers, keys and look',
  'Models and Folders, the model page and viewer, Collections, Dashboard and Settings'
];
</script>

<template>
  <div class="home">
    <h1 class="home__title">The new LayerLoft</h1>
    <p class="home__text">This is where LayerLoft 5.0 is being built, one page at a time. Everything you use today is still at the address without /next.</p>
    <v-card class="home__card" variant="flat" border>
      <v-card-title>Coming in 5.0</v-card-title>
      <v-list density="comfortable" bg-color="transparent">
        <v-list-item v-for="step in steps" :key="step" :title="step" :prepend-icon="mdiCheckCircleOutline" />
      </v-list>
    </v-card>
    <v-btn color="primary" href="/" class="home__button">Open today's LayerLoft</v-btn>
  </div>
</template>

<style scoped>
.home {
  max-width: 760px;
  margin: 0 auto;
  padding: var(--ll-space-6) var(--ll-space-4);
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-4);
}
.home__title {
  margin: 0;
  font-size: var(--ll-text-xl);
}
.home__text {
  margin: 0;
  color: rgb(var(--v-theme-on-surface-variant));
}
.home__button {
  align-self: flex-start;
  min-height: var(--ll-touch-target);
}
</style>
