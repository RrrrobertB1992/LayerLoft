<!--
  Models (issue #67), laid out like the mockup: the search box (Ctrl+K), New model and
  Add from link, filter chips, the file types, the order, Grid, List or Folders, and
  the models as cards. It has everything today's Models page has: search; category
  (or none), tag (or none), who added it, printed or not, and which printer it fits on
  (with Measure now for files not measured yet); the file type; the order and how
  many a page; Grid and List; selecting models (Select all, Shift or Ctrl and a click)
  to tag, categorize, add to a collection, get tag suggestions for, or delete them;
  Import Folder and Check Library; Save search as smart collection; and the number of
  models and their size. A few steps still open on today's page for now: New model,
  Add from link, Import Folder, Check Library, Save search and Suggest tags. The
  Folders view is in components/folders/, and cards with no picture get one drawn
  from their 3D file (viewer/cardPictures.js).
  The filters are in the address, so a link (like a category in the menu) opens them.
-->
<script>
// What the page showed last, so Back from a model shows the same cards (Show more
// included) where they were, instead of an empty page that loads again.
let kept = null;
</script>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useDisplay } from 'vuetify';
import {
  mdiMagnify, mdiFolderOutline, mdiViewGridOutline, mdiViewListOutline, mdiPlus, mdiLinkVariant, mdiDotsVertical,
  mdiFolderDownloadOutline, mdiCheckDecagramOutline, mdiCheckboxMultipleMarkedOutline, mdiTagOutline, mdiShapeOutline,
  mdiFolderPlusOutline, mdiCreationOutline, mdiDeleteOutline, mdiClose, mdiFilterRemoveOutline, mdiAutoFix, mdiMenuDown
} from '@mdi/js';
import { api } from '../api.js';
import { session, can } from '../session.js';
import { notify } from '../notice.js';
import { sizeText, countOf } from '../format.js';
import { BedCheck } from '../bedCheck.js';
import ModelCard from '../components/ModelCard.vue';
import BulkDialog from '../components/models/BulkDialog.vue';
import QuickPreview from '../components/models/QuickPreview.vue';
import CollectionsDialog from '../components/model/CollectionsDialog.vue';
import FoldersView from '../components/folders/FoldersView.vue';
import NewModelDialog from '../components/add/NewModelDialog.vue';
import FolderImportDialog from '../components/add/FolderImportDialog.vue';
import SuggestTagsDialog from '../components/add/SuggestTagsDialog.vue';

const route = useRoute();
const router = useRouter();
const { width } = useDisplay();
const phone = computed(() => width.value < 600);

const SORTS = [
  { id: 'updated', label: 'Last changed' },
  { id: 'created', label: 'Newest' },
  { id: 'name', label: 'Name' },
  { id: 'creator', label: 'Creator' },
  { id: 'prints', label: 'Most printed' },
  { id: 'files', label: 'Most files' },
  { id: 'size', label: 'Largest' }
];
const FORMATS = ['stl', '3mf', 'step', 'gcode', 'obj', 'amf', 'gltf', 'ply'];
const FORMAT_LABELS = { gcode: 'G-code', gltf: 'glTF' };
const PER_PAGE = [24, 48, 96];
const VIEW = 'layerloft_next_models_view';

const look = ref({ grid_size: 'comfortable', library_view: 'grid', card_format_badges: true, card_file_count: true, card_print_status: true });
const tags = ref([]);
const users = ref([]);
const printers = ref([]);
const aiOn = ref(false);
const models = ref([]);
const total = ref(0);
const storage = ref(0);
const page = ref(1);
const pages = ref(1);
const loading = ref(false);
const error = ref('');
// Grid, List or Folders: your last pick, or the Models view in your look.
const savedView = localStorage.getItem(VIEW);
const view = ref(['grid', 'list', 'folders'].includes(savedView) ? savedView : 'grid');
watch(view, v => {
  localStorage.setItem(VIEW, v);
  if (v !== 'folders' && route.query.path) setQuery({ path: null });
});
// Folders is only for those logged in, when the site has it on (Settings, User interface).
const foldersOn = ref(true);
const folders = computed(() => view.value === 'folders' && foldersOn.value && Boolean(session.user));
// A search or filter shows the models it finds, as today's Folders view does.
const showFolders = computed(() => folders.value && !filtered.value);

