/* ─── AI tag suggestions (issue #60) ─────────────────────────────────────
   The "Suggest tags" button on a model's page and for selected models, the
   suggestion chips, and the AI section of Settings (providers, keys, order and
   tests: issue #61). The AI itself is called by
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
  clearAiSuggestions(modelId) { return this.request(`/api/ai/models/${modelId}/suggestions`, { method: 'DELETE' }); },
  getAiProviderModels(data) { return this.request('/api/ai/provider-models', { method: 'POST', body: JSON.stringify(data) }); },
  testAi(data) { return this.request('/api/ai/test', { method: 'POST', body: JSON.stringify(data) }); }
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
        <button type="button" class="btn btn-ghost btn-xs ai-chip-accept" title="Accept" aria-label="Accept ${this.esc(label)}" onclick="App.acceptAiSuggestion(${arg})" style="padding:2px 6px;color:var(--success)">✓</button>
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
      html += `<div class="ai-error" style="color:var(--accent-pink);font-size:.85rem;margin-bottom:${chips.length ? '10px' : '0'}">${this.esc(view.error)}</div>`;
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
      <div id="ai-settings" style="display:flex;flex-direction:column;gap:18px">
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
        <div id="ai-training-note" style="padding:10px 14px;border:1px solid var(--border);border-left:3px solid var(--accent-cyan);border-radius:8px;font-size:.85rem;color:var(--text-secondary);line-height:1.5">
          <strong style="color:var(--text-primary)">What is sent, and where.</strong> To suggest tags, LayerLoft sends a model's picture, name and description to the AI provider.
          Free online providers (Gemini, Groq, OpenRouter) may use what is sent to them to train their AI models.
          Ollama runs on your own computer and keeps everything on it. Nothing is sent anywhere until you turn a provider on.
        </div>
        <div>
          <div style="font-weight:600;margin-bottom:4px">Providers</div>
          <div style="font-size:.85rem;color:var(--text-secondary);margin-bottom:10px">Providers that are turned on are tried from the top down: when one fails, the next one is asked. Drag a provider by its handle, or use the arrows, to change the order. Every provider here is free; none needs a payment method.</div>
          <div id="ai-provider-list" style="display:flex;flex-direction:column;gap:10px">
            ${(settings.providers || []).map((p, i) => this.aiProviderRow(p, i)).join('')}
          </div>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
          <button type="button" class="btn btn-primary btn-sm" id="ai-save-btn" onclick="App.saveAiSettingsForm()">Save AI settings</button>
          <button type="button" class="btn btn-secondary btn-sm" id="ai-test-all-btn" onclick="App.testAiProviders()">Try them in order</button>
          <span style="font-size:.75rem;color:var(--text-muted)">Tests use what is in the form, saved or not, and send only a made-up name and the LayerLoft logo.</span>
        </div>
        <div id="ai-test-all-result" class="ai-test-result" style="font-size:.85rem;display:none"></div>
        <div id="ai-provider-summary" style="font-size:.85rem;color:var(--text-secondary)">
          ${on.length ? `AI providers turned on, tried in this order: ${this.esc(on.join(', '))}.` : 'No AI provider is turned on, so nothing is sent anywhere and the Suggest tags buttons are hidden.'}
        </div>
      </div>`;
  },

  /** How to set up each provider, for its row in Settings > AI. */
  aiProviderHelp(id) {
    const link = (url, text) => `<a href="${url}" target="_blank" rel="noopener noreferrer" style="color:var(--accent-cyan)">${text}</a>`;
    switch (id) {
      case 'ollama':
        return `Runs on your own computer, so nothing leaves it. Install it from ${link('https://ollama.com', 'ollama.com')}, then get a model that can look at pictures, for example <code>ollama pull llava</code> or <code>ollama pull qwen2.5vl</code>.`;
      case 'gemini':
        return `Get a free API key in ${link('https://aistudio.google.com/apikey', 'Google AI Studio')}. Use a key from a project without billing: a key from a Google Cloud project with billing turned on can be charged.`;
      case 'groq':
        return `Get a free API key at ${link('https://console.groq.com/keys', 'console.groq.com')}.`;
      case 'openrouter':
        return `Get a free API key at ${link('https://openrouter.ai/settings/keys', 'openrouter.ai')}. Only free models can be used: their names end in <code>:free</code>.`;
      default:
        return '';
    }
  },

  /** A saved key, shown only as its hint, with a button to remove it. */
  aiKeyState(p) {
    if (!p.has_key) return '<span style="color:var(--text-muted)">No key saved.</span>';
    return `Saved key: <code class="ai-key-hint">${this.esc(p.key_hint || '••••••••')}</code>
      <button type="button" class="btn btn-ghost btn-xs ai-remove-key" onclick="App.removeAiKey('${p.id}')" style="color:var(--accent-pink)">Remove key</button>
      ${this.secretReveal(`ai:${p.id}`, 'key')}`;
  },

  /** One provider in Settings > AI. */
  aiProviderRow(p, index) {
    const id = this.esc(p.id);
    const label = this.esc(p.label);
    const field = 'width:100%;padding:7px 10px;font-size:.85rem';
    return `
      <div class="ai-provider-row" data-provider="${id}" style="padding:12px 14px;border:1px solid var(--border);border-radius:10px;background:var(--bg-secondary)">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <span class="ai-drag-handle" draggable="true" title="Drag to change the order" aria-hidden="true" style="cursor:grab;user-select:none;color:var(--text-muted);font-size:1.1rem;line-height:1;padding:2px 4px">⋮⋮</span>
          <span class="ai-provider-pos" style="font-size:.75rem;color:var(--text-muted);min-width:1.2em">${index + 1}.</span>
          <strong class="ai-provider-name">${label}</strong>
          <span class="ai-provider-note" style="font-size:.75rem;color:var(--text-muted)">${p.needs_key ? 'online, free tier' : 'on this computer'}</span>
          <span class="ai-provider-controls">
          <button type="button" class="btn btn-ghost btn-xs ai-move-up" aria-label="Move ${label} up" title="Move up" onclick="App.moveAiProvider('${id}', -1)">↑</button>
          <button type="button" class="btn btn-ghost btn-xs ai-move-down" aria-label="Move ${label} down" title="Move down" onclick="App.moveAiProvider('${id}', 1)">↓</button>
          <label style="display:inline-flex;align-items:center;gap:6px;font-size:.85rem;cursor:pointer">
            <input type="checkbox" class="ai-provider-enabled" id="ai-${id}-enabled" ${p.enabled ? 'checked' : ''}> On
          </label>
          </span>
        </div>
        <div class="ai-provider-help" style="font-size:.78rem;color:var(--text-secondary);margin:8px 0 10px;line-height:1.5">${this.aiProviderHelp(p.id)}</div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px, 100%),1fr));gap:10px">
          ${p.id === 'ollama' ? `
          <label style="font-size:.78rem;color:var(--text-secondary)">Address
            <input type="text" class="form-input" id="ai-ollama-url" value="${this.esc(p.url || '')}" placeholder="http://localhost:11434" autocomplete="off" spellcheck="false" style="${field}">
          </label>` : ''}
          <label style="font-size:.78rem;color:var(--text-secondary)">Model
            <input type="text" class="form-input" id="ai-${id}-model" value="${this.esc(p.model && p.model !== p.default_model ? p.model : '')}" placeholder="${this.esc(p.default_model || '')}" autocomplete="off" spellcheck="false" style="${field}">
            <select class="form-select ai-models-select" id="ai-${id}-models" aria-label="Available models for ${label}" style="display:none;margin-top:6px;${field}" onchange="App.pickAiModel('${id}', this.value)"></select>
            <div style="margin-top:4px;display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <button type="button" class="btn btn-ghost btn-xs ai-models-btn" id="ai-${id}-models-btn" onclick="App.loadAiModels('${id}')">Show available models</button>
              <span class="ai-models-result" id="ai-${id}-models-result" style="font-size:.75rem"></span>
            </div>
          </label>
          ${p.needs_key ? `
          <label style="font-size:.78rem;color:var(--text-secondary)">API key
            <input type="password" class="form-input" id="ai-${id}-key" value="" placeholder="${p.has_key ? 'Type a new key to replace the saved one' : 'Paste your API key'}" autocomplete="new-password" spellcheck="false" style="${field}">
            <div class="ai-key-state" id="ai-${id}-key-state" style="margin-top:4px;font-size:.75rem;color:var(--text-secondary)">${this.aiKeyState(p)}</div>
          </label>` : ''}
        </div>
        <div style="display:flex;align-items:center;gap:10px;margin-top:10px;flex-wrap:wrap">
          <button type="button" class="btn btn-secondary btn-xs ai-test-btn" id="ai-test-${id}" onclick="App.testAiProvider('${id}')">Test</button>
          <span class="ai-test-result" id="ai-test-${id}-result" style="font-size:.8rem"></span>
        </div>
      </div>`;
  },

  /** What a test found, for a provider's row or for "Try them in order". */
  aiTestResult(r, single) {
    const ok = 'color:var(--success)';
    const bad = 'color:var(--accent-pink)';
    if (r.ok) {
      const tags = (r.tags || []).join(', ');
      const answered = `${single ? 'Works' : `${this.esc(r.label)} answered`}: ${this.esc(String(r.seconds))} s, suggested ${this.esc(tags)}${r.category ? ` and the category ${this.esc(r.category)}` : ''}.`;
      const before = !single && r.message ? `<div style="color:var(--text-secondary);margin-top:4px">Tried first: ${this.esc(r.message)}</div>` : '';
      return `<span class="ai-test-ok" style="${ok}">${answered}</span>${before}`;
    }
    const text = single && r.failures && r.failures[0] ? `Did not work: ${r.failures[0].reason}.` : (r.message || 'Did not work.');
    return `<span class="ai-test-failed" style="${bad}">${this.esc(text)}</span>`;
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
    if (!UI.canEditSomeModels()) { this.aiStatus = null; this.aiStatusUserId = null; return null; }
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
    this.bindAiProviderDrag();
  },

  /** Drag-to-sort for the provider rows. A row is dragged by its handle, so its fields still work as usual. */
  bindAiProviderDrag() {
    const list = document.getElementById('ai-provider-list');
    if (!list) return;
    let dragged = null;
    list.querySelectorAll('.ai-provider-row').forEach(row => {
      const handle = row.querySelector('.ai-drag-handle');
      handle.addEventListener('dragstart', e => {
        dragged = row;
        row.style.opacity = '0.5';
        e.dataTransfer.effectAllowed = 'move';
        try {
          e.dataTransfer.setData('text/plain', row.dataset.provider);
          e.dataTransfer.setDragImage(row, 20, 20);
        } catch (err) { /* some browsers */ }
      });
      handle.addEventListener('dragend', () => {
        row.style.opacity = '';
        dragged = null;
        this.numberAiProviders();
      });
    });
    list.addEventListener('dragover', e => {
      if (!dragged) return;
      e.preventDefault();
      const over = e.target.closest && e.target.closest('.ai-provider-row');
      if (!over || over === dragged) return;
      const box = over.getBoundingClientRect();
      const after = e.clientY > box.top + box.height / 2;
      list.insertBefore(dragged, after ? over.nextSibling : over);
    });
    list.addEventListener('drop', e => { if (dragged) e.preventDefault(); });
  },

  numberAiProviders() {
    document.querySelectorAll('#ai-provider-list .ai-provider-row').forEach((row, i) => {
      const pos = row.querySelector('.ai-provider-pos');
      if (pos) pos.textContent = `${i + 1}.`;
    });
  },

  moveAiProvider(id, step) {
    const list = document.getElementById('ai-provider-list');
    const row = list && list.querySelector(`.ai-provider-row[data-provider="${id}"]`);
    if (!row) return;
    if (step < 0 && row.previousElementSibling) list.insertBefore(row, row.previousElementSibling);
    else if (step > 0 && row.nextElementSibling) list.insertBefore(row.nextElementSibling, row);
    this.numberAiProviders();
  },

  /** The provider settings in the form: { order, providers }. A key is only sent when one was typed. */
  aiFormValues() {
    const rows = [...document.querySelectorAll('#ai-provider-list .ai-provider-row')];
    const providers = {};
    for (const row of rows) {
      const id = row.dataset.provider;
      const p = {
        enabled: row.querySelector('.ai-provider-enabled').checked,
        model: (row.querySelector(`#ai-${id}-model`) || {}).value || ''
      };
      const url = row.querySelector('#ai-ollama-url');
      if (id === 'ollama' && url) p.url = url.value;
      const key = row.querySelector(`#ai-${id}-key`);
      if (key && key.value.trim()) p.api_key = key.value.trim();
      providers[id] = p;
    }
    return { order: rows.map(r => r.dataset.provider), providers };
  },

  async saveAiSettingsForm() {
    const btn = document.getElementById('ai-save-btn');
    if (btn) btn.disabled = true;
    try {
      await API.saveAiSettings(this.aiFormValues());
      this.toast('AI settings saved');
      const content = document.getElementById('settings-content');
      if (content) await this.renderAiSettingsTab(content);
      this.loadAiStatus({ force: true });
    } catch (e) {
      this.toast(e.message || 'Failed to save the AI settings', 'error');
      if (btn) btn.disabled = false;
    }
  },

  async removeAiKey(id) {
    try {
      const settings = await API.saveAiSettings({ providers: { [id]: { remove_key: true } } });
      const p = (settings.providers || []).find(x => x.id === id);
      const state = document.getElementById(`ai-${id}-key-state`);
      if (state && p) state.innerHTML = UI.aiKeyState(p);
      const input = document.getElementById(`ai-${id}-key`);
      if (input) { input.value = ''; input.placeholder = 'Paste your API key'; }
      this.toast(`${p ? p.label : id} key removed`);
    } catch (e) {
      this.toast(e.message || 'Failed to remove the key', 'error');
    }
  },

  /** Puts the model chosen in the list into the Model box. */
  pickAiModel(id, value) {
    const input = document.getElementById(`ai-${id}-model`);
    if (input && value) input.value = value;
  },

  /**
   * Asks the provider which models it offers (with the address and key in the row, else the
   * saved ones) and shows them in a list under the Model box. You can still type any name.
   */
  async loadAiModels(id) {
    const btn = document.getElementById(`ai-${id}-models-btn`);
    const out = document.getElementById(`ai-${id}-models-result`);
    const list = document.getElementById(`ai-${id}-models`);
    if (!out || !list) return;
    if (btn) btn.disabled = true;
    out.style.color = 'var(--text-muted)';
    out.textContent = 'Asking…';
    try {
      const values = this.aiFormValues().providers[id] || {};
      const r = await API.getAiProviderModels({ provider: id, url: values.url, api_key: values.api_key });
      if (!r.ok) {
        out.style.color = 'var(--accent-pink)';
        out.textContent = `Could not get the list: ${r.reason}`;
        return;
      }
      // A list under the box, not the browser's own drop-down: that one gets covered by the
      // browser's saved-login pop-up when the box is empty.
      const opt = m => {
        const bits = [m.label && m.label !== m.id ? `${m.label} (${m.id})` : m.id];
        const extra = [m.note, m.vision === true ? 'sees pictures' : m.vision === false ? 'text only' : ''].filter(Boolean).join(', ');
        return `<option value="${UI.esc(m.id)}">${UI.esc(bits[0])}${extra ? ' - ' + UI.esc(extra) : ''}</option>`;
      };
      // Grouped when the provider says what the models are for.
      const groups = [];
      for (const m of r.models) {
        const name = m.group || '';
        let g = groups.find(x => x.name === name);
        if (!g) groups.push(g = { name, models: [] });
        g.models.push(m);
      }
      list.innerHTML = '<option value="">Choose a model…</option>' + groups.map(g => g.name
        ? `<optgroup label="${UI.esc(g.name)}">${g.models.map(opt).join('')}</optgroup>`
        : g.models.map(opt).join('')).join('');
      list.style.display = r.models.length ? '' : 'none';
      out.style.color = r.models.length ? 'var(--success)' : 'var(--text-secondary)';
      out.textContent = r.models.length
        ? `${r.models.length} model${r.models.length === 1 ? '' : 's'} found. Choose one below, or type a name.`
        : 'No models found. For Ollama, install one first (for example: ollama pull llava).';
      if (r.models.length && r.help) {
        out.appendChild(document.createElement('br'));
        out.appendChild(document.createTextNode(r.help + ' '));
        if (/^https:\/\//.test(r.help_url || '')) {
          const a = document.createElement('a');
          a.href = r.help_url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = 'Free limits per model';
          out.appendChild(a);
        }
      }
    } catch (e) {
      out.style.color = 'var(--accent-pink)';
      out.textContent = e.message || 'Could not get the list';
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  /** Tests one provider with what is in its row, saved or not. */
  async testAiProvider(id) {
    const btn = document.getElementById(`ai-test-${id}`);
    const out = document.getElementById(`ai-test-${id}-result`);
    if (!out) return;
    if (btn) btn.disabled = true;
    out.innerHTML = '<span style="color:var(--text-muted)">Testing…</span>';
    try {
      const r = await API.testAi({ ...this.aiFormValues(), only: id });
      out.innerHTML = UI.aiTestResult(r, true);
    } catch (e) {
      out.innerHTML = UI.aiTestResult({ ok: false, message: e.message || 'The test failed' }, true);
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  /** Tries the providers that are on, in the form's order, and shows the one message for all of them. */
  async testAiProviders() {
    const btn = document.getElementById('ai-test-all-btn');
    const out = document.getElementById('ai-test-all-result');
    if (!out) return;
    if (btn) btn.disabled = true;
    out.style.display = '';
    out.innerHTML = '<span style="color:var(--text-muted)">Trying the providers that are on…</span>';
    try {
      out.innerHTML = UI.aiTestResult(await API.testAi(this.aiFormValues()), false);
    } catch (e) {
      out.innerHTML = UI.aiTestResult({ ok: false, message: e.message || 'The test failed' }, false);
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  async handleToggleAiNewUploads(checked) {
    try {
      await API.saveAiSettings({ suggest_new_uploads: Boolean(checked) });
      this.toast(`Suggest tags for new uploads ${checked ? 'turned on' : 'turned off'}`);
      this.loadAiStatus({ force: true });
    } catch (e) {
      // The switch goes back to what is saved (#159).
      const box = document.getElementById('ai-suggest-new-uploads');
      if (box) box.checked = !checked;
      this.toast(e.message || 'Failed to save the setting', 'error');
    }
  }
});
