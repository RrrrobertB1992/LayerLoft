<!--
  Add models to a collection, or take them out, as today's window does: every model in
  the library (up to 500) with a tick for those in the collection, a search, and a
  button that ticks or unticks every model shown. Save adds the newly ticked models and
  takes out the unticked ones; models taken out stay in the library.
-->
<script setup>
import { computed, ref, watch } from 'vue';
import { mdiMagnify } from '@mdi/js';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import { loadSession } from '../../session.js';
import ModelDialog from '../model/ModelDialog.vue';

const props = defineProps({ modelValue: Boolean, collection: { type: Object, required: true } });
const emit = defineEmits(['update:modelValue', 'saved']);
const models = ref([]);
const picked = ref([]);
const search = ref('');
const loading = ref(false);
const saving = ref(false);
const error = ref('');
const before = computed(() => (props.collection.models || []).map(m => m.id));
const shown = computed(() => {
  const q = search.value.trim().toLowerCase();
  return models.value.filter(m => !q || `${m.name || ''} ${m.category_name || ''}`.toLowerCase().includes(q));
});

watch(() => props.modelValue, async open => {
  if (!open) return;
  error.value = '';
  search.value = '';
  picked.value = before.value.slice();
  loading.value = true;
  try {
    const answer = await api('/api/models?limit=500&sort=name');
    models.value = (answer && answer.models) || (Array.isArray(answer) ? answer : []);
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
});

// The search hides models, so only the ticks of those still shown change.
function tickShown() {
  const ids = shown.value.map(m => m.id);
  const all = ids.every(id => picked.value.includes(id));
  picked.value = all ? picked.value.filter(id => !ids.includes(id)) : [...new Set([...picked.value, ...ids])];
}

async function save() {
  saving.value = true;
  error.value = '';
  const id = Number(props.collection.id);
  const add = picked.value.filter(m => !before.value.includes(m));
  const out = before.value.filter(m => !picked.value.includes(m));
  try {
    if (add.length) await api(`/api/projects/${id}/models/bulk`, { method: 'POST', body: JSON.stringify({ model_ids: add }) });
    if (out.length) await api(`/api/projects/${id}/models/bulk-remove`, { method: 'POST', body: JSON.stringify({ model_ids: out }) });
    notify(`Collection updated (${add.length} added, ${out.length} taken out)`);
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
  <ModelDialog :model-value="props.modelValue" title="Add models" wide @update:model-value="emit('update:modelValue', $event)">
    <p class="pick__note">Ticked models are in this collection. Untick a model to take it out; it stays in your library.</p>
    <div class="pick__bar">
      <v-text-field v-model="search" :prepend-inner-icon="mdiMagnify" placeholder="Search models" hide-details density="compact" clearable class="pick__search" data-test="pick-search" />
      <v-btn variant="tonal" size="small" data-test="pick-all" @click="tickShown">Tick or untick all shown</v-btn>
    </div>
    <v-progress-linear v-if="loading" indeterminate color="primary" />
    <div v-else class="pick__list" data-test="pick-list">
      <v-checkbox v-for="m in shown" :key="m.id" v-model="picked" :value="m.id" hide-details density="compact" :data-test="`pick-${m.id}`">
        <template #label><span class="pick__name">{{ m.name }}</span><span v-if="m.category_name" class="pick__cat">{{ m.category_name }}</span></template>
      </v-checkbox>
      <p v-if="!shown.length" class="pick__none">{{ models.length ? 'No models match.' : 'Your library has no models yet.' }}</p>
    </div>
    <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>
    <template #actions>
      <v-btn variant="text" @click="emit('update:modelValue', false)">Cancel</v-btn>
      <v-btn color="primary" variant="flat" :loading="saving" data-test="pick-save" @click="save">Save</v-btn>
    </template>
  </ModelDialog>
</template>

<style scoped>
.pick__note {
  margin: 0;
  color: rgb(var(--v-theme-on-surface-variant));
}
.pick__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-2);
}
.pick__search {
  flex: 1 1 200px;
}
.pick__list {
  max-height: 360px;
  overflow-y: auto;
  border-radius: var(--ll-radius-md);
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  padding: var(--ll-space-1) var(--ll-space-2);
}
.pick__name {
  overflow-wrap: anywhere;
}
.pick__cat {
  margin-left: var(--ll-space-2);
  font-size: var(--ll-text-xs);
  color: rgb(var(--v-theme-on-surface-variant));
}
.pick__none {
  margin: var(--ll-space-3) 0;
  text-align: center;
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
