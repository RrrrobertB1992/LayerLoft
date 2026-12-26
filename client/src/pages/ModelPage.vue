<!--
  A model's page (issue #67), with everything today's model page has: the 3D viewer
  and G-code preview, the name, category, collections and whether it was printed,
  Download all, Share, Collections, New version, Edit, Change owner and Delete, the
  description, tags, creator, license, custom fields and source, AI suggestions, the
  G-code and 3MF details, which printers it fits on, its print history, its files
  and documents, its other versions and its print tips.
-->
<script setup>
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useDisplay } from 'vuetify';
import {
  mdiPackageDown, mdiShareVariantOutline, mdiFolderMultipleOutline, mdiSourceBranchPlus, mdiPencilOutline,
  mdiAccountSwitchOutline, mdiDeleteOutline, mdiDotsVertical, mdiCubeOutline, mdiPrinter3dNozzle, mdiOpenInNew,
  mdiTagOutline, mdiTextBoxOutline, mdiLightbulbOutline, mdiAlertCircleOutline, mdiChevronRight
} from '@mdi/js';
import { api } from '../api.js';
import { can, canDeleteModel, canEditModel, session, sessionReady } from '../session.js';
import { renderMarkdown, safeUrl } from '../markdown.js';
import { dateText } from '../format.js';
import { canView } from '../viewer/fileTypes.js';
import CategoryDot from '../components/CategoryDot.vue';
import ModelViewer from '../components/viewer/ModelViewer.vue';
import GcodeViewer from '../components/viewer/GcodeViewer.vue';
import InfoPanel from '../components/model/panels/InfoPanel.vue';
import GcodePanel from '../components/model/panels/GcodePanel.vue';
import ThreeMfPanel from '../components/model/panels/ThreeMfPanel.vue';
import BedCheckPanel from '../components/model/panels/BedCheckPanel.vue';
import PrintHistoryPanel from '../components/model/panels/PrintHistoryPanel.vue';
import FilesPanel from '../components/model/panels/FilesPanel.vue';
import VersionsPanel from '../components/model/panels/VersionsPanel.vue';
import AiPanel from '../components/model/panels/AiPanel.vue';
import EditModelDialog from '../components/model/EditModelDialog.vue';
import UploadFilesDialog from '../components/model/UploadFilesDialog.vue';
import ShareDialog from '../components/model/ShareDialog.vue';
import CollectionsDialog from '../components/model/CollectionsDialog.vue';
import NewVersionDialog from '../components/model/NewVersionDialog.vue';
import ChangeOwnerDialog from '../components/model/ChangeOwnerDialog.vue';
import DeleteDialog from '../components/model/DeleteDialog.vue';
import LogPrintDialog from '../components/model/LogPrintDialog.vue';
import SendToPrinterDialog from '../components/model/SendToPrinterDialog.vue';

const route = useRoute();
const router = useRouter();
const { width } = useDisplay();
const phone = computed(() => width.value < 600);

const model = ref(null);
const error = ref('');
const loading = ref(true);
const shown = ref(null); // a 3D file's id, 'all', or a G-code file's id
const printers = ref([]); // your own printers that can be sent files
const open = ref({}); // which window is open
const deleting = ref({ kind: 'model', id: null, name: '' });
const sending = ref(null);

async function load({ quiet = false } = {}) {
  if (!quiet) { loading.value = true; model.value = null; }
  error.value = '';
  try {
    await sessionReady();
    const m = await api(`/api/models/${Number(route.params.id)}`);
    model.value = m;
    document.title = `${m.name} · LayerLoft`;
    const files = m.files || [];
    const viewable = files.filter(canView);
    if (!quiet || !files.some(f => f.id === shown.value) && shown.value !== 'all') {
      // As today's page: a 3MF first (the slicer's project, with its parts placed and
      // colored), then the preview file, then anything but an OBJ, then an OBJ.
      const pick = viewable.find(f => f.file_type === '3mf') || viewable.find(f => f.id === m.preview_file_id) || viewable.find(f => f.file_type !== 'obj') || viewable[0];
      shown.value = pick ? pick.id : null;
    }
  } catch (e) {
    error.value = e.status === 404 ? "This model isn't here. It may have been deleted." : e.status === 403 ? 'This model is in a private collection.' : e.message;
  } finally {
    loading.value = false;
  }
}
watch(() => route.params.id, () => load(), { immediate: true });

// Your own printers with a Moonraker address, for Send to printer.
sessionReady().then(() => {
  if (!session.user) return;
  api('/api/me/printers').then(r => { printers.value = ((r && r.printers) || []).filter(p => p && p.url); }).catch(() => {});
});

