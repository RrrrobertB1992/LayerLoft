<!--
  Each person's own printers (issue #67): only their account sees and uses them, for
  the bed check and for sending files. Saved at /api/me/printers; a saved Moonraker
  API key never comes back to the page, only that there is one.
-->
<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { mdiPlus, mdiPencilOutline, mdiDeleteOutline, mdiPrinter3d } from '@mdi/js';
import { api } from '../../api.js';
import { session, sessionReady } from '../../session.js';
import SettingsSection from '../../components/SettingsSection.vue';
import SavedKey from '../../components/SavedKey.vue';
import { PrinterInfo } from '../../printerInfo.js';
import { printers as live, loadPrinters, canReach } from '../../printers.js';

// The preset list (public/js/printer-info.js, shared with today's page), maker by maker;
// each name starts with its maker, so typing either finds it.
const presetItems = computed(() => PrinterInfo.PRESETS.map((p, i) => ({ title: `${p.name} (${PrinterInfo.bedText(p)})`, value: i })));
const TEMPS = [
  { value: 'first', title: 'First nozzle and the bed (N, B)' },
  { value: 'all', title: 'Every nozzle and the bed (N1, N2…, B)' },
  { value: 'hidden', title: 'Hidden (only whether it is connected)' }
];
const preset = ref(null);
function usePreset(i) {
  const p = PrinterInfo.PRESETS[i];
  if (!p) return;
  form.bed_width = p.bed_width;
  form.bed_depth = p.bed_depth;
  form.bed_height = p.bed_height;
  if (!form.name.trim()) form.name = p.name;
}

// Whether the sidebar's connection to each printer is up (the menu's own connections).
const liveState = id => {
  const e = live.list.find(x => x.id === String(id));
  return e ? e.state : null;
};
const STATE_TEXT = { connecting: 'Connecting…', online: 'Connected', offline: 'Not connected', reload: 'Reload the page to connect' };

const printers = ref([]);
const canAdd = ref(false);
const loaded = ref(false);
const error = ref('');
const message = ref('');
const saving = ref(false);

const dialog = ref(false);
const editingId = ref(null);
const form = reactive({ name: '', url: '', api_key: '', remove_key: false, bed_width: '', bed_depth: '', bed_height: '', sidebar_temps: 'first' });
const formError = ref('');

async function load() {
  try {
    await sessionReady();
    if (!session.user) return;
    const r = await api('/api/me/printers');
    printers.value = r.printers || [];
    canAdd.value = r.canAdd === true;
  } catch (e) {
    error.value = e.message;
  } finally {
    loaded.value = true;
  }
}
onMounted(load);

const bedText = p => (p.bed_width && p.bed_depth && p.bed_height ? `${p.bed_width} × ${p.bed_depth} × ${p.bed_height} mm` : 'No bed size');

function startAdd() {
  editingId.value = null;
  Object.assign(form, { name: '', url: '', api_key: '', remove_key: false, bed_width: '', bed_depth: '', bed_height: '', sidebar_temps: 'first' });
  preset.value = null;
  stopTest();
  formError.value = '';
  dialog.value = true;
}
function startEdit(p) {
  editingId.value = p.id;
  Object.assign(form, { name: p.name || '', url: p.url || '', api_key: '', remove_key: false, bed_width: p.bed_width || '', bed_depth: p.bed_depth || '', bed_height: p.bed_height || '', sidebar_temps: PrinterInfo.tempsMode(p) });
  preset.value = null;
  stopTest();
  formError.value = '';
  dialog.value = true;
}

const editing = () => printers.value.find(p => p.id === editingId.value) || null;
const sizeOk = v => v === '' || v === null || (Number(v) > 0 && Number(v) <= 10000);

async function send(list, done) {
  saving.value = true;
  error.value = '';
  message.value = '';
  try {
    const r = await api('/api/me/printers', { method: 'PUT', body: JSON.stringify({ printers: list }) });
    printers.value = r.printers || [];
    message.value = done;
    // The menu shows the printers as saved.
    loadPrinters();
    return true;
  } catch (e) {
    error.value = e.message;
    return false;
  } finally {
    saving.value = false;
  }
}

async function saveForm() {
  formError.value = '';
  const name = form.name.trim();
  const url = form.url.trim().replace(/\/+$/, '');
  if (!name) { formError.value = 'Give the printer a name.'; return; }
  if (url && !/^https?:\/\/\S+$/i.test(url)) { formError.value = 'The Moonraker address starts with http:// or https://, like http://192.168.1.50:7125.'; return; }
  if (![form.bed_width, form.bed_depth, form.bed_height].every(sizeOk)) { formError.value = 'Each bed size is a number of millimeters above 0.'; return; }
  const old = editing();
  // Everything the printer already had (its sidebar choice too) stays; a key left empty keeps the saved one.
  const { has_api_key: _hasKey, ...kept } = old || {};
  const printer = { ...kept, id: old ? old.id : `printer-${Date.now().toString(36)}`, name, url, sidebar_temps: form.sidebar_temps };
  delete printer.hide_temps;
  delete printer.show_all_nozzles;
  for (const k of ['bed_width', 'bed_depth', 'bed_height']) {
    if (form[k] === '' || form[k] === null) delete printer[k];
    else printer[k] = Number(form[k]);
  }
  if (form.remove_key) printer.api_key = '';
  else if (form.api_key.trim()) printer.api_key = form.api_key.trim();
  const list = old ? printers.value.map(p => (p.id === old.id ? printer : strip(p))) : [...printers.value.map(strip), printer];
  if (await send(list, old ? `${name} is saved.` : `${name} is added.`)) {
    dialog.value = false;
    // The typed key isn't kept on the page once it is saved.
    form.api_key = '';
  }
}

