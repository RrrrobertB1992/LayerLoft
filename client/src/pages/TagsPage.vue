<!--
  The Tags page (#227, the owner's choices from the mockup): every tag with how many
  models have it and a few of their names, sorted by Most used or A to Z, with a search
  box and filters for tags on one model or on none, as a List or a Cloud. A tag opens
  the Models page with its models. Those who may manage tags can rename, merge and
  delete each one (on a phone, from its menu), and pick several to merge into one or
  delete together. Suggest tags asks the AI for tags for the models that have none.
-->
<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useDisplay } from 'vuetify';
import { useRoute, useRouter } from 'vue-router';
import { mdiMagnify, mdiTagOutline, mdiPencilOutline, mdiCallMerge, mdiDeleteOutline, mdiDotsVertical, mdiCreationOutline } from '@mdi/js';
import { api } from '../api.js';
import { notify } from '../notice.js';
import { can, session, sessionReady } from '../session.js';
import ModelDialog from '../components/model/ModelDialog.vue';
import TagCloudWord from '../components/tags/TagCloudWord.vue';
import TagBar from '../components/tags/TagBar.vue';

const route = useRoute();
const router = useRouter();
const { width } = useDisplay();
const phone = computed(() => width.value < 600);

const tags = ref([]);
const totalModels = ref(null);
const loaded = ref(false);
const loadError = ref('');
const aiOn = ref(false);
const admin = computed(() => can('manageTaxonomy'));
const mayEdit = computed(() => can('editAnyModel') || can('editOwnModels'));

async function fetchTags() {
  const list = await api('/api/tags/overview');
  tags.value = Array.isArray(list) ? list : [];
}
async function load() {
  loadError.value = '';
  try {
    await sessionReady();
    await fetchTags();
    api('/api/models?limit=1').then(r => { totalModels.value = r && r.totalItems != null ? Number(r.totalItems) : null; }).catch(() => {});
    if (session.user) api('/api/ai/status').then(s => { aiOn.value = Boolean(s && s.available); }).catch(() => {});
  } catch (e) {
    loadError.value = e.message;
  } finally {
    loaded.value = true;
  }
}
onMounted(load);

// ── What is shown, kept in the address so Back and a reload keep it ──
const SORTS = [{ id: 'count', title: 'Most used' }, { id: 'name', title: 'A to Z' }];
const FILTERS = [{ id: 'all', title: 'All' }, { id: 'one', title: 'On 1 model' }, { id: 'none', title: 'On no models' }];
const VIEWS = [{ id: 'list', title: 'List' }, { id: 'cloud', title: 'Cloud' }];
const pickOf = (value, list) => (list.some(x => x.id === value) ? value : list[0].id);
const sort = computed({ get: () => pickOf(route.query.sort, SORTS), set: v => setQuery({ sort: v === 'count' ? null : v }) });
const filter = computed({ get: () => pickOf(route.query.show, FILTERS), set: v => setQuery({ show: v === 'all' ? null : v }) });
const view = computed({ get: () => pickOf(route.query.view, VIEWS), set: v => setQuery({ view: v === 'list' ? null : v }) });
const search = ref(String(route.query.q || ''));
watch(search, v => setQuery({ q: v.trim() ? v : null }));
function setQuery(patch) {
  const q = { ...route.query, ...patch };
  for (const k of Object.keys(q)) if (q[k] === null || q[k] === undefined) delete q[k];
  router.replace({ query: q });
}

