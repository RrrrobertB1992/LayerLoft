<!--
  Add models to a collection, or take them out. A library can hold thousands of
  models, so this finds them the way the Models page does: a search, a category and a
  tag, 48 at a time with Show more, each as a small card with its picture and a tick.
  "In this collection" shows only the models it holds now. Ticks are kept while you
  search, so models can be gathered from several searches, and Save adds the newly
  ticked ones and takes out the unticked ones. Models taken out stay in the library.
-->
<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { mdiMagnify, mdiCubeOutline, mdiCheckCircle } from '@mdi/js';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import { loadSession } from '../../session.js';
import { countOf } from '../../format.js';
import ModelDialog from '../model/ModelDialog.vue';

const props = defineProps({ modelValue: Boolean, collection: { type: Object, required: true } });
const emit = defineEmits(['update:modelValue', 'saved']);
const PAGE = 48;

const search = ref('');
const category = ref(null);
const tag = ref(null);
const onlyIn = ref(false);
const categories = ref([]);
const tags = ref([]);
const found = ref([]);
const total = ref(0);
const page = ref(1);
const loading = ref(false);
const saving = ref(false);
const error = ref('');
const picked = ref(new Set());

const before = computed(() => new Set((props.collection.models || []).map(m => m.id)));
const adding = computed(() => [...picked.value].filter(id => !before.value.has(id)));
const takingOut = computed(() => [...before.value].filter(id => !picked.value.has(id)));
const isPicked = id => picked.value.has(id);
function flip(id) {
  const next = new Set(picked.value);
  if (next.has(id)) next.delete(id); else next.add(id);
  picked.value = next;
}

// The models the collection holds now, found by the same search and category.
const inside = computed(() => {
  const q = search.value.trim().toLowerCase();
  return (props.collection.models || []).filter(m => (!q || `${m.name || ''} ${m.category_name || ''}`.toLowerCase().includes(q))
    && (!category.value || String(m.category_id) === String(category.value)));
});
const shown = computed(() => (onlyIn.value ? inside.value : found.value));
const more = computed(() => !onlyIn.value && found.value.length < total.value);

let asked = 0;
async function load(next = false) {
  if (onlyIn.value) return;
  const mine = ++asked;
  loading.value = true;
  error.value = '';
  try {
    const params = new URLSearchParams({ sort: 'name', page: String(next ? page.value + 1 : 1), limit: String(PAGE) });
    if (search.value.trim()) params.set('search', search.value.trim());
    if (category.value) params.set('category', String(category.value));
    if (tag.value) params.set('tag', String(tag.value));
    const r = await api(`/api/models?${params}`);
    if (mine !== asked) return;
    found.value = next ? [...found.value, ...(r.models || [])] : (r.models || []);
    total.value = Number(r.totalItems) || 0;
    page.value = next ? page.value + 1 : 1;
  } catch (e) {
    if (mine === asked) error.value = e.message;
  } finally {
    if (mine === asked) loading.value = false;
  }
}

let timer = null;
let opening = false;
watch(search, () => { if (opening) return; clearTimeout(timer); timer = setTimeout(() => load(), 300); });
watch([category, tag, onlyIn], () => { if (!opening) load(); });
onBeforeUnmount(() => clearTimeout(timer));

watch(() => props.modelValue, async open => {
  if (!open) return;
  opening = true;
  error.value = '';
  search.value = '';
  category.value = null;
  tag.value = null;
  onlyIn.value = false;
  picked.value = new Set(before.value);
  const [cats, tagList] = await Promise.all([api('/api/categories').catch(() => []), api('/api/tags').catch(() => [])]);
  categories.value = (Array.isArray(cats) ? cats : []).map(c => ({ title: c.name, value: String(c.id) }));
  tags.value = (Array.isArray(tagList) ? tagList : []).map(t => ({ title: t.name, value: String(t.id) }));
  opening = false;
  load();
});

// Ticks or unticks every model shown now.
function tickShown() {
  const ids = shown.value.map(m => m.id);
  const all = ids.every(id => picked.value.has(id));
  const next = new Set(picked.value);
  ids.forEach(id => (all ? next.delete(id) : next.add(id)));
  picked.value = next;
}

// A picture that won't load counts as none.
const broken = ref({});
const pictureOf = m => {
  const u = m.thumbnail;
  return typeof u === 'string' && u.startsWith('/') && !u.startsWith('//') && !broken.value[u] ? u : null;
};
function pictureFailed(u) { broken.value = { ...broken.value, [u]: true }; }

async function save() {
  saving.value = true;
  error.value = '';
  const id = Number(props.collection.id);
  try {
    if (adding.value.length) await api(`/api/projects/${id}/models/bulk`, { method: 'POST', body: JSON.stringify({ model_ids: adding.value }) });
    if (takingOut.value.length) await api(`/api/projects/${id}/models/bulk-remove`, { method: 'POST', body: JSON.stringify({ model_ids: takingOut.value }) });
    notify(`Collection updated (${adding.value.length} added, ${takingOut.value.length} taken out)`);
    loadSession();
    emit('update:modelValue', false);
    emit('saved');
  } catch (e) {
    error.value = e.message;
  } finally {
    saving.value = false;
  }
}
const changes = computed(() => {
  const parts = [];
  if (adding.value.length) parts.push(`${adding.value.length} to add`);
  if (takingOut.value.length) parts.push(`${takingOut.value.length} to take out`);
  return parts.join(', ') || 'No changes yet';
});
</script>

