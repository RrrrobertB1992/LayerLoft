<!--
  Log in (#67), with everything today's Login window has: single sign-on when it is
  turned on, the user name or email and the password, Register when anyone may, and
  Forgot password. ?next= is the page to open afterwards (only a page of LayerLoft),
  ?user= fills in the name (after registering), and ?why= says why a login is needed.
-->
<script setup>
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { mdiEyeOutline, mdiEyeOffOutline, mdiLockOutline } from '@mdi/js';
import { useFirstBox, logIn, safeNext } from '../auth.js';
import { notify } from '../notice.js';
import { session, sessionReady } from '../session.js';
import AuthCard from '../components/auth/AuthCard.vue';

const route = useRoute();
const router = useRouter();
const next = computed(() => safeNext(String(route.query.next || '')));
const WHY = {
  private: 'This LayerLoft is private. Log in to see it.',
  reset: 'Your password was changed. Log in with the new one.',
  registered: 'Your account is ready. Log in to start.',
  signedout: 'You were signed out.',
  add: 'Log in to add a model.'
};
const why = computed(() => WHY[route.query.why] || '');

const username = ref(String(route.query.user || ''));
const password = ref('');
const showPassword = ref(false);
const busy = ref(false);
const error = ref('');
const ready = ref(false);
const firstBox = useFirstBox();
const config = computed(() => session.config || {});
const sso = computed(() => config.value.oidc_enabled === true || config.value.oidc_enabled === 'true');
const ssoLabel = computed(() => config.value.oidc_button_label || 'Single Sign-On');
const canRegister = computed(() => config.value.open_registration === true);

onMounted(async () => {
  await sessionReady();
  ready.value = true;
});

async function submit() {
  error.value = '';
  if (!username.value.trim() || !password.value) return (error.value = 'Enter your user name or email and your password.');
  busy.value = true;
  try {
    const user = await logIn(username.value.trim(), password.value);
    notify(`Welcome back, ${user.username}`);
    router.replace(next.value);
  } catch (e) {
    error.value = e.status === 401 ? 'That user name or password isn\'t right.' : e.status === 429 ? e.message : (e.message || 'Login failed');
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AuthCard title="Log in" :text="why">
    <template v-if="ready && session.user">
      <p data-test="login-already">You're logged in as <strong>{{ session.user.username }}</strong>.</p>
      <v-btn color="primary" variant="flat" size="large" :to="next" data-test="login-continue">Continue</v-btn>
    </template>
    <template v-else>
      <template v-if="sso">
        <v-btn variant="outlined" size="large" block href="/api/auth/oidc/login" :prepend-icon="mdiLockOutline" data-test="login-sso">{{ ssoLabel }}</v-btn>
        <div class="login__or" aria-hidden="true"><span /><small>or with a password</small><span /></div>
      </template>
      <v-form class="login__form" data-test="login-form" @submit.prevent="submit">
        <v-text-field ref="firstBox" v-model="username" label="User name or email" autocomplete="username" data-test="login-username" />
        <v-text-field v-model="password" :type="showPassword ? 'text' : 'password'" label="Password" autocomplete="current-password" data-test="login-password">
          <template #append-inner>
            <v-btn icon variant="text" size="small" :aria-label="showPassword ? 'Hide the password' : 'Show the password'" data-test="login-show" @click="showPassword = !showPassword"><v-icon :icon="showPassword ? mdiEyeOffOutline : mdiEyeOutline" /></v-btn>
          </template>
        </v-text-field>
        <v-alert v-if="error" type="error" variant="tonal" data-test="login-error">{{ error }}</v-alert>
        <v-btn type="submit" color="primary" variant="flat" size="large" block :loading="busy" data-test="login-submit">Log in</v-btn>
      </v-form>
      <div class="login__links">
        <RouterLink :to="{ path: '/forgot-password', query: username.includes('@') ? { email: username } : {} }" data-test="login-forgot">Forgot password?</RouterLink>
        <RouterLink v-if="canRegister" to="/register" data-test="login-register">No account? Register</RouterLink>
      </div>
    </template>
  </AuthCard>
</template>

<style scoped>
.login__form {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
}
.login__or {
  display: flex;
  align-items: center;
  gap: var(--ll-space-3);
  color: rgb(var(--v-theme-on-surface-variant));
}
.login__or span {
  flex: 1;
  height: 1px;
  background: rgba(var(--v-border-color), var(--v-border-opacity));
}
.login__links {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: var(--ll-space-3);
}
.login__links a {
  color: rgb(var(--v-theme-primary));
  min-height: var(--ll-touch-target);
  display: inline-flex;
  align-items: center;
}
</style>
