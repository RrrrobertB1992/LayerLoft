<!--
  The menu: LayerLoft's pages, its categories and collections, and who is logged
  in. On a computer it is the full sidebar; on a tablet it shrinks to a rail of
  icons (rail is true), and on a phone it opens from the tab bar's More button.
-->
<script setup>
import { computed } from 'vue';
import { mdiAccountCircleOutline, mdiLogin } from '@mdi/js';
import { session } from '../session.js';
import { MAIN_LINKS, SETTINGS_LINK as settingsLink } from '../navigation.js';
import CategoryDot from './CategoryDot.vue';

const props = defineProps({ rail: { type: Boolean, default: false } });

const categories = computed(() => session.categories);
const collections = computed(() => session.collections.slice(0, 8));
const userName = computed(() => (session.user ? session.user.username : 'Guest'));
const userRole = computed(() => (session.user ? (session.user.roleName || session.user.role) : 'Not logged in'));
</script>

<template>
  <nav aria-label="Main menu" class="app-nav">
    <div class="app-nav__brand">
      <svg class="app-nav__logo" viewBox="0 0 30 30" aria-hidden="true">
        <path d="M15 2 L26 8.5 L26 21.5 L15 28 L4 21.5 L4 8.5 Z" class="app-nav__logo-hex" />
        <path d="M11.5 10 L11.5 20 L19 20" class="app-nav__logo-l" />
      </svg>
      <span v-if="!props.rail" class="app-nav__name">LayerLoft</span>
    </div>

    <v-list nav density="comfortable" class="app-nav__list">
      <v-list-item v-for="link in MAIN_LINKS" :key="link.to" :to="link.to" :prepend-icon="link.icon" :title="link.title" :aria-label="props.rail ? link.title : undefined" color="primary" />
    </v-list>

    <template v-if="!props.rail">
      <v-list v-if="categories.length" nav density="compact" class="app-nav__list">
        <v-list-subheader>CATEGORIES</v-list-subheader>
        <v-list-item v-for="c in categories" :key="c.id" :to="{ path: '/models', query: { category: c.id } }" :title="c.name" class="app-nav__category">
          <template #prepend>
            <CategoryDot :color="c.color" class="app-nav__dot" />
          </template>
          <template #append>
            <span class="app-nav__count">{{ c.model_count }}</span>
          </template>
        </v-list-item>
      </v-list>

      <v-list v-if="collections.length" nav density="compact" class="app-nav__list">
        <v-list-subheader>COLLECTIONS</v-list-subheader>
        <v-list-item v-for="c in collections" :key="c.id" :to="`/collections/${c.id}`" :title="c.name">
          <template #append>
            <span class="app-nav__count">{{ c.model_count }}</span>
          </template>
        </v-list-item>
      </v-list>
    </template>

    <div class="app-nav__end">
      <v-list nav density="comfortable" class="app-nav__list">
        <v-list-item :to="settingsLink.to" :prepend-icon="settingsLink.icon" :title="settingsLink.title" :aria-label="props.rail ? settingsLink.title : undefined" color="primary" />
        <v-list-item v-if="session.user" href="/#/profile" :prepend-icon="mdiAccountCircleOutline" :title="userName" :subtitle="props.rail ? undefined : userRole" :aria-label="props.rail ? `${userName}, ${userRole}` : undefined" data-test="nav-user" />
        <v-list-item v-else href="/" :prepend-icon="mdiLogin" title="Log in" :subtitle="props.rail ? undefined : 'on today\u2019s LayerLoft'" :aria-label="props.rail ? 'Log in' : undefined" data-test="nav-user" />
      </v-list>
    </div>
  </nav>
</template>

<style scoped>
.app-nav {
  display: flex;
  flex-direction: column;
  min-height: 100%;
  padding: var(--ll-space-3) 0;
}
.app-nav__brand {
  display: flex;
  align-items: center;
  gap: var(--ll-space-3);
  padding: var(--ll-space-2) var(--ll-space-4) var(--ll-space-3);
}
.app-nav__logo {
  width: 30px;
  height: 30px;
  flex: none;
}
.app-nav__logo-hex {
  fill: none;
  stroke: rgb(var(--v-theme-secondary));
  stroke-width: 2.2;
}
.app-nav__logo-l {
  fill: none;
  stroke: rgb(var(--v-theme-on-surface));
  stroke-width: 2.4;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.app-nav__name {
  font-size: var(--ll-text-lg);
  font-weight: 700;
}
.app-nav__dot {
  margin-right: var(--ll-space-4);
}
.app-nav__count {
  font-size: var(--ll-text-xs);
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-nav__end {
  margin-top: auto;
}
</style>