<template>
  <ModelDialog :model-value="props.modelValue" title="Add models" large @update:model-value="emit('update:modelValue', $event)">
    <p class="pick__note">Tick the models that go in {{ props.collection.name }}. Untick one to take it out; it stays in your library.</p>
    <div class="pick__bar">
      <v-text-field v-model="search" :prepend-inner-icon="mdiMagnify" placeholder="Search models" hide-details density="compact" clearable class="pick__search" data-test="pick-search" @click:clear="search = ''" />
      <v-autocomplete v-model="category" :items="categories" placeholder="Any category" hide-details density="compact" clearable class="pick__filter" aria-label="Category" data-test="pick-category" />
      <v-autocomplete v-model="tag" :items="tags" placeholder="Any tag" hide-details density="compact" clearable class="pick__filter" aria-label="Tag" :disabled="onlyIn" data-test="pick-tag" />
    </div>
    <div class="pick__bar">
      <v-chip-group v-model="onlyIn" mandatory selected-class="pick__chip--on" data-test="pick-show">
        <v-chip :value="false" size="small" variant="outlined" data-test="pick-show-all">Whole library</v-chip>
        <v-chip :value="true" size="small" variant="outlined" data-test="pick-show-in">In this collection ({{ before.size }})</v-chip>
      </v-chip-group>
      <span class="pick__count" data-test="pick-count">{{ onlyIn ? countOf(inside.length, 'model') : `${countOf(total, 'model')} found` }}</span>
      <v-btn variant="text" size="small" :disabled="!shown.length" data-test="pick-all" @click="tickShown">Tick or untick all shown</v-btn>
    </div>

    <v-progress-linear v-if="loading && !shown.length" indeterminate color="primary" />
    <div v-if="!loading && !shown.length" class="pick__none" data-test="pick-none">{{ onlyIn ? 'No models in this collection match.' : 'No models match.' }}</div>
    <div class="pick__grid" data-test="pick-list">
      <button
        v-for="m in shown" :key="m.id" type="button" class="item" :class="{ 'item--on': isPicked(m.id) }"
        :aria-pressed="isPicked(m.id) ? 'true' : 'false'" :aria-label="m.name" :data-test="`pick-${m.id}`" @click="flip(m.id)"
      >
        <span class="item__picture">
          <img v-if="pictureOf(m)" :src="pictureOf(m)" alt="" loading="lazy" @error="pictureFailed(m.thumbnail)">
          <v-icon v-else :icon="mdiCubeOutline" size="32" />
          <v-icon v-if="isPicked(m.id)" :icon="mdiCheckCircle" size="22" class="item__tick" />
        </span>
        <span class="item__name" :title="m.name">{{ m.name }}</span>
        <span v-if="m.category_name" class="item__cat">{{ m.category_name }}</span>
      </button>
    </div>
    <v-btn v-if="more" variant="tonal" :loading="loading" class="pick__more" data-test="pick-more" @click="load(true)">Show more</v-btn>
    <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>
    <template #actions>
      <span class="pick__changes" data-test="pick-changes">{{ changes }}</span>
      <v-btn variant="text" @click="emit('update:modelValue', false)">Cancel</v-btn>
      <v-btn color="primary" variant="flat" :loading="saving" :disabled="!adding.length && !takingOut.length" data-test="pick-save" @click="save">Save</v-btn>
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
  flex: 2 1 220px;
}
.pick__filter {
  flex: 1 1 160px;
}
.pick__chip--on {
  color: rgb(var(--v-theme-primary));
}
.pick__count {
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
  margin-right: auto;
}
.pick__none {
  padding: var(--ll-space-6) 0;
  text-align: center;
  color: rgb(var(--v-theme-on-surface-variant));
}
.pick__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(132px, 1fr));
  gap: var(--ll-space-2);
}
.item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding: 0 0 var(--ll-space-2);
  border-radius: var(--ll-radius-md);
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  background: rgb(var(--v-theme-surface));
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  overflow: hidden;
}
.item--on {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: -2px;
}
.item__picture {
  position: relative;
  aspect-ratio: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgb(var(--v-theme-surface-variant));
  color: rgb(var(--v-theme-on-surface-variant));
}
.item__picture img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.item__tick {
  position: absolute;
  top: 4px;
  right: 4px;
  color: rgb(var(--v-theme-primary));
  background: rgb(var(--v-theme-surface));
  border-radius: 50%;
}
.item__name {
  padding: 0 var(--ll-space-2);
  font-weight: 600;
  font-size: var(--ll-text-sm);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.item__cat {
  padding: 0 var(--ll-space-2);
  font-size: var(--ll-text-xs);
  color: rgb(var(--v-theme-on-surface-variant));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.pick__more {
  align-self: center;
}
.pick__changes {
  margin-right: auto;
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
@media (max-width: 599px) {
  .pick__grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
