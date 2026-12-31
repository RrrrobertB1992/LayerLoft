<!--
  The library check of the store (as today's, on System & Storage and the Models page's
  Check Library): Check now, and what the last check found. It only reports; nothing is
  deleted or changed. Models that are in the store but not in the library can be added
  back, one or all.
-->
<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import { dateTimeText } from '../../format.js';

const status = ref(null);
const error = ref('');
let timer = null;
let announce = false;

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const SHOW = 20;

async function read() {
  try {
    status.value = await api('/api/store/check');
    error.value = '';
  } catch (e) {
    error.value = e.message;
    return null;
  }
  return status.value;
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}
function watchCheck() {
  if (timer) return;
  timer = setInterval(async () => {
    const s = await read();
    if (!s || s.running) return;
    stop();
    if (!announce || !s.report) return;
    announce = false;
    const r = s.report;
    if (r.error) return notify(`The library check failed: ${r.error}`, 'error');
    const found = total(r);
    notify(found ? `The library check found ${plural(found, 'thing', 'things')} to look at.` : `Library check: all ${r.models} models are complete in the store.`, found ? 'error' : 'success');
  }, 1000);
}

onMounted(async () => {
  const s = await read();
  if (s && s.running) watchCheck();
});
onBeforeUnmount(stop);

async function check() {
  try {
    await api('/api/store/check', { method: 'POST' });
  } catch (e) {
    if (e.status !== 409) return notify(`The library check could not start: ${e.message}`, 'error');
  }
  notify('Checking the library…', 'info');
  announce = true;
  if (status.value) status.value = { ...status.value, running: true };
  watchCheck();
}

const total = r => {
  const c = (r && r.counts) || {};
  return (c.missingFiles || 0) + (c.modelsMissingFolder || 0) + (c.notInLibrary || 0) + (c.strayFiles || 0) + (c.unknownEntries || 0) + (c.brokenMeta || 0);
};
const report = computed(() => status.value && status.value.report);
const sections = computed(() => {
  const r = report.value;
  if (!r || r.error) return [];
  const c = r.counts || {};
  return [
    { key: 'missingFiles', title: 'Missing files', text: 'The library lists these files, but they are gone from the store. Restore them from a backup of the store folder.', count: c.missingFiles, items: (r.missingFiles || []).map(f => ({ model: f.modelId, label: f.modelName, after: `: ${f.file}` })) },
    { key: 'modelsMissingFolder', title: 'Models with no folder', text: 'The whole store folder of these models is gone. Restore it from a backup of the store folder.', count: c.modelsMissingFolder, items: (r.modelsMissingFolder || []).map(m => ({ model: m.modelId, label: m.name })) },
    { key: 'notInLibrary', title: 'In the store but not in the library', text: 'Usually models that were removed from LayerLoft but kept on disk, or ones the database lost. Add them back to show them in the library again.', count: c.notInLibrary, items: (r.notInLibrary || []).map(n => ({ hash: n.hash, label: `${n.name}${n.category ? ` (${n.category})` : ''}, ${plural(n.files, 'file', 'files')}` })) },
    { key: 'strayFiles', title: 'Files added by hand', text: "These files are inside a model's store folder, but the library doesn't list them, so LayerLoft ignores them. Add files with Upload on the model's page instead.", count: c.strayFiles, items: (r.strayFiles || []).map(f => ({ model: f.modelId, label: f.modelName, code: f.path })) },
    { key: 'unknownEntries', title: 'Other things in the store', text: 'These are not LayerLoft model folders, so LayerLoft ignores them.', count: c.unknownEntries, items: (r.unknownEntries || []).map(e => ({ code: e.path, after: e.reason ? ` (${e.reason})` : '' })) },
    { key: 'brokenMeta', title: 'Unreadable meta.json', text: 'LayerLoft cannot read these model descriptions, so a rebuild would skip them.', count: c.brokenMeta, items: (r.brokenMeta || []).map(e => ({ code: e.path, after: `: ${e.error}` })) }
  ].filter(s => s.count).map(s => ({ ...s, shown: s.items.slice(0, SHOW), more: s.count - Math.min(s.items.length, SHOW) }));
});
const addable = computed(() => (report.value && report.value.notInLibrary) || []);
const adding = ref(false);

