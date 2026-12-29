<!--
  New Collection and Edit Collection, as today's windows have them: the name, a
  description, who can see it (everyone signed in, or only you and admins), and for a
  new one whether it is a normal collection you add models to by hand or a smart one
  that fills itself from rules. A smart collection keeps its kind and can change its
  rules when edited. `rules` opens New on a smart collection with those rules (Save
  search on the Models page), and `name` fills in its name.
-->
<script setup>
import { computed, reactive, ref, watch } from 'vue';
import { mdiLightningBolt } from '@mdi/js';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import { loadSession, session } from '../../session.js';
import { incomplete, loadRuleLists, newRule, rulesToSend } from '../../smartRules.js';
import ModelDialog from '../model/ModelDialog.vue';
import SmartRules from './SmartRules.vue';

const props = defineProps({
  modelValue: Boolean,
  collection: { type: Object, default: null },
  rules: { type: Array, default: null },
  name: { type: String, default: '' }
});
const emit = defineEmits(['update:modelValue', 'saved']);

const form = reactive({ name: '', description: '', visibility: 'public', kind: 'normal' });
const draft = reactive({ match: 'all', rules: [] });
const lists = ref({ tags: [], categories: [], users: [], printers: [], allUsers: false });
const saving = ref(false);
const error = ref('');
const editing = computed(() => Boolean(props.collection));
const smart = computed(() => (editing.value ? Boolean(props.collection.is_smart) : form.kind === 'smart'));

// A stored yes or no comes back as true or false; the boxes pick 'true' and 'false'.
const asDraftRule = r => ({ ...r, value: r.value === undefined || r.value === null ? '' : String(r.value) });

watch(() => props.modelValue, async open => {
  if (!open) return;
  error.value = '';
  const c = props.collection;
  form.name = c ? c.name || '' : props.name || '';
  form.description = c ? c.description || '' : '';
  form.visibility = c && c.visibility === 'private' ? 'private' : 'public';
  form.kind = (c && c.is_smart) || props.rules ? 'smart' : 'normal';
  const stored = c && c.is_smart && c.smart_rules ? c.smart_rules : null;
  draft.match = stored && stored.match === 'any' ? 'any' : 'all';
  draft.rules = stored ? stored.rules.map(asDraftRule) : (props.rules || []).map(asDraftRule);
  lists.value = await loadRuleLists(api, session.user);
  if (form.kind === 'smart' && !draft.rules.length) draft.rules.push(newRule('tag', lists.value));
}, { immediate: true });

watch(() => form.kind, kind => {
  if (kind === 'smart' && !draft.rules.length) draft.rules.push(newRule('tag', lists.value));
});

async function save() {
  error.value = '';
  if (!form.name.trim()) { error.value = 'Give it a name.'; return; }
  const body = { name: form.name.trim(), description: form.description, visibility: form.visibility };
  if (smart.value) {
    if (!draft.rules.length || incomplete(draft)) { error.value = 'Fill in every rule of the smart collection first.'; return; }
    body.smart_rules = rulesToSend(draft);
  }
  saving.value = true;
  try {
    const answer = editing.value
      ? await api(`/api/projects/${Number(props.collection.id)}`, { method: 'PUT', body: JSON.stringify(body) })
      : await api('/api/projects', { method: 'POST', body: JSON.stringify(body) });
    notify(editing.value ? 'Collection updated' : 'Collection created');
    loadSession();
    emit('update:modelValue', false);
    emit('saved', answer);
  } catch (e) {
    error.value = e.message;
  } finally {
    saving.value = false;
  }
}
const visibilityItems = [
  { title: 'Public: everyone signed in can see it', value: 'public' },
  { title: 'Private: only you and admins can see it', value: 'private' }
];
</script>

<template>
  <ModelDialog :model-value="props.modelValue" :title="editing ? 'Edit collection' : 'New collection'" wide @update:model-value="emit('update:modelValue', $event)">
    <v-text-field v-model="form.name" label="Name" placeholder="e.g. Iron Man Helm" hide-details="auto" autofocus data-test="collection-name" />
    <v-textarea v-model="form.description" label="Description" placeholder="What is this collection about?" rows="2" auto-grow hide-details data-test="collection-description" />
    <v-select v-model="form.visibility" :items="visibilityItems" label="Who can see it" hide-details data-test="collection-visibility" />
    <v-radio-group v-if="!editing" v-model="form.kind" hide-details label="Kind" data-test="collection-kind">
      <v-radio value="normal" label="Normal: you add models by hand" data-test="collection-kind-normal" />
      <v-radio value="smart" data-test="collection-kind-smart">
        <template #label><v-icon :icon="mdiLightningBolt" size="16" class="dialog__smart" />Smart: fills itself from rules</template>
      </v-radio>
    </v-radio-group>
    <SmartRules v-if="smart" :draft="draft" :lists="lists" />
    <v-alert v-if="error" type="error" variant="tonal" data-test="collection-error">{{ error }}</v-alert>
    <template #actions>
      <v-btn variant="text" @click="emit('update:modelValue', false)">Cancel</v-btn>
      <v-btn color="primary" variant="flat" :loading="saving" data-test="collection-save" @click="save">{{ editing ? 'Save' : 'Create' }}</v-btn>
    </template>
  </ModelDialog>
</template>

<style scoped>
.dialog__smart {
  margin-right: 4px;
  color: rgb(var(--v-theme-warning));
}
</style>
