<!--
  Profile (issue #67), with everything today's My Profile page has: the user name and
  email, a new password with the current one, the slicer files open in, Save; Sign out
  everywhere; and an API key for other tools, with when it runs out. Today's "Local
  appearance" tab is Look now, each person's own. Saved at /api/auth/profile.
-->
<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
<<<<<<< HEAD
import { useRouter } from 'vue-router';
=======
>>>>>>> origin/release/5.0
import { mdiContentCopy, mdiKeyOutline, mdiLogout, mdiPaletteOutline } from '@mdi/js';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import { loadSession, session, sessionReady } from '../../session.js';
import { useUnsaved } from '../../unsaved.js';
<<<<<<< HEAD
import { logOut as logOutHere, PASSWORD_RULE, passwordOk } from '../../auth.js';
=======
>>>>>>> origin/release/5.0
import SettingsSection from '../../components/SettingsSection.vue';
import SaveBar from '../../components/settings/SaveBar.vue';
import LeaveDialog from '../../components/settings/LeaveDialog.vue';
import ModelDialog from '../../components/model/ModelDialog.vue';

const SLICERS = [
  { id: '', title: 'None (ask every time)' },
  { id: 'orcaslicer', title: 'OrcaSlicer' },
  { id: 'elegooslicer', title: 'Elegoo Slicer' },
  { id: 'crealityprint', title: 'Creality Print' },
  { id: 'cura', title: 'UltiMaker Cura' },
  { id: 'bambustudio', title: 'Bambu Studio' }
];

<<<<<<< HEAD
const router = useRouter();
=======
>>>>>>> origin/release/5.0
const loaded = ref(false);
const saved = ref(null);
const form = reactive({ username: '', email: '', password: '', current_password: '', preferred_slicer: '' });
const saving = ref(false);
const saveError = ref('');

function fill(user) {
  saved.value = { username: user.username || '', email: user.email || '', preferred_slicer: user.preferred_slicer || '' };
  Object.assign(form, saved.value, { password: '', current_password: '' });
}
onMounted(async () => {
  await sessionReady();
  if (session.user) fill(session.user);
  loaded.value = true;
});

const dirty = computed(() => Boolean(saved.value) && (form.username !== saved.value.username || form.email !== saved.value.email
  || form.preferred_slicer !== saved.value.preferred_slicer || Boolean(form.password)));
const { asking, stay, leave } = useUnsaved(() => dirty.value);

function discard() {
  fill({ ...saved.value });
  saveError.value = '';
}
<<<<<<< HEAD
=======
const PASSWORD_RULE = 'At least 8 characters, with letters and numbers.';
>>>>>>> origin/release/5.0
async function save() {
  saveError.value = '';
  const username = form.username.trim();
  const email = form.email.trim();
  if (!username) return (saveError.value = 'Give your account a user name.');
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) return (saveError.value = 'Enter an email address, like name@example.com.');
<<<<<<< HEAD
  if (form.password && !passwordOk(form.password)) {
=======
  if (form.password && (form.password.length < 8 || !/[a-zA-Z]/.test(form.password) || !/[0-9]/.test(form.password))) {
>>>>>>> origin/release/5.0
    return (saveError.value = `The new password is too simple. ${PASSWORD_RULE}`);
  }
  const body = { username, email, preferred_slicer: form.preferred_slicer };
  if (form.password) {
    body.password = form.password;
    body.current_password = form.current_password;
  }
  saving.value = true;
  try {
    await api('/api/auth/profile', { method: 'PUT', body: JSON.stringify(body) });
    const changedPassword = Boolean(form.password);
    await loadSession();
    if (session.user) fill(session.user);
    notify(changedPassword ? 'Profile saved. Your other logins and API keys stopped working.' : 'Profile saved');
  } catch (e) {
    saveError.value = /current password/i.test(e.message) ? 'Enter your current password to set a new one.'
      : /taken/i.test(e.message) ? 'That user name or email belongs to another account.' : e.message;
  } finally {
    saving.value = false;
  }
}

// ── Sign out everywhere ──
const signingOut = ref(false);
const askSignOut = ref(false);
<<<<<<< HEAD
async function signOutEverywhere() {
  signingOut.value = true;
  try {
    await logOutHere(true);
    askSignOut.value = false;
    notify('Signed out everywhere');
    router.replace({ path: '/login', query: { why: 'signedout' } });
=======
function afterSignOut(text) {
  localStorage.removeItem('pv_csrf_token');
  localStorage.removeItem('pv_user');
  notify(text);
  // Logging in is still on today's page.
  window.location.href = '/';
}
async function signOutEverywhere() {
  signingOut.value = true;
  try {
    await api('/api/auth/logout-all', { method: 'POST' });
    askSignOut.value = false;
    afterSignOut('Signed out everywhere');
>>>>>>> origin/release/5.0
  } catch (e) {
    notify(e.message || 'Could not sign out', 'error');
  } finally {
    signingOut.value = false;
  }
}
async function logOut() {
<<<<<<< HEAD
  await logOutHere(false);
  notify('Logged out');
  router.replace({ path: '/login', query: { why: 'signedout' } });
=======
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } catch (e) { /* signed out here either way */ }
  afterSignOut('Logged out');
>>>>>>> origin/release/5.0
}

// ── API key ──
const DAYS = [{ value: 30, title: '30 days' }, { value: 90, title: '90 days' }, { value: 365, title: '1 year' }, { value: 0, title: 'Never' }];
const days = ref(365);
const key = ref('');
const keyExpires = ref(null);
const making = ref(false);
async function makeKey() {
  making.value = true;
  try {
    const res = await api('/api/auth/api-key', { method: 'POST', body: JSON.stringify({ expires_in_days: days.value }) });
    key.value = res.api_key || '';
    keyExpires.value = res.expires_at || null;
    notify('API key made');
  } catch (e) {
    notify(e.message || 'Failed to make an API key', 'error');
  } finally {
    making.value = false;
  }
}
const keyWhen = computed(() => (keyExpires.value ? `Runs out on ${new Date(keyExpires.value).toLocaleDateString()}.` : 'Never runs out.'));
async function copyKey() {
  try {
    await navigator.clipboard.writeText(key.value);
    notify('API key copied');
  } catch (e) {
    notify('Copying isn\'t allowed here. Select the key and copy it.', 'error');
  }
}
</script>

<template>
  <SettingsSection title="Profile" text="Your account: its name, email and password, the slicer files open in, and keys for other tools.">
    <v-progress-linear v-if="!loaded" indeterminate color="primary" data-test="page-loading" />
<<<<<<< HEAD
    <v-alert v-if="loaded && !session.user" type="info" variant="tonal" data-test="profile-guest">
      Log in to see your profile.
      <template #append><v-btn variant="text" :to="{ path: '/login', query: { next: '/settings/profile' } }" data-test="profile-login">Log in</v-btn></template>
    </v-alert>
=======
    <v-alert v-if="loaded && !session.user" type="info" variant="tonal" data-test="profile-guest">Log in to see your profile. <a href="/">Log in</a></v-alert>
>>>>>>> origin/release/5.0

    <template v-if="loaded && session.user && saved">
      <v-card variant="flat" class="profile__card" data-test="profile-account">
        <h3 class="profile__heading">Account details</h3>
        <div class="profile__who">
          <span class="profile__avatar" aria-hidden="true">{{ (saved.username || '?').charAt(0).toUpperCase() }}</span>
          <span class="profile__who-text"><strong>{{ saved.username }}</strong><span class="profile__text" data-test="profile-role">{{ session.user.roleName || session.user.role }}</span></span>
        </div>
        <v-text-field v-model="form.username" label="User name" autocomplete="username" maxlength="100" data-test="profile-username" />
        <v-text-field v-model="form.email" type="email" label="Email address" autocomplete="email" data-test="profile-email" />
        <v-text-field v-model="form.password" type="password" label="New password" autocomplete="new-password" placeholder="Leave empty to keep your password" persistent-placeholder :hint="PASSWORD_RULE" persistent-hint data-test="profile-password" />
        <v-text-field v-if="form.password" v-model="form.current_password" type="password" label="Current password" autocomplete="current-password" hint="Needed to set a new password. Not needed for an account made by single sign-on. Changing the password signs out every other login and API key." persistent-hint data-test="profile-current-password" />
        <v-select v-model="form.preferred_slicer" :items="SLICERS" item-title="title" item-value="id" label="Your slicer" hint="Open in slicer on a model's files lists it first." persistent-hint data-test="profile-slicer" />
      </v-card>

      <v-card variant="flat" class="profile__card">
        <h3 class="profile__heading">How LayerLoft looks</h3>
        <p class="profile__text">Your theme, accent color, the page that opens first and what the model cards show are in Look.</p>
        <div><v-btn variant="tonal" to="/settings/look" :prepend-icon="mdiPaletteOutline" data-test="profile-look">Open Look</v-btn></div>
      </v-card>

      <v-card variant="flat" class="profile__card" data-test="profile-api">
        <h3 class="profile__heading">API key</h3>
        <p class="profile__text">A key lets other tools (like an OrcaSlicer post-processing script) use LayerLoft as you. Keep it secret: anyone with it can do what you can. Making a new key leaves the older ones working until they run out or you sign out everywhere.</p>
        <div class="profile__row">
          <v-select v-model="days" :items="DAYS" item-title="title" item-value="value" label="Runs out after" hide-details class="profile__days" data-test="profile-api-days" />
          <v-btn variant="outlined" :loading="making" :prepend-icon="mdiKeyOutline" class="profile__btn" data-test="profile-api-make" @click="makeKey">Make a new API key</v-btn>
        </div>
        <template v-if="key">
          <v-alert type="success" variant="tonal" data-test="profile-api-result">
            <span class="profile__key" data-test="profile-api-key">{{ key }}</span>
            <span class="profile__text" data-test="profile-api-expiry">{{ keyWhen }} It is shown only now.</span>
            <template #append><v-btn variant="text" :prepend-icon="mdiContentCopy" data-test="profile-api-copy" @click="copyKey">Copy</v-btn></template>
          </v-alert>
        </template>
      </v-card>

      <v-card variant="flat" class="profile__card" data-test="profile-sessions">
        <h3 class="profile__heading">Signing out</h3>
        <p class="profile__text">Log out signs out this browser. Sign out everywhere signs this account out on every device and ends every API key you made; you log in again afterwards.</p>
        <div class="profile__row">
          <v-btn variant="outlined" :prepend-icon="mdiLogout" class="profile__btn" data-test="profile-logout" @click="logOut">Log out</v-btn>
          <v-btn color="error" variant="outlined" class="profile__btn" data-test="profile-signout-all" @click="askSignOut = true">Sign out everywhere</v-btn>
        </div>
      </v-card>

      <v-alert v-if="saveError" type="error" variant="tonal" data-test="profile-save-error">{{ saveError }}</v-alert>
      <SaveBar :dirty="dirty" :saving="saving" label="Save profile" @save="save" @discard="discard" />
    </template>

    <ModelDialog v-model="askSignOut" title="Sign out everywhere?">
      <p>Every login and API key of this account stops working, this browser's too.</p>
      <template #actions>
        <v-btn variant="text" @click="askSignOut = false">Cancel</v-btn>
        <v-btn color="error" variant="flat" :loading="signingOut" data-test="profile-signout-confirm" @click="signOutEverywhere">Sign out everywhere</v-btn>
      </template>
    </ModelDialog>
    <LeaveDialog :model-value="asking" part="Profile" @stay="stay" @leave="leave" />
  </SettingsSection>
</template>

<style scoped>
.profile__card {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-3);
  padding: var(--ll-space-4);
  background: rgb(var(--v-theme-surface));
  border-radius: var(--ll-radius-lg);
}
.profile__heading {
  margin: 0;
  font-size: var(--ll-text-lg);
  font-weight: 600;
}
.profile__text {
  margin: 0;
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.profile__who {
  display: flex;
  align-items: center;
  gap: var(--ll-space-3);
}
.profile__avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  font-size: 20px;
  font-weight: 600;
  background: rgb(var(--v-theme-primary));
  color: rgb(var(--v-theme-on-primary));
}
.profile__who-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow-wrap: anywhere;
}
.profile__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-3);
}
.profile__days {
  flex: 0 1 220px;
}
.profile__btn {
  min-height: var(--ll-touch-target);
}
.profile__key {
  display: block;
  font-family: ui-monospace, monospace;
  font-size: var(--ll-text-sm);
  word-break: break-all;
  margin-bottom: var(--ll-space-1);
}
</style>
