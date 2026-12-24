<!--
  Holds one page. If the page breaks while it draws, or its file can't be loaded,
  this shows an error box where the page would be, and the rest of LayerLoft keeps
  working: the next page you open starts fresh.
-->
<script setup>
import { onErrorCaptured, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { pageLoadError } from '../router.js';

const route = useRoute();
const pageError = ref(null);

onErrorCaptured(error => {
  pageError.value = error;
  console.error('[LayerLoft] A page broke:', error);
  return false;
});

watch(() => route.fullPath, () => { pageError.value = null; });

const shown = () => pageError.value || (pageLoadError.value && pageLoadError.value.error);
const reload = () => window.location.reload();
</script>

<template>
  <div v-if="shown()" class="page-error" data-test="page-error">
    <v-alert type="error" variant="tonal" title="This page couldn't be shown">
      <p class="page-error__text">The rest of LayerLoft still works. Try opening the page again, or reload if LayerLoft was just updated.</p>
      <p class="page-error__detail">{{ String(shown().message || shown()) }}</p>
      <v-btn variant="flat" color="error" class="page-error__button" @click="reload">Reload</v-btn>
    </v-alert>
  </div>
  <slot v-else />
</template>

<style scoped>
.page-error {
  padding: var(--ll-space-5);
  max-width: 720px;
}
.page-error__text {
  margin: 0 0 var(--ll-space-2);
}
.page-error__detail {
  margin: 0 0 var(--ll-space-4);
  font-family: monospace;
  font-size: var(--ll-text-sm);
  opacity: 0.85;
  overflow-wrap: anywhere;
}
.page-error__button {
  min-height: var(--ll-touch-target);
}
</style>
