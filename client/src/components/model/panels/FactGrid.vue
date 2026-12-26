<!-- Facts as small labelled boxes in two columns, like a G-code file's print time and weight. -->
<script setup>
const props = defineProps({ facts: { type: Array, required: true } }); // [{ label, value, wide }]
</script>

<template>
  <div class="facts">
    <div v-for="f in props.facts" :key="f.label" class="facts__cell" :class="{ 'facts__cell--wide': f.wide }">
      <div class="facts__label">{{ f.label }}</div>
      <div class="facts__value">{{ f.value }}</div>
    </div>
  </div>
</template>

<style scoped>
.facts {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--ll-space-2);
}
.facts__cell {
  padding: var(--ll-space-2);
  border-radius: var(--ll-radius-sm);
  background: rgb(var(--v-theme-surface-variant));
  min-width: 0;
}
.facts__cell--wide {
  grid-column: span 2;
}
.facts__label {
  font-size: var(--ll-text-xs);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: rgb(var(--v-theme-on-surface-variant));
}
.facts__value {
  font-weight: 600;
  overflow-wrap: anywhere;
  white-space: pre-line;
}
</style>
