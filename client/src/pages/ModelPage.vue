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
  mdiShareVariantOutline, mdiFolderMultipleOutline, mdiSourceBranchPlus, mdiPencilOutline, mdiPrinter3d,
  mdiAccountSwitchOutline, mdiDeleteOutline, mdiDotsVertical, mdiCubeOutline, mdiOpenInNew, mdiAlertCircleOutline, mdiDownload
} from '@mdi/js';
import { api } from '../api.js';
import { can, canDeleteModel, canEditModel, session, sessionReady } from '../session.js';
import { renderMarkdown, safeUrl } from '../markdown.js';
import { dateText, sizeText, countOf } from '../format.js';
import { BedCheck } from '../bedCheck.js';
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
const tab = ref('details');
// The tabs under the viewer keep the height of the tallest one opened so far, so
// switching from a long tab to a short one doesn't make the page jump up.
const tabBody = ref(null);
const tabMin = ref(0);
const tabMinHeight = computed(() => `${tabMin.value}px`);
watch(tab, () => {
  const el = tabBody.value;
  if (el) tabMin.value = Math.max(tabMin.value, el.offsetHeight);
});
watch(() => route.params.id, () => { tabMin.value = 0; });
const sideTab = ref('model'); // beside the viewer: the model's facts and files, or its 3MF project
const beds = ref([]); // your printers' beds, for the size line in the viewer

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

// Your own printers with a Moonraker address, for Send to printer, and their beds.
sessionReady().then(() => {
  if (!session.user) return;
  api('/api/me/printers').then(r => { printers.value = ((r && r.printers) || []).filter(p => p && p.url); }).catch(() => {});
  api('/api/printers').then(r => { beds.value = (Array.isArray(r) ? r : []).filter(p => BedCheck.bedOf(p)); }).catch(() => {});
  // Whether one of your own AI providers is on (Settings, My AI providers): only then
  // is there an AI suggestions tab, as today's page shows its AI box only then.
  api('/api/ai/status').then(r => { aiOn.value = Boolean(r && r.available); }).catch(() => {});
});
const aiOn = ref(false);

const files = computed(() => (model.value ? model.value.files || [] : []));
const viewable = computed(() => files.value.filter(canView));
const gcodes = computed(() => files.value.filter(f => f.file_type === 'gcode'));
const threeMfs = computed(() => files.value.filter(f => f.file_type === '3mf'));
const shownGcode = computed(() => gcodes.value.find(f => f.id === shown.value) || null);
const editable = computed(() => canEditModel(model.value));
// AI suggestions change the model, so they are for those who may change it.
const showAi = computed(() => editable.value && aiOn.value);
watch(showAi, on => { if (!on && tab.value === 'ai') tab.value = 'details'; });
const deletable = computed(() => canDeleteModel(model.value));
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
const hasAbout = computed(() => Boolean(model.value && (model.value.description || (model.value.tags || []).length || sourceUrl.value || credits.value.length || customFields.value.length || (model.value.projects || []).length)));
const creditSearch = (key, value) => ({ path: '/models', query: { search: `${key}:"${String(value).replace(/"/g, '')}"` } });

const metaOf = f => {
  if (f && f.metadata && typeof f.metadata === 'object') return f.metadata;
  try { return JSON.parse((f && f.metadata) || '{}') || {}; } catch (e) { return {}; }
};
const shownFile = computed(() => files.value.find(f => f.id === shown.value) || null);

