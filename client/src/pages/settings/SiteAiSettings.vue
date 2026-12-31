<!--
  Settings, Connections, AI (issue #67): the site's part of today's AI tab: suggestions
  for new uploads, how many suggestions each person may ask for, and what the AI is
  asked (each part with Reset to default, and Show the full question). The providers
  and their keys are each person's own, in My AI providers. Saved at /api/ai/settings.
-->
<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { mdiCreationOutline } from '@mdi/js';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import { can, sessionReady } from '../../session.js';
import { useUnsaved } from '../../unsaved.js';
import SettingsSection from '../../components/SettingsSection.vue';
import SaveBar from '../../components/settings/SaveBar.vue';
import LeaveDialog from '../../components/settings/LeaveDialog.vue';

const PARTS = [
  { id: 'tags', title: 'Tags', text: 'How the AI should choose tags.' },
  { id: 'category', title: 'Category', text: 'How the AI should choose a category. The categories you already have are added after this text.' },
  { id: 'description', title: 'Description', text: 'How the AI should write a description (only asked for a model with no description).' },
  { id: 'name', title: 'Name', text: 'How the AI should suggest a name (only asked for in the New model window).' },
  { id: 'extra', title: 'Anything else', text: 'Extra instructions added to every question, such as "Write in Swedish." Empty by default.' }
];

const loaded = ref(false);
const loadError = ref('');
const info = ref(null);
const newUploads = ref(false);
const switching = ref(false);
const form = reactive({ rate: '', prompts: {} });
const saved = ref(null);
const saving = ref(false);
const saveError = ref('');
const preview = ref('');
const previewing = ref(false);

function fill(s) {
  info.value = s;
  newUploads.value = s.suggest_new_uploads === true;
  const prompts = {};
  for (const p of PARTS) {
    const x = (s.prompts || {})[p.id] || { value: '', default: '' };
    prompts[p.id] = x.value || x.default || '';
  }
  saved.value = { rate: String(Number(s.rate_limit) || s.rate_limit_default || 100), prompts };
  form.rate = saved.value.rate;
  form.prompts = { ...prompts };
}

async function load() {
  loadError.value = '';
  try {
    await sessionReady();
    if (!can('manageSettings')) return;
    fill(await api('/api/ai/settings'));
  } catch (e) {
    loadError.value = e.message;
  } finally {
    loaded.value = true;
  }
}
onMounted(load);

const defaultOf = id => ((info.value && info.value.prompts && info.value.prompts[id]) || {}).default || '';
const dirty = computed(() => Boolean(saved.value) && (form.rate !== saved.value.rate || PARTS.some(p => form.prompts[p.id] !== saved.value.prompts[p.id])));
const { asking, stay, leave } = useUnsaved(() => dirty.value);

async function toggleNewUploads(on) {
  // The switch moves at once, and goes back if the save fails.
  newUploads.value = on;
  switching.value = true;
  try {
    await api('/api/ai/settings', { method: 'PUT', body: JSON.stringify({ suggest_new_uploads: on }) });
    newUploads.value = on;
    notify(`Suggest tags for new uploads ${on ? 'turned on' : 'turned off'}`);
  } catch (e) {
    newUploads.value = !on;
    notify(e.message || 'Failed to save the setting', 'error');
  } finally {
    switching.value = false;
  }
}

function discard() {
  form.rate = saved.value.rate;
  form.prompts = { ...saved.value.prompts };
  saveError.value = '';
}

async function save() {
  saving.value = true;
  saveError.value = '';
  try {
    fill(await api('/api/ai/settings', { method: 'PUT', body: JSON.stringify({ rate_limit: String(form.rate).trim(), prompts: { ...form.prompts } }) }));
    notify('AI settings saved');
  } catch (e) {
    saveError.value = e.message;
  } finally {
    saving.value = false;
  }
}

async function showQuestion() {
  previewing.value = true;
  try {
    preview.value = (await api('/api/ai/prompt-preview', { method: 'POST', body: JSON.stringify({ prompts: { ...form.prompts } }) })).prompt;
  } catch (e) {
    preview.value = e.message || 'Could not show the question';
  } finally {
    previewing.value = false;
  }
}
</script>

<template>
  <SettingsSection title="AI" text="What LayerLoft asks the AI for tag suggestions, for everyone. Each person sets up their own providers and keys in My AI providers.">
    <v-progress-linear v-if="!loaded" indeterminate color="primary" data-test="page-loading" />
    <v-alert v-if="loaded && !can('manageSettings')" type="info" variant="tonal">Only an admin can change this.</v-alert>
    <v-alert v-if="loadError" type="error" variant="tonal">
      The AI settings couldn't load: {{ loadError }}
      <template #append><v-btn variant="text" @click="load">Try again</v-btn></template>
    </v-alert>

    <template v-if="loaded && info">
      <v-card variant="flat" class="site-ai__card">
        <v-switch :model-value="newUploads" :loading="switching" color="primary" inset hide-details data-test="site-ai-new-uploads" @update:model-value="toggleNewUploads">
          <template #label><span class="site-ai__switch"><strong>Suggest tags for new uploads</strong><span class="site-ai__hint">New models get tag and category suggestions, ready to accept or ignore on their page. They are never added by themselves. Each person's own providers are used.</span></span></template>
        </v-switch>
        <v-alert type="info" variant="tonal" class="site-ai__note" data-test="site-ai-training-note">
          <strong>What is sent, and where.</strong> To suggest tags, LayerLoft sends a model's picture, name and description to the AI provider.
          Free online providers (Gemini, Groq, OpenRouter) may use what is sent to them to train their AI models.
          Paid providers (Claude) have their own terms for what they keep: check them on the provider's site.
          Ollama runs on your own computer and keeps everything on it. Nothing is sent anywhere until someone turns a provider on.
        </v-alert>
        <v-btn v-if="can('addOwnKeys')" variant="tonal" to="/settings/ai" :prepend-icon="mdiCreationOutline" class="site-ai__btn" data-test="site-ai-mine">My AI providers</v-btn>
      </v-card>

      <v-card variant="flat" class="site-ai__card">
        <h3 class="site-ai__heading">Limit</h3>
        <v-text-field v-model="form.rate" type="number" min="1" :max="info.rate_limit_max || 10000" step="1" :label="`Suggestions each person may ask for in ${info.rate_window_minutes || 10} minutes`" hint="Counts every provider, so a long run of suggestions for many models stops before it spends too much." persistent-hint data-test="site-ai-rate" />
      </v-card>

      <v-card variant="flat" class="site-ai__card">
        <h3 class="site-ai__heading">What the AI is asked</h3>
        <p class="site-ai__hint">Change the wording of the question LayerLoft sends. The answer format and your own tags and categories are always added by LayerLoft, so they can't be broken here. What you write here is sent to the AI provider with every question. A box left at its default keeps getting the improved wording of new LayerLoft versions.</p>
        <div v-for="p in PARTS" :key="p.id" class="site-ai__part">
          <div class="site-ai__part-head">
            <span class="site-ai__label">{{ p.title }}</span>
            <v-btn variant="text" size="small" :disabled="form.prompts[p.id] === defaultOf(p.id)" :data-test="`site-ai-reset-${p.id}`" @click="form.prompts[p.id] = defaultOf(p.id)">Reset to default</v-btn>
          </div>
          <v-textarea v-model="form.prompts[p.id]" :rows="p.id === 'extra' ? 2 : 3" auto-grow :counter="info.prompt_limit || 1500" :maxlength="info.prompt_limit || 1500" :placeholder="p.id === 'extra' ? 'Nothing extra' : ''" :hint="p.text" persistent-hint :aria-label="p.title" :data-test="`site-ai-prompt-${p.id}`" />
        </div>
        <div class="site-ai__row">
          <v-btn variant="tonal" :loading="previewing" class="site-ai__btn" data-test="site-ai-preview" @click="showQuestion">Show the full question</v-btn>
          <span class="site-ai__hint">Shows what is in the boxes, saved or not, with example tags.</span>
        </div>
        <pre v-if="preview" class="site-ai__preview" data-test="site-ai-preview-text">{{ preview }}</pre>
      </v-card>

      <v-alert v-if="saveError" type="error" variant="tonal" data-test="site-ai-save-error">{{ saveError }}</v-alert>
      <SaveBar :dirty="dirty" :saving="saving" label="Save AI settings" @save="save" @discard="discard" />
    </template>
    <LeaveDialog :model-value="asking" part="AI" @stay="stay" @leave="leave" />
  </SettingsSection>
</template>

<style scoped>
.site-ai__card {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-3);
  padding: var(--ll-space-4);
  background: rgb(var(--v-theme-surface));
  border-radius: var(--ll-radius-lg);
}
.site-ai__heading {
  margin: 0;
  font-size: var(--ll-text-lg);
  font-weight: 600;
}
.site-ai__switch {
  display: flex;
  flex-direction: column;
  padding: var(--ll-space-1) 0;
}
.site-ai__hint {
  margin: 0;
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.site-ai__note {
  font-size: var(--ll-text-sm);
}
.site-ai__btn {
  align-self: flex-start;
  min-height: var(--ll-touch-target);
}
.site-ai__part {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-1);
}
.site-ai__part-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--ll-space-2);
}
.site-ai__label {
  font-weight: 600;
}
.site-ai__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-3);
}
.site-ai__preview {
  margin: 0;
  padding: var(--ll-space-3);
  max-height: 320px;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-size: var(--ll-text-xs);
  border-radius: var(--ll-radius-md);
  background: rgb(var(--v-theme-surface-variant));
}
@media (max-width: 599px) {
  .site-ai__card {
    padding: var(--ll-space-3);
  }
}
</style>
