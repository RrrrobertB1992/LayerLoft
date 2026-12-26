<!--
  Which of your printers each 3D file fits on (#59). A file that has no size yet is
  measured here, one at a time, with the viewer's own loaders, and the size is saved
  when you may change the model, so the "Fits on" filter finds it. Only the size is
  saved: the file itself is never changed.
-->
<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { mdiRulerSquareCompass, mdiCheck, mdiClose, mdiCircleHalfFull } from '@mdi/js';
import { api } from '../../../api.js';
import { can } from '../../../session.js';
import { BedCheck } from '../../../bedCheck.js';
import InfoPanel from './InfoPanel.vue';

const props = defineProps({ files: { type: Array, required: true }, canEdit: { type: Boolean, default: false } });
const emit = defineEmits(['measured']);
const printers = ref([]);
const loaded = ref(false);
const measuring = ref(null);
const failed = ref([]);
let stopped = false;
let run = 0;

const sized = computed(() => BedCheck.sizedFiles(props.files).slice(0, 20));
const mayAdd = computed(() => can('addOwnPrinters'));

function fitLine(f, p) {
  const fit = BedCheck.fileFit(f.size, p);
  if (fit.status === 'fits') return { kind: 'yes', text: `Fits on ${p.name}${fit.rotated ? ', turned 90° on the bed' : ''}` };
  if (fit.status === 'batches') return { kind: 'batches', text: `Fits on ${p.name}, but not all at once: print the objects in batches${fit.rotated ? ' (turned 90° on the bed)' : ''}` };
  return { kind: 'no', text: `Doesn't fit on ${p.name}: ${fit.status === 'tooTall' ? 'too tall' : 'too big for the bed'}` };
}

async function measureAll() {
  const mine = ++run;
  if (!printers.value.length) return;
  const todo = sized.value.filter(f => !BedCheck.cleanSize(f.size) && !failed.value.includes(f.id));
  if (!todo.length) return;
  // Let the 3D viewer load its file first.
  await new Promise(r => setTimeout(r, 800));
  const { measureFile } = await import('../../../viewer/loaders.js');
  for (const f of todo) {
    if (stopped || mine !== run) return;
    measuring.value = f.id;
    const up = f.up_axis || null;
    try {
      const size = BedCheck.cleanSize(await measureFile(f));
      if (!size) throw new Error('No size');
      if (stopped || mine !== run || (f.up_axis || null) !== up) continue;
      let saved = size;
      if (props.canEdit) {
        try {
          const res = await api(`/api/files/${Number(f.id)}/size`, { method: 'PUT', body: JSON.stringify({ ...size, up_axis: up }) });
          if (res && res.size) saved = res.size;
        } catch (e) { /* shown anyway; measured again next time */ }
      }
      emit('measured', f.id, saved);
    } catch (e) {
      failed.value.push(f.id);
    }
  }
  measuring.value = null;
}

api('/api/printers').then(list => { printers.value = Array.isArray(list) ? list : []; }).catch(() => {}).finally(() => { loaded.value = true; measureAll(); });
// A file turned upright another way is measured again.
watch(() => props.files.map(f => `${f.id}:${f.up_axis}:${f.size ? 1 : 0}`).join(','), () => { if (loaded.value) measureAll(); });
onBeforeUnmount(() => { stopped = true; });
</script>

<template>
  <InfoPanel v-if="loaded && sized.length && (printers.length || mayAdd)" title="Printer fit" :icon="mdiRulerSquareCompass" flush data-test="bed-check-panel">
    <p v-if="!printers.length" class="fit__empty">Add your printers' bed sizes in <RouterLink to="/settings/printers">Settings, My printers</RouterLink> to see which ones this model fits on.</p>
    <template v-else>
    <div v-for="f in sized" :key="f.id" class="fit" :data-test="`bed-check-${f.id}`">
      <div class="fit__name">{{ f.original_name || f.filename || 'File' }}</div>
      <template v-if="BedCheck.cleanSize(f.size)">
        <div class="fit__size">{{ BedCheck.sizeText(BedCheck.cleanSize(f.size)) }}<template v-if="BedCheck.cleanSize(f.size).largest">, largest object {{ BedCheck.sizeText(BedCheck.cleanSize(f.size).largest) }}</template></div>
        <ul class="fit__list">
          <li v-for="p in printers" :key="p.id" class="fit__line" :class="`fit__line--${fitLine(f, p).kind}`">
            <v-icon :icon="fitLine(f, p).kind === 'yes' ? mdiCheck : fitLine(f, p).kind === 'no' ? mdiClose : mdiCircleHalfFull" size="16" />
            <span>{{ fitLine(f, p).text }}</span>
          </li>
        </ul>
      </template>
      <div v-else class="fit__size">{{ failed.includes(f.id) ? "This file couldn't be measured." : measuring === f.id ? 'Measuring…' : 'Not measured yet.' }}</div>
    </div>
    </template>
  </InfoPanel>
</template>

<style scoped>
.fit__empty {
  margin: 0;
  padding: 0 var(--ll-space-4) var(--ll-space-4);
}
.fit {
  padding: var(--ll-space-3) var(--ll-space-4);
  border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.fit__name {
  font-weight: 600;
  overflow-wrap: anywhere;
}
.fit__size {
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.fit__list {
  list-style: none;
  margin: var(--ll-space-2) 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-1);
}
.fit__line {
  display: flex;
  gap: var(--ll-space-2);
  align-items: flex-start;
}
.fit__line--yes .v-icon {
  color: rgb(var(--v-theme-success));
}
.fit__line--batches .v-icon {
  color: rgb(var(--v-theme-warning));
}
.fit__line--no .v-icon {
  color: rgb(var(--v-theme-error));
}
</style>