const countOf = t => Number(t.model_count) || 0;
const shown = computed(() => {
  const q = search.value.trim().toLowerCase();
  let list = tags.value.filter(t => !q || String(t.name).toLowerCase().includes(q));
  if (filter.value === 'one') list = list.filter(t => countOf(t) === 1);
  else if (filter.value === 'none') list = list.filter(t => countOf(t) === 0);
  return [...list].sort((a, b) => (sort.value === 'name'
    ? String(a.name).localeCompare(String(b.name), undefined, { sensitivity: 'base' })
    : countOf(b) - countOf(a) || String(a.name).localeCompare(String(b.name), undefined, { sensitivity: 'base' })));
});
const most = computed(() => Math.max(1, ...tags.value.map(countOf)));
const PAGE = 60;
const limit = ref(PAGE);
watch([search, filter, sort], () => { limit.value = PAGE; });
const visible = computed(() => shown.value.slice(0, limit.value));
const subtitle = computed(() => {
  const n = tags.value.length;
  const words = `${n} ${n === 1 ? 'tag' : 'tags'}`;
  return totalModels.value == null ? `${words}. Open a tag to see its models.` : `${words} on ${totalModels.value} ${totalModels.value === 1 ? 'model' : 'models'}. Open a tag to see its models.`;
});
const modelsLink = t => ({ path: '/models', query: { tag: String(t.id) } });
const seenOn = t => (t.models && t.models.length ? t.models.join(', ') : 'No models');

// ── Picking tags (for those who may manage them) ──
const picked = ref([]);
const pickedTags = computed(() => picked.value.map(id => tags.value.find(t => t.id === id)).filter(Boolean));
const together = ref(null);
watch(picked, async ids => {
  together.value = null;
  if (ids.length < 2) return;
  try {
    const r = await api(`/api/tags/together?ids=${ids.join(',')}`);
    if (picked.value.join(',') === ids.join(',')) together.value = Number(r.models) || 0;
  } catch (e) { /* the bar shows the count when it can */ }
});
const pickedText = computed(() => {
  const names = pickedTags.value.map(t => t.name);
  if (names.length < 2 || together.value == null) return '';
  const list = names.length === 2 ? `${names[0]} and ${names[1]}` : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `${list} are on ${together.value} ${together.value === 1 ? 'model' : 'models'} together`;
});
function togglePick(t, on) {
  picked.value = on ? [...new Set([...picked.value, t.id])] : picked.value.filter(id => id !== t.id);
}
const allVisiblePicked = computed(() => visible.value.length > 0 && visible.value.every(t => picked.value.includes(t.id)));
function pickAllVisible(on) {
  const ids = visible.value.map(t => t.id);
  picked.value = on ? [...new Set([...picked.value, ...ids])] : picked.value.filter(id => !ids.includes(id));
}
async function refresh() {
  await fetchTags().catch(() => {});
  picked.value = picked.value.filter(id => tags.value.some(t => t.id === id));
}

// ── Rename ──
const renaming = ref(null);
const newName = ref('');
const renameError = ref('');
const busy = ref(false);
function openRename(t) {
  renaming.value = t;
  newName.value = t.name;
  renameError.value = '';
}
async function rename() {
  const name = newName.value.trim();
  if (!name) return (renameError.value = 'Give the tag a name.');
  busy.value = true;
  renameError.value = '';
  try {
    await api(`/api/tags/${Number(renaming.value.id)}`, { method: 'PUT', body: JSON.stringify({ name }) });
    notify('Tag renamed');
    renaming.value = null;
    await refresh();
  } catch (e) {
    renameError.value = /already exists/i.test(e.message) ? `There is already a tag called "${name}".` : e.message;
  } finally {
    busy.value = false;
  }
}

// ── Merge: the picked tags, or one tag into another ──
const mergeOpen = ref(false);
const mergeIds = ref([]);
const mergeInto = ref(null);
const mergeName = ref('');
const mergeError = ref('');
const mergeTags = computed(() => mergeIds.value.map(id => tags.value.find(t => t.id === id)).filter(Boolean));
const intoItems = computed(() => (mergeIds.value.length > 1 ? mergeTags.value : tags.value).map(t => ({ title: `${t.name} (${countOf(t)})`, value: t.id })));
const mergeSingle = computed(() => mergeIds.value.length === 1);
function openMerge(ids) {
  mergeIds.value = [...ids];
  const list = ids.map(id => tags.value.find(t => t.id === id)).filter(Boolean);
  // The most used of the picked tags is kept, unless another is chosen.
  mergeInto.value = ids.length > 1 ? [...list].sort((a, b) => countOf(b) - countOf(a))[0].id : null;
  mergeName.value = '';
  mergeError.value = '';
  mergeOpen.value = true;
}
const mergeTarget = computed(() => tags.value.find(t => t.id === mergeInto.value));
async function merge() {
  if (!mergeTarget.value) return (mergeError.value = 'Pick the tag to keep.');
  const ids = [...new Set([...mergeIds.value, mergeInto.value])];
  if (ids.length < 2) return (mergeError.value = 'Pick another tag to merge it into.');
  busy.value = true;
  mergeError.value = '';
  try {
    const body = { ids, into: mergeInto.value };
    if (mergeName.value.trim()) body.name = mergeName.value.trim();
    const res = await api('/api/tags/merge', { method: 'POST', body: JSON.stringify(body) });
    notify(`Merged ${res.merged} ${res.merged === 1 ? 'tag' : 'tags'} into "${res.tag.name}"`);
    mergeOpen.value = false;
    picked.value = [];
    await refresh();
  } catch (e) {
    mergeError.value = e.message;
  } finally {
    busy.value = false;
  }
}

