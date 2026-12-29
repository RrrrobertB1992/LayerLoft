<!-- The window every model-page form opens in, with its title and a close button. -->
<script setup>
import { mdiClose } from '@mdi/js';
import { useDisplay } from 'vuetify';

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  title: { type: String, required: true },
  wide: { type: Boolean, default: false },
  // A big window: 960 px wide, and the whole screen on a phone.
  large: { type: Boolean, default: false }
});
const { width } = useDisplay();
const emit = defineEmits(['update:modelValue']);
</script>

<template>
  <v-dialog :model-value="props.modelValue" :max-width="props.large ? 960 : props.wide ? 720 : 520" :fullscreen="props.large && width < 600" scrollable @update:model-value="emit('update:modelValue', $event)">
    <v-card class="dialog" :data-test="`dialog-${props.title.toLowerCase().replace(/[^a-z]+/g, '-')}`">
      <v-card-title class="dialog__title">
        <span>{{ props.title }}</span>
        <v-btn icon variant="text" size="small" aria-label="Close" @click="emit('update:modelValue', false)"><v-icon :icon="mdiClose" /></v-btn>
      </v-card-title>
      <v-card-text class="dialog__body"><slot /></v-card-text>
      <v-card-actions v-if="$slots.actions" class="dialog__actions"><slot name="actions" /></v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.dialog__title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--ll-space-2);
  white-space: normal;
}
.dialog__body {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-3);
}
.dialog__actions {
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: var(--ll-space-2);
  padding: var(--ll-space-3) var(--ll-space-4);
}
</style>
