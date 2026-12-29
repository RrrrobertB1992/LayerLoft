<!--
  The Folders view of the Models page (issue #67), with everything today's has: one
  folder per category and one per model in LayerLoft's own library, the tree beside
  them (not on a phone), the path back up, the folders and files as cards (a folder
  with up to four pictures, a file with its picture or a 3D drawing and what the
  slicer wrote in it), the count, a filter, and the Models order. A file opens in a
  window with its preview and Download, and a model's folder links to its page.
  Those who may organize the library can make a category, pick items (one by one or
  all) to move, tag, categorize or delete them, and drag items onto a folder.
-->
<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useDisplay } from 'vuetify';
import {
  mdiFolderOutline, mdiHomeOutline, mdiChevronRight, mdiFolderPlusOutline, mdiOpenInNew, mdiMagnify, mdiCubeOutline,
  mdiPrinter3dNozzle, mdiClockOutline, mdiThermometer, mdiAdjust, mdiCheckboxMultipleMarkedOutline, mdiFolderMoveOutline,
  mdiTagOutline, mdiShapeOutline, mdiDeleteOutline, mdiClose
} from '@mdi/js';
import { api } from '../../api.js';
import { can, loadSession } from '../../session.js';
import { notify } from '../../notice.js';
import { sizeText, countOf } from '../../format.js';
import FolderTree from './FolderTree.vue';
import FileDialog from './FileDialog.vue';
import FolderBulkDialog from './FolderBulkDialog.vue';
import ModelDialog from '../model/ModelDialog.vue';

const props = defineProps({
  path: { type: String, default: '' },
  sort: { type: String, default: 'name' },
  cardWidth: { type: String, default: '220px' }
});
const emit = defineEmits(['open']);
const { width } = useDisplay();
const wide = computed(() => width.value >= 960);

const data = ref({ currentPath: '', folders: [], files: [], model_id: null, virtual: true });
const tree = ref([]);
const loading = ref(false);
const error = ref('');
const filter = ref('');
const found = ref(null); // what the filter found, across the library, as today's
const mayOrganize = computed(() => can('organizeLibrary'));
const mayDelete = computed(() => can('organizeLibrary') && can('deleteAnyModel'));
const mayCategorize = computed(() => can('editOwnModels') || can('editAnyModel'));

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const [d, t] = await Promise.all([
      api(`/api/browse${props.path ? `?path=${encodeURIComponent(props.path)}` : ''}`),
      api('/api/browse/tree').catch(() => [])
    ]);
    data.value = d;
    tree.value = Array.isArray(t) ? t : [];
    clearSelection();
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}
watch(() => props.path, () => { filter.value = ''; found.value = null; load(); });
onMounted(load);

let filterTimer = null;
watch(filter, q => {
  clearTimeout(filterTimer);
  filterTimer = setTimeout(async () => {
    const text = (q || '').trim();
    if (!text) { found.value = null; return; }
    try { found.value = await api(`/api/browse/search?q=${encodeURIComponent(text)}`); } catch (e) { found.value = { folders: [], files: [] }; }
  }, 400);
});
onBeforeUnmount(() => clearTimeout(filterTimer));

// The Models order, as today's Folders view uses it.
function sorted(items) {
  const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), undefined, { numeric: true, sensitivity: 'base' });
  const newest = key => (a, b) => String(b[key] || '').localeCompare(String(a[key] || '')) || byName(a, b);
  const most = key => (a, b) => (Number(b[key]) || 0) - (Number(a[key]) || 0) || byName(a, b);
  const cmp = {
    name: byName, updated: newest('updated_at'), created: newest('created_at'), size: most('size'), files: most('itemCount'), prints: most('print_count'),
    creator: (a, b) => (!a.creator - !b.creator) || String(a.creator || '').localeCompare(String(b.creator || ''), undefined, { sensitivity: 'base' }) || byName(a, b)
  }[props.sort] || byName;
  return items.slice().sort(cmp);
}
const shown = computed(() => {
  const d = found.value || data.value;
  return { folders: sorted(d.folders || []), files: sorted((d.files || []).filter(f => f.type !== 'image')) };
});
const counter = computed(() => `${countOf(shown.value.folders.length, 'folder')} · ${countOf(shown.value.files.length, 'file')}`);