// A printer the page sends back without a key keeps the saved key (the server puts it back).
function strip(p) {
  const { has_api_key: _hasKey, ...rest } = p;
  return rest;
}

// Test connection, as on today's page: a WebSocket to Moonraker from this browser, then
// Klipper is asked for its nozzles. Nothing is saved.
const test = reactive({ state: '', text: '' });
let testSocket = null;
let testTimer = null;
let testRun = 0;
function stopTest() {
  testRun += 1;
  clearTimeout(testTimer);
  if (testSocket) {
    testSocket.onopen = testSocket.onmessage = testSocket.onerror = testSocket.onclose = null;
    try { testSocket.close(); } catch (e) { /* closed */ }
  }
  testSocket = null;
  test.state = '';
  test.text = '';
}
async function testConnection() {
  stopTest();
  const show = (state, text) => { test.state = state; test.text = text; };
  const address = form.url.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s/]+/i.test(address)) { show('error', 'Type an address that starts with http:// or https:// first.'); return; }
  // The browser only lets this page reach the printers saved when it loaded, so a new
  // address would always fail as if the printer were off.
  show('pending', 'Connecting…');
  const run = testRun;
  const reachable = await canReach(address);
  if (run !== testRun) return;
  if (!reachable) {
    show('error', 'Your browser can only reach printers that were saved when this page loaded. Save the printer, reload the page, then test it.');
    return;
  }
  let ws;
  try {
    const u = new URL('/websocket', address);
    u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(u.toString());
  } catch (e) {
    show('error', 'This browser won\'t open that address. Check it, and that LayerLoft and the printer both use http or both use https.');
    return;
  }
  testSocket = ws;
  show('pending', 'Connecting…');
  const finish = (state, text) => {
    if (testSocket !== ws) return;
    clearTimeout(testTimer);
    ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
    try { ws.close(); } catch (e) { /* closed */ }
    testSocket = null;
    show(state, text);
  };
  testTimer = setTimeout(() => finish('error', 'No answer after 8 seconds. Check the address and that Moonraker is running.'), 8000);
  ws.onopen = () => {
    show('pending', 'Connected, asking the printer…');
    ws.send(JSON.stringify({ jsonrpc: '2.0', method: 'printer.objects.list', id: 2 }));
  };
  ws.onmessage = event => {
    let msg;
    try { msg = JSON.parse(event.data); } catch (e) { return; }
    if (msg.id !== 2) return;
    if (msg.error) { finish('ok', 'Connected to Moonraker, but Klipper isn\'t ready yet.'); return; }
    const nozzles = PrinterInfo.extruders(msg.result && msg.result.objects).length;
    finish('ok', `Connected. Klipper reports ${nozzles === 1 ? '1 nozzle' : `${nozzles || 'no'} nozzles`}.`);
  };
  ws.onerror = () => finish('error', 'Couldn\'t connect. Check the address and that Moonraker is running.');
  ws.onclose = () => finish('error', 'Couldn\'t connect. Check the address and that Moonraker is running.');
}
onBeforeUnmount(stopTest);
watch(dialog, open => { if (!open) stopTest(); });

async function remove(p) {
  if (!window.confirm(`Remove ${p.name || 'this printer'}? Its saved key goes with it.`)) return;
  await send(printers.value.filter(x => x.id !== p.id).map(strip), `${p.name || 'The printer'} is removed.`);
}
</script>

