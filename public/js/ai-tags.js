/* ─── AI tag suggestions (issue #60) ─────────────────────────────────────
   The "Suggest tags" button on a model's page and for selected models, the
   suggestion chips, and the AI section of Settings. The AI itself is called by
   the server (/api/ai), so no API key ever reaches the browser. Nothing is given
   to a model until a suggestion is accepted here. */

Object.assign(API, {
  getAiStatus() { return this.request('/api/ai/status'); },
  getAiSettings() { return this.request('/api/ai/settings'); },
  saveAiSettings(data) { return this.request('/api/ai/settings', { method: 'PUT', body: JSON.stringify(data) }); },
  getAiSuggestions(modelId) { return this.request(`/api/ai/models/${modelId}/suggestions`); },
  suggestTags(modelId) { return this.request(`/api/ai/models/${modelId}/suggestions`, { method: 'POST' }); },
  acceptAiSuggestion(modelId, data) { return this.request(`/api/ai/models/${modelId}/suggestions/accept`, { method: 'POST', body: JSON.stringify(data) }); },
  ignoreAiSuggestion(modelId, data) { return this.request(`/api/ai/models/${modelId}/suggestions/ignore`, { method: 'POST', body: JSON.stringify(data) }); },
  clearAiSuggestions(modelId) { return this.request(`/api/ai/models/${modelId}/suggestions`, { method: 'DELETE' }); }
});

