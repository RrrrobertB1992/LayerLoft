<!--
  What a model's 3MF files say about themselves: title, designer, license, copyright,
  dates, the program that saved them, their description and the pictures inside them
  (GET /api/files/:id/3mf-info and /3mf-pictures). Shown only when a 3MF has some.
-->
<script setup>
import { computed, ref, watch } from 'vue';
import { mdiInformationOutline } from '@mdi/js';
import { api } from '../../../api.js';
import { sizeText } from '../../../format.js';
import InfoPanel from './InfoPanel.vue';
import FactGrid from './FactGrid.vue';

const props = defineProps({ files: { type: Array, required: true } });
const found = ref([]);
const showAll = ref({});
let current = null;

watch(() => props.files.map(f => f.id).join(','), async () => {
  const seq = Symbol('load');
  found.value = [];
  current = seq;
  const list = await Promise.all(props.files.slice(0, 10).map(async f => {
    const [info, pics] = await Promise.all([
      api(`/api/files/${Number(f.id)}/3mf-info`).catch(() => null),
      api(`/api/files/${Number(f.id)}/3mf-pictures`).catch(() => null)
    ]);
    const i = (info && info.info) || {};
    const facts = [
      i.title && { label: 'Title', value: i.title, wide: true },
      i.designer && { label: 'Designer', value: i.designer },
      i.license && { label: 'License', value: i.license },
      i.copyright && { label: 'Copyright', value: i.copyright, wide: true },
      i.creationDate && { label: 'Made', value: i.creationDate },
      i.modificationDate && { label: 'Changed', value: i.modificationDate },
      i.application && { label: 'Saved with', value: i.application, wide: true }
    ].filter(Boolean);
    const pictures = (pics && Array.isArray(pics.pictures)) ? pics.pictures : [];
    const skipped = (pics && Number(pics.skipped)) || 0;
    return { file: f, facts, description: i.description || '', pictures, skipped };
  }));
  if (current !== seq) return;
  found.value = list.filter(x => x.facts.length || x.description || x.pictures.length || x.skipped);
}, { immediate: true });

const pictureUrl = (f, p) => `/api/files/${Number(f.id)}/3mf-pictures/${Number(p.index)}`;
const any = computed(() => found.value.length > 0);
</script>

<template>
  <InfoPanel v-if="any" title="3MF project info" :icon="mdiInformationOutline" flush data-test="threemf-panel">
    <div v-for="x in found" :key="x.file.id" class="threemf">
      <div class="threemf__name">{{ x.file.original_name || x.file.filename }}</div>
      <FactGrid v-if="x.facts.length" :facts="x.facts" />
      <div v-if="x.description" class="threemf__description">
        <div class="threemf__label">Description</div>
        <div>{{ x.description }}</div>
      </div>
      <div v-if="x.pictures.length || x.skipped" class="threemf__pictures">
        <div class="threemf__label">Pictures<template v-if="x.pictures.length"> ({{ x.pictures.length }})</template></div>
        <div class="threemf__grid">
          <a v-for="p in (showAll[x.file.id] ? x.pictures : x.pictures.slice(0, 5))" :key="p.index" :href="pictureUrl(x.file, p)" target="_blank" rel="noopener noreferrer" :title="`${p.name} (${sizeText(p.size)})`" class="threemf__tile">
            <img :src="pictureUrl(x.file, p)" :alt="p.name" loading="lazy" class="threemf__img">
          </a>
        </div>
        <v-btn v-if="x.pictures.length > 5 && !showAll[x.file.id]" variant="text" size="small" @click="showAll[x.file.id] = true">Show {{ x.pictures.length - 5 }} more</v-btn>
        <div v-if="x.skipped" class="threemf__label">{{ x.skipped }} {{ x.skipped === 1 ? 'picture was' : 'pictures were' }} left out: only PNG, JPEG and WebP pictures up to 4 MB are shown.</div>
      </div>
    </div>
  </InfoPanel>
</template>

<style scoped>
.threemf {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
  padding: var(--ll-space-3) var(--ll-space-4);
  border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.threemf__name {
  font-weight: 600;
  overflow-wrap: anywhere;
}
.threemf__label {
  font-size: var(--ll-text-xs);
  color: rgb(var(--v-theme-on-surface-variant));
}
.threemf__description {
  white-space: pre-line;
  overflow-wrap: anywhere;
}
.threemf__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(72px, 1fr));
  gap: var(--ll-space-2);
  margin-top: var(--ll-space-1);
}
.threemf__tile {
  display: block;
  aspect-ratio: 1;
  border-radius: var(--ll-radius-sm);
  overflow: hidden;
  background: rgb(var(--v-theme-surface-variant));
}
.threemf__img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
</style>
