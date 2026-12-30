<!--
  The bar along the bottom of a Settings part with a form (as today's): whether there
  are unsaved changes, Discard changes and Save. It stays in view while you scroll.
-->
<script setup>
import { computed } from 'vue';
import { useDisplay } from 'vuetify';

const props = defineProps({
  dirty: { type: Boolean, default: false },
  saving: { type: Boolean, default: false },
  label: { type: String, default: 'Save' }
});
defineEmits(['save', 'discard']);
const { width } = useDisplay();
const phone = computed(() => width.value < 600);
</script>

<template>
  <div class="bar" :class="{ 'bar--dirty': props.dirty }" data-test="save-bar">
    <span class="bar__status" role="status" data-test="save-status">{{ props.dirty ? 'You have unsaved changes' : 'No unsaved changes' }}</span>
    <div class="bar__buttons">
      <v-btn variant="text" :disabled="!props.dirty || props.saving" class="bar__btn" data-test="save-discard" @click="$emit('discard')">{{ phone ? 'Discard' : 'Discard changes' }}</v-btn>
      <v-btn color="primary" variant="flat" :disabled="!props.dirty" :loading="props.saving" class="bar__btn" data-test="save-button" @click="$emit('save')">{{ phone ? 'Save' : props.label }}</v-btn>
    </div>
  </div>
</template>

<style scoped>
.bar {
  position: sticky;
  bottom: var(--ll-space-3);
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--ll-space-2);
  padding: var(--ll-space-2) var(--ll-space-3);
  border-radius: var(--ll-radius-lg);
  background: rgb(var(--v-theme-surface-bright, var(--v-theme-surface)));
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25);
}
.bar--dirty {
  border-color: rgb(var(--v-theme-primary));
}
.bar__status {
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.bar__buttons {
  display: flex;
  gap: var(--ll-space-2);
  margin-left: auto;
}
.bar__btn {
  min-height: var(--ll-touch-target);
}
@media (max-width: 599px) {
  /* Above the phone's tab bar. */
  .bar {
    bottom: calc(var(--ll-space-2) + 64px);
  }
}
</style>
