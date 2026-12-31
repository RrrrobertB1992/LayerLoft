<!-- What Settings shows before a part is opened: what is where, and for a guest how to log in. -->
<script setup>
import { computed } from 'vue';
import { mdiOpenInNew } from '@mdi/js';
import { session, can } from '../../session.js';

const isAdmin = computed(() => can('manageSettings'));
</script>

<template>
  <div class="home" data-test="settings-home">
    <p v-if="session.loaded && !session.user" class="home__text" data-test="settings-guest">Log in to choose your own look and add your own printers and keys.</p>
    <template v-else>
      <p class="home__text">Pick a part of Settings. My settings are yours alone: your look, your printers and your own keys.</p>
      <p class="home__text">{{ isAdmin ? 'The settings for the whole site, like categories, accounts, backups and the defaults everyone starts with, are under Server settings.' : 'Categories, tags, materials and About LayerLoft are under Server settings.' }}</p>
    </template>
    <v-btn variant="tonal" href="/#/settings" :append-icon="mdiOpenInNew" class="home__old">Open today's Settings</v-btn>
  </div>
</template>

<style scoped>
.home {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-3);
  max-width: 640px;
}
.home__text {
  margin: 0;
  color: rgb(var(--v-theme-on-surface-variant));
}
.home__old {
  align-self: flex-start;
  min-height: var(--ll-touch-target);
}
</style>
