<!--
  Settings (issue #67), laid out like the mockup: the parts of Settings listed on the
  left, and the part you open beside them. My settings are each person's own; the
  settings for the whole site are on today's Settings page for now, and their list
  links there. Each part is a page of its own in pages/settings/, so a mistake in one
  can't break the others. On a phone the list is a page, and each part opens on its own.
-->
<script setup>
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { useDisplay } from 'vuetify';
import { mdiAccountOutline, mdiPaletteOutline, mdiPrinter3d, mdiCreationOutline, mdiLinkVariant, mdiOpenInNew } from '@mdi/js';
import { session, can } from '../session.js';

const route = useRoute();
const { width } = useDisplay();
const phone = computed(() => width.value < 600);
const home = computed(() => route.name === 'settings');

const mine = computed(() => [
  { href: '/#/profile', icon: mdiAccountOutline, title: 'Profile', show: Boolean(session.user), old: true },
  { to: '/settings/look', icon: mdiPaletteOutline, title: 'Look', show: Boolean(session.user) },
  { to: '/settings/printers', icon: mdiPrinter3d, title: 'My printers', show: can('addOwnPrinters') },
  { to: '/settings/ai', icon: mdiCreationOutline, title: 'My AI providers', show: can('addOwnKeys') },
  { to: '/settings/model-sites', icon: mdiLinkVariant, title: 'My model site token', show: can('addOwnKeys') }
].filter(p => p.show));

// Today's Settings tabs, each shown to those who may open it there (public/js/components.js).
const anyOf = list => list.some(p => can(p));
const server = computed(() => [
  ['categories', 'Categories', true], ['tags', 'Tags', true], ['materials', 'Materials', true],
  ['ui', 'User interface', can('manageSettings')], ['printers', '3D printers', can('manageSettings')],
  ['ai', 'AI', can('manageSettings')], ['modelSites', 'Model sites', can('manageSettings')],
  ['mcp', 'MCP server', can('manageSettings')], ['smtp', 'Email (SMTP)', can('manageSettings')],
  ['system', 'System and storage', can('manageSettings')], ['backup', 'Backups', can('manageBackups')],
  ['maintenance', 'Maintenance and logs', anyOf(['organizeLibrary', 'viewLogs'])],
  ['users', 'Users and roles', can('manageUsers')], ['security', 'Security', can('manageSettings')],
  ['about', 'About LayerLoft', true]
].filter(([, , show]) => show && session.user).map(([tab, title]) => ({ tab, title })));
</script>

<template>
  <div class="settings">
    <h1 class="settings__title">Settings</h1>
    <div class="settings__layout">
      <nav v-if="!phone || home" class="settings__nav" aria-label="Settings" data-test="settings-parts">
        <template v-if="mine.length">
          <div class="settings__group">MY SETTINGS</div>
          <v-list density="comfortable" class="settings__list">
            <v-list-item v-for="p in mine" :key="p.title" :to="p.to" :href="p.href" :prepend-icon="p.icon" :title="p.title" :append-icon="p.old ? mdiOpenInNew : undefined" rounded="xl" color="primary" :data-test="`settings-part-${p.title}`" />
          </v-list>
        </template>
        <template v-if="server.length">
          <div class="settings__group">SERVER SETTINGS</div>
          <p class="settings__note">On today's Settings page for now.</p>
          <v-list density="compact" class="settings__list" data-test="settings-server">
            <v-list-item v-for="s in server" :key="s.tab" :href="`/#/settings?tab=${s.tab}`" :title="s.title" :append-icon="mdiOpenInNew" rounded="xl" />
          </v-list>
        </template>
      </nav>
      <section class="settings__part">
        <RouterView />
      </section>
    </div>
  </div>
</template>

<style scoped>
.settings {
  max-width: var(--ll-page-max-width);
  margin: 0 auto;
  padding: var(--ll-space-5) var(--ll-space-6) var(--ll-space-7);
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.settings__title {
  margin: 0;
  font-size: 28px;
  font-weight: 700;
  letter-spacing: -0.02em;
}
.settings__layout {
  display: grid;
  grid-template-columns: 240px minmax(0, 1fr);
  gap: var(--ll-space-6);
  align-items: start;
}
.settings__nav {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-1);
  position: sticky;
  top: var(--ll-space-4);
}
.settings__group {
  padding: var(--ll-space-3) var(--ll-space-3) var(--ll-space-1);
  font-size: var(--ll-text-xs);
  font-weight: 600;
  letter-spacing: 0.04em;
  color: rgb(var(--v-theme-on-surface-variant));
}
.settings__note {
  margin: 0;
  padding: 0 var(--ll-space-3) var(--ll-space-1);
  font-size: var(--ll-text-xs);
  color: rgb(var(--v-theme-on-surface-variant));
}
.settings__list {
  background: transparent;
  padding: 0;
}
.settings__part {
  min-width: 0;
}
@media (max-width: 599px) {
  .settings {
    padding: var(--ll-space-3) var(--ll-space-3) var(--ll-space-6);
  }
  .settings__layout {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--ll-space-4);
  }
  .settings__nav {
    position: static;
  }
}
</style>
