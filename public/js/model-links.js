/* ─── Add from link (#65) ───────────────────────────────────────────────
 * "Add from link" in the New Model dialog, and its settings (Settings, Model Sites).
 * The server does the work (/api/model-sites); this file only shows it.
 */
const ModelLinks = {
  // ── New Model dialog ──

  /** Adds the "Add from link" box to the top of the New Model dialog, when it can be used. */
  async addToNewModelDialog() {
    const form = document.getElementById('model-form');
    if (!form || document.getElementById('add-from-link')) return;
    let status;
    try {
      status = await API.request('/api/model-sites/status');
    } catch (e) {
      return; // not logged in any more: the dialog works as before
    }
    // The dialog may have been closed or replaced meanwhile.
    if (!form.isConnected || document.getElementById('add-from-link')) return;
    // Nothing is added when it is off, so the dialog stays as it was.
    if (!status || !status.thingiverse) return;
    const html = `
        <div class="form-group" id="add-from-link" style="padding:12px 14px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--bg-secondary)">
          <label class="form-label" for="add-from-link-input">Add from link</label>
          <div style="display:flex;gap:8px">
            <input class="form-input" type="text" inputmode="url" id="add-from-link-input" placeholder="https://www.thingiverse.com/thing:12345" autocomplete="off" style="flex:1;min-width:0">
            <button type="button" class="btn btn-primary" id="add-from-link-btn" onclick="ModelLinks.addFromLink()">Add</button>
          </div>
          <div style="font-size:.75rem;color:var(--text-muted);margin-top:6px">Paste a Thingiverse link to add the model with its name, description, creator, license, tags, pictures and files. Or fill in the form below.</div>
          <div id="add-from-link-message" role="alert" style="display:none;font-size:.8rem;margin-top:8px;color:var(--error)"></div>
        </div>`;
    form.insertAdjacentHTML('afterbegin', html);
    const input = document.getElementById('add-from-link-input');
    if (input) {
      // Enter adds from the link instead of sending the New Model form.
      input.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); ModelLinks.addFromLink(); }
      });
    }
  },

  showLinkMessage(text) {
    const el = document.getElementById('add-from-link-message');
    if (!el) return;
    el.textContent = text || '';
    el.style.display = text ? 'block' : 'none';
  },

  /** Asks the server to add the model at the pasted link, then opens it. */
  async addFromLink() {
    const input = document.getElementById('add-from-link-input');
    const btn = document.getElementById('add-from-link-btn');
    if (!input || !btn || btn.disabled) return;
    const url = input.value.trim();
    if (!url) {
      this.showLinkMessage('Paste the link of a Thingiverse thing first.');
      input.focus();
      return;
    }
    this.showLinkMessage('');
    const form = document.getElementById('model-form');
    const categorySelect = form && form.querySelector('select[name="category_id"]');
    const body = { url };
    if (categorySelect && categorySelect.value) body.category_id = categorySelect.value;

    btn.disabled = true;
    input.disabled = true;
    btn.textContent = 'Adding...';
    try {
      const result = await API.request('/api/model-sites/import', { method: 'POST', body: JSON.stringify(body) });
      const skipped = (result.skipped || []).map(s => `${s.name} (${s.reason})`);
      App.pendingFiles = [];
      App.closeModal();
      await App.loadCache();
      if (result.duplicate) {
        App.toast(result.message || 'This model is already in your library');
      } else {
        App.toast(`Added "${result.name}" from Thingiverse`);
      }
      if (skipped.length) App.toast(`Not added: ${skipped.join('; ')}`, 'info');
      App.navigate(`/models/${result.model_id}`);
    } catch (e) {
      btn.disabled = false;
      input.disabled = false;
      btn.textContent = 'Add';
      if (e.status === 401) {
        this.showLinkMessage("You're not logged in anymore. Log in again to add this model.");
        return;
      }
      this.showLinkMessage(e.message || 'The model could not be added.');
    }
  },

  // ── Settings, Model Sites (admins) ──

  async renderSettings(content) {
    const s = await API.request('/api/model-sites/settings');
    content.innerHTML = `
      <div class="glass-panel">
        <div class="panel-header"><div class="panel-title">Model Sites</div></div>
        <div class="panel-body">${this.settingsForm(s)}</div>
      </div>`;
  },

  settingsForm(s = {}) {
    const label = 'font-weight:600;font-size:0.85rem;color:var(--text-primary);display:block;margin-bottom:5px';
    const note = 'font-size:0.75rem;color:var(--text-muted);display:block;margin-top:6px;line-height:1.45';
    return `
      <form id="model-sites-form" onsubmit="ModelLinks.saveSettings(event)">
        <h3 style="margin-bottom:6px;font-size:1.05rem;font-weight:700;color:var(--text-primary)">Thingiverse</h3>
        <p style="font-size:0.8rem;color:var(--text-muted);margin-bottom:16px">
          With Add from link on, the New Model dialog takes a Thingiverse link and adds that model with its name,
          description, creator, license, tags, pictures and files, through Thingiverse's official API.
          Nothing is sent to Thingiverse until this is on and a token is saved. The App Token is your account's own: each person adds from a link with their own token, and nobody else uses yours.
        </p>
        <div style="background:var(--bg-secondary);border:1px solid var(--border);border-radius:var(--radius-md);padding:20px 22px;display:flex;flex-direction:column;gap:16px">
          <label style="display:flex;align-items:center;gap:8px;font-weight:600;font-size:0.85rem;color:var(--text-primary);cursor:pointer">
            <input type="checkbox" name="thingiverse_enabled" id="thingiverse-enabled" ${s.thingiverse_enabled ? 'checked' : ''}>
            Turn on Add from link for Thingiverse
          </label>
          <div>
            <label for="thingiverse-token" style="${label}">App Token</label>
            <input type="password" name="thingiverse_token" id="thingiverse-token" class="form-input" style="width:100%" autocomplete="off" spellcheck="false"
              placeholder="${s.thingiverse_token_set ? '•••••••• (saved, paste a new one to replace it)' : 'Paste the App Token here'}">
            <span id="thingiverse-token-state" style="${note}">${s.thingiverse_token_set
              ? `A token is saved. It stays on this server and is only shown to the Owner. ${UI.secretReveal('thingiverse', 'token')}`
              : 'No token is saved yet.'}</span>
            <span style="${note}">
              Get one by creating a free app at
              <a href="https://www.thingiverse.com/apps/create" target="_blank" rel="noopener noreferrer" style="color:var(--accent-cyan)">thingiverse.com/apps/create</a>
              (you accept Thingiverse's API terms there), then copy the app's App Token here.
              Models added this way keep their creator's name, license and a link to their page:
              follow each model's license.
            </span>
          </div>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding-top:14px;margin-top:16px;border-top:1px solid var(--border)">
          ${s.thingiverse_token_set
            ? '<button type="button" class="btn btn-secondary" id="thingiverse-remove-token" onclick="ModelLinks.removeToken()">Remove token</button>'
            : '<span></span>'}
          <button type="submit" class="btn btn-primary" style="padding:10px 24px;font-weight:600">Save</button>
        </div>
      </form>`;
  },

  async saveSettings(e) {
    e.preventDefault();
    const form = e.target;
    const body = { thingiverse_enabled: form.querySelector('[name="thingiverse_enabled"]').checked };
    const token = form.querySelector('[name="thingiverse_token"]').value.trim();
    if (token) body.thingiverse_token = token;
    try {
      const s = await API.request('/api/model-sites/settings', { method: 'POST', body: JSON.stringify(body) });
      if (s.thingiverse_enabled && !s.thingiverse_token_set) App.toast('Saved. Add from link works once an App Token is saved too.', 'info');
      else App.toast('Model site settings saved');
      this.refreshForm(form, s);
    } catch (err) {
      App.toast(err.message, 'error');
    }
  },

  async removeToken() {
    const form = document.getElementById('model-sites-form');
    try {
      const s = await API.request('/api/model-sites/settings', { method: 'POST', body: JSON.stringify({ remove_thingiverse_token: true }) });
      App.toast('Thingiverse token removed');
      if (form) this.refreshForm(form, s);
    } catch (err) {
      App.toast(err.message, 'error');
    }
  },

  refreshForm(form, s) {
    const wrapper = document.createElement('div');
    wrapper.innerHTML = this.settingsForm(s);
    form.replaceWith(wrapper.firstElementChild);
  }
};
window.ModelLinks = ModelLinks;
