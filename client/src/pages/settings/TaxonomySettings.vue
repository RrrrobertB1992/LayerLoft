<!--
  Settings, Library (issue #67): the site's Categories, Tags and Materials, one part
  each (the route gives `kind`). Everything today's tabs have (public/js/components.js,
  taxonomyTab): the count, an Add box (Enter adds) for those who may manage them, a
  category's color from the color picker under the Add box, the default material for
  new prints (kept in this browser), a Find box on a long list, each row's uses, Edit
  (name, and a category's color) and Delete with what it does to the models or prints.
  The materials that come with LayerLoft stay as they are.
-->
<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useDisplay } from 'vuetify';
import { mdiPlus, mdiPencilOutline, mdiDeleteOutline, mdiMagnify, mdiChevronDown, mdiChevronUp } from '@mdi/js';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import { can, loadSession, sessionReady } from '../../session.js';
import { DEFAULT_COLOR } from '../../color.js';
import SettingsSection from '../../components/SettingsSection.vue';
import CategoryDot from '../../components/CategoryDot.vue';
import ColorPicker from '../../components/settings/ColorPicker.vue';
import ModelDialog from '../../components/model/ModelDialog.vue';

const props = defineProps({ kind: { type: String, required: true } });
const { width } = useDisplay();
const phone = computed(() => width.value < 600);

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const WORDS = {
  categories: {
    title: 'Categories', one: 'category', none: 'No categories yet.',
    text: 'Each model has one category. The menu lists them, and they sort the Folders view.',
    uses: n => plural(n, 'model', 'models'), usesNone: 'No models',
    deleteNote: n => (n ? `${n} ${n === 1 ? 'model loses' : 'models lose'} this category and ${n === 1 ? 'goes' : 'go'} back to no category. The models stay.` : 'No model uses it.')
  },
  tags: {
    title: 'Tags', one: 'tag', none: 'No tags yet.',
    text: 'A model can have any number of tags, to find it by.',
    uses: n => plural(n, 'model', 'models'), usesNone: 'No models',
    deleteNote: n => (n ? `It is taken off ${plural(n, 'model', 'models')}. The models stay.` : 'No model uses it.')
  },
  materials: {
    title: 'Materials', one: 'material', none: 'No materials yet.',
    text: 'The materials you can pick when you log a print.',
    uses: n => `Used in ${plural(n, 'print', 'prints')}`, usesNone: 'Not used yet',
    deleteNote: n => (n ? `${n} logged ${n === 1 ? 'print keeps' : 'prints keep'} their entry, without a material.` : 'No logged print uses it.')
  }
};
const w = computed(() => WORDS[props.kind] || WORDS.tags);
const Cap = s => s[0].toUpperCase() + s.slice(1);
const usesOf = item => Number(props.kind === 'materials' ? item.usage_count : item.model_count) || 0;

const items = ref([]);
const loaded = ref(false);
const loadError = ref('');
const admin = computed(() => can('manageTaxonomy'));

async function fetchItems() {
  const list = await api(`/api/${props.kind}`);
  items.value = Array.isArray(list) ? list : [];
}
async function load() {
  loadError.value = '';
  try {
    await sessionReady();
    await fetchItems();
  } catch (e) {
    loadError.value = e.message;
  } finally {
    loaded.value = true;
  }
}
onMounted(load);
watch(() => props.kind, () => { loaded.value = false; items.value = []; find.value = ''; load(); });

// After a change: the list again, and the menu's categories.
async function refresh() {
  await fetchItems().catch(() => {});
  if (props.kind === 'categories') loadSession();
}

// ── Find box, on a list longer than 8 ──
const find = ref('');
const shown = computed(() => {
  const q = find.value.trim().toLowerCase();
  return q ? items.value.filter(i => String(i.name).toLowerCase().includes(q)) : items.value;
});

// ── Add ──
const newName = ref('');
const newColor = ref(DEFAULT_COLOR);
const colorOpen = ref(false);
const adding = ref(false);
const addError = ref('');
const addInput = ref(null);
const duplicate = (msg, name) => (msg === 'Already exists' || /already exists/i.test(msg) ? `There is already a ${w.value.one} called "${name}".` : msg);

