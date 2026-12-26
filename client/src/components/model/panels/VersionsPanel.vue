<!-- The model's other versions, each marked as the latest, newer or older one. -->
<script setup>
import { mdiSourceBranch, mdiChevronRight } from '@mdi/js';
import { dateText, countOf } from '../../../format.js';
import InfoPanel from './InfoPanel.vue';

const props = defineProps({ versions: { type: Array, required: true } });
</script>

<template>
  <InfoPanel title="Other versions" :icon="mdiSourceBranch" flush data-test="versions-panel">
    <v-list density="comfortable" class="versions">
      <v-list-item v-for="v in props.versions" :key="v.id" :to="`/models/${Number(v.id)}`" :title="v.name" :subtitle="`${dateText(v.created_at)} · ${countOf(v.file_count || 0, 'file')}`" :append-icon="mdiChevronRight" :data-test="`version-${v.id}`">
        <template #title>
          <span class="versions__name">{{ v.name }}</span>
          <v-chip size="x-small" :color="v.is_latest ? 'success' : v.is_newer ? 'primary' : undefined" variant="tonal" class="versions__badge">{{ v.is_latest ? 'Latest' : v.is_newer ? 'Newer' : 'Older' }}</v-chip>
        </template>
      </v-list-item>
    </v-list>
  </InfoPanel>
</template>

<style scoped>
.versions {
  background: transparent;
}
.versions__name {
  overflow-wrap: anywhere;
  white-space: normal;
}
.versions__badge {
  margin-left: var(--ll-space-2);
}
</style>
