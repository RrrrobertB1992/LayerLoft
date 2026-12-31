<!--
  Settings, Storage and data, Maintenance and logs (issue #67), as today's Maintenance &
  Logs tab: finding duplicate files by their SHA-256 checksum and models with no cover
  picture (for those who may organize the library), and the system event logs with
  Clear logs (for those who may read the logs).
-->
<script setup>
import { onMounted, ref } from 'vue';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import { can, sessionReady } from '../../session.js';
import { sizeText, dateTimeText } from '../../format.js';
import SettingsSection from '../../components/SettingsSection.vue';
import ModelDialog from '../../components/model/ModelDialog.vue';

const ready = ref(false);
const logs = ref([]);
const logsError = ref('');
const logsLoaded = ref(false);

async function loadLogs() {
  logsError.value = '';
  try {
    const list = await api('/api/system/logs');
    logs.value = Array.isArray(list) ? list : [];
  } catch (e) {
    logsError.value = e.message;
  } finally {
    logsLoaded.value = true;
  }
}
onMounted(async () => {
  await sessionReady();
  ready.value = true;
  if (can('viewLogs')) loadLogs();
});

// ── Duplicates ──
const scanning = ref(false);
const dupes = ref(null);
const dupesError = ref('');
async function scan() {
  scanning.value = true;
  dupes.value = null;
  dupesError.value = '';
  try {
    dupes.value = await api('/api/system/duplicates');
  } catch (e) {
    dupesError.value = e.message || 'Failed to scan for duplicates';
  } finally {
    scanning.value = false;
  }
}

// ── Models with no cover picture ──
const thumbs = ref(false);
async function scanThumbnails() {
  thumbs.value = true;
  try {
    const res = await api('/api/models?limit=500');
    const missing = ((res && res.models) || []).filter(m => !m.thumbnail && m.stl_file);
    notify(missing.length
      ? `${missing.length} ${missing.length === 1 ? 'model has' : 'models have'} no cover picture. Each gets one drawn from its 3D file when its card or page is opened.`
      : 'All 3D models already have a cover picture.', missing.length ? 'info' : 'success');
  } catch (e) {
    notify(e.message || 'Failed to read the models', 'error');
  } finally {
    thumbs.value = false;
  }
}

// ── Clear logs ──
const clearOpen = ref(false);
const clearing = ref(false);
async function clearLogs() {
  clearing.value = true;
  try {
    await api('/api/system/logs', { method: 'DELETE' });
    clearOpen.value = false;
    notify('Logs cleared');
    await loadLogs();
  } catch (e) {
    notify(e.message, 'error');
  } finally {
    clearing.value = false;
  }
}
</script>

<template>
  <SettingsSection title="Maintenance and logs" text="Find duplicate files and models without a cover picture, and read what LayerLoft has logged.">
    <v-progress-linear v-if="!ready" indeterminate color="primary" data-test="page-loading" />
    <v-alert v-if="ready && !can('organizeLibrary') && !can('viewLogs')" type="info" variant="tonal">Your role can't open this.</v-alert>

    <template v-if="ready && can('organizeLibrary')">
      <v-card variant="flat" class="mt__card">
        <h3 class="mt__heading">Duplicate files</h3>
        <p class="mt__hint">Works out a SHA-256 checksum of every 3D file (STL, 3MF, STEP and OBJ) in the library, to find identical files kept in different models.</p>
        <v-btn color="primary" :loading="scanning" class="mt__btn" data-test="mt-duplicates" @click="scan">Scan for duplicate files</v-btn>
        <div aria-live="polite" data-test="mt-duplicates-result">
          <p v-if="scanning" class="mt__hint">Scanning the library… This can take a while.</p>
          <v-alert v-else-if="dupesError" type="error" variant="tonal">{{ dupesError }}</v-alert>
          <p v-else-if="dupes && !(dupes.groups || []).length" class="mt__ok">No duplicate 3D files in the library.</p>
          <template v-else-if="dupes">
            <p class="mt__summary">Found {{ dupes.duplicatesCount }} {{ dupes.duplicatesCount === 1 ? 'group' : 'groups' }} of identical files:</p>
            <div v-for="g in dupes.groups" :key="g.hash" class="mt__group" data-test="mt-duplicate-group">
              <span class="mt__hint">SHA-256 <code>{{ g.hash.substring(0, 16) }}…</code> ({{ sizeText(g.size) }})</span>
              <ul class="mt__list">
                <li v-for="(f, i) in g.files" :key="i"><strong>{{ f.original_name }}</strong> in <RouterLink :to="`/models/${Number(f.model_id)}`">{{ f.model_name || `Model ${f.model_id}` }}</RouterLink></li>
              </ul>
            </div>
          </template>
        </div>
      </v-card>

      <v-card variant="flat" class="mt__card">
        <h3 class="mt__heading">Models with no cover picture</h3>
        <p class="mt__hint">Counts the models with an STL or 3MF file and no cover picture yet. Each gets one drawn from its 3D file when its card or page is opened.</p>
        <v-btn variant="tonal" :loading="thumbs" class="mt__btn" data-test="mt-thumbnails" @click="scanThumbnails">Look for missing cover pictures</v-btn>
      </v-card>
    </template>

    <v-card v-if="ready && can('viewLogs')" variant="flat" class="mt__card" data-test="mt-logs">
      <div class="mt__head">
        <h3 class="mt__heading">System event logs</h3>
        <v-btn variant="text" color="error" :disabled="!logs.length" data-test="mt-clear-logs" @click="clearOpen = true">Clear logs</v-btn>
      </div>
      <v-alert v-if="logsError" type="error" variant="tonal">
        The logs couldn't load: {{ logsError }}
        <template #append><v-btn variant="text" @click="loadLogs">Try again</v-btn></template>
      </v-alert>
      <p v-else-if="logsLoaded && !logs.length" class="mt__hint" data-test="mt-no-logs">No logs yet.</p>
      <div v-else class="mt__logs" data-test="mt-log-list">
        <div v-for="(l, i) in logs" :key="i" class="mt__log" :class="{ 'mt__log--warning': l.level === 'warning', 'mt__log--error': l.level === 'error' }" data-test="mt-log">
          <span class="mt__log-time">{{ dateTimeText(l.created_at) }}</span>
          <span class="mt__log-level">{{ String(l.level).toUpperCase() }}</span>
          <span class="mt__log-text">{{ l.message }}</span>
        </div>
      </div>
    </v-card>

    <ModelDialog v-model="clearOpen" title="Clear the logs">
      <p>Clear all the system logs?</p>
      <template #actions>
        <v-btn variant="text" @click="clearOpen = false">Cancel</v-btn>
        <v-btn color="error" variant="flat" :loading="clearing" data-test="mt-clear-confirm" @click="clearLogs">Clear logs</v-btn>
      </template>
    </ModelDialog>
  </SettingsSection>
</template>

<style scoped>
.mt__card {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-3);
  padding: var(--ll-space-4);
  background: rgb(var(--v-theme-surface));
  border-radius: var(--ll-radius-lg);
}
.mt__heading {
  margin: 0;
  font-size: var(--ll-text-lg);
  font-weight: 600;
}
.mt__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--ll-space-2);
}
.mt__hint {
  margin: 0;
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.mt__ok {
  margin: 0;
  color: rgb(var(--v-theme-success));
}
.mt__summary {
  margin: 0 0 var(--ll-space-2);
}
.mt__btn {
  align-self: flex-start;
  min-height: var(--ll-touch-target);
}
.mt__group {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-1);
  padding: var(--ll-space-2) 0;
  border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.mt__list {
  margin: 0;
  padding-left: var(--ll-space-5);
  overflow-wrap: anywhere;
}
.mt__list a {
  color: rgb(var(--v-theme-primary));
}
.mt__logs {
  max-height: 400px;
  overflow-y: auto;
  font-family: monospace;
  font-size: var(--ll-text-xs);
  border-radius: var(--ll-radius-md);
  background: rgb(var(--v-theme-surface-variant));
}
.mt__log {
  display: grid;
  grid-template-columns: max-content 70px minmax(0, 1fr);
  gap: var(--ll-space-3);
  padding: var(--ll-space-2) var(--ll-space-3);
  border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.mt__log--warning {
  background: rgba(var(--v-theme-warning), 0.08);
}
.mt__log--error {
  background: rgba(var(--v-theme-error), 0.08);
}
.mt__log-time {
  color: rgb(var(--v-theme-on-surface-variant));
}
.mt__log-level {
  font-weight: 700;
  color: rgb(var(--v-theme-primary));
}
.mt__log--warning .mt__log-level {
  color: rgb(var(--v-theme-warning));
}
.mt__log--error .mt__log-level {
  color: rgb(var(--v-theme-error));
}
.mt__log-text {
  overflow-wrap: anywhere;
}
@media (max-width: 599px) {
  .mt__card {
    padding: var(--ll-space-3);
  }
  .mt__log {
    grid-template-columns: minmax(0, 1fr) max-content;
    gap: var(--ll-space-1) var(--ll-space-2);
  }
  .mt__log-text {
    grid-column: 1 / -1;
  }
}
</style>
