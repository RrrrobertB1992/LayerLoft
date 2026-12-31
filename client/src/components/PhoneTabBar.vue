<!-- The tab bar along the bottom on a phone: the pages each person picked (up to four, Look #226), and More for the rest of the menu. -->
<script setup>
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { mdiMenu } from '@mdi/js';
import { DEFAULT_TABS, MAX_TABS, pagesOf, linkActive } from '../navigation.js';
import { session } from '../session.js';

const route = useRoute();
const tabs = computed(() => pagesOf(session.look.tabs, session.config, DEFAULT_TABS).slice(0, MAX_TABS));

const emit = defineEmits(['more']);
</script>

<template>
  <v-bottom-navigation grow color="primary" aria-label="Pages" class="tab-bar">
    <v-btn v-for="link in tabs" :key="link.to" :to="link.to" :active="linkActive(link, route)" class="tab-bar__tab" :data-test="`tab-${link.title}`">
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
