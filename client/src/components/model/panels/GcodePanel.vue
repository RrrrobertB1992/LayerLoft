<!--
  A model's G-code files with what the slicer wrote in them: print time, weight,
  material, layer height and, under More details, infill, walls, temperatures,
  supports, speed, cost, slicer and printer. Each can be previewed, sent to a
  printer and downloaded.
-->
<script setup>
import { ref } from 'vue';
import { mdiPrinter3d, mdiDownload, mdiEyeOutline } from '@mdi/js';
import InfoPanel from './InfoPanel.vue';
import FactGrid from './FactGrid.vue';

const props = defineProps({ files: { type: Array, required: true }, canSend: { type: Boolean, default: false } });
const emit = defineEmits(['preview', 'send']);
const open = ref({});

const metaOf = f => {
  if (f.metadata && typeof f.metadata === 'object') return f.metadata;
  try { return JSON.parse(f.metadata || '{}') || {}; } catch (e) { return {}; }
};
const main = m => [
  { label: 'Print time', value: m.printTime || 'Unknown' },
  { label: 'Weight', value: m.weight ? `${m.weight} g` : 'Unknown' },
  { label: 'Material', value: m.filamentType || 'Unknown' },
  { label: 'Layer height', value: m.layerHeight ? `${m.layerHeight} mm` : 'Unknown' }
];
const more = m => [
  (m.infill || m.infillPattern) && { label: 'Infill', value: `${m.infill ? m.infill + (String(m.infill).endsWith('%') ? '' : '%') : ''} ${m.infillPattern ? `(${m.infillPattern})` : ''}`.trim() },
  (m.wallLoops || m.topBottomLayers) && { label: 'Walls and layers', value: [m.wallLoops ? `${m.wallLoops} walls` : '', m.topBottomLayers ? `${m.topBottomLayers} top/bottom` : ''].filter(Boolean).join(' / ') },
  m.tempNozzle && { label: 'Nozzle temperature', value: String(m.tempNozzle) },
  m.tempBed && { label: 'Bed temperature', value: String(m.tempBed) },
  m.supports !== undefined && { label: 'Supports', value: ['1', 1, 'true', true].includes(m.supports) ? 'Yes' : 'No' },
  m.maxVolumetricSpeed && { label: 'Max volume speed', value: `${m.maxVolumetricSpeed} mm³/s` },
  m.filamentCost && { label: 'Print cost', value: String(m.filamentCost) },
  m.slicer && { label: 'Slicer', value: String(m.slicer) },
  m.printerModel && { label: 'Printer', value: String(m.printerModel) }
].filter(Boolean);
</script>

<template>
  <InfoPanel title="G-code" :icon="mdiPrinter3d" flush>
    <div v-for="f in props.files" :key="f.id" class="gcode-file" :data-test="`gcode-file-${f.id}`">
      <div class="gcode-file__name">{{ f.original_name || f.filename }}</div>
      <FactGrid :facts="main(metaOf(f))" />
      <template v-if="more(metaOf(f)).length">
        <FactGrid v-if="open[f.id]" :facts="more(metaOf(f))" class="gcode-file__more" />
        <v-btn variant="text" size="small" class="gcode-file__toggle" :data-test="`gcode-more-${f.id}`" @click="open[f.id] = !open[f.id]">{{ open[f.id] ? 'Fewer details' : 'More details' }}</v-btn>
      </template>
      <div class="gcode-file__actions">
        <v-btn variant="tonal" size="small" :prepend-icon="mdiEyeOutline" :data-test="`gcode-preview-${f.id}`" @click="emit('preview', f)">Preview G-code</v-btn>
        <v-btn v-if="props.canSend" color="primary" variant="flat" size="small" :prepend-icon="mdiPrinter3d" :data-test="`gcode-send-${f.id}`" @click="emit('send', f)">Send to printer</v-btn>
        <v-btn variant="tonal" size="small" :prepend-icon="mdiDownload" :href="`/api/files/${Number(f.id)}/download`">Download</v-btn>
      </div>
    </div>
  </InfoPanel>
</template>

<style scoped>
.gcode-file {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
  padding: var(--ll-space-3) var(--ll-space-4);
  border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.gcode-file__name {
  font-weight: 600;
  overflow-wrap: anywhere;
}
.gcode-file__toggle {
  align-self: flex-start;
}
.gcode-file__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ll-space-2);
}
</style>