<template>
  <SettingsSection title="My printers" text="Printers only you see and use. Nobody else, admins included, can send files to them or see their keys.">
    <v-progress-linear v-if="!loaded" indeterminate color="primary" data-test="page-loading" />
    <v-alert v-if="loaded && !session.user" type="info" variant="tonal">Log in to add your own printers.</v-alert>
    <v-alert v-else-if="loaded && !canAdd" type="info" variant="tonal" data-test="printers-not-allowed">Your role can't add printers of its own. An admin can change that in Settings, Users &amp; Roles.</v-alert>

    <template v-if="loaded">
      <p v-if="!printers.length" class="printers__empty" data-test="printers-empty">You have no printers yet.</p>
      <v-list v-else class="printers__list" lines="two" data-test="printers-list">
        <v-list-item v-for="p in printers" :key="p.id" :prepend-icon="mdiPrinter3d" :title="p.name || p.id" :subtitle="`${p.url || 'No Moonraker address'} · ${bedText(p)}`" class="printers__item" rounded="lg" :data-test="`printer-${p.id}`">
          <template #append>
            <div class="printers__actions">
              <span v-if="p.url && liveState(p.id)" class="printers__state" :class="`printers__state--${liveState(p.id)}`" :data-test="`printer-state-${p.id}`">{{ STATE_TEXT[liveState(p.id)] }}</span>
              <SavedKey v-if="p.has_api_key" :secret="`printer:${p.id}`" what="key" />
              <v-btn v-if="canAdd" icon variant="text" :aria-label="`Edit ${p.name || p.id}`" @click="startEdit(p)"><v-icon :icon="mdiPencilOutline" /></v-btn>
              <v-btn v-if="canAdd" icon variant="text" :aria-label="`Remove ${p.name || p.id}`" @click="remove(p)"><v-icon :icon="mdiDeleteOutline" /></v-btn>
            </div>
          </template>
        </v-list-item>
      </v-list>
      <v-alert v-if="message" type="success" variant="tonal" data-test="printers-saved">{{ message }}</v-alert>
      <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>
      <v-btn v-if="canAdd" color="primary" :prepend-icon="mdiPlus" class="printers__add" data-test="printer-add" @click="startAdd">Add printer</v-btn>
    </template>

    <v-dialog v-model="dialog" max-width="520" scrollable>
      <v-card :title="editingId ? 'Edit printer' : 'Add printer'">
        <v-card-text class="printers__form">
          <v-autocomplete v-model="preset" :items="presetItems" label="Preset (fills in the bed size)" placeholder="Type a maker or a printer" clearable hide-details class="printers__preset" data-test="printer-preset" @update:model-value="usePreset" />
          <v-text-field v-model="form.name" label="Name" maxlength="80" data-test="printer-name" />
          <v-text-field v-model="form.url" label="Moonraker address (optional)" placeholder="http://192.168.1.50:7125" hint="Leave it empty for a printer used only for the bed check." persistent-hint inputmode="url" data-test="printer-url" />
          <v-text-field v-model="form.api_key" type="password" autocomplete="off" :label="editing() && editing().has_api_key ? 'New API key (empty keeps the saved one)' : 'API key (optional)'" :disabled="form.remove_key" data-test="printer-key" />
          <v-checkbox v-if="editing() && editing().has_api_key" v-model="form.remove_key" label="Remove the saved key" hide-details />
          <template v-if="form.url.trim()">
            <div class="printers__test">
              <v-btn variant="tonal" :loading="test.state === 'pending'" data-test="printer-test" @click="testConnection">Test connection</v-btn>
              <span v-if="test.text && test.state !== 'pending'" class="printers__test-result" :class="`printers__test-result--${test.state}`" data-test="printer-test-result">{{ test.text }}</span>
              <span v-else-if="test.state === 'pending'" class="printers__test-result">{{ test.text }}</span>
            </div>
            <v-select v-model="form.sidebar_temps" :items="TEMPS" label="Temperatures in the menu" hint="Every nozzle is for printers with more than one toolhead, like the Snapmaker U1." persistent-hint data-test="printer-temps" />
          </template>
          <div class="printers__bed">
            <v-text-field v-model="form.bed_width" type="number" min="1" label="Bed width (mm)" data-test="printer-bed-width" />
            <v-text-field v-model="form.bed_depth" type="number" min="1" label="Depth (mm)" data-test="printer-bed-depth" />
            <v-text-field v-model="form.bed_height" type="number" min="1" label="Height (mm)" data-test="printer-bed-height" />
          </div>
          <v-alert v-if="formError" type="error" variant="tonal" density="compact">{{ formError }}</v-alert>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="dialog = false">Cancel</v-btn>
          <v-btn color="primary" variant="flat" :loading="saving" data-test="printer-save" @click="saveForm">Save</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </SettingsSection>
</template>

<style scoped>
.printers__empty {
  margin: 0;
  color: rgb(var(--v-theme-on-surface-variant));
}
.printers__list {
  background: transparent;
  padding: 0;
}
.printers__item {
  margin-bottom: var(--ll-space-2);
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.printers__item :deep(.v-list-item-subtitle) {
  overflow-wrap: anywhere;
}
.printers__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
}
.printers__state {
  font-size: var(--ll-text-xs);
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(var(--v-theme-on-surface), 0.08);
  color: rgb(var(--v-theme-on-surface-variant));
  white-space: nowrap;
}
.printers__state--online {
  background: rgba(var(--v-theme-success), 0.14);
  color: rgb(var(--v-theme-success));
}
.printers__state--offline {
  background: rgba(var(--v-theme-error), 0.12);
  color: rgb(var(--v-theme-error));
}
.printers__test {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-3);
}
.printers__test-result {
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.printers__test-result--ok {
  color: rgb(var(--v-theme-success));
}
.printers__test-result--error {
  color: rgb(var(--v-theme-error));
}
.printers__add {
  align-self: flex-start;
  min-height: var(--ll-touch-target);
}
.printers__form {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
}
.printers__bed {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--ll-space-2);
}
@media (max-width: 599px) {
  .printers__bed {
    grid-template-columns: 1fr;
  }
}
</style>
