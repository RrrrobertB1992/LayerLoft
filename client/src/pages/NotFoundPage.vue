<script setup>
import { useRoute } from 'vue-router';
const route = useRoute();
</script>

<template>
  <div class="not-found">
    <h1 class="not-found__title">Page not found</h1>
    <p class="not-found__text">There's no page at {{ route.fullPath }} yet.</p>
    <v-btn to="/" color="primary" class="not-found__button">Back to the start</v-btn>
  </div>
</template>

<style scoped>
.not-found {
  max-width: 760px;
  margin: 0 auto;
  padding: var(--ll-space-6) var(--ll-space-4);
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-3);
}
.not-found__title {
  margin: 0;
  font-size: var(--ll-text-xl);
}
.not-found__text {
  margin: 0;
}
.not-found__button {
  align-self: flex-start;
  min-height: var(--ll-touch-target);
}
</style>