// The filters live in the address, so a link (like a category in the menu) opens them.
const search = ref(String(route.query.search || ''));
const filters = computed(() => ({
  search: String(route.query.search || ''),
  category: route.query.category ? String(route.query.category) : null,
  tag: route.query.tag ? String(route.query.tag) : null,
  user: route.query.user ? String(route.query.user) : null,
  printed: route.query.printed === 'true' || route.query.printed === 'false' ? String(route.query.printed) : null,
  fits: route.query.fits ? String(route.query.fits) : null,
  format: FORMATS.includes(String(route.query.format)) ? String(route.query.format) : null,
  sort: SORTS.some(s => s.id === route.query.sort) ? String(route.query.sort) : 'updated',
  limit: PER_PAGE.includes(Number(route.query.limit)) ? Number(route.query.limit) : 48
}));
const pageSize = computed(() => filters.value.limit);
// A search or filter set (not the order or the page size), for Save search and Clear.
const filtered = computed(() => {
  const f = filters.value;
  return Boolean(f.search || f.category || f.tag || f.user || f.printed || f.fits || f.format);
});

const categoryItems = computed(() => [{ id: 'uncategorized', name: 'No category' }, ...session.categories.map(c => ({ id: String(c.id), name: c.name }))]);
const tagItems = computed(() => [{ id: 'untagged', name: 'No tags' }, ...tags.value.map(t => ({ id: String(t.id), name: t.name }))]);
const userItems = computed(() => users.value.map(u => ({ id: String(u.id), name: u.username })));
const printedItems = [{ id: 'true', name: 'Printed' }, { id: 'false', name: 'Not printed' }];
const fitsItems = computed(() => {
  const list = printers.value.map(p => ({ id: String(p.id), name: p.name }));
  const f = filters.value.fits;
  if (f && !list.some(p => p.id === f)) list.unshift({ id: f, name: '(removed printer)' });
  return list;
});
const nameOf = (items, id, none) => (items.find(i => i.id === id) || {}).name || none;
const chips = computed(() => [
  { key: 'category', label: 'Category', items: categoryItems.value, show: true },
  { key: 'tag', label: 'Tag', items: tagItems.value, show: true },
  { key: 'user', label: 'Added by', items: userItems.value, show: userItems.value.length > 0 || Boolean(filters.value.user) },
  { key: 'printed', label: 'Printed', items: printedItems, show: true },
  { key: 'fits', label: 'Fits on', items: fitsItems.value, show: fitsItems.value.length > 0 }
].filter(c => c.show).map(c => ({ ...c, value: filters.value[c.key], text: filters.value[c.key] ? `${c.label}: ${nameOf(c.items, filters.value[c.key], filters.value[c.key])}` : c.label })));

const show = computed(() => ({ formats: look.value.card_format_badges !== false, fileCount: look.value.card_file_count !== false, printed: look.value.card_print_status !== false }));
const cardWidth = computed(() => ({ compact: '160px', comfortable: '220px', large: '300px' }[look.value.grid_size] || '220px'));
// On a phone: two cards a row, or one for the large size.
const phoneColumns = computed(() => (look.value.grid_size === 'large' ? 1 : 2));

function setQuery(change) {
  const query = { ...route.query, ...change };
  for (const k of Object.keys(query)) if (query[k] === null || query[k] === '' || query[k] === undefined) delete query[k];
  router.replace({ path: '/models', query });
}
function clearFilters() {
  search.value = '';
  setQuery({ search: null, category: null, tag: null, user: null, printed: null, fits: null, format: null });
}

let searchTimer = null;
watch(search, value => {
  clearTimeout(searchTimer);
  if ((value || '').trim() === filters.value.search) return;
  searchTimer = setTimeout(() => setQuery({ search: (value || '').trim() || null }), 300);
});
// A link that changes the search (or clears it, like a category in the menu) shows in the box.
watch(() => filters.value.search, value => {
  if ((search.value || '').trim() !== value) { clearTimeout(searchTimer); search.value = value; }
});

