<!-- Forgot password (#67), as today's Reset Password window: an email address, and a link to reset the password is sent to it. -->
<script setup>
import { onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { api } from '../api.js';
import { focusIfIdle } from '../auth.js';
import AuthCard from '../components/auth/AuthCard.vue';

const route = useRoute();
const email = ref(String(route.query.email || ''));
const busy = ref(false);
const error = ref('');
const sent = ref('');
const firstBox = ref(null);
onMounted(() => focusIfIdle(firstBox));

async function submit() {
  error.value = '';
  if (!/^[^\s@]+@[^\s@]+$/.test(email.value.trim())) return (error.value = 'Enter an email address, like name@example.com.');
  busy.value = true;
  try {
    const res = await api('/api/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email: email.value.trim() }) });
    sent.value = (res && res.message) || 'If that email exists, we sent a reset link';
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AuthCard title="Forgot password" text="Enter your account's email address, and a link to choose a new password is sent to it.">
    <template v-if="sent">
      <v-alert type="success" variant="tonal" data-test="forgot-sent">{{ sent }}. The link works for an hour. If no email comes, check the address, or ask whoever runs this LayerLoft: email may not be set up.</v-alert>
      <v-btn variant="tonal" to="/login" data-test="forgot-login">Back to Log in</v-btn>
    </template>
    <template v-else>
      <v-form class="forgot__form" data-test="forgot-form" @submit.prevent="submit">
        <v-text-field ref="firstBox" v-model="email" type="email" label="Email address" autocomplete="email" data-test="forgot-email" />
        <v-alert v-if="error" type="error" variant="tonal" data-test="forgot-error">{{ error }}</v-alert>
        <v-btn type="submit" color="primary" variant="flat" size="large" block :loading="busy" data-test="forgot-submit">Send the link</v-btn>
      </v-form>
      <RouterLink to="/login" class="forgot__link" data-test="forgot-login">Back to Log in</RouterLink>
    </template>
  </AuthCard>
</template>

<style scoped>
.forgot__form {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
}
.forgot__link {
  color: rgb(var(--v-theme-primary));
  min-height: var(--ll-touch-target);
  display: inline-flex;
  align-items: center;
}
</style>