const label = part => (part === '@store' ? 'LayerLoft Library' : part === '@none' ? 'No category' : part);
const crumbs = computed(() => {
  const parts = String(data.value.currentPath || '').split('/').filter(Boolean);
  // A model's folder is named "Husky #12" so two models called Husky stay apart; the
  // path shows the name alone, as the folder's card does.
  return parts.map((p, i) => ({ name: parts[0] === '@store' && i === 2 ? label(p).replace(/ #\d+$/, '') : label(p), path: parts.slice(0, i + 1).join('/') }));
});
const folderCount = f => {
  const n = Number(f.itemCount) || 0;
  if (f.virtual === 'category' || f.virtual === 'root') return countOf(n, 'model');
  if (f.virtual === 'model') return countOf(n, 'file');
  return countOf(n, 'item');
};
const safe = u => (typeof u === 'string' && u.startsWith('/') && !u.startsWith('//') ? u : null);
const itemPath = f => `${f.folderPath ? `${f.folderPath}/` : ''}${f.name}`;
// Every folder of the library, for Move.
const allFolders = computed(() => {
  const out = [];
  const walk = (nodes, prefix) => nodes.forEach(n => { const title = `${prefix}${label(n.name)}`; out.push({ path: n.path, title }); walk(n.children || [], `${title} › `); });
  walk(tree.value, '');
  return out;
});

// A drawing of a 3D file with no picture, as today's (not a STEP file, which needs the
// large converter, or a .gltf, which may keep its parts in other files).
// A picture that won't load (its file is gone) counts as none, so the file is drawn.
const drawings = ref({});
const broken = ref({});
const thumbOf = f => (safe(f.thumbnailUrl) && !broken.value[f.thumbnailUrl] ? f.thumbnailUrl : null);
const drawable = f => !thumbOf(f) && safe(f.url) && ['stl', '3mf', 'obj', 'amf', 'ply'].includes(f.type);
function draw(files) {
  const todo = files.filter(f => drawable(f) && !(f.url in drawings.value));
  if (!todo.length) return;
  for (const f of todo) drawings.value = { ...drawings.value, [f.url]: null };
  import('../../viewer/cardPictures.js').then(({ cardPicture }) => {
    for (const f of todo) {
      cardPicture({ id: `file:${f.url}`, file: { url: f.url, file_type: f.type, up_axis: null } }).then(p => { if (p) drawings.value = { ...drawings.value, [f.url]: p }; });
    }
  }).catch(() => {});
}
watch(() => shown.value.files, draw, { immediate: true });
function pictureFailed(f, url) {
  if (!url || drawings.value[f.url] === url) return;
  broken.value = { ...broken.value, [url]: true };
  draw([f]);
}
const folderThumbs = f => (f.thumbnails || []).filter(t => safe(t) && !broken.value[t]).slice(0, 4);
function thumbFailed(t) { broken.value = { ...broken.value, [t]: true }; }

// Picking items, to move, tag, categorize or delete them.
const selecting = ref(false);
const selected = ref([]);
const isPicked = p => selected.value.includes(p);
function pick(p) { selected.value = isPicked(p) ? selected.value.filter(x => x !== p) : [...selected.value, p]; }
function selectAll() {
  selecting.value = true;
  selected.value = [...shown.value.folders.map(f => f.path), ...shown.value.files.map(itemPath)];
}
function clearSelection() { selected.value = []; selecting.value = false; }
const bulk = ref({ open: false, kind: 'move' });
async function bulkDone(message) {
  notify(message);
  await load();
  if (bulk.value.kind === 'delete' || bulk.value.kind === 'category') loadSession();
}

function openFolder(f) {
  if (selecting.value) { pick(f.path); return; }
  emit('open', f.path);
}
const file = ref({ open: false, file: null });
function openFile(f) {
  if (selecting.value) { pick(itemPath(f)); return; }
  file.value = { open: true, file: f };
}

// Dragging an item onto a folder moves it there, as today's.
const over = ref(null);
function onDragStart(e, p) {
  if (!mayOrganize.value) return;
  e.dataTransfer.setData('text/plain', p);
  e.dataTransfer.effectAllowed = 'move';
}
async function move({ source, target }) {
  over.value = null;
  if (!source || source === target) return;
  try {
    await api('/api/browse/move', { method: 'POST', body: JSON.stringify({ source, target }) });
    notify('Moved');
    await load();
  } catch (e) {
    notify(e.message, 'error');
  }
}
function onDrop(e, target) {
  over.value = null;
  if (!mayOrganize.value) return;
  e.preventDefault();
  move({ source: e.dataTransfer.getData('text/plain'), target });
}

// A new category, at the top of LayerLoft's library.
const mkdir = ref({ open: false, name: '', busy: false, error: '' });
const canMkdir = computed(() => mayOrganize.value && data.value.currentPath === '@store');
async function makeFolder() {
  mkdir.value.error = '';
  const name = mkdir.value.name.trim();
  if (!name) { mkdir.value.error = 'Give it a name.'; return; }
  mkdir.value.busy = true;
  try {
    await api('/api/browse/mkdir', { method: 'POST', body: JSON.stringify({ parentPath: data.value.currentPath, folderName: name }) });
    mkdir.value.open = false;
    notify(`${name} is made`);
    loadSession();
    await load();
  } catch (e) {
    mkdir.value.error = e.message;
  } finally {
    mkdir.value.busy = false;
  }
}
const metaChips = f => {
  const m = f.metadata || {};
  return [[mdiClockOutline, m.printTime], [mdiAdjust, m.filamentType], [mdiThermometer, m.tempNozzle && `${m.tempNozzle}°C`]].filter(([, v]) => v);
};
</script>

<template>
  <div class="folders" data-test="folders-view">
    <aside v-if="wide && tree.length" class="folders__tree" data-test="folders-tree">
      <FolderTree :nodes="tree" :current="data.currentPath" :can-drop="mayOrganize" @open="p => emit('open', p)" @drop="move" />
    </aside>

    <div class="folders__main">
      <div class="folders__head">
        <nav class="folders__crumbs" aria-label="Folder" data-test="folders-crumbs">
          <button type="button" class="folders__crumb" @click="emit('open', '')"><v-icon :icon="mdiHomeOutline" size="16" />Home</button>
          <template v-for="(c, i) in crumbs" :key="c.path">
            <v-icon :icon="mdiChevronRight" size="16" class="folders__crumb-sep" />
            <span v-if="i === crumbs.length - 1" class="folders__crumb folders__crumb--here">{{ c.name }}</span>
            <button v-else type="button" class="folders__crumb" @click="emit('open', c.path)">{{ c.name }}</button>
          </template>
        </nav>
        <div class="folders__tools">
          <v-btn v-if="canMkdir" size="small" variant="tonal" :prepend-icon="mdiFolderPlusOutline" data-test="folders-new" @click="mkdir = { open: true, name: '', busy: false, error: '' }">New category</v-btn>
          <v-btn v-if="data.model_id" size="small" variant="tonal" :append-icon="mdiOpenInNew" :to="`/models/${Number(data.model_id)}`" data-test="folders-model">Open model page</v-btn>
          <span class="folders__count" data-test="folders-count">{{ counter }}</span>
          <v-text-field v-model="filter" :prepend-inner-icon="mdiMagnify" placeholder="Filter the library" hide-details density="compact" clearable class="folders__filter" data-test="folders-filter" @click:clear="filter = ''" />
        </div>
        <div v-if="mayOrganize && (shown.folders.length || shown.files.length)" class="folders__select">
          <v-btn v-if="!selecting" variant="text" size="small" :prepend-icon="mdiCheckboxMultipleMarkedOutline" data-test="folders-select" @click="selecting = true">Select</v-btn>
          <template v-else>
            <v-btn variant="text" size="small" data-test="folders-select-all" @click="selectAll">Select all</v-btn>
            <v-btn variant="text" size="small" @click="clearSelection">Done</v-btn>
          </template>
        </div>
      </div>

      <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>
      <v-progress-linear v-if="loading" indeterminate color="primary" />
      <div v-if="!loading && !error && !shown.folders.length && !shown.files.length" class="folders__empty" data-test="folders-empty">
        <v-icon :icon="mdiFolderOutline" size="40" />
        <strong>{{ found ? 'Nothing matches' : 'This folder is empty' }}</strong>
      </div>

      <div class="folders__grid" data-test="folders-grid">
        <v-card
          v-for="f in shown.folders" :key="f.path" variant="flat" class="item" :class="{ 'item--picked': isPicked(f.path), 'item--over': over === f.path }"
          :draggable="mayOrganize" :data-test="`folder-${f.name}`" :data-picked="isPicked(f.path) ? 'true' : 'false'"
          @click="openFolder(f)" @dragstart="onDragStart($event, f.path)" @dragover.prevent="mayOrganize && (over = f.path)" @dragleave="over = null" @drop="onDrop($event, f.path)"
        >
          <div class="item__picture">
            <div v-if="folderThumbs(f).length" class="item__thumbs" :class="`item__thumbs--${folderThumbs(f).length}`">
              <img v-for="t in folderThumbs(f)" :key="t" :src="t" alt="" loading="lazy" @error="thumbFailed(t)">
            </div>
            <div v-else class="item__none"><v-icon :icon="mdiFolderOutline" size="44" /></div>
            <v-checkbox-btn v-if="mayOrganize" :model-value="isPicked(f.path)" class="item__check" :class="{ 'item__check--shown': selecting || isPicked(f.path) }" :aria-label="`Select ${label(f.name)}`" density="compact" @click.stop="pick(f.path)" />
          </div>
          <div class="item__body">
            <div class="item__name" :title="label(f.name)">{{ label(f.name) }}</div>
            <div class="item__meta"><span>{{ folderCount(f) }}</span><span v-if="f.size">{{ sizeText(f.size) }}</span></div>
          </div>
        </v-card>

        <v-card
          v-for="f in shown.files" :key="itemPath(f)" variant="flat" class="item" :class="{ 'item--picked': isPicked(itemPath(f)) }"
          :draggable="mayOrganize" :data-test="`file-${f.name}`" :data-picked="isPicked(itemPath(f)) ? 'true' : 'false'"
          @click="openFile(f)" @dragstart="onDragStart($event, itemPath(f))"
        >
          <div class="item__picture">
            <img v-if="thumbOf(f) || drawings[f.url]" :src="thumbOf(f) || drawings[f.url]" :alt="f.name" class="item__img" :data-test="!thumbOf(f) && drawings[f.url] ? 'file-drawn' : undefined" @error="pictureFailed(f, thumbOf(f))">
            <div v-else class="item__none" :class="{ 'item__none--gcode': f.type === 'gcode' }"><v-icon :icon="f.type === 'gcode' ? mdiPrinter3dNozzle : mdiCubeOutline" size="40" /></div>
            <span class="item__type">{{ String(f.type || '').toUpperCase() }}</span>
            <v-checkbox-btn v-if="mayOrganize" :model-value="isPicked(itemPath(f))" class="item__check" :class="{ 'item__check--shown': selecting || isPicked(itemPath(f)) }" :aria-label="`Select ${f.name}`" density="compact" @click.stop="pick(itemPath(f))" />
          </div>
          <div class="item__body">
            <div class="item__name" :title="f.name">{{ f.name }}</div>
            <div v-if="found && f.folderPath" class="item__folder" :title="f.folderPath"><v-icon :icon="mdiFolderOutline" size="12" />{{ f.folderPath }}</div>
            <div class="item__meta"><span>{{ sizeText(f.size) }}</span></div>
            <div v-if="metaChips(f).length" class="item__chips">
              <span v-for="[icon, text] in metaChips(f)" :key="text" class="item__chip"><v-icon :icon="icon" size="12" />{{ text }}</span>
            </div>
          </div>
        </v-card>
      </div>
    </div>

    <div v-if="selected.length" class="folders__bulk" role="toolbar" aria-label="Selected items" data-test="folders-bulk">
      <span class="folders__bulk-count">{{ countOf(selected.length, 'item') }}</span>
      <v-btn variant="text" :prepend-icon="mdiFolderMoveOutline" data-test="folders-bulk-move" @click="bulk = { open: true, kind: 'move' }">Move</v-btn>
      <v-btn variant="text" :prepend-icon="mdiTagOutline" data-test="folders-bulk-tag" @click="bulk = { open: true, kind: 'tag' }">Tag</v-btn>
      <v-btn v-if="mayCategorize" variant="text" :prepend-icon="mdiShapeOutline" data-test="folders-bulk-category" @click="bulk = { open: true, kind: 'category' }">Category</v-btn>
      <v-btn v-if="mayDelete" variant="text" color="error" :prepend-icon="mdiDeleteOutline" data-test="folders-bulk-delete" @click="bulk = { open: true, kind: 'delete' }">Delete</v-btn>
      <v-btn icon variant="text" size="small" aria-label="Clear the selection" @click="clearSelection"><v-icon :icon="mdiClose" /></v-btn>
    </div>

    <FolderBulkDialog v-model="bulk.open" :kind="bulk.kind" :paths="selected" :folders="allFolders" @done="bulkDone" />
    <FileDialog v-model="file.open" :file="file.file" />
    <ModelDialog v-model="mkdir.open" title="New category">
      <p>A new folder at the top of LayerLoft's library is a category.</p>
      <v-text-field v-model="mkdir.name" label="Name" hide-details autofocus data-test="folders-new-name" @keyup.enter="makeFolder" />
      <v-alert v-if="mkdir.error" type="error" variant="tonal">{{ mkdir.error }}</v-alert>
      <template #actions>
        <v-btn variant="text" @click="mkdir.open = false">Cancel</v-btn>
        <v-btn color="primary" variant="flat" :loading="mkdir.busy" data-test="folders-new-save" @click="makeFolder">Make it</v-btn>
      </template>
    </ModelDialog>
  </div>
</template>

<style scoped>
.folders {
  display: flex;
  gap: var(--ll-space-4);
  align-items: flex-start;
}
.folders__tree {
  flex: 0 0 260px;
  position: sticky;
  top: var(--ll-space-3);
  max-height: calc(100vh - 120px);
  overflow: auto;
  padding: var(--ll-space-2);
  border-radius: var(--ll-radius-lg);
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.folders__main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-3);
}
.folders__head {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
}
.folders__crumbs {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px;
}
.folders__crumb {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 32px;
  padding: 0 4px;
  border: 0;
  background: none;
  font: inherit;
  color: rgb(var(--v-theme-primary));
  cursor: pointer;
}
.folders__crumb--here {
  color: rgb(var(--v-theme-on-surface));
  font-weight: 600;
  cursor: default;
}
.folders__crumb-sep {
  color: rgb(var(--v-theme-on-surface-variant));
}
.folders__tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-2);
}
.folders__count {
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
  white-space: nowrap;
}
.folders__filter {
  flex: 0 1 260px;
  margin-left: auto;
}
.folders__select {
  display: flex;
  gap: var(--ll-space-1);
}
.folders__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--ll-space-1);
  padding: var(--ll-space-7) 0;
  color: rgb(var(--v-theme-on-surface-variant));
}
.folders__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(v-bind('props.cardWidth'), 1fr));
  gap: var(--ll-space-4);
}
.item {
  display: flex;
  flex-direction: column;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  overflow: hidden;
  cursor: pointer;
}
.item--picked {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: -2px;
}
.item--over {
  outline: 2px dashed rgb(var(--v-theme-primary));
  outline-offset: -2px;
}
.item__picture {
  position: relative;
  aspect-ratio: 1;
  background: rgb(var(--v-theme-surface-variant));
}
.item__img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.item__thumbs {
  display: grid;
  width: 100%;
  height: 100%;
  gap: 1px;
}
.item__thumbs img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  min-height: 0;
}
.item__thumbs--2 { grid-template-columns: 1fr 1fr; }
.item__thumbs--3 { grid-template-columns: 1fr 1fr; grid-template-rows: 1fr 1fr; }
.item__thumbs--3 img:nth-child(3) { grid-column: span 2; }
.item__thumbs--4 { grid-template-columns: 1fr 1fr; grid-template-rows: 1fr 1fr; }
.item__none {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: rgb(var(--v-theme-on-surface-variant));
}
.item__none--gcode {
  color: rgb(var(--v-theme-warning));
}
.item__type {
  position: absolute;
  left: var(--ll-space-2);
  bottom: var(--ll-space-2);
  padding: 1px 6px;
  border-radius: var(--ll-radius-sm);
  background: rgba(0, 0, 0, 0.6);
  color: #ffffff;
  font-size: 10px;
  font-weight: 700;
}
.item__check {
  position: absolute;
  top: 2px;
  left: 2px;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.45);
  color: #ffffff;
  opacity: 0;
}
.item:hover .item__check,
.item__check--shown {
  opacity: 1;
}
@media (hover: none) {
  .item__check:not(.item__check--shown) {
    display: none;
  }
}
.item__body {
  padding: var(--ll-space-2) var(--ll-space-3);
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.item__name {
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.item__folder,
.item__meta {
  display: flex;
  align-items: center;
  gap: var(--ll-space-2);
  font-size: var(--ll-text-xs);
  color: rgb(var(--v-theme-on-surface-variant));
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.item__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.item__chip {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 0 4px;
  border-radius: var(--ll-radius-sm);
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  font-size: 10px;
  color: rgb(var(--v-theme-on-surface-variant));
}
.folders__bulk {
  position: fixed;
  left: 50%;
  transform: translateX(-50%);
  bottom: var(--ll-space-4);
  z-index: 5;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: var(--ll-space-1);
  max-width: calc(100vw - 24px);
  width: max-content;
  padding: var(--ll-space-1) var(--ll-space-2);
  border-radius: var(--ll-radius-lg);
  background: rgb(var(--v-theme-surface-bright));
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.45);
}
.folders__bulk-count {
  padding: 0 var(--ll-space-2);
  font-weight: 600;
}
@media (max-width: 599px) {
  .folders__grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--ll-space-2);
  }
  .folders__filter {
    flex: 1 1 100%;
    margin-left: 0;
  }
  .folders__bulk {
    bottom: 72px;
  }
}
</style>
