<!--
  The frame around every page (issue #67): the full sidebar on a computer, a rail of
  icons on a tablet that opens to the full menu, and a tab bar along the bottom on a
  phone, whose More button opens the menu.
-->
<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useDisplay } from 'vuetify';
import { useRoute } from 'vue-router';
import { mdiMenu, mdiMenuOpen } from '@mdi/js';
import PageBoundary from './components/PageBoundary.vue';
import AppNavigation from './components/AppNavigation.vue';
import PhoneTabBar from './components/PhoneTabBar.vue';
import { sessionReady } from './session.js';
import { notice } from './notice.js';

const { width } = useDisplay();
// Phone under 600 px wide, tablet up to 1279 px, computer from 1280 px.
const size = computed(() => (width.value < 600 ? 'phone' : width.value < 1280 ? 'tablet' : 'computer'));

// On a tablet the rail can open to the full menu; on a phone the menu slides in.
const tabletOpen = ref(false);
const phoneOpen = ref(false);
const route = useRoute();
watch(() => route.fullPath, () => { tabletOpen.value = false; phoneOpen.value = false; });
watch(size, () => { tabletOpen.value = false; phoneOpen.value = false; });

const rail = computed(() => size.value === 'tablet' && !tabletOpen.value);
const drawerOpen = computed({
  get: () => (size.value === 'phone' ? phoneOpen.value : true),
  set: v => { if (size.value === 'phone') phoneOpen.value = v; }
});

onMounted(() => { sessionReady(); });
</script>

<template>
  <v-app>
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
      <AppNavigation :rail="rail" />
    </v-navigation-drawer>

    <v-app-bar flat border="b" density="comfortable" class="app-bar">
      <template v-if="size === 'tablet'" #prepend>
        <v-btn :icon="tabletOpen ? mdiMenuOpen : mdiMenu" :aria-label="tabletOpen ? 'Close the menu' : 'Open the menu'" data-test="rail-toggle" @click="tabletOpen = !tabletOpen" />
      </template>
      <v-app-bar-title class="app-bar__title">{{ route.meta.title || 'LayerLoft' }}</v-app-bar-title>
      <template #append>
        <v-btn href="/" variant="text" class="app-bar__old">Today's LayerLoft</v-btn>
      </template>
    </v-app-bar>

    <v-main>
      <RouterView v-slot="{ Component, route: current }">
        <!-- A new page starts fresh, but a page whose address only changes its search or
             filters (like Models) stays, so it doesn't flash or lose what is typed. -->
        <PageBoundary :key="current.path">
          <component :is="Component" />
        </PageBoundary>
      </RouterView>
    </v-main>

    <PhoneTabBar v-if="size === 'phone'" @more="phoneOpen = true" />
    <v-snackbar v-model="notice.shown" :color="notice.color" :timeout="notice.color === 'error' ? 6000 : 3000" location="bottom" data-test="notice">{{ notice.text }}</v-snackbar>
  </v-app>
</template>

<style scoped>
.app-bar__title {
  font-weight: 600;
}
.app-bar__old {
  min-height: var(--ll-touch-target);
}
</style>
