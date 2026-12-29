<!--
  Which of your collections this model is in (PUT /api/models/:id/projects). Only the
  collections you may change are listed; the model stays in any others. Smart
  collections fill themselves from their rules, so they aren't listed.
-->
<script setup>
import { computed, ref, watch } from 'vue';
import { mdiLockOutline, mdiMagnify } from '@mdi/js';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import { canEditCollection, loadSession } from '../../session.js';
import ModelDialog from './ModelDialog.vue';

const props = defineProps({ modelValue: Boolean, model: { type: Object, required: true } });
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
  loading.value = true;
  error.value = '';
  search.value = '';
  try {
    const all = await api('/api/projects');
    list.value = (all || []).filter(p => canEditCollection(p) && !p.is_smart);
    picked.value = (props.model.projects || []).map(p => p.id);
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
});

async function save() {
  saving.value = true;
  error.value = '';
  try {
    // The server leaves the collections this account can't change as they are.
    await api(`/api/models/${Number(props.model.id)}/projects`, { method: 'PUT', body: JSON.stringify({ project_ids: picked.value }) });
    notify('Collections updated');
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
  <ModelDialog :model-value="props.modelValue" title="Collections" @update:model-value="emit('update:modelValue', $event)">
    <v-progress-linear v-if="loading" indeterminate color="primary" />
    <template v-else-if="list.length">
      <v-text-field v-model="search" :prepend-inner-icon="mdiMagnify" label="Find a collection" hide-details density="compact" clearable />
      <div class="collections" data-test="collections-list">
        <v-checkbox v-for="p in shown" :key="p.id" v-model="picked" :value="p.id" hide-details density="compact" :data-test="`collection-${p.id}`">
          <template #label><span class="collections__name">{{ p.name }}</span><v-chip v-if="p.visibility === 'private'" size="x-small" :prepend-icon="mdiLockOutline" class="collections__private">Private</v-chip></template>
        </v-checkbox>
      </div>
    </template>
    <div v-else class="collections__none">
      <p>You have no collections to add it to yet.</p>
      <v-btn v-if="!error" variant="tonal" :to="{ path: '/collections', query: { new: '1' } }" @click="emit('update:modelValue', false)">Make a collection</v-btn>
    </div>
    <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>
    <template v-if="list.length" #actions>
      <v-btn variant="text" @click="emit('update:modelValue', false)">Cancel</v-btn>
      <v-btn color="primary" variant="flat" :loading="saving" data-test="collections-save" @click="save">Save</v-btn>
    </template>
  </ModelDialog>
</template>

<style scoped>
.collections {
  max-height: 50vh;
  overflow-y: auto;
}
.collections__name {
  overflow-wrap: anywhere;
}
.collections__private {
  margin-left: var(--ll-space-2);
}
.collections__none {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--ll-space-2);
}
</style>
