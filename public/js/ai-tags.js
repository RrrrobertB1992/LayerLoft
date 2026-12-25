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
  suggestTags(modelId, provider) { return this.request(`/api/ai/models/${modelId}/suggestions`, { method: 'POST', ...(provider ? { body: JSON.stringify({ provider }) } : {}) }); },
  acceptAiSuggestion(modelId, data) { return this.request(`/api/ai/models/${modelId}/suggestions/accept`, { method: 'POST', body: JSON.stringify(data) }); },
  ignoreAiSuggestion(modelId, data) { return this.request(`/api/ai/models/${modelId}/suggestions/ignore`, { method: 'POST', body: JSON.stringify(data) }); },
  clearAiSuggestions(modelId) { return this.request(`/api/ai/models/${modelId}/suggestions`, { method: 'DELETE' }); },
  getAiProviderModels(data) { return this.request('/api/ai/provider-models', { method: 'POST', body: JSON.stringify(data) }); },
  async suggestDraft(formData) {
    const csrfToken = localStorage.getItem('pv_csrf_token');
    const headers = {};
    if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
    const res = await fetch('/api/ai/suggest-draft', { method: 'POST', body: formData, headers, credentials: 'same-origin' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Could not get suggestions');
    return data;
  },
  previewAiPrompt(data) { return this.request('/api/ai/prompt-preview', { method: 'POST', body: JSON.stringify(data) }); },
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

  /** The suggested description: the text, with buttons to accept or ignore it. */
  aiDescriptionBlock(modelId, text, where) {
    const arg = `${Number(modelId)}, 'description', '', '${where}'`;
    return `<div class="ai-description" data-ai-kind="description" style="padding:8px 10px;border:1px dashed var(--accent-cyan);border-radius:8px;background:var(--bg-tertiary);margin-bottom:10px">
        <div style="font-size:.72rem;color:var(--text-muted);margin-bottom:4px">Description</div>
        <div class="ai-description-text" style="font-size:.85rem;color:var(--text-primary);line-height:1.45">${this.esc(text)}</div>
        <div style="display:flex;gap:6px;margin-top:6px">
          <button type="button" class="btn btn-ghost btn-xs ai-description-accept" aria-label="Accept the description" onclick="App.acceptAiSuggestion(${arg})" style="padding:2px 8px;color:var(--success)">✓ Use it</button>
          <button type="button" class="btn btn-ghost btn-xs ai-description-ignore" aria-label="Ignore the description" onclick="App.ignoreAiSuggestion(${arg})" style="padding:2px 8px;color:var(--text-muted)">✕ Ignore</button>
        </div>
      </div>`;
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
    let html = view.description ? this.aiDescriptionBlock(modelId, view.description, where) : '';
    if (view.error && (view.status === 'failed' || where === 'bulk')) {
      html += `<div class="ai-error" style="color:var(--accent-pink);font-size:.85rem;margin-bottom:${chips.length ? '10px' : '0'}">${this.esc(view.error)}</div>`;
    }
    if (chips.length || view.description) {
      if (chips.length) html += `<div class="ai-chips" style="display:flex;flex-wrap:wrap;gap:8px">${chips.join('')}</div>`;
      html += `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:10px;font-size:.75rem;color:var(--text-muted)">
          ${view.provider ? `<span>Suggested by ${this.esc(view.provider)}. Nothing is saved until you accept it.</span>` : '<span>Nothing is saved until you accept it.</span>'}
          <button type="button" class="btn btn-ghost btn-xs" onclick="App.acceptAllAiSuggestions(${Number(modelId)}, '${where}')">Accept all</button>
          <button type="button" class="btn btn-ghost btn-xs" onclick="App.ignoreAllAiSuggestions(${Number(modelId)}, '${where}')">Ignore all</button>
        </div>`;
    } else if (!view.error && where === 'page') {
      html += '<div class="ai-status" style="color:var(--text-muted);font-size:.85rem">Suggest has the AI look at this model\'s picture, name and description, and suggest tags, a category and, when it has none, a description. Nothing is saved until you accept a suggestion.</div>';
    } else if (!view.error) {
      html += '<div class="ai-status" style="color:var(--text-muted);font-size:.85rem">No new suggestions.</div>';
    }
    return html;
  },

  /**
   * One button per provider that is ready, to ask only that one (the Suggest button tries them
   * in order). Shown only when there are two or more. call is the code of a click, with
   * PROVIDER in place of the provider's id, for example "App.suggestTags(5, 'PROVIDER')".
   */
  aiProviderButtons(call, disabled = false) {
    const list = (App.aiStatus && App.aiStatus.providers) || [];
    if (list.length < 2) return '';
    return `<span class="ai-provider-buttons" style="display:inline-flex;align-items:center;gap:4px;flex-wrap:wrap">
        <span style="font-size:.72rem;color:var(--text-muted)">or ask only</span>
        ${list.map(p => `<button type="button" class="btn btn-ghost btn-xs ai-ask-btn" data-provider="${this.esc(p.id)}" onclick="${this.esc(call.replace('PROVIDER', p.id))}" ${disabled ? 'disabled' : ''} title="Ask only ${this.esc(p.label)}">${this.esc(p.label)}</button>`).join('')}
      </span>`;
  },

  /** The model page's AI panel. */
  aiSuggestPanel(modelId, view) {
    const busy = view && (view.running || view.busy);
    return `
      <div class="glass-panel" id="ai-suggest-panel" style="margin-bottom:24px">
        <div class="panel-header">
          <div class="panel-title">${this.aiIcon()}AI Suggestions</div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            ${this.aiProviderButtons(`App.suggestTags(${Number(modelId)}, 'PROVIDER')`, Boolean(busy))}
            <button type="button" class="btn btn-secondary btn-sm" id="ai-suggest-btn" onclick="App.suggestTags(${Number(modelId)})" ${busy ? 'disabled' : ''}>Suggest</button>
          </div>
        </div>
        <div class="panel-body" id="ai-suggest-body">${this.aiSuggestionsBody(modelId, view, 'page')}</div>
      </div>`;
  },

  /** The window for several selected models: one row per model. */
  aiBulkModal(models) {
    return `
      ${this.aiProviderButtons("App.runBulkAiSuggest('PROVIDER')") ? `<div id="ai-bulk-providers" style="margin-bottom:10px;font-size:.8rem;color:var(--text-secondary)">Ask again with a single provider: ${this.aiProviderButtons("App.runBulkAiSuggest('PROVIDER')").replace('or ask only', '')}</div>` : ''}
      <div id="ai-bulk-list" style=""display:flex;flex-direction:column;gap:14px;max-height:60vh;overflow-y:auto">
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
    this.aiSettings = settings;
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
          Paid providers (Claude) have their own terms for what they keep: check them on the provider's site.
          Ollama runs on your own computer and keeps everything on it. Nothing is sent anywhere until you turn a provider on. The providers and keys here are your account's own: nobody else, admins included, uses them, and each person sets up their own.
        </div>
        <div>
          <div style="font-weight:600;margin-bottom:4px">Providers</div>
          <div style="font-size:.85rem;color:var(--text-secondary);margin-bottom:10px">Providers that are turned on are tried from the top down: when one fails, the next one is asked. Drag a provider by its handle, or use the arrows, to change the order. Free providers are tried before paid ones, and you can drag within each group.</div>
          <div id="ai-provider-list" style="display:flex;flex-direction:column;gap:16px">
            ${(() => {
              const all = settings.providers || [];
              const groups = [
                ['free', 'Free', 'No payment method needed. Online ones have daily limits.', all.filter(p => !p.paid)],
                ['paid', 'Paid', 'Charged to your account with the provider, for every suggestion. Off until you turn one on and add a key.', all.filter(p => p.paid)]
              ].filter(g => g[3].length);
              let n = 0;
              return groups.map(([key, title, note, list]) => `
                <div class="ai-provider-group" data-group="${key}">
                  <div style="display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;margin-bottom:6px"><strong>${title}</strong><span style="font-size:.78rem;color:var(--text-muted)">${note}</span></div>
                  <div class="ai-provider-group-rows" style="display:flex;flex-direction:column;gap:10px">${list.map(p => this.aiProviderRow(p, n++)).join('')}</div>
                </div>`).join('');
            })()}
          </div>
        </div>
        ${this.aiPromptSection(settings)}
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

  /** Settings > AI: the parts of the question that can be changed. */
  aiPromptSection(settings) {
    const prompts = settings.prompts || {};
    const limit = Number(settings.prompt_limit) || 1500;
    const parts = [
      ['tags', 'Tags', 'How the AI should choose tags.'],
      ['category', 'Category', 'How the AI should choose a category. The categories you already have are added after this text.'],
      ['description', 'Description', 'How the AI should write a description (only asked for a model with no description).'],
      ['name', 'Name', 'How the AI should suggest a name (only asked for in the New Model window).'],
      ['extra', 'Anything else', 'Extra instructions added to every question, such as "Write in Swedish." Empty by default.']
    ];
    const box = ([part, title, help]) => {
      const info = prompts[part] || { value: '', default: '' };
      return `
        <div class="ai-prompt-part" data-part="${part}">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
            <label for="ai-prompt-${part}" style="font-weight:600;font-size:.85rem">${title}</label>
            <button type="button" class="btn btn-ghost btn-xs ai-prompt-reset" id="ai-prompt-${part}-reset" onclick="App.resetAiPrompt('${part}')">Reset to default</button>
          </div>
          <div style="font-size:.75rem;color:var(--text-muted);margin:2px 0 4px">${help}</div>
          <textarea class="form-input ai-prompt-text" id="ai-prompt-${part}" rows="${part === 'extra' ? 2 : 3}" maxlength="${limit}" data-default="${this.esc(info.default || '')}" placeholder="${part === 'extra' ? 'Nothing extra' : ''}" spellcheck="true" style="width:100%;padding:7px 10px;font-size:.85rem;resize:vertical">${this.esc(info.value || info.default || '')}</textarea>
        </div>`;
    };
    return `
      <details id="ai-prompt-settings" style="border:1px solid var(--border);border-radius:10px;padding:10px 14px;background:var(--bg-secondary)">
        <summary style="cursor:pointer;font-weight:600">What the AI is asked</summary>
        <div style="display:flex;flex-direction:column;gap:12px;margin-top:10px">
          <div style="font-size:.85rem;color:var(--text-secondary);line-height:1.5">
            Change the wording of the question LayerLoft sends. The answer format and your own tags and categories are always added by LayerLoft, so they cannot be broken here.
            What you write here is sent to the AI provider with every question. A box left at its default keeps getting the improved wording of new LayerLoft versions.
          </div>
          ${parts.map(box).join('')}
          <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
            <button type="button" class="btn btn-secondary btn-sm" id="ai-prompt-preview-btn" onclick="App.previewAiPromptText()">Show the full question</button>
            <span style="font-size:.75rem;color:var(--text-muted)">Shows what is in the boxes, saved or not, with example tags.</span>
          </div>
          <pre id="ai-prompt-preview" hidden style="white-space:pre-wrap;overflow-wrap:anywhere;font-size:.78rem;padding:10px 12px;border:1px solid var(--border);border-radius:8px;max-height:320px;overflow:auto;margin:0"></pre>
        </div>
      </details>`;
  },

  /** How to set up each provider, for its row in Settings > AI. */
  aiProviderHelp(id) {
    const link = (url, text) => `<a href="${url}" target="_blank" rel="noopener noreferrer" style="color:var(--accent-cyan)">${text}</a>`;
    switch (id) {
      case 'ollama':
        return `Runs on your own computer, so nothing leaves it. Install it from ${link('https://ollama.com', 'ollama.com')}, then get a model that can look at pictures, for example <code>ollama pull llava</code> or <code>ollama pull qwen2.5vl</code>.`;
      case 'claude':
        return `<strong>Paid.</strong> Every suggestion is charged to your Anthropic account, a small amount each, so set a spending limit there. A Claude.ai plan (Pro, Max) does not include the API. Create an API key in the ${link('https://console.anthropic.com/settings/keys', 'Anthropic Console')} and add credit; the prices are on ${link('https://www.anthropic.com/pricing', 'Anthropic\'s pricing page')}.`;
      case 'gemini':
        return `Get a free API key in ${link('https://aistudio.google.com/apikey', 'Google AI Studio')}. Use a key from a project without billing: a key from a Google Cloud project with billing turned on can be charged.`;
      case 'groq':
        return `Get a free API key at ${link('https://console.groq.com/keys', 'console.groq.com')}.`;
      case 'openrouter':
        return `Get a free API key at ${link('https://openrouter.ai/settings/keys', 'openrouter.ai')}. Only free models can be used: their names end in <code>:free</code>. <strong>Free models here are limited and often busy; Gemini or Groq work better for free use.</strong>`;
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

  /** The status word on a provider's row: Off, Needs a key, or Ready. */
  aiRowStatus(p) {
    if (!p.enabled) return ['off', 'Off'];
    if (p.needs_key && !p.has_key) return ['warn', 'Needs a key'];
    return ['ok', 'Ready'];
  },

  /** One model choice in a provider's row: a list that fills itself, and a box to type a name. */
  aiModelControl(id, kind, p) {
    const text = kind === 'text';
    const value = text ? (p.text_model || '') : (p.model && p.model !== p.default_model ? p.model : '');
    const inputId = text ? `ai-${id}-text-model` : `ai-${id}-model`;
    const listId = text ? `ai-${id}-text-models` : `ai-${id}-models`;
    const field = 'width:100%;padding:7px 10px;font-size:.85rem';
    const title = text ? 'Model with no picture' : 'Model';
    const help = text
      ? 'Used for a model that has no picture (a G-code file, say), so nothing is sent to a picture model for it. Empty: the same model as with a picture.'
      : 'Pick a model that can read pictures. It is also used when a model has no picture, unless you choose another one below.';
    const placeholder = text ? 'Same as the model with a picture' : (p.default_model || '');
    return `
      <div class="ai-model-control" data-kind="${kind}" style="font-size:.78rem;color:var(--text-secondary)">
        <div style="font-weight:600;color:var(--text-primary);font-size:.82rem">${title}</div>
        <div style="margin:2px 0 6px;line-height:1.4">${help}</div>
        <select class="form-select ai-models-select" id="${listId}" aria-label="${title}: choose from the list" style="${field}" disabled>
          <option value="">Loading the list…</option>
        </select>
        <input type="text" class="form-input" id="${inputId}" value="${this.esc(value)}" placeholder="${this.esc(placeholder)}" aria-label="${title}: or type a name" autocomplete="off" spellcheck="false" style="${field};margin-top:6px">
      </div>`;
  },

  /** The limit on suggestions, on a paid provider's row because that is where they cost money. */
  aiRateLimitControl(id) {
    const s = this.aiSettings || {};
    return `
          <div>
            <div style="font-weight:600;font-size:.85rem;margin-bottom:6px">4. Limit</div>
            <label style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:.8rem;color:var(--text-secondary)">
              <input type="number" class="form-input ai-rate-limit" id="ai-${this.esc(id)}-rate" min="1" max="${s.rate_limit_max || 10000}" step="1" value="${Number(s.rate_limit) || s.rate_limit_default || 100}" style="width:90px;padding:6px 8px;font-size:.85rem" aria-label="Suggestions each person may ask for in ${s.rate_window_minutes || 10} minutes">
              suggestions each person may ask for in ${s.rate_window_minutes || 10} minutes (counts every provider, so a long bulk run stops before it spends too much)
            </label>
          </div>`;
  },

  /** One provider in Settings > AI: a slim row that opens to connect, choose models and test. */
  aiProviderRow(p, index) {
    const id = this.esc(p.id);
    const label = this.esc(p.label);
    const field = 'width:100%;padding:7px 10px;font-size:.85rem';
    const [stateKey, stateText] = this.aiRowStatus(p);
    return `
      <div class="ai-provider-row" data-provider="${id}" data-has-key="${p.has_key ? '1' : '0'}" style="padding:10px 14px;border:1px solid var(--border);border-radius:10px;background:var(--bg-secondary)">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <span class="ai-drag-handle" draggable="true" title="Drag to change the order" aria-hidden="true" style="cursor:grab;user-select:none;color:var(--text-muted);font-size:1.1rem;line-height:1;padding:2px 4px">⋮⋮</span>
          <span class="ai-provider-pos" style="font-size:.75rem;color:var(--text-muted);min-width:1.2em">${index + 1}.</span>
          <strong class="ai-provider-name">${label}</strong>
          <span class="ai-provider-note" style="font-size:.75rem;color:var(--text-muted)">${p.paid ? 'online, paid' : p.needs_key ? 'online, free tier' : 'on this computer'}</span>
          <span class="ai-row-status" id="ai-${id}-status" data-state="${stateKey}" style="font-size:.72rem;padding:2px 8px;border-radius:999px;border:1px solid var(--border);color:${stateKey === 'ok' ? 'var(--success)' : stateKey === 'warn' ? 'var(--accent-pink)' : 'var(--text-muted)'}">${stateText}</span>
          <span class="ai-provider-controls">
          <button type="button" class="btn btn-ghost btn-xs ai-move-up" aria-label="Move ${label} up" title="Move up" onclick="App.moveAiProvider('${id}', -1)">↑</button>
          <button type="button" class="btn btn-ghost btn-xs ai-move-down" aria-label="Move ${label} down" title="Move down" onclick="App.moveAiProvider('${id}', 1)">↓</button>
          <label style="display:inline-flex;align-items:center;gap:6px;font-size:.85rem;cursor:pointer">
            <input type="checkbox" class="ai-provider-enabled" id="ai-${id}-enabled" ${p.enabled ? 'checked' : ''} onchange="App.updateAiRow('${id}')"> On
          </label>
          </span>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:4px">
          <div class="ai-row-summary" id="ai-${id}-summary" style="font-size:.78rem;color:var(--text-secondary);min-width:0;overflow-wrap:anywhere"></div>
          <button type="button" class="btn btn-ghost btn-xs ai-row-toggle" id="ai-${id}-toggle" aria-expanded="false" aria-controls="ai-${id}-body" onclick="App.toggleAiRow('${id}')">Set up ▾</button>
        </div>
        <div class="ai-row-body" id="ai-${id}-body" hidden style="margin-top:12px;display:none;flex-direction:column;gap:14px">
          <div class="ai-provider-help" style="font-size:.78rem;color:var(--text-secondary);line-height:1.5">${this.aiProviderHelp(p.id)}</div>
          <div>
            <div style="font-weight:600;font-size:.85rem;margin-bottom:6px">1. Connect</div>
            ${p.id === 'ollama' ? `
            <label style="font-size:.78rem;color:var(--text-secondary)">Address
              <input type="text" class="form-input" id="ai-ollama-url" value="${this.esc(p.url || '')}" placeholder="http://localhost:11434" autocomplete="off" spellcheck="false" style="${field}">
            </label>` : ''}
            ${p.needs_key ? `
            <label style="font-size:.78rem;color:var(--text-secondary)">API key
              <input type="password" class="form-input" id="ai-${id}-key" value="" placeholder="${p.has_key ? 'Type a new key to replace the saved one' : 'Paste your API key'}" autocomplete="new-password" spellcheck="false" style="${field}">
              <div class="ai-key-state" id="ai-${id}-key-state" style="margin-top:4px;font-size:.75rem;color:var(--text-secondary)">${this.aiKeyState(p)}</div>
            </label>` : ''}
          </div>
          <div>
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:6px">
              <span style="font-weight:600;font-size:.85rem">2. Choose models</span>
              <button type="button" class="btn btn-ghost btn-xs ai-models-btn" id="ai-${id}-models-btn" onclick="App.loadAiModels('${id}')">Refresh the lists</button>
              <span class="ai-models-result" id="ai-${id}-models-result" style="font-size:.75rem"></span>
            </div>
            <div style="display:flex;flex-direction:column;gap:10px">
              ${this.aiModelControl(p.id, 'picture', p)}
              <label style="display:inline-flex;align-items:center;gap:6px;font-size:.8rem;cursor:pointer">
                <input type="checkbox" id="ai-${id}-split" ${p.text_model ? 'checked' : ''} onchange="App.updateAiRow('${id}')"> Use a different model when there is no picture
              </label>
              <div id="ai-${id}-text-wrap" ${p.text_model ? '' : 'hidden style="display:none"'}>
                ${this.aiModelControl(p.id, 'text', p)}
              </div>
            </div>
          </div>
          <div>
            <div style="font-weight:600;font-size:.85rem;margin-bottom:6px">3. Test</div>
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
              <button type="button" class="btn btn-secondary btn-xs ai-test-btn" id="ai-test-${id}" onclick="App.testAiProvider('${id}', 'picture')">Test with a picture</button>
              <button type="button" class="btn btn-secondary btn-xs ai-test-btn" id="ai-test-${id}-text" ${p.text_model ? '' : 'hidden style="display:none"'} onclick="App.testAiProvider('${id}', 'text')">Test with no picture</button>
              <span class="ai-test-result" id="ai-test-${id}-result" style="font-size:.8rem"></span>
            </div>
          </div>
          ${p.paid ? this.aiRateLimitControl(p.id) : ''}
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

  // ─── Suggest with AI in the New Model dialog ───────────────────────────
  // The picture is the small one the browser made of a picked file (FilePreview). Only
  // that picture, the name, the description typed so far and the file names go to the
  // server; the files themselves are not uploaded until Create Model.
  draftPictureUid: null,
  draftUndo: null,
  draftName: null,

  /** The file (and its picture data) the AI will look at. */
  draftPicture() {
    for (const f of this.pendingFiles || []) {
      const m = this.pendingMeta.get(f);
      if (m && m.dataUrl && m.uid === this.draftPictureUid) return { file: f, meta: m };
    }
    return null;
  },

  /** Shows the Suggest with AI button when a provider is on, and says what it will look at. */
  async updateDraftBox() {
    if (!document.getElementById('ai-draft-box')) return;
    const status = await this.loadAiStatus();
    const box = document.getElementById('ai-draft-box');
    if (!box) return;
    const show = Boolean(status && status.available);
    box.style.display = show ? '' : 'none';
    if (!show) return;
    const asks = document.getElementById('ai-draft-providers');
    if (asks && !asks.querySelector('.ai-ask-btn') !== !((status.providers || []).length > 1)) asks.innerHTML = UI.aiProviderButtons("App.suggestDraft('PROVIDER')");
    const files = this.pendingFiles || [];
    const metas = files.map(f => this.pendingMeta.get(f)).filter(Boolean);
    const loading = metas.some(m => m.state === 'loading');
    const btn = document.getElementById('ai-draft-btn');
    if (btn && !btn.dataset.busy) { btn.disabled = loading; box.querySelectorAll('.ai-ask-btn').forEach(b => { b.disabled = loading; }); }
    const note = document.getElementById('ai-draft-status');
    if (!note || note.dataset.keep) return;
    const pic = this.draftPicture();
    note.textContent = loading ? 'Making pictures of the files…'
      : pic ? `Looks at the picture of ${pic.file.name}${metas.filter(m => m.dataUrl).length > 1 ? ' (click another picture to use that one)' : ''}.`
      : files.length ? 'No picture could be made, so the AI only gets the name and file names.'
      : 'Add a file or type a name first.';
  },

  /** Chooses which file's picture the AI looks at. */
  pickDraftPicture(uid) {
    const hit = (this.pendingFiles || []).find(f => { const m = this.pendingMeta.get(f); return m && m.uid === uid && m.dataUrl; });
    if (!hit) return;
    this.draftPictureUid = uid;
    for (const f of this.pendingFiles) this.paintPendingThumb(f);
    this.updateDraftBox();
  },

  async suggestDraft(provider) {
    const form = document.getElementById('model-form');
    const btn = document.getElementById('ai-draft-btn');
    const note = document.getElementById('ai-draft-status');
    if (!form || !btn || !note) return;
    const name = form.querySelector('[name="name"]').value.trim();
    const description = (form.querySelector('[name="description"]') || {}).value || '';
    const fileNames = (this.pendingFiles || []).map(f => f.name);
    if (!name && !fileNames.length) { this.toast('Add a file or type a name first', 'info'); return; }
    const pic = this.draftPicture();
    const fd = new FormData();
    fd.append('name', name);
    fd.append('description', description);
    fd.append('file_names', JSON.stringify(fileNames));
    if (provider) fd.append('provider', provider);
    btn.disabled = true;
    document.querySelectorAll('#ai-draft-box .ai-ask-btn').forEach(b => { b.disabled = true; });
    btn.dataset.busy = '1';
    note.dataset.keep = '1';
    note.style.color = 'var(--text-muted)';
    note.textContent = 'Asking the AI…';
    try {
      if (pic) fd.append('image', await (await fetch(pic.meta.dataUrl)).blob(), 'picture.jpg');
      const r = await API.suggestDraft(fd);
      if (!document.getElementById('model-form')) return; // the dialog was closed
      this.applyDraft(r, pic);
    } catch (e) {
      note.style.color = 'var(--accent-pink)';
      note.textContent = e.message || 'Could not get suggestions';
    } finally {
      delete btn.dataset.busy;
      btn.disabled = false;
      document.querySelectorAll('#ai-draft-box .ai-ask-btn').forEach(b => { b.disabled = false; });
    }
  },

  /** Puts the suggestions into the form: empty boxes are filled, tags added, a name offered. */
  applyDraft(r, pic) {
    const form = document.getElementById('model-form');
    const note = document.getElementById('ai-draft-status');
    if (!form || !note) return;
    const undo = { description: null, ticked: [], added: [], category: null };
    const changes = [];

    const desc = form.querySelector('[name="description"]');
    if (r.description && desc && !desc.value.trim()) {
      undo.description = '';
      desc.value = r.description;
      changes.push('a description');
    }

    const known = [...form.querySelectorAll('#model-tags-container input[name="tags"]')];
    const wanted = (r.tags || []).map(t => t.name);
    for (const t of wanted) {
      const box = known.find(i => {
        const label = i.parentElement && i.parentElement.querySelector('.tag-pill');
        return label && label.textContent.trim().toLowerCase() === t.toLowerCase();
      });
      if (box) {
        if (!box.checked) { box.checked = true; undo.ticked.push(box); }
      } else {
        const label = this.addTagPill(t);
        if (label) undo.added.push(label);
      }
    }
    if (wanted.length) changes.push(UI.countOf(wanted.length, 'tag'));

    let missingCategory = '';
    const select = form.querySelector('[name="category_id"]');
    if (r.category && select && !select.value) {
      const opt = [...select.options].find(o => o.textContent.trim().toLowerCase() === r.category.name.toLowerCase());
      if (opt) { undo.category = select.value; select.value = opt.value; changes.push(`the category ${opt.textContent.trim()}`); }
      else missingCategory = r.category.name;
    }

    const nameInput = form.querySelector('[name="name"]');
    const slot = document.getElementById('ai-name-suggestion');
    this.draftName = r.name && nameInput && r.name !== nameInput.value.trim() ? r.name : null;
    if (slot) {
      if (this.draftName) {
        slot.style.display = '';
        slot.innerHTML = `Suggested name: <button type="button" class="btn btn-ghost btn-xs" id="ai-name-use" onclick="App.useDraftName()" style="color:var(--accent-cyan);padding:2px 6px">${UI.esc(this.draftName)}</button>`;
      } else { slot.style.display = 'none'; slot.innerHTML = ''; }
    }

    this.draftUndo = undo;
    note.style.color = 'var(--text-muted)';
    const parts = [];
    if (changes.length) parts.push(`Added ${changes.join(', ')}`);
    else parts.push('Nothing new to add');
    parts.push(`suggested by ${r.provider}${r.used_picture && pic ? `, from the picture of ${pic.file.name}` : ', with no picture'}`);
    if (missingCategory) parts.push(`the category "${missingCategory}" isn't in your list yet`);
    if (r.skipped) parts.push(`tried first and failed: ${r.skipped.replace(/\.$/, '')}`);
    note.textContent = `${parts.join('; ')}. Look it over before you create the model. `;
    if (changes.length) {
      const undoBtn = document.createElement('button');
      undoBtn.type = 'button';
      undoBtn.className = 'btn btn-ghost btn-xs';
      undoBtn.id = 'ai-draft-undo';
      undoBtn.textContent = 'Undo';
      undoBtn.onclick = () => this.undoDraft();
      note.appendChild(undoBtn);
    }
  },

  /** Fills the name box with the suggested name. */
  useDraftName() {
    const input = document.getElementById('model-name-input');
    if (!input || !this.draftName) return;
    input.value = this.draftName;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const slot = document.getElementById('ai-name-suggestion');
    if (slot) { slot.style.display = 'none'; slot.innerHTML = ''; }
    this.draftName = null;
  },

  /** Takes back what the last Suggest with AI added. */
  undoDraft() {
    const u = this.draftUndo;
    const form = document.getElementById('model-form');
    if (!u || !form) return;
    const desc = form.querySelector('[name="description"]');
    if (u.description !== null && desc) desc.value = u.description;
    u.ticked.forEach(i => { i.checked = false; });
    u.added.forEach(l => l.remove());
    const select = form.querySelector('[name="category_id"]');
    if (u.category !== null && select) select.value = u.category;
    this.draftUndo = null;
    const note = document.getElementById('ai-draft-status');
    if (note) { delete note.dataset.keep; note.textContent = ''; }
    this.updateDraftBox();
  },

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
      this.aiStatus = { available: Boolean(view.available), suggest_new_uploads: Boolean(view.suggest_new_uploads), providers: view.providers || [] };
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

  async suggestTags(modelId, provider) {
    const body = document.getElementById('ai-suggest-body');
    const btn = document.getElementById('ai-suggest-btn');
    if (btn) btn.disabled = true;
    document.querySelectorAll('#ai-suggest-panel .ai-ask-btn').forEach(b => { b.disabled = true; });
    if (body) body.innerHTML = UI.aiSuggestionsBody(modelId, { busy: true });
    this.aiBusyModelId = Number(modelId);
    clearTimeout(this.aiPollTimer);
    let view;
    try {
      view = await API.suggestTags(modelId, provider);
      const count = (view.tags || []).length + (view.category ? 1 : 0) + (view.description ? 1 : 0);
      this.toast(count ? `${UI.countOf(count, 'suggestion')} ready` : 'No new suggestions');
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
      const view = await API.acceptAiSuggestion(modelId, kind === 'description' ? { description: true } : kind === 'category' ? { category: name } : { tag: name });
      this.toast(kind === 'description' ? 'Description added' : kind === 'category' ? `Category set: ${name}` : `Tag added: ${name}`);
      await this.afterAiChange(modelId, view, where, true);
    } catch (e) {
      this.toast(e.message || 'Could not accept the suggestion', 'error');
    }
  },

  async ignoreAiSuggestion(modelId, kind, name, where = 'page') {
    try {
      const view = await API.ignoreAiSuggestion(modelId, kind === 'description' ? { description: true } : kind === 'category' ? { category: name } : { tag: name });
      await this.afterAiChange(modelId, view, where, false);
    } catch (e) {
      this.toast(e.message || 'Could not ignore the suggestion', 'error');
    }
  },

  async acceptAllAiSuggestions(modelId, where = 'page') {
    try {
      let view = await API.getAiSuggestions(modelId);
      let added = 0;
      if (view.description) {
        try { view = await API.acceptAiSuggestion(modelId, { description: true }); added++; } catch (e) { this.toast(e.message, 'error'); }
      }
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
    this.bulkAiModels = models;
    await this.runBulkAiSuggest(null);
  },

  /** Asks for every model in the window, one after another: the providers in order, or only the one named. */
  async runBulkAiSuggest(provider) {
    const models = this.bulkAiModels || [];
    const buttons = () => document.querySelectorAll('#ai-bulk-providers .ai-ask-btn');
    if (this.bulkAiRunning) return;
    this.bulkAiRunning = true;
    buttons().forEach(b => { b.disabled = true; });
    try { await this.runBulkAiRows(models, provider); } finally {
      this.bulkAiRunning = false;
      buttons().forEach(b => { b.disabled = false; });
    }
  },

  async runBulkAiRows(models, provider) {
    for (const m of models) {
      const row = document.querySelector(`#ai-bulk-row-${m.id} .ai-bulk-body`);
      if (!row) return; // the window was closed
      row.innerHTML = UI.aiSuggestionsBody(m.id, { busy: true }, 'bulk');
      let view;
      try {
        view = await API.suggestTags(m.id, provider);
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
        <div class="panel-header"><div class="panel-title">${UI.aiIcon()}AI Suggestions</div></div>
        <div class="panel-body">${UI.aiSettingsForm(settings)}</div>
      </div>`;
    this.bindAiProviderDrag();
    this.watchAiConnectFields();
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
      if (!over || over === dragged || over.parentNode !== dragged.parentNode) return;
      const box = over.getBoundingClientRect();
      const after = e.clientY > box.top + box.height / 2;
      over.parentNode.insertBefore(dragged, after ? over.nextSibling : over);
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
    // A provider moves within its own group (free or paid).
    if (step < 0 && row.previousElementSibling) row.parentNode.insertBefore(row, row.previousElementSibling);
    else if (step > 0 && row.nextElementSibling) row.parentNode.insertBefore(row.nextElementSibling, row);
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
        model: (row.querySelector(`#ai-${id}-model`) || {}).value || '',
        text_model: (row.querySelector(`#ai-${id}-split`) || {}).checked ? ((row.querySelector(`#ai-${id}-text-model`) || {}).value || '') : ''
      };
      const url = row.querySelector('#ai-ollama-url');
      if (id === 'ollama' && url) p.url = url.value;
      const key = row.querySelector(`#ai-${id}-key`);
      if (key && key.value.trim()) p.api_key = key.value.trim();
      providers[id] = p;
    }
    const prompts = {};
    document.querySelectorAll('#ai-prompt-settings .ai-prompt-text').forEach(t => { prompts[t.id.replace('ai-prompt-', '')] = t.value; });
    const rate = document.querySelector('#ai-provider-list .ai-rate-limit');
    return { order: rows.map(r => r.dataset.provider), providers, ...(rate ? { rate_limit: rate.value } : {}), ...(Object.keys(prompts).length ? { prompts } : {}) };
  },

  resetAiPrompt(part) {
    const t = document.getElementById(`ai-prompt-${part}`);
    if (t) t.value = t.dataset.default || '';
  },

  async previewAiPromptText() {
    const out = document.getElementById('ai-prompt-preview');
    const btn = document.getElementById('ai-prompt-preview-btn');
    if (!out) return;
    if (btn) btn.disabled = true;
    try {
      const r = await API.previewAiPrompt({ prompts: this.aiFormValues().prompts });
      out.textContent = r.prompt;
    } catch (e) {
      out.textContent = e.message || 'Could not show the question';
    } finally {
      out.hidden = false;
      if (btn) btn.disabled = false;
    }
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
      const rowEl = document.querySelector(`#ai-provider-list .ai-provider-row[data-provider="${id}"]`);
      if (rowEl) { rowEl.dataset.hasKey = '0'; this.updateAiRow(id); }
      this.toast(`${p ? p.label : id} key removed`);
    } catch (e) {
      this.toast(e.message || 'Failed to remove the key', 'error');
    }
  },

  /** Opens or closes a provider's row; the first time it opens, the model lists load. */
  toggleAiRow(id) {
    const body = document.getElementById(`ai-${id}-body`);
    const btn = document.getElementById(`ai-${id}-toggle`);
    if (!body || !btn) return;
    const open = body.hidden;
    body.hidden = !open;
    body.style.display = open ? 'flex' : 'none';
    btn.setAttribute('aria-expanded', String(open));
    btn.textContent = open ? 'Close ▴' : 'Set up ▾';
    if (open && !body.dataset.loaded) { body.dataset.loaded = '1'; this.loadAiModels(id); }
  },

  /** Redraws a row's status word and its one-line summary from what is in the form. */
  updateAiRow(id) {
    const row = document.querySelector(`#ai-provider-list .ai-provider-row[data-provider="${id}"]`);
    if (!row) return;
    const enabled = row.querySelector('.ai-provider-enabled').checked;
    const keyInput = row.querySelector(`#ai-${id}-key`);
    const needsKey = Boolean(keyInput);
    const hasKey = (keyInput && keyInput.value.trim()) || (row.dataset.hasKey === '1');
    const status = row.querySelector(`#ai-${id}-status`);
    if (status) {
      const [k, t] = !enabled ? ['off', 'Off'] : (needsKey && !hasKey) ? ['warn', 'Needs a key'] : ['ok', 'Ready'];
      status.dataset.state = k;
      status.textContent = t;
      status.style.color = k === 'ok' ? 'var(--success)' : k === 'warn' ? 'var(--accent-pink)' : 'var(--text-muted)';
    }
    const picture = (row.querySelector(`#ai-${id}-model`) || {}).value.trim();
    const split = Boolean((row.querySelector(`#ai-${id}-split`) || {}).checked);
    const text = split ? (row.querySelector(`#ai-${id}-text-model`) || {}).value.trim() : '';
    for (const el of [row.querySelector(`#ai-${id}-text-wrap`), row.querySelector(`#ai-test-${id}-text`)]) {
      if (!el) continue;
      el.hidden = !split;
      el.style.display = split ? '' : 'none';
    }
    const defaultModel = (row.querySelector(`#ai-${id}-model`) || {}).placeholder || 'the default';
    const summary = row.querySelector(`#ai-${id}-summary`);
    if (summary) summary.textContent = text ? `With a picture: ${picture || defaultModel}. With no picture: ${text}.` : `Model: ${picture || defaultModel}.`;
  },

  /** Puts a model chosen in a list into its box. */
  pickAiModel(id, kind, value) {
    const input = document.getElementById(kind === 'text' ? `ai-${id}-text-model` : `ai-${id}-model`);
    if (input) { input.value = value; this.updateAiRow(id); }
  },

  /**
   * Asks the provider which models it offers (with the address and key in the row, else the
   * saved ones) and fills both lists: models that can read pictures for the first, every
   * model for the second. Runs by itself when a row is opened and when a key or address
   * is typed. You can still type any name.
   */
  async loadAiModels(id) {
    const out = document.getElementById(`ai-${id}-models-result`);
    const pictureList = document.getElementById(`ai-${id}-models`);
    const textList = document.getElementById(`ai-${id}-text-models`);
    if (!out || !pictureList || !textList) return;
    const btn = document.getElementById(`ai-${id}-models-btn`);
    if (btn) btn.disabled = true;
    out.style.color = 'var(--text-muted)';
    out.textContent = 'Asking…';
    const failed = (msg) => {
      out.style.color = 'var(--accent-pink)';
      out.textContent = msg;
      for (const l of [pictureList, textList]) { l.innerHTML = '<option value="">No list: type a name below</option>'; l.disabled = true; }
    };
    try {
      const values = this.aiFormValues().providers[id] || {};
      const r = await API.getAiProviderModels({ provider: id, url: values.url, api_key: values.api_key });
      if (!r.ok) return failed(`Could not get the list: ${r.reason}`);
      const opt = m => {
        const name = m.label && m.label !== m.id ? `${m.label} (${m.id})` : m.id;
        const extra = [m.note, m.vision === true ? 'sees pictures' : m.vision === false ? 'text only' : ''].filter(Boolean).join(', ');
        return `<option value="${UI.esc(m.id)}">${UI.esc(name)}${extra ? ' - ' + UI.esc(extra) : ''}</option>`;
      };
      // Grouped when the provider says what the models are for.
      const grouped = (models) => {
        const groups = [];
        for (const m of models) {
          const name = m.group || '';
          let g = groups.find(x => x.name === name);
          if (!g) groups.push(g = { name, models: [] });
          g.models.push(m);
        }
        return groups.map(g => g.name ? `<optgroup label="${UI.esc(g.name)}">${g.models.map(opt).join('')}</optgroup>` : g.models.map(opt).join('')).join('');
      };
      // The picture list leaves out models the provider says are text only.
      // When the provider has none it knows can, show them all rather than an empty list.
      const seeing = r.models.some(m => m.vision !== false) ? r.models.filter(m => m.vision !== false) : r.models;
      pictureList.innerHTML = '<option value="">Choose a model…</option>' + grouped(seeing);
      textList.innerHTML = '<option value="">Choose a model…</option>' + grouped(r.models);
      pictureList.disabled = textList.disabled = false;
      pictureList.onchange = () => { if (pictureList.value) this.pickAiModel(id, 'picture', pictureList.value); };
      textList.onchange = () => { if (textList.value) this.pickAiModel(id, 'text', textList.value); };
      // Show the model that is in each box, when it is in the list.
      const sync = (list, inputId) => { const v = (document.getElementById(inputId) || {}).value; if (v && [...list.options].some(o => o.value === v)) list.value = v; };
      sync(pictureList, `ai-${id}-model`);
      sync(textList, `ai-${id}-text-model`);
      out.style.color = r.models.length ? 'var(--success)' : 'var(--text-secondary)';
      out.textContent = r.models.length
        ? `${r.models.length} model${r.models.length === 1 ? '' : 's'} found.`
        : 'No models found. For Ollama, install one first (for example: ollama pull llava).';
      if (r.models.length && r.help) {
        out.appendChild(document.createTextNode(' ' + r.help + ' '));
        if (/^https:\/\//.test(r.help_url || '')) {
          const a = document.createElement('a');
          a.href = r.help_url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = 'Free limits per model';
          out.appendChild(a);
        }
      }
    } catch (e) {
      failed(e.message || 'Could not get the list');
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  /** Loads the lists again a moment after the key or address stops changing. */
  watchAiConnectFields() {
    document.querySelectorAll('#ai-provider-list .ai-provider-row').forEach(row => {
      const id = row.dataset.provider;
      const reload = () => {
        clearTimeout(row._aiTimer);
        row._aiTimer = setTimeout(() => { const body = document.getElementById(`ai-${id}-body`); if (body && !body.hidden) this.loadAiModels(id); }, 700);
      };
      const key = row.querySelector(`#ai-${id}-key`);
      const url = row.querySelector('#ai-ollama-url');
      if (key) key.addEventListener('input', () => { this.updateAiRow(id); if (key.value.trim().length >= 10) reload(); });
      if (url) url.addEventListener('input', reload);
      for (const f of [`#ai-${id}-model`, `#ai-${id}-text-model`]) {
        const el = row.querySelector(f);
        if (el) el.addEventListener('input', () => this.updateAiRow(id));
      }
      this.updateAiRow(id);
    });
  },

  /** Tests one provider with what is in its row, saved or not: with a picture, or with none. */
  async testAiProvider(id, mode = 'picture') {
    const btn = document.getElementById(mode === 'text' ? `ai-test-${id}-text` : `ai-test-${id}`);
    const out = document.getElementById(`ai-test-${id}-result`);
    if (!out) return;
    if (btn) btn.disabled = true;
    out.innerHTML = '<span style="color:var(--text-muted)">Testing…</span>';
    try {
      const r = await API.testAi({ ...this.aiFormValues(), only: id, mode });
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
