<!-- One tag in the Tags page's Cloud view: bigger the more models have it. It opens the tag's models. -->
<script setup>
import { computed } from 'vue';

const props = defineProps({
  to: { type: Object, required: true },
  name: { type: String, required: true },
  count: { type: Number, default: 0 },
  most: { type: Number, default: 1 }
});
// From 14 px for a tag on no models to 34 px for the most used one.
const size = computed(() => `${Math.round(14 + 20 * Math.sqrt(Math.max(0, props.count) / Math.max(1, props.most)))}px`);
const weight = computed(() => (props.count / Math.max(1, props.most) > 0.5 ? 700 : 500));
</script>

<template>
  <RouterLink :to="props.to" class="word" :title="`${props.name}: ${props.count} ${props.count === 1 ? 'model' : 'models'}`" data-test="tags-cloud-word">
    {{ props.name }}<span class="word__count">{{ props.count }}</span>
  </RouterLink>
</template>

<style scoped>
.word {
  font-size: v-bind(size);
  font-weight: v-bind(weight);
  line-height: 1.2;
  color: rgb(var(--v-theme-on-surface));
  text-decoration: none;
  overflow-wrap: anywhere;
}
.word:hover {
  color: rgb(var(--v-theme-primary));
}
.word__count {
  margin-left: var(--ll-space-1);
  font-size: var(--ll-text-xs);
  font-weight: 400;
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
