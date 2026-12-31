<!--
  The frame of the pages for logging in, registering and resetting a password (#67):
  LayerLoft's mark and name over one card, in the middle of the screen, with no menu.
-->
<script setup>
const props = defineProps({
  title: { type: String, required: true },
  text: { type: String, default: '' }
});
</script>

<template>
  <div class="auth">
    <div class="auth__brand">
      <svg class="auth__logo" viewBox="0 0 30 30" aria-hidden="true">
        <path d="M15 2 L26 8.5 L26 21.5 L15 28 L4 21.5 L4 8.5 Z" class="auth__logo-hex" />
        <path d="M11.5 10 L11.5 20 L19 20" class="auth__logo-l" />
      </svg>
      <span class="auth__name">LayerLoft</span>
    </div>
    <v-card variant="flat" class="auth__card" data-test="auth-card">
      <h1 class="auth__title">{{ props.title }}</h1>
      <p v-if="props.text" class="auth__text">{{ props.text }}</p>
      <slot />
    </v-card>
    <slot name="after" />
  </div>
</template>

<style scoped>
.auth {
  min-height: 100vh;
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--ll-space-5);
  padding: var(--ll-space-6) var(--ll-space-4);
}
.auth__brand {
  display: flex;
  align-items: center;
  gap: var(--ll-space-3);
}
.auth__logo {
  width: 40px;
  height: 40px;
}
.auth__logo-hex {
  fill: none;
  stroke: rgb(var(--v-theme-primary));
  stroke-width: 2.2;
}
.auth__logo-l {
  fill: none;
  stroke: rgb(var(--v-theme-on-surface));
  stroke-width: 2.4;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.auth__name {
  font-size: 24px;
  font-weight: 700;
  letter-spacing: -0.01em;
}
.auth__card {
  width: 100%;
  max-width: 420px;
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-4);
  padding: var(--ll-space-5);
  background: rgb(var(--v-theme-surface));
  border-radius: var(--ll-radius-lg);
}
.auth__title {
  margin: 0;
  font-size: 24px;
  font-weight: 700;
}
.auth__text {
  margin: 0;
  color: rgb(var(--v-theme-on-surface-variant));
}
@media (max-width: 599px) {
  .auth {
    justify-content: flex-start;
    padding: var(--ll-space-6) var(--ll-space-3);
  }
  .auth__card {
    padding: var(--ll-space-4);
  }
}
</style>