const files = computed(() => (model.value ? model.value.files || [] : []));
const viewable = computed(() => files.value.filter(canView));
const gcodes = computed(() => files.value.filter(f => f.file_type === 'gcode'));
const threeMfs = computed(() => files.value.filter(f => f.file_type === '3mf'));
const shownGcode = computed(() => gcodes.value.find(f => f.id === shown.value) || null);
const editable = computed(() => canEditModel(model.value));
const deletable = computed(() => canDeleteModel(model.value));
const printed = computed(() => Boolean(model.value && (model.value.has_printed || (model.value.prints || []).length)));
const picture = computed(() => {
  const t = model.value && model.value.thumbnail_url;
  return typeof t === 'string' && t.startsWith('/') && !t.startsWith('//') ? t : null;
});
const sourceUrl = computed(() => (model.value ? safeUrl(model.value.source_url) : ''));
const customFields = computed(() => {
  let meta = model.value && model.value.custom_meta;
  if (typeof meta === 'string') { try { meta = JSON.parse(meta); } catch (e) { meta = {}; } }
  return Object.entries(meta && typeof meta === 'object' ? meta : {}).filter(([k]) => k);
});
const credits = computed(() => (model.value ? [['creator', 'Creator', model.value.creator], ['license', 'License', model.value.license]].filter(c => c[2]) : []));
const creditSearch = (key, value) => ({ path: '/models', query: { search: `${key}:"${String(value).replace(/"/g, '')}"` } });
const hasLinks = computed(() => Boolean(model.value && ((model.value.tags || []).length || sourceUrl.value || credits.value.length || customFields.value.length)));

const actions = computed(() => {
  const m = model.value;
  if (!m) return [];
  const list = [];
  if (session.user && files.value.length) list.push({ id: 'download', label: 'Download all', icon: mdiPackageDown, href: `/api/models/${Number(m.id)}/download` });
  if (editable.value) {
    list.push({ id: 'share', label: 'Share', icon: mdiShareVariantOutline });
    list.push({ id: 'collections', label: 'Collections', icon: mdiFolderMultipleOutline });
    list.push({ id: 'version', label: 'New version', icon: mdiSourceBranchPlus });
    list.push({ id: 'edit', label: 'Edit', icon: mdiPencilOutline });
    if (can('changeModelOwner')) list.push({ id: 'owner', label: 'Change owner', icon: mdiAccountSwitchOutline });
  }
  if (deletable.value) list.push({ id: 'delete', label: 'Delete', icon: mdiDeleteOutline, danger: true });
  return list;
});
// On a phone, Download all and Edit stay out and the rest go under More.
const outside = computed(() => (phone.value ? actions.value.filter(a => a.id === 'download' || a.id === 'edit') : actions.value));
const underMore = computed(() => (phone.value ? actions.value.filter(a => a.id !== 'download' && a.id !== 'edit') : []));

function act(a) {
  if (a.href) return;
  if (a.id === 'delete') {
    deleting.value = { kind: 'model', id: model.value.id, name: model.value.name };
    open.value.delete = true;
    return;
  }
  open.value[a.id] = true;
}

function showFile(f) { shown.value = f.id; window.scrollTo({ top: 0, behavior: 'smooth' }); }
function deleteFile(f) { deleting.value = { kind: 'file', id: f.id, name: f.original_name || f.filename }; open.value.delete = true; }
function afterDelete() { if (deleting.value.kind === 'model') router.push('/models'); else load({ quiet: true }); }
function sendFile(f) { sending.value = f; open.value.send = true; }
function onUpright(fileId, axis) {
  const f = files.value.find(x => x.id === fileId);
  if (f) { f.up_axis = axis; f.size = null; }
}
function onMeasured(fileId, size) {
  const f = files.value.find(x => x.id === fileId);
  if (f) f.size = size;
}
function onCover() { if (model.value) model.value.thumbnail_url = model.value.thumbnail_url || 'saved'; }
</script>

