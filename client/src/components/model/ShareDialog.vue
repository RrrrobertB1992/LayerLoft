<!-- Make a public link to a model, for anyone, that can stop working after some days (POST /api/shares). -->
<script setup>
import { ref, watch } from 'vue';
import { mdiContentCopy } from '@mdi/js';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import ModelDialog from './ModelDialog.vue';

const props = defineProps({ modelValue: Boolean, modelId: { type: Number, required: true } });
const emit = defineEmits(['update:modelValue']);
const EXPIRY = [{ title: 'Never', value: '' }, { title: 'After 1 day', value: '1' }, { title: 'After 7 days', value: '7' }, { title: 'After 30 days', value: '30' }];
const expiry = ref('');
const link = ref('');
const busy = ref(false);
const error = ref('');
watch(() => props.modelValue, open => { if (open) { link.value = ''; error.value = ''; expiry.value = ''; } });

async function make() {
  busy.value = true;
  error.value = '';
  try {
    const { slug } = await api('/api/shares', { method: 'POST', body: JSON.stringify({ model_id: props.modelId, expires_days: expiry.value }) });
    link.value = `${window.location.origin}/#/share/${encodeURIComponent(slug)}`;
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}

async function copy() {
  try {
    await navigator.clipboard.writeText(link.value);
    notify('Link copied');
  } catch (e) {
    notify('Copy the link from the box above', 'info');
  }
}
</script>

<template>
  <ModelDialog :model-value="props.modelValue" title="Share Model" @update:model-value="emit('update:modelValue', $event)">
    <p>Make a public link to this model. Anyone with the link can see it and download its files, without logging in.</p>
    <v-select v-model="expiry" :items="EXPIRY" label="The link stops working" data-test="share-expiry" />
    <v-btn color="primary" variant="flat" :loading="busy" data-test="share-make" @click="make">Make link</v-btn>
    <div v-if="link" class="share__link">
      <v-text-field :model-value="link" label="Public link" readonly hide-details data-test="share-link" @focus="$event.target.select()" />
      <v-btn variant="tonal" :prepend-icon="mdiContentCopy" @click="copy">Copy</v-btn>
    </div>
    <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>
  </ModelDialog>
</template>

<style scoped>
.share__link {
  display: flex;
  gap: var(--ll-space-2);
  align-items: center;
}
</style>
