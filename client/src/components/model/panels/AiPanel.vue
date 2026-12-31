<!--
  AI suggestions for a model (#60): tags, a category and, when it has none, a
  description, from the AI providers you set up in Settings, My AI providers.
  Nothing is saved until you accept it. Shown only when one of your providers is on.
-->
<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { mdiCreationOutline, mdiCheck, mdiClose } from '@mdi/js';
import { api } from '../../../api.js';
import { notify } from '../../../notice.js';
import { countOf } from '../../../format.js';
import InfoPanel from './InfoPanel.vue';

const props = defineProps({
  modelId: { type: Number, required: true },
  title: { type: String, default: 'AI suggestions' },
  // Many models at once (Suggest tags on the Models page): no message after each one.
  quiet: { type: Boolean, default: false }
});
const emit = defineEmits(['changed']);
const view = ref(null);
const busy = ref(false);
let timer = null;
let stopped = false;

const providers = computed(() => (view.value && view.value.providers) || []);
const chips = computed(() => {
  const v = view.value || {};
  return [...(v.tags || []).map(t => ({ kind: 'tag', ...t, label: t.name })), ...(v.category ? [{ kind: 'category', ...v.category, label: `Category: ${v.category.name}` }] : [])];
});
const waiting = computed(() => busy.value || (view.value && (view.value.running || view.value.busy)));
const url = () => `/api/ai/models/${Number(props.modelId)}/suggestions`;

async function load(polls = 0) {
  clearTimeout(timer);
  let v;
  try { v = await api(url()); } catch (e) { return; }
  if (stopped || busy.value) return;
  view.value = v;
  // A new upload's suggestions come once it has its picture: look again for a while.
  if (v && (v.status === 'waiting' || v.running) && polls < 60) timer = setTimeout(() => load(polls + 1), 3000);
}

async function suggest(provider) {
  busy.value = true;
  clearTimeout(timer);
  try {
    const v = await api(url(), { method: 'POST', ...(provider ? { body: JSON.stringify({ provider }) } : {}) });
    const n = (v.tags || []).length + (v.category ? 1 : 0) + (v.description ? 1 : 0);
    if (!props.quiet) notify(n ? `${countOf(n, 'suggestion')} ready` : 'No new suggestions');
    view.value = v;
  } catch (e) {
    if (!props.quiet) notify(e.message || 'Could not get suggestions', 'error');
    const v = await api(url()).catch(() => null);
    if (v && v.status !== 'failed') v.error = props.quiet ? (e.message || 'Could not get suggestions') : null;
    if (v) view.value = v;
  } finally {
    busy.value = false;
  }
}

const bodyOf = (kind, name) => (kind === 'description' ? { description: true } : kind === 'category' ? { category: name } : { tag: name });

async function accept(kind, name) {
  try {
    view.value = await api(`${url()}/accept`, { method: 'POST', body: JSON.stringify(bodyOf(kind, name)) });
    notify(kind === 'description' ? 'Description added' : kind === 'category' ? `Category set: ${name}` : `Tag added: ${name}`);
    emit('changed');
  } catch (e) { notify(e.message || 'Could not accept the suggestion', 'error'); }
}

async function ignore(kind, name) {
  try { view.value = await api(`${url()}/ignore`, { method: 'POST', body: JSON.stringify(bodyOf(kind, name)) }); } catch (e) { notify(e.message || 'Could not ignore the suggestion', 'error'); }
}

async function acceptAll() {
  let added = 0;
  try {
    let v = await api(url());
    if (v.description) { try { v = await api(`${url()}/accept`, { method: 'POST', body: JSON.stringify({ description: true }) }); added++; } catch (e) { notify(e.message, 'error'); } }
    for (const t of v.tags || []) { v = await api(`${url()}/accept`, { method: 'POST', body: JSON.stringify({ tag: t.name }) }); added++; }
    if (v.category) { try { v = await api(`${url()}/accept`, { method: 'POST', body: JSON.stringify({ category: v.category.name }) }); added++; } catch (e) { notify(e.message, 'error'); } }
    view.value = v;
    notify(`Accepted ${countOf(added, 'suggestion')}`);
    if (added) emit('changed');
  } catch (e) { notify(e.message || 'Could not accept the suggestions', 'error'); }
}

async function ignoreAll() {
  try { view.value = await api(url(), { method: 'DELETE' }); } catch (e) { notify(e.message || 'Could not ignore the suggestions', 'error'); }
}

watch(() => props.modelId, () => load(), { immediate: true });
defineExpose({ suggest });
onBeforeUnmount(() => { stopped = true; clearTimeout(timer); });
</script>

<template>
  <InfoPanel v-if="view && view.available" :title="props.title" :icon="mdiCreationOutline" data-test="ai-panel">
    <template #actions>
      <template v-if="providers.length > 1">
        <span class="ai__only">or ask only</span>
        <v-btn v-for="p in providers" :key="p.id" variant="text" size="small" :disabled="waiting" :data-test="`ai-ask-${p.id}`" @click="suggest(p.id)">{{ p.label }}</v-btn>
      </template>
      <v-btn variant="tonal" size="small" :loading="busy" :disabled="waiting" data-test="ai-suggest" @click="suggest()">Suggest</v-btn>
    </template>
    <p v-if="waiting" class="ai__status">Asking the AI…</p>
    <p v-else-if="view.status === 'waiting'" class="ai__status">Suggestions for this new model are made once it has its picture.</p>
    <template v-else>
      <div v-if="view.description" class="ai__description" data-test="ai-description">
        <div class="ai__label">Description</div>
        <div>{{ view.description }}</div>
        <div class="ai__chip-actions">
          <v-btn variant="text" size="small" color="success" :prepend-icon="mdiCheck" @click="accept('description', '')">Accept</v-btn>
          <v-btn variant="text" size="small" :prepend-icon="mdiClose" @click="ignore('description', '')">Ignore</v-btn>
        </div>
      </div>
      <v-alert v-if="view.error && (view.status === 'failed' || props.quiet)" data-test="ai-error" type="error" variant="tonal" density="compact">{{ view.error }}</v-alert>
      <div v-if="chips.length" class="ai__chips">
        <span v-for="c in chips" :key="`${c.kind}:${c.name}`" class="ai__chip" :data-test="`ai-chip-${c.kind}`">
          <span>{{ c.label }}</span><span v-if="!c.existing" class="ai__new" title="Not in your library yet">new</span>
          <v-btn icon variant="text" size="x-small" color="success" :aria-label="`Accept ${c.label}`" @click="accept(c.kind, c.name)"><v-icon :icon="mdiCheck" /></v-btn>
          <v-btn icon variant="text" size="x-small" :aria-label="`Ignore ${c.label}`" @click="ignore(c.kind, c.name)"><v-icon :icon="mdiClose" /></v-btn>
        </span>
      </div>
      <div v-if="chips.length || view.description" class="ai__footer">
        <span>{{ view.provider ? `Suggested by ${view.provider}. ` : '' }}Nothing is saved until you accept it.</span>
        <v-btn variant="text" size="small" data-test="ai-accept-all" @click="acceptAll">Accept all</v-btn>
        <v-btn variant="text" size="small" @click="ignoreAll">Ignore all</v-btn>
      </div>
      <p v-else-if="!view.error" class="ai__status">Suggest has the AI look at this model's picture, name and description, and suggest tags, a category and, when it has none, a description. Nothing is saved until you accept it.</p>
    </template>
  </InfoPanel>
</template>

<style scoped>
.ai__only,
.ai__status,
.ai__label,
.ai__footer,
.ai__new {
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.ai__only {
  align-self: center;
}
.ai__status {
  margin: 0;
}
.ai__description {
  padding: var(--ll-space-2) var(--ll-space-3);
  border: 1px dashed rgb(var(--v-theme-primary));
  border-radius: var(--ll-radius-md);
  margin-bottom: var(--ll-space-2);
}
.ai__chip-actions {
  display: flex;
  gap: var(--ll-space-1);
}
.ai__chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ll-space-2);
}
.ai__chip {
  display: inline-flex;
  align-items: center;
  gap: var(--ll-space-1);
  padding: 2px 2px 2px 10px;
  border: 1px dashed rgb(var(--v-theme-primary));
  border-radius: 999px;
}
.ai__new {
  font-size: var(--ll-text-xs);
}
.ai__footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-2);
  margin-top: var(--ll-space-2);
}
</style>