// Ctrl+K (or Cmd+K) goes to the search box, as on today's pages.
const searchBox = ref(null);
function onKey(e) {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (searchBox.value) searchBox.value.focus();
  }
}

const keyOf = f => JSON.stringify(f);
let asked = 0;

// more: the next page after those shown. pagesShown: read again as many as are shown
// (after Back), in one go, so the cards stay where they are.
async function load(more = false, pagesShown = 0) {
  const mine = ++asked;
  loading.value = true;
  error.value = '';
  try {
    const f = filters.value;
    const size = pageSize.value;
    const limit = pagesShown ? Math.min(500, pagesShown * size) : size;
    const params = new URLSearchParams({ sort: f.sort, page: String(more ? page.value + 1 : 1), limit: String(limit) });
    for (const k of ['search', 'category', 'tag', 'user', 'printed', 'fits', 'format']) if (f[k]) params.set(k, f[k]);
    const r = await api(`/api/models?${params}`);
    // An answer to an older search that came late is left out.
    if (mine !== asked) return;
    models.value = more ? [...models.value, ...(r.models || [])] : (r.models || []);
    total.value = r.totalItems || 0;
    storage.value = r.totalStorageBytes || 0;
    page.value = pagesShown ? Math.ceil(models.value.length / size) || 1 : r.currentPage || 1;
    pages.value = Math.max(1, Math.ceil(total.value / size));
    if (!more) clearSelection();
    kept = { key: keyOf(f), look: look.value, tags: tags.value, users: users.value, printers: printers.value, aiOn: aiOn.value, models: models.value, total: total.value, storage: storage.value, page: page.value, pages: pages.value };
  } catch (e) {
    if (mine === asked) error.value = e.message;
  } finally {
    if (mine === asked) loading.value = false;
  }
}

// Only while the Models page is open: leaving it changes the address too.
watch(filters, () => { if (route.name === 'models') { load(false); loadFitsNote(); } });

const restored = kept && kept.key === keyOf(filters.value) ? kept : null;
if (restored) {
  look.value = restored.look;
  tags.value = restored.tags;
  users.value = restored.users;
  printers.value = restored.printers;
  aiOn.value = restored.aiOn;
  models.value = restored.models;
  total.value = restored.total;
  storage.value = restored.storage;
  page.value = restored.page;
  pages.value = restored.pages;
}

onMounted(async () => {
  window.addEventListener('keydown', onKey);
  const [lookAnswer, tagList, userList, printerList, ai] = await Promise.all([
    api('/api/me/look').catch(() => null),
    api('/api/tags').catch(() => []),
    // Who added the models: only accounts that may see the list of users get it.
    session.user ? api('/api/users').catch(() => []) : Promise.resolve([]),
    api('/api/printers').catch(() => []),
    session.user ? api('/api/ai/status').catch(() => null) : Promise.resolve(null)
  ]);
  if (lookAnswer && lookAnswer.look) look.value = lookAnswer.look;
  if (!savedView && look.value.library_view === 'folder') view.value = 'folders';
  api('/api/system/public-config').then(c => { foldersOn.value = !(c && (c.enable_browse === false || c.enable_browse === 'false')); }).catch(() => {});
  tags.value = Array.isArray(tagList) ? tagList : [];
  users.value = Array.isArray(userList) ? userList : (userList && userList.users) || [];
  printers.value = (Array.isArray(printerList) ? printerList : []).filter(p => BedCheck.bedOf(p));
  aiOn.value = Boolean(ai && ai.available);
  // Back from a model: the same cards are shown at once and only read again quietly.
  await load(false, restored ? restored.page : 0);
  loadFitsNote();
  takeStep(route.query);
});
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));

const title = computed(() => {
  const c = session.categories.find(x => String(x.id) === filters.value.category);
  return c ? c.name : 'Models';
});
const countText = computed(() => (total.value === 1 ? '1 model' : `${total.value} models`));

