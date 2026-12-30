<!--
  Settings, Storage and data, Backups (issue #67), as today's Backup & Data Protection
  tab: backing up the models (the store folder) and the database, Restore with its two
  choices, scheduled backups with the saved ones (download, info, restore, delete), the
  info export and import (shown before anything changes), and, for the Owner, Reset
  LayerLoft to stock.
-->
<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { mdiDownload, mdiUpload } from '@mdi/js';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import { can, session, sessionReady } from '../../session.js';
import { sizeText, dateTimeText } from '../../format.js';
import SettingsSection from '../../components/SettingsSection.vue';
import StorageInfo from '../../components/settings/StorageInfo.vue';
import ModelDialog from '../../components/model/ModelDialog.vue';

const loaded = ref(false);
const loadError = ref('');
const data = ref(null);
const schedule = reactive({ enabled: false, hours: 24, keep: 7, folder: '' });
const owner = computed(() => Boolean(session.user && session.user.role === 'owner'));

/** A form with a file, sent like today's pages send it (multipart, with the CSRF token). */
async function upload(url, form) {
  const res = await fetch(url, { method: 'POST', headers: { 'x-csrf-token': localStorage.getItem('pv_csrf_token') || '' }, credentials: 'same-origin', body: form });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body;
}

function fillSchedule(d) {
  const s = (d && d.settings) || {};
  Object.assign(schedule, { enabled: s.enabled === true, hours: Number(s.hours) || 24, keep: Number(s.keep) || 7, folder: s.folder || '' });
}
async function refresh() {
  data.value = await api('/api/system/backups');
}
async function load() {
  loadError.value = '';
  try {
    await sessionReady();
    if (!can('manageBackups')) return;
    await refresh();
    fillSchedule(data.value);
  } catch (e) {
    loadError.value = e.message;
  } finally {
    loaded.value = true;
  }
}
onMounted(load);

const settings = computed(() => (data.value && data.value.settings) || {});
const intervals = computed(() => ((data.value && data.value.intervals) || [6, 12, 24, 168]).map(h => ({ value: Number(h), title: Number(h) === 168 ? 'Every week' : `Every ${h} hours` })));
const nextDue = computed(() => (settings.value.enabled && settings.value.lastAt ? dateTimeText(Date.parse(settings.value.lastAt) + settings.value.hours * 3600 * 1000) : ''));
const backups = computed(() => (data.value && data.value.backups) || []);

// ── Restore ──
const restoreMode = ref('databaseOnly');
const restoreFile = ref(null);
const restoreInput = ref(null);
const restoring = ref(null); // { name, file? }
const restoreBusy = ref(false);
const restoreWhat = computed(() => (restoreMode.value === 'databaseAndStore'
  ? "This will overwrite your current database and thumbnails, and roll back the model info files in the store. Models added after this backup are moved into the store's .restored-away folder."
  : 'This will overwrite your current database and thumbnails. The model info files in the store are not changed.'));
function pickRestore(event) {
  const file = event.target.files && event.target.files[0];
  event.target.value = '';
  if (file) restoring.value = { name: file.name, file };
}
async function doRestore() {
  restoreBusy.value = true;
  try {
    let res;
    if (restoring.value.file) {
      const form = new FormData();
      form.append('mode', restoreMode.value);
      form.append('backup', restoring.value.file);
      res = await upload('/api/system/restore', form);
    } else {
      res = await api(`/api/system/backups/${encodeURIComponent(restoring.value.name)}/restore`, { method: 'POST', body: JSON.stringify({ mode: restoreMode.value }) });
    }
    restoring.value = null;
    notify(res.message || 'Backup restored. Reloading…');
    setTimeout(() => window.location.reload(), res.store ? 4000 : 1500);
  } catch (e) {
    notify(e.message || 'Failed to restore the backup', 'error');
  } finally {
    restoreBusy.value = false;
  }
}

// ── Scheduled backups ──
const savingSchedule = ref(false);
const backingUp = ref(false);
async function saveSchedule() {
  savingSchedule.value = true;
  try {
    await api('/api/system/backups/settings', { method: 'PUT', body: JSON.stringify({ enabled: schedule.enabled, hours: Number(schedule.hours), keep: Number(schedule.keep), folder: String(schedule.folder || '').trim() }) });
    notify(schedule.enabled ? 'Backup schedule saved' : 'Backup schedule saved (scheduled backups are off)');
    await refresh();
    fillSchedule(data.value);
  } catch (e) {
    notify(e.message || 'Failed to save the backup schedule', 'error');
  } finally {
    savingSchedule.value = false;
  }
}
async function backupNow() {
  backingUp.value = true;
  try {
    const res = await api('/api/system/backups', { method: 'POST' });
    notify(res.message || 'Backup saved');
  } catch (e) {
    notify(e.message || 'The backup failed', 'error');
  } finally {
    await refresh().catch(() => {});
    backingUp.value = false;
  }
}
const deleting = ref(null);
const deleteBusy = ref(false);
async function doDelete() {
  deleteBusy.value = true;
  try {
    await api(`/api/system/backups/${encodeURIComponent(deleting.value)}`, { method: 'DELETE' });
    deleting.value = null;
    notify('Backup deleted');
    await refresh();
  } catch (e) {
    notify(e.message || 'Failed to delete the backup', 'error');
  } finally {
    deleteBusy.value = false;
  }
}

// ── Info import: shown first, then imported ──
const infoMode = ref('merge');
const infoFile = ref(null);
const infoInput = ref(null);
const infoResult = ref(null);
const infoBusy = ref(false);
async function sendInfo(apply) {
  const form = new FormData();
  form.append('mode', infoMode.value);
  form.append('apply', apply ? 'true' : 'false');
  form.append('info', infoFile.value);
  return upload('/api/system/info-import', form);
}
async function previewInfo() {
  if (!infoFile.value) return;
  infoBusy.value = true;
  infoResult.value = null;
  try {
    infoResult.value = await sendInfo(false);
  } catch (e) {
    infoFile.value = null;
    notify(e.message || 'Failed to read the info file', 'error');
  } finally {
    infoBusy.value = false;
  }
}
function pickInfo(event) {
  const file = event.target.files && event.target.files[0];
  event.target.value = '';
  if (!file) return;
  infoFile.value = file;
  previewInfo();
}
async function applyInfo() {
  infoBusy.value = true;
  try {
    infoResult.value = await sendInfo(true);
    infoFile.value = null;
    notify(infoResult.value.message || 'Info imported');
    await refresh().catch(() => {});
  } catch (e) {
    notify(e.message || 'The import failed', 'error');
  } finally {
    infoBusy.value = false;
  }
}
function cancelInfo() {
  infoFile.value = null;
  infoResult.value = null;
}
const summary = computed(() => (infoResult.value && infoResult.value.summary) || {});
const infoLists = computed(() => [
  ['Not found in this library', summary.value.notFoundNames],
  ['New categories', summary.value.newCategories],
  ['New tags', summary.value.newTags],
  ['New materials', summary.value.newMaterials],
  ['New collections', summary.value.newCollections],
  ['Category colors that change', summary.value.recoloredCategories]
].filter(([, names]) => names && names.length).map(([title, names]) => ({ title, names: names.slice(0, 30), more: Math.max(0, names.length - 30) })));

// ── Reset to stock (the Owner only) ──
const resetOpen = ref(false);
const reset = reactive({ word: '', password: '', backups: false });
const resetError = ref('');
const resetBusy = ref(false);
function openReset() {
  Object.assign(reset, { word: '', password: '', backups: false });
  resetError.value = '';
  resetOpen.value = true;
}
async function doReset() {
  resetError.value = '';
  if (reset.word.trim() !== 'RESET') return (resetError.value = 'Type RESET to confirm the reset.');
  if (!reset.password) return (resetError.value = 'Enter your password to reset LayerLoft.');
  resetBusy.value = true;
  try {
    const res = await api('/api/system/reset-to-stock', { method: 'POST', body: JSON.stringify({ confirm: 'RESET', password: reset.password, delete_backups: reset.backups }) });
    // Every login stops working with the reset, this one too: log in again on a fresh page.
    localStorage.removeItem('pv_csrf_token');
    localStorage.removeItem('pv_user');
    sessionStorage.setItem('ll_reset_notice', `${res.message || 'LayerLoft was reset to stock'}. Log in again with your Owner account.`);
    window.location.href = '/#/';
  } catch (e) {
    resetError.value = e.message || 'The reset failed';
    resetBusy.value = false;
  }
}
</script>

<template>
  <SettingsSection title="Backups" text="Your models and your database are backed up separately. The database backup holds the database, not your model files or their cover pictures, which are kept with each model in the store.">
    <v-progress-linear v-if="!loaded" indeterminate color="primary" data-test="page-loading" />
    <v-alert v-if="loaded && !can('manageBackups')" type="info" variant="tonal">Your role can't make or restore backups.</v-alert>
    <v-alert v-if="loadError" type="error" variant="tonal" data-test="backup-error">
      Couldn't read the backup settings: {{ loadError }}
      <template #append><v-btn variant="text" @click="load">Try again</v-btn></template>
    </v-alert>

    <template v-if="loaded && can('manageBackups')">
      <v-card variant="flat" class="bk__card">
        <StorageInfo />
        <h3 class="bk__heading">Back up your models</h3>
        <p class="bk__hint">Copy the store folder shown above to your backup drive. It holds every model's files, its thumbnails and a <code>meta.json</code> with its name, category and tags. If the database is ever lost, stop LayerLoft and run <code>npm run rebuild</code>: it restores the models in the database from those <code>meta.json</code> files. Collections, print history and settings are only in the database, so keep a database backup too.</p>
        <h3 class="bk__heading">Database backup</h3>
        <p class="bk__hint">Packs your database (models, collections, tags, materials, print logs and settings) into one <code>.zip</code> file. Cover pictures of models in the store are kept with the model in the store folder, so back up the store for those. Pictures still in the data folder's <code>uploads</code> (covers of models that aren't in the store, such as a model saved without files) are included. It doesn't hold model files or your sorting rules (<code>sorting-rules.json</code> in the data folder).</p>
        <v-btn variant="tonal" href="/api/system/backup" download :prepend-icon="mdiDownload" class="bk__btn" data-test="backup-download">Download backup (.zip)</v-btn>
      </v-card>

      <v-card variant="flat" class="bk__card">
        <h3 class="bk__heading">Restore the database</h3>
        <p class="bk__hint">Upload a backup <code>.zip</code>. This replaces your current database, and puts back any pictures from the backup's <code>uploads</code>. Model files and cover pictures in the store are never changed. A <code>.bak</code> copy of the database is saved first, to fall back on.</p>
        <v-radio-group v-model="restoreMode" hide-details data-test="backup-restore-mode">
          <v-radio value="databaseOnly" data-test="backup-mode-database">
            <template #label><span><strong>Database only.</strong> The store's model info files (<code>meta.json</code>) keep today's names, categories and tags, so <code>npm run rebuild</code> can bring back models and changes made after the backup.</span></template>
          </v-radio>
          <v-radio value="databaseAndStore" data-test="backup-mode-store">
            <template #label><span><strong>Database and store info.</strong> Also rolls each model's <code>meta.json</code> back to match the backup. Models added after the backup are moved into the store's <code>.restored-away</code> folder, with copies of the replaced <code>meta.json</code> files, so nothing is deleted.</span></template>
          </v-radio>
        </v-radio-group>
        <input ref="restoreInput" type="file" accept=".zip" class="bk__file" data-test="backup-restore-file" @change="pickRestore">
        <v-btn color="warning" variant="tonal" :prepend-icon="mdiUpload" class="bk__btn" data-test="backup-restore" @click="restoreInput.click()">Restore from a backup (.zip)</v-btn>
      </v-card>

      <v-card variant="flat" class="bk__card" data-test="backup-schedule">
        <h3 class="bk__heading">Scheduled backups</h3>
        <p class="bk__hint">LayerLoft can save a database backup by itself, with a readable copy of your organizing info (<code>-info.json</code>) beside each one. It keeps the newest ones and deletes only its own older scheduled backups; other files in the folder are never touched. Model files are not in these backups: keep copying the store folder to another drive.</p>
        <v-switch v-model="schedule.enabled" color="primary" inset hide-details data-test="backup-schedule-enabled">
          <template #label><span class="bk__switch"><strong>Save backups on a schedule</strong><span class="bk__hint">Off until you turn it on.</span></span></template>
        </v-switch>
        <div class="bk__row">
          <v-select v-model="schedule.hours" :items="intervals" label="How often" data-test="backup-hours" />
          <v-text-field v-model="schedule.keep" type="number" min="1" :max="(data && data.maxKeep) || 365" label="Backups to keep" data-test="backup-keep" />
        </div>
        <v-text-field v-model="schedule.folder" label="Backups folder" :placeholder="settings.defaultFolder || ''" :hint="`A full path. Empty uses ${settings.defaultFolder || 'the default folder'}. A folder on another drive also keeps the backups if this one fails. In use now: ${settings.folderInUse || ''}`" persistent-hint data-test="backup-folder" />
        <p class="bk__hint" data-test="backup-status">
          <template v-if="settings.lastAt">Last backup: <strong>{{ dateTimeText(settings.lastAt) }}</strong><template v-if="settings.lastFile"> (<code>{{ settings.lastFile }}</code>)</template>.</template>
          <template v-else>No backup saved yet.</template>
          <template v-if="nextDue"> Next one due: {{ nextDue }}.</template>
          <template v-else-if="settings.enabled"> The first one is saved within a few minutes.</template>
        </p>
        <v-alert v-if="settings.lastError" type="error" variant="tonal" data-test="backup-last-error">The last backup failed<template v-if="settings.lastErrorAt"> ({{ dateTimeText(settings.lastErrorAt) }})</template>: {{ settings.lastError }}</v-alert>
        <div class="bk__buttons">
          <v-btn color="primary" :loading="savingSchedule" class="bk__btn" data-test="backup-schedule-save" @click="saveSchedule">Save schedule</v-btn>
          <v-btn variant="tonal" :loading="backingUp" class="bk__btn" data-test="backup-now" @click="backupNow">Back up now</v-btn>
        </div>

        <p v-if="!backups.length" class="bk__hint" data-test="backup-none">No saved backups in the backups folder yet.</p>
        <v-list v-else class="bk__list" lines="two" data-test="backup-list">
          <v-list-item v-for="b in backups" :key="b.name" class="bk__item" :data-backup="b.name">
            <v-list-item-title>{{ b.createdAt ? dateTimeText(b.createdAt) : b.name }}</v-list-item-title>
            <v-list-item-subtitle><code>{{ b.name }}</code> · {{ b.kind === 'before-import' ? 'Before an info import' : 'Backup' }} · {{ sizeText(b.size || 0) }}</v-list-item-subtitle>
            <div class="bk__actions">
              <v-btn variant="text" size="small" :href="`/api/system/backups/${encodeURIComponent(b.name)}`" download>Download</v-btn>
              <v-btn v-if="b.infoFile" variant="text" size="small" :href="`/api/system/backups/${encodeURIComponent(b.infoFile)}`" download>Info</v-btn>
              <v-btn variant="text" size="small" color="warning" data-test="backup-item-restore" @click="restoring = { name: b.name }">Restore</v-btn>
              <v-btn variant="text" size="small" color="error" data-test="backup-item-delete" @click="deleting = b.name">Delete</v-btn>
            </div>
          </v-list-item>
        </v-list>
        <p v-if="backups.length" class="bk__hint">Restore uses the choice under Restore the database above (database only, or database and store info).</p>
      </v-card>

      <v-card variant="flat" class="bk__card" data-test="backup-info">
        <h3 class="bk__heading">Organizing info</h3>
        <p class="bk__hint">Your categories, tags, materials, collections (with smart collection rules) and each model's category, tags, collections, description, print tips, creator, license, source link, custom fields and print history, as a readable <code>.json</code> file. Use it to move your organizing to a new install or to undo a mistake. It holds no model files, and an import never changes, moves or deletes them.</p>
        <p class="bk__hint">Export downloads the info of the whole library. Models are matched by their main file, so the info finds them again on another install with the same models.</p>
        <v-btn variant="tonal" href="/api/system/info-export" download :prepend-icon="mdiDownload" class="bk__btn" data-test="backup-info-export">Export info (.json)</v-btn>
        <p class="bk__hint">Import shows what it would change before anything is changed, and saves a backup of the database in the backups folder before it imports.</p>
        <v-radio-group v-model="infoMode" hide-details data-test="backup-info-mode" @update:model-value="previewInfo">
          <v-radio value="merge" data-test="backup-info-merge">
            <template #label><span><strong>Merge.</strong> Adds what the file has: tags, collections, custom fields and prints are added, and a field is filled in only where it is empty now.</span></template>
          </v-radio>
          <v-radio value="replace" data-test="backup-info-replace">
            <template #label><span><strong>Replace.</strong> The models in the file take its info: category, tags, collections, text and custom fields are set to what the file says. Prints are only added. Models that aren't in the file stay as they are.</span></template>
          </v-radio>
        </v-radio-group>
        <input ref="infoInput" type="file" accept=".json,application/json" class="bk__file" data-test="backup-info-file" @change="pickInfo">
        <v-btn variant="tonal" :loading="infoBusy && !infoResult" :prepend-icon="mdiUpload" class="bk__btn" data-test="backup-info-choose" @click="infoInput.click()">Choose an info file (.json)</v-btn>
        <div v-if="infoResult" class="bk__summary" data-test="backup-info-summary">
          <strong>{{ infoResult.applied ? (infoResult.message || 'Imported') : `This import would change: ${infoResult.message || ''}` }}</strong>
          <span>{{ Number(summary.willChange) || 0 }} of {{ Number(summary.matched) || 0 }} matched {{ Number(summary.matched) === 1 ? 'model' : 'models' }} {{ infoResult.applied ? 'changed' : 'would change' }} ({{ infoResult.mode === 'replace' ? 'replace' : 'merge' }}).</span>
          <span v-for="l in infoLists" :key="l.title"><span class="bk__hint">{{ l.title }}:</span> <template v-for="(n, i) in l.names" :key="i"><code>{{ n }}</code>{{ i < l.names.length - 1 ? ', ' : '' }}</template><template v-if="l.more"> and {{ l.more }} more</template></span>
          <v-alert v-for="(w, i) in (summary.warnings || [])" :key="i" type="warning" variant="tonal" density="compact">{{ w }}</v-alert>
          <span v-if="infoResult.applied && infoResult.backup">The database as it was before is saved as <code>{{ infoResult.backup }}</code>.</span>
          <div v-if="!infoResult.applied" class="bk__buttons">
            <v-btn color="primary" :loading="infoBusy" class="bk__btn" data-test="backup-info-apply" @click="applyInfo">Import</v-btn>
            <v-btn variant="text" class="bk__btn" @click="cancelInfo">Cancel</v-btn>
          </div>
        </div>
      </v-card>

      <v-card v-if="owner" variant="flat" class="bk__card bk__danger" data-test="backup-reset">
        <h3 class="bk__heading">Reset LayerLoft to stock</h3>
        <p class="bk__hint">Removes every model from the store and everything in the database except your Owner account, so LayerLoft is like a new install. Your own folders, such as the ones you imported from, are never touched. This can't be undone, so make a backup first if you may want anything back. Only you, the Owner, can see this.</p>
        <v-btn color="error" variant="flat" class="bk__btn" data-test="backup-reset-open" @click="openReset">Reset LayerLoft…</v-btn>
      </v-card>
    </template>

    <ModelDialog :model-value="Boolean(restoring)" title="Restore a backup" @update:model-value="!$event && (restoring = null)">
      <p v-if="restoring">Restore <strong>{{ restoring.name }}</strong>? {{ restoreWhat }}</p>
      <template #actions>
        <v-btn variant="text" @click="restoring = null">Cancel</v-btn>
        <v-btn color="warning" variant="flat" :loading="restoreBusy" data-test="backup-restore-confirm" @click="doRestore">Restore</v-btn>
      </template>
    </ModelDialog>
    <ModelDialog :model-value="Boolean(deleting)" title="Delete a saved backup" @update:model-value="!$event && (deleting = null)">
      <p>Delete the saved backup <strong>{{ deleting }}</strong>? Its info file is deleted with it.</p>
      <template #actions>
        <v-btn variant="text" @click="deleting = null">Cancel</v-btn>
        <v-btn color="error" variant="flat" :loading="deleteBusy" data-test="backup-delete-confirm" @click="doDelete">Delete backup</v-btn>
      </template>
    </ModelDialog>
    <ModelDialog v-model="resetOpen" title="Reset LayerLoft to stock">
      <p>This takes LayerLoft back to a new install. <strong>It can't be undone.</strong></p>
      <strong>Removed:</strong>
      <ul class="bk__ul">
        <li>Every model in the store, with its files, thumbnails and info files</li>
        <li>Everything in the database: other accounts, categories, tags, materials you added, collections, print history, logs and settings (printers, AI keys, mail, sign-in)</li>
        <li>Pictures in the data folder's uploads, and the Thingiverse settings</li>
      </ul>
      <strong>Kept:</strong>
      <ul class="bk__ul">
        <li>Your Owner account, with its user name and password. You log in again after the reset.</li>
        <li>Your own folders: the folders you imported from are never changed or deleted</li>
        <li>Your sorting rules (<code>sorting-rules.json</code>)</li>
        <li>LayerLoft's saved backups, unless you tick the box below</li>
      </ul>
      <v-checkbox v-model="reset.backups" hide-details data-test="reset-delete-backups">
        <template #label><span><strong>Also delete LayerLoft's own backups</strong> (the saved backups and the database's safety copies), so nothing of the old library is left. Other files in the backups folder are not touched.</span></template>
      </v-checkbox>
      <v-text-field v-model="reset.word" label="Type RESET to confirm" autocomplete="off" data-test="reset-word" />
      <v-text-field v-model="reset.password" type="password" label="Your password" autocomplete="current-password" data-test="reset-password" />
      <v-alert v-if="resetError" type="error" variant="tonal" data-test="reset-error">{{ resetError }}</v-alert>
      <template #actions>
        <v-btn variant="text" @click="resetOpen = false">Cancel</v-btn>
        <v-btn color="error" variant="flat" :loading="resetBusy" data-test="reset-confirm" @click="doReset">Reset LayerLoft</v-btn>
      </template>
    </ModelDialog>
  </SettingsSection>