Object.assign(UI, {
  aiIcon(size = 15) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle;margin-right:6px"><path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z"/></svg>`;
  },

  /** Where the model page's AI panel goes. It is filled once the page knows whether AI is turned on. */
  aiSuggestSlot(model) {
    return `<div id="ai-suggest-slot" data-model-id="${Number(model.id)}"></div>`;
  },

  /** One suggestion: its name, with buttons to accept or ignore it. where is 'page' or 'bulk'. */
  aiChip(modelId, kind, item, where) {
    const label = kind === 'category' ? `Category: ${item.name}` : item.name;
    const arg = `${Number(modelId)}, '${kind}', ${this.jsArg(item.name)}, '${where}'`;
    return `<span class="ai-chip" data-ai-kind="${kind}" data-ai-name="${this.esc(item.name)}" style="display:inline-flex;align-items:center;gap:6px;padding:3px 4px 3px 10px;border:1px dashed var(--accent-cyan);border-radius:999px;font-size:.78rem;color:var(--text-primary);background:var(--bg-tertiary)">
        <span class="ai-chip-name">${this.esc(label)}</span>${item.existing ? '' : '<span class="ai-chip-new" title="Not in your library yet" style="font-size:.65rem;color:var(--text-muted)">new</span>'}
        <button type="button" class="btn btn-ghost btn-xs ai-chip-accept" title="Accept" aria-label="Accept ${this.esc(label)}" onclick="App.acceptAiSuggestion(${arg})" style="padding:2px 6px;color:var(--success, #10b981)">✓</button>
        <button type="button" class="btn btn-ghost btn-xs ai-chip-ignore" title="Ignore" aria-label="Ignore ${this.esc(label)}" onclick="App.ignoreAiSuggestion(${arg})" style="padding:2px 6px;color:var(--text-muted)">✕</button>
      </span>`;
  },

  /** The chips and status line of one model's suggestions. */
  aiSuggestionsBody(modelId, view, where = 'page') {
    view = view || {};
    if (view.running || view.busy) return '<div class="ai-status" style="color:var(--text-muted);font-size:.85rem">Asking the AI…</div>';
    if (view.status === 'waiting') return '<div class="ai-status" style="color:var(--text-muted);font-size:.85rem">Suggestions for this new model are made once it has its picture.</div>';
    const chips = [
      ...(view.tags || []).map(t => this.aiChip(modelId, 'tag', t, where)),
      ...(view.category ? [this.aiChip(modelId, 'category', view.category, where)] : [])
    ];
    let html = '';
    if (view.error && (view.status === 'failed' || where === 'bulk')) {
      html += `<div class="ai-error" style="color:var(--accent-pink, #ec4899);font-size:.85rem;margin-bottom:${chips.length ? '10px' : '0'}">${this.esc(view.error)}</div>`;
    }
    if (chips.length) {
      html += `<div class="ai-chips" style="display:flex;flex-wrap:wrap;gap:8px">${chips.join('')}</div>`;
      html += `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:10px;font-size:.75rem;color:var(--text-muted)">
          ${view.provider ? `<span>Suggested by ${this.esc(view.provider)}. Nothing is saved until you accept it.</span>` : '<span>Nothing is saved until you accept it.</span>'}
          <button type="button" class="btn btn-ghost btn-xs" onclick="App.acceptAllAiSuggestions(${Number(modelId)}, '${where}')">Accept all</button>
          <button type="button" class="btn btn-ghost btn-xs" onclick="App.ignoreAllAiSuggestions(${Number(modelId)}, '${where}')">Ignore all</button>
        </div>`;
    } else if (!view.error && where === 'page') {
      html += '<div class="ai-status" style="color:var(--text-muted);font-size:.85rem">Suggest tags has the AI look at this model\'s picture, name and description. Nothing is saved until you accept a suggestion.</div>';
    } else if (!view.error) {
      html += '<div class="ai-status" style="color:var(--text-muted);font-size:.85rem">No new tags to suggest.</div>';
    }
    return html;
  },

  /** The model page's AI panel. */
  aiSuggestPanel(modelId, view) {
    const busy = view && (view.running || view.busy);
    return `
      <div class="glass-panel" id="ai-suggest-panel" style="margin-bottom:24px">
        <div class="panel-header">
          <div class="panel-title">${this.aiIcon()}AI Tag Suggestions</div>
          <button type="button" class="btn btn-secondary btn-sm" id="ai-suggest-btn" onclick="App.suggestTags(${Number(modelId)})" ${busy ? 'disabled' : ''}>Suggest tags</button>
        </div>
        <div class="panel-body" id="ai-suggest-body">${this.aiSuggestionsBody(modelId, view, 'page')}</div>
      </div>`;
  },

  /** The window for several selected models: one row per model. */
  aiBulkModal(models) {
    return `
      <div id="ai-bulk-list" style="display:flex;flex-direction:column;gap:14px;max-height:60vh;overflow-y:auto">
        ${models.map(m => `
          <div class="ai-bulk-row" id="ai-bulk-row-${Number(m.id)}" data-model-id="${Number(m.id)}" style="padding:10px 12px;border:1px solid var(--border);border-radius:8px">
            <div style="font-weight:600;margin-bottom:8px"><a href="#/models/${Number(m.id)}" onclick="App.closeModal()" style="color:var(--text-primary);text-decoration:none">${this.esc(m.name)}</a></div>
            <div class="ai-bulk-body">${this.aiSuggestionsBody(m.id, { busy: true }, 'bulk')}</div>
          </div>`).join('')}
      </div>
      <div style="margin-top:12px;font-size:.75rem;color:var(--text-muted)">Nothing is saved until you accept a suggestion. Suggestions you leave here stay on each model's page.</div>`;
  },

  /** Settings > AI. */
  aiSettingsForm(settings) {
    const on = (settings.providers || []).filter(p => p.enabled).map(p => p.label);
    return `
      <div style="display:flex;flex-direction:column;gap:16px">
        <label class="toggle-card">
          <div class="toggle-card-main">
            <div class="toggle-card-icon">${this.aiIcon(18)}</div>
            <div class="toggle-card-text">
              <div class="toggle-card-title">Suggest tags for new uploads</div>
              <div class="toggle-card-desc">New models get tag and category suggestions, ready to accept or ignore on their page. They are never added by themselves.</div>
            </div>
          </div>
          <input type="checkbox" id="ai-suggest-new-uploads" ${settings.suggest_new_uploads ? 'checked' : ''} onchange="App.handleToggleAiNewUploads(this.checked)">
          <span class="toggle-switch"></span>
        </label>
        <div id="ai-provider-summary" style="font-size:.85rem;color:var(--text-secondary)">
          ${on.length ? `AI providers turned on, tried in this order: ${this.esc(on.join(', '))}.` : 'No AI provider is turned on, so nothing is sent anywhere and the Suggest tags buttons are hidden.'}
        </div>
      </div>`;
  }
});

