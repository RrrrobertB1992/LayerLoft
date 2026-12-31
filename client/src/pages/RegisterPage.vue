<!--
  Register (#67), as today's Register window: a user name, email and password, with
  the invite from an invite link (?token=, or ?invite= as in older links). Without an
  invite it works only when anyone may register (or for the very first account, the
  Owner); otherwise it says how to get one.
-->
<script setup>
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '../api.js';
import { PASSWORD_RULE, focusIfIdle, passwordOk } from '../auth.js';
import { notify } from '../notice.js';
import { session, sessionReady } from '../session.js';
import AuthCard from '../components/auth/AuthCard.vue';

const route = useRoute();
const router = useRouter();
const token = computed(() => String(route.query.token || route.query.invite || ''));
const ready = ref(false);
const firstBox = ref(null);
onMounted(async () => {
  await sessionReady();
  ready.value = true;
  focusIfIdle(firstBox);
});
const open = computed(() => session.config && session.config.open_registration === true);
const allowed = computed(() => Boolean(token.value) || open.value);

const username = ref('');
const email = ref('');
const password = ref('');
const busy = ref(false);
const error = ref('');

async function submit() {
  error.value = '';
  if (!username.value.trim()) return (error.value = 'Choose a user name.');
  if (!/^[^\s@]+@[^\s@]+$/.test(email.value.trim())) return (error.value = 'Enter an email address, like name@example.com.');
  if (!passwordOk(password.value)) return (error.value = `The password is too simple. ${PASSWORD_RULE}`);
  busy.value = true;
  try {
    await api('/api/auth/register', { method: 'POST', body: JSON.stringify({ username: username.value.trim(), email: email.value.trim(), password: password.value, invite_token: token.value || undefined }) });
    notify('Registration successful. Log in to start.');
    router.replace({ path: '/login', query: { user: username.value.trim(), why: 'registered' } });
  } catch (e) {
    error.value = /taken/i.test(e.message) ? 'That user name or email belongs to another account.'
      : /does not match/i.test(e.message) ? 'Use the email address the invite was sent to.'
        : /invalid or expired invite/i.test(e.message) ? 'This invite link is used or too old. Ask for a new one.'
          : /requires an invite/i.test(e.message) ? 'You need an invite to register here.' : e.message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AuthCard title="Register" :text="token ? 'You were invited. Choose a user name and password.' : ''">
    <template v-if="ready && !allowed">
      <p data-test="register-closed">Accounts here are made by invite. Ask whoever runs this LayerLoft to send you one, then open the link in the invite.</p>
      <v-btn variant="tonal" to="/login" data-test="register-login">Back to Log in</v-btn>
    </template>
    <template v-else-if="ready">
      <v-form class="register__form" data-test="register-form" @submit.prevent="submit">
        <v-text-field ref="firstBox" v-model="username" label="User name" autocomplete="username" maxlength="100" data-test="register-username" />
        <v-text-field v-model="email" type="email" label="Email address" autocomplete="email" :hint="token ? 'The address the invite was sent to.' : ''" persistent-hint data-test="register-email" />
        <v-text-field v-model="password" type="password" label="Password" autocomplete="new-password" :hint="PASSWORD_RULE" persistent-hint data-test="register-password" />
        <v-alert v-if="error" type="error" variant="tonal" data-test="register-error">{{ error }}</v-alert>
        <v-btn type="submit" color="primary" variant="flat" size="large" block :loading="busy" data-test="register-submit">Register</v-btn>
      </v-form>
      <RouterLink to="/login" class="register__link" data-test="register-login">Already have an account? Log in</RouterLink>
    </template>
  </AuthCard>
</template>

<style scoped>
.register__form {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
}
.register__link {
  color: rgb(var(--v-theme-primary));
  min-height: var(--ll-touch-target);
  display: inline-flex;
  align-items: center;
}
</style>
