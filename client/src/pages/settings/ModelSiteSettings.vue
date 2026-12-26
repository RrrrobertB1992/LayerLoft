<!--
  Each person's own Thingiverse token for Add from link (issue #67). Only they use it.
  Whether Add from link is on is the site's choice, made by an admin. Saved at
  /api/model-sites/settings; the token never comes back to the page.
-->
<script setup>
import { onMounted, ref } from 'vue';
import { mdiOpenInNew } from '@mdi/js';
import { api } from '../../api.js';
import { can, sessionReady } from '../../session.js';
import SettingsSection from '../../components/SettingsSection.vue';
import SavedKey from '../../components/SavedKey.vue';

const loaded = ref(false);
const saving = ref(false);
const error = ref('');
const message = ref('');
const enabled = ref(false);
const tokenSet = ref(false);
const token = ref('');

function fill(s) {
  enabled.value = s.thingiverse_enabled === true;
  tokenSet.value = s.thingiverse_token_set === true;
}

onMounted(async () => {
  try {
    // Who is logged in decides what the page shows.
    await sessionReady();
    if (!can('addOwnKeys')) return;
    fill(await api('/api/model-sites/settings'));
  } catch (e) {
    error.value = e.message;
  } finally {
    loaded.value = true;
  }
});

async function send(body, done) {
  saving.value = true;
  error.value = '';
  message.value = '';
  try {
    fill(await api('/api/model-sites/settings', { method: 'POST', body: JSON.stringify(body) }));
    token.value = '';
    message.value = done;
  } catch (e) {
    error.value = e.message;
  } finally {
    saving.value = false;
  }
}
const save = () => send({ thingiverse_token: token.value.trim() }, 'Your Thingiverse token is saved.');
const remove = () => send({ remove_thingiverse_token: true }, 'Your Thingiverse token is removed.');
</script>

<template>
  <SettingsSection title="My model site token" text="Add from link adds a Thingiverse model from its link with your own App Token. Only you use it.">
    <v-progress-linear v-if="!loaded" indeterminate color="primary" data-test="page-loading" />
    <v-alert v-if="loaded && !can('addOwnKeys')" type="info" variant="tonal">Your role can't save a token of its own. An admin can change that in Settings, Users &amp; Roles.</v-alert>

    <template v-if="loaded && can('addOwnKeys')">
      <v-alert v-if="!enabled" type="info" variant="tonal" data-test="sites-off">Add from link is turned off for this site. An admin can turn it on in today's Settings, Model Sites. You can still save your token now.</v-alert>
      <ol class="sites__steps">
        <li>Make a free app at <a href="https://www.thingiverse.com/apps/create" target="_blank" rel="noopener noreferrer">thingiverse.com/apps/create</a> (you accept Thingiverse's API terms there).</li>
        <li>Copy its <strong>App Token</strong>, not the Client ID or the Client Secret.</li>
        <li>Paste it here and save.</li>
      </ol>
      <div v-if="tokenSet" class="sites__saved" data-test="sites-token-saved">
        <span>You have a token saved.</span>
        <SavedKey secret="thingiverse" what="token" />
        <v-btn variant="text" size="small" :loading="saving" class="sites__small" data-test="sites-remove" @click="remove">Remove token</v-btn>
      </div>
      <v-text-field v-model="token" type="password" autocomplete="off" :label="tokenSet ? 'New App Token (replaces the saved one)' : 'App Token'" data-test="sites-token" />
      <v-alert v-if="message" type="success" variant="tonal" data-test="sites-saved">{{ message }}</v-alert>
      <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>
      <div class="sites__buttons">
        <v-btn color="primary" :loading="saving" :disabled="!token.trim()" class="sites__small" data-test="sites-save" @click="save">Save</v-btn>
        <v-btn variant="text" href="https://www.thingiverse.com/apps/create" target="_blank" rel="noopener noreferrer" :append-icon="mdiOpenInNew" class="sites__small">Make a Thingiverse app</v-btn>
      </div>
    </template>
  </SettingsSection>
</template>

<style scoped>
.sites__steps {
  margin: 0;
  padding-left: var(--ll-space-5);
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-1);
}
.sites__saved {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-2);
}
.sites__buttons {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ll-space-2);
}
.sites__small {
  min-height: var(--ll-touch-target);
}
</style>
