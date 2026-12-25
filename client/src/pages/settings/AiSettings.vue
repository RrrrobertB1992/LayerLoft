<!--
  Each person's own AI providers (issue #67): which are on, the order they are asked
  in, their models, the Ollama address and the API keys. Tag suggestions use only the
  providers of the person asking. Saved at /api/ai/settings; a saved key never comes
  back to the page, only that there is one.
-->
<script setup>
import { onMounted, ref } from 'vue';
import { mdiArrowUp, mdiArrowDown } from '@mdi/js';
import { api } from '../../api.js';
import { can, sessionReady } from '../../session.js';
import SettingsSection from '../../components/SettingsSection.vue';
import SavedKey from '../../components/SavedKey.vue';

const loaded = ref(false);
const saving = ref(false);
const error = ref('');
const message = ref('');
// One row for each provider, in the order they are asked: what the page shows and edits.
const rows = ref([]);
const tests = ref({});

function fill(s) {
  rows.value = (s.providers || []).map(p => ({
    id: p.id,
    label: p.label,
    paid: p.paid === true,
    needsKey: p.needs_key === true,
    hasKey: p.has_key === true,
    keyHint: p.key_hint || '',
    defaultModel: p.default_model || '',
    enabled: p.enabled === true,
    model: p.model === p.default_model ? '' : (p.model || ''),
    url: p.id === 'ollama' ? (p.url || '') : undefined,
    apiKey: '',
    removeKey: false
  }));
}

onMounted(async () => {
  try {
    // Who is logged in decides what the page shows.
    await sessionReady();
    if (!can('addOwnKeys')) return;
    fill(await api('/api/ai/settings'));
  } catch (e) {
    error.value = e.message;
  } finally {
    loaded.value = true;
  }
});

