<!--
  Settings, Appearance, User interface (issue #67): the site's own choices, as today's
  User Interface tab (public/js/components.js, uiSettingsForm). The look here (theme,
  accent, the page that opens first, the Models view, the grid size, what the cards
  show, and the pages in the menu and the phone tab bar, #226) is the site's default: guests get it, and so does everyone for each choice they
  haven't made in their own Look. The feature switches and the support link are the
  site's alone. Unsaved changes are kept apart from what is saved, with Discard, and
  leaving the part asks first, as today's.
-->
<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import { can, loadSession, sessionReady } from '../../session.js';
import { THEME_CHOICES, ACCENT_CHOICES, START_PAGES } from '../../look.js';
import { useUnsaved } from '../../unsaved.js';
import SettingsSection from '../../components/SettingsSection.vue';
import AccentSwatch from '../../components/AccentSwatch.vue';
import SaveBar from '../../components/settings/SaveBar.vue';
import LeaveDialog from '../../components/settings/LeaveDialog.vue';
import MenuPicker from '../../components/settings/MenuPicker.vue';
import { DEFAULT_MENU, DEFAULT_TABS, MAX_TABS, MENU_PAGES } from '../../navigation.js';

const ACCENT_ALIASES = { cyan: 'blue', green: 'emerald', orange: 'amber', red: 'rose', purple: 'violet' };
const VIEWS = [
  { id: 'grid', title: 'All models in a grid', text: 'Every model in one gallery. Best for searching, tag filtering and print status.' },
  { id: 'folder', title: 'Folders, by category', text: 'One folder per category, and one per model with its files. Dragging a model onto a category changes its category; no files move on disk.' }
];
const SIZES = [
  { id: 'compact', title: 'Compact' },
  { id: 'comfortable', title: 'Comfortable' },
  { id: 'large', title: 'Large' }
];
const FEATURES = [
  { key: 'enable_categories', title: 'Categories', text: 'Sorting models by category, and the categories in the menu.' },
  { key: 'enable_collections', title: 'Collections', text: 'Collections of models, and smart collections.' },
  { key: 'enable_tags', title: 'Tags', text: 'Tags on models, on their cards, and the tag filters.' },
  { key: 'enable_favorites', title: 'Favorites', text: 'Favorite stars, and the favorites filter.' },
  { key: 'enable_browse', title: 'Folders view', text: 'The Folders button on the Models page: one folder per category, and one per model.' },
  { key: 'enable_stats', title: 'Dashboard statistics', text: 'The totals, file types and space on the Dashboard.' },
  { key: 'enable_format_pills', title: 'File type filters', text: 'The quick filters for STL, 3MF, STEP, G-code and OBJ on the Models page.' },
  { key: 'enable_print_history', title: 'Print history and materials', text: 'Logging prints, with their material and how they went.' },
  { key: 'enable_sharing', title: 'Public share links', text: 'Links that let anyone look at and download a model.' }
];
const CARDS = [
  { key: 'show_card_format_badges', title: 'File types', text: 'The STL, 3MF and STEP marks on each card.' },
  { key: 'show_card_file_count', title: 'File count', text: 'How many files each model has.' },
  { key: 'show_card_print_status', title: 'Printed or not', text: 'Whether each model was printed.' }
];
const FLAGS = [...FEATURES, ...CARDS].map(f => f.key);
// A saved list of menu pages, as the server checks it (server/utils/userLook.js).
const listOk = (v, max) => {
  if (typeof v !== 'string' || !v) return false;
  const ids = v.split(',');
  return ids.length <= max && new Set(ids).size === ids.length && ids.every(id => MENU_PAGES.some(p => p.id === id));
};

const loaded = ref(false);
const loadError = ref('');
const saving = ref(false);
const saveError = ref('');
const saved = ref(null);
const form = reactive({});

const on = v => !(v === false || v === 'false');
function fromConfig(c) {
  const accent = ACCENT_ALIASES[c.default_accent] || c.default_accent;
  const out = {
    default_theme: THEME_CHOICES.some(t => t.id === c.default_theme) ? c.default_theme : 'glass',
    default_accent: ACCENT_CHOICES.some(a => a.id === accent) ? accent : 'blue',
    default_landing_page: START_PAGES.some(p => p.id === c.default_landing_page) ? c.default_landing_page : 'dashboard',
    library_view_mode: c.library_view_mode === 'folder' ? 'folder' : 'grid',
    default_grid_density: SIZES.some(s => s.id === c.default_grid_density) ? c.default_grid_density : 'comfortable',
    default_menu: listOk(c.default_menu, MENU_PAGES.length) ? c.default_menu : DEFAULT_MENU,
    default_tabs: listOk(c.default_tabs, MAX_TABS) ? c.default_tabs : DEFAULT_TABS,
    support_url: c.support_url || ''
  };
  for (const k of FLAGS) out[k] = on(c[k]);
  return out;
}

async function load() {
  loadError.value = '';
  try {
    await sessionReady();
    if (!can('manageSettings')) return;
    saved.value = fromConfig(await api('/api/settings/system'));
    Object.assign(form, saved.value);
  } catch (e) {
    loadError.value = e.message;
  } finally {
    loaded.value = true;
  }
}
onMounted(load);

const dirty = computed(() => Boolean(saved.value) && Object.keys(saved.value).some(k => form[k] !== saved.value[k]));
const { asking, stay, leave } = useUnsaved(() => dirty.value);

function discard() {
  Object.assign(form, saved.value);
  saveError.value = '';
}

async function save() {
  saving.value = true;
  saveError.value = '';
  try {
    const body = {};
    for (const [k, v] of Object.entries(form)) body[k] = typeof v === 'boolean' ? String(v) : v;
    body.support_url = String(form.support_url || '').trim();
    await api('/api/settings/system', { method: 'POST', body: JSON.stringify(body) });
    saved.value = fromConfig(await api('/api/settings/system'));
    Object.assign(form, saved.value);
    // The menu's support link and this person's look (where it follows the site's) change too.
    loadSession();
    notify('User interface settings saved');
  } catch (e) {
    saveError.value = e.message;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <SettingsSection title="User interface" text="The look LayerLoft starts with, which features it has, and the support link. Each person can still pick their own look in Look.">
    <v-progress-linear v-if="!loaded" indeterminate color="primary" data-test="page-loading" />
    <v-alert v-if="loaded && !can('manageSettings')" type="info" variant="tonal">Only an admin can change the site's user interface.</v-alert>
    <v-alert v-if="loadError" type="error" variant="tonal" data-test="ui-error">
      The user interface settings couldn't load: {{ loadError }}
      <template #append><v-btn variant="text" @click="load">Try again</v-btn></template>
    </v-alert>

    <template v-if="loaded && saved">
      <v-card variant="flat" class="ui__card">
        <h3 class="ui__heading">The site's look</h3>
        <p class="ui__text">Guests see it, and so does everyone for each choice they haven't made in their own Look.</p>
        <v-select v-model="form.default_theme" :items="THEME_CHOICES" item-title="label" item-value="id" label="Theme" data-test="ui-theme" />
        <div class="ui__field">
          <span class="ui__label">Accent color</span>
          <span class="ui__hint">For the buttons, the open page in the menu, and marks.</span>
          <div class="ui__accents">
            <AccentSwatch v-for="a in ACCENT_CHOICES" :key="a.id" :color="a.color" :label="a.label" :picked="form.default_accent === a.id" :data-test="`ui-accent-${a.id}`" @pick="form.default_accent = a.id" />
          </div>
        </div>
        <v-select v-model="form.default_landing_page" :items="START_PAGES" item-title="label" item-value="id" label="The page that opens first" hint="When LayerLoft's own address is opened." persistent-hint data-test="ui-start-page" />
        <div class="ui__field">
          <span class="ui__label">Models view</span>
          <span class="ui__hint">Each person can still switch with Grid and Folders on the Models page.</span>
          <v-radio-group v-model="form.library_view_mode" hide-details class="ui__views" data-test="ui-view">
            <v-card v-for="v in VIEWS" :key="v.id" variant="outlined" class="ui__view" :class="{ 'ui__view--on': form.library_view_mode === v.id }" @click="form.library_view_mode = v.id">
              <v-radio :value="v.id" :label="v.title" :data-test="`ui-view-${v.id}`" />
              <p class="ui__view-text">{{ v.text }}</p>
            </v-card>
          </v-radio-group>
        </div>
        <div class="ui__field">
          <span class="ui__label">Card size</span>
          <span class="ui__hint">How big the model cards are, and so how many fit in a row.</span>
          <v-btn-toggle v-model="form.default_grid_density" mandatory divided variant="outlined" color="primary" class="ui__sizes" data-test="ui-grid-size">
            <v-btn v-for="s in SIZES" :key="s.id" :value="s.id" :data-test="`ui-grid-${s.id}`">{{ s.title }}</v-btn>
          </v-btn-toggle>
        </div>
        <div class="ui__field">
          <span class="ui__label">On each model card</span>
          <v-switch v-for="c in CARDS" :key="c.key" v-model="form[c.key]" color="primary" inset hide-details :data-test="`ui-${c.key}`">
            <template #label><span class="ui__switch"><strong>{{ c.title }}</strong><span class="ui__hint">{{ c.text }}</span></span></template>
          </v-switch>
        </div>
      </v-card>

      <v-card variant="flat" class="ui__card" data-test="ui-menus">
        <h3 class="ui__heading">The menu</h3>
        <p class="ui__text">The pages in the menu and in the phone tab bar, and their order. Guests see these, and so does everyone who hasn't picked their own in Look. A page turned off in Features isn't shown.</p>
        <div class="ui__field">
          <span class="ui__label">On a computer and a tablet</span>
          <MenuPicker v-model="form.default_menu" label="The menu's pages" :config="form" test="ui-menu" />
        </div>
        <div class="ui__field">
          <span class="ui__label">The phone tab bar</span>
          <MenuPicker v-model="form.default_tabs" label="The phone tab bar's pages" :max="MAX_TABS" :config="form" test="ui-tabs" />
        </div>
      </v-card>

      <v-card variant="flat" class="ui__card">
        <h3 class="ui__heading">Features</h3>
        <p class="ui__text">Turn parts of LayerLoft on or off for everyone.</p>
        <v-switch v-for="f in FEATURES" :key="f.key" v-model="form[f.key]" color="primary" inset hide-details :data-test="`ui-${f.key}`">
          <template #label><span class="ui__switch"><strong>{{ f.title }}</strong><span class="ui__hint">{{ f.text }}</span></span></template>
        </v-switch>
      </v-card>

      <v-card variant="flat" class="ui__card">
        <h3 class="ui__heading">Support link</h3>
        <p class="ui__text">The page the Support buttons open, in the menu, on About and in What's new. Leave it empty to hide those buttons.</p>
        <v-text-field v-model="form.support_url" type="url" label="Support page address" placeholder="https://ko-fi.com/yourname" hint="For example a Ko-fi, GitHub Sponsors or Buy Me a Coffee page. Only addresses starting with https:// or http:// are accepted." persistent-hint data-test="ui-support-url" />
      </v-card>

      <v-alert v-if="saveError" type="error" variant="tonal" data-test="ui-save-error">{{ saveError }}</v-alert>
      <SaveBar :dirty="dirty" :saving="saving" label="Save user interface settings" @save="save" @discard="discard" />
    </template>
    <LeaveDialog :model-value="asking" part="User interface" @stay="stay" @leave="leave" />
  </SettingsSection>
</template>

<style scoped>
.ui__card {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-3);
  padding: var(--ll-space-4);
  background: rgb(var(--v-theme-surface));
  border-radius: var(--ll-radius-lg);
}
.ui__heading {
  margin: 0;
  font-size: var(--ll-text-lg);
  font-weight: 600;
}
.ui__text,
.ui__hint {
  margin: 0;
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.ui__field {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
}
.ui__label {
  font-weight: 600;
}
.ui__accents {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ll-space-2);
}
.ui__views :deep(.v-selection-control-group) {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(260px, 100%), 1fr));
  gap: var(--ll-space-3);
}
.ui__view {
  padding: var(--ll-space-2) var(--ll-space-3) var(--ll-space-3);
  cursor: pointer;
}
.ui__view--on {
  border-color: rgb(var(--v-theme-primary));
}
.ui__view-text {
  margin: 0;
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.ui__sizes {
  align-self: flex-start;
  flex-wrap: wrap;
  height: auto;
}
.ui__sizes .v-btn {
  min-height: var(--ll-touch-target);
}
.ui__switch {
  display: flex;
  flex-direction: column;
  padding: var(--ll-space-1) 0;
}
@media (max-width: 599px) {
  .ui__card {
    padding: var(--ll-space-3);
  }
}
</style>