async function add() {
  const name = newName.value.trim();
  addError.value = '';
  if (!name) {
    addError.value = `Type a name for the new ${w.value.one}.`;
    addInput.value?.focus();
    return;
  }
  adding.value = true;
  try {
    const body = { name };
    if (props.kind === 'categories') body.color = newColor.value;
    await api(`/api/${props.kind}`, { method: 'POST', body: JSON.stringify(body) });
    newName.value = '';
    // The color stays chosen for the next one; its picker closes.
    colorOpen.value = false;
    notify(`${Cap(w.value.one)} "${name}" added`);
    await refresh();
    await nextTick();
    addInput.value?.focus();
  } catch (e) {
    addError.value = duplicate(e.message, name);
  } finally {
    adding.value = false;
  }
}

// ── The default material for new prints, kept in this browser (as today's) ──
const defaultMaterial = ref((() => { try { return localStorage.getItem('gv_default_material') || 'PLA'; } catch (e) { return 'PLA'; } })());
const materialItems = computed(() => items.value.map(m => ({ title: m.name, value: String(m.id) })));
const pickedDefault = computed({
  get() {
    const d = String(defaultMaterial.value);
    const m = items.value.find(x => String(x.id) === d || String(x.name).toLowerCase() === d.toLowerCase());
    return m ? String(m.id) : null;
  },
  set(id) {
    defaultMaterial.value = String(id);
    try { localStorage.setItem('gv_default_material', String(id)); } catch (e) { /* this browser keeps nothing */ }
    const m = items.value.find(x => String(x.id) === String(id));
    notify(`New prints start with ${m ? m.name : 'that material'}`);
  }
});

// ── Edit ──
const editOpen = ref(false);
const editing = ref(null);
const editName = ref('');
const editColor = ref(DEFAULT_COLOR);
const editError = ref('');
const saving = ref(false);
const editNote = computed(() => {
  const item = editing.value;
  if (!item) return '';
  const n = usesOf(item);
  const note = props.kind === 'materials'
    ? (n ? `The ${plural(n, 'logged print', 'logged prints')} that use it show the new name.` : '')
    : (n ? `The ${plural(n, 'model', 'models')} with this ${w.value.one} keep it, under the new name.` : '');
  const rules = props.kind === 'materials' ? '' : 'Automatic sorting rules that name the old name keep using it until you change them.';
  return [note, rules].filter(Boolean).join(' ');
});

async function openEdit(item) {
  // Read again, in case it changed or was deleted meanwhile.
  await fetchItems().catch(() => {});
  const fresh = items.value.find(i => Number(i.id) === Number(item.id));
  if (!fresh) {
    notify(`That ${w.value.one} was deleted.`, 'error');
    return;
  }
  editing.value = fresh;
  editName.value = fresh.name;
  editColor.value = fresh.color || DEFAULT_COLOR;
  editError.value = '';
  editOpen.value = true;
}

async function saveEdit() {
  const name = editName.value.trim();
  editError.value = '';
  if (!name) {
    editError.value = `Give the ${w.value.one} a name.`;
    return;
  }
  saving.value = true;
  try {
    const body = { name };
    if (props.kind === 'categories') body.color = editColor.value;
    await api(`/api/${props.kind}/${Number(editing.value.id)}`, { method: 'PUT', body: JSON.stringify(body) });
    editOpen.value = false;
    notify(`${Cap(w.value.one)} saved`);
    await refresh();
  } catch (e) {
    editError.value = duplicate(e.message, name);
  } finally {
    saving.value = false;
  }
}

// ── Delete ──
const deleteOpen = ref(false);
const deleting = ref(null);
const deleteBusy = ref(false);
const deleteError = ref('');
async function askDelete(item) {
  await fetchItems().catch(() => {});
  const fresh = items.value.find(i => Number(i.id) === Number(item.id));
  if (!fresh) return;
  deleting.value = fresh;
  deleteError.value = '';
  deleteOpen.value = true;
}
async function remove() {
  deleteBusy.value = true;
  deleteError.value = '';
  try {
    await api(`/api/${props.kind}/${Number(deleting.value.id)}`, { method: 'DELETE' });
    deleteOpen.value = false;
    notify(`${Cap(w.value.one)} "${deleting.value.name}" deleted`);
    await refresh();
  } catch (e) {
    deleteError.value = e.message;
  } finally {
    deleteBusy.value = false;
  }
}

