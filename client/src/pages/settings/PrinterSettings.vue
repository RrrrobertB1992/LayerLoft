<!--
  Each person's own printers (issue #67): only their account sees and uses them, for
  the bed check and for sending files. Saved at /api/me/printers; a saved Moonraker
  API key never comes back to the page, only that there is one.
-->
<script setup>
import { onMounted, reactive, ref } from 'vue';
import { mdiPlus, mdiPencilOutline, mdiDeleteOutline, mdiPrinter3d } from '@mdi/js';
import { api } from '../../api.js';
import { session, sessionReady } from '../../session.js';
import SettingsSection from '../../components/SettingsSection.vue';
import SavedKey from '../../components/SavedKey.vue';

const printers = ref([]);
const canAdd = ref(false);
const loaded = ref(false);
const error = ref('');
const message = ref('');
const saving = ref(false);

const dialog = ref(false);
const editingId = ref(null);
const form = reactive({ name: '', url: '', api_key: '', remove_key: false, bed_width: '', bed_depth: '', bed_height: '' });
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
  Object.assign(form, { name: '', url: '', api_key: '', remove_key: false, bed_width: '', bed_depth: '', bed_height: '' });
  formError.value = '';
  dialog.value = true;
}
function startEdit(p) {
  editingId.value = p.id;
  Object.assign(form, { name: p.name || '', url: p.url || '', api_key: '', remove_key: false, bed_width: p.bed_width || '', bed_depth: p.bed_depth || '', bed_height: p.bed_height || '' });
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
  const printer = { ...kept, id: old ? old.id : `printer-${Date.now().toString(36)}`, name, url };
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
          <v-text-field v-model="form.name" label="Name" maxlength="80" data-test="printer-name" />
          <v-text-field v-model="form.url" label="Moonraker address (optional)" placeholder="http://192.168.1.50:7125" hint="Leave it empty for a printer used only for the bed check." persistent-hint inputmode="url" data-test="printer-url" />
          <v-text-field v-model="form.api_key" type="password" autocomplete="off" :label="editing() && editing().has_api_key ? 'New API key (empty keeps the saved one)' : 'API key (optional)'" :disabled="form.remove_key" data-test="printer-key" />
          <v-checkbox v-if="editing() && editing().has_api_key" v-model="form.remove_key" label="Remove the saved key" hide-details />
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
