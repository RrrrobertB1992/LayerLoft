<!--
  A saved key, token or password, shown only as dots. Show asks for the person's own
  password and then shows it, without keeping it (POST /api/system/secrets/reveal).
  Each account shows only its own printer, AI and Thingiverse keys (#67).
-->
<script setup>
import { ref } from 'vue';
import { mdiEyeOutline } from '@mdi/js';
import { api } from '../api.js';

const props = defineProps({
  secret: { type: String, required: true },
  what: { type: String, default: 'key' }
});

const open = ref(false);
const password = ref('');
const value = ref('');
const error = ref('');
const busy = ref(false);

function start() {
  password.value = '';
  value.value = '';
  error.value = '';
  open.value = true;
}

async function show() {
  busy.value = true;
  error.value = '';
  try {
    const r = await api('/api/system/secrets/reveal', { method: 'POST', body: JSON.stringify({ secret: props.secret, password: password.value }) });
    value.value = r.value;
    password.value = '';
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}

function close() {
  open.value = false;
  value.value = '';
  password.value = '';
}
</script>

<template>
  <v-btn variant="text" size="small" :prepend-icon="mdiEyeOutline" class="saved-key__button" data-test="saved-key-show" @click="start">Show {{ props.what }}</v-btn>
  <v-dialog v-model="open" max-width="420" @after-leave="close">
    <v-card :title="`Show the saved ${props.what}`">
      <v-card-text class="saved-key__body">
        <template v-if="!value">
          <p class="saved-key__text">Type your password to show it.</p>
          <v-text-field v-model="password" label="Your password" type="password" autocomplete="current-password" :error-messages="error" data-test="saved-key-password" @keyup.enter="show" />
        </template>
        <v-text-field v-else :model-value="value" :label="`Saved ${props.what}`" readonly data-test="saved-key-value" />
      </v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn variant="text" @click="close">Close</v-btn>
        <v-btn v-if="!value" color="primary" variant="flat" :loading="busy" :disabled="!password" data-test="saved-key-confirm" @click="show">Show</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.saved-key__button {
  min-height: var(--ll-touch-target);
}
.saved-key__body {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
}
.saved-key__text {
  margin: 0;
}
</style>
