<!--
  Settings, Connections, 3D printers (issue #67): the site's part of today's 3D Printers
  tab, the switch that turns printers on or off for everyone. The printers themselves
  are each person's own, in My printers.
-->
<script setup>
import { onMounted, ref } from 'vue';
import { mdiPrinter3d } from '@mdi/js';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import { can, sessionReady } from '../../session.js';
import { loadPrinters } from '../../printers.js';
import SettingsSection from '../../components/SettingsSection.vue';

const loaded = ref(false);
const loadError = ref('');
const enabled = ref(true);
const busy = ref(false);

async function load() {
  loadError.value = '';
  try {
    await sessionReady();
    if (!can('manageSettings')) return;
    const c = await api('/api/settings/system');
    enabled.value = !(c.enable_printers === 'false' || c.enable_printers === false);
  } catch (e) {
    loadError.value = e.message;
  } finally {
    loaded.value = true;
  }
}
onMounted(load);

async function toggle(on) {
  // The switch moves at once, and goes back if the save fails.
  enabled.value = on;
  busy.value = true;
  try {
    await api('/api/settings/system', { method: 'POST', body: JSON.stringify({ enable_printers: on ? 'true' : 'false' }) });
    enabled.value = on;
    notify(`Printers ${on ? 'turned on' : 'turned off'}`);
    // The menu's printers follow at once.
    loadPrinters();
  } catch (e) {
    // The switch stays at what is saved.
    enabled.value = !on;
    notify(e.message || 'Failed to update the setting', 'error');
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <SettingsSection title="3D printers" text="Whether LayerLoft uses 3D printers at all. Each person adds their own printers in My printers, and only they see and use them.">
    <v-progress-linear v-if="!loaded" indeterminate color="primary" data-test="page-loading" />
    <v-alert v-if="loaded && !can('manageSettings')" type="info" variant="tonal">Only an admin can change this.</v-alert>
    <v-alert v-if="loadError" type="error" variant="tonal">
      The printer settings couldn't load: {{ loadError }}
      <template #append><v-btn variant="text" @click="load">Try again</v-btn></template>
    </v-alert>
    <v-card v-if="loaded && can('manageSettings') && !loadError" variant="flat" class="site-printers">
      <v-switch :model-value="enabled" :loading="busy" color="primary" inset hide-details data-test="site-printers-enabled" @update:model-value="toggle">
        <template #label><span class="site-printers__switch"><strong>Use 3D printers</strong><span class="site-printers__hint">Shows Moonraker (Klipper) printers in the menu, lets people send G-code to them, and checks which beds a model fits on.</span></span></template>
      </v-switch>
      <v-alert v-if="!enabled" type="info" variant="tonal" data-test="site-printers-off">Printers are turned off. They stay saved, but don't show in the menu, Send to printer or the bed check until you turn this back on.</v-alert>
      <p class="site-printers__hint">A printer at an address on your own network can only be added by the Owner; others add printers by their public address. Which roles may add their own printers is set in Users and roles.</p>
      <v-btn v-if="can('addOwnPrinters')" variant="tonal" to="/settings/printers" :prepend-icon="mdiPrinter3d" class="site-printers__btn" data-test="site-printers-mine">My printers</v-btn>
    </v-card>
  </SettingsSection>
</template>

<style scoped>
.site-printers {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-3);
  padding: var(--ll-space-4);
  background: rgb(var(--v-theme-surface));
  border-radius: var(--ll-radius-lg);
}
.site-printers__switch {
  display: flex;
  flex-direction: column;
  padding: var(--ll-space-1) 0;
}
.site-printers__hint {
  margin: 0;
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.site-printers__btn {
  align-self: flex-start;
  min-height: var(--ll-touch-target);
}
</style>
