<!--
  One collection (issue #67), like the mockup, with everything today's collection page
  has: the way back to Collections, its name (with a lock when it is private and a mark
  when it is smart), its description, a smart collection's rules in one line (or why
  they no longer work), how many models, files and how much space it holds and which
  file types, Download ZIP, and a search through its models. Whoever may change it can
  add or take out models (not in a smart collection, which fills itself), edit it and
  delete it (its models stay in the library), and pick models to copy them to other
  collections or take them out of this one.
-->
<script setup>
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useDisplay } from 'vuetify';
import {
  mdiArrowLeft, mdiLockOutline, mdiLightningBolt, mdiDownload, mdiPlus, mdiPencilOutline, mdiDeleteOutline, mdiMagnify,
  mdiCheckboxMultipleMarkedOutline, mdiFolderMultipleOutline, mdiFolderRemoveOutline, mdiClose
} from '@mdi/js';
import { api } from '../api.js';
import { notify } from '../notice.js';
import { can, canEditCollection, loadSession, session, sessionReady } from '../session.js';
import { countOf, sizeText } from '../format.js';
import { loadRuleLists, rulesSummary } from '../smartRules.js';
import ModelCard from '../components/ModelCard.vue';
import ModelDialog from '../components/model/ModelDialog.vue';
import CollectionsDialog from '../components/model/CollectionsDialog.vue';
import QuickPreview from '../components/models/QuickPreview.vue';
import CollectionDialog from '../components/collections/CollectionDialog.vue';
import PickModelsDialog from '../components/collections/PickModelsDialog.vue';
import CopyModelsDialog from '../components/collections/CopyModelsDialog.vue';

const route = useRoute();
const router = useRouter();
const { width } = useDisplay();
const phone = computed(() => width.value < 600);

const collection = ref(null);
const loading = ref(true);
const error = ref('');
const search = ref('');
const lists = ref({ tags: [], categories: [], users: [], printers: [], allUsers: false });
const selecting = ref(false);
const selected = ref([]);

async function load() {
  loading.value = true;
  error.value = '';
  try {
    await sessionReady();
    collection.value = await api(`/api/projects/${Number(route.params.id)}`);
    const ids = new Set((collection.value.models || []).map(m => m.id));
    selected.value = selected.value.filter(id => ids.has(id));
    if (collection.value.is_smart && collection.value.smart_rules) lists.value = await loadRuleLists(api, session.user);
  } catch (e) {
    error.value = e.message;
    collection.value = null;
  } finally {
    loading.value = false;
  }
}
watch(() => route.params.id, () => { search.value = ''; selected.value = []; selecting.value = false; load(); }, { immediate: true });

const mayEdit = computed(() => Boolean(collection.value) && canEditCollection(collection.value));
const mayChangeModels = computed(() => mayEdit.value && !collection.value.is_smart);
const models = computed(() => (collection.value && collection.value.models) || []);
const shown = computed(() => {
  const q = search.value.trim().toLowerCase();
  return models.value.filter(m => !q || [m.name, m.description, m.category_name].some(v => String(v || '').toLowerCase().includes(q)));
});
const types = computed(() => ((collection.value && collection.value.file_types) || []).filter(t => t && t !== 'image'));
const summary = computed(() => {
  const c = collection.value;
  if (!c || !c.is_smart) return '';
  return c.smart_rules_error || rulesSummary(c.smart_rules, lists.value);
});

// The cards look as the Models page's do, from the person's look.
const look = computed(() => session.look || {});
const show = computed(() => ({ formats: look.value.card_format_badges !== false, fileCount: look.value.card_file_count !== false, printed: look.value.card_print_status !== false }));
const cardWidth = computed(() => ({ compact: '160px', comfortable: '220px', large: '300px' }[look.value.grid_size] || '220px'));
const mayCollect = computed(() => can('createCollections') || can('manageAllCollections'));