</template>

<style scoped>
.bk__card {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-3);
  padding: var(--ll-space-4);
  background: rgb(var(--v-theme-surface));
  border-radius: var(--ll-radius-lg);
}
.bk__danger {
  border: 1px solid rgb(var(--v-theme-error));
}
.bk__heading {
  margin: 0;
  font-size: var(--ll-text-lg);
  font-weight: 600;
}
.bk__hint {
  margin: 0;
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.bk__btn {
  align-self: flex-start;
  min-height: var(--ll-touch-target);
}
.bk__file {
  display: none;
}
.bk__switch {
  display: flex;
  flex-direction: column;
  padding: var(--ll-space-1) 0;
}
.bk__row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(200px, 100%), 1fr));
  column-gap: var(--ll-space-3);
}
.bk__buttons {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ll-space-2);
}
.bk__list {
  background: transparent;
  padding: 0;
}
.bk__item {
  border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.bk__item :deep(.v-list-item-subtitle) {
  overflow-wrap: anywhere;
  white-space: normal;
}
.bk__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ll-space-1);
  margin-top: var(--ll-space-1);
}
.bk__summary {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
  padding: var(--ll-space-3);
  border-radius: var(--ll-radius-md);
  background: rgb(var(--v-theme-surface-variant));
  overflow-wrap: anywhere;
}
.bk__ul {
  margin: 0;
  padding-left: var(--ll-space-5);
}
@media (max-width: 599px) {
  .bk__card {
    padding: var(--ll-space-3);
  }
}
</style>