const canChange = item => admin.value && !(props.kind === 'materials' && item.is_preset);
</script>

<template>
  <SettingsSection :title="w.title" :text="w.text">
    <v-progress-linear v-if="!loaded" indeterminate color="primary" data-test="page-loading" />
    <v-alert v-if="loadError" type="error" variant="tonal" data-test="taxonomy-error">
      {{ w.title }} couldn't load: {{ loadError }}
      <template #append><v-btn variant="text" @click="load">Try again</v-btn></template>
    </v-alert>

    <template v-if="loaded && !loadError">
      <v-card variant="flat" class="tax" :data-test="`taxonomy-${props.kind}`">
        <div class="tax__head">
          <span class="tax__title">{{ w.title }}</span>
          <v-chip size="small" variant="tonal" data-test="taxonomy-count">{{ items.length }}</v-chip>
        </div>

        <v-select v-if="props.kind === 'materials' && items.length" v-model="pickedDefault" :items="materialItems" label="Default material for new prints" hint="Picked first when you log a print. Saved in this browser." persistent-hint data-test="taxonomy-default-material" />

        <div v-if="admin" class="tax__add">
          <div class="tax__add-row">
            <v-text-field ref="addInput" v-model="newName" maxlength="100" :label="`New ${w.one} name`" hide-details="auto" :error-messages="addError ? [addError] : []" data-test="taxonomy-add-name" @keydown.enter.prevent="add" />
            <v-btn v-if="props.kind === 'categories'" variant="tonal" class="tax__color-btn" :aria-expanded="String(colorOpen)" aria-label="Color for the new category" title="Color for the new category" data-test="taxonomy-add-color" @click="colorOpen = !colorOpen">
              <CategoryDot :key="newColor" :color="newColor" class="tax__color-dot" />
              <v-icon :icon="colorOpen ? mdiChevronUp : mdiChevronDown" size="18" />
            </v-btn>
            <v-btn color="primary" :loading="adding" :prepend-icon="mdiPlus" class="tax__add-btn" data-test="taxonomy-add" @click="add">Add</v-btn>
          </div>
          <v-expand-transition>
            <div v-if="props.kind === 'categories' && colorOpen" class="tax__add-color" data-test="taxonomy-add-color-panel">
              <ColorPicker v-model="newColor" label="Color for the new category" />
            </div>
          </v-expand-transition>
        </div>

        <v-text-field v-if="items.length > 8" v-model="find" type="search" :prepend-inner-icon="mdiMagnify" :label="`Find a ${w.one}`" hide-details clearable data-test="taxonomy-find" />

        <p v-if="!items.length" class="tax__empty" data-test="taxonomy-empty">{{ w.none }}{{ admin ? ' Add one above.' : '' }}</p>
        <p v-else-if="!shown.length" class="tax__empty">No match.</p>
        <v-list v-else class="tax__list" lines="two" data-test="taxonomy-list">
          <v-list-item v-for="item in shown" :key="item.id" class="tax__row" :data-test="`taxonomy-row-${item.id}`" :data-name="item.name">
            <template v-if="props.kind === 'categories'" #prepend>
              <CategoryDot :key="item.color" :color="item.color || DEFAULT_COLOR" class="tax__dot" data-test="taxonomy-dot" />
            </template>
            <v-list-item-title class="tax__name">
              <span>{{ item.name }}</span>
              <v-chip v-if="item.is_preset" size="x-small" variant="tonal" title="Comes with LayerLoft">Built in</v-chip>
            </v-list-item-title>
            <v-list-item-subtitle>{{ usesOf(item) ? w.uses(usesOf(item)) : w.usesNone }}</v-list-item-subtitle>
            <template v-if="canChange(item)" #append>
              <div class="tax__actions">
                <v-btn v-if="phone" icon variant="text" :aria-label="`Edit ${item.name}`" data-test="taxonomy-edit" @click="openEdit(item)"><v-icon :icon="mdiPencilOutline" /></v-btn>
                <v-btn v-else variant="text" size="small" :prepend-icon="mdiPencilOutline" :aria-label="`Edit ${item.name}`" data-test="taxonomy-edit" @click="openEdit(item)">Edit</v-btn>
                <v-btn v-if="phone" icon variant="text" color="error" :aria-label="`Delete ${item.name}`" data-test="taxonomy-delete" @click="askDelete(item)"><v-icon :icon="mdiDeleteOutline" /></v-btn>
                <v-btn v-else variant="text" size="small" color="error" :prepend-icon="mdiDeleteOutline" :aria-label="`Delete ${item.name}`" data-test="taxonomy-delete" @click="askDelete(item)">Delete</v-btn>
              </div>
            </template>
          </v-list-item>
        </v-list>
      </v-card>
    </template>

    <ModelDialog v-model="editOpen" :title="`Edit ${w.one}`">
      <v-text-field v-model="editName" label="Name" maxlength="100" autofocus data-test="taxonomy-edit-name" @keydown.enter.prevent="saveEdit" />
      <div v-if="props.kind === 'categories'" class="tax__edit-color">
        <span class="tax__label">Color</span>
        <ColorPicker v-model="editColor" label="Color" />
      </div>
      <p v-if="editNote" class="tax__hint">{{ editNote }}</p>
      <v-alert v-if="editError" type="error" variant="tonal" data-test="taxonomy-edit-error">{{ editError }}</v-alert>
      <template #actions>
        <v-btn variant="text" @click="editOpen = false">Cancel</v-btn>
        <v-btn color="primary" variant="flat" :loading="saving" data-test="taxonomy-save" @click="saveEdit">Save</v-btn>
      </template>
    </ModelDialog>

    <ModelDialog v-model="deleteOpen" :title="`Delete ${w.one}`">
      <p v-if="deleting">Delete the {{ w.one }} <strong>{{ deleting.name }}</strong>? {{ w.deleteNote(usesOf(deleting)) }}</p>
      <v-alert v-if="deleteError" type="error" variant="tonal">{{ deleteError }}</v-alert>
      <template #actions>
        <v-btn variant="text" @click="deleteOpen = false">Cancel</v-btn>
        <v-btn color="error" variant="flat" :loading="deleteBusy" data-test="taxonomy-delete-confirm" @click="remove">Delete {{ w.one }}</v-btn>
      </template>
    </ModelDialog>
  </SettingsSection>