// ── Delete: one tag, or the picked ones ──
const deleteIds = ref([]);
const deleteTags = computed(() => deleteIds.value.map(id => tags.value.find(t => t.id === id)).filter(Boolean));
const deleteModels = computed(() => deleteTags.value.reduce((n, t) => n + countOf(t), 0));
async function remove() {
  busy.value = true;
  const list = deleteTags.value;
  let done = 0;
  try {
    for (const t of list) {
      await api(`/api/tags/${Number(t.id)}`, { method: 'DELETE' });
      done++;
    }
    notify(list.length === 1 ? `Tag "${list[0].name}" deleted` : `${done} tags deleted`);
    deleteIds.value = [];
  } catch (e) {
    notify(`${done ? `${done} deleted, then: ` : ''}${e.message}`, 'error');
  } finally {
    busy.value = false;
    picked.value = picked.value.filter(id => !list.some(t => t.id === id));
    await refresh();
  }
}

// ── Suggest tags, for the models that have none ──
const suggesting = ref(false);
async function suggest() {
  suggesting.value = true;
  try {
    const r = await api('/api/models?tag=none&limit=100&sort=updated');
    const ids = ((r && r.models) || []).map(m => m.id);
    if (!ids.length) {
      notify('Every model has tags already.', 'info');
      return;
    }
    // Suggest tags still opens on today's page (#67).
    window.location.href = `/#/models?do=suggest&ids=${ids.join(',')}`;
  } catch (e) {
    notify(e.message, 'error');
  } finally {
    suggesting.value = false;
  }
}
</script>

