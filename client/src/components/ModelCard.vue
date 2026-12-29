<!--
  One model on the Models page (issue #67), laid out like the mockup: its picture with
  its file types, its name, creator and category, how many times it was printed and,
  as each person picks in Settings, Look, its file count and whether it was printed.
  It has everything today's card has: a box to select it (for the actions on many
  models), the version count, and Quick 3D preview, Add to collection and Download
  in its menu. A click on its category or a file type shows only those. In the List
  view it is a row. It opens the model's newest version.
-->
<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { mdiCubeOutline, mdiPrinter3dNozzle, mdiFileMultipleOutline, mdiDotsVertical, mdiRotate3dVariant, mdiFolderPlusOutline, mdiDownload, mdiFolderRemoveOutline } from '@mdi/js';
import CategoryDot from './CategoryDot.vue';
import { canEditModel } from '../session.js';

const props = defineProps({
  model: { type: Object, required: true },
  show: { type: Object, default: () => ({ formats: true, fileCount: true, printed: true }) },
  list: { type: Boolean, default: false },
  // Whether this account may select models (to change or delete many at once).
  selectable: { type: Boolean, default: false },
  // While picking models, a click selects instead of opening.
  selecting: { type: Boolean, default: false },
  selected: { type: Boolean, default: false },
  canCollect: { type: Boolean, default: false },
  loggedIn: { type: Boolean, default: false },
  // On a collection's page: Remove from this collection (the model stays in the library).
  removable: { type: Boolean, default: false }
});
const emit = defineEmits(['toggle', 'preview', 'collections', 'filter', 'remove']);

// A picture served by LayerLoft itself, or one drawn here from the model's 3D file
// (as today's cards do), or none.
// A picture that won't load (its file is gone) counts as none, so the card is drawn.
const drawn = ref(null);
const broken = ref(false);
const own = computed(() => {
  const t = props.model.thumbnail;
  return !broken.value && typeof t === 'string' && t.startsWith('/') && !t.startsWith('//') ? t : null;
});
const picture = computed(() => own.value || drawn.value);
const root = ref(null);
let watcher = null;
let gone = false;
let asked = false;
function wantDrawn() {
  const m = props.model;
  const url = typeof m.stl_file === 'string' && m.stl_file.startsWith('/') && !m.stl_file.startsWith('//') ? m.stl_file : null;
  if (!url || !m.stl_file_type || asked) return;
  asked = true;
  // Loaded only when a card needs it, so pages without such cards stay small.
  import('../viewer/cardPictures.js').then(({ cardPicture }) => cardPicture({
    id: m.id,
    file: { url, file_type: m.stl_file_type, mtl_files: m.mtl_files || [], gltf_files: m.gltf_files || [], up_axis: m.up_axis },
    save: canEditModel(m),
    wanted: () => !gone
  })).then(p => { if (p && !gone) drawn.value = p; }).catch(() => {});
}
function watchForDrawing() {
  if (picture.value || !props.model.stl_file) return;
  const el = root.value && root.value.$el;
  if (!el || typeof IntersectionObserver === 'undefined') { wantDrawn(); return; }
  watcher = new IntersectionObserver(entries => {
    if (entries.some(e => e.isIntersecting)) { watcher.disconnect(); watcher = null; wantDrawn(); }
  }, { rootMargin: '200px' });
  watcher.observe(el);
}
onMounted(watchForDrawing);
function pictureFailed() {
  if (!own.value) return;
  broken.value = true;
  watchForDrawing();
}
onBeforeUnmount(() => { gone = true; if (watcher) watcher.disconnect(); });
const formats = computed(() => (props.model.file_types || []).filter(t => typeof t === 'string').map(t => t.toLowerCase()).slice(0, 4));
const to = computed(() => `/models/${Number(props.model.latest_version_id || props.model.id)}`);
const versions = computed(() => (Number(props.model.version_count) > 0 ? Number(props.model.version_count) + 1 : 0));
const prints = computed(() => Number(props.model.print_count) || 0);

