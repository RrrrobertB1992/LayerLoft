<!--
  Settings, Storage and data, System and storage (issue #67), as today's System &
  Storage tab: the store (where it is and how big), the library check with how often it
  runs by itself, how Import Folder turns files into models, and listing files inside
  ZIP archives. Backups and the MCP server have parts of their own, linked here.
-->
<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import { can, sessionReady } from '../../session.js';
import { useUnsaved } from '../../unsaved.js';
import SettingsSection from '../../components/SettingsSection.vue';
import SaveBar from '../../components/settings/SaveBar.vue';
import LeaveDialog from '../../components/settings/LeaveDialog.vue';
import LibraryCheck from '../../components/settings/LibraryCheck.vue';
import StorageInfo from '../../components/settings/StorageInfo.vue';

const MODES = [
  { id: 'folder', title: 'One model per folder (recommended)', text: 'Each subfolder of the imported folder becomes one model with all its files. Best for prints with several parts, assemblies and projects.' },
  { id: 'file', title: 'One model per file', text: 'Each 3D file in the imported folder becomes its own model. Files with the same base name (like part.stl, part.png and part.gcode) are kept together.' }
];
const KEYS = ['store_check_interval', 'scan_grouping_mode', 'scan_zip_archives'];

const loaded = ref(false);
const loadError = ref('');
const saved = ref(null);
const form = reactive({});
const saving = ref(false);
const saveError = ref('');

function fromConfig(c) {
  const interval = c.store_check_interval !== undefined && c.store_check_interval !== null && c.store_check_interval !== '' ? String(c.store_check_interval) : '24';
  return {
    store_check_interval: interval,
    scan_grouping_mode: c.scan_grouping_mode === 'file' ? 'file' : 'folder',
    scan_zip_archives: !(c.scan_zip_archives === 'false' || c.scan_zip_archives === false)
  };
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

const dirty = computed(() => Boolean(saved.value) && KEYS.some(k => form[k] !== saved.value[k]));
const { asking, stay, leave } = useUnsaved(() => dirty.value);
const intervalError = computed(() => {
  const n = Number(form.store_check_interval);
  return String(form.store_check_interval).trim() === '' || !Number.isInteger(n) || n < 0 || n > 168 ? 'A whole number of hours from 0 to 168.' : '';
});

function discard() {
  Object.assign(form, saved.value);
  saveError.value = '';
}
async function save() {
  if (intervalError.value) {
    saveError.value = `The library check interval: ${intervalError.value}`;
    return;
  }
  saving.value = true;
  saveError.value = '';
  try {
    await api('/api/settings/system', { method: 'POST', body: JSON.stringify({ store_check_interval: String(Number(form.store_check_interval)), scan_grouping_mode: form.scan_grouping_mode, scan_zip_archives: String(form.scan_zip_archives) }) });
    saved.value = fromConfig(await api('/api/settings/system'));
    Object.assign(form, saved.value);
    notify('System and storage settings saved');
  } catch (e) {
    saveError.value = e.message;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <SettingsSection title="System and storage" text="LayerLoft's store, the library check, and how Import Folder adds models.">
    <v-progress-linear v-if="!loaded" indeterminate color="primary" data-test="page-loading" />
    <v-alert v-if="loaded && !can('manageSettings')" type="info" variant="tonal">Only an admin can change this.</v-alert>
    <v-alert v-if="loadError" type="error" variant="tonal">
      The system settings couldn't load: {{ loadError }}
      <template #append><v-btn variant="text" @click="load">Try again</v-btn></template>
    </v-alert>

    <template v-if="loaded && saved">
      <v-card variant="flat" class="sys__card">
        <h3 class="sys__heading">The store</h3>
        <p class="sys__hint">The store is LayerLoft's library: it keeps its own copy of every model there and manages the folder itself. Uploads, slicer sends and Import Folder copy models there and sort them automatically. LayerLoft never changes, moves or deletes the files in the folders you import from, or in an old GyroidVault library folder.</p>
        <StorageInfo />
      </v-card>

      <v-card variant="flat" class="sys__card">
        <LibraryCheck />
        <v-text-field v-model="form.store_check_interval" type="number" min="0" max="168" label="Check the library every (hours)" :error-messages="intervalError ? [intervalError] : []" hint="How often LayerLoft checks the store by itself. 0 turns it off (so a NAS or hard disk can spin down). The default is 24." persistent-hint data-test="sys-interval" />
      </v-card>

      <v-card variant="flat" class="sys__card">
        <h3 class="sys__heading">Import Folder</h3>
        <p class="sys__hint">How Import Folder turns the files in the folder you import into models.</p>
        <v-radio-group v-model="form.scan_grouping_mode" hide-details class="sys__modes" data-test="sys-grouping">
          <v-card v-for="m in MODES" :key="m.id" variant="outlined" class="sys__mode" :class="{ 'sys__mode--on': form.scan_grouping_mode === m.id }" @click="form.scan_grouping_mode = m.id">
            <v-radio :value="m.id" :label="m.title" :data-test="`sys-grouping-${m.id}`" />
            <p class="sys__hint">{{ m.text }}</p>
          </v-card>
        </v-radio-group>
        <v-switch v-model="form.scan_zip_archives" color="primary" inset hide-details data-test="sys-zip">
          <template #label><span class="sys__switch"><strong>List the files inside ZIP archives</strong><span class="sys__hint">Lists the 3D files and cover pictures inside .zip files you add, without unpacking them.</span></span></template>
        </v-switch>
      </v-card>

      <v-card variant="flat" class="sys__card">
        <p class="sys__hint">Backups, restoring one and the info export are in Backups. Connecting AI assistants to the library is in MCP server.</p>
        <div class="sys__links">
          <v-btn v-if="can('manageBackups')" variant="tonal" to="/settings/backups" class="sys__btn">Backups</v-btn>
          <v-btn variant="tonal" to="/settings/mcp" class="sys__btn">MCP server</v-btn>
        </div>
      </v-card>

      <v-alert v-if="saveError" type="error" variant="tonal" data-test="sys-save-error">{{ saveError }}</v-alert>
      <SaveBar :dirty="dirty" :saving="saving" label="Save system settings" @save="save" @discard="discard" />
    </template>
    <LeaveDialog :model-value="asking" part="System and storage" @stay="stay" @leave="leave" />
  </SettingsSection>
</template>

<style scoped>
.sys__card {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-3);
  padding: var(--ll-space-4);
  background: rgb(var(--v-theme-surface));
  border-radius: var(--ll-radius-lg);
}
.sys__heading {
  margin: 0;
  font-size: var(--ll-text-lg);
  font-weight: 600;
}
.sys__hint {
  margin: 0;
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.sys__modes :deep(.v-selection-control-group) {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(260px, 100%), 1fr));
  gap: var(--ll-space-3);
}
.sys__mode {
  padding: var(--ll-space-2) var(--ll-space-3) var(--ll-space-3);
  cursor: pointer;
}
.sys__mode--on {
  border-color: rgb(var(--v-theme-primary));
}
.sys__switch {
  display: flex;
  flex-direction: column;
  padding: var(--ll-space-1) 0;
}
.sys__links {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ll-space-2);
}
.sys__btn {
  min-height: var(--ll-touch-target);
}
@media (max-width: 599px) {
  .sys__card {
    padding: var(--ll-space-3);
  }
}
</style>