Object.assign(App, {
  aiStatus: null,
  aiStatusUserId: null,

  /**
   * Whether an AI provider is turned on, for the Suggest tags buttons. Asked once
   * per page load (and again with force, after the AI settings change here), since
   * the cache is loaded again after many changes. A model page's suggestions also
   * say whether AI is on, and keep this up to date.
   */
  async loadAiStatus({ force = false } = {}) {
    if (!this.currentUser || this.currentUser.role === 'viewer') { this.aiStatus = null; this.aiStatusUserId = null; return null; }
    if (!force && this.aiStatus && this.aiStatusUserId === this.currentUser.id) return this.aiStatus;
    try {
      this.aiStatus = await API.getAiStatus();
      this.aiStatusUserId = this.currentUser.id;
    } catch (e) {
      this.aiStatus = null;
      this.aiStatusUserId = null;
    }
    return this.aiStatus;
  },

  aiPollTimer: null,

  /** Fills the model page's AI panel, when a provider is turned on. */
  async loadAiSuggestions(modelId, polls = 0) {
    const slot = document.getElementById('ai-suggest-slot');
    if (!slot || Number(slot.dataset.modelId) !== Number(modelId)) return;
    let view;
    try { view = await API.getAiSuggestions(modelId); } catch (e) { return; }
    const again = document.getElementById('ai-suggest-slot');
    if (!again || Number(again.dataset.modelId) !== Number(modelId)) return;
    if (view && this.currentUser) {
      this.aiStatus = { available: Boolean(view.available), suggest_new_uploads: Boolean(view.suggest_new_uploads) };
      this.aiStatusUserId = this.currentUser.id;
    }
    if (!view || !view.available) { again.innerHTML = ''; return; }
    // A Suggest tags press since the poll started shows its own state.
    if (this.aiBusyModelId === Number(modelId)) return;
    again.innerHTML = UI.aiSuggestPanel(modelId, view);
    // A new upload's suggestions come once it has its picture: look again for a while.
    clearTimeout(this.aiPollTimer);
    if ((view.status === 'waiting' || view.running) && polls < 60) {
      this.aiPollTimer = setTimeout(() => this.loadAiSuggestions(modelId, polls + 1), 3000);
    }
  },

  aiBusyModelId: null,

  async suggestTags(modelId) {
    const body = document.getElementById('ai-suggest-body');
    const btn = document.getElementById('ai-suggest-btn');
    if (btn) btn.disabled = true;
    if (body) body.innerHTML = UI.aiSuggestionsBody(modelId, { busy: true });
    this.aiBusyModelId = Number(modelId);
    clearTimeout(this.aiPollTimer);
    let view;
    try {
      view = await API.suggestTags(modelId);
      const count = (view.tags || []).length + (view.category ? 1 : 0);
      this.toast(count ? `${UI.countOf(count, 'suggestion')} ready` : 'No new tags to suggest');
    } catch (e) {
      this.toast(e.message || 'Could not get tag suggestions', 'error');
      view = await API.getAiSuggestions(modelId).catch(() => null);
      if (view && view.status !== 'failed') view.error = null;
    } finally {
      this.aiBusyModelId = null;
    }
    const slot = document.getElementById('ai-suggest-slot');
    if (slot && Number(slot.dataset.modelId) === Number(modelId) && view) slot.innerHTML = UI.aiSuggestPanel(modelId, view);
  },

  /** Shows a model's suggestions after a change: the page again, or its row in the window. */
  async afterAiChange(modelId, view, where, changedModel) {
    if (where === 'bulk') {
      const row = document.querySelector(`#ai-bulk-row-${Number(modelId)} .ai-bulk-body`);
      if (row) row.innerHTML = UI.aiSuggestionsBody(modelId, view, 'bulk');
      return;
    }
    if (changedModel) {
      // The tag or category shows in the page's Tags & Links.
      if (this.cache) this.cache.tags = await API.getTags().catch(() => this.cache.tags);
      this.renderModelDetail(modelId);
      return;
    }
    const slot = document.getElementById('ai-suggest-slot');
    if (slot && view) slot.innerHTML = UI.aiSuggestPanel(modelId, view);
  },

  async acceptAiSuggestion(modelId, kind, name, where = 'page') {
    try {
      const view = await API.acceptAiSuggestion(modelId, kind === 'category' ? { category: name } : { tag: name });
      this.toast(kind === 'category' ? `Category set: ${name}` : `Tag added: ${name}`);
      await this.afterAiChange(modelId, view, where, true);
    } catch (e) {
      this.toast(e.message || 'Could not accept the suggestion', 'error');
    }
  },

  async ignoreAiSuggestion(modelId, kind, name, where = 'page') {
    try {
      const view = await API.ignoreAiSuggestion(modelId, kind === 'category' ? { category: name } : { tag: name });
      await this.afterAiChange(modelId, view, where, false);
    } catch (e) {
      this.toast(e.message || 'Could not ignore the suggestion', 'error');
    }
  },

  async acceptAllAiSuggestions(modelId, where = 'page') {
    try {
      let view = await API.getAiSuggestions(modelId);
      let added = 0;
      for (const t of view.tags || []) { view = await API.acceptAiSuggestion(modelId, { tag: t.name }); added++; }
      if (view.category) {
        try { view = await API.acceptAiSuggestion(modelId, { category: view.category.name }); added++; } catch (e) { this.toast(e.message, 'error'); }
      }
      this.toast(`Accepted ${added} suggestion${added === 1 ? '' : 's'}`);
      await this.afterAiChange(modelId, view, where, added > 0);
    } catch (e) {
      this.toast(e.message || 'Could not accept the suggestions', 'error');
    }
  },

  async ignoreAllAiSuggestions(modelId, where = 'page') {
    try {
      const view = await API.clearAiSuggestions(modelId);
      await this.afterAiChange(modelId, view, where, false);
    } catch (e) {
      this.toast(e.message || 'Could not ignore the suggestions', 'error');
    }
  },

  /** Suggest tags for the selected models, one after another (free tiers have rate limits). */
  async openBulkAiSuggest() {
    const ids = [...this.selectedModelIds];
    if (!ids.length) return;
    const models = ids.map(id => {
      const nameEl = document.querySelector(`.model-card[data-model-id="${id}"] .model-card-name`);
      return { id, name: nameEl ? nameEl.textContent.trim() : `Model #${id}` };
    });
    this.openModal(`Suggest Tags for ${models.length} Model${models.length === 1 ? '' : 's'}`, UI.aiBulkModal(models), 'modal-lg');
    for (const m of models) {
      const row = document.querySelector(`#ai-bulk-row-${m.id} .ai-bulk-body`);
      if (!row) return; // the window was closed
      let view;
      try {
        view = await API.suggestTags(m.id);
      } catch (e) {
        view = { tags: [], category: null, error: e.message || 'Could not get tag suggestions' };
      }
      const again = document.querySelector(`#ai-bulk-row-${m.id} .ai-bulk-body`);
      if (again) again.innerHTML = UI.aiSuggestionsBody(m.id, view, 'bulk');
    }
  },

  /** Settings > AI. */
  async renderAiSettingsTab(content) {
    const settings = await API.getAiSettings();
    content.innerHTML = `
      <div class="glass-panel">
        <div class="panel-header"><div class="panel-title">${UI.aiIcon()}AI Tag Suggestions</div></div>
        <div class="panel-body">${UI.aiSettingsForm(settings)}</div>
      </div>`;
  },

  async handleToggleAiNewUploads(checked) {
    try {
      await API.saveAiSettings({ suggest_new_uploads: Boolean(checked) });
      this.toast(`Suggest tags for new uploads ${checked ? 'turned on' : 'turned off'}`);
      this.loadAiStatus({ force: true });
    } catch (e) {
      this.toast(e.message || 'Failed to save the setting', 'error');
    }
  }
});
