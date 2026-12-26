<!--
  Settings (issue #67): a list of its parts. Each part is a page of its own in
  pages/settings/, so a mistake in one can't break the others. What only admins set
  for the whole site is still on today's Settings page for now.
-->
<script setup>
import { computed } from 'vue';
import { mdiPaletteOutline, mdiPrinter3d, mdiCreationOutline, mdiLinkVariant, mdiOpenInNew, mdiChevronRight } from '@mdi/js';
import { session, can } from '../session.js';

const parts = computed(() => [
  { to: '/settings/look', icon: mdiPaletteOutline, title: 'Look', text: 'Theme, accent color, the page that opens first, and how models are shown', show: Boolean(session.user) },
  { to: '/settings/printers', icon: mdiPrinter3d, title: 'My printers', text: 'Printers only you see and use, for the bed check and for sending files', show: can('addOwnPrinters') },
  { to: '/settings/ai', icon: mdiCreationOutline, title: 'My AI providers', text: 'Your own AI providers and keys for tag suggestions', show: can('addOwnKeys') },
  { to: '/settings/model-sites', icon: mdiLinkVariant, title: 'My model site token', text: 'Your own Thingiverse token for Add from link', show: can('addOwnKeys') }
].filter(p => p.show));
const isAdmin = computed(() => can('manageSettings'));
</script>

<template>
  <div class="settings">
    <h1 class="settings__title">Settings</h1>
    <p v-if="session.loaded && !session.user" class="settings__text" data-test="settings-guest">Log in to choose your own look and add your own printers and keys.</p>

    <v-list v-if="parts.length" class="settings__list" lines="two" data-test="settings-parts">
      <v-list-item v-for="part in parts" :key="part.to" :to="part.to" :prepend-icon="part.icon" :title="part.title" :subtitle="part.text" class="settings__item" rounded="lg">
        <template #append><v-icon :icon="mdiChevronRight" /></template>
      </v-list-item>
    </v-list>

    <div class="settings__site">
      <p class="settings__text">{{ isAdmin ? 'The settings for the whole site, like categories, accounts, backups and the defaults everyone starts with, are still on today\'s Settings page.' : 'More settings are on today\'s Settings page.' }}</p>
      <v-btn variant="tonal" href="/#/settings" :append-icon="mdiOpenInNew" class="settings__old">Open today's Settings</v-btn>
    </div>
  </div>
</template>

<style scoped>
.settings {
  max-width: 760px;
  margin: 0 auto;
  padding: var(--ll-space-5) var(--ll-space-4);
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-4);
}
.settings__title {
  margin: 0;
  font-size: var(--ll-text-xl);
}
.settings__text {
  margin: 0;
  color: rgb(var(--v-theme-on-surface-variant));
}
.settings__list {
  background: transparent;
  padding: 0;
}
.settings__item {
  min-height: 72px;
  margin-bottom: var(--ll-space-2);
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.settings__site {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-3);
}
.settings__old {
  align-self: flex-start;
  min-height: var(--ll-touch-target);
}
</style>