<template>
  <div class="model">
    <v-progress-linear v-if="loading" indeterminate color="primary" data-test="page-loading" />
    <v-alert v-if="error" type="warning" variant="tonal" data-test="model-error">{{ error }}</v-alert>

    <template v-if="model">
      <nav class="model__crumbs" aria-label="Where this model is">
        <RouterLink to="/models">Library</RouterLink>
        <v-icon :icon="mdiChevronRight" size="16" />
        <template v-if="model.category_id">
          <RouterLink :to="{ path: '/models', query: { category: model.category_id } }">{{ model.category_name }}</RouterLink>
          <v-icon :icon="mdiChevronRight" size="16" />
        </template>
        <span class="model__crumb-here">{{ model.name }}</span>
      </nav>

      <v-alert v-if="!model.is_latest_version && model.latest_version" type="info" variant="tonal" :icon="mdiAlertCircleOutline" class="model__older" data-test="older-version">
        <div class="model__older-row">
          <div><strong>You're looking at an older version of this model.</strong><br>A newer version is here: {{ model.latest_version.name }} ({{ dateText(model.latest_version.created_at) }}).</div>
          <v-btn color="primary" variant="flat" size="small" :to="`/models/${Number(model.latest_version.id)}`">Open the latest version</v-btn>
        </div>
      </v-alert>

      <header class="model__head">
        <div class="model__heading">
          <h1 class="model__title" data-test="model-title">{{ model.name }}</h1>
          <div class="model__facts">
            <v-chip v-if="model.category_name" size="small" variant="tonal" :to="{ path: '/models', query: { category: model.category_id } }" data-test="model-category"><CategoryDot :color="model.category_color || ''" class="model__dot" />{{ model.category_name }}</v-chip>
            <v-chip v-for="p in model.projects || []" :key="p.id" size="small" variant="outlined" :prepend-icon="mdiFolderMultipleOutline" :to="`/collections/${Number(p.id)}`" :data-test="`model-collection-${p.id}`">{{ p.name }}</v-chip>
            <v-chip size="small" :color="printed ? 'success' : undefined" variant="tonal" :prepend-icon="mdiPrinter3dNozzle" data-test="model-printed">{{ printed ? 'Printed' : 'Not printed' }}</v-chip>
          </div>
        </div>
        <div v-if="actions.length" class="model__actions" data-test="model-actions">
          <v-btn v-for="a in outside" :key="a.id" :variant="a.id === 'download' ? 'flat' : 'tonal'" :color="a.danger ? 'error' : a.id === 'download' ? 'primary' : undefined" :prepend-icon="a.icon" :href="a.href" class="model__action" :data-test="`model-action-${a.id}`" @click="act(a)">{{ a.label }}</v-btn>
          <v-menu v-if="underMore.length">
            <template #activator="{ props: menu }">
              <v-btn v-bind="menu" variant="tonal" :prepend-icon="mdiDotsVertical" class="model__action" data-test="model-action-more">More</v-btn>
            </template>
            <v-list density="comfortable">
              <v-list-item v-for="a in underMore" :key="a.id" :prepend-icon="a.icon" :title="a.label" :base-color="a.danger ? 'error' : undefined" :data-test="`model-action-${a.id}`" @click="act(a)" />
            </v-list>
          </v-menu>
        </div>
      </header>

      <div class="model__layout">
        <div class="model__main">
          <section class="model__view">
            <GcodeViewer v-if="shownGcode" :key="`g${shownGcode.id}`" :file="shownGcode" :printer-model="(shownGcode.metadata && shownGcode.metadata.printerModel) || ''" />
            <ModelViewer v-else-if="viewable.length && shown" v-model:shown="shown" :files="viewable" :model-id="model.id" :can-edit="editable" :auto-cover="!model.thumbnail_url && !model.thumbnail" @upright="onUpright" @cover-saved="onCover" />
            <v-img v-else-if="picture" :src="picture" :alt="model.name" class="model__picture" />
            <div v-else class="model__none"><v-icon :icon="mdiCubeOutline" size="56" /><strong>No 3D preview yet</strong><span>Upload an STL, 3MF, STEP or OBJ file to this model to see it in 3D.</span></div>
          </section>

          <InfoPanel v-if="model.description" title="Description" :icon="mdiTextBoxOutline">
            <!-- eslint-disable-next-line vue/no-v-html -- escaped by renderMarkdown -->
            <div class="markdown" data-test="model-description" v-html="renderMarkdown(model.description)" />
          </InfoPanel>

          <InfoPanel v-if="hasLinks" title="Tags and links" :icon="mdiTagOutline">
            <div class="model__chips" data-test="model-tags">
              <v-chip v-for="[key, label, value] in credits" :key="key" size="small" variant="tonal" :to="creditSearch(key, value)" :data-test="`model-${key}`">{{ label }}: {{ value }}</v-chip>
              <v-chip v-for="[k, v] in customFields" :key="`f-${k}`" size="small" variant="tonal" data-test="model-custom-field">{{ k }}: {{ v }}</v-chip>
              <v-chip v-for="t in model.tags || []" :key="t.id" size="small" variant="outlined" :to="{ path: '/models', query: { tag: t.id } }">{{ t.name }}</v-chip>
              <v-chip v-if="sourceUrl" size="small" variant="tonal" color="primary" :href="sourceUrl" target="_blank" rel="noopener noreferrer" :append-icon="mdiOpenInNew" data-test="model-source">Source</v-chip>
            </div>
          </InfoPanel>

          <AiPanel v-if="editable" :model-id="model.id" @changed="load({ quiet: true })" />
        </div>

        <aside class="model__side">
          <GcodePanel v-if="gcodes.length" :files="gcodes" :can-send="printers.length > 0" @preview="showFile" @send="sendFile" />
          <ThreeMfPanel v-if="threeMfs.length" :files="threeMfs" />
          <BedCheckPanel :files="files" :can-edit="editable" @measured="onMeasured" />
          <PrintHistoryPanel :prints="model.prints || []" :can-edit="editable" @log="open.print = true" @changed="load({ quiet: true })" />
          <FilesPanel :model="model" :can-edit="editable" :shown-id="shown" @show="showFile" @delete="deleteFile" @upload="open.upload = true" @changed="load({ quiet: true })" />
          <VersionsPanel v-if="(model.versions || []).length" :versions="model.versions" />
          <InfoPanel v-if="model.print_tips" title="Print tips" :icon="mdiLightbulbOutline">
            <!-- eslint-disable-next-line vue/no-v-html -- escaped by renderMarkdown -->
            <div class="markdown" data-test="model-tips" v-html="renderMarkdown(model.print_tips)" />
          </InfoPanel>
        </aside>
      </div>

      <EditModelDialog v-model="open.edit" :model="model" @saved="load({ quiet: true })" />
      <UploadFilesDialog v-model="open.upload" :model-id="model.id" @uploaded="load({ quiet: true })" />
      <ShareDialog v-model="open.share" :model-id="model.id" />
      <CollectionsDialog v-model="open.collections" :model="model" @saved="load({ quiet: true })" />
      <NewVersionDialog v-model="open.version" :model="model" />
      <ChangeOwnerDialog v-model="open.owner" :model="model" @saved="load({ quiet: true })" />
      <DeleteDialog v-model="open.delete" :kind="deleting.kind" :id="deleting.id" :name="deleting.name" @deleted="afterDelete" />
      <LogPrintDialog v-model="open.print" :model-id="model.id" @saved="load({ quiet: true })" />
      <SendToPrinterDialog v-model="open.send" :file="sending" :printers="printers" />
    </template>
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
.model__crumbs {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-1);
  font-size: var(--ll-text-sm);
}
.model__crumbs a {
  color: rgb(var(--v-theme-primary));
  text-decoration: none;
}
.model__crumb-here {
  color: rgb(var(--v-theme-on-surface-variant));
  overflow-wrap: anywhere;
}
.model__older-row {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: var(--ll-space-2);
}
.model__head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: var(--ll-space-3);
}
.model__heading {
  min-width: 0;
  flex: 1 1 320px;
}
.model__title {
  margin: 0 0 var(--ll-space-2);
  font-size: var(--ll-text-xl);
  overflow-wrap: anywhere;
}
.model__facts,
.model__chips,
.model__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-2);
}
.model__dot {
  margin-right: var(--ll-space-1);
}
.model__action {
  min-height: var(--ll-touch-target);
}
.model__layout {
  display: grid;
  grid-template-columns: minmax(0, 3fr) minmax(320px, 2fr);
  gap: var(--ll-space-4);
  align-items: start;
}
.model__main,
.model__side {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-4);
  min-width: 0;
}
.model__view {
  height: min(70vh, 620px);
  min-height: 360px;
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
  padding: var(--ll-space-4);
  text-align: center;
  color: rgb(var(--v-theme-on-surface-variant));
}
.markdown {
  overflow-wrap: anywhere;
}
.markdown :deep(img) {
  max-width: 100%;
  border-radius: var(--ll-radius-sm);
}
.markdown :deep(pre) {
  overflow-x: auto;
  padding: var(--ll-space-2);
  border-radius: var(--ll-radius-sm);
  background: rgb(var(--v-theme-surface-variant));
}
.markdown :deep(li) {
  margin-left: var(--ll-space-5);
}
.markdown :deep(a) {
  color: rgb(var(--v-theme-primary));
}
@media (max-width: 959px) {
  .model__layout {
    grid-template-columns: 1fr;
  }
  .model__view {
    height: auto;
    aspect-ratio: 1;
    min-height: 0;
  }
}
@media (max-width: 599px) {
  .model {
    padding: var(--ll-space-2) var(--ll-space-3) var(--ll-space-6);
  }
  .model__view {
    aspect-ratio: 4 / 5;
  }
}
</style>
