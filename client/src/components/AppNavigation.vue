<!--
  The menu, laid out like the mockup picked for 5.0 (issue #67): LayerLoft's pages,
  its categories and collections, your printers with what they are doing, and who is
  logged in at the bottom with the theme switch and Settings. It has everything
  today's sidebar and top bar have: the printer cards, New collection, the support
  link, the version with What's new, GitHub and the update notice. On a computer it
  is the full sidebar, which Ctrl+B or the arrow shrinks to a rail of icons; on a
  tablet it is the rail (rail is true), and on a phone it opens from the tab bar.
-->
<script setup>
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import {
  mdiLogin, mdiPlus, mdiWeatherNight, mdiWhiteBalanceSunny, mdiCogOutline, mdiChevronDoubleLeft,
  mdiChevronDoubleRight, mdiCoffeeOutline, mdiOpenInNew, mdiArrowUpCircleOutline
} from '@mdi/js';
import { api } from '../api.js';
import { session, sessionReady } from '../session.js';
import { applyLook } from '../look.js';
import { notify } from '../notice.js';
import { renderMarkdown } from '../markdown.js';
import { printers } from '../printers.js';
import { pagesOf, SETTINGS_LINK as settingsLink, linkActive } from '../navigation.js';
import CategoryDot from './CategoryDot.vue';

const props = defineProps({
  rail: { type: Boolean, default: false },
  // The arrow that shrinks the menu to a rail or opens it again (computer and tablet).
  canFold: { type: Boolean, default: false }
});
const emit = defineEmits(['fold']);

const route = useRoute();
const categories = computed(() => session.categories);
// A link's own highlight looks only at the page, not at its ?category=, so every
// category would light up on Models. Only the one picked does, and Models itself
// when no category is picked (or on a model's page).
const pickedCategory = computed(() => (route.path === '/models' && route.query.category ? String(route.query.category) : null));

// The pages each person picked for the menu, in their order (Look, #226).
const links = computed(() => pagesOf(session.look.menu, session.config));
// The collections are listed when Collections is one of the menu's pages.
const showCollections = computed(() => links.value.some(l => l.id === 'collections'));
const collections = computed(() => session.collections.slice(0, 8));
const userName = computed(() => (session.user ? session.user.username : 'Guest'));
const userRole = computed(() => (session.user ? (session.user.roleName || session.user.role) : 'Not logged in'));
const initial = computed(() => (userName.value.trim()[0] || '?').toUpperCase());
const dark = computed(() => session.look.theme !== 'light');

const supportUrl = ref('');
const version = ref(null); // { currentVersion, latestVersion, hasUpdate, changelog, url }
const whatsNew = ref({ open: false, loading: false, notes: [] });
const update = ref(false);

onMounted(async () => {
  await sessionReady();
  api('/api/system/public-config').then(c => {
    const url = c && c.support_url;
    supportUrl.value = typeof url === 'string' && /^https?:\/\//i.test(url) ? url : '';
  }).catch(() => {});
  api('/api/system/updates').then(v => { if (v && v.currentVersion) version.value = v; }).catch(() => {});
});

const printing = computed(() => printers.list.filter(p => p.job && !p.job.paused).length);
const stateText = p => {
  if (p.job) return p.job.paused ? 'Paused' : (p.job.percent === null ? 'Printing' : `${p.job.percent}%`);
  return { connecting: 'Connecting…', online: 'Idle', offline: 'Offline', reload: 'Reload to connect' }[p.state] || '';
};

// The theme switch: Dark and Light, saved in your look (Settings, Look has the rest).
// Back from Light it goes to the dark theme you had (Dark or Industrial).
const DARK_THEME = 'layerloft_next_dark_theme';
async function switchTheme() {
  if (dark.value) localStorage.setItem(DARK_THEME, session.look.theme || 'glass');
  const saved = localStorage.getItem(DARK_THEME);
  const theme = dark.value ? 'light' : (saved && saved !== 'light' ? saved : 'glass');
  const before = session.look;
  session.look = { ...before, theme };
  applyLook(session.look);
  try {
    const answer = await api('/api/me/look', { method: 'PUT', body: JSON.stringify({ look: { theme } }) });
    session.look = answer.look;
    applyLook(answer.look);
  } catch (e) {
    session.look = before;
    applyLook(before);
    notify(e.message || 'Could not change the theme', 'error');
  }
}

async function openWhatsNew() {
  whatsNew.value = { open: true, loading: true, notes: [] };
  try {
    const r = await api('/api/system/release-notes');
    whatsNew.value.notes = (r && r.notes) || [];
  } catch (e) {
    whatsNew.value.notes = [];
  } finally {
    whatsNew.value.loading = false;
  }
}
const latestNote = computed(() => whatsNew.value.notes[0] || null);
const safeLink = url => (typeof url === 'string' && /^https:\/\/github\.com\//.test(url) ? url : 'https://github.com/RrrrobertB1992/LayerLoft/releases');
</script>

<template>
  <nav aria-label="Main menu" class="app-nav" :class="{ 'app-nav--rail': props.rail }">
    <div class="app-nav__brand">
      <svg class="app-nav__logo" viewBox="0 0 30 30" aria-hidden="true">
        <path d="M15 2 L26 8.5 L26 21.5 L15 28 L4 21.5 L4 8.5 Z" class="app-nav__logo-hex" />
        <path d="M11.5 10 L11.5 20 L19 20" class="app-nav__logo-l" />
      </svg>
      <span v-if="!props.rail" class="app-nav__name">LayerLoft</span>
      <v-btn v-if="props.canFold" icon variant="text" size="small" class="app-nav__fold" :aria-label="props.rail ? 'Open the menu (Ctrl+B)' : 'Shrink the menu (Ctrl+B)'" :title="props.rail ? 'Open the menu (Ctrl+B)' : 'Shrink the menu (Ctrl+B)'" data-test="nav-fold" @click="emit('fold')">
        <v-icon :icon="props.rail ? mdiChevronDoubleRight : mdiChevronDoubleLeft" />
      </v-btn>
    </div>

    <v-list nav density="comfortable" class="app-nav__list">
      <v-list-item v-for="link in links" :key="link.to" :to="link.to" :active="linkActive(link, route)" :prepend-icon="link.icon" :title="link.title" :aria-label="props.rail ? link.title : undefined" color="primary" rounded="xl" :data-test="`nav-link-${link.title}`" />
    </v-list>

    <template v-if="!props.rail">
      <v-list v-if="categories.length" nav density="compact" class="app-nav__list">
        <v-list-subheader>CATEGORIES</v-list-subheader>
        <v-list-item v-for="c in categories" :key="c.id" :to="{ path: '/models', query: { category: c.id } }" :active="pickedCategory === String(c.id)" color="primary" :title="c.name" class="app-nav__category" rounded="xl" :data-test="`nav-category-${c.id}`">
          <template #prepend>
            <CategoryDot :color="c.color" class="app-nav__dot" />
          </template>
          <template #append>
            <span class="app-nav__count">{{ c.model_count }}</span>
          </template>
        </v-list-item>
      </v-list>

      <v-list v-if="session.user && showCollections" nav density="compact" class="app-nav__list" data-test="nav-collections">
        <div class="app-nav__subhead">
          <v-list-subheader>COLLECTIONS</v-list-subheader>
          <v-btn icon variant="text" size="x-small" :to="{ path: '/collections', query: { new: '1' } }" aria-label="New collection" title="New collection" data-test="nav-new-collection"><v-icon :icon="mdiPlus" /></v-btn>
        </div>
        <v-list-item v-for="c in collections" :key="c.id" :to="`/collections/${c.id}`" :active="route.path === `/collections/${c.id}`" color="primary" :title="c.name" rounded="xl">
          <template #append>
            <span class="app-nav__count">{{ c.model_count }}</span>
          </template>
        </v-list-item>
      </v-list>
    </template>

    <div class="app-nav__end">
      <v-card v-if="!props.rail && printers.list.length" class="app-nav__printers" elevation="2" data-test="nav-printers">
        <div class="app-nav__printers-head">
          <span class="app-nav__printers-title">MY PRINTERS</span>
          <span v-if="printing" class="app-nav__printing">{{ printing }} printing</span>
        </div>
        <div v-for="p in printers.list" :key="p.id" class="app-nav__printer" :data-test="`nav-printer-${p.id}`" :data-state="p.state">
          <div class="app-nav__printer-row">
            <span class="app-nav__status" :class="`app-nav__status--${p.job ? 'busy' : p.state}`" aria-hidden="true" />
            <span class="app-nav__printer-name">{{ p.name }}</span>
            <span class="app-nav__printer-state" data-test="nav-printer-state">{{ stateText(p) }}</span>
          </div>
          <template v-if="p.job">
            <v-progress-linear v-if="p.job.percent !== null" :model-value="p.job.percent" color="success" height="6" rounded class="app-nav__progress" :aria-label="`${p.name}: ${p.job.percent}%`" />
            <div class="app-nav__job" :title="p.job.file">{{ p.job.name }}<template v-if="p.job.left && !p.job.paused"> · {{ p.job.left }}</template></div>
          </template>
          <div v-if="p.mode !== 'hidden' && p.state === 'online'" class="app-nav__temps" data-test="nav-printer-temps">
            <span v-for="t in p.temps" :key="t.heater" :title="t.title">{{ t.label }}: {{ t.text }}</span>
          </div>
        </div>
      </v-card>

      <a v-if="!props.rail && supportUrl" :href="supportUrl" target="_blank" rel="noopener noreferrer" class="app-nav__support" data-test="nav-support">
        <v-icon :icon="mdiCoffeeOutline" size="20" />
        <span class="app-nav__support-text"><strong>Support LayerLoft</strong><span>Buy the dev a coffee</span></span>
      </a>

      <div class="app-nav__account" data-test="nav-account">
        <template v-if="session.user">
          <RouterLink to="/settings/profile" class="app-nav__who" :aria-label="`${userName}, ${userRole}. Your profile`" data-test="nav-user">
            <span class="app-nav__avatar" aria-hidden="true">{{ initial }}</span>
            <span v-if="!props.rail" class="app-nav__who-text"><span class="app-nav__who-name">{{ userName }}</span><span class="app-nav__who-role">{{ userRole }}</span></span>
          </RouterLink>
        </template>
        <RouterLink v-else :to="{ path: '/login', query: { next: route.fullPath } }" class="app-nav__who" aria-label="Log in" data-test="nav-user">
          <v-icon :icon="mdiLogin" class="app-nav__avatar app-nav__avatar--guest" />
          <span v-if="!props.rail" class="app-nav__who-text"><span class="app-nav__who-name">Log in</span><span class="app-nav__who-role">Not logged in</span></span>
        </RouterLink>
        <div v-if="!props.rail" class="app-nav__account-tools">
          <v-btn v-if="session.user" icon variant="text" size="small" :aria-label="dark ? 'Switch to the Light theme' : 'Switch to the Dark theme'" :title="dark ? 'Light theme' : 'Dark theme'" data-test="nav-theme" @click="switchTheme"><v-icon :icon="dark ? mdiWhiteBalanceSunny : mdiWeatherNight" /></v-btn>
          <v-btn icon variant="text" size="small" :to="settingsLink.to" aria-label="Settings" title="Settings" data-test="nav-settings"><v-icon :icon="mdiCogOutline" /></v-btn>
        </div>
      </div>
      <v-list v-if="props.rail" nav density="comfortable" class="app-nav__list">
        <v-list-item :to="settingsLink.to" :prepend-icon="settingsLink.icon" aria-label="Settings" color="primary" rounded="xl" data-test="nav-settings" />
      </v-list>

      <div v-if="!props.rail" class="app-nav__foot" data-test="nav-foot">
        <span v-if="version">LayerLoft {{ version.currentVersion }}</span>
        <button type="button" class="app-nav__link" data-test="nav-whats-new" @click="openWhatsNew">What's new</button>
        <a href="https://github.com/RrrrobertB1992/LayerLoft" target="_blank" rel="noopener noreferrer" class="app-nav__link">GitHub</a>
        <a href="/" class="app-nav__link">Today's LayerLoft</a>
        <button v-if="version && version.hasUpdate" type="button" class="app-nav__update" data-test="nav-update" @click="update = true"><v-icon :icon="mdiArrowUpCircleOutline" size="16" />Update</button>
      </div>
    </div>

    <v-dialog v-model="whatsNew.open" max-width="640" scrollable>
      <v-card :title="version ? `Welcome to LayerLoft v${version.currentVersion}` : 'Welcome to LayerLoft'" data-test="dialog-whats-new">
        <v-card-text>
          <v-progress-linear v-if="whatsNew.loading" indeterminate color="primary" />
          <template v-else-if="latestNote">
            <h3 class="app-nav__note-title">{{ latestNote.title || `LayerLoft ${latestNote.version}` }}</h3>
            <div class="app-nav__note">{{ latestNote.content || latestNote.rawMarkdown || '' }}</div>
          </template>
          <p class="app-nav__note-more">Every change is on <a href="https://github.com/RrrrobertB1992/LayerLoft/releases" target="_blank" rel="noopener noreferrer">GitHub Releases</a>.</p>
        </v-card-text>
        <v-card-actions><v-spacer /><v-btn @click="whatsNew.open = false">Close</v-btn></v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-if="version" v-model="update" max-width="640" scrollable>
      <v-card title="Update available" data-test="dialog-update">
        <v-card-text>
          <p>LayerLoft {{ version.latestVersion }} is out. This is {{ version.currentVersion }}.</p>
          <!-- eslint-disable-next-line vue/no-v-html -- escaped by renderMarkdown -->
          <div class="markdown" v-html="renderMarkdown(version.changelog || 'No release notes available.')" />
        </v-card-text>
        <v-card-actions>
          <v-btn :href="safeLink(version.url)" target="_blank" rel="noopener noreferrer" :append-icon="mdiOpenInNew">View on GitHub</v-btn>
          <v-spacer />
          <v-btn @click="update = false">Close</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </nav>
</template>

<style scoped>
.app-nav {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
  min-height: 100%;
  padding: var(--ll-space-4) var(--ll-space-2);
}
.app-nav__brand {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 var(--ll-space-2) var(--ll-space-2);
}
.app-nav--rail .app-nav__brand {
  flex-direction: column;
  padding: 0 0 var(--ll-space-2);
}
.app-nav__logo {
  width: 30px;
  height: 30px;
  flex: none;
}
.app-nav__logo-hex {
  fill: none;
  stroke: rgb(var(--v-theme-primary));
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
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.01em;
}
.app-nav__fold {
  margin-left: auto;
}
.app-nav--rail .app-nav__fold {
  margin-left: 0;
}
.app-nav__list {
  background: transparent;
  padding: 0;
}
.app-nav__subhead {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-right: var(--ll-space-2);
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
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.app-nav__printers {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
  padding: var(--ll-space-3);
  border-radius: var(--ll-radius-lg);
  background: rgb(var(--v-theme-surface-bright));
}
.app-nav__printers-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: var(--ll-text-xs);
  font-weight: 600;
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-nav__printing {
  color: rgb(var(--v-theme-success));
  font-weight: 500;
}
.app-nav__printer {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.app-nav__printer-row {
  display: flex;
  align-items: center;
  gap: var(--ll-space-2);
  min-width: 0;
}
.app-nav__status {
  width: 8px;
  height: 8px;
  flex: none;
  border-radius: 50%;
  background: rgb(var(--v-theme-on-surface-variant));
}
.app-nav__status--online,
.app-nav__status--busy {
  background: rgb(var(--v-theme-success));
}
.app-nav__status--offline {
  background: rgb(var(--v-theme-error));
}
.app-nav__printer-name {
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.app-nav__printer-state {
  margin-left: auto;
  font-size: var(--ll-text-xs);
  color: rgb(var(--v-theme-on-surface-variant));
  white-space: nowrap;
}
.app-nav__job,
.app-nav__temps {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ll-space-2);
  font-size: var(--ll-text-xs);
  color: rgb(var(--v-theme-on-surface-variant));
  overflow-wrap: anywhere;
}
.app-nav__support {
  display: flex;
  align-items: center;
  gap: var(--ll-space-3);
  padding: 10px var(--ll-space-3);
  border-radius: var(--ll-radius-lg);
  background: rgb(var(--v-theme-surface-bright));
  color: rgb(var(--v-theme-on-surface));
  text-decoration: none;
}
.app-nav__support-text {
  display: flex;
  flex-direction: column;
  font-size: var(--ll-text-xs);
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-nav__support-text strong {
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface));
}
.app-nav__account {
  display: flex;
  align-items: center;
  gap: var(--ll-space-1);
  padding: var(--ll-space-1) var(--ll-space-1) var(--ll-space-1) var(--ll-space-2);
}
.app-nav--rail .app-nav__account {
  justify-content: center;
  padding: var(--ll-space-1) 0;
}
.app-nav__who {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex: 1;
  min-height: var(--ll-touch-target);
  color: rgb(var(--v-theme-on-surface));
  text-decoration: none;
}
.app-nav--rail .app-nav__who {
  flex: none;
}
.app-nav__avatar {
  width: 36px;
  height: 36px;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: rgb(var(--v-theme-primary));
  color: rgb(var(--v-theme-on-primary));
  font-weight: 700;
}
.app-nav__avatar--guest {
  background: rgb(var(--v-theme-surface-bright));
  color: rgb(var(--v-theme-on-surface));
}
.app-nav__who-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.app-nav__who-name {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.app-nav__who-role {
  font-size: var(--ll-text-xs);
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-nav__account-tools {
  display: flex;
  align-items: center;
}
.app-nav__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  padding: 0 var(--ll-space-3) var(--ll-space-1);
  font-size: var(--ll-text-xs);
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-nav__link {
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  color: inherit;
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}
.app-nav__update {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border: 0;
  border-radius: 999px;
  background: rgba(var(--v-theme-warning), 0.18);
  color: rgb(var(--v-theme-warning));
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.app-nav__note-title {
  margin: 0 0 var(--ll-space-3);
  color: rgb(var(--v-theme-primary));
}
.app-nav__note {
  white-space: pre-wrap;
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-nav__note-more a,
.markdown :deep(a) {
  color: rgb(var(--v-theme-primary));
}
.markdown {
  overflow-wrap: anywhere;
}
</style>
