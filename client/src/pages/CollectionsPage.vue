<!--
  Collections (issue #67), like the mockup, with everything today's Collections page
  has: every collection you can see as a card (up to four pictures of its models, a
  lock when it is private, a mark when it is smart, its description and how many
  models it holds), a search, the order (newest, name, most models), New collection,
  and for the collections you may change, picking them (one by one, Shift or Ctrl, or
  any click while picking) to make them public or private or delete them. The models
  stay in the library when a collection is deleted. ?new=1 opens New collection, and
  ?save=1 with the Models page's search and filters opens it on a smart collection that
  finds the same models (Save search).
-->
<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useDisplay } from 'vuetify';
import {
  mdiPlus, mdiMagnify, mdiFolderOutline, mdiLockOutline, mdiLockOpenVariantOutline, mdiDeleteOutline, mdiClose,
  mdiCheckboxMultipleMarkedOutline, mdiLightningBolt, mdiLoginVariant
} from '@mdi/js';
import { api } from '../api.js';
import { notify } from '../notice.js';
import { can, canEditCollection, loadSession, session, sessionReady } from '../session.js';
import { countOf } from '../format.js';
import { rulesFromModelsQuery } from '../smartRules.js';
import CollectionDialog from '../components/collections/CollectionDialog.vue';
import ModelDialog from '../components/model/ModelDialog.vue';

const route = useRoute();
const router = useRouter();
const { width } = useDisplay();
const phone = computed(() => width.value < 600);

const list = ref([]);
const loading = ref(true);
const error = ref('');
const search = ref('');
const SORT = 'layerloft_next_collections_sort';
const sort = ref(['recent', 'name', 'models'].includes(localStorage.getItem(SORT)) ? localStorage.getItem(SORT) : 'recent');
watch(sort, v => localStorage.setItem(SORT, v));
const sortItems = [{ title: 'Newest first', value: 'recent' }, { title: 'Name', value: 'name' }, { title: 'Most models', value: 'models' }];
const mayCreate = computed(() => can('createCollections'));

// Picking collections, as today's page does: only those you may change.
const selecting = ref(false);
const selected = ref([]);

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const answer = await api('/api/projects');
    list.value = Array.isArray(answer) ? answer : [];
    const ids = new Set(list.value.map(p => p.id));
    selected.value = selected.value.filter(id => ids.has(id));
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}

const shown = computed(() => {
  const q = search.value.trim().toLowerCase();
  const out = list.value.filter(p => !q || String(p.name || '').toLowerCase().includes(q) || String(p.description || '').toLowerCase().includes(q));
  if (sort.value === 'name') out.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base', numeric: true }));
  else if (sort.value === 'models') out.sort((a, b) => (Number(b.model_count) || 0) - (Number(a.model_count) || 0));
  else out.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  return out;
});
// A picture that won't load is left out.
const broken = ref({});
const pictures = p => (p.sample_thumbnails || []).filter(t => typeof t === 'string' && t.startsWith('/') && !t.startsWith('//') && !broken.value[t]).slice(0, 4);
function pictureFailed(t) { broken.value = { ...broken.value, [t]: true }; }

