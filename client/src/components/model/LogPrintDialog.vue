<!-- Write down a print of this model: its material, day, whether it worked and notes (POST /api/models/:id/prints). -->
<script setup>
import { ref, watch } from 'vue';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import ModelDialog from './ModelDialog.vue';

const props = defineProps({ modelValue: Boolean, modelId: { type: Number, required: true } });
const emit = defineEmits(['update:modelValue', 'saved']);
const materials = ref([]);
const f = ref({});
const saving = ref(false);
const error = ref('');
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

watch(() => props.modelValue, async open => {
  if (!open) return;
  error.value = '';
  f.value = { material_id: null, printed_at: today(), successful: true, notes: '' };
  const list = await api('/api/materials').catch(() => []);
  materials.value = (list || []).map(m => ({ title: `${m.name}${m.is_preset ? '' : ' (custom)'}`, value: m.id, name: m.name }));
  // Settings > Materials keeps the material picked first.
  let preferred = 'PLA';
  try { preferred = localStorage.getItem('gv_default_material') || 'PLA'; } catch (e) { /* stays PLA */ }
  const first = materials.value.find(m => String(m.value) === preferred || m.name.toLowerCase() === preferred.toLowerCase()) || materials.value[0];
  if (f.value.material_id == null && first) f.value.material_id = first.value;
});

async function save() {
  saving.value = true;
  error.value = '';
  try {
    await api(`/api/models/${Number(props.modelId)}/prints`, { method: 'POST', body: JSON.stringify(f.value) });
    notify('Print logged');
    emit('update:modelValue', false);
    emit('saved');
  } catch (e) {
    error.value = e.message;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <ModelDialog :model-value="props.modelValue" title="Log Print" @update:model-value="emit('update:modelValue', $event)">
    <div class="print__pair">
      <v-select v-model="f.material_id" :items="materials" label="Material" data-test="print-material" />
      <v-text-field v-model="f.printed_at" type="date" label="Day" data-test="print-date" />
    </div>
    <v-checkbox v-model="f.successful" label="It printed well" hide-details data-test="print-successful" />
    <v-textarea v-model="f.notes" label="Notes (optional)" rows="2" auto-grow placeholder="Print settings, what you noticed" data-test="print-notes" />
    <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>
    <template #actions>
      <v-btn variant="text" @click="emit('update:modelValue', false)">Cancel</v-btn>
      <v-btn color="primary" variant="flat" :loading="saving" data-test="print-save" @click="save">Log print</v-btn>
    </template>
  </ModelDialog>
</template>

<style scoped>
.print__pair {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--ll-space-3);
}
@media (max-width: 599px) {
  .print__pair {
    grid-template-columns: 1fr;
    gap: 0;
  }
}
</style>
