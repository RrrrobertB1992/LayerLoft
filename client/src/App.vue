<!--
  The frame around every page (issue #67): the full sidebar on a computer, a rail of
  icons on a tablet that opens to the full menu, and a tab bar along the bottom on a
  phone, whose More button opens the menu.
-->
<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useDisplay } from 'vuetify';
import { useRoute } from 'vue-router';
import PageBoundary from './components/PageBoundary.vue';
import AppNavigation from './components/AppNavigation.vue';
import PhoneTabBar from './components/PhoneTabBar.vue';
import { session, sessionReady } from './session.js';
import { notice } from './notice.js';
import { loadPrinters, dropPrinters } from './printers.js';

const { width } = useDisplay();
// Phone under 600 px wide, tablet up to 1279 px, computer from 1280 px.
const size = computed(() => (width.value < 600 ? 'phone' : width.value < 1280 ? 'tablet' : 'computer'));

// There is no top bar (the mockup): the menu holds the brand, and its arrow (or
// Ctrl+B, as on today's pages) shrinks it to a rail of icons on a computer, or opens
// the rail to the full menu on a tablet. A computer remembers the choice.
const FOLDED = 'layerloft_next_menu_folded';
const computerFolded = ref(localStorage.getItem(FOLDED) === '1');
const tabletOpen = ref(false);
const phoneOpen = ref(false);
const route = useRoute();
watch(() => route.fullPath, () => { tabletOpen.value = false; phoneOpen.value = false; });
watch(size, () => { tabletOpen.value = false; phoneOpen.value = false; });

const rail = computed(() => (size.value === 'tablet' && !tabletOpen.value) || (size.value === 'computer' && computerFolded.value));
const drawerOpen = computed({
  get: () => (size.value === 'phone' ? phoneOpen.value : true),
  set: v => { if (size.value === 'phone') phoneOpen.value = v; }
});

function fold() {
  if (size.value === 'tablet') { tabletOpen.value = !tabletOpen.value; return; }
  if (size.value === 'computer') {
    computerFolded.value = !computerFolded.value;
    localStorage.setItem(FOLDED, computerFolded.value ? '1' : '0');
  }
}
function onKey(e) {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'b' && size.value !== 'phone') {
    e.preventDefault();
    fold();
  }
}

onMounted(async () => {
  window.addEventListener('keydown', onKey);
  await sessionReady();
});
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));

// Settings and its parts are one page with the list of parts on the left, so moving
// between parts keeps the list; every other page is keyed by its path.
const pageKey = current => {
  const top = current.matched[0];
  return top && top.children && top.children.length ? top.path : current.path;
};
// Your printers' status in the menu, while someone is logged in.
watch(() => session.user && session.user.id, id => { if (id) loadPrinters(); else dropPrinters(); });
</script>

<template>
  <v-app>
    <!-- Log in, Register and a new password have no menu. -->
    <v-main v-if="route.meta.bare">
      <RouterView v-slot="{ Component, route: current }">
        <PageBoundary :key="current.path">
          <component :is="Component" />
        </PageBoundary>
      </RouterView>
    </v-main>
    <template v-else>
      <v-navigation-drawer
        v-model="drawerOpen"
        :rail="rail"
        :permanent="size !== 'phone'"
        :temporary="size === 'phone' || (size === 'tablet' && tabletOpen)"
        :width="264"
        :rail-width="72"
        class="app-drawer"
        :class="`app-drawer--${size}`"
        data-test="app-drawer"
      >
        <AppNavigation :rail="rail" :can-fold="size !== 'phone'" @fold="fold" />
      </v-navigation-drawer>

      <v-main>
        <RouterView v-slot="{ Component, route: current }">
          <!-- A new page starts fresh, but a page whose address only changes its search or
               filters (like Models), or a part of Settings, stays, so it doesn't flash. -->
          <PageBoundary :key="pageKey(current)">
            <component :is="Component" />
          </PageBoundary>
        </RouterView>
      </v-main>

      <PhoneTabBar v-if="size === 'phone'" @more="phoneOpen = true" />
    </template>
    <v-snackbar v-model="notice.shown" :color="notice.color" :timeout="notice.color === 'error' ? 6000 : 3000" location="bottom" data-test="notice">{{ notice.text }}</v-snackbar>
  </v-app>
</template>

<style scoped>
.app-drawer {
  border-right: 0;
  box-shadow: 2px 0 8px rgba(0, 0, 0, 0.45);
}
</style>