// Who may do what, as on today's page.
const mayAdd = computed(() => !session.user || can('upload'));
const mayImport = computed(() => can('importFolder'));
const mayCheck = computed(() => can('organizeLibrary'));
const mayEdit = computed(() => can('editOwnModels') || can('editAnyModel'));
const mayDelete = computed(() => can('deleteOwnModels') || can('deleteAnyModel'));
const mayCollect = computed(() => can('createCollections') || can('manageAllCollections'));
const maySelect = computed(() => Boolean(session.user) && (mayEdit.value || mayDelete.value || mayCollect.value));
// New model, Add from link, Import Folder, Check Library and Suggest tags open here.
// Other pages (and today's links) ask for them with ?do=new, link, import, check or
// suggest&ids=1,2, which the address then drops.
const adding = ref({ open: false, link: false });
const importing = ref(false);
const suggesting = ref({ open: false, models: [] });
function openNew(link = false) {
  if (!session.user) {
    router.push({ path: '/login', query: { next: `/models?do=${link ? 'link' : 'new'}`, why: 'add' } });
    return;
  }
  adding.value = { open: true, link };
}
function added() {
  load(false);
  api('/api/tags').then(t => { tags.value = Array.isArray(t) ? t : tags.value; }).catch(() => {});
}
async function openSuggest(ids) {
  const known = new Map(models.value.map(m => [m.id, m.name]));
  const list = ids.slice(0, 100).map(id => ({ id, name: known.get(id) || `Model ${id}` }));
  suggesting.value = { open: true, models: list };
  // Names of models that aren't on this page (from the Tags page's Suggest tags).
  for (const m of suggesting.value.models.filter(x => !known.has(x.id))) {
    api(`/api/models/${Number(m.id)}`).then(r => { if (r && r.name) m.name = r.name; }).catch(() => {});
  }
}
function suggested() {
  load(false);
  api('/api/tags').then(t => { tags.value = Array.isArray(t) ? t : tags.value; }).catch(() => {});
}

// Check Library: LayerLoft checks every model's files are still in its store.
const checking = ref(false);
async function checkLibrary() {
  if (checking.value) return;
  try {
    await api('/api/store/check', { method: 'POST' });
  } catch (e) {
    if (e.status !== 409) { notify(`The library check couldn't start: ${e.message}`, 'error'); return; }
  }
  checking.value = true;
  notify('Checking the library…', 'info');
  const tick = async () => {
    let st;
    try { st = await api('/api/store/check'); } catch (e) { st = null; }
    if (st && st.running) { setTimeout(tick, 1000); return; }
    checking.value = false;
    const r = st && st.report;
    if (!r) return;
    if (r.error) { notify(`The library check failed: ${r.error}`, 'error'); return; }
    const c = r.counts || {};
    const found = (c.missingFiles || 0) + (c.modelsMissingFolder || 0) + (c.notInLibrary || 0) + (c.strayFiles || 0) + (c.unknownEntries || 0) + (c.brokenMeta || 0);
    notify(found ? `The library check found ${countOf(found, 'thing')} to look at. The details are in Settings, System and storage.` : `Library check: all ${countOf(r.models || 0, 'model')} are complete in the store.`, found ? 'error' : 'success');
  };
  setTimeout(tick, 1000);
}

function takeStep(query) {
  const step = query.do;
  if (!step) return;
  const ids = String(query.ids || '').split(',').map(Number).filter(n => Number.isInteger(n) && n > 0);
  const rest = { ...query };
  delete rest.do;
  delete rest.ids;
  router.replace({ query: rest });
  if (step === 'new' || step === 'link') openNew(step === 'link');
  else if (step === 'import' && mayImport.value) importing.value = true;
  else if (step === 'check' && mayCheck.value) checkLibrary();
  else if (step === 'suggest' && ids.length && session.user) openSuggest(ids);
}
watch(() => route.query.do, () => takeStep(route.query));

// Save search opens New collection on the Collections page, on a smart collection
// that finds the models this search finds.
const saveSearch = computed(() => {
  const query = { save: '1' };
  for (const k of ['search', 'category', 'tag', 'user', 'printed', 'fits', 'format']) if (filters.value[k]) query[k] = filters.value[k];
  return { path: '/collections', query };
});

