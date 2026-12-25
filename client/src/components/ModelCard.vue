<!--
  One model on the Models page (issue #67): its picture, name and category, and, as
  each person picks in Settings, Look, its file types, file count and whether it was
  printed. Opens the model's page (today's, until that page is rebuilt).
-->
<script setup>
import { computed } from 'vue';
import { mdiCubeOutline, mdiPrinter3dNozzle, mdiFileMultipleOutline } from '@mdi/js';
import CategoryDot from './CategoryDot.vue';

const props = defineProps({
  model: { type: Object, required: true },
  show: { type: Object, default: () => ({ formats: true, fileCount: true, printed: true }) }
});

// A picture served by LayerLoft itself, or none.
const picture = computed(() => {
  const t = props.model.thumbnail;
  return typeof t === 'string' && t.startsWith('/') && !t.startsWith('//') ? t : null;
});
const formats = computed(() => (props.model.file_types || []).filter(t => typeof t === 'string').map(t => t.toUpperCase()).slice(0, 4));
const href = computed(() => `/#/models/${Number(props.model.id)}`);
</script>

<template>
  <v-card :href="href" class="card" variant="flat" :data-test="`model-card-${props.model.id}`">
    <div class="card__picture">
      <v-img v-if="picture" :src="picture" :alt="props.model.name" cover aspect-ratio="1" class="card__img" />
      <div v-else class="card__none" aria-hidden="true"><v-icon :icon="mdiCubeOutline" size="48" /></div>
      <v-chip v-if="props.show.printed && props.model.has_printed" size="x-small" color="success" variant="flat" :prepend-icon="mdiPrinter3dNozzle" class="card__printed" data-test="card-printed">Printed</v-chip>
    </div>
    <div class="card__body">
      <div class="card__name" :title="props.model.name">{{ props.model.name }}</div>
      <div v-if="props.model.category_name" class="card__category">
        <CategoryDot :color="props.model.category_color || ''" />
        <span class="card__category-name">{{ props.model.category_name }}</span>
      </div>
      <div v-if="(props.show.formats && formats.length) || props.show.fileCount" class="card__meta">
        <template v-if="props.show.formats">
          <span v-for="f in formats" :key="f" class="card__format" data-test="card-format">{{ f }}</span>
        </template>
        <span v-if="props.show.fileCount" class="card__files" data-test="card-file-count"><v-icon :icon="mdiFileMultipleOutline" size="14" />{{ props.model.file_count || 0 }}</span>
      </div>
    </div>
  </v-card>
</template>

<style scoped>
.card {
  display: flex;
  flex-direction: column;
  height: 100%;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  overflow: hidden;
}
.card__picture {
  position: relative;
  aspect-ratio: 1;
  background: rgb(var(--v-theme-surface-variant));
}
.card__img {
  width: 100%;
  height: 100%;
}
.card__none {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: rgb(var(--v-theme-on-surface-variant));
}
.card__printed {
  position: absolute;
  top: var(--ll-space-2);
  right: var(--ll-space-2);
}
.card__body {
  padding: var(--ll-space-2) var(--ll-space-3) var(--ll-space-3);
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-1);
  min-width: 0;
}
.card__name {
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.card__category {
  display: flex;
  align-items: center;
  gap: var(--ll-space-1);
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
  min-width: 0;
}
.card__category-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.card__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-1);
  font-size: var(--ll-text-xs);
  color: rgb(var(--v-theme-on-surface-variant));
}
.card__format {
  padding: 0 var(--ll-space-1);
  border-radius: var(--ll-radius-sm);
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.card__files {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  margin-left: auto;
}
</style>
