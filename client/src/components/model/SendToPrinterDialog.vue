<!--
  Send a G-code file to one of your own printers (POST /api/files/:id/send-to-printer),
  and start printing it if that box is ticked. Only printers with a Moonraker address
  are listed.
-->
<script setup>
import { computed, ref, watch } from 'vue';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import ModelDialog from './ModelDialog.vue';

const props = defineProps({ modelValue: Boolean, file: { type: Object, default: null }, printers: { type: Array, default: () => [] } });
const emit = defineEmits(['update:modelValue']);
const picked = ref(null);
const start = ref(false);
const busy = ref(false);
const error = ref('');
const choices = computed(() => props.printers.map(p => ({ title: `${p.name} (${p.url})`, value: p.id })));
watch(() => props.modelValue, open => { if (open) { picked.value = props.printers[0] ? props.printers[0].id : null; start.value = false; error.value = ''; } });

async function send() {
  const printer = props.printers.find(p => p.id === picked.value);
  if (!printer || !props.file) return;
  busy.value = true;
  error.value = '';
  try {
    const res = await api(`/api/files/${Number(props.file.id)}/send-to-printer`, { method: 'POST', body: JSON.stringify({ printer_id: printer.id, start_print: start.value }) });
    emit('update:modelValue', false);
    if (res && res.message) notify(res.message, 'info');
    else notify(res && res.started ? `Sent to ${printer.name}, and it started printing` : `Sent to ${printer.name}`);
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <ModelDialog :model-value="props.modelValue" title="Send to Printer" @update:model-value="emit('update:modelValue', $event)">
    <p v-if="props.file"><strong>{{ props.file.original_name || props.file.filename }}</strong></p>
    <div v-if="props.printers.length === 1" class="send__one"><span class="send__label">Printer</span>{{ props.printers[0].name }}</div>
    <v-select v-else v-model="picked" :items="choices" label="Printer" data-test="send-printer" />
    <v-checkbox v-model="start" label="Start printing right away" hide-details data-test="send-start" />
    <p class="send__note">The printer starts moving as soon as the file is there, so make sure the bed is clear. Nothing starts if it is already printing.</p>
    <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>
    <template #actions>
      <v-btn variant="text" @click="emit('update:modelValue', false)">Cancel</v-btn>
      <v-btn color="primary" variant="flat" :loading="busy" :disabled="!picked" data-test="send-confirm" @click="send">Send</v-btn>
    </template>
  </ModelDialog>
</template>

<style scoped>
.send__one {
  display: flex;
  flex-direction: column;
}
.send__label,
.send__note {
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