// Picking models, to change or delete many at once.
const selecting = ref(false);
const selected = ref([]);
let lastPicked = null;
const isSelected = id => selected.value.includes(id);
function toggle(m, { shift } = {}) {
  const ids = models.value.map(x => x.id);
  if (shift && lastPicked !== null && ids.includes(lastPicked)) {
    const [a, b] = [ids.indexOf(lastPicked), ids.indexOf(m.id)].sort((x, y) => x - y);
    const range = ids.slice(a, b + 1);
    selected.value = [...new Set([...selected.value, ...range])];
  } else {
    selected.value = isSelected(m.id) ? selected.value.filter(id => id !== m.id) : [...selected.value, m.id];
  }
  lastPicked = m.id;
}
function selectAll() {
  selecting.value = true;
  selected.value = models.value.map(m => m.id);
}
function clearSelection() {
  selected.value = [];
  selecting.value = false;
  lastPicked = null;
}
const selectedText = computed(() => countOf(selected.value.length, 'model'));

const bulk = ref({ open: false, kind: 'tag' });
function openBulk(kind) { bulk.value = { open: true, kind }; }
function bulkDone(message) {
  notify(message);
  clearSelection();
  load(false);
  if (bulk.value.kind === 'tag') api('/api/tags').then(t => { tags.value = Array.isArray(t) ? t : tags.value; }).catch(() => {});
}

const preview = ref({ open: false, id: null, name: '' });
const collect = ref({ open: false, model: null });

function filterFrom(change) {
  if (change.format) setQuery({ format: change.format });
  if (change.category) setQuery({ category: change.category });
}

// "Fits on": models whose 3D files aren't measured yet aren't listed, and whoever may
// change them can measure them now, in this browser, as on today's page.
const fitsNote = ref({ unmeasured: 0, text: '', measuring: false });
async function loadFitsNote() {
  if (!filters.value.fits) { fitsNote.value = { unmeasured: 0, text: '', measuring: false }; return; }
  let n = 0;
  if (mayEdit.value) {
    try { n = (await api('/api/files/unmeasured')).total || 0; } catch (e) { n = 0; }
  }
  fitsNote.value = { unmeasured: n, measuring: false, text: n > 0
    ? `${n === 1 ? "1 3D file hasn't" : `${n} 3D files haven't`} been measured yet, so ${n === 1 ? "its model isn't" : "their models aren't"} listed.`
    : (mayEdit.value ? 'Models are listed when all their 3D files fit this printer, whole or in batches.' : 'Models are listed when all their 3D files fit this printer. A file is measured the first time someone who can change its model opens it.') };
}
async function measureNow() {
  if (fitsNote.value.measuring) return;
  fitsNote.value.measuring = true;
  const { measureFile } = await import('../viewer/loaders.js');
  const tried = new Set();
  let done = 0;
  let failed = 0;
  let totalToDo = 0;
  try {
    for (;;) {
      const res = await api('/api/files/unmeasured');
      if (!totalToDo) totalToDo = res.total || 0;
      const todo = (res.files || []).filter(f => !tried.has(f.id));
      if (!todo.length) break;
      for (const f of todo) {
        tried.add(f.id);
        fitsNote.value.text = `Measuring ${f.original_name} (${done + failed + 1} of ${Math.max(totalToDo, done + failed + 1)})…`;
        try {
          const size = BedCheck.cleanSize(await measureFile(f));
          if (!size) throw new Error('No size');
          await api(`/api/files/${Number(f.id)}/size`, { method: 'PUT', body: JSON.stringify({ ...size, up_axis: f.up_axis || null }) });
          done++;
        } catch (e) {
          failed++;
        }
      }
    }
  } catch (e) {
    notify(e.message || 'Could not measure the files', 'error');
  }
  notify(failed ? `Measured ${done} files. ${failed} could not be measured.` : `Measured ${countOf(done, 'file')}`, failed ? 'error' : 'success');
  await load(false);
  await loadFitsNote();
  if (failed) fitsNote.value.text = `${countOf(failed, 'file')} could not be measured, so ${failed === 1 ? "its model isn't" : "their models aren't"} listed.`;
}
</script>

