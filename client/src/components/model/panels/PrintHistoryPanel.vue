<!-- The prints written down for a model, with Log print, and a way to remove one. -->
<script setup>
import { mdiHistory, mdiPlus, mdiDeleteOutline } from '@mdi/js';
import { api } from '../../../api.js';
import { notify } from '../../../notice.js';
import { dateText } from '../../../format.js';
import InfoPanel from './InfoPanel.vue';

const props = defineProps({ prints: { type: Array, default: () => [] }, canEdit: { type: Boolean, default: false } });
const emit = defineEmits(['log', 'changed']);

async function remove(p) {
  if (!window.confirm('Delete this print from the history?')) return;
  try {
    await api(`/api/prints/${Number(p.id)}`, { method: 'DELETE' });
    notify('Print deleted');
    emit('changed');
  } catch (e) {
    notify(e.message, 'error');
  }
}
</script>

<template>
  <InfoPanel title="Print history" :icon="mdiHistory" data-test="print-history">
    <template v-if="props.canEdit" #actions>
      <v-btn variant="tonal" size="small" :prepend-icon="mdiPlus" data-test="log-print" @click="emit('log')">Log print</v-btn>
    </template>
    <p v-if="!props.prints.length" class="prints__none">No prints written down yet.</p>
    <ul v-else class="prints">
      <li v-for="p in props.prints" :key="p.id" class="prints__item" :data-test="`print-${p.id}`">
        <span class="prints__dot" :class="p.successful ? 'prints__dot--ok' : 'prints__dot--failed'" />
        <div class="prints__info">
          <div class="prints__material">{{ p.material_name || 'Unknown material' }}<span v-if="!p.successful" class="prints__failed"> · Failed</span></div>
          <div class="prints__date">{{ dateText(p.printed_at) }}<template v-if="p.printer_name"> · {{ p.printer_name }}</template></div>
          <div v-if="p.notes" class="prints__notes">{{ p.notes }}</div>
        </div>
        <v-btn v-if="props.canEdit" icon variant="text" size="small" :aria-label="`Delete the print of ${dateText(p.printed_at)}`" @click="remove(p)"><v-icon :icon="mdiDeleteOutline" /></v-btn>
      </li>
    </ul>
  </InfoPanel>
</template>

<style scoped>
.prints__none {
  margin: 0;
  color: rgb(var(--v-theme-on-surface-variant));
}
.prints {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
}
.prints__item {
  display: flex;
  gap: var(--ll-space-2);
  align-items: flex-start;
}
.prints__dot {
  width: 10px;
  height: 10px;
  margin-top: 6px;
  border-radius: 50%;
  flex: none;
}
.prints__dot--ok {
  background: rgb(var(--v-theme-success));
}
.prints__dot--failed {
  background: rgb(var(--v-theme-error));
}
.prints__info {
  flex: 1;
  min-width: 0;
}
.prints__material {
  font-weight: 600;
}
.prints__failed {
  color: rgb(var(--v-theme-error));
}
.prints__date {
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.prints__notes {
  white-space: pre-line;
  overflow-wrap: anywhere;
}
</style>