/** Where the model came from: "From Thingiverse", from its source address. */
const origin = computed(() => {
  const url = sourceUrl.value;
  if (!/^https?:/i.test(url)) return '';
  let host = '';
  try { host = new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
  const known = { 'thingiverse.com': 'Thingiverse', 'printables.com': 'Printables', 'makerworld.com': 'MakerWorld', 'thangs.com': 'Thangs', 'cults3d.com': 'Cults', 'myminifactory.com': 'MyMiniFactory' };
  return `From ${known[host] || host}`;
});

/** The facts box: size, material, print time, filament, prints and owner. */
const facts = computed(() => {
  const m = model.value;
  if (!m) return [];
  const list = [];
  const sized = (shownFile.value && BedCheck.cleanSize(shownFile.value.size)) ? shownFile.value : files.value.find(f => BedCheck.cleanSize(f.size));
  if (sized) list.push({ label: 'Size', value: BedCheck.sizeText(BedCheck.cleanSize(sized.size)), test: 'fact-size' });
  const g = gcodes.value.map(metaOf).find(x => x.filamentType || x.printTime || x.weight) || {};
  const prints = m.prints || [];
  const material = g.filamentType || (prints[0] && prints[0].material_name);
  if (material) list.push({ label: 'Material', value: String(material) });
  if (g.printTime) list.push({ label: 'Print time', value: String(g.printTime) });
  if (g.weight) list.push({ label: 'Filament', value: `${g.weight} g` });
  list.push({ label: 'Printed', value: prints.length ? `${prints.length === 1 ? 'Once' : `${prints.length} times`}, last ${dateText(prints[0].printed_at)}` : (m.has_printed ? 'Yes' : 'Never printed'), test: 'model-printed' });
  if (m.uploader_name) list.push({ label: 'Owner', value: m.uploader_name });
  list.push({ label: 'Files', value: countOf(files.value.length, 'file') });
  return list;
});

/** "fits both your printers", for the size in the viewer. */
const fitText = computed(() => {
  const f = shownFile.value;
  const size = f && BedCheck.cleanSize(f.size);
  if (!size || !beds.value.length) return '';
  const fits = beds.value.filter(p => ['fits', 'batches'].includes(BedCheck.fileFit(size, p).status));
  if (!fits.length) return beds.value.length === 1 ? `doesn't fit ${beds.value[0].name}` : "doesn't fit your printers";
  if (fits.length === beds.value.length) return beds.value.length === 1 ? `fits ${fits[0].name}` : beds.value.length === 2 ? 'fits both your printers' : 'fits all your printers';
  return `fits ${fits.map(p => p.name).join(' and ')}`;
});

/** The tiles under the viewer: each 3D and G-code file, and all 3D files on the plate together. */
const tiles = computed(() => {
  const list = viewable.value.map(f => ({ id: f.id, name: f.original_name || f.filename, info: `${String(f.file_type || '').toUpperCase()} · ${sizeText(f.file_size)}` }));
  if (viewable.value.length > 1) list.push({ id: 'all', name: 'All on the plate', info: countOf(viewable.value.length, 'file') });
  gcodes.value.forEach(f => list.push({ id: f.id, name: f.original_name || f.filename, info: `G-code · ${sizeText(f.file_size)}` }));
  return list;
});

const canSend = computed(() => gcodes.value.length > 0 && printers.value.length > 0);
const more = computed(() => {
  const list = [];
  if (editable.value) {
    if (phone.value) list.push({ id: 'collections', label: 'Add to collection', icon: mdiFolderMultipleOutline });
    list.push({ id: 'share', label: 'Share', icon: mdiShareVariantOutline });
    list.push({ id: 'version', label: 'New version', icon: mdiSourceBranchPlus });
    if (can('changeModelOwner')) list.push({ id: 'owner', label: 'Change owner', icon: mdiAccountSwitchOutline });
  }
  if (phone.value && canSend.value) list.push({ id: 'send', label: 'Send to printer', icon: mdiPrinter3d });
  if (deletable.value) list.push({ id: 'delete', label: 'Delete', icon: mdiDeleteOutline, danger: true });
  return list;
});

function act(id) {
  if (id === 'delete') {
    deleting.value = { kind: 'model', id: model.value.id, name: model.value.name };
    open.value.delete = true;
    return;
  }
  if (id === 'send') { sending.value = shownGcode.value || gcodes.value[0] || null; open.value.send = true; return; }
  open.value[id] = true;
}

function showFile(f) { shown.value = f.id; window.scrollTo({ top: 0, behavior: 'smooth' }); }
function pickTile(t) { shown.value = t.id; }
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
        <RouterLink to="/models">Models</RouterLink>
        <template v-if="model.category_id">
          <span aria-hidden="true">/</span>
          <RouterLink :to="{ path: '/models', query: { category: model.category_id } }">{{ model.category_name }}</RouterLink>
        </template>
        <span aria-hidden="true">/</span>
        <span class="model__crumb-here">{{ model.name }}</span>
      </nav>

      <v-alert v-if="!model.is_latest_version && model.latest_version" type="info" variant="tonal" :icon="mdiAlertCircleOutline" data-test="older-version">
        <div class="model__older-row">
          <div><strong>You're looking at an older version of this model.</strong><br>A newer version is here: {{ model.latest_version.name }} ({{ dateText(model.latest_version.created_at) }}).</div>
          <v-btn color="primary" variant="flat" size="small" :to="`/models/${Number(model.latest_version.id)}`">Open the latest version</v-btn>
        </div>
      </v-alert>

      <header class="model__head">
        <div class="model__heading">
          <h1 class="model__title" data-test="model-title">{{ model.name }}</h1>
          <div class="model__sub">
            <template v-if="origin"><span>{{ origin }}</span><span aria-hidden="true">·</span></template>
            <span>Added {{ dateText(model.created_at) }}<template v-if="model.uploader_name"> by {{ model.uploader_name }}</template></span>
            <template v-if="model.category_name">
              <span aria-hidden="true">·</span>
              <RouterLink :to="{ path: '/models', query: { category: model.category_id } }" class="model__category" data-test="model-category"><CategoryDot :color="model.category_color || ''" />{{ model.category_name }}</RouterLink>
            </template>
          </div>
        </div>
        <div class="model__actions" data-test="model-actions">
          <v-menu v-if="more.length">
            <template #activator="{ props: menu }">
              <v-btn v-bind="menu" icon variant="outlined" class="model__more" aria-label="More" data-test="model-action-more"><v-icon :icon="mdiDotsVertical" /></v-btn>
            </template>
            <v-list density="comfortable">
              <v-list-item v-for="a in more" :key="a.id" :prepend-icon="a.icon" :title="a.label" :base-color="a.danger ? 'error' : undefined" :data-test="`model-action-${a.id}`" @click="act(a.id)" />
            </v-list>
          </v-menu>
          <v-btn v-if="editable" variant="outlined" :prepend-icon="phone ? mdiPencilOutline : undefined" class="model__action ll-caps" data-test="model-action-edit" @click="act('edit')">Edit</v-btn>
          <v-btn v-if="editable && !phone" variant="outlined" class="model__action ll-caps" data-test="model-action-collections" @click="act('collections')">Add to collection</v-btn>
          <v-btn v-if="session.user && files.length" variant="outlined" :prepend-icon="phone ? mdiDownload : undefined" class="model__action ll-caps" :href="`/api/models/${Number(model.id)}/download`" title="Download every file as a .zip" data-test="model-action-download">Download</v-btn>
          <v-btn v-if="canSend && !phone" color="primary" variant="flat" :prepend-icon="mdiPrinter3d" class="model__action ll-caps" data-test="model-action-send" @click="act('send')">Send to printer</v-btn>
        </div>
      </header>

      <div class="model__layout">
        <section class="model__main" aria-label="3D viewer">
          <div class="model__view">
            <GcodeViewer v-if="shownGcode" :key="`g${shownGcode.id}`" :file="shownGcode" :printer-model="metaOf(shownGcode).printerModel || ''" />
            <ModelViewer v-else-if="viewable.length && shown" v-model:shown="shown" :files="viewable" :model-id="model.id" :can-edit="editable" :auto-cover="!model.thumbnail_url && !model.thumbnail" :fit-text="fitText" @upright="onUpright" @cover-saved="onCover" />
            <v-img v-else-if="picture" :src="picture" :alt="model.name" class="model__picture" />
            <div v-else class="model__none"><v-icon :icon="mdiCubeOutline" size="56" /><strong>No 3D preview yet</strong><span>Upload an STL, 3MF, STEP or OBJ file to this model to see it in 3D.</span></div>
          </div>
        </section>

        <aside class="model__side" aria-label="About the model">
          <v-tabs v-model="sideTab" color="primary" class="model__tabs" data-test="model-side-tabs">
            <v-tab value="model" data-test="tab-model">Model</v-tab>
            <v-tab v-if="threeMfs.length" value="project" data-test="tab-project">3MF project</v-tab>
          </v-tabs>
          <!-- Both stay on the page and are only hidden, so the 3MF project info is read
               once and switching tabs doesn't redraw it. -->
          <div v-if="threeMfs.length" v-show="sideTab === 'project'" class="model__panels" data-test="side-project">
            <ThreeMfPanel :files="threeMfs" />
          </div>
          <div v-show="sideTab !== 'project' || !threeMfs.length" class="model__panels" data-test="side-model">
            <v-card elevation="2" class="model__facts" data-test="model-facts">
              <div v-for="f in facts" :key="f.label" class="model__fact">
                <span class="model__fact-label">{{ f.label }}</span>
                <span class="model__fact-value" :data-test="f.test">{{ f.value }}</span>
              </div>
            </v-card>
            <div v-if="tiles.length > 1" class="model__strip" data-test="viewer-tiles">
              <button v-for="t in tiles" :key="t.id" type="button" class="model__tile" :class="{ 'model__tile--on': t.id === shown }" :aria-pressed="t.id === shown" :data-test="`viewer-tile-${t.id}`" @click="pickTile(t)">
                <span class="model__tile-name">{{ t.name }}</span><span class="model__tile-info">{{ t.info }}</span>
              </button>
            </div>
          </div>
        </aside>
      </div>

      <section class="model__more-info" aria-label="Details, files and prints">
        <v-tabs v-model="tab" color="primary" class="model__tabs" data-test="model-tabs">
          <v-tab value="details" data-test="tab-details">Details</v-tab>
          <v-tab value="files" data-test="tab-files">Files ({{ files.length }})</v-tab>
          <v-tab value="prints" data-test="tab-prints">Print history ({{ (model.prints || []).length }})</v-tab>
          <v-tab v-if="showAi" value="ai" data-test="tab-ai">{{ phone ? 'AI' : 'AI suggestions' }}</v-tab>
        </v-tabs>

        <div ref="tabBody" class="model__tab-body" data-test="model-tab-body">
        <!-- The tabs stay on the page and are only hidden, so going back to one shows it
             as it was, without reading the printers or measuring the files again. -->
        <div v-show="tab === 'details'" class="model__panels" data-test="tab-body-details">
          <InfoPanel v-if="hasAbout" :title="model.description ? 'Description' : 'Tags and links'">
            <!-- eslint-disable-next-line vue/no-v-html -- escaped by renderMarkdown -->
            <div v-if="model.description" class="markdown model__description" data-test="model-description" v-html="renderMarkdown(model.description)" />
            <div class="model__chips" data-test="model-tags">
              <v-chip v-for="t in model.tags || []" :key="t.id" size="small" variant="outlined" :to="{ path: '/models', query: { tag: t.id } }">{{ t.name }}</v-chip>
              <v-chip v-for="[key, label, value] in credits" :key="key" size="small" variant="tonal" :to="creditSearch(key, value)" :data-test="`model-${key}`">{{ label }}: {{ value }}</v-chip>
              <v-chip v-for="[k, v] in customFields" :key="`f-${k}`" size="small" variant="tonal" data-test="model-custom-field">{{ k }}: {{ v }}</v-chip>
              <v-chip v-for="p in model.projects || []" :key="`c-${p.id}`" size="small" variant="tonal" :prepend-icon="mdiFolderMultipleOutline" :to="`/collections/${Number(p.id)}`" :data-test="`model-collection-${p.id}`">{{ p.name }}</v-chip>
              <v-chip v-if="sourceUrl" size="small" variant="tonal" color="primary" :href="sourceUrl" target="_blank" rel="noopener noreferrer" :append-icon="mdiOpenInNew" data-test="model-source">Source</v-chip>
            </div>
          </InfoPanel>
          <div class="model__grid">
            <InfoPanel v-if="model.print_tips" title="Print tips">
              <!-- eslint-disable-next-line vue/no-v-html -- escaped by renderMarkdown -->
              <div class="markdown" data-test="model-tips" v-html="renderMarkdown(model.print_tips)" />
            </InfoPanel>
            <BedCheckPanel :files="files" :can-edit="editable" @measured="onMeasured" />
            <GcodePanel v-if="gcodes.length" :files="gcodes" :can-send="printers.length > 0" @preview="showFile" @send="sendFile" />
            <VersionsPanel v-if="(model.versions || []).length" :versions="model.versions" />
          </div>
        </div>
        <div v-if="showAi" v-show="tab === 'ai'" class="model__panels" data-test="tab-body-ai">
          <AiPanel :model-id="model.id" @changed="load({ quiet: true })" />
        </div>
        <div v-show="tab === 'files'" class="model__panels" data-test="tab-body-files">
          <FilesPanel :model="model" :can-edit="editable" :shown-id="shown" @show="showFile" @delete="deleteFile" @upload="open.upload = true" @changed="load({ quiet: true })" />
        </div>
        <div v-show="tab === 'prints'" class="model__panels" data-test="tab-body-prints">
          <PrintHistoryPanel :prints="model.prints || []" :can-edit="editable" @log="open.print = true" @changed="load({ quiet: true })" />
        </div>
        </div>
      </section>

      <EditModelDialog v-model="open.edit" :model="model" @saved="load({ quiet: true })" />
      <UploadFilesDialog v-model="open.upload" :model-id="model.id" @uploaded="load({ quiet: true })" />
      <ShareDialog v-model="open.share" :model-id="model.id" />
      <CollectionsDialog v-model="open.collections" :model="model" @saved="load({ quiet: true })" />
      <NewVersionDialog v-model="open.version" :model="model" />
      <ChangeOwnerDialog v-model="open.owner" :model="model" @saved="load({ quiet: true })" />
      <DeleteDialog v-model="open.delete" :kind="deleting.kind" :id="deleting.id" :name="deleting.name" @deleted="afterDelete" />
      <LogPrintDialog v-model="open.print" :model-id="model.id" @saved="load({ quiet: true })" />
      <SendToPrinterDialog v-model="open.send" :file="sending" :files="gcodes" :printers="printers" />
    </template>
  </div>
</template>

<style scoped>
.model {
  max-width: var(--ll-page-max-width);
  margin: 0 auto;
  padding: var(--ll-space-5) var(--ll-space-6) var(--ll-space-7);
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.model__crumbs {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-2);
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface-variant));
}
.model__crumbs a {
  color: rgb(var(--v-theme-primary));
  text-decoration: none;
}
.model__crumb-here {
  color: rgb(var(--v-theme-on-surface));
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
  align-items: flex-start;
  gap: var(--ll-space-4);
}
.model__heading {
  flex: 1 1 360px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.model__title {
  margin: 0;
  font-size: 28px;
  font-weight: 700;
  letter-spacing: -0.02em;
  line-height: 1.2;
  overflow-wrap: anywhere;
}
.model__sub {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-2);
  color: rgb(var(--v-theme-on-surface-variant));
}
.model__category {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: rgb(var(--v-theme-on-surface));
  text-decoration: none;
}
.model__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.model__action {
  min-height: 42px;
}
.model__more {
  width: 42px;
  height: 42px;
  border-radius: var(--ll-radius-md);
}
.model__layout {
  display: grid;
  grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
  gap: 20px;
  align-items: start;
}
.model__main {
  min-width: 0;
}
.model__view {
  height: 520px;
}
.model__picture,
.model__none {
  width: 100%;
  height: 100%;
  border-radius: var(--ll-radius-lg);
  background: rgb(var(--v-theme-media));
}
.model__none {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--ll-space-2);
  padding: var(--ll-space-4);
  text-align: center;
  color: #cbd5e1;
}
.model__strip {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 10px;
}
.model__tile {
  min-height: 76px;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  gap: 2px;
  padding: var(--ll-space-2) 10px;
  text-align: left;
  color: rgb(var(--v-theme-on-surface));
  background: rgb(var(--v-theme-surface));
  border: 1px solid rgba(var(--v-border-color), 0.12);
  border-radius: 10px;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
  min-width: 0;
}
.model__tile--on {
  border-color: rgb(var(--v-theme-primary));
}
.model__tile-name {
  font-weight: 600;
  overflow-wrap: anywhere;
}
.model__tile-info {
  font-size: var(--ll-text-xs);
  color: rgb(var(--v-theme-on-surface-variant));
}
.model__side,
.model__more-info {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-4);
}
.model__tab-body {
  min-height: v-bind(tabMinHeight);
}
.model__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--ll-space-4);
  align-items: start;
}
.model__tabs {
  border-bottom: 1px solid rgba(var(--v-border-color), 0.08);
}
.model__panels {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-4);
}
.model__description {
  margin-bottom: var(--ll-space-3);
  line-height: 1.55;
  color: rgba(var(--v-theme-on-surface), 0.87);
}
.model__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.model__facts {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--ll-space-3) var(--ll-space-4);
  padding: var(--ll-space-4);
  border-radius: var(--ll-radius-lg);
  background: rgb(var(--v-theme-surface));
}
.model__fact {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.model__fact-label {
  font-size: var(--ll-text-xs);
  color: rgb(var(--v-theme-on-surface-variant));
}
.model__fact-value {
  font-weight: 500;
  overflow-wrap: anywhere;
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
  .model__layout,
  .model__grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 599px) {
  .model {
    padding: var(--ll-space-3) var(--ll-space-3) var(--ll-space-6);
  }
  .model__title {
    font-size: 24px;
  }
  .model__view {
    height: auto;
    aspect-ratio: 4 / 5;
  }
  .model__strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .model__actions {
    width: 100%;
  }
}
</style>
