<!--
  Each person's look (issue #67): theme, accent color, the page that opens first, the
  Models view, the grid size, what the model cards show, and which pages the menu and
  the phone tab bar show, in what order (#226). A choice left on "As the
  site" follows the defaults the Owner sets for everyone. Saved at /api/me/look.
-->
<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { api } from '../../api.js';
import { session, sessionReady } from '../../session.js';
import { THEME_CHOICES, ACCENT_CHOICES, START_PAGES, accentColor, applyLook } from '../../look.js';
import SettingsSection from '../../components/SettingsSection.vue';
import AccentSwatch from '../../components/AccentSwatch.vue';
import MenuPicker from '../../components/settings/MenuPicker.vue';
import { DEFAULT_MENU, DEFAULT_TABS, MAX_TABS, pagesOf } from '../../navigation.js';

const SITE = '__site__';
const loaded = ref(false);
const saving = ref(false);
const message = ref('');
const error = ref('');
const defaults = ref({});
// What the form shows: a value, or SITE for "as the site".
const form = reactive({});

const KEYS = ['theme', 'accent', 'start_page', 'library_view', 'grid_size', 'card_format_badges', 'card_file_count', 'card_print_status', 'menu', 'tabs'];

function fill(answer) {
  defaults.value = answer.defaults || {};
  for (const k of KEYS) form[k] = k in (answer.own || {}) ? answer.own[k] : SITE;
}

onMounted(async () => {
  try {
    // Who is logged in decides what the page shows.
    await sessionReady();
    fill(await api('/api/me/look'));
  } catch (e) {
    error.value = e.message;
  } finally {
    loaded.value = true;
  }
});

// The menu's theme switch saves your theme while this page is open beside it, so the
// form shows it too (and Save doesn't put the old one back).
watch(() => session.look.theme, theme => { if (loaded.value && theme && preview.value.theme !== theme) form.theme = theme; });

// A look tried but not saved goes away with the page.
onBeforeUnmount(() => { applyLook(session.look); });

const labelOf = (list, id) => (list.find(x => x.id === id) || {}).label || id;
const siteText = computed(() => ({
  theme: labelOf(THEME_CHOICES, defaults.value.theme),
  accent: labelOf(ACCENT_CHOICES, defaults.value.accent),
  start_page: labelOf(START_PAGES, defaults.value.start_page),
  library_view: defaults.value.library_view === 'folder' ? 'Folders' : 'Grid',
  grid_size: { compact: 'Small', comfortable: 'Medium', large: 'Large' }[defaults.value.grid_size] || 'Medium'
}));
const withSite = (key, list) => [{ id: SITE, label: `As the site (${siteText.value[key]})` }, ...list];
const themeItems = computed(() => withSite('theme', THEME_CHOICES));
const startItems = computed(() => withSite('start_page', START_PAGES));
const viewItems = computed(() => withSite('library_view', [{ id: 'grid', label: 'Grid' }, { id: 'folder', label: 'Folders' }]));
const sizeItems = computed(() => withSite('grid_size', [{ id: 'compact', label: 'Small' }, { id: 'comfortable', label: 'Medium' }, { id: 'large', label: 'Large' }]));
const CARD_PARTS = [
  { key: 'card_format_badges', label: 'File types on each card' },
  { key: 'card_file_count', label: 'How many files each model has' },
  { key: 'card_print_status', label: 'Whether a model was printed' }
];
const cardValue = key => (form[key] === SITE ? defaults.value[key] !== false : form[key]);

// The menu's pages and the tab bar's: the site's, or your own pick, starting from the site's.
const MENUS = [
  { key: 'menu', title: 'The menu', text: 'The pages in the menu on a computer and the icons on a tablet, in this order.', fallback: DEFAULT_MENU, max: undefined },
  { key: 'tabs', title: 'The phone tab bar', text: 'The pages along the bottom on a phone, in this order. Everything else is under More.', fallback: DEFAULT_TABS, max: MAX_TABS }
];
const siteMenuText = m => pagesOf(defaults.value[m.key], session.config, m.fallback).map(p => p.title).join(', ');
function useSiteMenu(m, on) { form[m.key] = on ? SITE : (defaults.value[m.key] || m.fallback); }
const cardIsSite = key => form[key] === SITE;

/** The look as it would be, to show it while choosing. */
const preview = computed(() => Object.fromEntries(KEYS.map(k => [k, form[k] === SITE ? defaults.value[k] : form[k]])));

function pickAccent(id) {
  form.accent = id;
  applyLook(preview.value);
}
function pickTheme(id) {
  form.theme = id;
  applyLook(preview.value);
}

async function save() {
  saving.value = true;
  message.value = '';
  error.value = '';
  try {
    const look = Object.fromEntries(KEYS.map(k => [k, form[k] === SITE ? null : form[k]]));
    const answer = await api('/api/me/look', { method: 'PUT', body: JSON.stringify({ look }) });
    fill(answer);
    session.look = answer.look;
    applyLook(answer.look);
    message.value = 'Your look is saved.';
  } catch (e) {
    error.value = e.message;
  } finally {
    saving.value = false;
  }
}

const siteAccent = computed(() => accentColor(defaults.value.accent) || ACCENT_CHOICES[0].color);
</script>

<template>
  <SettingsSection title="Look" text="How LayerLoft looks for you. Anything left as the site follows the choices made for everyone.">
    <v-progress-linear v-if="!loaded" indeterminate color="primary" data-test="page-loading" />
    <v-alert v-if="!session.user && loaded" type="info" variant="tonal">Log in to choose your own look.</v-alert>
    <v-form v-if="loaded && session.user" class="look" data-test="look-form" @submit.prevent="save">
      <v-select :model-value="form.theme" :items="themeItems" item-title="label" item-value="id" label="Theme" data-test="look-theme" @update:model-value="pickTheme" />

      <fieldset class="look__group">
        <legend class="look__legend">Accent color</legend>
        <div class="look__swatches">
          <v-btn :variant="form.accent === SITE ? 'tonal' : 'outlined'" class="look__site-accent" data-test="look-accent-site" @click="pickAccent(SITE)">
            <span class="look__dot look__dot--site" aria-hidden="true" />As the site ({{ siteText.accent }})
          </v-btn>
          <AccentSwatch v-for="a in ACCENT_CHOICES" :key="a.id" :color="a.color" :label="a.label" :picked="form.accent === a.id" :data-test="`look-accent-${a.id}`" @pick="pickAccent(a.id)" />
        </div>
      </fieldset>

      <v-select v-model="form.start_page" :items="startItems" item-title="label" item-value="id" label="The page that opens first" data-test="look-start-page" />
      <v-select v-model="form.library_view" :items="viewItems" item-title="label" item-value="id" label="How the Models page shows models" />
      <v-select v-model="form.grid_size" :items="sizeItems" item-title="label" item-value="id" label="Card size" />

      <fieldset class="look__group">
        <legend class="look__legend">What the model cards show</legend>
        <div v-for="part in CARD_PARTS" :key="part.key" class="look__card-part">
          <v-switch :model-value="cardValue(part.key)" :label="part.label" color="primary" hide-details inset :data-test="`look-${part.key}`" @update:model-value="v => (form[part.key] = v)" />
          <v-btn v-if="!cardIsSite(part.key)" variant="text" size="small" class="look__reset" @click="form[part.key] = SITE">Use the site's</v-btn>
        </div>
      </fieldset>

      <fieldset v-for="m in MENUS" :key="m.key" class="look__group" :data-test="`look-${m.key}`">
        <legend class="look__legend">{{ m.title }}</legend>
        <p class="look__text">{{ m.text }}</p>
        <v-switch :model-value="form[m.key] === SITE" :label="`As the site (${siteMenuText(m)})`" color="primary" hide-details inset :data-test="`look-${m.key}-site`" @update:model-value="v => useSiteMenu(m, v)" />
        <MenuPicker v-if="form[m.key] !== SITE" v-model="form[m.key]" :label="m.title" :max="m.max" :config="session.config" :test="`look-${m.key}-pick`" />
      </fieldset>

      <v-alert v-if="message" type="success" variant="tonal" data-test="look-saved">{{ message }}</v-alert>
      <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>
      <v-btn type="submit" color="primary" :loading="saving" class="look__save" data-test="look-save">Save</v-btn>
    </v-form>
  </SettingsSection>
</template>

<style scoped>
.look {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
}
.look__group {
  border: 0;
  margin: 0 0 var(--ll-space-4);
  padding: 0;
  min-width: 0;
}
.look__legend {
  font-weight: 600;
  margin-bottom: var(--ll-space-2);
}
.look__swatches {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ll-space-2);
  align-items: center;
}
.look__site-accent {
  min-height: var(--ll-touch-target);
  text-transform: none;
}
.look__dot {
  display: inline-block;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  margin-right: var(--ll-space-2);
}
.look__dot--site {
  background: v-bind(siteAccent);
}
.look__text {
  margin: 0 0 var(--ll-space-1);
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.look__card-part {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-2);
}
.look__reset {
  min-height: var(--ll-touch-target);
}
.look__save {
  align-self: flex-start;
  min-height: var(--ll-touch-target);
  min-width: 120px;
}
</style>
