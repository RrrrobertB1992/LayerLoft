<!--
  Settings, Connections, Email (SMTP) (issue #67), as today's SMTP & Mail tab: the mail
  server for invitations and password reset mails, LayerLoft's web address that the
  links in them start with, and Send test email (which saves what is on the form first,
  as today's). A saved password never comes back to the page; Show asks for your own.
-->
<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import { can, session, sessionReady } from '../../session.js';
import { useUnsaved } from '../../unsaved.js';
import SettingsSection from '../../components/SettingsSection.vue';
import SavedKey from '../../components/SavedKey.vue';
import SaveBar from '../../components/settings/SaveBar.vue';
import LeaveDialog from '../../components/settings/LeaveDialog.vue';
import ModelDialog from '../../components/model/ModelDialog.vue';

const SECURE = [
  { value: 'false', title: 'STARTTLS (port 587)' },
  { value: 'true', title: 'SSL or TLS (port 465)' }
];
const FIELDS = ['smtp_host', 'smtp_port', 'smtp_secure', 'smtp_user', 'smtp_pass', 'instance_url', 'smtp_from'];

const loaded = ref(false);
const loadError = ref('');
const hasPass = ref(false);
const saved = ref(null);
const form = reactive({});
const saving = ref(false);
const saveError = ref('');

function fromConfig(c) {
  return {
    smtp_host: c.smtp_host || '',
    smtp_port: String(c.smtp_port || 587),
    smtp_secure: c.smtp_secure === 'true' ? 'true' : 'false',
    smtp_user: c.smtp_user || '',
    smtp_pass: '',
    instance_url: c.instance_url || '',
    smtp_from: c.smtp_from || ''
  };
}
async function read() {
  const c = await api('/api/settings/smtp');
  hasPass.value = c.smtp_has_pass === true;
  saved.value = fromConfig(c);
  Object.assign(form, saved.value);
}
async function load() {
  loadError.value = '';
  try {
    await sessionReady();
    if (!can('manageSettings')) return;
    await read();
  } catch (e) {
    loadError.value = e.message;
  } finally {
    loaded.value = true;
  }
}
onMounted(load);

const dirty = computed(() => Boolean(saved.value) && FIELDS.some(k => form[k] !== saved.value[k]));
const { asking, stay, leave } = useUnsaved(() => dirty.value);

function discard() {
  Object.assign(form, saved.value);
  saveError.value = '';
}

async function send() {
  const body = Object.fromEntries(FIELDS.map(k => [k, String(form[k] ?? '').trim()]));
  // An empty password box keeps the saved password.
  if (!body.smtp_pass) delete body.smtp_pass;
  await api('/api/settings/smtp', { method: 'POST', body: JSON.stringify(body) });
  await read();
}

async function save() {
  saving.value = true;
  saveError.value = '';
  try {
    await send();
    notify('Email settings saved');
  } catch (e) {
    saveError.value = e.message;
  } finally {
    saving.value = false;
  }
}

// ── Send test email: saves the form first, so the test uses what is on screen ──
const testOpen = ref(false);
const testTo = ref('');
const testing = ref(false);
const testError = ref('');
async function openTest() {
  saveError.value = '';
  if (dirty.value) {
    saving.value = true;
    try {
      await send();
    } catch (e) {
      saveError.value = `The settings couldn't be saved before the test: ${e.message}`;
      return;
    } finally {
      saving.value = false;
    }
  }
  testTo.value = (session.user && session.user.email) || '';
  testError.value = '';
  testOpen.value = true;
}
async function sendTest() {
  if (!testTo.value.trim()) {
    testError.value = 'Type the address to send the test to.';
    return;
  }
  testing.value = true;
  testError.value = '';
  try {
    await api('/api/settings/smtp/test', { method: 'POST', body: JSON.stringify({ email: testTo.value.trim() }) });
    testOpen.value = false;
    notify('Test email sent. Check the inbox.');
  } catch (e) {
    testError.value = e.message;
  } finally {
    testing.value = false;
  }
}
</script>

<template>
  <SettingsSection title="Email (SMTP)" text="The mail server LayerLoft sends invitations and password reset mails with.">
    <v-progress-linear v-if="!loaded" indeterminate color="primary" data-test="page-loading" />
    <v-alert v-if="loaded && !can('manageSettings')" type="info" variant="tonal">Only an admin can change this.</v-alert>
    <v-alert v-if="loadError" type="error" variant="tonal">
      The email settings couldn't load: {{ loadError }}
      <template #append><v-btn variant="text" @click="load">Try again</v-btn></template>
    </v-alert>

    <template v-if="loaded && saved">
      <v-card variant="flat" class="smtp__card">
        <v-text-field v-model="form.smtp_host" label="SMTP host" placeholder="smtp.gmail.com" autocomplete="off" data-test="smtp-host" />
        <div class="smtp__row">
          <v-text-field v-model="form.smtp_port" type="number" label="SMTP port" data-test="smtp-port" />
          <v-select v-model="form.smtp_secure" :items="SECURE" label="Security" data-test="smtp-secure" />
        </div>
        <v-text-field v-model="form.smtp_user" label="SMTP user name" placeholder="user@example.com" autocomplete="off" data-test="smtp-user" />
        <v-text-field v-model="form.smtp_pass" type="password" autocomplete="new-password" :label="hasPass ? 'New SMTP password (empty keeps the saved one)' : 'SMTP password'" data-test="smtp-pass" />
        <div v-if="hasPass" class="smtp__saved" data-test="smtp-pass-saved">
          <span class="smtp__hint">A password is saved.</span>
          <SavedKey secret="smtp" what="password" />
        </div>
        <v-text-field v-model="form.instance_url" type="url" label="LayerLoft web address" placeholder="https://layerloft.example.com" hint="The address people open LayerLoft at. Links in password reset and invitation mails start with it. Without it, reset mails are only sent when LayerLoft is opened by an address on your own network (such as 192.168.1.20 or layerloft.local)." persistent-hint data-test="smtp-instance-url" />
        <v-text-field v-model="form.smtp_from" label="Sender (From)" placeholder="LayerLoft <noreply@example.com>" hint="The name and address the mails come from." persistent-hint data-test="smtp-from" />
        <v-btn variant="tonal" :loading="saving && !dirty" class="smtp__btn" data-test="smtp-test" @click="openTest">Send test email</v-btn>
      </v-card>
      <v-alert v-if="saveError" type="error" variant="tonal" data-test="smtp-save-error">{{ saveError }}</v-alert>
      <SaveBar :dirty="dirty" :saving="saving" label="Save email settings" @save="save" @discard="discard" />
    </template>

    <ModelDialog v-model="testOpen" title="Send test email">
      <p>Where should the test mail go?</p>
      <v-text-field v-model="testTo" type="email" label="Send it to" placeholder="you@example.com" autofocus data-test="smtp-test-to" @keydown.enter.prevent="sendTest" />
      <v-alert v-if="testError" type="error" variant="tonal" data-test="smtp-test-error">{{ testError }}</v-alert>
      <template #actions>
        <v-btn variant="text" @click="testOpen = false">Cancel</v-btn>
        <v-btn color="primary" variant="flat" :loading="testing" data-test="smtp-test-send" @click="sendTest">Send test</v-btn>
      </template>
    </ModelDialog>
    <LeaveDialog :model-value="asking" part="Email (SMTP)" @stay="stay" @leave="leave" />
  </SettingsSection>
</template>

<style scoped>
.smtp__card {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
  padding: var(--ll-space-4);
  background: rgb(var(--v-theme-surface));
  border-radius: var(--ll-radius-lg);
}
.smtp__row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(200px, 100%), 1fr));
  column-gap: var(--ll-space-3);
}
.smtp__saved {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-2);
}
.smtp__hint {
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.smtp__btn {
  align-self: flex-start;
  min-height: var(--ll-touch-target);
}
@media (max-width: 599px) {
  .smtp__card {
    padding: var(--ll-space-3);
  }
}
</style>