// Shift, Ctrl or Cmd and a click select, as on today's page; so does any click while picking.
function onClick(e) {
  if (!props.selectable) return;
  if (props.selecting || e.shiftKey || e.ctrlKey || e.metaKey) {
    e.preventDefault();
    e.stopPropagation();
    emit('toggle', { shift: e.shiftKey });
  }
}
</script>

<template>
  <v-card ref="root" :to="to" class="card" :class="{ 'card--list': props.list, 'card--selected': props.selected }" variant="flat" :data-test="`model-card-${props.model.id}`" :data-selected="props.selected ? 'true' : 'false'" @click.capture="onClick">
    <div class="card__picture">
      <v-img v-if="picture" :src="picture" :alt="props.model.name" cover aspect-ratio="1" class="card__img" :data-test="drawn && picture === drawn ? 'card-drawn' : undefined" @error="pictureFailed" />
      <div v-else class="card__none" aria-hidden="true"><v-icon :icon="mdiCubeOutline" :size="props.list ? 24 : 48" /></div>
      <div v-if="props.show.formats && formats.length && !props.list" class="card__badges">
        <button v-for="f in formats" :key="f" type="button" class="card__badge" :title="`Only models with a ${f.toUpperCase()} file`" data-test="card-format" @click.stop.prevent="emit('filter', { format: f })">{{ f.toUpperCase() }}</button>
      </div>
      <v-chip v-if="props.show.printed && props.model.has_printed && !props.list" size="x-small" color="success" variant="flat" :prepend-icon="mdiPrinter3dNozzle" class="card__printed" data-test="card-printed">Printed</v-chip>
      <v-checkbox-btn v-if="props.selectable" :model-value="props.selected" class="card__check" :class="{ 'card__check--shown': props.selecting || props.selected }" :aria-label="`Select ${props.model.name}`" density="compact" data-test="card-select" @click.stop.prevent="emit('toggle', { shift: $event.shiftKey })" />
    </div>
    <div class="card__body">
      <div class="card__top">
        <div class="card__name" :title="props.model.name">{{ props.model.name }}</div>
        <span v-if="versions" class="card__version" :title="`${versions} versions`" data-test="card-versions">v{{ versions }}</span>
        <v-menu location="bottom end">
          <template #activator="{ props: menu }">
            <v-btn v-bind="menu" icon variant="text" size="x-small" class="card__more" :aria-label="`More for ${props.model.name}`" data-test="card-more" @click.stop.prevent><v-icon :icon="mdiDotsVertical" /></v-btn>
          </template>
          <v-list density="compact">
            <v-list-item :prepend-icon="mdiRotate3dVariant" title="Quick 3D preview" data-test="card-preview" @click="emit('preview')" />
            <v-list-item v-if="props.canCollect" :prepend-icon="mdiFolderPlusOutline" title="Add to collection" data-test="card-collections" @click="emit('collections')" />
            <v-list-item v-if="props.loggedIn" :prepend-icon="mdiDownload" title="Download all files (.zip)" :href="`/api/models/${Number(props.model.id)}/download`" data-test="card-download" />
            <v-list-item v-if="props.removable" :prepend-icon="mdiFolderRemoveOutline" title="Remove from this collection" data-test="card-remove" @click="emit('remove')" />
          </v-list>
        </v-menu>
      </div>
      <div v-if="props.model.creator" class="card__creator">by {{ props.model.creator }}</div>
      <div class="card__meta">
        <button v-if="props.model.category_name" type="button" class="card__category" :title="`Only ${props.model.category_name}`" data-test="card-category" @click.stop.prevent="emit('filter', { category: String(props.model.category_id) })">
          <CategoryDot :color="props.model.category_color || ''" />
          <span class="card__category-name">{{ props.model.category_name }}</span>
        </button>
        <template v-if="props.list && props.show.formats">
          <button v-for="f in formats" :key="f" type="button" class="card__badge card__badge--inline" data-test="card-format" @click.stop.prevent="emit('filter', { format: f })">{{ f.toUpperCase() }}</button>
        </template>
        <span class="card__stats">
          <span v-if="prints" class="card__prints" :title="`Printed ${prints} ${prints === 1 ? 'time' : 'times'}`" data-test="card-prints"><v-icon :icon="mdiPrinter3dNozzle" size="14" />{{ prints }}</span>
          <span v-else-if="props.list && props.show.printed" class="card__unprinted">Not printed</span>
          <span v-if="props.show.fileCount" class="card__files" data-test="card-file-count"><v-icon :icon="mdiFileMultipleOutline" size="14" />{{ props.model.file_count || 0 }}</span>
        </span>
      </div>
    </div>
  </v-card>
