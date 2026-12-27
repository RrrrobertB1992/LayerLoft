<!--
  A file opened from the Folders view, as today's: the file in the 3D viewer (or its
  G-code preview, or the picture), what the slicer wrote in it (print time, filament,
  temperatures, layer height and the rest), its size and folder, and Download. The
  viewer has its own full screen button.
-->
<script setup>
import { computed, defineAsyncComponent } from 'vue';
import { mdiDownload, mdiFolderOutline } from '@mdi/js';
import { sizeText } from '../../format.js';
import { canView } from '../../viewer/fileTypes.js';
import ModelDialog from '../model/ModelDialog.vue';

const ModelViewer = defineAsyncComponent(() => import('../viewer/ModelViewer.vue'));
const GcodeViewer = defineAsyncComponent(() => import('../viewer/GcodeViewer.vue'));

const props = defineProps({ modelValue: Boolean, file: { type: Object, default: null } });
const emit = defineEmits(['update:modelValue']);

const safe = u => (typeof u === 'string' && u.startsWith('/') && !u.startsWith('//') ? u : null);
// The viewers take a file as the model's page gives it.
const asFile = computed(() => {
  const f = props.file || {};
  return { id: f.id || f.url, url: safe(f.url), file_type: f.type, original_name: f.name, filename: f.name, gltf_files: f.gltfFiles || [], mtl_files: f.mtlFiles || [] };
});
const is3D = computed(() => Boolean(asFile.value.url) && canView(asFile.value));
const isGcode = computed(() => Boolean(asFile.value.url) && props.file && props.file.type === 'gcode');
const isImage = computed(() => Boolean(asFile.value.url) && props.file && props.file.type === 'image');
const facts = computed(() => {
  const m = (props.file && props.file.metadata) || {};
  return [
    ['Print time', m.printTime], ['Filament', m.filamentType], ['Nozzle', m.tempNozzle && `${m.tempNozzle}°C`],
    ['Bed', m.tempBed && `${m.tempBed}°C`], ['Layer height', m.layerHeight && `${m.layerHeight} mm`], ['Infill', m.fillDensity],
    ['Slicer', m.slicer], ['Printer', m.printerModel], ['Filament used', m.filamentWeight && `${m.filamentWeight} g`]
  ].filter(([, v]) => v);
});
const download = computed(() => (props.file && props.file.id ? `/api/files/${Number(props.file.id)}/download` : asFile.value.url));
</script>

<template>
  <ModelDialog :model-value="props.modelValue" :title="(props.file && props.file.name) || 'File'" wide @update:model-value="emit('update:modelValue', $event)">
    <template v-if="props.file">
      <div v-if="is3D || isGcode" class="file__view" data-test="file-viewer">
        <ModelViewer v-if="is3D && props.modelValue" :files="[asFile]" :shown="asFile.id" />
        <GcodeViewer v-else-if="isGcode && props.modelValue" :file="asFile" />
      </div>
      <img v-else-if="isImage" :src="asFile.url" :alt="props.file.name" class="file__picture">
      <div v-if="facts.length" class="file__facts" data-test="file-facts">
        <div v-for="[label, value] in facts" :key="label" class="file__fact"><span class="file__label">{{ label }}</span><strong>{{ value }}</strong></div>
      </div>
      <div class="file__meta">
        <span>Size: <strong>{{ sizeText(props.file.size) }}</strong></span>
        <span v-if="props.file.folderPath" class="file__folder"><v-icon :icon="mdiFolderOutline" size="14" />{{ props.file.folderPath }}</span>
      </div>
    </template>
    <template #actions>
      <v-btn v-if="download" color="primary" variant="flat" :prepend-icon="mdiDownload" :href="download" :download="props.file ? props.file.name : undefined" data-test="file-download">Download</v-btn>
      <v-btn variant="text" @click="emit('update:modelValue', false)">Close</v-btn>
    </template>
  </ModelDialog>
</template>

<style scoped>
.file__view {
  height: min(55vh, 420px);
}
.file__picture {
  max-width: 100%;
  max-height: 360px;
  object-fit: contain;
  align-self: center;
}
.file__facts {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
  gap: var(--ll-space-2);
}
.file__fact {
  display: flex;
  flex-direction: column;
  padding: var(--ll-space-2);
  border-radius: var(--ll-radius-md);
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  font-size: var(--ll-text-sm);
}
.file__label {
  font-size: var(--ll-text-xs);
  color: rgb(var(--v-theme-on-surface-variant));
}
.file__meta {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ll-space-3);
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.file__folder {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
</style>
