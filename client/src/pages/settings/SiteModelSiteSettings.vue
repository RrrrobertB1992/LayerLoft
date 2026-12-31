<!--
  Settings, Connections, Model sites (issue #67): the site's part of today's Model Sites
  tab, whether Add from link for Thingiverse is on. Each person's App Token is their
  own, in My model site token. Saved at /api/model-sites/settings.
-->
<script setup>
import { onMounted, ref } from 'vue';
import { mdiLinkVariant } from '@mdi/js';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import { can, sessionReady } from '../../session.js';
import SettingsSection from '../../components/SettingsSection.vue';

const loaded = ref(false);
const loadError = ref('');
const enabled = ref(false);
const tokenSet = ref(false);
const busy = ref(false);

async function load() {
  loadError.value = '';
  try {
    await sessionReady();
    if (!can('manageSettings')) return;
    const s = await api('/api/model-sites/settings');
    enabled.value = s.thingiverse_enabled === true;
    tokenSet.value = s.thingiverse_token_set === true;
  } catch (e) {
    loadError.value = e.message;
  } finally {
    loaded.value = true;
  }
}
onMounted(load);

async function toggle(on) {
  // The switch moves at once, and goes back if the save fails.
  enabled.value = on;
  busy.value = true;
  try {
    const s = await api('/api/model-sites/settings', { method: 'POST', body: JSON.stringify({ thingiverse_enabled: on }) });
    enabled.value = s.thingiverse_enabled === true;
    tokenSet.value = s.thingiverse_token_set === true;
    notify(`Add from link ${enabled.value ? 'turned on' : 'turned off'}`);
  } catch (e) {
    enabled.value = !on;
    notify(e.message || 'Failed to save the setting', 'error');
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <SettingsSection title="Model sites" text="Add from link takes a Thingiverse link in the New model window and adds that model with its name, description, creator, license, tags, pictures and files, through Thingiverse's official API.">
    <v-progress-linear v-if="!loaded" indeterminate color="primary" data-test="page-loading" />
    <v-alert v-if="loaded && !can('manageSettings')" type="info" variant="tonal">Only an admin can change this.</v-alert>
    <v-alert v-if="loadError" type="error" variant="tonal">
      The model site settings couldn't load: {{ loadError }}
      <template #append><v-btn variant="text" @click="load">Try again</v-btn></template>
    </v-alert>
    <v-card v-if="loaded && can('manageSettings') && !loadError" variant="flat" class="site-sites">
      <v-switch :model-value="enabled" :loading="busy" color="primary" inset hide-details data-test="site-sites-enabled" @update:model-value="toggle">
        <template #label><span class="site-sites__switch"><strong>Turn on Add from link for Thingiverse</strong><span class="site-sites__hint">Nothing is sent to Thingiverse until this is on and a person has saved their App Token.</span></span></template>
      </v-switch>
      <p class="site-sites__hint">The App Token is each account's own: each person adds from a link with their own token, and nobody else uses it. Models added this way keep their creator's name, license and a link to their page: follow each model's license.</p>
      <v-alert v-if="enabled && !tokenSet && can('addOwnKeys')" type="info" variant="tonal" data-test="site-sites-no-token">Add from link works for you once you save your App Token in My model site token.</v-alert>
      <v-btn v-if="can('addOwnKeys')" variant="tonal" to="/settings/model-sites" :prepend-icon="mdiLinkVariant" class="site-sites__btn" data-test="site-sites-mine">My model site token</v-btn>
    </v-card>
  </SettingsSection>
</template>

<style scoped>
.site-sites {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-3);
  padding: var(--ll-space-4);
  background: rgb(var(--v-theme-surface));
  border-radius: var(--ll-radius-lg);
}
.site-sites__switch {
  display: flex;
  flex-direction: column;
  padding: var(--ll-space-1) 0;
}
.site-sites__hint {
  margin: 0;
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.site-sites__btn {
  align-self: flex-start;
  min-height: var(--ll-touch-target);
}
</style>
