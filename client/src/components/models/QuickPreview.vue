<!--
  Quick 3D preview from a model's card, as today's Models page has it: the model's
  3D file in the viewer, in a window, without leaving the Models page. It shows the
  file the model's page would open first (a 3MF, then the preview file, then any
  other but an OBJ), and a link to the model's page.
-->
<script setup>
import { computed, defineAsyncComponent, ref, watch } from 'vue';
import { mdiOpenInNew } from '@mdi/js';
import { api } from '../../api.js';
import { canView } from '../../viewer/fileTypes.js';
import ModelDialog from '../model/ModelDialog.vue';

const ModelViewer = defineAsyncComponent(() => import('../viewer/ModelViewer.vue'));

const props = defineProps({ modelValue: Boolean, modelId: { type: Number, default: null }, name: { type: String, default: '' } });
const emit = defineEmits(['update:modelValue']);
const files = ref([]);
const shown = ref(null);
const loading = ref(false);
const error = ref('');
const viewable = computed(() => files.value.filter(canView));

watch(() => [props.modelValue, props.modelId], async ([open, id]) => {
  if (!open || !id) return;
  loading.value = true;
  error.value = '';
  files.value = [];
  shown.value = null;
  try {
    const m = await api(`/api/models/${Number(id)}`);
    files.value = m.files || [];
    const v = viewable.value;
    const pick = v.find(f => f.file_type === '3mf') || v.find(f => f.id === m.preview_file_id) || v.find(f => f.file_type !== 'obj') || v[0];
    shown.value = pick ? pick.id : null;
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <ModelDialog :model-value="props.modelValue" :title="props.name || 'Quick 3D preview'" wide @update:model-value="emit('update:modelValue', $event)">
    <div class="preview" data-test="quick-preview">
      <v-progress-circular v-if="loading" indeterminate color="primary" class="preview__wait" />
      <v-alert v-else-if="error" type="error" variant="tonal">{{ error }}</v-alert>
      <ModelViewer v-else-if="props.modelValue && shown" v-model:shown="shown" :files="viewable" :model-id="props.modelId" />
      <p v-else class="preview__none">This model has no 3D file to show.</p>
    </div>
    <template #actions>
      <v-btn variant="text" :to="`/models/${Number(props.modelId)}`" :append-icon="mdiOpenInNew" @click="emit('update:modelValue', false)">Open the model</v-btn>
      <v-btn variant="text" @click="emit('update:modelValue', false)">Close</v-btn>
    </template>
  </ModelDialog>
</template>

<style scoped>
.preview {
  height: min(60vh, 480px);
  display: flex;
  align-items: center;
  justify-content: center;
}
.preview__none {
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