</template>

<style scoped>
.tax {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-4);
  padding: var(--ll-space-4);
  background: rgb(var(--v-theme-surface));
  border-radius: var(--ll-radius-lg);
}
.tax__head {
  display: flex;
  align-items: center;
  gap: var(--ll-space-2);
}
.tax__title {
  font-weight: 600;
  font-size: var(--ll-text-lg);
}
.tax__add {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-3);
}
.tax__add-row {
  display: flex;
  align-items: flex-start;
  gap: var(--ll-space-2);
}
.tax__add-row :deep(.v-input) {
  flex: 1 1 auto;
  min-width: 0;
}
.tax__color-btn,
.tax__add-btn {
  min-height: 56px;
  flex: none;
}
.tax__color-btn {
  min-width: 0;
  padding: 0 var(--ll-space-3);
}
.tax__color-dot {
  width: 18px;
  height: 18px;
  margin-right: var(--ll-space-1);
}
.tax__add-color {
  padding: var(--ll-space-3);
  border-radius: var(--ll-radius-md);
  background: rgb(var(--v-theme-surface-variant));
}
.tax__list {
  background: transparent;
  padding: 0;
}
.tax__row {
  border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.tax__dot {
  width: 14px;
  height: 14px;
  margin-right: var(--ll-space-3);
}
.tax__name {
  display: flex;
  align-items: center;
  gap: var(--ll-space-2);
  white-space: normal;
}
.tax__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--ll-space-1);
}
.tax__actions .v-btn {
  min-height: var(--ll-touch-target);
}
.tax__empty,
.tax__hint {
  margin: 0;
  color: rgb(var(--v-theme-on-surface-variant));
}
.tax__hint {
  font-size: var(--ll-text-sm);
}
.tax__edit-color {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
}
.tax__label {
  font-size: var(--ll-text-sm);
  font-weight: 600;
}
@media (max-width: 599px) {
  .tax {
    padding: var(--ll-space-3);
  }
  .tax__actions {
    flex-wrap: nowrap;
    gap: 0;
  }
}
</style>
