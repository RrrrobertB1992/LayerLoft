<!--
  Which pages a menu shows and in what order (#226): every page with a box to show it
  and Up and Down to move it. Used in Look for each person's own, and in Settings,
  User interface for the site's default. The value is a list like "models,tags".
  A page a feature switch turns off can't be picked. At least one page stays.
-->
<script setup>
import { computed } from 'vue';
import { mdiArrowUp, mdiArrowDown } from '@mdi/js';
import { MENU_PAGES, pageOn } from '../../navigation.js';

const props = defineProps({
  modelValue: { type: String, required: true },
  label: { type: String, required: true },
  max: { type: Number, default: MENU_PAGES.length },
  // The site's feature switches (public-config), to leave out pages that are off.
  config: { type: Object, default: () => ({}) },
  test: { type: String, default: 'menu' }
});
const emit = defineEmits(['update:modelValue']);

const shown = computed(() => props.modelValue.split(',').filter(id => MENU_PAGES.some(p => p.id === id)));
const rows = computed(() => [
  ...shown.value.map(id => MENU_PAGES.find(p => p.id === id)),
  ...MENU_PAGES.filter(p => !shown.value.includes(p.id))
].map(p => ({ ...p, on: shown.value.includes(p.id), allowed: pageOn(p.id, props.config) })));
const full = computed(() => shown.value.length >= props.max);

function set(list) { if (list.length) emit('update:modelValue', list.join(',')); }
function toggle(id, on) {
  if (on) { if (!full.value) set([...shown.value, id]); } else set(shown.value.filter(x => x !== id));
}
function move(id, step) {
  const list = [...shown.value];
  const i = list.indexOf(id);
  const j = i + step;
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  set(list);
}
</script>

<template>
  <div class="menu" role="group" :aria-label="props.label" :data-test="props.test">
    <div v-for="(r, i) in rows" :key="r.id" class="menu__row" :class="{ 'menu__row--off': !r.on }" :data-page="r.id" :data-test="`${props.test}-row`">
      <v-checkbox-btn :model-value="r.on" :disabled="(!r.on && (full || !r.allowed)) || (r.on && shown.length === 1)" :aria-label="`Show ${r.title}`" density="compact" :data-test="`${props.test}-show`" @update:model-value="toggle(r.id, $event)" />
      <v-icon :icon="r.icon" size="20" class="menu__icon" />
      <span class="menu__name">{{ r.title }}<span v-if="!r.allowed" class="menu__note">, turned off in Features</span></span>
      <template v-if="r.on">
        <v-btn icon variant="text" size="small" :disabled="i === 0" :aria-label="`Move ${r.title} up`" :data-test="`${props.test}-up`" @click="move(r.id, -1)"><v-icon :icon="mdiArrowUp" /></v-btn>
        <v-btn icon variant="text" size="small" :disabled="i === shown.length - 1" :aria-label="`Move ${r.title} down`" :data-test="`${props.test}-down`" @click="move(r.id, 1)"><v-icon :icon="mdiArrowDown" /></v-btn>
      </template>
    </div>
    <p v-if="props.max < MENU_PAGES.length" class="menu__hint">Up to {{ props.max }} pages. More is always last, with the rest of the menu.</p>
  </div>
</template>

<style scoped>
.menu {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.menu__row {
  display: grid;
  grid-template-columns: 40px 24px minmax(0, 1fr) 40px 40px;
  align-items: center;
  gap: var(--ll-space-2);
  min-height: var(--ll-touch-target);
}
.menu__row--off .menu__name,
.menu__row--off .menu__icon {
  color: rgb(var(--v-theme-on-surface-variant));
}
.menu__name {
  overflow-wrap: anywhere;
}
.menu__note,
.menu__hint {
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.menu__hint {
  margin: var(--ll-space-1) 0 0;
}
</style>