async function addBack(hash) {
  const hashes = hash ? [hash] : addable.value.map(n => n.hash);
  if (!hashes.length) return;
  adding.value = true;
  try {
    const res = await api('/api/store/check/add-back', { method: 'POST', body: JSON.stringify({ hashes }) });
    const added = res.added.length;
    notify(added
      ? `Added ${plural(added, 'model', 'models')} back to the library.${res.skipped.length ? ` ${res.skipped.length} skipped.` : ''}`
      : `Nothing was added: ${res.skipped.map(s => s.reason).join(', ')}`, added ? 'success' : 'error');
    await read();
  } catch (e) {
    notify(`Adding back failed: ${e.message}`, 'error');
  } finally {
    adding.value = false;
  }
}

defineExpose({ check });
</script>

<template>
  <div class="check" data-test="library-check">
    <div class="check__head">
      <strong>Library check</strong>
      <v-btn variant="tonal" :loading="Boolean(status && status.running)" class="check__btn" data-test="library-check-now" @click="check">Check now</v-btn>
    </div>
    <p class="check__hint">Compares LayerLoft's library with the store: files that went missing, models that are in the store but not in the library, and files added to the store by hand. It only reports; nothing is deleted or changed.</p>
    <div class="check__result" data-test="library-check-result" aria-live="polite">
      <p v-if="error" class="check__hint">The last check couldn't be read: {{ error }}</p>
      <p v-else-if="!status" class="check__hint">Reading the last check…</p>
      <p v-else-if="status.running" class="check__hint">Checking the library…</p>
      <p v-else-if="!report" class="check__hint">No check has run since LayerLoft started. Press Check now to run one.</p>
      <p v-else-if="report.error" class="check__hint">The last check ({{ dateTimeText(report.finishedAt) }}) could not finish: {{ report.error }}</p>
      <template v-else>
        <p class="check__summary">Last check {{ dateTimeText(report.finishedAt) }}: {{ plural(report.models, 'model', 'models') }}, {{ plural(report.filesChecked, 'file', 'files') }}.</p>
        <p v-if="!sections.length" class="check__ok" data-test="library-check-ok">Every file in the library is in the store, and the store holds nothing else.</p>
        <div v-for="s in sections" :key="s.key" class="check__section" :data-test="`library-check-${s.key}`">
          <strong>{{ s.title }} ({{ s.count }})</strong>
          <span class="check__hint">{{ s.text }}</span>
          <ul class="check__list">
            <li v-for="(item, i) in s.shown" :key="i">
              <RouterLink v-if="item.model" :to="`/models/${Number(item.model)}`">{{ item.label }}</RouterLink>
              <span v-else-if="item.label">{{ item.label }}</span>
              <template v-if="item.code"><span v-if="item.model">: </span><code>{{ item.code }}</code></template>
              <span v-if="item.after">{{ item.after }}</span>
              <v-btn v-if="item.hash" variant="text" size="small" :loading="adding" data-test="library-check-add-back" @click="addBack(item.hash)">Add back</v-btn>
            </li>
            <li v-if="s.more > 0">and {{ s.more }} more</li>
          </ul>
          <v-btn v-if="s.key === 'notInLibrary' && addable.length > 1" variant="tonal" size="small" :loading="adding" class="check__all" data-test="library-check-add-all" @click="addBack()">Add all {{ addable.length }} back</v-btn>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.check {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
}
.check__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--ll-space-2);
}
.check__btn,
.check__all {
  min-height: var(--ll-touch-target);
}
.check__all {
  align-self: flex-start;
}
.check__hint {
  margin: 0;
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.check__result {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-3);
}
.check__summary {
  margin: 0;
}
.check__ok {
  margin: 0;
  color: rgb(var(--v-theme-success));
}
.check__section {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-1);
}
.check__list {
  margin: 0;
  padding-left: var(--ll-space-5);
  overflow-wrap: anywhere;
}
.check__list a {
  color: rgb(var(--v-theme-primary));
}
</style>
