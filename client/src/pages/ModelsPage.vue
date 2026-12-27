<!--
  Models (issue #67): every model as a grid of cards, with search, a category, a tag
  and the order to list them in. The card size and what each card shows are the
  person's own look (Settings, Look). The list comes from /api/models a page at a
  time; Show more adds the next page.
-->
<script>
// What the page showed last, so Back from a model shows the same cards (Show more
// included) where they were, instead of an empty page that loads again.
let kept = null;
</script>

<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { mdiMagnify, mdiOpenInNew, mdiFolderOutline } from '@mdi/js';
import { api } from '../api.js';
import { session } from '../session.js';
import ModelCard from '../components/ModelCard.vue';

const route = useRoute();
const router = useRouter();

const SORTS = [
  { id: 'updated', label: 'Last changed' },
  { id: 'created', label: 'Newest' },
  { id: 'name', label: 'Name' },
  { id: 'creator', label: 'Creator' },
  { id: 'prints', label: 'Most printed' },
  { id: 'files', label: 'Most files' },
  { id: 'size', label: 'Largest' }
];
const PAGE_SIZE = 48;

const look = ref({ grid_size: 'comfortable', library_view: 'grid', card_format_badges: true, card_file_count: true, card_print_status: true });
const tags = ref([]);
const models = ref([]);
const total = ref(0);
const page = ref(1);
const pages = ref(1);
const loading = ref(false);
const error = ref('');

// The filters live in the address, so a link (like a category in the menu) opens them.
const search = ref(String(route.query.search || ''));
const filters = computed(() => ({
  search: String(route.query.search || ''),
  category: route.query.category ? String(route.query.category) : null,
  tag: route.query.tag ? String(route.query.tag) : null,
  sort: SORTS.some(s => s.id === route.query.sort) ? String(route.query.sort) : 'updated'
}));

const categoryItems = computed(() => [{ id: null, name: 'Every category' }, { id: 'uncategorized', name: 'No category' }, ...session.categories.map(c => ({ id: String(c.id), name: c.name }))]);
const tagItems = computed(() => [{ id: null, name: 'Every tag' }, { id: 'untagged', name: 'No tags' }, ...tags.value.map(t => ({ id: String(t.id), name: t.name }))]);
const show = computed(() => ({ formats: look.value.card_format_badges !== false, fileCount: look.value.card_file_count !== false, printed: look.value.card_print_status !== false }));
const cardWidth = computed(() => ({ compact: '150px', comfortable: '200px', large: '280px' }[look.value.grid_size] || '200px'));
// On a phone: two cards a row, or one for the large size.
const phoneColumns = computed(() => (look.value.grid_size === 'large' ? 1 : 2));

function setQuery(change) {
  const query = { ...route.query, ...change };
  for (const k of Object.keys(query)) if (query[k] === null || query[k] === '' || query[k] === undefined) delete query[k];
  router.replace({ path: '/models', query });
}

let searchTimer = null;
watch(search, value => {
  clearTimeout(searchTimer);
  if (value.trim() === filters.value.search) return;
  searchTimer = setTimeout(() => setQuery({ search: value.trim() || null }), 300);
});
// A link that changes the search (or clears it, like a category in the menu) shows in the box.
watch(() => filters.value.search, value => {
  if (search.value.trim() !== value) { clearTimeout(searchTimer); search.value = value; }
});

const keyOf = f => JSON.stringify(f);
let asked = 0;

// more: the next 48 after those shown. pagesShown: read again as many as are shown
// (after Back), in one go, so the cards stay where they are.
async function load(more = false, pagesShown = 0) {
  const mine = ++asked;
  loading.value = true;
  error.value = '';
  try {
    const f = filters.value;
    const limit = pagesShown ? Math.min(500, pagesShown * PAGE_SIZE) : PAGE_SIZE;
    const params = new URLSearchParams({ sort: f.sort, page: String(more ? page.value + 1 : 1), limit: String(limit) });
    if (f.search) params.set('search', f.search);
    if (f.category) params.set('category', f.category);
    if (f.tag) params.set('tag', f.tag);
    const r = await api(`/api/models?${params}`);
    // An answer to an older search that came late is left out.
    if (mine !== asked) return;
    models.value = more ? [...models.value, ...(r.models || [])] : (r.models || []);
    total.value = r.totalItems || 0;
    page.value = pagesShown ? Math.ceil(models.value.length / PAGE_SIZE) || 1 : r.currentPage || 1;
    pages.value = Math.max(1, Math.ceil(total.value / PAGE_SIZE));
    kept = { key: keyOf(f), look: look.value, tags: tags.value, models: models.value, total: total.value, page: page.value, pages: pages.value };
  } catch (e) {
    if (mine === asked) error.value = e.message;
  } finally {
    if (mine === asked) loading.value = false;
  }
}

// Only while the Models page is open: leaving it changes the address too.
watch(filters, () => { if (route.name === 'models') load(false); });

const restored = kept && kept.key === keyOf(filters.value) ? kept : null;
if (restored) {
  look.value = restored.look;
  tags.value = restored.tags;
  models.value = restored.models;
  total.value = restored.total;
  page.value = restored.page;
  pages.value = restored.pages;
}

onMounted(async () => {
  const [lookAnswer, tagList] = await Promise.all([
    api('/api/me/look').catch(() => null),
    api('/api/tags').catch(() => [])
  ]);
  if (lookAnswer && lookAnswer.look) look.value = lookAnswer.look;
  tags.value = Array.isArray(tagList) ? tagList : [];
  // Back from a model: the same cards are shown at once and only read again quietly.
  await load(false, restored ? restored.page : 0);
});

const title = computed(() => {
  const c = session.categories.find(x => String(x.id) === filters.value.category);
  return c ? c.name : 'Models';
});
const countText = computed(() => (total.value === 1 ? '1 model' : `${total.value} models`));
</script>

<template>
  <div class="models">
    <div class="models__head">
      <div class="models__titles">
        <h1 class="models__title">{{ title }}</h1>
        <span class="models__count" data-test="models-count">{{ loading && !models.length ? '' : countText }}</span>
      </div>
      <v-btn variant="text" href="/#/models" :append-icon="mdiOpenInNew" class="models__old">Open today's Models</v-btn>
    </div>

    <v-alert v-if="look.library_view === 'folder'" type="info" variant="tonal" density="compact" class="models__note">
      Your Models view is Folders, which comes to the new pages later. Here are the models as a grid.
      <v-btn variant="text" size="small" href="/#/browse" :prepend-icon="mdiFolderOutline">Open today's Folders</v-btn>
    </v-alert>

    <div class="models__filters">
      <v-text-field v-model="search" :prepend-inner-icon="mdiMagnify" label="Search" clearable hide-details density="comfortable" class="models__search" data-test="models-search" @click:clear="search = ''" />
      <v-select :model-value="filters.category" :items="categoryItems" item-title="name" item-value="id" label="Category" hide-details density="comfortable" class="models__filter" data-test="models-category" @update:model-value="v => setQuery({ category: v })" />
      <v-select :model-value="filters.tag" :items="tagItems" item-title="name" item-value="id" label="Tag" hide-details density="comfortable" class="models__filter" data-test="models-tag" @update:model-value="v => setQuery({ tag: v })" />
      <v-select :model-value="filters.sort" :items="SORTS" item-title="label" item-value="id" label="Order" hide-details density="comfortable" class="models__filter" data-test="models-sort" @update:model-value="v => setQuery({ sort: v === 'updated' ? null : v })" />
    </div>

    <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>
    <v-progress-linear v-if="loading && !models.length" indeterminate color="primary" data-test="page-loading" />
    <p v-if="!loading && !error && !models.length" class="models__empty" data-test="models-empty">No models match.</p>

    <div class="models__grid" data-test="models-grid">
      <ModelCard v-for="m in models" :key="m.id" :model="m" :show="show" />
    </div>

    <v-btn v-if="page < pages" variant="tonal" :loading="loading" class="models__more" data-test="models-more" @click="load(true)">Show more</v-btn>
  </div>
</template>

<style scoped>
.models {
  max-width: var(--ll-page-max-width);
  margin: 0 auto;
  padding: var(--ll-space-4);
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-4);
}
.models__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--ll-space-2);
}
.models__titles {
  display: flex;
  align-items: baseline;
  gap: var(--ll-space-3);
  min-width: 0;
}
.models__title {
  margin: 0;
  font-size: var(--ll-text-xl);
  overflow-wrap: anywhere;
}
.models__count {
  color: rgb(var(--v-theme-on-surface-variant));
  white-space: nowrap;
}
.models__old,
.models__more {
  min-height: var(--ll-touch-target);
}
.models__more {
  align-self: center;
  min-width: 160px;
}
.models__filters {
  display: grid;
  grid-template-columns: minmax(200px, 2fr) repeat(3, minmax(140px, 1fr));
  gap: var(--ll-space-3);
}
.models__empty {
  margin: 0;
  color: rgb(var(--v-theme-on-surface-variant));
}
.models__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(v-bind(cardWidth), 1fr));
  gap: var(--ll-space-3);
}
@media (max-width: 959px) {
  .models__filters {
    grid-template-columns: 1fr 1fr;
  }
  .models__search {
    grid-column: 1 / -1;
  }
}
@media (max-width: 599px) {
  .models {
    padding: var(--ll-space-3);
  }
  .models__grid {
    grid-template-columns: repeat(v-bind(phoneColumns), minmax(0, 1fr));
    gap: var(--ll-space-2);
  }
}
</style>
