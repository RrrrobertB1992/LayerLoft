<!--
  Import Folder (#67), with everything today's window has: a folder (or USB drive) on
  the server to copy models from, how far the import is, Stop, the last import, the
  sorting rules with Sort unsorted models, and copying models whose files are still
  outside LayerLoft's store into it. The folder is only read: nothing in it is
  changed, moved or deleted.
-->
<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { mdiFolderDownloadOutline } from '@mdi/js';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import { countOf } from '../../format.js';
import { loadSession } from '../../session.js';
import ModelDialog from '../model/ModelDialog.vue';

const props = defineProps({ modelValue: Boolean });
const emit = defineEmits(['update:modelValue', 'changed']);

const status = ref(null);
const rules = ref(null);
const adopt = ref(null);
const path = ref('');
const error = ref('');
const starting = ref(false);
const sorting = ref(false);
let importTimer = null;
let adoptTimer = null;

watch(() => props.modelValue, async open => {
  if (!open) return;
  error.value = '';
  const [st, r, a] = await Promise.all([
    api('/api/store/import-folder/status').catch(() => null),
    api('/api/store/sorting-rules').catch(() => null),
    api('/api/store/adopt-library/status').catch(() => null)
  ]);
  status.value = st;
  rules.value = r;
  adopt.value = a;
  path.value = (st && st.sourcePath) || path.value;
  if (st && st.running) watchImport();
  if (a && a.running) watchAdopt();
}, { immediate: true });
onBeforeUnmount(() => { clearInterval(importTimer); clearInterval(adoptTimer); });

const running = computed(() => Boolean(status.value && status.value.running));
const last = computed(() => (status.value && !status.value.running && status.value.finishedAt ? status.value : null));
const runningText = computed(() => {
  const st = status.value;
  if (!st || !st.running) return '';
  return `Importing: ${countOf(st.foldersScanned || 0, 'folder')} looked at, ${st.imported || 0} imported, ${st.duplicates || 0} already in the library, ${st.skipped || 0} skipped${st.current ? `. Now: ${st.current}` : ''}`;
});
const lastText = st => `${st.imported || 0} imported, ${st.duplicates || 0} already in the library${st.filesAdded ? ` (${countOf(st.filesAdded, 'new file')} added to them)` : ''}, ${st.skipped || 0} skipped, ${st.failed || 0} failed${st.cancelled ? ' (stopped)' : ''}`;

function watchImport() {
  clearInterval(importTimer);
  const poll = async () => {
    let st;
    try { st = await api('/api/store/import-folder/status'); } catch (e) { return; }
    status.value = st;
    if (st.running) return;
    clearInterval(importTimer);
    importTimer = null;
    if (st.error) notify(`The import stopped: ${st.error}`, 'error');
    else notify(`Import finished: ${lastText(st)}.`, st.failed ? 'error' : 'success');
    loadSession();
    emit('changed');
  };
  importTimer = setInterval(poll, 1500);
  poll();
}

async function start() {
  const p = path.value.trim();
  if (!p) { error.value = 'Type the folder\'s path on the server, like /media/usb/Models.'; return; }
  error.value = '';
  starting.value = true;
  try {
    await api('/api/store/import-folder', { method: 'POST', body: JSON.stringify({ path: p }) });
    notify('Import started. The folder is only read.');
    status.value = { ...(status.value || {}), running: true, sourcePath: p, foldersScanned: 0, imported: 0, duplicates: 0, skipped: 0 };
    watchImport();
  } catch (e) {
    if (e.status === 409) { notify('An import is already running. Showing how far it is.', 'info'); watchImport(); } else error.value = e.message;
  } finally {
    starting.value = false;
  }
}
async function stop() {
  try {
    await api('/api/store/import-folder/cancel', { method: 'POST' });
    notify('The import stops after the model it is on.', 'info');
  } catch (e) { notify(e.message, 'error'); }
}

async function sortUnsorted() {
  sorting.value = true;
  try {
    const r = await api('/api/store/sort-unsorted', { method: 'POST' });
    if (r.rules) rules.value = r.rules;
    notify(`Sorted ${r.sorted} of ${countOf(r.checked, 'unsorted model')}. ${r.stillUnsorted} still unsorted.`);
    loadSession();
    emit('changed');
  } catch (e) {
    notify(`Sorting failed: ${e.message}`, 'error');
  } finally {
    sorting.value = false;
  }
}

function watchAdopt() {
  clearInterval(adoptTimer);
  const tick = async () => {
    let st;
    try { st = await api('/api/store/adopt-library/status'); } catch (e) { return; }
    adopt.value = st;
    if (st.running) return;
    clearInterval(adoptTimer);
    adoptTimer = null;
    if (st.finishedAt) {
      notify(`Copied ${countOf(st.stored || 0, 'model')} into the store. ${(st.skipped || 0) + (st.duplicates || 0) + (st.failed || 0)} left where they are.`);
      loadSession();
      emit('changed');
    }
  };
  adoptTimer = setInterval(tick, 1500);
  tick();
}
async function copyIntoStore() {
  try {
    await api('/api/store/adopt-library', { method: 'POST' });
    adopt.value = { ...(adopt.value || {}), running: true, done: 0 };
    watchAdopt();
  } catch (e) {
    if (e.status === 409) watchAdopt();
    else notify(`Copying couldn't start: ${e.message}`, 'error');
  }
}
</script>

<template>
  <ModelDialog :model-value="props.modelValue" title="Import Folder" wide @update:model-value="emit('update:modelValue', $event)">
    <p class="imp__text">LayerLoft copies every model it finds into its own library, so the folder or USB drive can be unplugged afterwards. The folder is only read, never changed. Models that were imported before are skipped.</p>
    <v-form class="imp__form" @submit.prevent="start">
      <v-text-field v-model="path" label="The folder's path on the server" placeholder="/media/usb/Models or E:\Models" :disabled="running" :prepend-inner-icon="mdiFolderDownloadOutline" hide-details="auto" data-test="import-path" />
      <v-alert v-if="error" type="error" variant="tonal" density="compact" data-test="import-error">{{ error }}</v-alert>
      <div v-if="running" class="imp__running" data-test="import-progress">
        <v-progress-linear indeterminate color="primary" />
        <span class="imp__text">{{ runningText }}</span>
      </div>
      <p v-else-if="last" class="imp__text" data-test="import-last">
        <template v-if="last.sourcePath">Last import from <code class="imp__path">{{ last.sourcePath }}</code>: </template><template v-else>Last import: </template>{{ lastText(last) }}{{ last.error ? `. ${last.error}` : '' }}.
      </p>
    </v-form>

    <div class="imp__part" data-test="import-rules">
      <h3 class="imp__heading">Sorting</h3>
      <p v-if="!rules" class="imp__text">New models are sorted into categories and tags by keyword rules.</p>
      <template v-else>
        <p class="imp__text">New models are sorted by {{ countOf(rules.rules || 0, 'category rule') }} and {{ countOf(rules.tagRules || 0, 'tag rule') }} from <code class="imp__path">{{ rules.path }}</code>. Models no rule matches go to "{{ rules.unsortedCategory || 'Unsorted' }}". Change that file, then sort the unsorted models again.</p>
        <v-alert v-if="rules.error" type="warning" variant="tonal" density="compact">The rules file has a problem, so the built-in rules are used: {{ rules.error }}</v-alert>
      </template>
      <div><v-btn variant="tonal" :loading="sorting" :disabled="running" data-test="import-sort" @click="sortUnsorted">Sort unsorted models</v-btn></div>
    </div>

    <div v-if="adopt" class="imp__part" data-test="import-adopt">
      <h3 class="imp__heading">LayerLoft's store</h3>
      <template v-if="adopt.running">
        <v-progress-linear :model-value="adopt.total ? (adopt.done / adopt.total) * 100 : 0" color="primary" />
        <p class="imp__text">Copying models into the store: {{ adopt.done || 0 }} of {{ adopt.total || 0 }}{{ adopt.current ? ` (${adopt.current})` : '' }}.</p>
      </template>
      <p v-else-if="!adopt.remaining" class="imp__text" data-test="import-adopt-done">Every model is in LayerLoft's own store.</p>
      <template v-else>
        <p class="imp__text">{{ countOf(adopt.remaining, 'model') }} still {{ adopt.remaining === 1 ? 'has its' : 'have their' }} files outside the store (in the old library folder or in uploads). Copying puts them in the store and sorts them; their tags, collections and print history stay. The old files are not changed or deleted.</p>
        <div><v-btn variant="tonal" data-test="import-adopt-start" @click="copyIntoStore">Copy into the store</v-btn></div>
      </template>
      <p v-if="!adopt.running && adopt.finishedAt" class="imp__text">Last copy: {{ adopt.stored || 0 }} copied, {{ adopt.duplicates || 0 }} already in the store, {{ adopt.skipped || 0 }} skipped, {{ adopt.failed || 0 }} failed.</p>
      <details v-if="(adopt.problems || []).length" class="imp__text">
        <summary>{{ countOf(adopt.problems.length, 'model') }} left where {{ adopt.problems.length === 1 ? 'it is' : 'they are' }}</summary>
        <ul><li v-for="(p, i) in adopt.problems" :key="i">{{ p.name }}: {{ p.reason }}</li></ul>
      </details>
    </div>

    <template #actions>
      <v-btn variant="text" data-test="import-close" @click="emit('update:modelValue', false)">Close</v-btn>
      <v-btn v-if="running" color="error" variant="outlined" data-test="import-stop" @click="stop">Stop import</v-btn>
      <v-btn color="primary" variant="flat" :loading="starting" :disabled="running" data-test="import-start" @click="start">Import</v-btn>
    </template>
  </ModelDialog>
</template>

<style scoped>
.imp__form,
.imp__part,
.imp__running {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
}
.imp__part {
  padding-top: var(--ll-space-3);
  border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.imp__heading {
  margin: 0;
  font-size: var(--ll-text-md);
  font-weight: 600;
}
.imp__text {
  margin: 0;
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.imp__path {
  overflow-wrap: anywhere;
  color: rgb(var(--v-theme-on-surface));
}
</style>