<template>
  <div class="models">
    <div class="models__head">
      <div class="models__titles">
        <h1 class="models__title">{{ title }}</h1>
        <span class="models__count" data-test="models-count">{{ loading && !models.length ? '' : countText }}</span>
        <span v-if="storage && !(loading && !models.length)" class="models__size" data-test="models-size">{{ sizeText(storage) }}</span>
      </div>
      <div class="models__actions">
        <v-btn v-if="mayAdd" variant="outlined" :prepend-icon="mdiLinkVariant" class="models__action" data-test="models-add-link" @click="openNew(true)">{{ phone ? 'Link' : 'Add from link' }}</v-btn>
        <v-btn v-if="mayAdd" color="primary" variant="flat" :prepend-icon="mdiPlus" class="models__action" data-test="models-new" @click="openNew(false)">New model</v-btn>
        <v-menu v-if="mayImport || mayCheck" location="bottom end">
          <template #activator="{ props: menu }">
            <v-btn v-bind="menu" icon variant="text" aria-label="More for the library" data-test="models-more-actions"><v-icon :icon="mdiDotsVertical" /></v-btn>
          </template>
          <v-list density="compact">
            <v-list-item v-if="mayImport" :prepend-icon="mdiFolderDownloadOutline" title="Import Folder" subtitle="Copy models from a folder or USB drive" data-test="models-import" @click="importing = true" />
            <v-list-item v-if="mayCheck" :prepend-icon="mdiCheckDecagramOutline" title="Check Library" subtitle="Check every file is still in the store" :disabled="checking" data-test="models-check" @click="checkLibrary" />
          </v-list>
        </v-menu>
      </div>
    </div>

    <div class="models__bar">
      <v-text-field ref="searchBox" v-model="search" :prepend-inner-icon="mdiMagnify" :placeholder="phone ? 'Search models' : 'Search models, tags, categories…'" clearable hide-details density="comfortable" variant="solo-filled" flat class="models__search" data-test="models-search" @click:clear="search = ''">
        <template v-if="!phone" #append-inner><kbd class="models__kbd">Ctrl K</kbd></template>
      </v-text-field>
      <v-select :model-value="filters.sort" :items="SORTS" item-title="label" item-value="id" label="Order" hide-details density="comfortable" class="models__sort" data-test="models-sort" @update:model-value="v => setQuery({ sort: v === 'updated' ? null : v })" />
      <v-btn-toggle :model-value="view" mandatory density="comfortable" variant="outlined" divided class="models__views" data-test="models-view" @update:model-value="v => { if (v) view = v; }">
        <v-btn value="grid" :icon="mdiViewGridOutline" aria-label="Grid" title="Grid" data-test="models-view-grid" />
        <v-btn value="list" :icon="mdiViewListOutline" aria-label="List" title="List" data-test="models-view-list" />
        <v-btn v-if="session.user && foldersOn" value="folders" :icon="mdiFolderOutline" aria-label="Folders" title="Folders" data-test="models-view-folders" />
      </v-btn-toggle>
    </div>

    <div class="models__chips" data-test="models-filters">
      <v-menu v-for="c in chips" :key="c.key" location="bottom start" max-height="360">
        <template #activator="{ props: menu }">
          <v-chip v-bind="menu" :variant="c.value ? 'flat' : 'outlined'" :color="c.value ? 'primary' : undefined" :append-icon="mdiMenuDown" class="models__chip" :data-test="`models-${c.key}`">{{ c.text }}</v-chip>
        </template>
        <v-list density="compact" :data-test="`models-${c.key}-list`">
          <v-list-item :title="`Any ${c.label === 'Added by' ? 'account' : c.label === 'Fits on' ? 'printer' : c.label.toLowerCase()}`" :active="!c.value" @click="setQuery({ [c.key]: null })" />
          <v-list-item v-for="i in c.items" :key="i.id" :title="i.name" :active="c.value === i.id" @click="setQuery({ [c.key]: i.id })" />
        </v-list>
      </v-menu>
      <span class="models__sep" aria-hidden="true" />
      <v-chip-group :model-value="filters.format" selected-class="models__format--on" class="models__formats" data-test="models-formats" @update:model-value="v => setQuery({ format: v || null })">
        <v-chip v-for="f in FORMATS" :key="f" :value="f" size="small" variant="outlined" filter :data-test="`models-format-${f}`">{{ FORMAT_LABELS[f] || f.toUpperCase() }}</v-chip>
      </v-chip-group>
      <v-btn v-if="filtered" variant="text" size="small" :prepend-icon="mdiFilterRemoveOutline" data-test="models-clear" @click="clearFilters">Clear</v-btn>
      <v-btn v-if="filtered && session.user" variant="text" size="small" :prepend-icon="mdiAutoFix" :to="saveSearch" title="Make a smart collection that always holds the models this search finds" data-test="models-save-search">Save search</v-btn>
    </div>

    <p v-if="filters.fits && fitsNote.text" class="models__fits" data-test="models-fits-note">
      {{ fitsNote.text }}
      <v-btn v-if="fitsNote.unmeasured && !fitsNote.measuring" size="small" variant="tonal" data-test="models-measure" @click="measureNow">Measure now</v-btn>
    </p>

    <FoldersView v-if="showFolders" :path="String(route.query.path || '')" :sort="route.query.sort ? filters.sort : 'name'" :card-width="cardWidth" @open="p => setQuery({ path: p || null })" />

    <template v-else>
    <div v-if="maySelect && models.length" class="models__select">
      <v-btn v-if="!selecting" variant="text" size="small" :prepend-icon="mdiCheckboxMultipleMarkedOutline" data-test="models-select" @click="selecting = true">Select</v-btn>
      <template v-else>
        <v-btn variant="text" size="small" data-test="models-select-all" @click="selectAll">Select all</v-btn>
        <v-btn variant="text" size="small" data-test="models-select-done" @click="clearSelection">Done</v-btn>
        <span class="models__hint">{{ phone ? 'Tap models to pick them.' : 'Click models to pick them; Shift picks a run.' }}</span>
      </template>
    </div>

    <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>
    <v-progress-linear v-if="loading && !models.length" indeterminate color="primary" data-test="page-loading" />
    <div v-if="!loading && !error && !models.length" class="models__empty" data-test="models-empty">
      <strong>No models found</strong>
      <span>{{ filtered ? 'Try other filters, or clear them.' : 'Add a model, or import a folder.' }}</span>
    </div>

    <div class="models__grid" :class="{ 'models__grid--list': view === 'list' }" data-test="models-grid">
      <ModelCard
        v-for="m in models" :key="m.id" :model="m" :show="show" :list="view === 'list'"
        :selectable="maySelect" :selecting="selecting || selected.length > 0" :selected="isSelected(m.id)"
        :can-collect="mayCollect" :logged-in="Boolean(session.user)"
        @toggle="e => toggle(m, e)" @preview="preview = { open: true, id: m.id, name: m.name }" @collections="collect = { open: true, model: m }" @filter="filterFrom"
      />
    </div>

    <v-btn v-if="page < pages" variant="tonal" :loading="loading" class="models__more" data-test="models-more" @click="load(true)">Show more</v-btn>
    <div v-if="pages > 1 || page > 1" class="models__per-page">
      <v-select :model-value="filters.limit" :items="PER_PAGE.map(n => ({ title: `${n} at a time`, value: n }))" hide-details density="compact" variant="plain" data-test="models-limit" @update:model-value="v => setQuery({ limit: v === 48 ? null : v })" />
    </div>

    </template>

    <div v-if="selected.length && !showFolders" class="models__bulk" role="toolbar" aria-label="Selected models" data-test="models-bulk">
      <span class="models__bulk-count">{{ selectedText }}</span>
      <v-btn v-if="mayEdit" variant="text" :prepend-icon="mdiTagOutline" data-test="bulk-tag" @click="openBulk('tag')">Tag</v-btn>
      <v-btn v-if="mayEdit" variant="text" :prepend-icon="mdiShapeOutline" data-test="bulk-category" @click="openBulk('category')">Category</v-btn>
      <v-btn v-if="mayCollect" variant="text" :prepend-icon="mdiFolderPlusOutline" data-test="bulk-collection" @click="openBulk('collection')">Collection</v-btn>
      <v-btn v-if="mayEdit && aiOn" variant="text" :prepend-icon="mdiCreationOutline" data-test="bulk-suggest" @click="openSuggest([...selected])">Suggest tags</v-btn>
      <v-btn v-if="mayDelete" variant="text" color="error" :prepend-icon="mdiDeleteOutline" data-test="bulk-delete" @click="openBulk('delete')">Delete</v-btn>
      <v-btn icon variant="text" size="small" aria-label="Clear the selection" data-test="bulk-clear" @click="clearSelection"><v-icon :icon="mdiClose" /></v-btn>
    </div>

    <BulkDialog v-model="bulk.open" :kind="bulk.kind" :ids="selected" @done="bulkDone" />
    <NewModelDialog v-model="adding.open" :link="adding.link" @created="added" />
    <FolderImportDialog v-if="mayImport" v-model="importing" @changed="added" />
    <SuggestTagsDialog v-model="suggesting.open" :models="suggesting.models" @changed="suggested" />
    <QuickPreview v-model="preview.open" :model-id="preview.id" :name="preview.name" />
    <CollectionsDialog v-if="collect.model" v-model="collect.open" :model="collect.model" @saved="load(false)" />
  </div>