<template>
  <div class="tags">
    <div class="tags__top">
      <div class="tags__heading">
        <h1 class="tags__title">Tags</h1>
        <span class="tags__sub" data-test="tags-subtitle">{{ subtitle }}</span>
      </div>
      <v-btn v-if="aiOn && mayEdit" variant="outlined" :loading="suggesting" :prepend-icon="mdiCreationOutline" class="tags__suggest ll-caps" data-test="tags-suggest" @click="suggest">Suggest tags</v-btn>
    </div>

    <div class="tags__tools">
      <v-text-field v-model="search" type="search" :prepend-inner-icon="mdiMagnify" label="Find a tag" hide-details clearable density="comfortable" class="tags__search" data-test="tags-search" @click:clear="search = ''" />
      <v-btn-toggle v-model="sort" mandatory density="comfortable" variant="outlined" divided color="primary" aria-label="Sort" class="tags__toggle" data-test="tags-sort">
        <v-btn v-for="s in SORTS" :key="s.id" :value="s.id" :data-test="`tags-sort-${s.id}`">{{ s.title }}</v-btn>
      </v-btn-toggle>
      <v-chip-group v-model="filter" mandatory selected-class="text-primary" class="tags__filters" data-test="tags-filter">
        <v-chip v-for="f in FILTERS" :key="f.id" :value="f.id" variant="outlined" filter :data-test="`tags-filter-${f.id}`">{{ f.title }}</v-chip>
      </v-chip-group>
      <v-btn-toggle v-model="view" mandatory density="comfortable" variant="outlined" divided color="primary" aria-label="View" class="tags__toggle tags__view" data-test="tags-view">
        <v-btn v-for="v in VIEWS" :key="v.id" :value="v.id" :data-test="`tags-view-${v.id}`">{{ v.title }}</v-btn>
      </v-btn-toggle>
    </div>

    <v-progress-linear v-if="!loaded" indeterminate color="primary" data-test="page-loading" />
    <v-alert v-if="loadError" type="error" variant="tonal">
      The tags couldn't load: {{ loadError }}
      <template #append><v-btn variant="text" @click="load">Try again</v-btn></template>
    </v-alert>

    <v-card v-if="admin && picked.length" variant="flat" class="tags__picked" data-test="tags-picked">
      <strong>{{ picked.length }} {{ picked.length === 1 ? 'tag' : 'tags' }} picked</strong>
      <span v-if="pickedText" class="tags__muted" data-test="tags-together">{{ pickedText }}</span>
      <div class="tags__picked-buttons">
        <v-btn color="primary" variant="flat" :disabled="picked.length < 2" class="ll-caps" data-test="tags-merge-picked" @click="openMerge(picked)">Merge into one</v-btn>
        <v-btn color="error" variant="outlined" class="ll-caps" data-test="tags-delete-picked" @click="deleteIds = [...picked]">Delete</v-btn>
        <v-btn variant="text" data-test="tags-clear" @click="picked = []">Clear</v-btn>
      </div>
    </v-card>

    <template v-if="loaded && !loadError">
      <p v-if="!tags.length" class="tags__muted" data-test="tags-empty">No tags yet. Tags are added to models on their page, or in Settings, Tags.</p>
      <p v-else-if="!shown.length" class="tags__muted" data-test="tags-no-match">No tag matches.</p>

      <div v-else-if="view === 'cloud'" class="tags__cloud" data-test="tags-cloud">
        <TagCloudWord v-for="t in visible" :key="t.id" :to="modelsLink(t)" :name="t.name" :count="countOf(t)" :most="most" :data-tag="t.name" />
      </div>

      <v-card v-else variant="flat" class="tags__table" data-test="tags-list">
        <div v-if="!phone" class="tags__row tags__row--head">
          <span><v-checkbox-btn v-if="admin" :model-value="allVisiblePicked" aria-label="Pick every tag shown" density="compact" data-test="tags-pick-all" @update:model-value="pickAllVisible" /></span>
          <span>TAG</span><span>MODELS</span><span>SEEN ON</span><span />
        </div>
        <div v-for="t in visible" :key="t.id" class="tags__row" :class="{ 'tags__row--picked': picked.includes(t.id) }" :data-tag="t.name" data-test="tags-row">
          <span><v-checkbox-btn v-if="admin" :model-value="picked.includes(t.id)" :aria-label="`Pick ${t.name}`" density="compact" data-test="tags-pick" @update:model-value="togglePick(t, $event)" /></span>
          <RouterLink :to="modelsLink(t)" class="tags__name" data-test="tags-open"><v-icon :icon="mdiTagOutline" size="16" class="tags__icon" />{{ t.name }}</RouterLink>
          <span class="tags__count"><strong data-test="tags-count">{{ countOf(t) }}</strong><TagBar :part="countOf(t) / most" /></span>
          <span v-if="!phone" class="tags__seen" :title="seenOn(t)">{{ seenOn(t) }}</span>
          <span class="tags__actions">
            <template v-if="admin && !phone">
              <v-btn icon variant="text" size="small" :aria-label="`Rename ${t.name}`" title="Rename" data-test="tags-rename" @click="openRename(t)"><v-icon :icon="mdiPencilOutline" /></v-btn>
              <v-btn icon variant="text" size="small" :aria-label="`Merge ${t.name} into another tag`" title="Merge into another tag" data-test="tags-merge" @click="openMerge([t.id])"><v-icon :icon="mdiCallMerge" /></v-btn>
              <v-btn icon variant="text" size="small" color="error" :aria-label="`Delete ${t.name}`" title="Delete" data-test="tags-delete" @click="deleteIds = [t.id]"><v-icon :icon="mdiDeleteOutline" /></v-btn>
            </template>
            <v-menu v-else-if="admin" location="bottom end">
              <template #activator="{ props: menu }"><v-btn icon variant="text" v-bind="menu" :aria-label="`More for ${t.name}`" data-test="tags-menu"><v-icon :icon="mdiDotsVertical" /></v-btn></template>
              <v-list density="compact">
                <v-list-item :prepend-icon="mdiPencilOutline" title="Rename" data-test="tags-rename" @click="openRename(t)" />
                <v-list-item :prepend-icon="mdiCallMerge" title="Merge into another tag" data-test="tags-merge" @click="openMerge([t.id])" />
                <v-list-item :prepend-icon="mdiDeleteOutline" title="Delete" base-color="error" data-test="tags-delete" @click="deleteIds = [t.id]" />
              </v-list>
            </v-menu>
          </span>
          <span v-if="phone" class="tags__seen tags__seen--phone">{{ seenOn(t) }}</span>
        </div>
      </v-card>

      <div v-if="shown.length > visible.length" class="tags__more">
        <span class="tags__muted">Showing {{ visible.length }} of {{ shown.length }} tags.</span>
        <v-btn variant="tonal" data-test="tags-more" @click="limit += PAGE">Show more</v-btn>
      </div>
    </template>

    <ModelDialog :model-value="Boolean(renaming)" title="Rename a tag" @update:model-value="!$event && (renaming = null)">
      <v-text-field v-model="newName" label="Name" maxlength="100" autofocus data-test="tags-rename-name" @keydown.enter.prevent="rename" />
      <p v-if="renaming" class="tags__muted">The {{ countOf(renaming) }} {{ countOf(renaming) === 1 ? 'model' : 'models' }} with this tag keep it, under the new name. Automatic sorting rules that name the old name keep using it until you change them.</p>
      <v-alert v-if="renameError" type="error" variant="tonal" data-test="tags-rename-error">{{ renameError }}</v-alert>
      <template #actions>
        <v-btn variant="text" @click="renaming = null">Cancel</v-btn>
        <v-btn color="primary" variant="flat" :loading="busy" data-test="tags-rename-save" @click="rename">Rename</v-btn>
      </template>
    </ModelDialog>

    <ModelDialog v-model="mergeOpen" :title="mergeSingle ? 'Merge into another tag' : 'Merge tags into one'">
      <p v-if="mergeSingle && mergeTags[0]">Every model with <strong>{{ mergeTags[0].name }}</strong> gets the tag you pick, and <strong>{{ mergeTags[0].name }}</strong> is deleted.</p>
      <p v-else>Every model with any of <strong>{{ mergeTags.map(t => t.name).join(', ') }}</strong> gets the tag you keep, and the others are deleted.</p>
      <v-autocomplete v-model="mergeInto" :items="mergeSingle ? intoItems.filter(i => i.value !== mergeIds[0]) : intoItems" :label="mergeSingle ? 'Merge it into' : 'Keep this tag'" data-test="tags-merge-into" />
      <v-text-field v-model="mergeName" label="New name for the tag that is kept (optional)" maxlength="100" :placeholder="mergeTarget ? mergeTarget.name : ''" data-test="tags-merge-name" />
      <p class="tags__muted">The models stay as they are. Automatic sorting rules that name a merged tag keep using it until you change them.</p>
      <v-alert v-if="mergeError" type="error" variant="tonal" data-test="tags-merge-error">{{ mergeError }}</v-alert>
      <template #actions>
        <v-btn variant="text" @click="mergeOpen = false">Cancel</v-btn>
        <v-btn color="primary" variant="flat" :loading="busy" data-test="tags-merge-confirm" @click="merge">Merge</v-btn>
      </template>
    </ModelDialog>

    <ModelDialog :model-value="deleteIds.length > 0" :title="deleteIds.length === 1 ? 'Delete a tag' : 'Delete tags'" @update:model-value="!$event && (deleteIds = [])">
      <p v-if="deleteTags.length === 1">Delete the tag <strong>{{ deleteTags[0].name }}</strong>? {{ deleteModels ? `It is taken off ${deleteModels} ${deleteModels === 1 ? 'model' : 'models'}. The models stay.` : 'No model uses it.' }}</p>
      <p v-else>Delete {{ deleteTags.length }} tags (<strong>{{ deleteTags.map(t => t.name).join(', ') }}</strong>)? They are taken off the models that have them. The models stay.</p>
      <template #actions>
        <v-btn variant="text" @click="deleteIds = []">Cancel</v-btn>
        <v-btn color="error" variant="flat" :loading="busy" data-test="tags-delete-confirm" @click="remove">{{ deleteIds.length === 1 ? 'Delete tag' : `Delete ${deleteIds.length} tags` }}</v-btn>
      </template>
    </ModelDialog>
  </div>
