<!--
  New model (#67), with everything today's New Model window has: Add from link (a
  Thingiverse link, when it is turned on), the files (picked or dropped, 500 MB each
  at most) with a small picture of each made in this browser, Suggest with AI (from
  one file's picture, the name and the file names, with a suggested name and Undo),
  the name, category, source, creator, license, custom fields, description with a
  preview, print tips and tags, a name that is taken with names to use instead, and
  the upload with how far it is. The new model's page opens when it is made.
-->
<script setup>
import { computed, nextTick, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { mdiPlus, mdiClose, mdiCloudUploadOutline, mdiCreationOutline, mdiLinkVariant, mdiUndo } from '@mdi/js';
import { api } from '../../api.js';
import { notify } from '../../notice.js';
import { renderMarkdown } from '../../markdown.js';
import { countOf, sizeText } from '../../format.js';
import { can, loadSession } from '../../session.js';
import { ACCEPT, MAX_FILE, uploadFiles } from '../../upload.js';
import { extOf, hasPicture, pictureOf } from '../../viewer/localPictures.js';
import ModelDialog from '../model/ModelDialog.vue';

const props = defineProps({
  modelValue: Boolean,
  // Opened from Add from link: the link box has the cursor.
  link: { type: Boolean, default: false }
});
const emit = defineEmits(['update:modelValue', 'created']);
const router = useRouter();

const LICENSES = ['CC BY 4.0', 'CC BY-SA 4.0', 'CC BY-NC 4.0', 'CC BY-NC-SA 4.0', 'CC BY-ND 4.0', 'CC BY-NC-ND 4.0', 'CC0 1.0', 'GPL 3.0', 'MIT', 'Standard Digital File License'];
const form = ref(null);
const f = ref({});
const categories = ref([]);
const allTags = ref([]);
const descTab = ref('write');
const error = ref('');
const names = ref([]); // names to use instead of one that is taken
const saving = ref(false);
const progress = ref(null);

// ── Add from link ──
const linkOn = ref(false);
const linkUrl = ref('');
const linkBusy = ref(false);
const linkError = ref('');
const linkBox = ref(null);

// ── Files, each with its picture ──
let uid = 0;
const files = ref([]); // { uid, file, state: 'loading' | 'ready' | 'none', picture }
const over = ref(false);
const picker = ref(null);
const fileError = ref('');

// ── Suggest with AI ──
const ai = ref(null); // /api/ai/status
const aiPicture = ref(null); // the uid of the file whose picture the AI gets
const aiBusy = ref(false);
const aiNote = ref('');
const aiNoteError = ref(false);
const aiName = ref('');
const undo = ref(null);

watch(() => props.modelValue, async open => {
  if (!open) return;
  f.value = { name: '', category_id: null, source_url: '', creator: '', license: '', fields: [], description: '', print_tips: '', tags: [] };
  files.value = [];
  error.value = '';
  names.value = [];
  descTab.value = 'write';
  progress.value = null;
  linkUrl.value = '';
  linkError.value = '';
  aiPicture.value = null;
  aiNote.value = '';
  aiName.value = '';
  undo.value = null;
  const [cats, tags, sites, status] = await Promise.all([
    api('/api/categories').catch(() => []),
    api('/api/tags').catch(() => []),
    api('/api/model-sites/status').catch(() => null),
    can('editOwnModels') || can('editAnyModel') || can('upload') ? api('/api/ai/status').catch(() => null) : Promise.resolve(null)
  ]);
  categories.value = (cats || []).map(c => ({ title: c.name, value: c.id }));
  allTags.value = (tags || []).map(t => t.name);
  linkOn.value = Boolean(sites && sites.thingiverse);
  ai.value = status && status.available ? status : null;
  await nextTick();
  if (props.link && linkBox.value) linkBox.value.focus();
}, { immediate: true });

function close() {
  if (saving.value || linkBusy.value) return;
  emit('update:modelValue', false);
}

async function addFromLink() {
  const url = linkUrl.value.trim();
  if (!url) { linkError.value = 'Paste the link of a Thingiverse thing first.'; return; }
  linkError.value = '';
  linkBusy.value = true;
  try {
    const body = { url };
    if (f.value.category_id) body.category_id = f.value.category_id;
    const r = await api('/api/model-sites/import', { method: 'POST', body: JSON.stringify(body) });
    const skipped = (r.skipped || []).map(s => `${s.name} (${s.reason})`);
    notify(r.duplicate ? (r.message || 'This model is already in your library') : `Added "${r.name}" from Thingiverse${skipped.length ? `. Not added: ${skipped.join('; ')}` : ''}`);
    linkBusy.value = false;
    emit('update:modelValue', false);
    emit('created', r.model_id);
    loadSession();
    router.push(`/models/${Number(r.model_id)}`);
  } catch (e) {
    linkError.value = e.status === 401 ? "You're not logged in anymore. Log in again to add this model." : (e.message || 'The model could not be added.');
    linkBusy.value = false;
  }
}

function addFiles(list) {
  fileError.value = '';
  for (const file of Array.from(list || [])) {
    if (file.size > MAX_FILE) { fileError.value = `"${file.name}" is over the 500 MB limit.`; continue; }
    const item = { uid: ++uid, file, state: hasPicture(file) ? 'loading' : 'none', picture: null };
    files.value.push(item);
    if (item.state === 'loading') {
      pictureOf(file).then(picture => {
        const it = files.value.find(x => x.uid === item.uid);
        if (!it) return;
        it.picture = picture;
        it.state = picture ? 'ready' : 'none';
        if (picture && !aiPicture.value) aiPicture.value = it.uid;
      });
    }
  }
}
function onPick(e) { addFiles(e.target.files); e.target.value = ''; }
function onDrop(e) { over.value = false; addFiles(e.dataTransfer.files); }
function removeFile(item) {
  files.value = files.value.filter(x => x.uid !== item.uid);
  if (aiPicture.value === item.uid) aiPicture.value = (files.value.find(x => x.picture) || {}).uid || null;
}
function pickPicture(item) { if (item.picture) aiPicture.value = item.uid; }
const typeText = item => (extOf(item.file) || '?').slice(0, 5).toUpperCase();

const making = computed(() => files.value.some(x => x.state === 'loading'));
const aiFile = computed(() => files.value.find(x => x.uid === aiPicture.value && x.picture) || null);
const aiHint = computed(() => {
  if (making.value) return 'Making pictures of the files…';
  if (aiFile.value) return `Looks at the picture of ${aiFile.value.file.name}${files.value.filter(x => x.picture).length > 1 ? ' (click another picture to use that one)' : ''}.`;
  if (files.value.length) return 'No picture could be made, so the AI only gets the name and file names.';
  return 'Add a file or type a name first.';
});

async function suggest(provider) {
  const name = String(f.value.name || '').trim();
  const fileNames = files.value.map(x => x.file.name);
  if (!name && !fileNames.length) { aiNoteError.value = false; aiNote.value = 'Add a file or type a name first.'; return; }
  aiBusy.value = true;
  aiNoteError.value = false;
  aiNote.value = 'Asking the AI…';
  try {
    const fd = new FormData();
    fd.append('name', name);
    fd.append('description', f.value.description || '');
    fd.append('file_names', JSON.stringify(fileNames));
    if (provider) fd.append('provider', provider);
    const pic = aiFile.value;
    if (pic) fd.append('image', await (await fetch(pic.picture)).blob(), 'picture.jpg');
    const headers = {};
    const csrf = localStorage.getItem('pv_csrf_token');
    if (csrf) headers['X-CSRF-Token'] = csrf;
    const res = await fetch('/api/ai/suggest-draft', { method: 'POST', body: fd, headers, credentials: 'same-origin' });
    const r = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(r.error || 'Could not get suggestions');
    if (!props.modelValue) return;
    applyDraft(r, pic);
  } catch (e) {
    aiNoteError.value = true;
    aiNote.value = e.message || 'Could not get suggestions';
  } finally {
    aiBusy.value = false;
  }
}

/** Puts the suggestions into the form: an empty description and category are filled, tags added, a name offered. */
function applyDraft(r, pic) {
  const u = { description: null, tags: [...f.value.tags], category: undefined };
  const changes = [];
  if (r.description && !String(f.value.description || '').trim()) {
    u.description = f.value.description;
    f.value.description = r.description;
    changes.push('a description');
  }
  const wanted = (r.tags || []).map(t => t.name).filter(Boolean);
  const have = new Set(f.value.tags.map(t => String(t).toLowerCase()));
  const added = wanted.filter(t => !have.has(t.toLowerCase()));
  if (added.length) f.value.tags = [...f.value.tags, ...added];
  if (wanted.length) changes.push(countOf(wanted.length, 'tag'));
  let missing = '';
  if (r.category && !f.value.category_id) {
    const hit = categories.value.find(c => c.title.toLowerCase() === String(r.category.name).toLowerCase());
    if (hit) { u.category = f.value.category_id; f.value.category_id = hit.value; changes.push(`the category ${hit.title}`); } else missing = r.category.name;
  }
  aiName.value = r.name && r.name !== String(f.value.name || '').trim() ? r.name : '';
  undo.value = changes.length ? u : null;
  const parts = [changes.length ? `Added ${changes.join(', ')}` : 'Nothing new to add'];
  parts.push(`suggested by ${r.provider}${r.used_picture && pic ? `, from the picture of ${pic.file.name}` : ', with no picture'}`);
  if (missing) parts.push(`the category "${missing}" isn't in your list yet`);
  if (r.skipped) parts.push(`tried first and failed: ${String(r.skipped).replace(/\.$/, '')}`);
  aiNote.value = `${parts.join('; ')}. Look it over before you create the model.`;
}
function useName() {
  f.value.name = aiName.value;
  aiName.value = '';
}
function undoDraft() {
  const u = undo.value;
  if (!u) return;
  if (u.description !== null) f.value.description = u.description;
  f.value.tags = u.tags;
  if (u.category !== undefined) f.value.category_id = u.category;
  undo.value = null;
  aiNote.value = '';
}

function useSuggestedName(name) {
  f.value.name = name;
  names.value = [];
  error.value = '';
}

async function create() {
  const { valid } = await form.value.validate();
  if (!valid) return;
  saving.value = true;
  error.value = '';
  names.value = [];
  try {
    const custom = {};
    for (const r of f.value.fields) if (r.key.trim()) custom[r.key.trim()] = r.value.trim();
    // A tag that is already in the library goes by its id; a new one by its name, as NEW:name.
    const ids = new Map((await api('/api/tags').catch(() => [])).map(t => [t.name.toLowerCase(), t.id]));
    const tags = [...new Set(f.value.tags.map(t => String(t).trim()).filter(Boolean))].map(t => ids.get(t.toLowerCase()) || `NEW:${t}`);
    const model = await api('/api/models', {
      method: 'POST',
      body: JSON.stringify({
        name: f.value.name.trim(),
        description: f.value.description,
        print_tips: f.value.print_tips,
        source_url: f.value.source_url.trim(),
        creator: f.value.creator.trim(),
        license: f.value.license ? String(f.value.license).trim() : '',
        category_id: f.value.category_id || null,
        custom_meta: custom,
        tags
      })
    });
    let to = model.id;
    if (files.value.length) {
      progress.value = { percent: 0, loaded: 0, total: files.value.reduce((n, x) => n + x.file.size, 0), speed: 0, eta: 0 };
      try {
        const r = await uploadFiles(model.id, files.value.map(x => x.file), p => { progress.value = p; });
        if (r && r.duplicate) {
          // The same model is already in the library: the files went to it instead.
          notify(r.message || 'This model is already in your library');
          to = Number(r.model_id);
        } else notify(`Model created with ${countOf(files.value.length, 'file')}`);
      } catch (e) {
        notify(`Model created, but the files didn't upload: ${e.message}`, 'error');
      }
    } else notify('Model created');
    saving.value = false;
    emit('update:modelValue', false);
    emit('created', to);
    // Sorting may have put the new model in a category that wasn't there yet.
    loadSession();
    router.push(`/models/${Number(to)}`);
  } catch (e) {
    if (e.status === 401) error.value = "You're not logged in anymore. Log in again to create this model.";
    else if (e.status === 409) {
      error.value = e.message || 'A model with this name already exists.';
      const body = e.body || {};
      names.value = body.suggested_names || (body.suggested_name ? [body.suggested_name] : []);
    } else error.value = e.message;
    saving.value = false;
  } finally {
    progress.value = null;
  }
}
const progressText = computed(() => {
  const p = progress.value;
  if (!p) return '';
  const eta = p.eta > 0 ? `, about ${p.eta < 60 ? `${p.eta} s` : `${Math.round(p.eta / 60)} min`} left` : '';
  return `Uploading ${sizeText(p.loaded)} of ${sizeText(p.total)}${p.speed ? ` at ${sizeText(p.speed)}/s` : ''}${eta}`;
});
</script>

<template>
  <ModelDialog :model-value="props.modelValue" title="New Model" large @update:model-value="!$event && close()">
    <div v-if="linkOn" class="new__link" data-test="new-link">
      <label class="new__label" for="new-link-input">Add from link</label>
      <div class="new__link-row">
        <v-text-field id="new-link-input" ref="linkBox" v-model="linkUrl" inputmode="url" placeholder="https://www.thingiverse.com/thing:12345" hide-details density="comfortable" :prepend-inner-icon="mdiLinkVariant" :disabled="linkBusy" data-test="new-link-input" @keydown.enter.prevent="addFromLink" />
        <v-btn color="primary" variant="flat" :loading="linkBusy" class="new__link-btn" data-test="new-link-add" @click="addFromLink">Add</v-btn>
      </div>
      <p class="new__hint">Paste a Thingiverse link to add the model with its name, description, creator, license, tags, pictures and files. Or fill in the form below.</p>
      <v-alert v-if="linkError" type="error" variant="tonal" density="compact" data-test="new-link-error">{{ linkError }}</v-alert>
    </div>
    <v-alert v-else-if="props.link" type="info" variant="tonal" density="compact" data-test="new-link-off">Add from link is turned off. An admin turns it on in Settings, Model sites, and each person saves their own App Token in My model site token.</v-alert>

    <v-form ref="form" class="new" @submit.prevent="create">
      <div class="new__group">
        <span class="new__label">Files (optional)</span>
        <button type="button" class="new__drop" :class="{ 'new__drop--over': over }" :disabled="saving" data-test="new-drop" @click="picker.click()" @dragover.prevent="over = true" @dragleave="over = false" @drop.prevent="onDrop">
          <v-icon :icon="mdiCloudUploadOutline" size="36" />
          <span><strong>Click to browse</strong> or drop files here</span>
          <span class="new__hint">STL · G-code · BGCODE · 3MF · OBJ · STEP · F3D · pictures · documents, 500 MB each at most</span>
        </button>
        <input ref="picker" type="file" multiple :accept="ACCEPT" class="new__picker" data-test="new-files" @change="onPick">
        <v-alert v-if="fileError" type="error" variant="tonal" density="compact" data-test="new-file-error">{{ fileError }}</v-alert>
        <div v-if="files.length" class="new__files" data-test="new-file-list">
          <div v-for="item in files" :key="item.uid" class="new__file" :data-file="item.file.name" data-test="new-file">
            <button type="button" class="new__thumb" :class="{ 'new__thumb--picked': ai && aiPicture === item.uid }" :disabled="!item.picture" :title="item.picture ? 'Use this picture for Suggest with AI' : 'No picture for this kind of file'" data-test="new-file-picture" @click="pickPicture(item)">
              <img v-if="item.picture" :src="item.picture" alt="">
              <v-progress-circular v-else-if="item.state === 'loading'" indeterminate size="20" width="2" />
              <span v-else>{{ typeText(item) }}</span>
            </button>
            <span class="new__file-name" :title="item.file.name">{{ item.file.name }}</span>
            <span class="new__hint">{{ sizeText(item.file.size) }}</span>
            <v-btn icon variant="text" size="small" :aria-label="`Remove ${item.file.name}`" :disabled="saving" data-test="new-file-remove" @click="removeFile(item)"><v-icon :icon="mdiClose" /></v-btn>
          </div>
        </div>
        <div v-if="ai" class="new__ai" data-test="new-ai">
          <v-btn variant="tonal" :prepend-icon="mdiCreationOutline" :loading="aiBusy" :disabled="making || saving" data-test="new-ai-suggest" @click="suggest()">Suggest with AI</v-btn>
          <template v-if="(ai.providers || []).length > 1">
            <span class="new__hint">or ask only</span>
            <v-btn v-for="p in ai.providers" :key="p.id" variant="text" size="small" :disabled="aiBusy || making || saving" :data-test="`new-ai-ask-${p.id}`" @click="suggest(p.id)">{{ p.label }}</v-btn>
          </template>
          <span class="new__hint new__ai-note" :class="{ 'new__ai-note--error': aiNoteError }" data-test="new-ai-note">{{ aiNote || aiHint }}</span>
          <v-btn v-if="undo" variant="text" size="small" :prepend-icon="mdiUndo" data-test="new-ai-undo" @click="undoDraft">Undo</v-btn>
        </div>
      </div>

      <v-text-field v-model="f.name" label="Name" :rules="[v => Boolean(v && v.trim()) || 'A model needs a name']" maxlength="500" placeholder="e.g. Phone stand v2" :autofocus="!props.link" data-test="new-name" />
      <div v-if="aiName" class="new__suggested" data-test="new-ai-name">Suggested name: <v-btn variant="text" size="small" color="primary" data-test="new-ai-name-use" @click="useName">{{ aiName }}</v-btn></div>
      <v-select v-model="f.category_id" :items="categories" label="Category" clearable placeholder="No category" data-test="new-category" />
      <v-text-field v-model="f.source_url" label="Source address (optional)" type="url" placeholder="https://www.printables.com/..." data-test="new-source" />
      <div class="new__pair">
        <v-text-field v-model="f.creator" label="Creator (optional)" maxlength="200" placeholder="Who designed it" data-test="new-creator" />
        <v-combobox v-model="f.license" :items="LICENSES" label="License (optional)" maxlength="200" data-test="new-license" />
      </div>

      <div class="new__group">
        <span class="new__label">Custom fields (optional)</span>
        <div v-for="(r, i) in f.fields" :key="i" class="new__field" data-test="new-custom-field">
          <v-text-field v-model="r.key" label="Field" maxlength="100" density="compact" hide-details placeholder="e.g. Designer" />
          <v-text-field v-model="r.value" label="Value" maxlength="1000" density="compact" hide-details />
          <v-btn icon variant="text" size="small" aria-label="Remove this field" @click="f.fields.splice(i, 1)"><v-icon :icon="mdiClose" /></v-btn>
        </div>
        <v-btn variant="tonal" size="small" :prepend-icon="mdiPlus" class="new__add" data-test="new-add-field" @click="f.fields.push({ key: '', value: '' })">Add field</v-btn>
      </div>

      <div class="new__group">
        <div class="new__label-row">
          <span class="new__label">Description (Markdown)</span>
          <v-btn-toggle v-model="descTab" mandatory density="compact" variant="text">
            <v-btn value="write" size="small">Write</v-btn>
            <v-btn value="preview" size="small" data-test="new-preview">Preview</v-btn>
          </v-btn-toggle>
        </div>
        <v-textarea v-if="descTab === 'write'" v-model="f.description" rows="4" auto-grow placeholder="Describe this model with Markdown: lists, links, pictures..." data-test="new-description" />
        <!-- eslint-disable-next-line vue/no-v-html -- escaped by renderMarkdown -->
        <div v-else class="new__preview markdown" data-test="new-description-preview" v-html="renderMarkdown(f.description) || '<em>No description yet.</em>'" />
      </div>
      <v-textarea v-model="f.print_tips" label="Print tips" rows="3" auto-grow placeholder="Recommended settings, supports needed, and so on" data-test="new-tips" />
      <v-combobox v-model="f.tags" :items="allTags" label="Tags" multiple chips closable-chips hint="Pick tags, or type a new one and press Enter" persistent-hint data-test="new-tags" />

      <v-alert v-if="error" type="error" variant="tonal" data-test="new-error">
        {{ error }}
        <div v-if="names.length" class="new__names" data-test="new-names">
          <span>Use instead:</span>
          <v-btn v-for="n in names" :key="n" variant="outlined" size="small" data-test="new-name-instead" @click="useSuggestedName(n)">{{ n }}</v-btn>
        </div>
      </v-alert>
      <div v-if="progress" class="new__progress" data-test="new-progress">
        <v-progress-linear :model-value="progress.percent" color="primary" height="8" rounded />
        <span class="new__hint">{{ progressText }}</span>
      </div>
    </v-form>
    <template #actions>
      <v-btn variant="text" :disabled="saving" @click="close">Cancel</v-btn>
      <v-btn color="primary" variant="flat" :loading="saving" data-test="new-create" @click="create">Create model</v-btn>
    </template>
  </ModelDialog>
</template>

<style scoped>
.new {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
}
.new__link {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
  padding: var(--ll-space-3) var(--ll-space-4);
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: var(--ll-radius-md);
}
.new__link-row {
  display: flex;
  gap: var(--ll-space-2);
  align-items: center;
}
.new__link-btn {
  min-height: var(--ll-touch-target);
}
.new__group {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
  margin-bottom: var(--ll-space-3);
}
.new__label {
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.new__label-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.new__hint {
  margin: 0;
  font-size: var(--ll-text-xs);
  color: rgb(var(--v-theme-on-surface-variant));
}
.new__drop {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--ll-space-1);
  padding: var(--ll-space-5) var(--ll-space-3);
  border: 2px dashed rgba(var(--v-border-color), 0.4);
  border-radius: var(--ll-radius-lg);
  background: transparent;
  color: rgb(var(--v-theme-on-surface));
  cursor: pointer;
  text-align: center;
}
.new__drop--over,
.new__drop:hover {
  border-color: rgb(var(--v-theme-primary));
  background: rgba(var(--v-theme-primary), 0.06);
}
.new__picker {
  display: none;
}
.new__files {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-1);
}
.new__file {
  display: grid;
  grid-template-columns: 48px minmax(0, 1fr) auto auto;
  align-items: center;
  gap: var(--ll-space-2);
}
.new__thumb {
  width: 48px;
  height: 48px;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border: 2px solid transparent;
  border-radius: var(--ll-radius-md);
  background: rgb(var(--v-theme-media));
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: var(--ll-text-xs);
  font-weight: 600;
}
.new__thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.new__thumb--picked {
  border-color: rgb(var(--v-theme-primary));
}
.new__file-name {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.new__ai {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-2);
}
.new__ai-note {
  flex: 1 1 220px;
  font-size: var(--ll-text-sm);
}
.new__ai-note--error {
  color: rgb(var(--v-theme-error));
}
.new__suggested {
  margin-top: calc(-1 * var(--ll-space-2));
  font-size: var(--ll-text-sm);
}
.new__pair {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--ll-space-3);
}
.new__field {
  display: grid;
  grid-template-columns: 1fr 2fr auto;
  gap: var(--ll-space-2);
  align-items: center;
}
.new__add {
  align-self: flex-start;
}
.new__preview {
  padding: var(--ll-space-3);
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: var(--ll-radius-md);
  min-height: 96px;
}
.new__names {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ll-space-2);
  margin-top: var(--ll-space-2);
}
.new__progress {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-1);
}
@media (max-width: 599px) {
  .new__pair {
    grid-template-columns: 1fr;
    gap: 0;
  }
  .new__field {
    grid-template-columns: 1fr 1fr auto;
  }
}
</style>
