<!--
  The actions on many models at once, as today's Models page has them: Tag (add tags
  or replace them), Category, Add to collection and Delete. Each sends one request for
  every model picked; the server changes only the models this account may change.
-->
<script setup>
import { computed, ref, watch } from 'vue';
import { api } from '../../api.js';
import { session, canEditCollection } from '../../session.js';
import ModelDialog from '../model/ModelDialog.vue';

const props = defineProps({
  modelValue: Boolean,
  kind: { type: String, default: 'tag' }, // tag, category, collection or delete
  ids: { type: Array, default: () => [] }
});
const emit = defineEmits(['update:modelValue', 'done']);

const TITLES = { tag: 'Tag models', category: 'Set the category', collection: 'Add to collection', delete: 'Delete models' };
const count = computed(() => (props.ids.length === 1 ? '1 model' : `${props.ids.length} models`));

const tags = ref([]);
const pickedTags = ref([]);
const tagMode = ref('add');
const category = ref(null);
const collections = ref([]);
const collection = ref(null);
const store = ref(false);
const busy = ref(false);
const error = ref('');

const categoryItems = computed(() => [{ id: null, name: 'No category' }, ...session.categories.map(c => ({ id: c.id, name: c.name }))]);

watch(() => props.modelValue, async open => {
  if (!open) return;
  error.value = '';
  busy.value = false;
  pickedTags.value = [];
  tagMode.value = 'add';
  category.value = null;
  collection.value = null;
  store.value = false;
  try {
    if (props.kind === 'tag') tags.value = (await api('/api/tags')).map(t => t.name);
    // A smart collection fills itself from its rules, so it is no place to add models to.
    if (props.kind === 'collection') collections.value = (await api('/api/projects')).filter(p => canEditCollection(p) && !p.is_smart);
  } catch (e) {
    error.value = e.message;
  }
});

async function apply() {
  error.value = '';
  const ids = props.ids.map(Number);
  let message = '';
  try {
    busy.value = true;
    if (props.kind === 'tag') {
      const list = pickedTags.value.map(t => String(t).trim()).filter(Boolean);
      if (!list.length) { error.value = 'Pick or type at least one tag.'; return; }
      await api('/api/models/bulk-update', { method: 'POST', body: JSON.stringify(tagMode.value === 'replace' ? { ids, tags: list } : { ids, add_tags: list }) });
      message = `Updated the tags of ${count.value}`;
    } else if (props.kind === 'category') {
      await api('/api/models/bulk-update', { method: 'POST', body: JSON.stringify({ ids, category_id: category.value }) });
      message = `Updated the category of ${count.value}`;
    } else if (props.kind === 'collection') {
      if (!collection.value) { error.value = 'Pick a collection.'; return; }
      await api(`/api/projects/${Number(collection.value)}/models/bulk`, { method: 'POST', body: JSON.stringify({ model_ids: ids }) });
      message = `Added ${count.value} to the collection`;
    } else {
      await api('/api/models/bulk-delete', { method: 'POST', body: JSON.stringify({ ids, deleteDisk: store.value }) });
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
    <template v-if="props.kind === 'tag'">
      <p>Tags for {{ count }}. Pick tags or type new ones.</p>
      <v-combobox v-model="pickedTags" :items="tags" label="Tags" multiple chips closable-chips hide-details data-test="bulk-tags" />
      <v-radio-group v-model="tagMode" hide-details density="compact" data-test="bulk-tag-mode">
        <v-radio value="add" label="Add these tags, and keep the ones they have" />
        <v-radio value="replace" label="Replace their tags with these" />
      </v-radio-group>
    </template>
    <template v-else-if="props.kind === 'category'">
      <p>The category for {{ count }}.</p>
      <v-select v-model="category" :items="categoryItems" item-title="name" item-value="id" label="Category" hide-details data-test="bulk-category-pick" />
    </template>
    <template v-else-if="props.kind === 'collection'">
      <p>Add {{ count }} to a collection. Smart collections fill themselves, so they aren't listed.</p>
      <v-autocomplete v-model="collection" :items="collections" item-title="name" item-value="id" label="Collection" hide-details no-data-text="You have no collections you can add to" data-test="bulk-collection" />
    </template>
    <template v-else>
      <p>Delete <strong>{{ count }}</strong>? Their files and print history go from LayerLoft too. This can't be undone.</p>
      <v-checkbox v-model="store" hide-details label="Also delete LayerLoft's copies in the store" data-test="bulk-delete-store" />
      <p class="bulk__note">Files outside the store, like the originals you imported from, are never deleted.</p>
    </template>
    <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>
    <template #actions>
      <v-btn variant="text" @click="emit('update:modelValue', false)">Cancel</v-btn>
      <v-btn :color="props.kind === 'delete' ? 'error' : 'primary'" variant="flat" :loading="busy" data-test="bulk-apply" @click="apply">{{ props.kind === 'delete' ? `Delete ${count}` : 'Save' }}</v-btn>
    </template>
  </ModelDialog>
</template>

<style scoped>
.bulk__note {
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
