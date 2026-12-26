<!--
  A model's files and documents. Each can be downloaded and, for whoever may change
  the model, deleted. A 3D or G-code file can be shown in the viewer; a 3D file or a
  picture can be made the model's preview or cover; a 3D file can be opened in a
  slicer (your own slicer first, picked in today's Settings > Account).
-->
<script setup>
import { computed, ref } from 'vue';
import { mdiFileDocumentOutline, mdiDownload, mdiDeleteOutline, mdiEyeOutline, mdiOpenInNew, mdiUpload, mdiChevronDown, mdiFolderOutline } from '@mdi/js';
import { api } from '../../../api.js';
import { notify } from '../../../notice.js';
import { session } from '../../../session.js';
import { dateText, sizeText } from '../../../format.js';
import { canView } from '../../../viewer/fileTypes.js';
import InfoPanel from './InfoPanel.vue';

const props = defineProps({ model: { type: Object, required: true }, canEdit: { type: Boolean, default: false }, shownId: { type: [Number, String], default: null } });
const emit = defineEmits(['show', 'delete', 'upload', 'changed']);
const tab = ref('files');

const files = computed(() => (props.model.files || []).filter(f => f.file_type !== 'document'));
const docs = computed(() => (props.model.files || []).filter(f => f.file_type === 'document'));
const isPreview = f => Boolean(f.is_preview || f.id === props.model.preview_file_id);
const isGcode = f => f.file_type === 'gcode';
const canSlice = f => canView(f) && !['gltf', 'glb', 'ply'].includes(f.file_type);
const name = f => f.original_name || f.filename;

/** The slicers a 3D file can be opened in, with your own first. */
function slicers(f) {
  const file = encodeURI(`${window.location.origin}/api/files/${Number(f.id)}/download/model.${f.file_type}`);
  const list = {
    orcaslicer: { name: 'OrcaSlicer', url: `orcaslicer://open?file=${file}` },
    elegooslicer: { name: 'Elegoo Slicer', url: `elegooslicer://open?file=${file}` },
    crealityprint: { name: 'Creality Print', url: `crealityprintlink://open?file=${file}` },
    cura: { name: 'UltiMaker Cura', url: `cura://open?file=${file}` },
    bambustudio: { name: 'Bambu Studio', url: `bambustudio://open?file=${encodeURI(`${window.location.origin}/api/files/${Number(f.id)}/3mf/model.3mf`)}` }
  };
  const pref = session.user && session.user.preferred_slicer;
  return Object.entries(list).sort(([a], [b]) => (a === pref ? -1 : b === pref ? 1 : 0)).map(([id, s]) => ({ id, ...s, preferred: id === pref }));
}

async function makePreview(f) {
  try {
    await api(`/api/models/${Number(props.model.id)}/preview-file`, { method: 'PUT', body: JSON.stringify({ file_id: f.id }) });
    notify(f.file_type === 'image' ? 'This picture is the cover now' : 'This file is the 3D preview now');
    emit('changed');
  } catch (e) {
    notify(e.message, 'error');
  }
}
</script>

<template>
  <InfoPanel title="Files" :icon="mdiFolderOutline" flush data-test="model-files">
    <template v-if="props.canEdit" #actions>
      <v-btn color="primary" variant="flat" size="small" :prepend-icon="mdiUpload" data-test="upload-files" @click="emit('upload')">Upload</v-btn>
    </template>
    <v-tabs v-model="tab" density="compact" class="files__tabs">
      <v-tab value="files" data-test="files-tab">Files ({{ files.length }})</v-tab>
      <v-tab v-if="docs.length" value="docs" data-test="docs-tab">Documentation ({{ docs.length }})</v-tab>
    </v-tabs>

    <div v-if="tab === 'files'">
      <p v-if="!files.length" class="files__none">No files yet. Upload STL, G-code or 3MF files.</p>
      <div v-for="f in files" :key="f.id" class="file" :class="{ 'file--shown': f.id === props.shownId }" :data-test="`model-file-${f.id}`">
        <div class="file__top">
          <span class="file__type">{{ String(f.file_type || '').toUpperCase() }}</span>
          <div class="file__info">
            <div class="file__name">{{ name(f) }}<v-chip v-if="isPreview(f)" size="x-small" color="primary" variant="tonal" class="file__badge">{{ f.file_type === 'image' ? 'Cover picture' : '3D preview' }}</v-chip></div>
            <div class="file__meta">{{ sizeText(f.file_size) }} · {{ dateText(f.uploaded_at) }} · {{ f.uploader_name || 'System' }}</div>
          </div>
          <div class="file__quick">
            <v-btn v-if="(canView(f) || isGcode(f)) && f.id !== props.shownId" icon variant="text" size="small" :aria-label="`Show ${name(f)}`" :data-test="`model-file-show-${f.id}`" @click="emit('show', f)"><v-icon :icon="mdiEyeOutline" /></v-btn>
            <v-btn icon variant="text" size="small" :href="`/api/files/${Number(f.id)}/download`" :aria-label="`Download ${name(f)}`"><v-icon :icon="mdiDownload" /></v-btn>
            <v-btn v-if="props.canEdit" icon variant="text" size="small" :aria-label="`Delete ${name(f)}`" :data-test="`model-file-delete-${f.id}`" @click="emit('delete', f)"><v-icon :icon="mdiDeleteOutline" /></v-btn>
          </div>
        </div>
        <div v-if="(props.canEdit && !isPreview(f) && (canView(f) || f.file_type === 'image')) || canSlice(f)" class="file__bar">
          <v-btn v-if="props.canEdit && !isPreview(f) && (canView(f) || f.file_type === 'image')" variant="text" size="x-small" :data-test="`model-file-preview-${f.id}`" @click="makePreview(f)">{{ f.file_type === 'image' ? 'Make it the cover' : 'Make it the 3D preview' }}</v-btn>
          <v-menu v-if="canSlice(f)">
            <template #activator="{ props: menu }">
              <v-btn v-bind="menu" variant="text" size="x-small" :append-icon="mdiChevronDown" :data-test="`model-file-slicer-${f.id}`">{{ slicers(f)[0].preferred ? `Open in ${slicers(f)[0].name}` : 'Open in a slicer' }}</v-btn>
            </template>
            <v-list density="compact">
              <v-list-item v-for="s in slicers(f)" :key="s.id" :href="s.url" :title="s.name" :append-icon="mdiOpenInNew" />
            </v-list>
          </v-menu>
        </div>
      </div>
    </div>

    <div v-else>
      <div v-for="f in docs" :key="f.id" class="file" :data-test="`model-doc-${f.id}`">
        <div class="file__top">
          <v-icon :icon="mdiFileDocumentOutline" class="file__doc-icon" />
          <div class="file__info">
            <div class="file__name">{{ name(f) }}</div>
            <div class="file__meta">{{ sizeText(f.file_size) }} · {{ dateText(f.uploaded_at) }} · {{ f.uploader_name || 'System' }}</div>
          </div>
          <div class="file__quick">
            <v-btn icon variant="text" size="small" :href="`/api/files/${Number(f.id)}/download`" target="_blank" :aria-label="`Open ${name(f)}`"><v-icon :icon="mdiOpenInNew" /></v-btn>
            <v-btn v-if="props.canEdit" icon variant="text" size="small" :aria-label="`Delete ${name(f)}`" @click="emit('delete', f)"><v-icon :icon="mdiDeleteOutline" /></v-btn>
          </div>
        </div>
      </div>
    </div>
  </InfoPanel>
</template>

<style scoped>
.files__tabs {
  padding: 0 var(--ll-space-2);
}
.files__none {
  margin: 0;
  padding: var(--ll-space-3) var(--ll-space-4);
  color: rgb(var(--v-theme-on-surface-variant));
}
.file {
  padding: var(--ll-space-2) var(--ll-space-4);
  border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.file--shown {
  background: rgba(var(--v-theme-primary), 0.08);
}
.file__top {
  display: flex;
  align-items: center;
  gap: var(--ll-space-2);
}
.file__type {
  flex: none;
  min-width: 44px;
  padding: 2px 6px;
  border-radius: var(--ll-radius-sm);
  font-size: var(--ll-text-xs);
  font-weight: 700;
  text-align: center;
  background: rgb(var(--v-theme-surface-variant));
}
.file__doc-icon {
  flex: none;
}
.file__info {
  flex: 1;
  min-width: 0;
}
.file__name {
  overflow-wrap: anywhere;
}
.file__badge {
  margin-left: var(--ll-space-2);
}
.file__meta {
  font-size: var(--ll-text-xs);
  color: rgb(var(--v-theme-on-surface-variant));
}
.file__quick {
  display: flex;
  flex: none;
}
.file__bar {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ll-space-1);
  margin-top: var(--ll-space-1);
  padding-left: 52px;
}
@media (max-width: 599px) {
  .file__bar {
    padding-left: 0;
  }
}
</style>