</template>

<style scoped>
.card {
  display: flex;
  flex-direction: column;
  height: 100%;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  overflow: hidden;
}
.card--selected {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: -2px;
}
.card__picture {
  position: relative;
  aspect-ratio: 1;
  background: rgb(var(--v-theme-surface-variant));
}
.card__img {
  width: 100%;
  height: 100%;
}
.card__none {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: rgb(var(--v-theme-on-surface-variant));
}
.card__badges {
  position: absolute;
  left: var(--ll-space-2);
  bottom: var(--ll-space-2);
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.card__badge {
  padding: 1px 6px;
  border: 0;
  border-radius: var(--ll-radius-sm);
  background: rgba(0, 0, 0, 0.6);
  color: #ffffff;
  font: inherit;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.03em;
  cursor: pointer;
}
.card__badge--inline {
  background: transparent;
  color: rgb(var(--v-theme-on-surface-variant));
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.card__printed {
  position: absolute;
  top: var(--ll-space-2);
  right: var(--ll-space-2);
}
.card__check {
  position: absolute;
  top: 2px;
  left: 2px;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.45);
  color: #ffffff;
  opacity: 0;
  transition: opacity 0.15s;
}
.card:hover .card__check,
.card__check:focus-within,
.card__check--shown {
  opacity: 1;
}
@media (hover: none) {
  .card__check:not(.card__check--shown) {
    display: none;
  }
}
.card__body {
  padding: var(--ll-space-2) var(--ll-space-2) var(--ll-space-2) var(--ll-space-3);
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.card__top {
  display: flex;
  align-items: center;
  gap: var(--ll-space-1);
  min-width: 0;
}
.card__name {
  flex: 1;
  min-width: 0;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.card__version {
  flex: none;
  padding: 0 5px;
  border-radius: var(--ll-radius-sm);
  font-size: 10px;
  font-weight: 700;
  color: rgb(var(--v-theme-success));
  border: 1px solid rgba(var(--v-theme-success), 0.4);
}
.card__more {
  flex: none;
  margin-right: -4px;
}
.card__creator {
  font-size: var(--ll-text-xs);
  color: rgb(var(--v-theme-on-surface-variant));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.card__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-1) var(--ll-space-2);
  font-size: var(--ll-text-xs);
  color: rgb(var(--v-theme-on-surface-variant));
  min-width: 0;
}
.card__category {
  display: inline-flex;
  align-items: center;
  gap: var(--ll-space-1);
  min-width: 0;
  max-width: 100%;
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  color: inherit;
  cursor: pointer;
}
.card__category-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.card__stats {
  display: inline-flex;
  align-items: center;
  gap: var(--ll-space-2);
  margin-left: auto;
}
.card__prints,
.card__files {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
.card__prints {
  color: rgb(var(--v-theme-success));
}

/* The List view: a row with a small picture. */
.card--list {
  flex-direction: row;
  align-items: center;
  height: auto;
}
.card--list .card__picture {
  width: 64px;
  flex: none;
}
.card--list .card__check {
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
}
.card--list .card__body {
  flex: 1;
  flex-direction: row;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-1) var(--ll-space-4);
  padding: var(--ll-space-2) var(--ll-space-3);
}
.card--list .card__top {
  flex: 1 1 220px;
}
.card--list .card__creator {
  flex: 0 1 160px;
}
.card--list .card__meta {
  flex: 1 1 280px;
}
</style>