const maySelect = computed(() => list.value.some(canEditCollection));
const isPicked = id => selected.value.includes(id);
let lastPicked = null;
function toggle(p, shift) {
  if (!canEditCollection(p)) return;
  const ids = shown.value.filter(canEditCollection).map(c => c.id);
  if (shift && lastPicked !== null && ids.includes(lastPicked)) {
    const [a, b] = [ids.indexOf(lastPicked), ids.indexOf(p.id)].sort((x, y) => x - y);
    selected.value = [...new Set([...selected.value, ...ids.slice(a, b + 1)])];
  } else {
    selected.value = isPicked(p.id) ? selected.value.filter(x => x !== p.id) : [...selected.value, p.id];
  }
  lastPicked = p.id;
}
function clearSelection() { selected.value = []; selecting.value = false; lastPicked = null; }
function selectAll() { selecting.value = true; selected.value = shown.value.filter(canEditCollection).map(p => p.id); }
function onCardClick(e, p) {
  if (canEditCollection(p) && (selecting.value || selected.value.length || e.shiftKey || e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    e.stopPropagation();
    toggle(p, e.shiftKey);
  }
}

const busy = ref(false);
async function setVisibility(visibility) {
  busy.value = true;
  try {
    await api('/api/projects/bulk-visibility', { method: 'POST', body: JSON.stringify({ project_ids: selected.value, visibility }) });
    notify(`${countOf(selected.value.length, 'collection')} made ${visibility}`);
    clearSelection();
    await load();
    loadSession();
  } catch (e) {
    notify(e.message, 'error');
  } finally {
    busy.value = false;
  }
}
const removing = ref(false);
async function removeSelected() {
  busy.value = true;
  try {
    const n = selected.value.length;
    await api('/api/projects/bulk-delete', { method: 'POST', body: JSON.stringify({ project_ids: selected.value }) });
    notify(`Deleted ${countOf(n, 'collection')}`);
    removing.value = false;
    clearSelection();
    await load();
    loadSession();
  } catch (e) {
    notify(e.message, 'error');
  } finally {
    busy.value = false;
  }
}

// New collection: from the button, from ?new=1, or as Save search from the Models page.
const dialog = ref({ open: false, rules: null, name: '' });
function openNew() { dialog.value = { open: true, rules: null, name: '' }; }
async function created(answer) {
  await load();
  if (answer && answer.id) router.push(`/collections/${Number(answer.id)}`);
}
onMounted(async () => {
  await sessionReady();
  if (!session.user) { loading.value = false; return; }
  await load();
  const q = route.query;
  if (q.new === '1' && mayCreate.value) openNew();
  else if (q.save === '1' && mayCreate.value) {
    const rules = rulesFromModelsQuery(q);
    if (rules.length) dialog.value = { open: true, rules, name: String(q.search || '') };
  }
  if (q.new || q.save) router.replace({ path: '/collections' });
});
</script>

<template>
  <div class="collections">
    <div v-if="session.loaded && !session.user" class="collections__login" data-test="collections-login">
      <v-icon :icon="mdiLockOutline" size="40" />
      <strong>Log in to see collections</strong>
      <span>Collections are private and need an account.</span>
      <v-btn color="primary" variant="flat" :prepend-icon="mdiLoginVariant" :to="{ path: '/login', query: { next: '/collections' } }" data-test="collections-login-link">Log in</v-btn>
    </div>

    <template v-else>
      <div class="collections__head">
        <div>
          <h1 class="collections__title">Collections</h1>
          <span class="collections__sub" data-test="collections-count">{{ loading ? 'Loading…' : countOf(list.length, 'collection') }}</span>
        </div>
        <v-btn v-if="mayCreate" color="primary" variant="flat" :prepend-icon="mdiPlus" data-test="collections-new" @click="openNew">New collection</v-btn>
      </div>

      <div class="collections__bar">
        <v-text-field v-model="search" :prepend-inner-icon="mdiMagnify" placeholder="Search collections" hide-details density="comfortable" clearable class="collections__search" data-test="collections-search" @click:clear="search = ''" />
        <v-select v-model="sort" :items="sortItems" hide-details density="comfortable" class="collections__sort" aria-label="Order" data-test="collections-sort" />
      </div>

      <div v-if="maySelect && list.length" class="collections__select">
        <v-btn v-if="!selecting && !selected.length" variant="text" size="small" :prepend-icon="mdiCheckboxMultipleMarkedOutline" data-test="collections-select" @click="selecting = true">Select</v-btn>
        <template v-else>
          <v-btn variant="text" size="small" data-test="collections-select-all" @click="selectAll">Select all</v-btn>
          <v-btn variant="text" size="small" data-test="collections-select-done" @click="clearSelection">Done</v-btn>
          <span class="collections__hint">{{ phone ? 'Tap collections to pick them.' : 'Click collections to pick them; Shift picks a run.' }}</span>
        </template>
      </div>

      <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>
      <v-progress-linear v-if="loading" indeterminate color="primary" />
      <div v-if="!loading && !error && !shown.length" class="collections__empty" data-test="collections-empty">
        <v-icon :icon="mdiFolderOutline" size="40" />
        <strong>{{ list.length ? 'No collections found' : 'No collections yet' }}</strong>
        <span>{{ list.length ? 'Try another search.' : 'Group models into collections, by hand or with rules.' }}</span>
      </div>

      <div class="collections__grid" data-test="collections-grid">
        <v-card
          v-for="p in shown" :key="p.id" :to="`/collections/${Number(p.id)}`" variant="flat" class="card"
          :class="{ 'card--picked': isPicked(p.id) }" :data-test="`collection-card-${p.id}`" :data-picked="isPicked(p.id) ? 'true' : 'false'"
          @click.capture="onCardClick($event, p)"
        >
          <div class="card__picture">
            <div v-if="pictures(p).length > 1" class="card__collage" :class="`card__collage--${pictures(p).length}`">
              <img v-for="t in pictures(p)" :key="t" :src="t" alt="" loading="lazy" @error="pictureFailed(t)">
            </div>
            <img v-else-if="pictures(p).length" :src="pictures(p)[0]" alt="" loading="lazy" class="card__one" @error="pictureFailed(pictures(p)[0])">
            <div v-else class="card__none"><v-icon :icon="mdiFolderOutline" size="48" /></div>
            <v-checkbox-btn
              v-if="canEditCollection(p)" :model-value="isPicked(p.id)" class="card__check" :class="{ 'card__check--shown': selecting || selected.length }"
              :aria-label="`Select ${p.name}`" density="compact" data-test="collection-select" @click.stop.prevent="toggle(p, $event.shiftKey)"
            />
          </div>
          <div class="card__body">
            <div class="card__name">
              <v-icon v-if="p.visibility === 'private'" :icon="mdiLockOutline" size="16" class="card__lock" aria-label="Private" data-test="collection-private" />
              <span class="card__text" :title="p.name">{{ p.name }}</span>
              <v-icon v-if="p.is_smart" :icon="mdiLightningBolt" size="16" class="card__smart" aria-label="Smart collection" title="Smart collection: fills itself from its rules" data-test="collection-smart" />
            </div>
            <p v-if="p.description" class="card__desc">{{ p.description }}</p>
            <span class="card__count">{{ countOf(Number(p.model_count) || 0, 'model') }}</span>
          </div>
        </v-card>
      </div>

      <div v-if="selected.length" class="collections__bulk" role="toolbar" aria-label="Selected collections" data-test="collections-bulk">
        <span class="collections__bulk-count">{{ countOf(selected.length, 'collection') }}</span>
        <v-btn variant="text" :prepend-icon="mdiLockOpenVariantOutline" :disabled="busy" title="Everyone signed in can see them" data-test="collections-public" @click="setVisibility('public')">Make public</v-btn>
        <v-btn variant="text" :prepend-icon="mdiLockOutline" :disabled="busy" title="Only the owner and admins can see them" data-test="collections-private" @click="setVisibility('private')">Make private</v-btn>
        <v-btn variant="text" color="error" :prepend-icon="mdiDeleteOutline" :disabled="busy" data-test="collections-delete" @click="removing = true">Delete</v-btn>
        <v-btn icon variant="text" size="small" aria-label="Clear the selection" data-test="collections-clear" @click="clearSelection"><v-icon :icon="mdiClose" /></v-btn>
      </div>
    </template>

    <CollectionDialog v-model="dialog.open" :rules="dialog.rules" :name="dialog.name" @saved="created" />
    <ModelDialog v-model="removing" title="Delete collections">
      <p>Delete {{ countOf(selected.length, 'collection') }}? The models in them stay in your library.</p>
      <template #actions>
        <v-btn variant="text" @click="removing = false">Cancel</v-btn>
        <v-btn color="error" variant="flat" :loading="busy" data-test="collections-delete-yes" @click="removeSelected">Delete</v-btn>
      </template>
    </ModelDialog>
  </div>
</template>

<style scoped>
.collections {
  max-width: var(--ll-page-max-width);
  margin: 0 auto;
  padding: var(--ll-space-5) var(--ll-space-6) var(--ll-space-7);
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-3);
}
.collections__login,
.collections__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--ll-space-2);
  padding: var(--ll-space-7) 0;
  color: rgb(var(--v-theme-on-surface-variant));
  text-align: center;
}
.collections__login strong,
.collections__empty strong {
  color: rgb(var(--v-theme-on-surface));
}
.collections__head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: var(--ll-space-3);
}
.collections__title {
  margin: 0;
  font-size: 28px;
  font-weight: 700;
  letter-spacing: -0.02em;
}
.collections__sub,
.collections__hint {
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.collections__bar {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ll-space-3);
}
.collections__search {
  flex: 1 1 280px;
  max-width: 560px;
}
.collections__sort {
  flex: 0 0 200px;
}
.collections__select {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-1);
}
.collections__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: var(--ll-space-4);
}
.card {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.card--picked {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: -2px;
}
.card__picture {
  position: relative;
  aspect-ratio: 4 / 3;
  background: rgb(var(--v-theme-surface-variant));
}
.card__one,
.card__collage img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  min-height: 0;
}
.card__collage {
  display: grid;
  width: 100%;
  height: 100%;
  gap: 1px;
  grid-template-columns: 1fr 1fr;
}
.card__collage--3,
.card__collage--4 {
  grid-template-rows: 1fr 1fr;
}
.card__collage--3 img:nth-child(3) {
  grid-column: span 2;
}
.card__none {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: rgb(var(--v-theme-on-surface-variant));
}
.card__check {
  position: absolute;
  top: 4px;
  left: 4px;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.45);
  color: #ffffff;
  opacity: 0;
}
.card:hover .card__check,
.card__check--shown,
.card--picked .card__check {
  opacity: 1;
}
@media (hover: none) {
  .card__check:not(.card__check--shown) {
    display: none;
  }
}
.card__body {
  padding: var(--ll-space-3);
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-1);
  min-width: 0;
}
.card__name {
  display: flex;
  align-items: center;
  gap: var(--ll-space-1);
  font-weight: 600;
  font-size: 15px;
  min-width: 0;
}
.card__text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.card__lock {
  flex: none;
  color: rgb(var(--v-theme-secondary));
}
.card__smart {
  flex: none;
  color: rgb(var(--v-theme-warning));
}
.card__desc {
  margin: 0;
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.card__count {
  font-size: var(--ll-text-xs);
  color: rgb(var(--v-theme-on-surface-variant));
}
.collections__bulk {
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
.collections__bulk-count {
  padding: 0 var(--ll-space-2);
  font-weight: 600;
}
@media (max-width: 599px) {
  .collections {
    padding: var(--ll-space-4) var(--ll-space-3) var(--ll-space-7);
  }
  .collections__grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--ll-space-2);
  }
  .collections__sort {
    flex: 1 1 100%;
  }
}
</style>
