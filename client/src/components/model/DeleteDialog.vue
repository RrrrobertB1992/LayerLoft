<!--
  Delete a model or one of its files from LayerLoft. LayerLoft's own copies in its
  store go too only when that box is ticked. Files outside the store, like the
  originals imported from a folder, are never deleted.
-->
<script setup>
import { ref, watch } from 'vue';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import ModelDialog from './ModelDialog.vue';

const props = defineProps({
  modelValue: Boolean,
  kind: { type: String, default: 'model' }, // 'model' or 'file'
  id: { type: Number, default: null },
  name: { type: String, default: '' }
});
const emit = defineEmits(['update:modelValue', 'deleted']);
const store = ref(false);
const busy = ref(false);
const error = ref('');
watch(() => props.modelValue, open => { if (open) { store.value = false; error.value = ''; } });

async function remove() {
  busy.value = true;
  error.value = '';
  try {
    const url = props.kind === 'model' ? `/api/models/${Number(props.id)}` : `/api/files/${Number(props.id)}`;
    await api(`${url}?deleteDisk=${store.value ? 'true' : 'false'}`, { method: 'DELETE' });
    notify(props.kind === 'model' ? 'Model deleted' : 'File deleted');
    emit('update:modelValue', false);
    emit('deleted');
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <ModelDialog :model-value="props.modelValue" :title="props.kind === 'model' ? 'Delete Model' : 'Delete File'" @update:model-value="emit('update:modelValue', $event)">
    <p v-if="props.kind === 'model'">Delete <strong>{{ props.name }}</strong>? Its files and print history go from LayerLoft too.</p>
    <p v-else>Delete <strong>{{ props.name }}</strong> from LayerLoft?</p>
    <v-checkbox v-model="store" hide-details data-test="delete-store" :label="props.kind === 'model' ? 'Also delete LayerLoft\'s copies in the store' : 'Also delete LayerLoft\'s copy in the store'" />
    <p class="delete__note">Files outside the store, like the originals you imported from, are never deleted.</p>
    <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>
    <template #actions>
      <v-btn variant="text" @click="emit('update:modelValue', false)">Cancel</v-btn>
      <v-btn color="error" variant="flat" :loading="busy" data-test="delete-confirm" @click="remove">{{ props.kind === 'model' ? 'Delete model' : 'Delete file' }}</v-btn>
    </template>
  </ModelDialog>
</template>

<style scoped>
.delete__note {
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
