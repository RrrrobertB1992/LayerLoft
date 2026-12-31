<!-- Where LayerLoft's store and data folder are and how big they are (System and storage, Backups), as today's. -->
<script setup>
import { onMounted, ref } from 'vue';
import { api } from '../../api.js';
import { sizeText } from '../../format.js';

const storage = ref(null);
const error = ref('');
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
onMounted(() => {
  api('/api/system/storage').then(s => { storage.value = s; }).catch(e => { error.value = e.message || 'unknown error'; });
});
</script>

<template>
  <div class="storage" data-test="storage-info">
    <p v-if="error" class="storage__hint">Could not read the store: {{ error }}</p>
    <p v-else-if="!storage" class="storage__hint">Reading the store…</p>
    <dl v-else class="storage__rows">
      <dt>Store folder</dt><dd><code>{{ storage.store_path }}</code></dd>
      <dt>Store size</dt><dd>{{ sizeText((storage.store || {}).bytes || 0) }} in {{ plural((storage.store || {}).files || 0, 'file', 'files') }}, {{ plural((storage.store || {}).models || 0, 'model', 'models') }}</dd>
      <dt>Data folder</dt><dd><code>{{ storage.data_dir }}</code> (database {{ sizeText(storage.database_bytes || 0) }})</dd>
      <template v-if="storage.old_library_path"><dt>Old library folder</dt><dd><code>{{ storage.old_library_path }}</code> (only read, for Copy into the store; never changed)</dd></template>
    </dl>
    <p class="storage__hint">LayerLoft manages the store folder itself. Don't add, rename or change files in it by hand; use Upload or Import Folder. Set <code>STORE_PATH</code> or <code>DATA_DIR</code> before starting LayerLoft to keep the store somewhere else.</p>
  </div>
</template>

<style scoped>
.storage {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
  padding: var(--ll-space-3);
  border-radius: var(--ll-radius-md);
  background: rgb(var(--v-theme-surface-variant));
}
.storage__hint {
  margin: 0;
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.storage__rows {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: var(--ll-space-1) var(--ll-space-3);
  margin: 0;
  font-size: var(--ll-text-sm);
}
.storage__rows dt {
  color: rgb(var(--v-theme-on-surface-variant));
}
.storage__rows dd {
  margin: 0;
  overflow-wrap: anywhere;
}
@media (max-width: 599px) {
  .storage__rows {
    grid-template-columns: minmax(0, 1fr);
  }
  .storage__rows dd {
    margin-bottom: var(--ll-space-2);
  }
}
</style>