// Picking models: only on a collection you may change that isn't smart, as today's.
const isSelected = id => selected.value.includes(id);
let lastPicked = null;
function toggle(m, { shift } = {}) {
  const ids = shown.value.map(x => x.id);
  if (shift && lastPicked !== null && ids.includes(lastPicked)) {
    const [a, b] = [ids.indexOf(lastPicked), ids.indexOf(m.id)].sort((x, y) => x - y);
    selected.value = [...new Set([...selected.value, ...ids.slice(a, b + 1)])];
  } else {
    selected.value = isSelected(m.id) ? selected.value.filter(x => x !== m.id) : [...selected.value, m.id];
  }
  lastPicked = m.id;
}
function clearSelection() { selected.value = []; selecting.value = false; lastPicked = null; }
function selectAll() { selecting.value = true; selected.value = shown.value.map(m => m.id); }

const busy = ref(false);
const takeOut = ref({ open: false, ids: [] });
async function removeModels() {
  busy.value = true;
  const ids = takeOut.value.ids;
  try {
    const id = Number(collection.value.id);
    if (ids.length === 1) await api(`/api/projects/${id}/models/${Number(ids[0])}`, { method: 'DELETE' });
    else await api(`/api/projects/${id}/models/bulk-remove`, { method: 'POST', body: JSON.stringify({ model_ids: ids }) });
    notify(`Took ${countOf(ids.length, 'model')} out of the collection`);
    takeOut.value = { open: false, ids: [] };
    selected.value = selected.value.filter(x => !ids.includes(x));
    if (!selected.value.length) selecting.value = false;
    loadSession();
    await load();
  } catch (e) {
    notify(e.message, 'error');
  } finally {
    busy.value = false;
  }
}

const removing = ref(false);
async function removeCollection() {
  busy.value = true;
  try {
    await api(`/api/projects/${Number(collection.value.id)}`, { method: 'DELETE' });
    notify('Collection deleted');
    loadSession();
    router.push('/collections');
  } catch (e) {
    notify(e.message, 'error');
  } finally {
    busy.value = false;
  }
}

const editing = ref(false);
const picking = ref(false);
const copying = ref(false);
const preview = ref({ open: false, id: null, name: '' });
const collect = ref({ open: false, model: null });
</script>

