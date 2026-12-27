<!-- The frame of one part of Settings: its title and what it is for, and on a phone a way back to the list of parts. -->
<script setup>
import { computed } from 'vue';
import { useDisplay } from 'vuetify';
import { mdiArrowLeft } from '@mdi/js';

const { width } = useDisplay();
const phone = computed(() => width.value < 600);

const props = defineProps({
  title: { type: String, required: true },
  text: { type: String, default: '' }
});
</script>

<template>
  <div class="section">
    <v-btn v-if="phone" variant="text" to="/settings" :prepend-icon="mdiArrowLeft" class="section__back">All settings</v-btn>
    <h2 class="section__title">{{ props.title }}</h2>
    <p v-if="props.text" class="section__text">{{ props.text }}</p>
    <slot />
  </div>
</template>

<style scoped>
.section {
  max-width: 760px;
  min-width: 0;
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
  font-size: 22px;
  font-weight: 700;
}
.section__text {
  margin: 0;
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
