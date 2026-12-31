<!-- The tab bar along the bottom on a phone: the main pages, and More for the rest of the menu. -->
<script setup>
import { useRoute } from 'vue-router';
import { mdiMenu } from '@mdi/js';
import { MAIN_LINKS, linkActive } from '../navigation.js';

const route = useRoute();

const emit = defineEmits(['more']);
</script>

<template>
  <v-bottom-navigation grow color="primary" aria-label="Pages" class="tab-bar">
    <v-btn v-for="link in MAIN_LINKS.filter(l => l.tabBar !== false)" :key="link.to" :to="link.to" :active="linkActive(link, route)" class="tab-bar__tab" :data-test="`tab-${link.title}`">
      <v-icon :icon="link.icon" />
      <span>{{ link.title }}</span>
    </v-btn>
    <v-btn class="tab-bar__tab" data-test="tab-more" @click="emit('more')">
      <v-icon :icon="mdiMenu" />
      <span>More</span>
    </v-btn>
  </v-bottom-navigation>
</template>

<style scoped>
.tab-bar__tab {
  min-width: 0;
  min-height: var(--ll-touch-target);
}
</style>