<template>
  <div class="collection">
    <router-link to="/collections" class="collection__back" data-test="collection-back"><v-icon :icon="mdiArrowLeft" size="16" />Collections</router-link>

    <v-alert v-if="error" type="error" variant="tonal" data-test="collection-error">{{ error }}</v-alert>
    <v-progress-linear v-if="loading && !collection" indeterminate color="primary" />

    <template v-if="collection">
      <div class="collection__head">
        <div class="collection__intro">
          <h1 class="collection__title" data-test="collection-title">
            <v-icon v-if="collection.visibility === 'private'" :icon="mdiLockOutline" size="22" class="collection__lock" aria-label="Private" data-test="collection-private" />
            <span>{{ collection.name }}</span>
            <v-icon v-if="collection.is_smart" :icon="mdiLightningBolt" size="22" class="collection__smart" aria-label="Smart collection" title="Smart collection: fills itself from its rules" />
          </h1>
          <p class="collection__desc">{{ collection.description || 'No description' }}</p>
          <p v-if="summary" class="collection__rules" :class="{ 'collection__rules--error': collection.smart_rules_error }" data-test="collection-rules"><v-icon :icon="mdiLightningBolt" size="14" />{{ summary }}</p>
        </div>
        <div class="collection__actions">
          <v-btn v-if="models.length" variant="tonal" :prepend-icon="mdiDownload" :href="`/api/projects/${Number(collection.id)}/download`" title="Download every model's files as one .zip" data-test="collection-download">Download ZIP</v-btn>
          <v-btn v-if="mayChangeModels" color="primary" variant="flat" :prepend-icon="mdiPlus" data-test="collection-add" @click="picking = true">Add models</v-btn>
          <v-btn v-if="mayEdit" variant="tonal" :prepend-icon="mdiPencilOutline" data-test="collection-edit" @click="editing = true">Edit</v-btn>
          <v-btn v-if="mayEdit" variant="text" color="error" :prepend-icon="mdiDeleteOutline" data-test="collection-delete" @click="removing = true">Delete</v-btn>
        </div>
      </div>

      <div class="collection__stats" data-test="collection-stats">
        <span><strong>{{ countOf(models.length, 'model') }}</strong></span>
        <span><strong>{{ countOf(Number(collection.total_files) || 0, 'file') }}</strong></span>
        <span><strong>{{ sizeText(collection.total_size) }}</strong></span>
        <span v-if="types.length" class="collection__types"><span v-for="t in types" :key="t" class="collection__type">{{ t.toUpperCase() }}</span></span>
      </div>

      <div v-if="models.length" class="collection__bar">
        <v-text-field v-model="search" :prepend-inner-icon="mdiMagnify" placeholder="Search this collection" hide-details density="comfortable" clearable class="collection__search" data-test="collection-search" @click:clear="search = ''" />
        <template v-if="mayChangeModels">
          <v-btn v-if="!selecting && !selected.length" variant="text" size="small" :prepend-icon="mdiCheckboxMultipleMarkedOutline" data-test="collection-select" @click="selecting = true">Select</v-btn>
          <template v-else>
            <v-btn variant="text" size="small" data-test="collection-select-all" @click="selectAll">Select all</v-btn>
            <v-btn variant="text" size="small" data-test="collection-select-done" @click="clearSelection">Done</v-btn>
            <span class="collection__hint">{{ phone ? 'Tap models to pick them.' : 'Click models to pick them; Shift picks a run.' }}</span>
          </template>
        </template>
      </div>

      <div v-if="!shown.length" class="collection__empty" data-test="collection-empty">
        <strong>{{ models.length ? 'No models in this collection match your search' : collection.is_smart ? 'No models match the rules of this smart collection yet' : 'No models in this collection yet' }}</strong>
        <v-btn v-if="!models.length && mayChangeModels" variant="tonal" :prepend-icon="mdiPlus" @click="picking = true">Add models</v-btn>
      </div>

      <div class="collection__grid" data-test="collection-grid">
        <ModelCard
          v-for="m in shown" :key="m.id" :model="m" :show="show"
          :selectable="mayChangeModels" :selecting="selecting || selected.length > 0" :selected="isSelected(m.id)"
          :can-collect="mayCollect" :logged-in="Boolean(session.user)" :removable="mayChangeModels"
          @toggle="e => toggle(m, e)" @preview="preview = { open: true, id: m.id, name: m.name }" @collections="collect = { open: true, model: m }"
          @filter="f => router.push({ path: '/models', query: f })" @remove="takeOut = { open: true, ids: [m.id] }"
        />
      </div>

      <div v-if="selected.length" class="collection__bulk" role="toolbar" aria-label="Selected models" data-test="collection-bulk">
        <span class="collection__bulk-count">{{ countOf(selected.length, 'model') }}</span>
        <v-btn variant="text" :prepend-icon="mdiFolderMultipleOutline" data-test="collection-copy" @click="copying = true">Copy to collections</v-btn>
        <v-btn variant="text" color="error" :prepend-icon="mdiFolderRemoveOutline" title="The models stay in your library" data-test="collection-remove" @click="takeOut = { open: true, ids: selected.slice() }">Remove from collection</v-btn>
        <v-btn icon variant="text" size="small" aria-label="Clear the selection" data-test="collection-clear" @click="clearSelection"><v-icon :icon="mdiClose" /></v-btn>
      </div>

      <CollectionDialog v-model="editing" :collection="collection" @saved="load" />
      <PickModelsDialog v-model="picking" :collection="collection" @saved="load" />
      <CopyModelsDialog v-model="copying" :ids="selected" :from="Number(collection.id)" @saved="clearSelection" />
      <QuickPreview v-model="preview.open" :model-id="preview.id" :name="preview.name" />
      <CollectionsDialog v-if="collect.model" v-model="collect.open" :model="collect.model" @saved="load" />
      <ModelDialog v-model="takeOut.open" title="Remove from collection">
        <p>Take {{ countOf(takeOut.ids.length, 'model') }} out of {{ collection.name }}? {{ takeOut.ids.length === 1 ? 'It stays' : 'They stay' }} in your library.</p>
        <template #actions>
          <v-btn variant="text" @click="takeOut.open = false">Cancel</v-btn>
          <v-btn color="error" variant="flat" :loading="busy" data-test="collection-remove-yes" @click="removeModels">Remove</v-btn>
        </template>
      </ModelDialog>
      <ModelDialog v-model="removing" title="Delete collection">
        <p>Delete {{ collection.name }}? Its models stay in your library.</p>
        <template #actions>
          <v-btn variant="text" @click="removing = false">Cancel</v-btn>
          <v-btn color="error" variant="flat" :loading="busy" data-test="collection-delete-yes" @click="removeCollection">Delete</v-btn>
        </template>
      </ModelDialog>
    </template>
  </div>
