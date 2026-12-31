<!--
  Settings, Accounts and security, Security (issue #67), as today's Security tab: open
  registration and private mode, single sign-on (OpenID Connect) with Test discovery
  and a saved client secret that never comes back to the page, and the addresses
  blocked after repeated failed logins, with Unblock.
-->
<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { mdiRefresh } from '@mdi/js';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import { can, sessionReady } from '../../session.js';
import { dateTimeText } from '../../format.js';
import { useUnsaved } from '../../unsaved.js';
import SettingsSection from '../../components/SettingsSection.vue';
import SavedKey from '../../components/SavedKey.vue';
import SaveBar from '../../components/settings/SaveBar.vue';
import LeaveDialog from '../../components/settings/LeaveDialog.vue';

const KEYS = ['open_registration', 'require_login_to_view', 'oidc_enabled', 'oidc_issuer_url', 'oidc_client_id', 'oidc_client_secret', 'oidc_button_label', 'oidc_admin_group'];
const loaded = ref(false);
const loadError = ref('');
const hasSecret = ref(false);
const saved = ref(null);
const form = reactive({});
const saving = ref(false);
const saveError = ref('');

const yes = v => v === true || v === 'true';
function fromConfig(c) {
  return {
    open_registration: yes(c.open_registration),
    require_login_to_view: yes(c.require_login_to_view),
    oidc_enabled: yes(c.oidc_enabled),
    oidc_issuer_url: c.oidc_issuer_url || '',
    oidc_client_id: c.oidc_client_id || '',
    oidc_client_secret: '',
    oidc_button_label: c.oidc_button_label || 'Single Sign-On',
    oidc_admin_group: c.oidc_admin_group || ''
  };
}
async function read() {
  const c = await api('/api/settings/system');
  hasSecret.value = c.oidc_has_secret === true;
  saved.value = fromConfig(c);
  Object.assign(form, saved.value);
}
async function load() {
  loadError.value = '';
  try {
    await sessionReady();
    if (!can('manageSettings')) return;
    await read();
    loadBlocked();
  } catch (e) {
    loadError.value = e.message;
  } finally {
    loaded.value = true;
  }
}
onMounted(load);

const dirty = computed(() => Boolean(saved.value) && KEYS.some(k => form[k] !== saved.value[k]));
const { asking, stay, leave } = useUnsaved(() => dirty.value);
function discard() {
  Object.assign(form, saved.value);
  saveError.value = '';
}
async function save() {
  saving.value = true;
  saveError.value = '';
  try {
    const body = {};
    for (const k of KEYS) body[k] = typeof form[k] === 'boolean' ? String(form[k]) : String(form[k] || '').trim();
    // An empty secret box keeps the saved secret.
    if (!body.oidc_client_secret) delete body.oidc_client_secret;
    await api('/api/settings/system', { method: 'POST', body: JSON.stringify(body) });
    await read();
    notify('Security settings saved');
  } catch (e) {
    saveError.value = e.message;
  } finally {
    saving.value = false;
  }
}

// ── Test discovery ──
const testing = ref(false);
const test = ref(null);
async function testDiscovery() {
  const url = String(form.oidc_issuer_url || '').trim();
  if (!url) {
    test.value = { ok: false, text: 'Type the issuer address first.' };
    return;
  }
  testing.value = true;
  test.value = null;
  try {
    const res = await api('/api/settings/oidc/test', { method: 'POST', body: JSON.stringify({ issuer_url: url }) });
    if (!res || !res.success) throw new Error((res && res.error) || 'Discovery failed');
    test.value = { ok: true, text: `Found it: sign-in at ${res.endpoints.authorization_endpoint} and tokens at ${res.endpoints.token_endpoint}.` };
  } catch (e) {
    test.value = { ok: false, text: e.message };
  } finally {
    testing.value = false;
  }
}

// ── Blocked addresses ──
const blocked = ref([]);
const blockedLoaded = ref(false);
const blockedError = ref('');
async function loadBlocked() {
  blockedError.value = '';
  try {
    const list = await api('/api/system/blocked-ips');
    blocked.value = Array.isArray(list) ? list : [];
  } catch (e) {
    blockedError.value = e.message || 'Failed to read the blocked addresses';
  } finally {
    blockedLoaded.value = true;
  }
}
async function unblock(ip) {
  try {
    await api('/api/system/unblock-ip', { method: 'POST', body: JSON.stringify({ ip }) });
    notify(`Unblocked ${ip}`);
    await loadBlocked();
  } catch (e) {
    notify(e.message, 'error');
  }
}
</script>

<template>
  <SettingsSection title="Security" text="Who may see LayerLoft and make an account, single sign-on, and addresses blocked after failed logins.">
    <v-progress-linear v-if="!loaded" indeterminate color="primary" data-test="page-loading" />
    <v-alert v-if="loaded && !can('manageSettings')" type="info" variant="tonal">Only an admin can change this.</v-alert>
    <v-alert v-if="loadError" type="error" variant="tonal">
      The security settings couldn't load: {{ loadError }}
      <template #append><v-btn variant="text" @click="load">Try again</v-btn></template>
    </v-alert>

    <template v-if="loaded && saved">
      <v-card variant="flat" class="sec__card">
        <h3 class="sec__heading">Access</h3>
        <v-switch v-model="form.open_registration" color="primary" inset hide-details data-test="sec-open-registration">
          <template #label><span class="sec__switch"><strong>Open registration</strong><span class="sec__hint">Anyone who opens LayerLoft may make an account, without an invite.</span></span></template>
        </v-switch>
        <v-switch v-model="form.require_login_to_view" color="primary" inset hide-details data-test="sec-private">
          <template #label><span class="sec__switch"><strong>Private mode</strong><span class="sec__hint">Everyone has to log in before they see any model.</span></span></template>
        </v-switch>
      </v-card>

      <v-card variant="flat" class="sec__card">
        <h3 class="sec__heading">Single sign-on (OpenID Connect)</h3>
        <p class="sec__hint">Log in with your own identity provider, such as Authentik, Keycloak, Authelia, Pocket ID or Okta.</p>
        <v-switch v-model="form.oidc_enabled" color="primary" inset hide-details data-test="sec-oidc">
          <template #label><span class="sec__switch"><strong>Turn on single sign-on</strong><span class="sec__hint">Shows a single sign-on button where people log in.</span></span></template>
        </v-switch>
        <div class="sec__row">
          <v-text-field v-model="form.oidc_issuer_url" type="url" label="Issuer address" placeholder="https://auth.example.com/application/o/layerloft/" hint="The address of your identity provider that has .well-known/openid-configuration." persistent-hint data-test="sec-issuer" />
          <v-btn variant="tonal" :loading="testing" class="sec__btn" data-test="sec-test" @click="testDiscovery">Test discovery</v-btn>
        </div>
        <v-alert v-if="test" :type="test.ok ? 'success' : 'error'" variant="tonal" class="sec__result" data-test="sec-test-result">{{ test.text }}</v-alert>
        <v-text-field v-model="form.oidc_client_id" label="Client ID" placeholder="layerloft-client" autocomplete="off" name="oidc_client_id" data-test="sec-client-id" />
        <v-text-field v-model="form.oidc_client_secret" type="password" autocomplete="new-password" name="oidc_client_secret" :label="hasSecret ? 'New client secret (empty keeps the saved one)' : 'Client secret'" data-test="sec-client-secret" />
        <div v-if="hasSecret" class="sec__saved" data-test="sec-secret-saved">
          <span class="sec__hint">A client secret is saved.</span>
          <SavedKey secret="oidc" what="secret" />
        </div>
        <v-text-field v-model="form.oidc_button_label" label="Button text" placeholder="Log in with Authentik" data-test="sec-button-label" />
        <v-text-field v-model="form.oidc_admin_group" label="Admin group (optional)" placeholder="layerloft-admins" hint="People in this group of your identity provider become admins." persistent-hint data-test="sec-admin-group" />
      </v-card>

      <v-card variant="flat" class="sec__card" data-test="sec-blocked">
        <div class="sec__head">
          <h3 class="sec__heading">Blocked addresses</h3>
          <v-btn variant="text" :prepend-icon="mdiRefresh" data-test="sec-blocked-refresh" @click="loadBlocked">Refresh</v-btn>
        </div>
        <p class="sec__hint">Addresses blocked for a while after repeated failed logins. Unblock one to let it try again now.</p>
        <v-alert v-if="blockedError" type="error" variant="tonal">{{ blockedError }}</v-alert>
        <p v-else-if="blockedLoaded && !blocked.length" class="sec__hint" data-test="sec-blocked-none">No address is blocked now.</p>
        <v-list v-else class="sec__list">
          <v-list-item v-for="b in blocked" :key="b.ip" class="sec__item" :title="b.ip" :subtitle="`${b.attempts} failed ${b.attempts === 1 ? 'attempt' : 'attempts'}, blocked ${dateTimeText(b.blockedAt)}`">
            <template #append><v-btn variant="text" color="error" size="small" data-test="sec-unblock" @click="unblock(b.ip)">Unblock</v-btn></template>
          </v-list-item>
        </v-list>
      </v-card>

      <v-alert v-if="saveError" type="error" variant="tonal" data-test="sec-save-error">{{ saveError }}</v-alert>
      <SaveBar :dirty="dirty" :saving="saving" label="Save security settings" @save="save" @discard="discard" />
    </template>
    <LeaveDialog :model-value="asking" part="Security" @stay="stay" @leave="leave" />
  </SettingsSection>
</template>

<style scoped>
.sec__card {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-3);
  padding: var(--ll-space-4);
  background: rgb(var(--v-theme-surface));
  border-radius: var(--ll-radius-lg);
}
.sec__heading {
  margin: 0;
  font-size: var(--ll-text-lg);
  font-weight: 600;
}
.sec__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--ll-space-2);
}
.sec__switch {
  display: flex;
  flex-direction: column;
  padding: var(--ll-space-1) 0;
}
.sec__hint {
  margin: 0;
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.sec__row {
  display: flex;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: var(--ll-space-2);
}
.sec__row :deep(.v-input) {
  flex: 1 1 280px;
  min-width: 0;
}
.sec__btn {
  min-height: 56px;
}
.sec__result {
  overflow-wrap: anywhere;
}
.sec__saved {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-2);
}
.sec__list {
  background: transparent;
  padding: 0;
}
.sec__item {
  border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
@media (max-width: 599px) {
  .sec__card {
    padding: var(--ll-space-3);
  }
}
</style>
