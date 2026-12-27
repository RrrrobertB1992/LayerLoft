<!--
  Upload more files to a model, with how far the upload is, as today's Upload Files
  window. Files go to POST /api/models/:id/files. When the files are a model that is
  already in the library, LayerLoft adds them there and this opens that model.
-->
<script setup>
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { mdiCloudUploadOutline } from '@mdi/js';
import { notify } from '../../notice.js';
import { sizeText } from '../../format.js';
import ModelDialog from './ModelDialog.vue';

const props = defineProps({ modelValue: Boolean, modelId: { type: Number, required: true } });
const emit = defineEmits(['update:modelValue', 'uploaded']);
const router = useRouter();

const ACCEPT = '.stl,.gcode,.bgcode,.3mf,.obj,.mtl,.step,.stp,.amf,.glb,.gltf,.bin,.ply,.f3d,.png,.jpg,.jpeg,.gif,.webp,.pdf,.txt,.md';
const MAX = 500 * 1024 * 1024;
const picker = ref(null);
const over = ref(false);
const progress = ref(null);
const error = ref('');

function upload(files) {
  const list = Array.from(files || []);
  if (!list.length || progress.value) return;
  const big = list.find(f => f.size > MAX);
  if (big) { error.value = `"${big.name}" is over the 500 MB limit.`; return; }
  error.value = '';
  const form = new FormData();
  list.forEach(f => form.append('files', f));
  const xhr = new XMLHttpRequest();
  xhr.open('POST', `/api/models/${Number(props.modelId)}/files`);
  xhr.withCredentials = true;
  const csrf = localStorage.getItem('pv_csrf_token');
  if (csrf) xhr.setRequestHeader('X-CSRF-Token', csrf);
  const started = Date.now();
  const total = list.reduce((n, f) => n + f.size, 0);
  progress.value = { percent: 0, loaded: 0, total, speed: 0 };
  xhr.upload.onprogress = e => {
    if (!e.lengthComputable) return;
    const secs = Math.max(0.1, (Date.now() - started) / 1000);
    progress.value = { percent: Math.min(99, Math.round(e.loaded / e.total * 100)), loaded: e.loaded, total: e.total, speed: e.loaded / secs };
  };
  xhr.onload = () => {
    let body = null;
    try { body = JSON.parse(xhr.responseText); } catch (e) { body = null; }
    progress.value = null;
    if (xhr.status < 200 || xhr.status >= 300) { error.value = (body && body.error) || 'The upload failed'; return; }
    emit('update:modelValue', false);
    if (body && body.duplicate) {
      notify(body.message || 'This model is already in your library');
      router.push(`/models/${Number(body.model_id)}`);
      return;
    }
    notify(`${list.length} file${list.length === 1 ? '' : 's'} uploaded`);
    emit('uploaded');
  };
  xhr.onerror = () => { progress.value = null; error.value = 'The connection broke off during the upload'; };
  xhr.send(form);
}

function onPick(e) { upload(e.target.files); e.target.value = ''; }
function onDrop(e) { over.value = false; upload(e.dataTransfer.files); }
</script>

<template>
  <ModelDialog :model-value="props.modelValue" title="Upload Files" @update:model-value="emit('update:modelValue', $event)">
    <button type="button" class="drop" :class="{ 'drop--over': over }" :disabled="Boolean(progress)" data-test="upload-drop" @click="picker.click()" @dragover.prevent="over = true" @dragleave="over = false" @drop.prevent="onDrop">
      <v-icon :icon="mdiCloudUploadOutline" size="40" />
      <span><strong>Choose files</strong> or drop them here</span>
      <span class="drop__types">STL · G-code · BGCODE · 3MF · OBJ · STEP · F3D · Pictures · Documents</span>
    </button>
    <input ref="picker" type="file" multiple :accept="ACCEPT" class="drop__input" data-test="upload-input" @change="onPick">
    <div v-if="progress" class="progress" data-test="upload-progress">
      <div class="progress__row"><span>Uploading…</span><strong>{{ progress.percent }}%</strong></div>
      <v-progress-linear :model-value="progress.percent" color="primary" height="8" rounded />
      <div class="progress__row progress__row--small"><span>{{ sizeText(progress.loaded) }} of {{ sizeText(progress.total) }}</span><span>{{ sizeText(progress.speed) }}/s</span></div>
    </div>
    <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>
  </ModelDialog>
</template>

<style scoped>
.drop {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--ll-space-2);
  padding: var(--ll-space-6) var(--ll-space-4);
  border: 2px dashed rgba(var(--v-border-color), 0.4);
  border-radius: var(--ll-radius-lg);
  color: inherit;
  background: transparent;
  cursor: pointer;
  text-align: center;
}
.drop--over {
  border-color: rgb(var(--v-theme-primary));
  background: rgba(var(--v-theme-primary), 0.08);
}
.drop__types {
  font-size: var(--ll-text-xs);
  color: rgb(var(--v-theme-on-surface-variant));
}
.drop__input {
  display: none;
}
.progress {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-1);
}
.progress__row {
  display: flex;
  justify-content: space-between;
}
.progress__row--small {
  font-size: var(--ll-text-xs);
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