</template>

<style scoped>
.collection {
  max-width: var(--ll-page-max-width);
  margin: 0 auto;
  padding: var(--ll-space-5) var(--ll-space-6) var(--ll-space-7);
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-3);
}
.collection__back {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  align-self: flex-start;
  min-height: 32px;
  color: rgb(var(--v-theme-primary));
  text-decoration: none;
}
.collection__head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--ll-space-3);
}
.collection__intro {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-1);
  min-width: 0;
  flex: 1 1 320px;
}
.collection__title {
  margin: 0;
  display: flex;
  align-items: center;
  gap: var(--ll-space-2);
  font-size: 28px;
  font-weight: 700;
  letter-spacing: -0.02em;
  overflow-wrap: anywhere;
}
.collection__lock {
  color: rgb(var(--v-theme-secondary));
}
.collection__smart {
  color: rgb(var(--v-theme-warning));
}
.collection__desc {
  margin: 0;
  color: rgb(var(--v-theme-on-surface-variant));
  white-space: pre-line;
}
.collection__rules {
  margin: 0;
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.collection__rules--error {
  color: rgb(var(--v-theme-error));
}
.collection__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ll-space-2);
}
.collection__stats {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-2) var(--ll-space-4);
  padding: var(--ll-space-2) var(--ll-space-3);
  border-radius: var(--ll-radius-md);
  background: rgb(var(--v-theme-surface));
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  font-size: var(--ll-text-sm);
}
.collection__types {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.collection__type {
  padding: 1px 6px;
  border-radius: var(--ll-radius-sm);
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  font-size: 11px;
  font-weight: 600;
}
.collection__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-2);
}
.collection__search {
  flex: 1 1 280px;
  max-width: 560px;
}
.collection__hint {
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.collection__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--ll-space-2);
  padding: var(--ll-space-7) 0;
  color: rgb(var(--v-theme-on-surface-variant));
  text-align: center;
}
.collection__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(v-bind(cardWidth), 1fr));
  gap: var(--ll-space-4);
}
.collection__bulk {
  position: sticky;
  bottom: var(--ll-space-3);
  z-index: 5;
  align-self: center;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: var(--ll-space-1);
  max-width: 100%;
  padding: var(--ll-space-1) var(--ll-space-2);
  border-radius: var(--ll-radius-lg);
  background: rgb(var(--v-theme-surface-bright));
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.45);
}
.collection__bulk-count {
  padding: 0 var(--ll-space-2);
  font-weight: 600;
}
@media (max-width: 599px) {
  .collection {
    padding: var(--ll-space-4) var(--ll-space-3) var(--ll-space-7);
  }
  .collection__grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--ll-space-2);
  }
}
</style>
