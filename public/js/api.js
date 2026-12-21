/* ─── API Client ──────────────────────────────────────────────────────── */
const API = {
  async request(url, options = {}) {
    const csrfToken = localStorage.getItem('pv_csrf_token');
    // Don't even try profile calls if no token is present
    if (url.startsWith('/api/auth/') && !['login', 'register', 'forgot-password', 'reset-password', 'logout', 'me', 'oidc'].some(p => url.includes(p)) && !csrfToken) {
      return null;
    }
    const headers = { 'Content-Type': 'application/json', ...options.headers };
    if (csrfToken) headers['X-CSRF-Token'] = csrfToken;

    const res = await fetch(url, {
      credentials: 'same-origin',
      headers,
      ...options,
    });
    if (res.status === 401) {
      if (url.includes('/api/auth/login')) {
        const err = await res.json().catch(() => ({ error: 'Invalid credentials' }));
        throw new Error(err.error || 'Invalid credentials');
      }
      if (url.includes('/api/auth/me')) {
        return null;
      }
      const err = await res.json().catch(() => ({ error: 'Unauthorized - please log in' }));
      const error = new Error(err.error || 'Unauthorized - please log in');
      error.status = 401;
      throw error;
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Request failed' }));
      const error = new Error(err.error || 'Request failed');
      error.status = res.status;
      error.suggested_name = err.suggested_name;
      error.suggested_names = err.suggested_names || (err.suggested_name ? [err.suggested_name] : []);
      throw error;
    }
    return res.json();
  },

  // Auth
  login(username, password) {
    return this.request('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) });
  },
  logout() {
    return this.request('/api/auth/logout', { method: 'POST' });
  },
  register(username, email, password, token = null) {
    return this.request('/api/auth/register', { method: 'POST', body: JSON.stringify({ username, email, password, invite_token: token }) });
  },
  getMe() { return this.request('/api/auth/me'); },
  logoutEverywhere() {
    return this.request('/api/auth/logout-all', { method: 'POST' });
  },
  updateProfile(data) {
    return this.request('/api/auth/profile', { method: 'PUT', body: JSON.stringify(data) });
  },
  generateApiKey(days) {
    return this.request('/api/auth/api-key', { method: 'POST', body: JSON.stringify(days === undefined ? {} : { expires_in_days: days }) });
  },
  forgotPassword(email) {
    return this.request('/api/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) });
  },
  resetPassword(token, password) {
    return this.request('/api/auth/reset-password', { method: 'POST', body: JSON.stringify({ token, password }) });
  },
  getUsers() { return this.request('/api/users'); },
  updateUserRole(userId, role) { return this.request(`/api/users/${userId}/role`, { method: 'PUT', body: JSON.stringify({ role }) }); },
  deleteUser(userId) { return this.request(`/api/users/${userId}`, { method: 'DELETE' }); },
  getRoles() { return this.request('/api/roles'); },
  addRole(role) { return this.request('/api/roles', { method: 'POST', body: JSON.stringify(role) }); },
  updateRole(id, role) { return this.request(`/api/roles/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(role) }); },
  resetRole(id) { return this.request(`/api/roles/${encodeURIComponent(id)}/reset`, { method: 'POST' }); },
  deleteRole(id) { return this.request(`/api/roles/${encodeURIComponent(id)}`, { method: 'DELETE' }); },
  inviteUser(email) { return this.request('/api/auth/invite', { method: 'POST', body: JSON.stringify({ email }) }); },

  // Settings
  getSystemSettings() { return this.request('/api/settings/system'); },
  getStorageInfo() { return this.request('/api/system/storage'); },
  saveSystemSettings(data) { return this.request('/api/settings/system', { method: 'POST', body: JSON.stringify(data) }); },
  getSMTPSettings() { return this.request('/api/settings/smtp'); },
  saveSMTPSettings(data) { return this.request('/api/settings/smtp', { method: 'POST', body: JSON.stringify(data) }); },
  testSMTP(data) { return this.request('/api/settings/smtp/test', { method: 'POST', body: JSON.stringify(data) }); },
  testOidcDiscovery(issuer_url) { return this.request('/api/settings/oidc/test', { method: 'POST', body: JSON.stringify({ issuer_url }) }); },
  getViewMode() { return this.request('/api/settings/view-mode'); },
  // Shows one saved API key, token or password (Owner only, with their password)
  revealSecret(secret, password) {
    return this.request('/api/system/secrets/reveal', { method: 'POST', body: JSON.stringify({ secret, password }) });
  },
  // Reset to stock (Owner only)
  resetToStock(data) {
    return this.request('/api/system/reset-to-stock', { method: 'POST', body: JSON.stringify(data) });
  },
  // Backup & Data Protection (#54, #55, #56)
  getBackups() { return this.request('/api/system/backups'); },
  saveBackupSettings(data) { return this.request('/api/system/backups/settings', { method: 'PUT', body: JSON.stringify(data) }); },
  backupNow() { return this.request('/api/system/backups', { method: 'POST' }); },
  restoreSavedBackup(name, mode) {
    return this.request(`/api/system/backups/${encodeURIComponent(name)}/restore`, { method: 'POST', body: JSON.stringify({ mode }) });
  },
  deleteSavedBackup(name) { return this.request(`/api/system/backups/${encodeURIComponent(name)}`, { method: 'DELETE' }); },
  async infoImport(formData) {
    const res = await fetch('/api/system/info-import', {
      method: 'POST',
      headers: { 'x-csrf-token': localStorage.getItem('pv_csrf_token') || '' },
      credentials: 'same-origin',
      body: formData
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Failed to read the info file');
    }
    return res.json();
  },

  async restoreBackup(formData) {
    const res = await fetch('/api/system/restore', {
      method: 'POST',
      headers: {
        'x-csrf-token': localStorage.getItem('pv_csrf_token') || ''
      },
      credentials: 'same-origin',
      body: formData
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Failed to restore backup');
    }
    return res.json();
  },

  // Library browser
  browseLibrary(browsePath = '') {
    const qs = browsePath ? `?path=${encodeURIComponent(browsePath)}` : '';
    return this.request(`/api/browse${qs}`);
  },
  searchLibrary(q) {
    return this.request(`/api/browse/search?q=${encodeURIComponent(q)}`);
  },
  getFolderTree() { return this.request('/api/browse/tree'); },
  moveItem(source, target) { return this.request('/api/browse/move', { method: 'POST', body: JSON.stringify({ source, target }) }); },
  createFolder(parentPath, folderName) { return this.request('/api/browse/mkdir', { method: 'POST', body: JSON.stringify({ parentPath, folderName }) }); },
  bulkMoveItems(paths, target) { return this.request('/api/browse/bulk-move', { method: 'POST', body: JSON.stringify({ paths, target }) }); },
  bulkDeleteItems(paths) { return this.request('/api/browse/bulk-delete', { method: 'POST', body: JSON.stringify({ paths }) }); },
  bulkTagItems(paths, tags) { return this.request('/api/browse/bulk-tag', { method: 'POST', body: JSON.stringify({ paths, tags }) }); },
  bulkCategoryItems(paths, category_id) { return this.request('/api/browse/bulk-category', { method: 'POST', body: JSON.stringify({ paths, category_id }) }); },

  // Models
  getModels(params = {}) {
    const qs = new URLSearchParams(Object.entries(params).filter(([,v]) => v !== '' && v != null)).toString();
    return this.request(`/api/models${qs ? '?' + qs : ''}`);
  },
  getModel(id) { return this.request(`/api/models/${id}`); },
  get3mfInfo(fileId) { return this.request(`/api/files/${fileId}/3mf-info`); },
  get3mfPictures(fileId) { return this.request(`/api/files/${fileId}/3mf-pictures`); },
  createModel(data) {
    return this.request('/api/models', { method: 'POST', body: JSON.stringify(data) });
  },
  importModelUrl(url) {
    return this.request('/api/models/import', { method: 'POST', body: JSON.stringify({ url }) });
  },
  updateModel(id, data) {
    return this.request(`/api/models/${id}`, { method: 'PUT', body: JSON.stringify(data) });
  },
  deleteModel(id, deleteDisk = false) {
    return this.request(`/api/models/${id}?deleteDisk=${deleteDisk}`, { method: 'DELETE' });
  },
  createVersion(id, data) {
    return this.request(`/api/models/${id}/versions`, { method: 'POST', body: JSON.stringify(data) });
  },
  bulkDeleteModels(ids, deleteDisk = false) {
    return this.request('/api/models/bulk-delete', { method: 'POST', body: JSON.stringify({ ids, deleteDisk }) });
  },
  bulkUpdateModels(ids, data) {
    return this.request('/api/models/bulk-update', { method: 'POST', body: JSON.stringify({ ids, ...data }) });
  },

  // Files
  uploadFiles(modelId, files, options = {}, onProgress = null) {
    return new Promise((resolve, reject) => {
      const form = new FormData();
      for (const f of files) form.append('files', f);
      if (options.parent_folder) form.append('parent_folder', options.parent_folder);
      if (options.create_subfolder !== undefined) form.append('create_subfolder', options.create_subfolder);

      const xhr = new XMLHttpRequest();
      xhr.open('POST', `/api/models/${modelId}/files`);
      xhr.withCredentials = true;

      const csrfToken = localStorage.getItem('pv_csrf_token');
      if (csrfToken) xhr.setRequestHeader('X-CSRF-Token', csrfToken);

      const startTime = Date.now();
      if (xhr.upload && typeof onProgress === 'function') {
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) {
            const percent = Math.min(99, Math.round((e.loaded / e.total) * 100));
            const elapsed = Math.max(0.1, (Date.now() - startTime) / 1000);
            const speed = e.loaded / elapsed; // bytes/sec
            const remaining = Math.max(0, e.total - e.loaded);
            const etaSec = speed > 0 ? Math.round(remaining / speed) : 0;
            
            onProgress({
              percent,
              loaded: e.loaded,
              total: e.total,
              speed,
              etaSec
            });
          }
        };
      }

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            resolve(JSON.parse(xhr.responseText));
          } catch (err) {
            resolve(xhr.responseText);
          }
        } else {
          let errMessage = 'Upload failed';
          try {
            const res = JSON.parse(xhr.responseText);
            if (res.error) errMessage = res.error;
          } catch (e) {}
          reject(new Error(errMessage));
        }
      };

      xhr.onerror = () => reject(new Error('Network error during upload'));
      xhr.send(form);
    });
  },
  async uploadThumbnail(modelId, file) {
    const form = new FormData();
    form.append('thumbnail', file);
    const csrfToken = localStorage.getItem('pv_csrf_token');
    const headers = {};
    if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
    const res = await fetch(`/api/models/${modelId}/thumbnail`, { method: 'POST', body: form, headers, credentials: 'same-origin' });
    if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.error || 'Upload failed'); }
    return res.json();
  },
  // Which axis of a 3D file points up: 'y', 'z', or null for the file type's default.
  setFileUpAxis(fileId, upAxis) {
    return this.request(`/api/files/${fileId}/up-axis`, {
      method: 'PUT',
      body: JSON.stringify({ up_axis: upAxis })
    });
  },
  // The bed check (#59): save a 3D file's measured size, with the up axis it was measured with.
  setFileSize(fileId, size, upAxis) {
    return this.request(`/api/files/${fileId}/size`, {
      method: 'PUT',
      body: JSON.stringify({ ...size, up_axis: upAxis || null })
    });
  },
  // The saved printers' names and bed sizes, for anyone who can see the models (#59).
  getPrinterBeds() { return this.request('/api/printers'); },
  getUnmeasuredFiles() { return this.request('/api/files/unmeasured'); },
  // Admins only (#48): hands a model to another account.
  changeModelOwner(modelId, userId) {
    return this.request(`/api/models/${modelId}/owner`, {
      method: 'PUT',
      body: JSON.stringify({ user_id: userId })
    });
  },
  setPreviewFile(modelId, fileId) {
    return this.request(`/api/models/${modelId}/preview-file`, {
      method: 'PUT',
      body: JSON.stringify({ file_id: fileId })
    });
  },
  deleteFile(id, deleteDisk = false) { 
    return this.request(`/api/files/${id}?deleteDisk=${deleteDisk}`, { method: 'DELETE' }); 
  },

  sendToPrinter(id, printerId, startPrint = false) {
    return this.request(`/api/files/${id}/send-to-printer`, { method: 'POST', body: JSON.stringify({ printer_id: printerId, start_print: !!startPrint }) });
  },

  // Prints
  addPrint(modelId, data) {
    return this.request(`/api/models/${modelId}/prints`, { method: 'POST', body: JSON.stringify(data) });
  },
  deletePrint(id) { return this.request(`/api/prints/${id}`, { method: 'DELETE' }); },

  // Categories, Tags, Materials
  getCategories() { return this.request('/api/categories'); },
  createCategory(data) { return this.request('/api/categories', { method: 'POST', body: JSON.stringify(data) }); },
  updateCategory(id, data) { return this.request(`/api/categories/${id}`, { method: 'PUT', body: JSON.stringify(data) }); },
  deleteCategory(id) { return this.request(`/api/categories/${id}`, { method: 'DELETE' }); },

  getTags() { return this.request('/api/tags'); },
  createTag(data) { return this.request('/api/tags', { method: 'POST', body: JSON.stringify(data) }); },
  updateTag(id, data) { return this.request(`/api/tags/${id}`, { method: 'PUT', body: JSON.stringify(data) }); },
  deleteTag(id) { return this.request(`/api/tags/${id}`, { method: 'DELETE' }); },

  getMaterials() { return this.request('/api/materials'); },
  createMaterial(data) { return this.request('/api/materials', { method: 'POST', body: JSON.stringify(data) }); },
  updateMaterial(id, data) { return this.request(`/api/materials/${id}`, { method: 'PUT', body: JSON.stringify(data) }); },
  deleteMaterial(id) { return this.request(`/api/materials/${id}`, { method: 'DELETE' }); },

  // Projects / Collections
  getProjects() { return this.request('/api/projects'); },
  getProject(id) { return this.request(`/api/projects/${id}`); },
  createProject(data) { return this.request('/api/projects', { method: 'POST', body: JSON.stringify(data) }); },
  updateProject(id, data) { return this.request(`/api/projects/${id}`, { method: 'PUT', body: JSON.stringify(data) }); },
  deleteProject(id) { return this.request(`/api/projects/${id}`, { method: 'DELETE' }); },
  bulkDeleteProjects(projectIds) { return this.request('/api/projects/bulk-delete', { method: 'POST', body: JSON.stringify({ project_ids: projectIds }) }); },
  bulkSetProjectsVisibility(projectIds, visibility) { return this.request('/api/projects/bulk-visibility', { method: 'POST', body: JSON.stringify({ project_ids: projectIds, visibility }) }); },
  addModelToProject(projectId, modelId) { return this.request(`/api/projects/${projectId}/models`, { method: 'POST', body: JSON.stringify({ model_id: modelId }) }); },
  syncModelProjects(modelId, projectIds) { return this.request(`/api/models/${modelId}/projects`, { method: 'PUT', body: JSON.stringify({ project_ids: projectIds }) }); },
  bulkAddModelsToProject(projectId, modelIds) { return this.request(`/api/projects/${projectId}/models/bulk`, { method: 'POST', body: JSON.stringify({ model_ids: modelIds }) }); },
  bulkRemoveModelsFromProject(projectId, modelIds) { return this.request(`/api/projects/${projectId}/models/bulk-remove`, { method: 'POST', body: JSON.stringify({ model_ids: modelIds }) }); },
  removeModelFromProject(projectId, modelId) { return this.request(`/api/projects/${projectId}/models/${modelId}`, { method: 'DELETE' }); },
  // How many models a smart collection's rules find now (#53).
  previewSmartCollection(smartRules) { return this.request('/api/projects/smart-preview', { method: 'POST', body: JSON.stringify({ smart_rules: smartRules }) }); },

  // Sharing
  createShare(modelId, expiresDays) { return this.request('/api/shares', { method: 'POST', body: JSON.stringify({ model_id: modelId, expires_days: expiresDays }) }); },
  getSharedModel(slug) { return this.request(`/api/shares/${slug}`); },

  // Stats & System
  getStats() { return this.request('/api/stats'); },
  getUpdateStatus() { return this.request('/api/system/updates'); },
  getSystemLogs() { return this.request('/api/system/logs'); },
  clearSystemLogs() { return this.request('/api/system/logs', { method: 'DELETE' }); },
  getPublicConfig() { return this.request('/api/system/public-config'); },
  getBlockedIps() { return this.request('/api/system/blocked-ips'); },
  unblockIp(ip) { return this.request('/api/system/unblock-ip', { method: 'POST', body: JSON.stringify({ ip }) }); },
  scanDuplicates() { return this.request('/api/system/duplicates'); },
  startFolderImport(path) { return this.request('/api/store/import-folder', { method: 'POST', body: JSON.stringify({ path }) }); },
  getFolderImportStatus() { return this.request('/api/store/import-folder/status'); },
  getStoreCheck() { return this.request('/api/store/check'); },
  startStoreCheck() { return this.request('/api/store/check', { method: 'POST' }); },
  addBackToLibrary(hashes) { return this.request('/api/store/check/add-back', { method: 'POST', body: JSON.stringify({ hashes }) }); },
  cancelFolderImport() { return this.request('/api/store/import-folder/cancel', { method: 'POST' }); },
  getSortingRules() { return this.request('/api/store/sorting-rules'); },
  sortUnsortedModels() { return this.request('/api/store/sort-unsorted', { method: 'POST' }); },
  getAdoptLibraryStatus() { return this.request('/api/store/adopt-library/status'); },
  startAdoptLibrary() { return this.request('/api/store/adopt-library', { method: 'POST' }); },
  getReleaseNotes() { return this.request('/api/system/release-notes'); },
  pingMcp() { return this.request('/api/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method: 'ping' }) }); },
  getMcpTools() { return this.request('/api/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method: 'tools/list' }) }); }
};
