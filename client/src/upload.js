// Uploading files to a model (POST /api/models/:id/files), with how far it is, for
// the New model window. The server takes up to 20 files a request, so more are sent
// 20 at a time. Resolves with the server's answer (the last batch's).
export const ACCEPT = '.stl,.gcode,.bgcode,.3mf,.obj,.mtl,.step,.stp,.amf,.glb,.gltf,.bin,.ply,.f3d,.png,.jpg,.jpeg,.gif,.webp,.pdf,.txt,.md';
export const MAX_FILE = 500 * 1024 * 1024;
const BATCH = 20;

function sendBatch(modelId, files, onProgress, done, total, started) {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    files.forEach(f => form.append('files', f));
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/models/${Number(modelId)}/files`);
    xhr.withCredentials = true;
    const csrf = localStorage.getItem('pv_csrf_token');
    if (csrf) xhr.setRequestHeader('X-CSRF-Token', csrf);
    xhr.upload.onprogress = e => {
      if (!e.lengthComputable || !onProgress) return;
      const loaded = done + e.loaded * (files.reduce((n, f) => n + f.size, 0) / Math.max(1, e.total));
      const secs = Math.max(0.1, (Date.now() - started) / 1000);
      const speed = loaded / secs;
      onProgress({ percent: Math.min(99, Math.round(loaded / Math.max(1, total) * 100)), loaded, total, speed, eta: speed ? Math.round((total - loaded) / speed) : 0 });
    };
    xhr.onload = () => {
      let body = null;
      try { body = JSON.parse(xhr.responseText); } catch (e) { body = null; }
      if (xhr.status >= 200 && xhr.status < 300) resolve(body || {});
      else {
        const error = new Error((body && body.error) || 'The upload failed');
        error.status = xhr.status;
        reject(error);
      }
    };
    xhr.onerror = () => reject(new Error('The connection broke off during the upload'));
    xhr.send(form);
  });
}

export async function uploadFiles(modelId, files, onProgress = null) {
  const list = Array.from(files || []);
  const total = list.reduce((n, f) => n + f.size, 0);
  const started = Date.now();
  let done = 0;
  let answer = {};
  for (let i = 0; i < list.length; i += BATCH) {
    const part = list.slice(i, i + BATCH);
    answer = await sendBatch(modelId, part, onProgress, done, total, started);
    done += part.reduce((n, f) => n + f.size, 0);
    // The files were a model already in the library: they went there, so stop.
    if (answer && answer.duplicate) break;
  }
  return answer;
}
