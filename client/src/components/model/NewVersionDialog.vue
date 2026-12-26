<!-- Start a new version of a model (POST /api/models/:id/versions), then open it. -->
<script setup>
import { ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import ModelDialog from './ModelDialog.vue';

const props = defineProps({ modelValue: Boolean, model: { type: Object, required: true } });
const emit = defineEmits(['update:modelValue']);
const router = useRouter();
const form = ref(null);
const name = ref('');
const description = ref('');
const saving = ref(false);
const error = ref('');
watch(() => props.modelValue, open => { if (open) { name.value = `${props.model.name} (v2)`; description.value = ''; error.value = ''; } });

async function save() {
  const { valid } = await form.value.validate();
  if (!valid) return;
  saving.value = true;
  error.value = '';
  try {
    const res = await api(`/api/models/${Number(props.model.id)}/versions`, { method: 'POST', body: JSON.stringify({ name: name.value.trim(), description: description.value }) });
    notify('Version made');
    emit('update:modelValue', false);
    router.push(`/models/${Number(res.id)}`);
  } catch (e) {
    error.value = e.message;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <ModelDialog :model-value="props.modelValue" title="New Version" @update:model-value="emit('update:modelValue', $event)">
    <v-form ref="form" @submit.prevent="save">
      <v-text-field v-model="name" label="Version name" :rules="[v => Boolean(v && v.trim()) || 'A version needs a name']" placeholder="e.g. My Model v2" data-test="version-name" />
      <v-textarea v-model="description" label="What changed (optional)" rows="3" auto-grow />
    </v-form>
    <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>
    <template #actions>
      <v-btn variant="text" @click="emit('update:modelValue', false)">Cancel</v-btn>
      <v-btn color="primary" variant="flat" :loading="saving" data-test="version-save" @click="save">Make version</v-btn>
    </template>
  </ModelDialog>
</template>