</template>

<style scoped>
.models {
  max-width: var(--ll-page-max-width);
  margin: 0 auto;
  padding: var(--ll-space-5) var(--ll-space-6) var(--ll-space-7);
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-3);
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
  font-size: 28px;
  font-weight: 700;
  overflow-wrap: anywhere;
}
.models__count,
.models__size {
  color: rgb(var(--v-theme-on-surface-variant));
  white-space: nowrap;
}
.models__actions {
  display: flex;
  align-items: center;
  gap: var(--ll-space-2);
}
.models__action,
.models__more {
  min-height: var(--ll-touch-target);
}
.models__bar {
  display: flex;
  align-items: center;
  gap: var(--ll-space-3);
}
.models__search {
  flex: 1;
  min-width: 0;
}
.models__kbd {
  padding: 1px 6px;
  border-radius: var(--ll-radius-sm);
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  font: inherit;
  font-size: var(--ll-text-xs);
  color: rgb(var(--v-theme-on-surface-variant));
}
.models__sort {
  flex: 0 0 180px;
}
.models__views {
  flex: none;
}
.models__chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-2);
}
.models__chip {
  min-height: 32px;
}
.models__sep {
  width: 1px;
  height: 24px;
  background: rgba(var(--v-border-color), var(--v-border-opacity));
}
.models__formats :deep(.v-slide-group__content) {
  flex-wrap: wrap;
}
.models__format--on {
  color: rgb(var(--v-theme-primary));
}
.models__fits {
  margin: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-2);
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.models__select {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-1);
}
.models__hint {
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.models__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--ll-space-1);
  padding: var(--ll-space-7) 0;
  color: rgb(var(--v-theme-on-surface-variant));
}
.models__empty strong {
  color: rgb(var(--v-theme-on-surface));
}
.models__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(v-bind(cardWidth), 1fr));
  gap: var(--ll-space-4);
}
.models__grid--list {
  grid-template-columns: 1fr;
  gap: var(--ll-space-2);
}
.models__more {
  align-self: center;
  min-width: 160px;
}
.models__per-page {
  align-self: center;
  width: 160px;
}
.models__bulk {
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
.models__bulk-count {
  padding: 0 var(--ll-space-2);
  font-weight: 600;
}
@media (max-width: 959px) {
  .models__bar {
    flex-wrap: wrap;
  }
  .models__search {
    flex-basis: 100%;
  }
  .models__sort {
    flex: 1 1 160px;
  }
}
@media (max-width: 599px) {
  .models {
    padding: var(--ll-space-3) var(--ll-space-3) 96px;
  }
  .models__title {
    font-size: var(--ll-text-xl);
  }
  .models__grid:not(.models__grid--list) {
    grid-template-columns: repeat(v-bind(phoneColumns), minmax(0, 1fr));
    gap: var(--ll-space-2);
  }
  .models__sep {
    display: none;
  }
  .models__bulk {
    bottom: 72px;
  }
}
</style>
