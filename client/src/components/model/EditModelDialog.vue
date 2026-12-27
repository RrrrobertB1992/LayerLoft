<!--
  Edit a model: its name, category, source address, creator, license, custom fields,
  description (written in Markdown, with a preview), print tips and tags, as today's
  Edit Model window does. Saved at PUT /api/models/:id.
-->
<script setup>
import { ref, watch } from 'vue';
import { mdiPlus, mdiClose } from '@mdi/js';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import { renderMarkdown } from '../../markdown.js';
import ModelDialog from './ModelDialog.vue';

const props = defineProps({ modelValue: Boolean, model: { type: Object, required: true } });
const emit = defineEmits(['update:modelValue', 'saved']);

const LICENSES = ['CC BY 4.0', 'CC BY-SA 4.0', 'CC BY-NC 4.0', 'CC BY-NC-SA 4.0', 'CC BY-ND 4.0', 'CC BY-NC-ND 4.0', 'CC0 1.0', 'GPL 3.0', 'MIT', 'Standard Digital File License'];
const form = ref(null);
const saving = ref(false);
const error = ref('');
const categories = ref([]);
const allTags = ref([]);
const descTab = ref('write');
const f = ref({});

/** A model's custom fields as rows, from the JSON text or object the server gives. */
function fieldRows(model) {
  let meta = model.custom_meta;
  if (typeof meta === 'string') { try { meta = JSON.parse(meta); } catch (e) { meta = {}; } }
  return Object.entries(meta && typeof meta === 'object' ? meta : {}).map(([key, value]) => ({ key, value: String(value) }));
}

watch(() => props.modelValue, async open => {
  if (!open) return;
  const m = props.model;
  error.value = '';
  descTab.value = 'write';
  f.value = {
    name: m.name || '',
    category_id: m.category_id || null,
    source_url: m.source_url || '',
    creator: m.creator || '',
    license: m.license || '',
    fields: fieldRows(m),
    description: m.description || '',
    print_tips: m.print_tips || '',
    tags: (m.tags || []).map(t => t.name)
  };
  const [cats, tags] = await Promise.all([api('/api/categories').catch(() => []), api('/api/tags').catch(() => [])]);
  categories.value = (cats || []).map(c => ({ title: c.name, value: c.id }));
  allTags.value = (tags || []).map(t => t.name);
}, { immediate: true });

async function save() {
  const { valid } = await form.value.validate();
  if (!valid) return;
  saving.value = true;
  error.value = '';
  try {
    const custom = {};
    for (const r of f.value.fields) if (r.key.trim()) custom[r.key.trim()] = r.value.trim();
    // A tag that is already in the library goes by its id; a new one by its name.
    const ids = new Map((await api('/api/tags').catch(() => [])).map(t => [t.name.toLowerCase(), t.id]));
    const tags = [...new Set(f.value.tags.map(t => String(t).trim()).filter(Boolean))].map(t => ids.get(t.toLowerCase()) || t);
    await api(`/api/models/${Number(props.model.id)}`, {
      method: 'PUT',
      body: JSON.stringify({
        name: f.value.name.trim(),
        description: f.value.description,
        print_tips: f.value.print_tips,
        source_url: f.value.source_url.trim(),
        creator: f.value.creator.trim(),
        license: f.value.license ? String(f.value.license).trim() : '',
        category_id: f.value.category_id || null,
        custom_meta: custom,
        tags
      })
    });
    notify('Model updated');
    emit('update:modelValue', false);
    emit('saved');
  } catch (e) {
    error.value = e.message;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <ModelDialog :model-value="props.modelValue" title="Edit Model" wide @update:model-value="emit('update:modelValue', $event)">
    <v-form ref="form" class="edit" @submit.prevent="save">
      <v-text-field v-model="f.name" label="Name" :rules="[v => Boolean(v && v.trim()) || 'A model needs a name']" maxlength="500" data-test="edit-name" />
      <v-select v-model="f.category_id" :items="categories" label="Category" clearable placeholder="No category" data-test="edit-category" />
      <v-text-field v-model="f.source_url" label="Source address (optional)" type="url" placeholder="https://www.printables.com/..." data-test="edit-source" />
      <div class="edit__pair">
        <v-text-field v-model="f.creator" label="Creator (optional)" maxlength="200" placeholder="Who designed it" data-test="edit-creator" />
        <v-combobox v-model="f.license" :items="LICENSES" label="License (optional)" maxlength="200" data-test="edit-license" />
      </div>

      <div class="edit__group">
        <div class="edit__label">Custom fields (optional)</div>
        <div v-for="(r, i) in f.fields" :key="i" class="edit__field" data-test="edit-custom-field">
          <v-text-field v-model="r.key" label="Field" maxlength="100" density="compact" hide-details placeholder="e.g. Designer" />
          <v-text-field v-model="r.value" label="Value" maxlength="1000" density="compact" hide-details />
          <v-btn icon variant="text" size="small" aria-label="Remove this field" @click="f.fields.splice(i, 1)"><v-icon :icon="mdiClose" /></v-btn>
        </div>
        <v-btn variant="tonal" size="small" :prepend-icon="mdiPlus" class="edit__add" data-test="edit-add-field" @click="f.fields.push({ key: '', value: '' })">Add field</v-btn>
      </div>

      <div class="edit__group">
        <div class="edit__label-row">
          <span class="edit__label">Description (Markdown)</span>
          <v-btn-toggle v-model="descTab" mandatory density="compact" variant="text">
            <v-btn value="write" size="small">Write</v-btn>
            <v-btn value="preview" size="small" data-test="edit-preview">Preview</v-btn>
          </v-btn-toggle>
        </div>
        <v-textarea v-if="descTab === 'write'" v-model="f.description" rows="4" auto-grow placeholder="Describe this model with Markdown: lists, links, pictures..." data-test="edit-description" />
        <!-- eslint-disable-next-line vue/no-v-html -- escaped by renderMarkdown -->
        <div v-else class="edit__preview markdown" data-test="edit-description-preview" v-html="renderMarkdown(f.description) || '<em>No description yet.</em>'" />
      </div>
      <v-textarea v-model="f.print_tips" label="Print tips" rows="3" auto-grow placeholder="Recommended settings, supports needed, and so on" data-test="edit-tips" />
      <v-combobox v-model="f.tags" :items="allTags" label="Tags" multiple chips closable-chips hint="Pick tags, or type a new one and press Enter" persistent-hint data-test="edit-tags" />
      <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>
    </v-form>
    <template #actions>
      <v-btn variant="text" @click="emit('update:modelValue', false)">Cancel</v-btn>
      <v-btn color="primary" variant="flat" :loading="saving" data-test="edit-save" @click="save">Save changes</v-btn>
    </template>
  </ModelDialog>
</template>

<style scoped>
.edit {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
}
.edit__pair {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--ll-space-3);
}
.edit__group {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
  margin-bottom: var(--ll-space-3);
}
.edit__label {
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.edit__label-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.edit__field {
  display: grid;
  grid-template-columns: 1fr 2fr auto;
  gap: var(--ll-space-2);
  align-items: center;
}
.edit__add {
  align-self: flex-start;
}
.edit__preview {
  padding: var(--ll-space-3);
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: var(--ll-radius-md);
  min-height: 96px;
}
@media (max-width: 599px) {
  .edit__pair {
    grid-template-columns: 1fr;
    gap: 0;
  }
}
</style>
