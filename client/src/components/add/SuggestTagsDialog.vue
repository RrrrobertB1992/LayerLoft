<!--
  Suggest tags for many models (#67), as today's window: the AI is asked about each
  picked model in turn (free plans have limits, so one after another), with your
  providers in their order or only the one you pick, and each model's suggestions are
  shown to accept or ignore. Nothing is saved until you accept it.
-->
<script setup>
import { computed, nextTick, ref, watch } from 'vue';
import { api } from '../../api.js';
import ModelDialog from '../model/ModelDialog.vue';
import AiPanel from '../model/panels/AiPanel.vue';

const props = defineProps({
  modelValue: Boolean,
  // The models: { id, name }.
  models: { type: Array, default: () => [] }
});
const emit = defineEmits(['update:modelValue', 'changed']);

const providers = ref([]);
const running = ref(false);
const at = ref(0);
const panels = ref({});
let run = 0;

const title = computed(() => `Suggest tags for ${props.models.length === 1 ? '1 model' : `${props.models.length} models`}`);

async function ask(provider) {
  if (running.value) return;
  const mine = ++run;
  running.value = true;
  try {
    for (let i = 0; i < props.models.length; i++) {
      if (mine !== run || !props.modelValue) return;
      at.value = i + 1;
      const panel = panels.value[props.models[i].id];
      if (panel) await panel.suggest(provider);
    }
  } finally {
    if (mine === run) running.value = false;
  }
}

watch(() => props.modelValue, async open => {
  if (!open) { run++; running.value = false; return; }
  const status = await api('/api/ai/status').catch(() => null);
  providers.value = (status && status.providers) || [];
  await nextTick();
  ask();
}, { immediate: true });
</script>

<template>
  <ModelDialog :model-value="props.modelValue" :title="title" large @update:model-value="emit('update:modelValue', $event)">
    <div class="sug__top">
      <span class="sug__text" data-test="suggest-progress">{{ running ? `Asking about model ${at} of ${props.models.length}…` : 'Look over the suggestions. Nothing is saved until you accept it.' }}</span>
      <template v-if="providers.length > 1">
        <span class="sug__text">Ask again, only</span>
        <v-btn v-for="p in providers" :key="p.id" variant="text" size="small" :disabled="running" :data-test="`suggest-ask-${p.id}`" @click="ask(p.id)">{{ p.label }}</v-btn>
      </template>
      <v-btn v-else variant="text" size="small" :disabled="running" data-test="suggest-again" @click="ask()">Ask again</v-btn>
    </div>
    <div v-for="m in props.models" :key="m.id" class="sug__row" :data-model="m.id" data-test="suggest-row">
      <AiPanel :ref="el => { if (el) panels[m.id] = el; else delete panels[m.id]; }" :model-id="m.id" :title="m.name" quiet @changed="emit('changed')" />
    </div>
    <template #actions>
      <v-btn variant="text" data-test="suggest-close" @click="emit('update:modelValue', false)">Close</v-btn>
    </template>
  </ModelDialog>
</template>

<style scoped>
.sug__top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-2);
}
.sug__text {
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.sug__row {
  display: flex;
  flex-direction: column;
}
</style>
