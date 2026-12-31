<!-- Choose a new password (#67), as today's window: from the link in a reset email (?token=), the new password twice. Every login of the account ends. -->
<script setup>
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '../api.js';
import { PASSWORD_RULE, focusIfIdle, passwordOk } from '../auth.js';
import { notify } from '../notice.js';
import AuthCard from '../components/auth/AuthCard.vue';

const route = useRoute();
const router = useRouter();
const token = computed(() => String(route.query.token || ''));
const password = ref('');
const confirm = ref('');
const busy = ref(false);
const error = ref('');
const firstBox = ref(null);
onMounted(() => focusIfIdle(firstBox));

async function submit() {
  error.value = '';
  if (!passwordOk(password.value)) return (error.value = `The password is too simple. ${PASSWORD_RULE}`);
  if (password.value !== confirm.value) return (error.value = 'The two passwords are different.');
  busy.value = true;
  try {
    await api('/api/auth/reset-password', { method: 'POST', body: JSON.stringify({ token: token.value, password: password.value }) });
    notify('Password changed');
    router.replace({ path: '/login', query: { why: 'reset' } });
  } catch (e) {
    error.value = /invalid or expired/i.test(e.message) ? 'This link is used or too old. Ask for a new one with Forgot password.' : e.message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AuthCard title="Choose a new password" text="Every login of your account, and every API key, ends when the password changes.">
    <template v-if="!token">
      <p data-test="reset-no-token">This page opens from the link in a reset email.</p>
      <v-btn variant="tonal" to="/forgot-password" data-test="reset-forgot">Send a reset email</v-btn>
    </template>
    <v-form v-else class="reset__form" data-test="reset-form" @submit.prevent="submit">
      <v-text-field ref="firstBox" v-model="password" type="password" label="New password" autocomplete="new-password" :hint="PASSWORD_RULE" persistent-hint data-test="reset-password" />
      <v-text-field v-model="confirm" type="password" label="The new password again" autocomplete="new-password" data-test="reset-confirm" />
      <v-alert v-if="error" type="error" variant="tonal" data-test="reset-error">{{ error }}</v-alert>
      <v-btn type="submit" color="primary" variant="flat" size="large" block :loading="busy" data-test="reset-submit">Change the password</v-btn>
    </v-form>
  </AuthCard>
</template>

<style scoped>
.reset__form {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
}
</style>
