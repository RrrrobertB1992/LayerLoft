<!--
  The actions on items picked in the Folders view, as today's: Move (to a folder of
  the library), Tag, Category and Delete. Delete takes models out of LayerLoft with
  its own copies in the store, and empty categories; files outside the store, like
  the originals you imported from, are never touched.
-->
<script setup>
import { computed, ref, watch } from 'vue';
import { api } from '../../api.js';
import { session } from '../../session.js';
import ModelDialog from '../model/ModelDialog.vue';

const props = defineProps({
  modelValue: Boolean,
  kind: { type: String, default: 'move' }, // move, tag, category or delete
  paths: { type: Array, default: () => [] },
  // Every folder of the library, for Move: [{ path, title }].
  folders: { type: Array, default: () => [] }
});
const emit = defineEmits(['update:modelValue', 'done']);

const TITLES = { move: 'Move items', tag: 'Tag items', category: 'Set the category', delete: 'Delete items' };
const count = computed(() => (props.paths.length === 1 ? '1 item' : `${props.paths.length} items`));
const target = ref(null);
const tags = ref([]);
const pickedTags = ref([]);
const category = ref(null);
const busy = ref(false);
const error = ref('');
const categoryItems = computed(() => [{ id: null, name: 'No category' }, ...session.categories.map(c => ({ id: c.id, name: c.name }))]);
// A folder can't move into itself or one inside it.
const places = computed(() => props.folders.filter(f => !props.paths.some(p => f.path === p || f.path.startsWith(`${p}/`))));

watch(() => props.modelValue, async open => {
  if (!open) return;
  error.value = '';
  target.value = null;
  pickedTags.value = [];
  category.value = null;
  if (props.kind === 'tag') {
    try { tags.value = (await api('/api/tags')).map(t => t.name); } catch (e) { tags.value = []; }
  }
});

async function apply() {
  error.value = '';
  const paths = [...props.paths];
  let message = '';
  try {
    busy.value = true;
    if (props.kind === 'move') {
      if (target.value === null) { error.value = 'Pick where to move them.'; return; }
      await api('/api/browse/bulk-move', { method: 'POST', body: JSON.stringify({ paths, target: target.value }) });
      message = `Moved ${count.value}`;
    } else if (props.kind === 'tag') {
      const list = pickedTags.value.map(t => String(t).trim()).filter(Boolean);
      if (!list.length) { error.value = 'Pick or type at least one tag.'; return; }
      await api('/api/browse/bulk-tag', { method: 'POST', body: JSON.stringify({ paths, tags: list }) });
      message = `Tagged ${count.value}`;
    } else if (props.kind === 'category') {
      await api('/api/browse/bulk-category', { method: 'POST', body: JSON.stringify({ paths, category_id: category.value }) });
      message = `Updated the category of ${count.value}`;
    } else {
      await api('/api/browse/bulk-delete', { method: 'POST', body: JSON.stringify({ paths }) });
      message = `Deleted ${count.value}`;
    }
    emit('update:modelValue', false);
    emit('done', message);
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <ModelDialog :model-value="props.modelValue" :title="TITLES[props.kind]" @update:model-value="emit('update:modelValue', $event)">
    <template v-if="props.kind === 'move'">
      <p>Move {{ count }} to:</p>
      <v-autocomplete v-model="target" :items="places" item-title="title" item-value="path" label="Folder" hide-details data-test="folder-move-target" />
    </template>
    <template v-else-if="props.kind === 'tag'">
      <p>Add tags to the models in {{ count }}. Pick tags or type new ones.</p>
      <v-combobox v-model="pickedTags" :items="tags" label="Tags" multiple chips closable-chips hide-details data-test="folder-tags" />
    </template>
    <template v-else-if="props.kind === 'category'">
      <p>The category for the models in {{ count }}.</p>
      <v-select v-model="category" :items="categoryItems" item-title="name" item-value="id" label="Category" hide-details data-test="folder-category" />
    </template>
    <template v-else>
      <p>Delete <strong>{{ count }}</strong>? Their models leave LayerLoft with LayerLoft's own copies in the store. This can't be undone.</p>
      <p class="bulk__note">Files outside the store, like the originals you imported from, are never deleted.</p>
    </template>
    <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>
    <template #actions>
      <v-btn variant="text" @click="emit('update:modelValue', false)">Cancel</v-btn>
      <v-btn :color="props.kind === 'delete' ? 'error' : 'primary'" variant="flat" :loading="busy" data-test="folder-bulk-apply" @click="apply">{{ props.kind === 'delete' ? `Delete ${count}` : props.kind === 'move' ? 'Move' : 'Save' }}</v-btn>
    </template>
  </ModelDialog>
</template>

<style scoped>
.bulk__note {
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
