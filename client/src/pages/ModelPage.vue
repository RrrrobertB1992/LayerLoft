<!--
  A model's page (issue #67): the 3D viewer, its name, category, creator, tags and
  description, and its files, each of which can be downloaded or, for a 3D file,
  shown in the viewer. Changing a model is still on today's page for now.
-->
<script setup>
import { computed, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { mdiDownload, mdiOpenInNew, mdiCubeOutline, mdiPrinter3dNozzle, mdiArrowLeft, mdiPackageDown } from '@mdi/js';
import { api } from '../api.js';
import CategoryDot from '../components/CategoryDot.vue';
import ModelViewer from '../components/ModelViewer.vue';

const VIEWABLE = ['stl', '3mf', 'obj', 'gltf', 'glb', 'ply', 'amf'];
// The order a file is picked for the viewer when the model has no preview file set.
const PREFERRED = ['stl', '3mf', 'obj', 'amf', 'gltf', 'glb', 'ply'];

const route = useRoute();
const model = ref(null);
const error = ref('');
const loading = ref(true);
const shownId = ref(null);

async function load() {
  loading.value = true;
  error.value = '';
  model.value = null;
  try {
    model.value = await api(`/api/models/${Number(route.params.id)}`);
    document.title = `${model.value.name} · LayerLoft`;
    const files = model.value.files || [];
    const pick = files.find(f => f.is_preview && VIEWABLE.includes(f.file_type))
      || PREFERRED.map(t => files.find(f => f.file_type === t)).find(Boolean)
      || null;
    shownId.value = pick ? pick.id : null;
  } catch (e) {
    error.value = e.status === 404 ? 'This model isn\'t here. It may have been deleted.' : e.status === 403 ? 'This model is in a private collection.' : e.message;
  } finally {
    loading.value = false;
  }
}
watch(() => route.params.id, load, { immediate: true });

const files = computed(() => (model.value ? model.value.files || [] : []).filter(f => !f.is_archive_entry || VIEWABLE.includes(f.file_type)));
const shown = computed(() => files.value.find(f => f.id === shownId.value) || null);
const picture = computed(() => {
  const t = model.value && model.value.thumbnail_url;
  return typeof t === 'string' && t.startsWith('/') && !t.startsWith('//') ? t : null;
});
const sizeText = bytes => {
  const n = Number(bytes) || 0;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} bytes`;
};
const fileName = f => f.original_name || f.filename;
const downloadUrl = f => `/api/files/${Number(f.id)}/download`;
const oldPage = computed(() => `/#/models/${Number(route.params.id)}`);
</script>

<template>
  <div class="model">
    <v-btn variant="text" to="/models" :prepend-icon="mdiArrowLeft" class="model__back">Models</v-btn>
    <v-progress-linear v-if="loading" indeterminate color="primary" data-test="page-loading" />
    <v-alert v-if="error" type="warning" variant="tonal" data-test="model-error">{{ error }}</v-alert>

    <div v-if="model" class="model__layout">
      <section class="model__view">
        <ModelViewer v-if="shown" :file="shown" />
        <v-img v-else-if="picture" :src="picture" :alt="model.name" class="model__picture" />
        <div v-else class="model__none"><v-icon :icon="mdiCubeOutline" size="64" /><span>No 3D file to show</span></div>
      </section>

      <section class="model__info">
        <h1 class="model__title" data-test="model-title">{{ model.name }}</h1>
        <div class="model__facts">
          <span v-if="model.category_name" class="model__category"><CategoryDot :color="model.category_color || ''" />{{ model.category_name }}</span>
          <span v-if="model.creator" class="model__fact" data-test="model-creator">By {{ model.creator }}</span>
          <v-chip v-if="(model.prints || []).length" size="small" color="success" variant="tonal" :prepend-icon="mdiPrinter3dNozzle">Printed</v-chip>
        </div>
        <div v-if="(model.tags || []).length" class="model__tags" data-test="model-tags">
          <v-chip v-for="t in model.tags" :key="t.id" size="small" variant="outlined" :to="{ path: '/models', query: { tag: t.id } }">{{ t.name }}</v-chip>
        </div>
        <p v-if="model.description" class="model__description" data-test="model-description">{{ model.description }}</p>

        <div class="model__actions">
          <v-btn color="primary" :href="`/api/models/${model.id}/download`" :prepend-icon="mdiPackageDown" class="model__button">Download all</v-btn>
          <v-btn variant="tonal" :href="oldPage" :append-icon="mdiOpenInNew" class="model__button">Edit on today's page</v-btn>
        </div>

        <h2 class="model__subtitle">Files</h2>
        <v-list class="model__files" density="comfortable" data-test="model-files">
          <v-list-item v-for="f in files" :key="f.id" :title="fileName(f)" :subtitle="`${String(f.file_type || '').toUpperCase()} · ${sizeText(f.file_size)}`" :active="f.id === shownId" rounded="lg" class="model__file" :data-test="`model-file-${f.id}`">
            <template #append>
              <v-btn v-if="VIEWABLE.includes(f.file_type) && f.id !== shownId" variant="text" size="small" :data-test="`model-file-show-${f.id}`" @click="shownId = f.id">Show</v-btn>
              <v-btn icon variant="text" size="small" :href="downloadUrl(f)" :aria-label="`Download ${fileName(f)}`"><v-icon :icon="mdiDownload" /></v-btn>
            </template>
          </v-list-item>
        </v-list>
      </section>
    </div>
  </div>
</template>

<style scoped>
.model {
  max-width: var(--ll-page-max-width);
  margin: 0 auto;
  padding: var(--ll-space-3) var(--ll-space-4) var(--ll-space-6);
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-3);
}
.model__back {
  align-self: flex-start;
  min-height: var(--ll-touch-target);
  margin-left: calc(-1 * var(--ll-space-3));
}
.model__layout {
  display: grid;
  grid-template-columns: minmax(0, 3fr) minmax(320px, 2fr);
  gap: var(--ll-space-5);
  align-items: start;
}
.model__view {
  position: sticky;
  top: var(--ll-space-4);
  aspect-ratio: 4 / 3;
  min-width: 0;
}
.model__picture,
.model__none {
  width: 100%;
  height: 100%;
  border-radius: var(--ll-radius-lg);
  background: rgb(var(--v-theme-surface-variant));
}
.model__none {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--ll-space-2);
  color: rgb(var(--v-theme-on-surface-variant));
}
.model__info {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-3);
  min-width: 0;
}
.model__title {
  margin: 0;
  font-size: var(--ll-text-xl);
  overflow-wrap: anywhere;
}
.model__subtitle {
  margin: var(--ll-space-2) 0 0;
  font-size: var(--ll-text-lg);
}
.model__facts,
.model__tags,
.model__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-2);
}
.model__category {
  display: inline-flex;
  align-items: center;
  gap: var(--ll-space-1);
}
.model__fact {
  color: rgb(var(--v-theme-on-surface-variant));
}
.model__description {
  margin: 0;
  white-space: pre-line;
  overflow-wrap: anywhere;
}
.model__button {
  min-height: var(--ll-touch-target);
}
.model__files {
  background: transparent;
  padding: 0;
}
.model__file {
  margin-bottom: var(--ll-space-1);
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.model__file :deep(.v-list-item-title) {
  overflow-wrap: anywhere;
  white-space: normal;
}
@media (max-width: 959px) {
  .model__layout {
    grid-template-columns: 1fr;
  }
  .model__view {
    position: static;
    aspect-ratio: 1;
  }
}
@media (max-width: 599px) {
  .model {
    padding: var(--ll-space-2) var(--ll-space-3) var(--ll-space-6);
  }
}
</style>
