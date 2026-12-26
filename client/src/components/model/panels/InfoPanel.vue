<!-- One box of the model page, with its title and, on the right, its buttons. -->
<script setup>
const props = defineProps({ title: { type: String, required: true }, icon: { type: String, default: '' }, flush: { type: Boolean, default: false } });
</script>

<template>
  <v-card class="panel" variant="flat" border>
    <div class="panel__head">
      <h2 class="panel__title"><v-icon v-if="props.icon" :icon="props.icon" size="18" />{{ props.title }}</h2>
      <div v-if="$slots.actions" class="panel__actions"><slot name="actions" /></div>
    </div>
    <div class="panel__body" :class="{ 'panel__body--flush': props.flush }"><slot /></div>
  </v-card>
</template>

<style scoped>
.panel {
  border-radius: var(--ll-radius-lg);
}
.panel__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--ll-space-2);
  padding: var(--ll-space-3) var(--ll-space-4) var(--ll-space-2);
}
.panel__title {
  display: flex;
  align-items: center;
  gap: var(--ll-space-2);
  margin: 0;
  font-size: var(--ll-text-md);
  font-weight: 600;
}
.panel__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ll-space-2);
}
.panel__body {
  padding: 0 var(--ll-space-4) var(--ll-space-4);
}
.panel__body--flush {
  padding: 0;
}
</style>
