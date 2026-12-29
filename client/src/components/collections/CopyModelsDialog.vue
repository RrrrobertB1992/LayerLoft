<!--
  Copy the models picked on a collection's page to other collections, as today's
  window does: the other collections you may change (not smart ones, which fill
  themselves), ticked ones get the models. The models stay where they are too.
-->
<script setup>
import { computed, ref, watch } from 'vue';
import { mdiLockOutline, mdiMagnify } from '@mdi/js';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import { canEditCollection, loadSession } from '../../session.js';
import { countOf } from '../../format.js';
import ModelDialog from '../model/ModelDialog.vue';

const props = defineProps({ modelValue: Boolean, ids: { type: Array, required: true }, from: { type: Number, required: true } });
const emit = defineEmits(['update:modelValue', 'saved']);
const list = ref([]);
const picked = ref([]);
const search = ref('');
const loading = ref(false);
const saving = ref(false);
const error = ref('');
const shown = computed(() => list.value.filter(p => p.name.toLowerCase().includes(search.value.trim().toLowerCase())));

watch(() => props.modelValue, async open => {
  if (!open) return;
  error.value = '';
  search.value = '';
  picked.value = [];
  loading.value = true;
  try {
    const all = await api('/api/projects');
    list.value = (all || []).filter(p => p.id !== props.from && canEditCollection(p) && !p.is_smart);
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
});

async function save() {
  if (!picked.value.length) { error.value = 'Tick a collection to copy them to.'; return; }
  saving.value = true;
  error.value = '';
  try {
    for (const id of picked.value) {
      await api(`/api/projects/${Number(id)}/models/bulk`, { method: 'POST', body: JSON.stringify({ model_ids: props.ids }) });
    }
    notify(`Copied ${countOf(props.ids.length, 'model')} to ${countOf(picked.value.length, 'collection')}`);
    loadSession();
    emit('update:modelValue', false);
    emit('saved');
  } catch (e) {
    error.value = e.message;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <ModelDialog :model-value="props.modelValue" title="Copy to collections" @update:model-value="emit('update:modelValue', $event)">
    <v-progress-linear v-if="loading" indeterminate color="primary" />
    <template v-else-if="list.length">
      <p class="copy__note">{{ countOf(props.ids.length, 'model') }} also go in the collections you tick.</p>
      <v-text-field v-model="search" :prepend-inner-icon="mdiMagnify" label="Find a collection" hide-details density="compact" clearable />
      <div class="copy__list" data-test="copy-list">
        <v-checkbox v-for="p in shown" :key="p.id" v-model="picked" :value="p.id" hide-details density="compact" :data-test="`copy-${p.id}`">
          <template #label><span>{{ p.name }}</span><v-chip v-if="p.visibility === 'private'" size="x-small" :prepend-icon="mdiLockOutline" class="copy__private">Private</v-chip></template>
        </v-checkbox>
      </div>
    </template>
    <p v-else class="copy__note">You have no other collections to copy them to.</p>
    <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>
    <template v-if="list.length" #actions>
      <v-btn variant="text" @click="emit('update:modelValue', false)">Cancel</v-btn>
      <v-btn color="primary" variant="flat" :loading="saving" data-test="copy-save" @click="save">Copy</v-btn>
    </template>
  </ModelDialog>
</template>

<style scoped>
.copy__note {
  margin: 0;
  color: rgb(var(--v-theme-on-surface-variant));
}
.copy__list {
  max-height: 320px;
  overflow-y: auto;
}
.copy__private {
  margin-left: var(--ll-space-2);
}
</style>
