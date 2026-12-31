<!--
  A model shared with a public link (#67), for anyone, logged in or not, with no menu:
  everything today's shared page has (the name, the 3D viewer with the first file it
  can show, the description, each file with its size and Download, and Download all),
  plus the viewer's other files and tools, a G-code preview, and the model's creator
  and license, so whoever gets the link knows whose design it is.
-->
<script setup>
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { useDisplay } from 'vuetify';
import { mdiDownload, mdiLinkVariantOff, mdiCubeOutline } from '@mdi/js';
import { api } from '../api.js';
import { renderMarkdown, safeUrl } from '../markdown.js';
import { sizeText } from '../format.js';
import { canView } from '../viewer/fileTypes.js';
import ModelViewer from '../components/viewer/ModelViewer.vue';
import GcodeViewer from '../components/viewer/GcodeViewer.vue';

const route = useRoute();
const { width } = useDisplay();
const phone = computed(() => width.value < 600);
const slug = computed(() => String(route.params.slug || ''));
const model = ref(null);
const loading = ref(true);
const error = ref('');
const shown = ref(null);

onMounted(async () => {
  try {
    const m = await api(`/api/shares/${encodeURIComponent(slug.value)}`);
    model.value = m;
    document.title = `${m.name} · LayerLoft`;
    const viewable = (m.files || []).filter(canView);
    // The same first file as the model's own page.
    const pick = viewable.find(f => f.file_type === '3mf') || viewable.find(f => f.id === m.preview_file_id) || viewable.find(f => f.file_type !== 'obj') || viewable[0];
    shown.value = pick ? pick.id : ((m.files || []).find(f => f.file_type === 'gcode') || {}).id || null;
  } catch (e) {
    error.value = e.status === 404 ? 'gone' : e.message;
  } finally {
    loading.value = false;
  }
});

const files = computed(() => (model.value ? model.value.files || [] : []));
const listed = files;
const viewable = computed(() => files.value.filter(canView));
const gcode = computed(() => files.value.find(f => f.id === shown.value && f.file_type === 'gcode') || null);
const zip = computed(() => (model.value ? `/api/models/${Number(model.value.id)}/download?share=${encodeURIComponent(slug.value)}` : ''));
const description = computed(() => (model.value && model.value.description ? renderMarkdown(model.value.description) : ''));
const sourceUrl = computed(() => (model.value ? safeUrl(model.value.source_url) : ''));
const credits = computed(() => (model.value ? [['Creator', model.value.creator], ['License', model.value.license]].filter(c => c[1]) : []));
const fileUrl = f => (typeof f.url === 'string' && f.url.startsWith('/') && !f.url.startsWith('//') ? f.url : '');
const nameOf = f => f.original_name || f.filename;
const typeText = f => String(f.file_type || '').toUpperCase();
</script>

<template>
  <div class="share">
    <header class="share__brand">
      <svg class="share__logo" viewBox="0 0 30 30" aria-hidden="true">
        <path d="M15 2 L26 8.5 L26 21.5 L15 28 L4 21.5 L4 8.5 Z" class="share__logo-hex" />
        <path d="M11.5 10 L11.5 20 L19 20" class="share__logo-l" />
      </svg>
      <span class="share__brand-name">LayerLoft</span>
    </header>

    <v-progress-linear v-if="loading" indeterminate color="primary" data-test="page-loading" />

    <div v-else-if="error" class="share__gone" data-test="share-gone">
      <v-icon :icon="mdiLinkVariantOff" size="48" />
      <h1 class="share__title">{{ error === 'gone' ? 'This link doesn\'t work anymore' : 'The model couldn\'t load' }}</h1>
      <p class="share__muted">{{ error === 'gone' ? 'It may have run out, or the model was deleted. Ask whoever sent it for a new link.' : error }}</p>
    </div>

    <template v-else-if="model">
      <div class="share__head">
        <div>
          <h1 class="share__title" data-test="share-title">{{ model.name }}</h1>
          <p class="share__muted">Shared with a link</p>
        </div>
        <v-btn v-if="listed.length" color="primary" variant="flat" :href="zip" download :prepend-icon="mdiDownload" class="share__zip ll-caps" data-test="share-download-all">{{ phone ? 'Download all' : 'Download all (.zip)' }}</v-btn>
      </div>

      <div class="share__layout">
        <section class="share__view" aria-label="3D viewer">
          <GcodeViewer v-if="gcode" :key="`g${gcode.id}`" :file="gcode" />
          <ModelViewer v-else-if="viewable.length && shown" v-model:shown="shown" :files="viewable" />
          <div v-else class="share__none"><v-icon :icon="mdiCubeOutline" size="56" /><strong>No 3D preview</strong><span>The files are below to download.</span></div>
        </section>

        <aside class="share__side">
          <v-card variant="flat" class="share__card" data-test="share-about">
            <h2 class="share__heading">Description</h2>
            <!-- eslint-disable-next-line vue/no-v-html -- escaped by renderMarkdown, as on the model's page -->
            <div v-if="description" class="markdown share__desc" data-test="share-description" v-html="description" />
            <p v-else class="share__muted" data-test="share-description">No description</p>
            <dl v-if="credits.length || sourceUrl" class="share__credits">
              <template v-for="c in credits" :key="c[0]"><dt>{{ c[0] }}</dt><dd :data-test="`share-${c[0].toLowerCase()}`">{{ c[1] }}</dd></template>
              <template v-if="sourceUrl"><dt>Source</dt><dd><a :href="sourceUrl" target="_blank" rel="noopener noreferrer" data-test="share-source">{{ sourceUrl }}</a></dd></template>
            </dl>
          </v-card>

          <v-card variant="flat" class="share__card" data-test="share-files">
            <h2 class="share__heading">Files <span class="share__muted">{{ listed.length }}</span></h2>
            <p v-if="!listed.length" class="share__muted">This model has no files.</p>
            <div v-for="f in listed" :key="f.id" class="share__file" :data-file="nameOf(f)" data-test="share-file">
              <span class="share__type">{{ typeText(f) }}</span>
              <span class="share__file-text"><span class="share__file-name" :title="nameOf(f)">{{ nameOf(f) }}</span><span class="share__muted">{{ sizeText(f.file_size) }}</span></span>
              <v-btn v-if="canView(f) || f.file_type === 'gcode'" variant="text" size="small" :disabled="shown === f.id" data-test="share-file-show" @click="shown = f.id">Show</v-btn>
              <v-btn v-if="fileUrl(f)" icon variant="text" size="small" :href="fileUrl(f)" download :aria-label="`Download ${nameOf(f)}`" title="Download" data-test="share-file-download"><v-icon :icon="mdiDownload" /></v-btn>
            </div>
          </v-card>
        </aside>
      </div>
    </template>
  </div>