</template>

<style scoped>
.tags {
  max-width: var(--ll-page-max-width);
  margin: 0 auto;
  padding: var(--ll-space-5) var(--ll-space-6) var(--ll-space-7);
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-5);
}
.tags__top {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: var(--ll-space-4);
}
.tags__heading {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-1);
}
.tags__title {
  margin: 0;
  font-size: 28px;
  font-weight: 700;
  letter-spacing: -0.02em;
}
.tags__sub,
.tags__muted {
  margin: 0;
  color: rgb(var(--v-theme-on-surface-variant));
}
.tags__suggest {
  margin-left: auto;
  min-height: 40px;
}
.tags__tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-3);
}
.tags__search {
  flex: 1 1 280px;
  max-width: 420px;
}
.tags__toggle .v-btn {
  min-height: var(--ll-touch-target);
}
.tags__view {
  margin-left: auto;
}
.tags__picked {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-3);
  padding: var(--ll-space-3) var(--ll-space-4);
  background: rgb(var(--v-theme-surface-bright));
  border-radius: var(--ll-radius-lg);
}
.tags__picked-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ll-space-2);
  margin-left: auto;
}
.tags__picked-buttons .v-btn {
  min-height: var(--ll-touch-target);
}
.tags__table {
  display: flex;
  flex-direction: column;
  background: rgb(var(--v-theme-surface));
  border-radius: var(--ll-radius-lg);
  overflow: hidden;
}
.tags__row {
  display: grid;
  grid-template-columns: 48px minmax(160px, 1.4fr) 120px minmax(160px, 2fr) 140px;
  align-items: center;
  gap: var(--ll-space-3);
  padding: var(--ll-space-1) var(--ll-space-4);
  border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.tags__row--head {
  padding: var(--ll-space-2) var(--ll-space-4);
  font-size: var(--ll-text-xs);
  font-weight: 600;
  letter-spacing: 0.04em;
  color: rgb(var(--v-theme-on-surface-variant));
}
.tags__row--picked {
  background: rgba(var(--v-theme-primary), 0.12);
}
.tags__name {
  display: inline-flex;
  align-items: center;
  gap: var(--ll-space-2);
  min-width: 0;
  overflow-wrap: anywhere;
  color: rgb(var(--v-theme-on-surface));
  font-weight: 500;
  font-size: 15px;
  text-decoration: none;
}
.tags__name:hover {
  color: rgb(var(--v-theme-primary));
}
.tags__icon {
  color: rgb(var(--v-theme-on-surface-variant));
}
.tags__count {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-1);
}
.tags__seen {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.tags__actions {
  display: flex;
  justify-content: flex-end;
  gap: 2px;
}
.tags__cloud {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--ll-space-3) var(--ll-space-5);
  padding: var(--ll-space-5);
  background: rgb(var(--v-theme-surface));
  border-radius: var(--ll-radius-lg);
}
.tags__more {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-3);
}
@media (max-width: 599px) {
  .tags {
    padding: var(--ll-space-3) var(--ll-space-3) var(--ll-space-6);
    gap: var(--ll-space-4);
  }
  .tags__search {
    flex-basis: 100%;
    max-width: none;
  }
  .tags__view {
    margin-left: 0;
  }
  .tags__suggest {
    margin-left: 0;
  }
  .tags__row {
    grid-template-columns: 40px minmax(0, 1fr) 64px 48px;
    gap: var(--ll-space-1) var(--ll-space-2);
    padding: var(--ll-space-2) var(--ll-space-2);
  }
  .tags__seen--phone {
    grid-column: 2 / -1;
    white-space: normal;
  }
  .tags__picked-buttons {
    margin-left: 0;
  }
}
</style>