function move(i, by) {
  const list = rows.value.slice();
  const j = i + by;
  if (j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  rows.value = list;
}

function providerPatch(r) {
  const p = { enabled: r.enabled, model: r.model.trim() };
  if (r.id === 'ollama') p.url = (r.url || '').trim();
  if (r.needsKey) {
    if (r.removeKey) p.remove_key = true;
    else if (r.apiKey.trim()) p.api_key = r.apiKey.trim();
  }
  return p;
}

async function save() {
  saving.value = true;
  error.value = '';
  message.value = '';
  try {
    const body = { order: rows.value.map(r => r.id), providers: Object.fromEntries(rows.value.map(r => [r.id, providerPatch(r)])) };
    fill(await api('/api/ai/settings', { method: 'PUT', body: JSON.stringify(body) }));
    message.value = 'Your AI providers are saved.';
  } catch (e) {
    error.value = e.message;
  } finally {
    saving.value = false;
  }
}

/** Tries one provider with what is in the form now, without saving it. */
async function tryOne(r) {
  tests.value = { ...tests.value, [r.id]: { busy: true } };
  try {
    const t = await api('/api/ai/test', { method: 'POST', body: JSON.stringify({ only: r.id, providers: { [r.id]: providerPatch(r) } }) });
    tests.value = { ...tests.value, [r.id]: t.ok ? { ok: true, text: `It answered in ${t.seconds} s with: ${(t.tags || []).join(', ') || 'no tags'}.` } : { ok: false, text: t.message || 'It didn\'t answer.' } };
  } catch (e) {
    tests.value = { ...tests.value, [r.id]: { ok: false, text: e.message } };
  }
}
</script>

<template>
  <SettingsSection title="My AI providers" text="The AI providers that suggest tags, names and descriptions when you ask. Only you use them: nobody else, admins included, uses your keys or your Ollama.">
    <v-progress-linear v-if="!loaded" indeterminate color="primary" data-test="page-loading" />
    <v-alert v-if="loaded && !can('addOwnKeys')" type="info" variant="tonal">Your role can't set up AI providers of its own. An admin can change that in Settings, Users &amp; Roles.</v-alert>

    <template v-if="loaded && can('addOwnKeys')">
      <p class="ai__note">Providers that are on are asked from the top down: when one fails, the next one is asked. Free online providers (Gemini, Groq, OpenRouter) may use what is sent to them to train their AI. Ollama runs on your own computer and keeps everything on it.</p>
      <v-card v-for="(r, i) in rows" :key="r.id" variant="outlined" class="ai__provider" :data-test="`ai-provider-${r.id}`">
        <div class="ai__head">
          <v-switch v-model="r.enabled" :label="r.label" color="primary" hide-details inset class="ai__switch" :data-test="`ai-enabled-${r.id}`" />
          <v-chip v-if="r.paid" size="small" color="warning" variant="tonal">Paid</v-chip>
          <v-spacer />
          <v-btn icon variant="text" size="small" :disabled="i === 0" :aria-label="`Ask ${r.label} earlier`" @click="move(i, -1)"><v-icon :icon="mdiArrowUp" /></v-btn>
          <v-btn icon variant="text" size="small" :disabled="i === rows.length - 1" :aria-label="`Ask ${r.label} later`" @click="move(i, 1)"><v-icon :icon="mdiArrowDown" /></v-btn>
        </div>
        <div v-if="r.enabled" class="ai__fields">
          <v-text-field v-if="r.id === 'ollama'" v-model="r.url" label="Ollama address" placeholder="http://localhost:11434" inputmode="url" :data-test="`ai-url-${r.id}`" />
          <template v-if="r.needsKey">
            <div v-if="r.hasKey && !r.removeKey" class="ai__saved">
              <span>Saved key: {{ r.keyHint }}</span>
              <SavedKey :secret="`ai:${r.id}`" what="key" />
              <v-btn variant="text" size="small" class="ai__small" @click="r.removeKey = true">Remove key</v-btn>
            </div>
            <v-alert v-if="r.removeKey" type="warning" variant="tonal" density="compact">The saved key is removed when you save. <v-btn variant="text" size="small" @click="r.removeKey = false">Keep it</v-btn></v-alert>
            <v-text-field v-model="r.apiKey" type="password" autocomplete="off" :label="r.hasKey ? 'New API key (empty keeps the saved one)' : 'API key'" :data-test="`ai-key-${r.id}`" />
          </template>
          <v-text-field v-model="r.model" label="Model" :placeholder="r.defaultModel" :hint="`Empty uses ${r.defaultModel}`" persistent-hint :data-test="`ai-model-${r.id}`" />
          <div class="ai__test">
            <v-btn variant="tonal" :loading="tests[r.id] && tests[r.id].busy" class="ai__small" :data-test="`ai-test-${r.id}`" @click="tryOne(r)">Try it</v-btn>
            <span v-if="tests[r.id] && tests[r.id].text" :class="tests[r.id].ok ? 'ai__ok' : 'ai__failed'" :data-test="`ai-test-result-${r.id}`">{{ tests[r.id].text }}</span>
          </div>
        </div>
      </v-card>
      <v-alert v-if="message" type="success" variant="tonal" data-test="ai-saved">{{ message }}</v-alert>
      <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>
      <v-btn color="primary" :loading="saving" class="ai__save" data-test="ai-save" @click="save">Save</v-btn>
    </template>
  </SettingsSection>
</template>

<style scoped>
.ai__note {
  margin: 0;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: var(--ll-text-sm);
}
.ai__provider {
  padding: var(--ll-space-2) var(--ll-space-3);
}
.ai__head {
  display: flex;
  align-items: center;
  gap: var(--ll-space-2);
}
.ai__switch {
  flex: 0 1 auto;
  min-width: 0;
}
.ai__fields {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
  padding: var(--ll-space-2) 0;
}
.ai__saved {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-2);
  overflow-wrap: anywhere;
}
.ai__test {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-2);
}
.ai__small {
  min-height: var(--ll-touch-target);
}
.ai__ok {
  color: rgb(var(--v-theme-success));
}
.ai__failed {
  color: rgb(var(--v-theme-error));
}
.ai__save {
  align-self: flex-start;
  min-height: var(--ll-touch-target);
  min-width: 120px;
}
</style>