</template>

<style scoped>
.share {
  max-width: 1280px;
  margin: 0 auto;
  padding: var(--ll-space-4) var(--ll-space-6) var(--ll-space-7);
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-5);
}
.share__brand {
  display: flex;
  align-items: center;
  gap: var(--ll-space-2);
}
.share__logo {
  width: 28px;
  height: 28px;
}
.share__logo-hex {
  fill: none;
  stroke: rgb(var(--v-theme-primary));
  stroke-width: 2.2;
}
.share__logo-l {
  fill: none;
  stroke: rgb(var(--v-theme-on-surface));
  stroke-width: 2.4;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.share__brand-name {
  font-size: 18px;
  font-weight: 700;
}
.share__head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: var(--ll-space-4);
}
.share__title {
  margin: 0;
  font-size: 28px;
  font-weight: 700;
  letter-spacing: -0.02em;
  overflow-wrap: anywhere;
}
.share__muted {
  margin: 0;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: var(--ll-text-sm);
  font-weight: 400;
}
.share__zip {
  margin-left: auto;
  min-height: var(--ll-touch-target);
}
.share__layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 380px;
  gap: var(--ll-space-5);
  align-items: start;
}
.share__view {
  height: 560px;
  min-width: 0;
}
.share__none {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--ll-space-2);
  border-radius: var(--ll-radius-lg);
  background: rgb(var(--v-theme-media));
  color: rgb(var(--v-theme-on-surface-variant));
}
.share__side {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-4);
  min-width: 0;
}
.share__card {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-3);
  padding: var(--ll-space-4);
  background: rgb(var(--v-theme-surface));
  border-radius: var(--ll-radius-lg);
}
.share__heading {
  margin: 0;
  font-size: var(--ll-text-md);
  font-weight: 600;
}
.share__desc {
  overflow-wrap: anywhere;
}
.share__desc :deep(p) {
  margin: 0 0 var(--ll-space-2);
}
.share__credits {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--ll-space-1) var(--ll-space-3);
  margin: 0;
  font-size: var(--ll-text-sm);
}
.share__credits dt {
  color: rgb(var(--v-theme-on-surface-variant));
}
.share__credits dd {
  margin: 0;
  overflow-wrap: anywhere;
}
.share__file {
  display: flex;
  align-items: center;
  gap: var(--ll-space-2);
  min-width: 0;
}
.share__type {
  flex: none;
  min-width: 44px;
  padding: 2px 6px;
  border-radius: var(--ll-radius-sm);
  background: rgba(var(--v-theme-primary), 0.14);
  color: rgb(var(--v-theme-primary));
  font-size: var(--ll-text-xs);
  font-weight: 600;
  text-align: center;
}
.share__file-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.share__file-name {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.share__gone {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--ll-space-3);
  text-align: center;
  padding: var(--ll-space-7) var(--ll-space-4);
  color: rgb(var(--v-theme-on-surface-variant));
}
@media (max-width: 959px) {
  .share__layout {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 599px) {
  .share {
    padding: var(--ll-space-3) var(--ll-space-3) var(--ll-space-6);
    gap: var(--ll-space-4);
  }
  .share__view {
    height: auto;
    aspect-ratio: 4 / 5;
  }
  .share__zip {
    margin-left: 0;
    width: 100%;
  }
}
</style>
