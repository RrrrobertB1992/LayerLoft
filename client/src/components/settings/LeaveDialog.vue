<!-- Asks before leaving a Settings part with unsaved changes (as today's Settings). -->
<script setup>
import ModelDialog from '../model/ModelDialog.vue';

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  part: { type: String, required: true }
});
const emit = defineEmits(['stay', 'leave']);
</script>

<template>
  <ModelDialog :model-value="props.modelValue" title="Unsaved changes" @update:model-value="!$event && emit('stay')">
    <p>You have unsaved changes on {{ props.part }}. Leave without saving them?</p>
    <template #actions>
      <v-btn variant="text" data-test="leave-stay" @click="emit('stay')">Stay</v-btn>
      <v-btn color="error" variant="flat" data-test="leave-confirm" @click="emit('leave')">Leave without saving</v-btn>
    </template>
  </ModelDialog>
</template>
