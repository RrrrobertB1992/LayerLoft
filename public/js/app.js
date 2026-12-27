const App = {
  el: null,
  currentUser: null,
  /** May the logged-in account do it? `permission` is a key such as 'manageSettings' (UI.can). */
  can(permission) { return UI.can(permission); },
  /** The logged-in account is the Owner: the first account, with no limits. */
  isOwner() { return !!this.currentUser && this.currentUser.role === 'owner'; },
  searchTimeout: null,
  cache: { categories: [], tags: [], materials: [], users: [] },
  pendingFiles: [],
  selectedModelIds: [],
  lastSelectedModelId: null,
  selectedBrowsePaths: [],
  versionInfo: null,
  libraryViewMode: 'grid',

  // ── Init ──
  async init() {
    this.el = document.getElementById('app');

    // Check if returning from SSO callback or error (Issue #84)
    let hasSso = false;
    let ssoError = null;
    try {
      if (typeof window !== 'undefined' && window.location) {
        const urlParams = new URLSearchParams(window.location.search);
        hasSso = urlParams.has('sso');
        if (urlParams.get('error') === 'sso_failed') {
          ssoError = urlParams.get('message') || 'SSO authentication failed';
        }
        if (hasSso || ssoError) {
          urlParams.delete('sso');
          urlParams.delete('error');
          urlParams.delete('message');
          const newSearch = urlParams.toString();
          const cleanUrl = window.location.pathname + (newSearch ? `?${newSearch}` : '') + window.location.hash;
          window.history.replaceState({}, '', cleanUrl);
        }
      }
    } catch (e) {}

    const savedUser = localStorage.getItem('pv_user');
    if (savedUser) {
      try { this.currentUser = JSON.parse(savedUser); } catch(e) { localStorage.removeItem('pv_user'); }
    }
    
    if (this.currentUser || hasSso) {
      try {
        const user = await API.getMe();
        if (user && user.csrfToken) {
          localStorage.setItem('pv_csrf_token', user.csrfToken);
          this.currentUser = user;
          localStorage.setItem('pv_user', JSON.stringify(user));
        } else {
          localStorage.removeItem('pv_user');
          localStorage.removeItem('pv_csrf_token');
          this.currentUser = null;
        }
      } catch (e) {
        localStorage.removeItem('pv_user');
        localStorage.removeItem('pv_csrf_token');
        this.currentUser = null;
      }
    }

    if (ssoError) {
      setTimeout(() => this.toast(ssoError, 'error'), 300);
    }
    
    try {
      this.publicConfig = await API.getPublicConfig();
    } catch(e) { this.publicConfig = {}; }
    this.showAppVersion();
    this.applyFeatureToggles();
    if (!localStorage.getItem('gv_theme') && this.publicConfig && this.publicConfig.default_theme) {
      document.documentElement.setAttribute('data-theme', this.publicConfig.default_theme);
    }
    if (!localStorage.getItem('gv_accent') && this.publicConfig && this.publicConfig.default_accent) {
      document.documentElement.setAttribute('data-accent', this.publicConfig.default_accent);
    }

    if (this.publicConfig.require_login_to_view && !this.currentUser) {
      document.getElementById('app').innerHTML = '<div style="height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;background:var(--bg-primary)"><h1 style="margin-bottom:20px">LayerLoft</h1><button class="btn btn-primary btn-lg" onclick="App.showLogin()">Login to Access LayerLoft</button></div>';
      this.showLogin();
      return;
    }
    
    window.addEventListener('hashchange', () => this.route());
    // Closing or reloading the page with unsaved Settings changes asks first too.
    window.addEventListener('beforeunload', (e) => {
      const form = this.settingsForm;
      if (form && form.isConnected && this.settingsFormChanges(form).length) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
    
    // Setup keyboard shortcuts (Ctrl+K for search, Ctrl+B for sidebar toggle)
    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const input = document.getElementById('topbar-search-input') || document.getElementById('search-input');
        if (input) { input.focus(); input.select(); }
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        this.toggleSidebarCollapse();
      }
    });

    // Restore sidebar collapse state
    const savedCollapsed = localStorage.getItem('gv_sidebar_collapsed') === 'true';
    if (savedCollapsed) {
      document.getElementById('app-sidebar')?.classList.add('collapsed');
      document.body.classList.add('sidebar-collapsed');
    }

    await this.loadCache();
    await this.loadViewMode();
    this.renderSidebarCategories();
    this.renderSidebarCollections();
    this.checkUpdates();
    this.updateUserNav();
    this.updateThemeIcon();
    this.initPrinters();
    this.route();
    this.checkWhatsNew();
    // Right after a reset to stock: say what happened and ask for the login.
    let resetNotice = null;
    try { resetNotice = sessionStorage.getItem('ll_reset_notice'); } catch (e) { resetNotice = null; }
    if (resetNotice) {
      sessionStorage.removeItem('ll_reset_notice');
      if (!this.currentUser) this.showLogin(resetNotice);
      else this.toast(resetNotice, 'success');
    }
  },

  // Only remembers whether this browser has seen the welcome window, so it shows
  // once. It is not LayerLoft's version: that comes from package.json, through
  // publicConfig.version (see appVersion()).
  WHATS_NEW_VERSION: '2.5.0',

  appVersion() {
    return (this.publicConfig && this.publicConfig.version) || '';
  },

  // The version in the footer, from package.json. The update check sets it too,
  // but that check can fail (no internet), so it is set from the public config first.
  showAppVersion() {
    const verEl = document.getElementById('app-version');
    const version = this.appVersion();
    if (verEl && version) verEl.textContent = `v${version}`;
  },

  isFeatureEnabled(key) {
    if (!this.publicConfig) return true;
    if (this.publicConfig[key] === false || this.publicConfig[key] === 'false') {
      return false;
    }
    return true;
  },

  /** The support link from Settings, or '' when none is set (the Support buttons are then hidden). */
  supportUrl() {
    const url = this.publicConfig && this.publicConfig.support_url;
    return typeof url === 'string' && /^https?:\/\//i.test(url) ? url : '';
  },

  /** Shows the sidebar Support card with the link from Settings, or hides it when there is none. */
  applySupportLink() {
    if (typeof document === 'undefined' || !document.getElementById) return;
    const el = document.getElementById('sidebar-support-link');
    if (!el || typeof el.setAttribute !== 'function') return;
    const url = this.supportUrl();
    if (url) {
      el.setAttribute('href', url);
      el.style.display = '';
    } else {
      el.removeAttribute('href');
      el.style.display = 'none';
    }
  },

  applyFeatureToggles() {
    const flags = [
      'enable_categories',
      'enable_collections',
      'enable_tags',
      'enable_favorites',
      'enable_browse',
      'enable_stats',
      'enable_format_pills',
      'enable_print_history',
      'enable_sharing',
      'enable_printers',
      'show_card_format_badges',
      'show_card_file_count',
      'show_card_print_status'
    ];
    flags.forEach(flag => {
      const enabled = this.isFeatureEnabled(flag);
      document.body.setAttribute(`data-${flag.replace(/_/g, '-')}`, enabled ? 'true' : 'false');
    });
    this.applySupportLink();

    const density = (typeof localStorage !== 'undefined' && localStorage.getItem('gv_grid_density')) || (this.publicConfig && this.publicConfig.grid_density) || 'comfortable';
    document.body.setAttribute('data-grid-density', density);
    const grids = document.querySelectorAll('.model-grid');
    grids.forEach(g => {
      g.classList.remove('grid-compact', 'grid-comfortable', 'grid-large');
      g.classList.add(`grid-${density}`);
    });
  },

  setGridDensity(density, btn) {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('gv_grid_density', density);
    }
    this.applyFeatureToggles();
    const targetBtn = btn || (typeof document !== 'undefined' && document.querySelector(`.density-btn[onclick*="'${density}'"]`));
    if (targetBtn && targetBtn.parentElement) {
      targetBtn.parentElement.querySelectorAll('.density-btn').forEach(b => {
        if (b === targetBtn) {
          b.classList.add('active');
          b.classList.remove('btn-ghost');
        } else {
          b.classList.remove('active');
          b.classList.add('btn-ghost');
        }
      });
    }
  },

  checkWhatsNew() {
    const seenVersion = localStorage.getItem('gv_last_seen_version');
    // Recognize both '2.0.0' (saved by previous versions) and current WHATS_NEW_VERSION so it never repeats on refresh (#79)
    if (seenVersion === '2.0.0' || seenVersion === this.WHATS_NEW_VERSION) {
      if (seenVersion !== this.WHATS_NEW_VERSION) {
        localStorage.setItem('gv_last_seen_version', this.WHATS_NEW_VERSION);
      }
      return;
    }
    localStorage.setItem('gv_last_seen_version', this.WHATS_NEW_VERSION);
    setTimeout(() => {
      this.openWhatsNew();
    }, 500);
  },

  async openWhatsNew() {
    localStorage.setItem('gv_last_seen_version', this.WHATS_NEW_VERSION || '2.5.0');
    try {
      const res = await API.getReleaseNotes().catch(() => ({ notes: [] }));
      this.cachedReleaseNotes = res.notes || [];
      this.openModal(this.welcomeTitle(), UI.whatsNewModal(this.appVersion(), this.cachedReleaseNotes), 'modal-lg');
    } catch (e) {
      this.openModal(this.welcomeTitle(), UI.whatsNewModal(this.appVersion(), []), 'modal-lg');
    }
  },

  welcomeTitle() {
    const version = this.appVersion();
    return version ? `Welcome to LayerLoft v${version}` : 'Welcome to LayerLoft';
  },

  switchWhatsNewTab(tab) {
    const highlightsContent = document.getElementById('whatsnew-content-highlights');
    const changelogContent = document.getElementById('whatsnew-content-changelog');
    const highlightsBtn = document.getElementById('whatsnew-tab-btn-highlights');
    const changelogBtn = document.getElementById('whatsnew-tab-btn-changelog');

    if (tab === 'highlights') {
      if (highlightsContent) highlightsContent.style.display = 'block';
      if (changelogContent) changelogContent.style.display = 'none';
      if (highlightsBtn) highlightsBtn.classList.add('active');
      if (changelogBtn) changelogBtn.classList.remove('active');
    } else {
      if (highlightsContent) highlightsContent.style.display = 'none';
      if (changelogContent) changelogContent.style.display = 'block';
      if (highlightsBtn) highlightsBtn.classList.remove('active');
      if (changelogBtn) changelogBtn.classList.add('active');
    }
  },

  selectWhatsNewVersion(ver) {
    const note = (this.cachedReleaseNotes || []).find(n => n.version === ver);
    const body = document.getElementById('whatsnew-changelog-body');
    if (note && body) {
      body.innerHTML = UI.renderMarkdown(note.content);
    }
    document.querySelectorAll('.changelog-version-pill').forEach(btn => {
      btn.classList.remove('active');
    });
    const activeBtn = document.getElementById(`whatsnew-ver-${ver.replace(/\./g, '-')}`);
    if (activeBtn) {
      activeBtn.classList.add('active');
    }
  },

  dismissWhatsNew() {
    localStorage.setItem('gv_last_seen_version', this.WHATS_NEW_VERSION || '2.5.0');
    this.closeModal();
  },

  toggleSidebarCollapse() {
    const sidebar = document.getElementById('app-sidebar');
    if (!sidebar) return;
    const isCollapsed = sidebar.classList.toggle('collapsed');
    document.body.classList.toggle('sidebar-collapsed', isCollapsed);
    localStorage.setItem('gv_sidebar_collapsed', isCollapsed);
  },

  toggleMobileSidebar(force = null) {
    const sidebar = document.getElementById('app-sidebar');
    const backdrop = document.getElementById('sidebar-backdrop');
    if (!sidebar) return;
    const isOpen = force !== null ? force : !sidebar.classList.contains('mobile-open');
    sidebar.classList.toggle('mobile-open', isOpen);
    if (backdrop) backdrop.classList.toggle('active', isOpen);
  },

  renderSidebarCategories() {
    const list = document.getElementById('sidebar-categories-list');
    const group = document.getElementById('sidebar-categories-group');
    if (!list) return;
    if (!this.cache.categories || this.cache.categories.length === 0) {
      if (group) group.style.display = 'none';
      return;
    }
    if (group) group.style.display = 'flex';
    list.innerHTML = this.cache.categories.slice(0, 10).map(c => `
      <a href="#/models?category=${c.id}" class="sidebar-sub-item" title="${UI.esc(c.name)}">
        <span class="dot" style="background:${UI.esc(c.color || 'var(--accent-cyan)')}"></span>
        <span>${UI.esc(c.name)}</span>
      </a>
    `).join('');
  },

  async renderSidebarCollections() {
    const list = document.getElementById('sidebar-collections-list');
    const group = document.getElementById('sidebar-collections-group');
    if (!list) return;
    if (!this.currentUser) {
      if (group) group.style.display = 'none';
      return;
    }
    try {
      const projects = await API.getProjects();
      if (!projects || projects.length === 0) {
        list.innerHTML = `<span style="font-size:0.75rem;color:var(--text-muted);padding:4px 10px;font-style:italic">No collections yet</span>`;
        if (group) group.style.display = 'flex';
        return;
      }
      if (group) group.style.display = 'flex';
      list.innerHTML = projects.slice(0, 8).map(p => `
        <a href="#/projects/${p.id}" class="sidebar-sub-item" title="${UI.esc(p.name)} (${UI.countOf(p.model_count, 'model')})">
          <span style="display:inline-flex;align-items:center;color:${p.visibility === 'private' ? 'var(--accent-purple)' : 'var(--amber)'};opacity:0.95">
            ${p.visibility === 'private'
              ? '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>'
              : '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>'
            }
          </span>
          <span style="flex:1;overflow:hidden;text-overflow:ellipsis">${UI.esc(p.name)}</span>
          ${p.is_smart ? UI.smartIcon(12) : ''}
          <span style="font-size:0.65rem;color:var(--text-muted)">${p.model_count || 0}</span>
        </a>
      `).join('');
    } catch(e) {
      if (group) group.style.display = 'none';
    }
  },

  handleTopSearch(query) {
    clearTimeout(this.topSearchTimeout);
    this.topSearchTimeout = setTimeout(() => {
      const q = (query || '').trim();
      if (location.hash.startsWith('#/models')) {
        const searchInput = document.getElementById('search-input');
        if (searchInput) {
          searchInput.value = q;
          this.handleFilter();
        } else {
          this.navigate(q ? `/models?search=${encodeURIComponent(q)}` : '/models');
        }
      } else if (location.hash.startsWith('#/collections') || location.hash.startsWith('#/projects')) {
        this.collectionsSearchQuery = q;
        this.updateCollectionsGrid();
      } else if (q) {
        this.navigate(`/models?search=${encodeURIComponent(q)}`);
      }
    }, 200);
  },

  async initPrinters() {
    // The status widgets read the printers' addresses from the settings.
    if (!this.can('manageSettings')) return;
    try {
      const container = document.getElementById('nav-printers-widget');
      if (!container) return;
      const config = await API.getSystemSettings();
      let printers = [];
      try { if (config.printers) printers = JSON.parse(config.printers) || []; } catch(e){}
      // Only printers with a Moonraker address get a status widget (issue #58).
      printers = printers.filter(p => p && p.url);

      this.printerSockets = this.printerSockets || {};
      this.printerStatus = this.printerStatus || {};

      // Close the connection of a printer that was removed or lost its address.
      const ids = new Set(printers.map(p => String(p.id)));
      Object.keys(this.printerSockets).forEach(id => { if (!ids.has(id)) this.closePrinterSocket(id); });

      container.innerHTML = printers.map(p => `
        <div id="printer-widget-${UI.esc(p.id)}" class="sidebar-printer-card">
          <div class="sidebar-printer-header">
            <span style="display:flex;align-items:center;gap:6px;overflow:hidden;text-overflow:ellipsis">
              <span class="status-dot" style="width:6px;height:6px;border-radius:50%;background:var(--text-muted);display:inline-block;flex-shrink:0"></span>
              <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${UI.esc(p.name)}</span>
            </span>
          </div>
          ${UI.printerTempsMode(p) === 'hidden' ? '' : `<div class="sidebar-printer-temps" style="display:none">${UI.printerTempsHtml({}, ['extruder'])}</div><div class="sidebar-printer-job" style="display:none"></div>`}
        </div>
      `).join('');

      printers.forEach(p => {
        const existing = this.printerSockets[p.id];
        if (existing) {
          // Still connected: show it as connected again on the new widget,
          // with the temperatures it already had.
          if (existing.readyState === WebSocket.OPEN) {
            this.markPrinterConnected(p.id);
            this.drawPrinterTemps(p.id);
          }
          return;
        }

        try {
          const wsUrl = new URL('/websocket', p.url);
          wsUrl.protocol = wsUrl.protocol === 'https:' ? 'wss:' : 'ws:';
          const ws = new WebSocket(wsUrl.toString());
          this.printerSockets[p.id] = ws;
          this.setPrinterStatus(p.id, 'connecting');
          // What this connection knows: the nozzle heaters shown and each heater's temperature.
          ws.layerloft = { extruders: ['extruder'], temps: {}, job: {} };

          const subscribe = (extruders) => {
            ws.layerloft.extruders = extruders;
            const objects = { heater_bed: ['temperature', 'target'] };
            extruders.forEach(name => { objects[name] = ['temperature', 'target']; });
            // What it is printing and how far along (Klipper skips an object a printer lacks).
            objects.print_stats = ['state', 'filename', 'print_duration'];
            objects.virtual_sdcard = ['progress'];
            objects.display_status = ['progress'];
            ws.send(JSON.stringify({ jsonrpc: '2.0', method: 'printer.objects.subscribe', params: { objects }, id: 1 }));
            this.drawPrinterTemps(p.id);
          };

          ws.onopen = () => {
            this.markPrinterConnected(p.id);
            // Temperatures turned off for this printer: stay connected for the status dot only.
            const mode = UI.printerTempsMode(p);
            if (mode === 'hidden') return;
            if (mode === 'all') {
              // Ask Klipper which nozzle heaters the printer has (extruder, extruder1...).
              ws.send(JSON.stringify({ jsonrpc: '2.0', method: 'printer.objects.list', id: 2 }));
            } else {
              subscribe(['extruder']);
            }
          };

          ws.onmessage = (event) => {
            try {
              const msg = JSON.parse(event.data);
              if (msg.id === 2) {
                // The printer's object list (or an error): subscribe to every nozzle it has.
                const found = UI.printerExtruders(msg.result && msg.result.objects);
                subscribe(found.length ? found : ['extruder']);
                return;
              }
              let status = null;
              if (msg.method === 'notify_status_update' && msg.params && msg.params[0]) status = msg.params[0];
              else if (msg.id === 1 && msg.result && msg.result.status) status = msg.result.status;
              if (!status) return;
              // Updates only carry what changed, so keep the rest.
              Object.keys(status).forEach(name => {
                if (status[name] && typeof status[name].temperature === 'number') ws.layerloft.temps[name] = status[name].temperature;
              });
              const job = ws.layerloft.job;
              if (status.print_stats) {
                if (typeof status.print_stats.state === 'string') job.state = status.print_stats.state;
                if (typeof status.print_stats.filename === 'string') job.filename = status.print_stats.filename;
                if (typeof status.print_stats.print_duration === 'number') job.duration = status.print_stats.print_duration;
              }
              if (status.virtual_sdcard && typeof status.virtual_sdcard.progress === 'number') job.sdcardProgress = status.virtual_sdcard.progress;
              if (status.display_status && typeof status.display_status.progress === 'number') job.displayProgress = status.display_status.progress;
              this.drawPrinterTemps(p.id);
            } catch(e){}
          };
          
          ws.onclose = () => {
            if (this.printerSockets[p.id] === ws) this.setPrinterStatus(p.id, 'offline');
            const widget = document.getElementById(`printer-widget-${p.id}`);
            if(widget) {
              const dot = widget.querySelector('.status-dot');
              if (dot) dot.style.background = 'var(--error)';
              const temps = widget.querySelector('.sidebar-printer-temps');
              if (temps) temps.style.display = 'none';
              const jobBox = widget.querySelector('.sidebar-printer-job');
              if (jobBox) jobBox.style.display = 'none';
            }
            if (this.printerSockets[p.id] === ws) delete this.printerSockets[p.id];
          };
        } catch(e) {
          console.error('Failed to connect to printer WS', p.url, e);
        }
      });
    } catch(err) { console.error('Failed to init printers', err); }
  },

  /** Shows a printer's sidebar widget as connected, with its temperatures if it has them. */
  markPrinterConnected(id) {
    this.setPrinterStatus(id, 'online');
    const widget = document.getElementById(`printer-widget-${id}`);
    if (!widget) return;
    const dot = widget.querySelector('.status-dot');
    if (dot) dot.style.background = 'var(--success)';
    const temps = widget.querySelector('.sidebar-printer-temps');
    if (temps) temps.style.display = 'flex';
  },

  /** Draws a printer's temperatures in its sidebar widget from what its connection knows. */
  drawPrinterTemps(id) {
    const ws = this.printerSockets && this.printerSockets[id];
    const widget = document.getElementById(`printer-widget-${id}`);
    const box = widget && widget.querySelector('.sidebar-printer-temps');
    if (!ws || !ws.layerloft || !box) return;
    box.innerHTML = UI.printerTempsHtml(ws.layerloft.temps, ws.layerloft.extruders);
    // The job line shows only while the printer prints or is paused.
    const jobBox = widget.querySelector('.sidebar-printer-job');
    if (jobBox) {
      const html = UI.printerJobHtml(ws.layerloft.job);
      jobBox.innerHTML = html;
      jobBox.style.display = html ? 'block' : 'none';
    }
  },

  /** Closes a printer's sidebar connection without marking its widget as failed. */
  closePrinterSocket(id) {
    const ws = this.printerSockets && this.printerSockets[id];
    if (!ws) return;
    ws.onclose = null;
    ws.onmessage = null;
    try { ws.close(); } catch(e) {}
    delete this.printerSockets[id];
    if (this.printerStatus) delete this.printerStatus[id];
  },

  /**
   * Notes whether a printer's sidebar connection is 'connecting', 'online' or 'offline',
   * and shows it on the printer's row in Settings > 3D Printers when that is open.
   */
  setPrinterStatus(id, status) {
    this.printerStatus = this.printerStatus || {};
    this.printerStatus[id] = status;
    const row = [...document.querySelectorAll('.printer-item')].find(el => el.dataset.printerId === String(id));
    const dot = row && row.querySelector('.printer-status-dot');
    if (dot && dot.dataset.state !== 'none') dot.outerHTML = UI.printerStatusHtml(this.printerConnected(id));
  },

  /** Whether a printer's sidebar connection is open (true), closed (false) or not known yet (null). */
  printerConnected(id) {
    const status = this.printerStatus && this.printerStatus[id];
    return status === 'online' ? true : status === 'offline' ? false : null;
  },

  async checkUpdates() {
    try {
      const info = await API.getUpdateStatus();
      if (info) {
        this.versionInfo = info;
        const verEl = document.getElementById('app-version');
        if (verEl) verEl.textContent = `v${info.currentVersion}`;
        
        if (info.hasUpdate) {
          const badge = document.getElementById('update-badge');
          if (badge) badge.style.display = 'inline-flex';
        }
      }
    } catch(e) { console.warn('Update check failed', e); }
  },

  showUpdateInfo() {
    if (this.versionInfo) {
      this.openModal('Update Available', UI.aboutSection(this.versionInfo));
    }
  },

  toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme') || localStorage.getItem('gv_theme') || 'glass';
    const nextTheme = current === 'light' ? 'glass' : 'light';
    document.documentElement.setAttribute('data-theme', nextTheme);
    localStorage.setItem('gv_theme', nextTheme);
    this.updateThemeIcon();
    document.querySelectorAll('.theme-selector').forEach(s => {
      s.value = nextTheme;
    });
    this.setAccent(localStorage.getItem('gv_accent') || 'blue');
  },

  updateThemeIcon() {
    const btn = document.getElementById('theme-toggle');
    if (!btn) return;
    const isLight = document.documentElement.getAttribute('data-theme') === 'light';
    btn.innerHTML = isLight 
      ? `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`
      : `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>`;
    btn.title = isLight ? "Switch to Dark Mode" : "Switch to Light Mode";
  },

  async loadCache() {
    try {
      const [cats, tags, mats] = await Promise.all([
        API.getCategories(), API.getTags(), API.getMaterials()
      ]);
      this.cache.categories = cats || [];
      this.cache.tags = tags || [];
      this.cache.materials = mats || [];
      // The sidebar lists the categories from this cache, so it follows every
      // change that reloads the cache (new, renamed or deleted categories, and the
      // ones automatic sorting adds) without a page reload.
      this.renderSidebarCategories();
      // The printers' bed sizes, for the bed check and the "Fits on" filter (#59).
      await this.loadPrinterBeds();
      
      // Only try to fetch users if logged in
      if (this.currentUser) {
        try {
          this.cache.users = await API.getUsers();
        } catch(e) { /* user might not have permissions, just ignore */ }
        // Whether the Suggest tags buttons show (an AI provider is turned on).
        this.loadAiStatus();
      }
    } catch (e) { console.error('Cache load failed:', e); }
  },

  /** The printers with a bed size, in App.cache.printers (#59). */
  async loadPrinterBeds() {
    try {
      const list = await API.getPrinterBeds();
      this.cache.printers = (Array.isArray(list) ? list : []).filter(p => typeof BedCheck !== 'undefined' && BedCheck.bedOf(p));
    } catch (e) {
      this.cache.printers = this.cache.printers || [];
    }
    return this.cache.printers;
  },

  async loadViewMode() {
    try {
      const res = await API.getViewMode();
      if (res) this.libraryViewMode = res.library_view_mode || 'grid';
    } catch(e) { /* default to grid */ }
    // The Grid / Folders buttons on the Models page remember this browser's pick,
    // which wins over the default an admin sets in Settings.
    const own = localStorage.getItem('layerloft_library_view');
    if (own === 'grid' || own === 'folder') this.libraryViewMode = own;
  },

  /** Switches the Models page between the model grid and the Folders view. */
  setLibraryView(mode) {
    if (mode !== 'grid' && mode !== 'folder') return;
    localStorage.setItem('layerloft_library_view', mode);
    this.libraryViewMode = mode;
    this.selectedBrowsePaths = [];
    this.selectedModelIds = [];
    if (location.hash === '#/models' || location.hash.startsWith('#/models?')) {
      this.renderModels({});
      if (location.hash !== '#/models') history.replaceState(null, '', '#/models');
    } else {
      this.navigate('/models');
    }
  },

  /** Sorts folders or files in the Folders view the way the toolbar's sort asks. */
  sortBrowseItems(items, mode) {
    const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), undefined, { numeric: true, sensitivity: 'base' });
    const newest = key => (a, b) => String(b[key] || '').localeCompare(String(a[key] || '')) || byName(a, b);
    const most = key => (a, b) => (Number(b[key]) || 0) - (Number(a[key]) || 0) || byName(a, b);
    const cmp = {
      name: byName,
      updated: newest('updated_at'),
      created: newest('created_at'),
      size: most('size'),
      prints: most('print_count'),
      // Creator A to Z, with folders that have no creator last.
      creator: (a, b) => (!a.creator - !b.creator) || String(a.creator || '').localeCompare(String(b.creator || ''), undefined, { sensitivity: 'base' }) || byName(a, b)
    }[mode] || byName;
    return items.slice().sort(cmp);
  },

  /** Marks which of the Grid, List and Folders buttons is in use. */
  highlightLibraryViewButtons() {
    const folder = this.libraryViewMode === 'folder' && !!document.getElementById('browse-content');
    const look = localStorage.getItem('gv_view_mode') || 'grid';
    const color = on => on ? 'var(--accent-cyan)' : 'inherit';
    const g = document.getElementById('view-mode-grid');
    const l = document.getElementById('view-mode-list');
    const f = document.getElementById('view-mode-folders');
    if (g) g.style.color = color(!folder && look === 'grid');
    if (l) l.style.color = color(!folder && look === 'list');
    if (f) f.style.color = color(folder);
  },

  // ── Routing ──
  route() {
    // Leaving Settings with unsaved changes on User Interface, System or Security asks
    // first; staying puts the address back, without drawing the page again.
    const openForm = this.settingsForm;
    if (openForm && openForm.isConnected && !this.confirmLeaveSettingsForm()) {
      history.replaceState(null, '', `#/settings?tab=${openForm.dataset.tab}`);
      return;
    }
    // Each page change gets a number. A page that loads data checks it after the load,
    // so an older page that finishes late doesn't draw over the page now open.
    this.routeSeq = (this.routeSeq || 0) + 1;
    const hash = location.hash.slice(1) || '/';
    const [path, query] = hash.split('?');
    const params = new URLSearchParams(query || '');

    this.toggleMobileSidebar(false);

    const links = document.querySelectorAll('.sidebar-nav-item, .sidebar-sub-item');
    links.forEach(l => l.classList.remove('active'));
    
    // Clear selection when navigating
    this.selectedModelIds = [];
    this.selectedBrowsePaths = [];
    this.selectedCollectionIds = [];
    this.selectedCollectionModelIds = [];
    this.copyingCollectionModelIds = null;
    this.renderBulkBar();
    this.renderBulkBrowseBar();

    if (path === '/' || path === '/dashboard') {
      const defaultLanding = this.publicConfig?.default_landing_page || 'dashboard';
      if (path === '/' && defaultLanding !== 'dashboard') {
        if (defaultLanding === 'models') {
          return this.navigate('/models');
        } else if (defaultLanding === 'browse') {
          return this.navigate('/browse');
        } else if (defaultLanding === 'collections') {
          return this.navigate('/collections');
        }
      }
      document.getElementById('nav-dashboard')?.classList.add('active');
      this.renderDashboard();
    } else if (path === '/models') {
      document.getElementById('nav-models')?.classList.add('active');
      // The new Models page hands some steps to this page: ?do=new (New Model),
      // ?do=link (New Model, at Add from link), ?do=import (Import Folder), ?do=check
      // (Check Library), ?do=save (Save search as smart collection, with the filters),
      // and ?do=suggest&ids=1,2 (Suggest tags for those models).
      const action = params.get('do');
      const ids = (params.get('ids') || '').split(',').map(Number).filter(n => Number.isInteger(n) && n > 0);
      params.delete('do');
      params.delete('ids');
      const rest = params.toString();
      const done = this.renderModels(Object.fromEntries(params));
      if (action) {
        Promise.resolve(done).then(() => {
          history.replaceState(null, '', `#/models${rest ? `?${rest}` : ''}`);
          if (action === 'new' || action === 'link') {
            if (!this.currentUser) return;
            this.showCreateModel();
            if (action === 'link') setTimeout(() => document.getElementById('add-from-link-input')?.focus(), 300);
          } else if (action === 'import' && this.can('importFolder')) {
            this.openFolderImport();
          } else if (action === 'check' && this.can('organizeLibrary')) {
            this.checkLibrary();
          } else if (action === 'save' && this.currentUser) {
            this.saveSearchAsSmartCollection();
          } else if (action === 'suggest' && ids.length && typeof this.openBulkAiSuggest === 'function') {
            this.selectedModelIds = ids;
            this.renderBulkBar();
            this.openBulkAiSuggest();
          }
        });
      }
    } else if (path === '/browse') {
      // The "Folder Explorer" landing page (Settings > User Interface) opens the
      // Models page in the Folders view. There was no page at #/browse, so it showed
      // the Dashboard.
      if (this.isFeatureEnabled('enable_browse')) this.libraryViewMode = 'folder';
      history.replaceState(null, '', '#/models');
      document.getElementById('nav-models')?.classList.add('active');
      this.renderModels({});
    } else if (path.startsWith('/models/')) {
      document.getElementById('nav-models')?.classList.add('active');
      this.renderModelDetail(path.split('/')[2]);
    } else if (path === '/projects' || path === '/collections') {
      document.getElementById('nav-collections')?.classList.add('active');
      // ?new=1 (the new menu's New collection button) opens the New Collection window.
      const wantsNew = params.get('new') === '1' && this.currentUser;
      Promise.resolve(this.renderProjects()).then(() => {
        if (!wantsNew) return;
        history.replaceState(null, '', '#/collections');
        this.showCreateProject();
      });
    } else if (path.startsWith('/projects/') || path.startsWith('/collections/')) {
      document.getElementById('nav-collections')?.classList.add('active');
      this.renderProjectDetail(path.split('/')[2]);
    } else if (path.startsWith('/share/')) {
      this.renderSharedModel(path.split('/')[2]);
    } else if (path === '/profile') {
      this.renderProfile();
    } else if (path === '/settings') {
      if (!UI.canOpenSettings()) {
        this.toast('Admin access required', 'error');
        this.navigate('/');
        return;
      }
      document.getElementById('nav-settings')?.classList.add('active');
      this.renderSettings(params.get('tab') || 'categories');
    } else if (path === '/register') {
      this.showRegister(params.get('token') || params.get('invite'));
    } else if (path === '/reset-password') {
      this.showResetPassword(params.get('token'));
    } else {
      this.renderDashboard();
    }
  },

  navigate(path) {
    location.hash = path;
  },

  previewTheme(targetTheme) {
    const sel = document.querySelector('.theme-selector');
    const t = targetTheme || (sel ? sel.value : (localStorage.getItem('gv_theme') || 'glass'));
    document.documentElement.setAttribute('data-theme', t);
    localStorage.setItem('gv_theme', t);
    this.updateThemeIcon();
    document.querySelectorAll('.theme-selector').forEach(s => {
      s.value = t;
    });
    this.setAccent(localStorage.getItem('gv_accent') || 'blue');
  },

  setAccent(a) {
    document.documentElement.setAttribute('data-accent', a);
    localStorage.setItem('gv_accent', a);
    document.querySelectorAll('.accent-color-btn').forEach(btn => {
      const isSelected = btn.dataset.accent === a || (a === 'blue' && (btn.dataset.accent === 'blue' || btn.dataset.accent === 'cyan'));
      btn.style.boxShadow = isSelected ? '0 0 0 2px var(--bg-secondary), 0 0 0 4px var(--text-primary)' : 'none';
      btn.style.outline = 'none';
    });
    const hiddenInput = document.getElementById('setting-default-accent');
    if (hiddenInput) hiddenInput.value = a;
  },

  // ── Toast ──
  toast(msg, type = 'success') {
    const c = document.getElementById('toast-container');
    const t = document.createElement('div');
    t.className = `toast ${type}`;
    t.textContent = msg;
    c.appendChild(t);
    setTimeout(() => { t.style.opacity = '0'; setTimeout(() => t.remove(), 300); }, 3000);
  },

  // ── Modal ──
  openModal(title, content, modalClass = '') {
    const modal = document.getElementById('modal');
    if (modal) {
      modal.className = 'modal' + (modalClass ? ` ${modalClass}` : '');
    }
    document.getElementById('modal-title').textContent = title;
    document.getElementById('modal-body').innerHTML = content;
    document.getElementById('modal-overlay').classList.add('active');

    // Snapshot initial form state for dirty confirmation check on dismiss
    setTimeout(() => {
      const form = document.querySelector('#modal-body form');
      if (form) {
        this.initialModalFormSnapshot = new URLSearchParams(new FormData(form)).toString();
      } else {
        this.initialModalFormSnapshot = null;
      }
    }, 50);
  },

  isModalFormDirty() {
    const form = document.querySelector('#modal-body form');
    if (!form) return false;
    if (this.pendingFiles && this.pendingFiles.length > 0) return true;
    if (this.initialModalFormSnapshot !== null) {
      const currentSnapshot = new URLSearchParams(new FormData(form)).toString();
      return currentSnapshot !== this.initialModalFormSnapshot;
    }
    return false;
  },

  dismissModal() {
    if (this.isModalFormDirty()) {
      if (!confirm('You have unsaved changes. Are you sure you want to close and discard them?')) {
        return;
      }
    }
    this.closeModal();
  },

  closeModal() {
    const title = document.getElementById('modal-title')?.textContent || '';
    const isLocalhost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    if (!isLocalhost && (title.includes('LayerLoft 2.0') || title.includes('LayerLoft v2'))) {
      localStorage.setItem('gv_last_seen_version', '2.0.0');
    }
    document.getElementById('modal-overlay').classList.remove('active');
    const modal = document.getElementById('modal');
    if (modal) {
      modal.className = 'modal';
      // A closed dialog stays in the page, hidden, so its 3D viewer is stopped here.
      if (typeof Viewer !== 'undefined') Viewer.releaseIn(modal);
    }
    this.initialModalFormSnapshot = null;
    // A login dialog closed without logging in doesn't open anything later.
    this.afterLogin = null;
  },

  // ─── Dashboard ────────────────────────────────────────────────────────
  async renderDashboard() {
    const seq = this.routeSeq;
    this.el.innerHTML = `<div class="page-header"><div><h1 class="page-title">Dashboard</h1><p class="page-subtitle">Your 3D printing overview</p></div></div><div class="stats-grid"><div class="stat-card"><div class="skeleton" style="width:60%;height:32px;margin-top:40px"></div></div><div class="stat-card"><div class="skeleton" style="width:60%;height:32px;margin-top:40px"></div></div><div class="stat-card"><div class="skeleton" style="width:60%;height:32px;margin-top:40px"></div></div><div class="stat-card"><div class="skeleton" style="width:60%;height:32px;margin-top:40px"></div></div></div>`;
    try {
      const stats = await API.getStats();
      if (seq !== this.routeSeq) return;
      this.el.innerHTML = `
        <div class="page-header"><div><h1 class="page-title">Dashboard</h1><p class="page-subtitle">Your 3D printing overview</p></div></div>
        ${UI.statsCards(stats)}
        <div class="dashboard-panels">
          <div class="glass-panel"><div class="panel-header"><div class="panel-title"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:6px"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>Recent Models</div></div><div class="panel-body">${UI.recentModels(stats.recentModels)}</div></div>
          <div class="glass-panel"><div class="panel-header"><div class="panel-title"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:6px"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>Recent Prints</div></div><div class="panel-body">${UI.recentPrints(stats.recentPrints)}</div></div>
          <div class="glass-panel"><div class="panel-header"><div class="panel-title"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:6px"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/></svg>Material Usage</div></div><div class="panel-body">${UI.materialChart(stats.materialUsage)}</div></div>
        </div>`;
    } catch (e) {
      if (seq !== this.routeSeq) return;
      this.el.innerHTML = '<div class="empty-state"><div class="empty-state-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="color:var(--warning)"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg></div><div class="empty-state-text">Failed to load dashboard</div></div>';
    }
  },

  // ─── Models List ──────────────────────────────────────────────────────
  async renderModels(params = {}) {
    // check if we should show folder view instead (only when no search/category/tag/format filter is active)
    const hasActiveFilter = !!(params.search || params.category || params.tag || (params.format && params.format !== 'all') || params.user || params.printed || params.fits || params.project_id);
    if (this.libraryViewMode === 'folder' && this.isFeatureEnabled('enable_browse') && !hasActiveFilter) {
      return this.renderBrowse(params.path || '');
    }

    // Reset format filter when navigating to a new category or route without format param (Issue #76)
    const activeFormat = params.format || 'all';
    this.currentFormatFilter = activeFormat;
    this.lastCategoryFilter = params.category || '';
    const toolbar = UI.toolbar(this.cache.categories, this.cache.tags, this.cache.users, activeFormat);
    this.el.innerHTML = `
      <div class="page-header">
        <div><h1 class="page-title">Models</h1><p class="page-subtitle">Manage your 3D model library</p></div>
      </div>
      ${toolbar}
      ${params.fits ? '<div id="fits-note" class="fits-note" style="margin:-4px 0 14px;font-size:.85rem;color:var(--text-muted)"></div>' : ''}
      <div id="models-grid"><div class="model-grid">${'<div class="model-card"><div class="model-card-thumb"><div class="skeleton" style="width:100%;height:100%"></div></div><div class="model-card-body"><div class="skeleton" style="width:70%;height:18px;margin-bottom:8px"></div><div class="skeleton" style="width:40%;height:14px"></div></div></div>'.repeat(6)}</div></div>`;

    // Restore filter values
    if (params.search) {
      const sInput = document.getElementById('search-input');
      if (sInput) sInput.value = params.search;
      const topInput = document.getElementById('topbar-search-input');
      if (topInput && topInput.value !== params.search) topInput.value = params.search;
    }
    if (params.category) document.getElementById('filter-category').value = params.category;
    if (params.tag) document.getElementById('filter-tag').value = params.tag;
    if (params.user) document.getElementById('filter-user').value = params.user;
    if (params.printed) document.getElementById('filter-printed').value = params.printed;
    if (params.fits) {
      // A printer removed since the address was made still shows, as "(removed printer)".
      const fitsSelect = document.getElementById('filter-fits');
      if (fitsSelect) fitsSelect.outerHTML = UI.fitsFilterSelect(params.fits);
      else document.getElementById('filter-printed')?.insertAdjacentHTML('afterend', UI.fitsFilterSelect(params.fits));
    }
    if (params.sort) document.getElementById('filter-sort').value = params.sort;
    if (params.limit) {
      const limitSelect = document.getElementById('filter-limit');
      if (limitSelect) limitSelect.value = params.limit;
    }

    // Check Library and Import Folder show only for accounts that may use them.
    if (!this.can('organizeLibrary')) {
      const checkBtn = document.getElementById('check-library-btn');
      if (checkBtn) checkBtn.style.display = 'none';
    }
    if (!this.can('importFolder')) {
      const importBtn = document.getElementById('import-folder-btn');
      if (importBtn) importBtn.style.display = 'none';
    }

    this.updateSaveSearchButton();
    if (params.fits) this.loadFitsNote(params);
    await this.fetchAndRenderModels(params);
  },

  /**
   * The line under the toolbar while "Fits on" is picked (#59): models whose 3D files
   * aren't measured yet aren't listed, and whoever may change them can measure them now.
   */
  async loadFitsNote(params) {
    const el = document.getElementById('fits-note');
    if (!el) return;
    const canMeasure = UI.canEditSomeModels();
    let total = 0;
    if (canMeasure) {
      try { total = (await API.getUnmeasuredFiles()).total || 0; } catch (e) { total = 0; }
    }
    if (!el.isConnected) return;
    if (total > 0) {
      el.innerHTML = `${total === 1 ? '1 3D file hasn\'t' : `${total} 3D files haven't`} been measured yet, so ${total === 1 ? 'its model isn\'t' : 'their models aren\'t'} listed. <button type="button" class="btn btn-secondary btn-xs" id="measure-files-btn" onclick="App.measureUnmeasuredFiles()">Measure now</button>`;
    } else {
      el.textContent = canMeasure
        ? 'Models are listed when all their 3D files fit this printer, whole or in batches.'
        : 'Models are listed when all their 3D files fit this printer. A file is measured the first time someone who can change its model opens it.';
    }
  },

  /** Measures every 3D file that has no size yet, in this browser, then lists the models again (#59). */
  async measureUnmeasuredFiles() {
    const el = document.getElementById('fits-note');
    if (!el || this.measuringFiles || typeof Viewer === 'undefined' || !Viewer.measureFile) return;
    this.measuringFiles = true;
    let done = 0;
    let failed = 0;
    const tried = new Set();
    let total = 0;
    try {
      for (;;) {
        const res = await API.getUnmeasuredFiles();
        const files = res.files;
        if (!total) total = res.total || 0;
        const todo = (files || []).filter(f => !tried.has(f.id));
        if (!todo.length) break;
        for (const f of todo) {
          tried.add(f.id);
          if (!el.isConnected) return;
          el.textContent = `Measuring ${f.original_name} (${done + failed + 1} of ${Math.max(total, done + failed + 1)})…`;
          try {
            const size = BedCheck.cleanSize(await Viewer.measureFile(f));
            if (!size) throw new Error('No size');
            await API.setFileSize(f.id, size, f.up_axis);
            done++;
          } catch (e) {
            console.warn(`[Bed check] Could not measure ${f.original_name}: ${e.message}`);
            failed++;
          }
        }
      }
    } catch (e) {
      this.toast(e.message || 'Could not measure the files', 'error');
    } finally {
      this.measuringFiles = false;
    }
    if (!el.isConnected) return;
    this.toast(failed ? `Measured ${done} files. ${failed} could not be measured.` : `Measured ${done} ${done === 1 ? 'file' : 'files'}`, failed ? 'error' : 'success');
    const params = Object.fromEntries(new URLSearchParams((window.location.hash.split('?')[1]) || ''));
    el.textContent = '';
    await this.fetchAndRenderModels(params);
    if (failed) el.textContent = `${failed} ${failed === 1 ? 'file' : 'files'} could not be measured, so ${failed === 1 ? 'its model isn\'t' : 'their models aren\'t'} listed.`;
    else this.loadFitsNote(params);
  },

  // ─── Folder Browser ─────────────────────────────────────────────────
  async renderBrowse(browsePath = '') {
    this.currentBrowsePath = browsePath;
    const toolbar = UI.toolbar(this.cache.categories, this.cache.tags, this.cache.users);
    this.el.innerHTML = `
      <div class="page-header">
        <div><h1 class="page-title">Models</h1><p class="page-subtitle">Folders view: one folder per category, and one per model</p></div>
      </div>
      ${toolbar}
      <div id="browse-header" class="browse-header"></div>
      <div id="browse-wrapper" class="browse-wrapper">
        <div id="browse-tree" class="browse-tree"><div class="skeleton" style="width:240px;height:300px;border-radius:8px"></div></div>
        <div id="browse-content" style="flex:1;min-width:0"><div class="model-grid">${'<div class="model-card"><div class="model-card-thumb"><div class="skeleton" style="width:100%;height:100%"></div></div><div class="model-card-body"><div class="skeleton" style="width:70%;height:18px;margin-bottom:8px"></div><div class="skeleton" style="width:40%;height:14px"></div></div></div>'.repeat(6)}</div></div>
      </div>`;

    try {
      // fetch tree and current folder in parallel
      const [tree, data] = await Promise.all([
        API.getFolderTree(),
        API.browseLibrary(browsePath)
      ]);

      // The toolbar was drawn again, so put back the sort in use and mark the Folders button.
      const sortSelect = document.getElementById('filter-sort');
      if (sortSelect) sortSelect.value = this.browseSort || 'name';
      this.highlightLibraryViewButtons();

      // render tree sidebar
      const treeEl = document.getElementById('browse-tree');
      if (treeEl) treeEl.innerHTML = UI.folderTree(tree, browsePath);

      // render header with breadcrumbs, New Folder button, and search
      const headerEl = document.getElementById('browse-header');
      if (headerEl) {
        const fileCount = data.files.filter(f => f.type !== 'image').length;
        headerEl.innerHTML = `
          <div class="browse-header-path">
            ${UI.breadcrumbs(data.currentPath)}
            ${this.can('organizeLibrary') && (!data.virtual || data.currentPath === '@store') ? `<button class="btn btn-secondary btn-sm" onclick="App.handleCreateFolder(${UI.jsArg(data.currentPath)})">${data.virtual ? '+ New Category' : '+ New Folder'}</button>` : ''}
            ${data.virtual && data.model_id ? `<button class="btn btn-secondary btn-sm" onclick="App.navigate('/models/${data.model_id}')">Open model page</button>` : ''}
          </div>
          <div class="browse-header-tools">
            <span style="font-size:0.85rem;color:var(--text-muted);white-space:nowrap" id="browse-counter">Showing ${data.folders.length} Folders / ${fileCount} Files</span>
            <div class="browse-filter">
              <input type="text" id="browse-search" placeholder="Filter this folder..." class="form-input" onkeyup="App.handleBrowseSearch(event)" style="padding:6px 12px; font-size:.9rem;">
            </div>
          </div>
        `;
      }

      // render folder contents
      const container = document.getElementById('browse-content');
      if (!container) return;

      const sortMode = this.browseSort || 'name';
      data.folders = this.sortBrowseItems(data.folders, sortMode);
      data.files = this.sortBrowseItems(data.files, sortMode);

      const foldersHtml = data.folders.map(f => UI.folderCard(f)).join('');
      const filesHtml = data.files.filter(f => f.type !== 'image').map(f => UI.browseFileCard(f)).join('');

      if (!data.folders.length && !data.files.length) {
        container.innerHTML = `
          <div class="empty-state"><div class="empty-state-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg></div><div class="empty-state-text">This folder is empty</div><div class="empty-state-sub">No 3D files or subfolders found here</div></div>`;
        return;
      }

      container.innerHTML = `
        <div class="model-grid">
          ${foldersHtml}
          ${filesHtml}
        </div>`;

      this.renderBulkBrowseBar();

      // trigger STL thumbnail rendering
      if (typeof Viewer !== 'undefined' && Viewer.generateThumbnails) {
        setTimeout(() => Viewer.generateThumbnails(), 50);
      }
    } catch(e) {
      console.error(e);
      const container = document.getElementById('browse-content');
      if (container) container.innerHTML = '<div class="empty-state"><div class="empty-state-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="color:var(--warning)"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg></div><div class="empty-state-text">Failed to load folder</div></div>';
    }
  },

  browseTo(folderPath) {
    this.navigate(`/models?path=${encodeURIComponent(folderPath)}`);
  },

  handleBrowseSearch(e) {
    const q = e.target.value;
    clearTimeout(this.browseSearchTimeout);
    this.browseSearchTimeout = setTimeout(async () => {
      const container = document.getElementById('browse-content');
      if (!container) return;
      
      container.innerHTML = '<div class="model-grid">' + '<div class="model-card"><div class="model-card-thumb"><div class="skeleton" style="width:100%;height:100%"></div></div><div class="model-card-body"><div class="skeleton" style="width:70%;height:18px;margin-bottom:8px"></div><div class="skeleton" style="width:40%;height:14px"></div></div></div>'.repeat(6) + '</div>';
      
      try {
        const data = q ? await API.searchLibrary(q) : await API.browseLibrary(new URLSearchParams(location.hash.split('?')[1]).get('path') || '');
        
        // Filter based on toolbar settings
        const sortMode = this.browseSort || 'name';
        data.folders = this.sortBrowseItems(data.folders, sortMode);
        data.files = this.sortBrowseItems(data.files, sortMode);

        const foldersHtml = data.folders.map(f => UI.folderCard(f)).join('');
        const filesHtml = data.files.filter(f => f.type !== 'image').map(f => UI.browseFileCard(f)).join('');
        
        if (!data.folders.length && !data.files.length) {
          container.innerHTML = `<div class="empty-state"><div class="empty-state-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg></div><div class="empty-state-text">No matches found</div></div>`;
          return;
        }
        
        container.innerHTML = `<div class="model-grid">${foldersHtml}${filesHtml}</div>`;
        this.renderBulkBrowseBar();
        if (typeof Viewer !== 'undefined' && Viewer.generateThumbnails) setTimeout(() => Viewer.generateThumbnails(), 50);
      } catch(err) {
        container.innerHTML = '<div class="empty-state"><div class="empty-state-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="color:var(--warning)"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg></div><div class="empty-state-text">Search failed</div></div>';
      }
    }, 400);
  },

  handleDragStart(e, itemPath) {
    e.dataTransfer.setData('text/plain', itemPath);
    e.dataTransfer.effectAllowed = 'move';

    const dragIcon = document.createElement('div');
    dragIcon.style.position = 'absolute';
    dragIcon.style.top = '-1000px';
    dragIcon.style.background = 'var(--accent-cyan)';
    dragIcon.style.color = 'var(--on-accent)';
    dragIcon.style.padding = '6px 12px';
    dragIcon.style.borderRadius = '20px';
    dragIcon.style.fontWeight = 'bold';
    dragIcon.style.fontSize = '12px';
    dragIcon.style.boxShadow = '0 4px 8px color-mix(in srgb, var(--shade) 50%, transparent)';
    dragIcon.style.pointerEvents = 'none';
    dragIcon.innerText = itemPath.split('/').pop();
    
    document.body.appendChild(dragIcon);
    e.dataTransfer.setDragImage(dragIcon, 10, 10);
    setTimeout(() => dragIcon.remove(), 100);
  },

  async handleDrop(e, targetFolderPath) {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.classList.remove('drag-over');
    
    const sourceItemPath = e.dataTransfer.getData('text/plain');
    if (!sourceItemPath || sourceItemPath === targetFolderPath) return;
    
    try {
      await API.moveItem(sourceItemPath, targetFolderPath);
      this.toast('Moved successfully');
      this.renderBrowse(this.currentBrowsePath);
    } catch(err) {
      this.toast(err.message, 'error');
    }
  },

  async handleCreateFolder(parentPath) {
    const name = prompt(String(parentPath || '').startsWith('@store') ? 'Enter new category name:' : 'Enter new folder name:');
    if (!name) return;
    try {
      await API.createFolder(parentPath, name);
      this.toast('Folder created');
      // A new category belongs in the sidebar and filters too (#82).
      await this.loadCache();
      this.renderBrowse(this.currentBrowsePath);
    } catch(err) {
      this.toast(err.message, 'error');
    }
  },

  setFormatFilter(format, btn) {
    this.currentFormatFilter = format || 'all';
    document.querySelectorAll('.format-pill').forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');
    else {
      const el = document.getElementById(`pill-format-${format}`);
      if (el) el.classList.add('active');
    }
    this.handleFilter();
  },

  async fetchAndRenderModels(params = {}) {
    try {
      if (params.format) this.currentFormatFilter = params.format;
      const queryParams = { ...params };
      if (this.currentFormatFilter && this.currentFormatFilter !== 'all') {
        queryParams.format = this.currentFormatFilter;
      }
      
      const response = await API.getModels(queryParams);
      
      // Handle the new paginated response format or fallback to array
      const models = Array.isArray(response) ? response : (response.models || []);
      const totalPages = response.totalPages || 1;
      const currentPage = response.currentPage || 1;

      // Update dynamic library summary counter in toolbar
      const statsCounter = document.getElementById('library-summary-stats');
      if (statsCounter) {
        const sizeStr = response.totalStorageBytes ? ` • ${UI.formatSize(response.totalStorageBytes)}` : '';
        const count = response.totalItems || 0;
        statsCounter.textContent = `${count} ${count === 1 ? 'model' : 'models'}${sizeStr}`;
      }

      const grid = document.getElementById('models-grid');
      if (!grid) return;
      if (!models.length) {
        grid.innerHTML = '<div class="empty-state"><div class="empty-state-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg></div><div class="empty-state-text">No models found</div><div class="empty-state-sub">Try changing your filters or create a new model</div></div>';
        return;
      }
      
      const viewMode = localStorage.getItem('gv_view_mode') || 'grid';
      grid.innerHTML = `
        <div class="model-grid ${viewMode === 'list' ? 'models-list-view' : ''}">${models.map(m => UI.modelCard(m)).join('')}</div>
        ${UI.pagination(totalPages, currentPage)}
      `;
      this.setViewMode(viewMode); // highlight correct button
      this.renderBulkBar();
      if (typeof Viewer !== 'undefined' && Viewer.generateThumbnails) {
        setTimeout(() => Viewer.generateThumbnails(), 50);
      }
    } catch (e) {
      console.error(e);
      document.getElementById('models-grid').innerHTML = '<div class="empty-state"><div class="empty-state-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="color:var(--warning)"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg></div><div class="empty-state-text">Failed to load models</div></div>';
    }
  },

  setViewMode(mode) {
    localStorage.setItem('gv_view_mode', mode);
    // Grid and List show the model grid, so they leave the Folders view.
    if (this.libraryViewMode === 'folder' && document.getElementById('browse-content')) {
      this.setLibraryView('grid');
      return;
    }
    this.highlightLibraryViewButtons();
    
    const gridContainer = document.querySelector('#models-grid .model-grid');
    if (gridContainer) {
      if (mode === 'list') {
        gridContainer.classList.add('models-list-view');
      } else {
        gridContainer.classList.remove('models-list-view');
      }
    }
  },

  renderBulkBar() {
    let bar = document.getElementById('bulk-action-bar-container');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'bulk-action-bar-container';
      document.body.appendChild(bar);
    }
    bar.innerHTML = UI.bulkActionBar(this.selectedModelIds.length);
  },

  toggleModelSelection(e, id) {
    if (!UI.canChangeAnything()) return;
    if (e) e.stopPropagation();
    if (e?.shiftKey && this.lastSelectedModelId !== null) {
      this.selectModelRange(this.lastSelectedModelId, id);
      this.lastSelectedModelId = id;
      return;
    }

    const idx = this.selectedModelIds.indexOf(id);
    if (idx > -1) this.selectedModelIds.splice(idx, 1);
    else this.selectedModelIds.push(id);
    this.lastSelectedModelId = id;
    
    // Update UI without full re-render
    const card = document.querySelector(`.model-card[data-model-id="${id}"]`);
    if (card) card.classList.toggle('selected');
    this.renderBulkBar();
  },

  handleModelCardClick(e, id) {
    if (e?.shiftKey || e?.ctrlKey || e?.metaKey) {
      this.toggleModelSelection(e, id);
      return;
    }

    if (this.selectedModelIds.length > 0) {
      this.toggleModelSelection(e, id);
    } else {
      this.navigate(`/models/${id}`);
    }
  },

  selectModelRange(startId, endId) {
    const cards = Array.from(document.querySelectorAll('.model-card[data-model-id]'));
    const startIndex = cards.findIndex(c => Number(c.dataset.modelId) === startId);
    const endIndex = cards.findIndex(c => Number(c.dataset.modelId) === endId);
    if (startIndex === -1 || endIndex === -1) {
      this.toggleModelSelection(null, endId);
      return;
    }

    const [from, to] = startIndex < endIndex ? [startIndex, endIndex] : [endIndex, startIndex];
    const ids = cards.slice(from, to + 1).map(c => Number(c.dataset.modelId));
    this.selectedModelIds = Array.from(new Set([...this.selectedModelIds, ...ids]));
    cards.forEach(c => c.classList.toggle('selected', this.selectedModelIds.includes(Number(c.dataset.modelId))));
    this.renderBulkBar();
  },

  clearSelection() {
    this.selectedModelIds = [];
    this.lastSelectedModelId = null;
    document.querySelectorAll('.model-card.selected').forEach(c => c.classList.remove('selected'));
    this.renderBulkBar();
  },

  selectAll() {
    if (!UI.canChangeAnything()) return;
    const cards = document.querySelectorAll('.model-card');
    this.selectedModelIds = Array.from(cards).map(c => Number(c.dataset.modelId));
    this.lastSelectedModelId = this.selectedModelIds.at(-1) || null;
    cards.forEach(c => c.classList.add('selected'));
    this.renderBulkBar();
  },

  openBulkDelete() { this.openModal('Bulk Delete', UI.bulkDeleteForm(this.selectedModelIds.length)); },
  async handleBulkDelete(e) {
    e.preventDefault();
    if (!UI.canDeleteSomeModels()) {
      this.toast('Your role can\'t delete models', 'error');
      return;
    }
    const fd = new FormData(e.target);
    try {
      await API.bulkDeleteModels(this.selectedModelIds, fd.get('delete_disk') === 'on');
      this.toast(`Deleted ${UI.countOf(this.selectedModelIds.length, 'model')}`);
      this.clearSelection();
      this.closeModal();
      this.route();
    } catch(e) { this.toast(e.message, 'error'); }
  },
  openBulkTag() { this.openModal('Bulk Tag Models', UI.bulkTagForm(this.cache.tags)); },
  async handleBulkTagSubmit(e) {
    e.preventDefault();
    const fd = new FormData(e.target);
    const selectedTags = fd.getAll('tags');
    const inlineTagInput = document.getElementById('new-bulk-tag-input');
    const tagMode = fd.get('tag_mode') || 'add';
    
    let tagsToApply = [...selectedTags];
    if (inlineTagInput && inlineTagInput.value.trim()) {
      const inlineTags = inlineTagInput.value.split(',').map(t => t.trim()).filter(Boolean);
      tagsToApply = tagsToApply.concat(inlineTags);
    }
    
    if (tagsToApply.length === 0) {
      this.toast('Please select or enter at least one tag', 'error');
      return;
    }
    
    try {
      if (tagMode === 'replace') {
        await API.bulkUpdateModels(this.selectedModelIds, { tags: tagsToApply });
      } else {
        await API.bulkUpdateModels(this.selectedModelIds, { add_tags: tagsToApply });
      }
      this.toast(`Updated tags on ${UI.countOf(this.selectedModelIds.length, 'model')}`);
      this.clearSelection();
      this.closeModal();
      this.cache.tags = await API.getTags().catch(() => this.cache.tags);
      this.route();
    } catch(e) { this.toast(e.message, 'error'); }
  },

  async openBulkMove() {
    if (!UI.canEditSomeModels()) {
      this.toast('Your role can\'t change models', 'error');
      return;
    }
    if (!this.selectedModelIds?.length) return;
    try {
      if (!this.cache.categories || this.cache.categories.length === 0) {
        this.cache.categories = await API.getCategories();
      }
    } catch (e) {}
    this.openModal('Assign Category', UI.bulkMoveForm(this.cache.categories || [], this.selectedModelIds.length));
  },
  async handleBulkMove(e) {
    e.preventDefault();
    if (!UI.canEditSomeModels()) {
      this.toast('Your role can\'t change models', 'error');
      return;
    }
    const fd = new FormData(e.target);
    const catVal = fd.get('category_id');
    const catId = catVal ? Number(catVal) : null;
    const count = this.selectedModelIds.length;
    try {
      await API.bulkUpdateModels(this.selectedModelIds, { category_id: catId });
      this.toast(`Updated category on ${count} model${count > 1 ? 's' : ''}`);
      this.clearSelection();
      this.closeModal();
      this.cache.categories = await API.getCategories().catch(() => this.cache.categories);
      this.renderSidebarCategories();
      this.route();
    } catch(e) { this.toast(e.message, 'error'); }
  },

  async openBulkAddToCollection() {
    // A smart collection fills itself from its rules, so it is no place to add models to (#53).
    const projects = (await API.getProjects()).filter(p => UI.canEditCollection(p) && !p.is_smart);
    this.openModal('Add to Collection', UI.bulkCollectionForm(projects));
  },
  async handleBulkAddToCollectionSubmit(e) {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await API.bulkAddModelsToProject(fd.get('project_id'), this.selectedModelIds);
      this.toast(`Added ${UI.countOf(this.selectedModelIds.length, 'model')} to collection`);
      this.clearSelection();
      this.closeModal();
      // The sidebar shows how many models each collection has (issue #79).
      this.renderSidebarCollections();
    } catch(e) { this.toast(e.message, 'error'); }
  },

  renderBulkBrowseBar() {
    let bar = document.getElementById('bulk-browse-action-bar-container');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'bulk-browse-action-bar-container';
      document.body.appendChild(bar);
    }
    
    // Check if all rendered items are selected
    const allCards = document.querySelectorAll('#browse-content .model-card');
    const allPaths = Array.from(allCards).map(c => c.dataset.path).filter(Boolean);
    const isAllSelected = allPaths.length > 0 && allPaths.every(p => this.selectedBrowsePaths.includes(p));

    bar.innerHTML = UI.bulkBrowseActionBar(this.selectedBrowsePaths.length, isAllSelected);
  },

  toggleBrowseSelection(path) {
    const idx = this.selectedBrowsePaths.indexOf(path);
    if (idx > -1) this.selectedBrowsePaths.splice(idx, 1);
    else this.selectedBrowsePaths.push(path);
    
    // Update UI without full re-render
    const escapedPath = path.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const card = document.querySelector(`.model-card[data-path="${escapedPath}"]`);
    if (card) card.classList.toggle('selected');
    this.renderBulkBrowseBar();
  },

  clearBrowseSelection() {
    this.selectedBrowsePaths = [];
    document.querySelectorAll('#browse-content .model-card.selected').forEach(c => c.classList.remove('selected'));
    this.renderBulkBrowseBar();
  },

  toggleBrowseSelectAll() {
    const allCards = document.querySelectorAll('#browse-content .model-card');
    const allPaths = Array.from(allCards).map(c => c.dataset.path).filter(Boolean);
    
    const isAllSelected = allPaths.length > 0 && allPaths.every(p => this.selectedBrowsePaths.includes(p));
    
    if (isAllSelected) {
      // Deselect only the currently rendered ones
      this.selectedBrowsePaths = this.selectedBrowsePaths.filter(p => !allPaths.includes(p));
      allCards.forEach(c => c.classList.remove('selected'));
    } else {
      // Select all rendered ones
      allPaths.forEach(p => {
        if (!this.selectedBrowsePaths.includes(p)) this.selectedBrowsePaths.push(p);
      });
      allCards.forEach(c => c.classList.add('selected'));
    }
    this.renderBulkBrowseBar();
  },

  openBulkBrowseMove() {
    this.openModal('Move Items', UI.bulkBrowseMoveForm());
  },
  
  async handleBulkBrowseMoveSubmit(e) {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await API.bulkMoveItems(this.selectedBrowsePaths, fd.get('target_path'));
      this.toast(`Moved ${this.selectedBrowsePaths.length} items`);
      this.clearBrowseSelection();
      this.closeModal();
      this.renderBrowse(this.currentBrowsePath);
    } catch(err) { this.toast(err.message, 'error'); }
  },

  openBulkBrowseDelete() {
    this.openModal('Bulk Delete', UI.bulkBrowseDeleteForm(this.selectedBrowsePaths.length));
  },

  async handleBulkBrowseDeleteSubmit(e) {
    e.preventDefault();
    try {
      await API.bulkDeleteItems(this.selectedBrowsePaths);
      this.toast(`Deleted ${this.selectedBrowsePaths.length} items`);
      this.clearBrowseSelection();
      this.closeModal();
      // A deleted category leaves the sidebar and filters too (#82).
      await this.loadCache();
      this.renderBrowse(this.currentBrowsePath);
    } catch(err) { this.toast(err.message, 'error'); }
  },

  openBulkBrowseTag() {
    this.openModal('Bulk Tag Items', UI.bulkBrowseTagForm(this.cache.tags));
  },

  async handleBulkBrowseTagSubmit(e) {
    e.preventDefault();
    const fd = new FormData(e.target);
    const selectedTags = fd.getAll('tags');
    const inlineTagInput = document.getElementById('new-bulk-tag-input');
    
    let tagsToApply = [...selectedTags];
    if (inlineTagInput && inlineTagInput.value.trim()) {
      const inlineTags = inlineTagInput.value.split(',').map(t => t.trim()).filter(Boolean);
      tagsToApply = tagsToApply.concat(inlineTags);
    }
    
    if (tagsToApply.length === 0) {
      this.toast('Please select or enter at least one tag', 'error');
      return;
    }
    
    try {
      await API.bulkTagItems(this.selectedBrowsePaths, tagsToApply);
      this.toast(`Tagged ${this.selectedBrowsePaths.length} items`);
      this.clearBrowseSelection();
      this.closeModal();
      // New tags belong in the tag filters too (#80).
      await this.loadCache();
      this.renderBrowse(this.currentBrowsePath);
    } catch(err) { this.toast(err.message, 'error'); }
  },

  async openBulkBrowseCategory() {
    if (!UI.canEditSomeModels()) {
      this.toast('Your role can\'t change models', 'error');
      return;
    }
    if (!this.selectedBrowsePaths?.length) return;
    try {
      if (!this.cache.categories || this.cache.categories.length === 0) {
        this.cache.categories = await API.getCategories();
      }
    } catch(e) {}
    this.openModal('Assign Category', UI.bulkBrowseCategoryForm(this.cache.categories || [], this.selectedBrowsePaths.length));
  },

  async handleBulkBrowseCategorySubmit(e) {
    e.preventDefault();
    if (!UI.canEditSomeModels()) {
      this.toast('Your role can\'t change models', 'error');
      return;
    }
    const fd = new FormData(e.target);
    const catVal = fd.get('category_id');
    const catId = catVal ? Number(catVal) : null;
    const count = this.selectedBrowsePaths.length;
    try {
      await API.bulkCategoryItems(this.selectedBrowsePaths, catId);
      this.toast(`Updated category on ${count} item${count > 1 ? 's' : ''}`);
      this.clearBrowseSelection();
      this.closeModal();
      this.cache.categories = await API.getCategories().catch(() => this.cache.categories);
      this.renderSidebarCategories();
      this.renderBrowse(this.currentBrowsePath);
    } catch(err) { this.toast(err.message || 'Failed to update category', 'error'); }
  },

  handleSearch(val) {
    clearTimeout(this.searchTimeout);
    this.searchTimeout = setTimeout(() => this.handleFilter(), 300);
  },

  handleFilter() {
    const params = new URLSearchParams();
    const search = document.getElementById('search-input')?.value;
    const category = document.getElementById('filter-category')?.value;
    const tag = document.getElementById('filter-tag')?.value;
    const user = document.getElementById('filter-user')?.value;
    const printed = document.getElementById('filter-printed')?.value;
    const fits = document.getElementById('filter-fits')?.value;
    const sort = document.getElementById('filter-sort')?.value;
    const limit = document.getElementById('filter-limit')?.value;

    // Reset format filter when switching categories in the toolbar dropdown (Issue #76)
    if ((category || '') !== (this.lastCategoryFilter || '')) {
      this.currentFormatFilter = 'all';
    }
    this.lastCategoryFilter = category || '';

    if (search) params.set('search', search);
    if (category) params.set('category', category);
    if (tag) params.set('tag', tag);
    if (this.currentFormatFilter && this.currentFormatFilter !== 'all') params.set('format', this.currentFormatFilter);
    if (user) params.set('user', user);
    if (printed) params.set('printed', printed);
    if (fits) params.set('fits', fits);
    if (sort && sort !== 'updated') params.set('sort', sort);
    if (limit && limit !== '24') params.set('limit', limit);
    params.set('page', '1');

    const hasActiveFilter = !!(search || category || tag || (this.currentFormatFilter && this.currentFormatFilter !== 'all') || user || printed || fits);
    if (this.libraryViewMode === 'folder' && this.isFeatureEnabled('enable_browse') && !hasActiveFilter) {
      this.browseSort = sort || 'name';
      this.renderBrowse(this.currentBrowsePath);
    } else {
      window.location.hash = `/models?${params.toString()}`;
    }
  },

  goToPage(pageNumber) {
    const params = new URLSearchParams();
    const search = document.getElementById('search-input')?.value;
    const category = document.getElementById('filter-category')?.value;
    const tag = document.getElementById('filter-tag')?.value;
    const user = document.getElementById('filter-user')?.value;
    const printed = document.getElementById('filter-printed')?.value;
    const fits = document.getElementById('filter-fits')?.value;
    const sort = document.getElementById('filter-sort')?.value;
    const limit = document.getElementById('filter-limit')?.value;

    if (search) params.set('search', search);
    if (category) params.set('category', category);
    if (tag) params.set('tag', tag);
    if (this.currentFormatFilter && this.currentFormatFilter !== 'all') params.set('format', this.currentFormatFilter);
    if (user) params.set('user', user);
    if (printed) params.set('printed', printed);
    if (fits) params.set('fits', fits);
    if (sort && sort !== 'updated') params.set('sort', sort);
    if (limit && limit !== '24') params.set('limit', limit);
    params.set('page', pageNumber);

    window.location.hash = `/models?${params.toString()}`;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  },

  // ── Auth ──
  // notice: a line above the form saying why a login is needed.
  // afterLogin: what to open once the login worked (for example the New Model dialog).
  showLogin(notice = '', afterLogin = null) {
    const allowReg = this.publicConfig && this.publicConfig.open_registration;
    this.afterLogin = typeof afterLogin === 'function' ? afterLogin : null;
    this.openModal('Login', UI.loginForm(allowReg, this.publicConfig, typeof notice === 'string' ? notice : ''));
  },
  showRegister(token = '') { this.openModal('Register', UI.registerForm(token)); },
  showForgotPassword() { this.openModal('Reset Password', UI.forgotPasswordForm()); },
  showResetPassword(token) { if (token) this.openModal('Choose New Password', UI.resetPasswordForm(token)); },
  
  async handleLogin(e) {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const res = await API.login(fd.get('username'), fd.get('password'));
      if (!res || !res.csrfToken) {
        this.toast('Invalid username or password', 'error');
        return;
      }
      if (res.error) throw new Error(res.error);
      localStorage.setItem('pv_csrf_token', res.csrfToken);
      localStorage.setItem('pv_user', JSON.stringify(res.user));
      this.currentUser = res.user;
      const afterLogin = this.afterLogin;
      this.toast('Welcome back, ' + res.user.username);
      this.closeModal();
      this.updateUserNav();
      await this.loadCache();
      this.renderSidebarCollections();
      // Logged in from an invite or password-reset link: go to the dashboard, as
      // showing that link again would reopen its window (#88).
      const path = location.hash.slice(1).split('?')[0];
      if (path === '/register' || path === '/reset-password') this.navigate('/');
      else this.route();
      if (afterLogin) afterLogin();
    } catch(e) { this.toast(e.message, 'error'); }
  },
  
  async handleRegister(e) {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await API.register(fd.get('username'), fd.get('email'), fd.get('password'), fd.get('token'));
      this.toast('Registration successful! Please login.');
      this.showLogin();
    } catch(e) { this.toast(e.message, 'error'); }
  },

  // ── Settings > Users & Roles ──
  openInviteForm() {
    this.openModal('Invite someone', UI.inviteForm());
    setTimeout(() => document.getElementById('invite-email')?.focus(), 60);
  },

  async handleInviteUser(e) {
    e.preventDefault();
    const form = e.target;
    const input = form.elements.namedItem('email');
    const email = input.value.trim();
    if (!email || !input.checkValidity()) {
      input.focus();
      return this.toast('Type the email address of the person to invite.', 'error');
    }
    const btn = form.querySelector('button[type="submit"]');
    if (btn) { btn.disabled = true; btn.textContent = 'Sending...'; }
    try {
      const res = await API.inviteUser(email);
      this.initialModalFormSnapshot = null;
      if (res && res.emailSent) {
        this.closeModal();
        this.toast(`Invite sent to ${email}`, 'success');
        return;
      }
      // No email went out (SMTP not set up, or it failed): show the link to pass on.
      const link = `${window.location.origin}${window.location.pathname}#/register?token=${encodeURIComponent(res.token)}`;
      const body = document.getElementById('modal-body');
      if (body) body.innerHTML = UI.inviteLinkPanel(email, link, res.emailError || '');
      this.toast(`Invite made for ${email}. Send them the link.`, 'success');
    } catch (err) {
      if (btn) { btn.disabled = false; btn.textContent = 'Send invite'; }
      this.toast(err.message === 'User already exists' ? `There is already an account with ${email}.` : err.message, 'error');
    }
  },

  async copyInviteLink() {
    const input = document.getElementById('invite-link');
    if (!input) return;
    try {
      await navigator.clipboard.writeText(input.value);
      this.toast('Invite link copied');
    } catch (e) {
      // Clipboard blocked (for example on plain http from another device): select it instead.
      input.focus();
      input.select();
      this.toast('Press Ctrl+C (or long-press on a phone) to copy the selected link.');
    }
  },

  async changeUserRole(userId, selectElem) {
    const newRole = selectElem.value;
    const user = (this.cache.users || []).find(u => Number(u.id) === Number(userId));
    const name = user ? user.username : 'this account';
    try {
      await API.updateUserRole(userId, newRole);
      const roleName = UI.roleName(newRole);
      this.toast(`${name} is now ${/^[AEIOU]/i.test(roleName) ? 'an' : 'a'} ${roleName}`, 'success');
    } catch (err) {
      this.toast(err.message, 'error');
    }
    // Draw the list again, so it shows each account's role as saved; after a failed
    // change the dropdown goes back to the role the account still has (issue #74).
    await this.refreshUsersList();
  },

  /** Reads /api/roles for Settings > Users & Roles; the page names roles with it. */
  async loadRoles() {
    try {
      this.rolesInfo = await API.getRoles();
      UI.ROLES = this.rolesInfo.roles;
    } catch (e) {
      this.rolesInfo = null;
    }
    return this.rolesInfo;
  },

  // Redraws the account list (and the Owner's Roles panel) in Settings > Users & Roles
  // and refreshes the accounts the Models toolbar lists, after an account or a role changes.
  async refreshUsersList() {
    let users = null;
    try { users = await API.getUsers(); this.cache.users = users; } catch (e) { /* the tab shows the error */ }
    await this.loadRoles();
    const box = document.getElementById('users-list-box');
    if (box && users) {
      box.innerHTML = UI.usersList(users, { meId: this.currentUser?.id, rolesInfo: this.rolesInfo });
      const count = document.querySelector('.users-panel .users-count');
      if (count) count.textContent = String(users.length);
      const guide = document.querySelector('.users-panel .users-roles-guide');
      const fresh = document.createElement('div');
      fresh.innerHTML = UI.usersTab(users, { meId: this.currentUser?.id, rolesInfo: this.rolesInfo });
      const freshGuide = fresh.querySelector('.users-roles-guide');
      if (guide && freshGuide) guide.innerHTML = freshGuide.innerHTML;
      const rolesBox = document.getElementById('roles-panel-box');
      if (rolesBox && this.rolesInfo) rolesBox.innerHTML = UI.rolesPanel(this.rolesInfo);
    } else if (document.querySelector('.settings-nav-btn[data-tab="users"].active')) {
      await this.switchSettingsTab('users');
    }
  },

  /** Opens Add role (no id) or Edit role. Owner only; the server checks too. */
  openRoleForm(id = null) {
    const info = this.rolesInfo;
    if (!info) return this.toast('The roles haven\'t loaded yet. Open the tab again.', 'error');
    const role = id ? info.roles.find(r => r.id === id) : null;
    if (id && !role) return this.toast('That role no longer exists', 'error');
    this.openModal(role ? `Edit ${role.name}` : 'Add a role', UI.roleForm(role, info));
    setTimeout(() => document.getElementById(role && role.builtIn ? 'role-description' : 'role-name')?.focus(), 60);
  },

  async saveRole(e) {
    e.preventDefault();
    const form = e.target;
    const id = form.dataset.roleId;
    const name = form.elements.namedItem('name').value.trim();
    if (!name) {
      form.elements.namedItem('name').focus();
      return this.toast('Give the role a name.', 'error');
    }
    const body = {
      name,
      description: form.elements.namedItem('description').value.trim(),
      permissions: [...form.querySelectorAll('input[name="permissions"]:checked')].map(c => c.value)
    };
    try {
      if (id) await API.updateRole(id, body); else await API.addRole(body);
      this.toast(id ? `${name} saved` : `Role ${name} added`, 'success');
      this.closeModal();
    } catch (err) {
      return this.toast(err.message, 'error');
    }
    await this.refreshUsersList();
  },

  async resetRole(id) {
    const role = (this.rolesInfo?.roles || []).find(r => r.id === id);
    if (!role || !confirm(`Put ${role.name} back as it came? Its description and permissions go back to what LayerLoft started with.`)) return;
    try {
      await API.resetRole(id);
      this.toast(`${role.name} is back as it came`, 'success');
      this.closeModal();
    } catch (err) {
      return this.toast(err.message, 'error');
    }
    await this.refreshUsersList();
  },

  async deleteRole(id) {
    const role = (this.rolesInfo?.roles || []).find(r => r.id === id);
    if (!role) return;
    const n = role.userCount || 0;
    const who = n ? `${n} ${n === 1 ? 'account has' : 'accounts have'} this role and will become ${n === 1 ? 'a Viewer' : 'Viewers'}.` : 'No account has this role.';
    if (!confirm(`Delete the role "${role.name}"? ${who} This can't be undone.`)) return;
    try {
      const res = await API.deleteRole(id);
      const moved = res && res.movedToViewer ? ` ${res.movedToViewer} ${res.movedToViewer === 1 ? 'account is' : 'accounts are'} now ${res.movedToViewer === 1 ? 'a Viewer' : 'Viewers'}.` : '';
      this.toast(`Role "${role.name}" deleted.${moved}`, 'success');
    } catch (err) {
      this.toast(err.message, 'error');
    }
    await this.refreshUsersList();
  },

  async deleteUser(userId) {
    const user = (this.cache.users || []).find(u => Number(u.id) === Number(userId));
    const name = user ? user.username : 'this account';
    if (!confirm(`Delete the account "${name}"? This can't be undone. The models this account added stay, with no owner, so only admins can change them until an admin gives them a new one with Change Owner.`)) return;
    try {
      await API.deleteUser(userId);
      this.toast(`Account "${name}" deleted`, 'success');
    } catch (err) {
      this.toast(err.message, 'error');
    }
    // The deleted account leaves the list at once (issue #74).
    await this.refreshUsersList();
  },


  async handleForgotPassword(e) {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const res = await API.forgotPassword(fd.get('email'));
      this.toast(res.message);
      this.closeModal();
    } catch(e) { this.toast(e.message, 'error'); }
  },

  async handleResetPassword(e) {
    e.preventDefault();
    const fd = new FormData(e.target);
    if (fd.get('password') !== fd.get('confirm')) return this.toast('Passwords do not match', 'error');
    try {
      const res = await API.resetPassword(fd.get('token'), fd.get('password'));
      this.toast(res.message);
      this.closeModal();
      window.location.hash = '#/';
      this.showLogin();
    } catch(e) { this.toast(e.message, 'error'); }
  },
  
  async handleUpdateProfile(e) {
    e.preventDefault();
    const fd = new FormData(e.target);
    const data = { username: fd.get('username'), email: fd.get('email') };
    if (fd.get('password')) {
      data.password = fd.get('password');
      data.current_password = fd.get('current_password') || '';
    }
    if (fd.has('preferred_slicer')) data.preferred_slicer = fd.get('preferred_slicer');
    try {
      await API.updateProfile(data);
      this.toast('Profile updated successfully');
      // Refresh user info
      const user = await API.getMe();
      this.currentUser = user;
      localStorage.setItem('pv_user', JSON.stringify(user));
      this.updateUserNav();
    } catch(e) { this.toast(e.message, 'error'); }
  },

  async signOutEverywhere() {
    if (!confirm('Sign out everywhere? Every login and API key of this account stops working.')) return;
    try {
      await API.logoutEverywhere();
    } catch(e) { return this.toast(e.message || 'Could not sign out', 'error'); }
    localStorage.removeItem('pv_csrf_token');
    localStorage.removeItem('pv_user');
    this.currentUser = null;
    this.toast('Signed out everywhere');
    this.updateUserNav();
    this.renderSidebarCollections();
    this.route();
  },

  async generateApiKey() {
    try {
      const select = document.getElementById('api-key-days');
      const res = await API.generateApiKey(select ? Number(select.value) : undefined);
      if (res.api_key) {
        const resultDiv = document.getElementById('api-key-result');
        if (resultDiv) {
          resultDiv.textContent = res.api_key;
          const when = document.getElementById('api-key-expiry');
          if (when) {
            when.textContent = res.expires_at ? `Runs out on ${new Date(res.expires_at).toLocaleDateString()}` : 'Never runs out';
            when.style.display = 'block';
          }
          resultDiv.style.display = 'block';
          this.toast('API Key generated successfully', 'success');
        }
      }
    } catch(e) { this.toast(e.message || 'Failed to generate API key', 'error'); }
  },

  async handleSaveSMTP(e) {
    e.preventDefault();
    const fd = new FormData(e.target);
    const data = Object.fromEntries(fd.entries());
    try {
      await API.saveSMTPSettings(data);
      this.toast('SMTP settings saved');
    } catch(e) { this.toast(e.message, 'error'); }
  },
  
  selectViewMode(mode) {
    const input = document.getElementById('setting-library-view-mode');
    if (input) { input.value = mode; this.settingsFieldChanged(input); }
    document.querySelectorAll('.view-mode-card').forEach(card => {
      card.classList.toggle('active', card.dataset.mode === mode);
    });
  },

  selectScanMode(mode) {
    const input = document.getElementById('setting-scan-grouping-mode');
    if (input) { input.value = mode; this.settingsFieldChanged(input); }
    document.querySelectorAll('.scan-mode-card').forEach(card => {
      card.classList.toggle('active', card.dataset.mode === mode);
    });
  },

  async handleToggleSystemSetting(key, isChecked, label) {
    try {
      await API.saveSystemSettings({ [key]: isChecked ? 'true' : 'false' });
      if (this.cachedSystemSettings) {
        this.cachedSystemSettings[key] = isChecked ? 'true' : 'false';
      }
      if (this.publicConfig) {
        this.publicConfig[key] = isChecked;
      }
      this.applyFeatureToggles();
      this.toast(`${label} ${isChecked ? 'enabled' : 'disabled'}`);
    } catch (e) {
      // The switch goes back to what is saved, so it doesn't show the opposite (#159).
      document.querySelectorAll(`input[type="checkbox"][name="${key}"]`).forEach(box => { box.checked = !isChecked; });
      this.toast(e.message || 'Failed to update setting', 'error');
    }
  },

  
  async testOidcDiscovery() {
    const input = document.querySelector('input[name="oidc_issuer_url"]');
    const resultEl = document.getElementById('oidc-test-result');
    const url = input ? input.value.trim() : '';
    if (!url) {
      this.toast('Please enter an OIDC Issuer URL first', 'error');
      return;
    }
    if (resultEl) {
      resultEl.innerHTML = '<span style="color:var(--text-muted);font-size:0.8rem">Testing discovery endpoint...</span>';
    }
    try {
      const res = await API.testOidcDiscovery(url);
      if (res && res.success) {
        this.toast('OIDC Discovery successful!');
        if (resultEl) {
          resultEl.innerHTML = `<span style="color:var(--success);font-size:0.8rem">✓ Verified: Auth (${UI.escapeHtml(res.endpoints.authorization_endpoint)}) & Token (${UI.escapeHtml(res.endpoints.token_endpoint)})</span>`;
        }
      } else {
        throw new Error(res?.error || 'Discovery failed');
      }
    } catch (err) {
      this.toast(err.message, 'error');
      if (resultEl) {
        resultEl.innerHTML = `<span style="color:var(--error);font-size:0.8rem">✗ Error: ${UI.escapeHtml(err.message)}</span>`;
      }
    }
  },

  // ── One save style for User Interface, System & Storage and Security ──
  // Every switch and field on these tabs waits for Save, as on the other Settings tabs.
  // The form remembers what is saved; the save bar at its end says when something
  // differs, and leaving the tab or Settings with unsaved changes asks first.

  /** The values of a Settings form, a switch as 'true' or 'false'. */
  settingsFormValues(form) {
    const values = {};
    Array.from(form.elements).forEach(el => {
      if (!el.name || el.disabled) return;
      if (el.type === 'checkbox') values[el.name] = el.checked ? 'true' : 'false';
      else if (el.type === 'radio') { if (el.checked) values[el.name] = el.value; }
      else if (el.type !== 'submit' && el.type !== 'button') values[el.name] = el.value;
    });
    return values;
  },

  /** The names of the fields that differ from what is saved. */
  settingsFormChanges(form) {
    if (!form || !form._savedValues) return [];
    const now = this.settingsFormValues(form);
    return Object.keys(now).filter(k => now[k] !== form._savedValues[k]);
  },

  /** Starts watching a Settings form for changes, with what is on it now as saved. */
  watchSettingsForm(form) {
    if (!form) return;
    form._savedValues = this.settingsFormValues(form);
    this.settingsForm = form;
    const update = () => {
      this.undoSettingsAutofill(form);
      this.updateSettingsSaveBar(form);
    };
    form.addEventListener('input', update);
    form.addEventListener('change', update);
    update();
    // A browser can fill in a saved login a moment after the tab is drawn.
    setTimeout(() => { if (form.isConnected) update(); }, 600);
  },

  /**
   * A browser's password manager sees a text box followed by a password box (Security's
   * Client ID and Client Secret) as a login and fills in your saved LayerLoft username
   * and password. That isn't a change you made, and a Save would store your password as
   * the single sign-on secret, so such a field goes back to what is saved.
   */
  undoSettingsAutofill(form) {
    const filled = el => ['autofill', '-webkit-autofill'].some(state => {
      try { return el.matches(`:${state}`); } catch (_) { return false; }
    });
    form.querySelectorAll('input[name]').forEach(el => {
      if (!filled(el)) return;
      const saved = form._savedValues ? form._savedValues[el.name] : undefined;
      el.value = saved === undefined ? '' : saved;
    });
  },

  /** A field changed by code, like a hidden input behind a row of cards. */
  settingsFieldChanged(input) {
    if (input && input.form) input.dispatchEvent(new Event('change', { bubbles: true }));
  },

  updateSettingsSaveBar(form) {
    const dirty = this.settingsFormChanges(form).length > 0;
    form.classList.toggle('is-dirty', dirty);
    const status = form.querySelector('[data-save-status]');
    if (status) status.textContent = dirty ? 'You have unsaved changes' : 'No unsaved changes';
    form.querySelectorAll('[data-save], [data-discard]').forEach(btn => { btn.disabled = !dirty || form.classList.contains('is-saving'); });
  },

  /** Puts this browser's theme, accent and grid size back to what it has saved. */
  restoreLocalLook() {
    const theme = localStorage.getItem('gv_theme') || (this.publicConfig && this.publicConfig.default_theme) || 'glass';
    document.documentElement.setAttribute('data-theme', theme);
    this.updateThemeIcon();
    document.documentElement.setAttribute('data-accent', localStorage.getItem('gv_accent') || 'blue');
    this.applyFeatureToggles();
  },

  /** Discard changes: the tab is drawn again from what is saved. */
  discardSettingsForm(form) {
    if (!form) return;
    this.settingsForm = null;
    this.restoreLocalLook();
    this.switchSettingsTab(form.dataset.tab);
  },

  /**
   * True when it's fine to leave the open Settings form: nothing is unsaved, or the
   * person agrees to leave without saving. Leaving puts this browser's look back.
   */
  confirmLeaveSettingsForm() {
    const form = this.settingsForm;
    if (!form || !form.isConnected || !this.settingsFormChanges(form).length) return true;
    if (!confirm(`You have unsaved changes on ${form.dataset.settingsForm}. Leave without saving them?`)) return false;
    this.settingsForm = null;
    this.restoreLocalLook();
    return true;
  },

  /** The theme picker on User Interface: shows the theme now; Save keeps it. */
  previewSettingsTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    this.updateThemeIcon();
  },

  /** An accent color on User Interface: shows it now; Save keeps it. */
  previewSettingsAccent(accent) {
    document.documentElement.setAttribute('data-accent', accent);
    document.querySelectorAll('.accent-color-btn').forEach(btn => {
      const isSelected = btn.dataset.accent === accent;
      btn.style.boxShadow = isSelected ? '0 0 0 2px var(--bg-secondary), 0 0 0 4px var(--text-primary)' : 'none';
      btn.style.outline = 'none';
    });
    const input = document.getElementById('setting-default-accent');
    if (input) { input.value = accent; this.settingsFieldChanged(input); }
  },

  /** Gallery Grid Density on User Interface: marks the pick; Save keeps it in this browser. */
  previewSettingsDensity(density, btn) {
    const input = document.getElementById('setting-grid-density');
    if (input) { input.value = density; this.settingsFieldChanged(input); }
    const group = btn && btn.parentElement;
    if (group) {
      group.querySelectorAll('.density-btn').forEach(b => {
        b.classList.toggle('active', b === btn);
        b.classList.toggle('btn-ghost', b !== btn);
      });
    }
  },

  async handleSaveSystemSettings(e) {
    e.preventDefault();
    const form = e.target;
    const values = this.settingsFormValues(form);
    // Fields named local_ are kept in this browser, not on the server.
    const data = {};
    Object.entries(values).forEach(([k, v]) => { if (!k.startsWith('local_')) data[k] = v; });
    // The grid size is also the site's default for each person who hasn't picked one (#67).
    if (values.local_grid_density) data.default_grid_density = values.local_grid_density;
    // An empty secret box keeps the saved secret (the server skips it).
    const label = form.dataset.settingsForm || 'Settings';
    form.classList.add('is-saving');
    this.updateSettingsSaveBar(form);
    try {
      await API.saveSystemSettings(data);
      // The look picked on User Interface is this browser's from now on too.
      if (data.default_theme) localStorage.setItem('gv_theme', data.default_theme);
      if (data.default_accent) localStorage.setItem('gv_accent', data.default_accent);
      if (values.local_grid_density) localStorage.setItem('gv_grid_density', values.local_grid_density);
      try {
        this.publicConfig = await API.getPublicConfig();
      } catch (err) {}
      this.applyFeatureToggles();
      this.restoreLocalLook();
      // Saving the default view drops this browser's own Grid / Folders pick.
      if (data.library_view_mode) localStorage.removeItem('layerloft_library_view');
      await this.loadViewMode(); // refresh the cached view mode
      // The Import Folder grouping applies to the next import; models already in the store stay as they are.
      if (this.cachedSystemSettings) Object.assign(this.cachedSystemSettings, data);
      // A typed secret is saved; the box empties again, as it shows when the tab opens.
      form.querySelectorAll('input[type="password"][name]').forEach(box => {
        if (box.value) box.placeholder = '•••••••• (Secret Configured)';
        box.value = '';
      });
      form._savedValues = this.settingsFormValues(form);
      this.toast(`${label} settings saved`);
    } catch (err) {
      // Nothing was saved, so the changes stay on the form, still marked unsaved.
      this.toast(err.message || 'Failed to save the settings', 'error');
    } finally {
      form.classList.remove('is-saving');
      this.updateSettingsSaveBar(form);
    }
  },

  /** The saved printers, from the 'printers' system setting. */
  async loadPrinters() {
    const config = await API.getSystemSettings();
    let printers = [];
    try { if (config.printers) printers = JSON.parse(config.printers) || []; } catch(e){}
    return Array.isArray(printers) ? printers : [];
  },

  // Add a printer, or save the one being edited under its own id (issues #57 and #58).
  // The form is in a pop-up; saving closes it and redraws only the printer list.
  async handleSavePrinter(e) {
    e.preventDefault();
    const fd = new FormData(e.target);
    const id = fd.get('id') ? String(fd.get('id')) : null;
    const name = String(fd.get('name') || '').trim();
    const url = String(fd.get('url') || '').trim().replace(/\/+$/, '');
    const newKey = String(fd.get('api_key') || '');
    const sizes = ['bed_width', 'bed_depth', 'bed_height'].map(k => String(fd.get(k) || '').trim());
    if (!name) {
      e.target.elements.name.focus();
      return this.toast('Give the printer a name.', 'error');
    }
    const filled = sizes.filter(v => v !== '').length;
    if (filled > 0 && filled < 3) return this.toast('Fill in the bed width, depth and max height, or leave all three empty.', 'error');
    const bed = sizes.map(Number);
    if (filled === 3 && bed.some(v => !Number.isFinite(v) || v <= 0)) return this.toast('The bed size has to be numbers above 0 mm.', 'error');
    if (!url && filled === 0) return this.toast('Add a Moonraker address, a bed size, or both.', 'error');
    if (url && !/^https?:\/\/[^\s/]+/i.test(url)) return this.toast('The Moonraker address has to start with http:// or https://', 'error');

    const button = e.target.querySelector('button[type="submit"]');
    if (button) button.disabled = true;
    try {
      const printers = await this.loadPrinters();
      const old = id ? printers.find(p => String(p.id) === id) : null;
      if (id && !old) {
        this.closeModal();
        this.refreshPrintersList(printers);
        return this.toast('That printer was removed. Add it again.', 'error');
      }
      const printer = old ? { ...old } : { id: Date.now().toString() };
      printer.name = name;
      printer.url = url;
      // An empty key field keeps the saved key, so it never has to be shown again.
      if (newKey) printer.api_key = newKey;
      else if (!old || fd.get('remove_api_key') === 'true') printer.api_key = '';
      // How the sidebar shows its temperatures: one choice, which replaces
      // 4.4.2's two checkboxes. Printers without it show the first nozzle and the bed.
      const tempsMode = String(fd.get('sidebar_temps') || 'first');
      printer.sidebar_temps = ['first', 'all', 'hidden'].includes(tempsMode) ? tempsMode : 'first';
      delete printer.show_all_nozzles;
      delete printer.hide_temps;
      if (filled === 3) {
        [printer.bed_width, printer.bed_depth, printer.bed_height] = bed;
      } else {
        delete printer.bed_width; delete printer.bed_depth; delete printer.bed_height;
      }
      const next = old ? printers.map(p => (String(p.id) === id ? printer : p)) : [...printers, printer];
      await API.saveSystemSettings({ printers: JSON.stringify(next) });
      this.closeModal();
      // Reconnect the edited printer's sidebar widget, in case its address changed.
      if (old) this.closePrinterSocket(old.id);
      this.refreshPrintersList(next);
      this.initPrinters();
      this.toast(old ? 'Printer saved' : 'Printer added');
      this.loadPrinterBeds();
    } catch(err) {
      this.toast(err.message, 'error');
    } finally {
      if (button) button.disabled = false;
    }
  },

  /** Opens the Add printer form, or the Edit form of the printer with this id, in a pop-up. */
  async openPrinterForm(id = null) {
    try {
      let editing = null;
      if (id !== null && id !== undefined) {
        const printers = await this.loadPrinters();
        editing = printers.find(p => String(p.id) === String(id)) || null;
        if (!editing) {
          this.refreshPrintersList(printers);
          return this.toast('That printer was removed.', 'error');
        }
      }
      this.openModal(editing ? `Edit ${editing.name}` : 'Add printer', UI.printerForm(editing));
      const name = document.querySelector('#printer-form input[name="name"]');
      if (name) name.focus();
    } catch (err) { this.toast(err.message, 'error'); }
  },

  editPrinter(id) {
    return this.openPrinterForm(id);
  },

  /** Redraws the printer list in Settings > 3D Printers, if it is open. */
  refreshPrintersList(printers) {
    const box = document.getElementById('printers-list-box');
    if (!box) return;
    box.innerHTML = UI.printersList(printers, { isConnected: id => this.printerConnected(id) });
  },

  /** The temperature, API key and Test fields only matter with an address, so they show with one. */
  updatePrinterFormConnection(form) {
    if (!form) return;
    const fields = form.querySelector('.printer-connection-fields');
    if (fields) fields.hidden = !String(form.elements.url.value || '').trim();
    const result = form.querySelector('.printer-test-result');
    if (result) { result.textContent = ''; result.removeAttribute('data-state'); }
  },

  /**
   * Tries the address in the form the way the sidebar does: a WebSocket to Moonraker
   * from this browser, then asks Klipper for its nozzles. Nothing is saved.
   */
  testPrinterConnection(form) {
    const result = form && form.querySelector('.printer-test-result');
    if (!result) return;
    const show = (state, text) => { result.dataset.state = state; result.textContent = text; };
    const address = String(form.elements.url.value || '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s/]+/i.test(address)) return show('error', 'Type an address that starts with http:// or https:// first.');
    if (this.printerTestSocket) { try { this.printerTestSocket.close(); } catch (e) {} }

    let ws;
    try {
      const wsUrl = new URL('/websocket', address);
      wsUrl.protocol = wsUrl.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(wsUrl.toString());
    } catch (e) {
      return show('error', 'This browser won\'t open that address. Check it, and that LayerLoft and the printer both use http or both use https.');
    }
    this.printerTestSocket = ws;
    show('pending', 'Connecting…');
    let done = false;
    let timer = null;
    const finish = (state, text) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
      try { ws.close(); } catch (e) {}
      if (this.printerTestSocket === ws) this.printerTestSocket = null;
      // The form may have closed or moved on to another address since.
      if (result.isConnected) show(state, text);
    };
    timer = setTimeout(() => finish('error', 'No answer after 8 seconds. Check the address and that Moonraker is running.'), 8000);
    ws.onopen = () => {
      show('pending', 'Connected, asking the printer…');
      ws.send(JSON.stringify({ jsonrpc: '2.0', method: 'printer.objects.list', id: 2 }));
    };
    ws.onmessage = (event) => {
      let msg;
      try { msg = JSON.parse(event.data); } catch (e) { return; }
      if (msg.id !== 2) return;
      if (msg.error) return finish('ok', 'Connected to Moonraker, but Klipper isn\'t ready yet.');
      const nozzles = UI.printerExtruders(msg.result && msg.result.objects).length;
      finish('ok', `Connected. Klipper reports ${nozzles === 1 ? '1 nozzle' : `${nozzles || 'no'} nozzles`}.`);
    };
    ws.onerror = () => finish('error', 'Couldn\'t connect. Check the address and that Moonraker is running.');
    ws.onclose = () => finish('error', 'Couldn\'t connect. Check the address and that Moonraker is running.');
  },

  // Fills in the bed size (and the name, if it is empty) from a printer preset.
  applyPrinterPreset(select) {
    const preset = UI.PRINTER_PRESETS[Number(select.value)];
    const form = select.form;
    if (!preset || !form) return;
    form.elements.bed_width.value = preset.bed_width;
    form.elements.bed_depth.value = preset.bed_depth;
    form.elements.bed_height.value = preset.bed_height;
    if (!form.elements.name.value.trim()) form.elements.name.value = preset.name;
  },

  async deletePrinter(id) {
    try {
      let printers = await this.loadPrinters();
      const printer = printers.find(p => String(p.id) === String(id));
      if (!printer) return this.refreshPrintersList(printers);
      if (!confirm(`Delete ${printer.name}? Its address and bed size are removed from LayerLoft.`)) return;
      printers = printers.filter(p => String(p.id) !== String(id));
      await API.saveSystemSettings({ printers: JSON.stringify(printers) });
      this.closePrinterSocket(id);
      this.refreshPrintersList(printers);
      this.initPrinters();
      this.toast('Printer removed');
      this.loadPrinterBeds();
    } catch(err) { this.toast(err.message, 'error'); }
  },

  /** The on/off switch on the 3D Printers tab (the enable_printers setting). */
  async handleTogglePrinters(enabled) {
    await this.handleToggleSystemSetting('enable_printers', enabled, 'Printers');
    const note = document.querySelector('.printers-off-note');
    if (note) note.hidden = this.isFeatureEnabled('enable_printers');
    // The bed check and the Fits on filter read the printers only while this is on.
    this.loadPrinterBeds();
  },

  async handleBackupRestore(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const picked = document.querySelector('input[name="restore-mode"]:checked');
    const mode = picked ? picked.value : 'databaseOnly';
    const what = mode === 'databaseAndStore'
      ? 'This will overwrite your current database and thumbnails, and roll back the model info files in the store. Models added after this backup are moved into the store\'s .restored-away folder.'
      : 'This will overwrite your current database and thumbnails. The model info files in the store are not changed.';
    const confirmed = confirm(`Are you sure you want to restore "${file.name}"? ${what}`);
    if (!confirmed) {
      e.target.value = '';
      return;
    }
    const formData = new FormData();
    formData.append('mode', mode);
    formData.append('backup', file);
    try {
      this.toast('Restoring backup archive...', 'info');
      const res = await API.restoreBackup(formData);
      this.toast(res.message || 'Backup restored successfully! Refreshing...', 'success');
      setTimeout(() => window.location.reload(), res.store ? 4000 : 1500);
    } catch (err) {
      this.toast(err.message || 'Failed to restore backup', 'error');
    } finally {
      e.target.value = '';
    }
  },

  /** Settings > Backup & Data Protection (#55): backups, schedule (#56) and info export (#54). */
  async renderBackupSettingsTab(content) {
    const panel = body => `
      <div class="glass-panel">
        <div class="panel-header"><div class="panel-title"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:6px"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/></svg>Backup &amp; Data Protection</div></div>
        <div class="panel-body" id="backup-settings-body">${body}</div>
      </div>`;
    this.pendingInfoImport = null;
    let data = null;
    let loadError = '';
    try { data = await API.getBackups(); } catch (err) { loadError = err.message || 'unknown error'; }
    content.innerHTML = panel(UI.backupSettingsForm(data));
    if (loadError) {
      const el = document.getElementById('scheduled-backups');
      if (el) el.insertAdjacentHTML('beforeend', `<div style="font-size:.8rem;color:var(--error)">Couldn't read the backup settings: ${UI.esc(loadError)}</div>`);
    }
    API.getStorageInfo()
      .then(info => { const el = document.getElementById('backup-storage-info'); if (el) el.innerHTML = UI.storageInfo(info); })
      .catch(err => { const el = document.getElementById('backup-storage-info'); if (el) el.innerHTML = UI.storageInfo({ error: err.message || 'unknown error' }); });
  },

  // ─── Show a saved key (Owner only) ──────────────────────────────────────
  // The Show button beside a saved API key, token or password (UI.secretReveal) asks
  // for the Owner's password in place, then shows the key in a read-only box
  // with Copy and Hide. Nothing here has a name, so it is never sent with the form
  // around it, and the key is only in the page until Hide or the next redraw.

  startSecretReveal(button) {
    const box = button && button.closest('.secret-reveal');
    if (!box) return;
    const what = box.dataset.what || 'key';
    box.innerHTML = `<span class="secret-reveal-ask">
        <input type="password" class="form-input secret-reveal-password" autocomplete="current-password" placeholder="Your password" aria-label="Your password, to show the saved ${UI.esc(what)}">
        <button type="button" class="btn btn-secondary btn-xs secret-reveal-confirm">Show</button>
        <button type="button" class="btn btn-ghost btn-xs secret-reveal-cancel">Cancel</button>
      </span>`;
    const input = box.querySelector('.secret-reveal-password');
    // Enter shows the key instead of sending the settings form around it; Escape cancels
    // instead of closing the dialog the printer form is in.
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); this.confirmSecretReveal(box); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.hideSecret(box); }
    });
    box.querySelector('.secret-reveal-confirm').addEventListener('click', () => this.confirmSecretReveal(box));
    box.querySelector('.secret-reveal-cancel').addEventListener('click', () => this.hideSecret(box));
    input.focus();
  },

  async confirmSecretReveal(box) {
    const input = box.querySelector('.secret-reveal-password');
    const button = box.querySelector('.secret-reveal-confirm');
    if (!input || (button && button.disabled)) return;
    const what = box.dataset.what || 'key';
    if (!input.value) {
      input.focus();
      return this.toast(`Enter your password to show the saved ${what}`, 'error');
    }
    if (button) button.disabled = true;
    try {
      const res = await API.revealSecret(box.dataset.secret, input.value);
      this.showSecret(box, res && typeof res.value === 'string' ? res.value : '');
    } catch (err) {
      this.toast(err.message || `The saved ${what} could not be shown`, 'error');
      if (!box.isConnected) return;
      input.value = '';
      if (button) button.disabled = false;
      input.focus();
    }
  },

  showSecret(box, value) {
    if (!box.isConnected) return;
    const what = box.dataset.what || 'key';
    box.innerHTML = `<span class="secret-reveal-shown">
        <input type="text" class="form-input secret-reveal-value" readonly spellcheck="false" autocomplete="off" aria-label="The saved ${UI.esc(what)}">
        <button type="button" class="btn btn-secondary btn-xs secret-reveal-copy">Copy</button>
        <button type="button" class="btn btn-ghost btn-xs secret-reveal-hide">Hide</button>
      </span>`;
    const field = box.querySelector('.secret-reveal-value');
    field.value = value;
    box.querySelector('.secret-reveal-copy').addEventListener('click', () => this.copyToClipboard(field.value, `Copied the saved ${what}`));
    box.querySelector('.secret-reveal-hide').addEventListener('click', () => this.hideSecret(box));
    field.focus();
    field.select();
  },

  hideSecret(box) {
    if (!box.isConnected) return;
    box.innerHTML = UI.secretRevealButton(box.dataset.what || 'key');
  },

  /** Opens the reset to stock dialog (Owner only; the server checks too). */
  openResetToStock() {
    if (!this.isOwner()) return;
    this.openModal('Reset LayerLoft to Stock', UI.resetToStockForm());
  },

  async handleResetToStock(e) {
    e.preventDefault();
    const form = e.target;
    const confirmWord = form.querySelector('input[name="confirm"]').value.trim();
    const password = form.querySelector('input[name="password"]').value;
    const deleteBackups = form.querySelector('input[name="delete_backups"]').checked;
    if (confirmWord !== 'RESET') {
      this.toast('Type RESET to confirm the reset', 'error');
      return;
    }
    if (!password) {
      this.toast('Enter your password to reset LayerLoft', 'error');
      return;
    }
    const btn = document.getElementById('reset-to-stock-submit');
    if (btn) { btn.disabled = true; btn.textContent = 'Resetting...'; }
    try {
      const res = await API.resetToStock({ confirm: confirmWord, password, delete_backups: deleteBackups });
      // Every login stops working with the reset, this one too: log in again on a fresh page.
      localStorage.removeItem('pv_csrf_token');
      localStorage.removeItem('pv_user');
      this.currentUser = null;
      this.initialModalFormSnapshot = null;
      sessionStorage.setItem('ll_reset_notice', `${res.message || 'LayerLoft was reset to stock'}. Log in again with your Owner account.`);
      window.location.hash = '#/';
      window.location.reload();
    } catch (err) {
      this.toast(err.message || 'The reset failed', 'error');
      const again = document.getElementById('reset-to-stock-submit');
      if (again) { again.disabled = false; again.textContent = 'Reset LayerLoft'; }
    }
  },

  /** Redraws the schedule and the saved backups list without leaving the tab. */
  async refreshBackupList() {
    const data = await API.getBackups();
    const form = document.getElementById('backup-schedule-form');
    if (form) form.outerHTML = UI.backupScheduleForm(data);
    const list = document.getElementById('saved-backups-list');
    if (list) list.innerHTML = UI.savedBackupsList(data.backups || []);
    return data;
  },

  async handleSaveBackupSchedule(e) {
    e.preventDefault();
    const form = e.target;
    const body = {
      enabled: form.querySelector('input[name="enabled"]').checked,
      hours: Number(form.querySelector('select[name="hours"]').value),
      keep: Number(form.querySelector('input[name="keep"]').value),
      folder: form.querySelector('input[name="folder"]').value.trim()
    };
    try {
      await API.saveBackupSettings(body);
      this.toast(body.enabled ? 'Backup schedule saved' : 'Backup schedule saved (scheduled backups are off)', 'success');
      await this.refreshBackupList();
    } catch (err) {
      this.toast(err.message || 'Failed to save the backup schedule', 'error');
    }
  },

  async backupNow() {
    const btn = document.getElementById('backup-now-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Backing up...'; }
    try {
      const res = await API.backupNow();
      this.toast(res.message || 'Backup saved', 'success');
      await this.refreshBackupList();
    } catch (err) {
      this.toast(err.message || 'The backup failed', 'error');
      try { await this.refreshBackupList(); } catch (_) { /* keep the page as it is */ }
    } finally {
      const again = document.getElementById('backup-now-btn');
      if (again) { again.disabled = false; again.textContent = 'Back Up Now'; }
    }
  },

  async restoreSavedBackup(name) {
    const picked = document.querySelector('input[name="restore-mode"]:checked');
    const mode = picked ? picked.value : 'databaseOnly';
    const what = mode === 'databaseAndStore'
      ? 'This will overwrite your current database and thumbnails, and roll back the model info files in the store. Models added after this backup are moved into the store\'s .restored-away folder.'
      : 'This will overwrite your current database and thumbnails. The model info files in the store are not changed.';
    if (!confirm(`Are you sure you want to restore "${name}"? ${what}`)) return;
    try {
      this.toast('Restoring backup archive...', 'info');
      const res = await API.restoreSavedBackup(name, mode);
      this.toast(res.message || 'Backup restored successfully! Refreshing...', 'success');
      setTimeout(() => window.location.reload(), res.store ? 4000 : 1500);
    } catch (err) {
      this.toast(err.message || 'Failed to restore backup', 'error');
    }
  },

  async deleteSavedBackup(name) {
    if (!confirm(`Delete the saved backup "${name}"? Its info file is deleted with it.`)) return;
    try {
      await API.deleteSavedBackup(name);
      this.toast('Backup deleted');
      await this.refreshBackupList();
    } catch (err) {
      this.toast(err.message || 'Failed to delete the backup', 'error');
    }
  },

  infoImportMode() {
    const picked = document.querySelector('input[name="info-import-mode"]:checked');
    return picked ? picked.value : 'merge';
  },

  async sendInfoImport(apply) {
    const file = this.pendingInfoImport;
    if (!file) return null;
    const formData = new FormData();
    formData.append('mode', this.infoImportMode());
    formData.append('apply', apply ? 'true' : 'false');
    formData.append('info', file);
    return API.infoImport(formData);
  },

  /** Picking a file only shows what would change; nothing is imported yet. */
  async handleInfoImportFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    this.pendingInfoImport = file;
    await this.previewInfoImport();
  },

  async previewInfoImport() {
    const box = document.getElementById('info-import-preview');
    if (!this.pendingInfoImport || !box) return;
    box.innerHTML = '<div style="margin-top:12px;font-size:.8rem;color:var(--text-muted)">Reading the info file...</div>';
    try {
      const res = await this.sendInfoImport(false);
      box.innerHTML = UI.infoImportSummary(res);
    } catch (err) {
      this.pendingInfoImport = null;
      box.innerHTML = '';
      this.toast(err.message || 'Failed to read the info file', 'error');
    }
  },

  async applyInfoImport() {
    const box = document.getElementById('info-import-preview');
    const btn = document.getElementById('info-import-apply-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Importing...'; }
    try {
      const res = await this.sendInfoImport(true);
      this.pendingInfoImport = null;
      if (box) box.innerHTML = UI.infoImportSummary(res);
      this.toast(res.message || 'Info imported', 'success');
      try { await this.refreshBackupList(); } catch (_) { /* the list shows on the next visit */ }
    } catch (err) {
      if (btn) { btn.disabled = false; btn.textContent = 'Import'; }
      this.toast(err.message || 'The import failed', 'error');
    }
  },

  cancelInfoImport() {
    this.pendingInfoImport = null;
    const box = document.getElementById('info-import-preview');
    if (box) box.innerHTML = '';
  },

  async handleBatchGenerateThumbnails() {
    try {
      this.toast('Checking models without thumbnails...', 'info');
      const res = await API.getModels({ limit: 500 });
      const models = (res.models || []).filter(m => !m.thumbnail && m.stl_file);
      if (models.length === 0) {
        this.toast('All 3D models already have thumbnails or cover images!', 'success');
        return;
      }
      this.toast(`Found ${models.length} models without thumbnails. Thumbnails auto-capture upon opening.`, 'info');
    } catch(err) {
      this.toast(err.message || 'Failed to scan models', 'error');
    }
  },
  
  async testSMTP(e) {
    if (e) e.preventDefault();
    const btn = e?.target;
    
    // First, save current settings so we test what is on screen
    const form = btn.closest('form');
    if (form) {
      try {
        const fd = new FormData(form);
        const data = Object.fromEntries(fd.entries());
        await API.saveSMTPSettings(data);
      } catch(e) { 
        return this.toast('Failed to save settings before test: ' + e.message, 'error'); 
      }
    }
    
    this.openModal('Test SMTP Connection', UI.smtpTestModal(this.currentUser?.email || ""));
  },

  async handleSendTestEmail(e) {
    e.preventDefault();
    const fd = new FormData(e.target);
    const email = fd.get('test_email');
    const btn = document.getElementById('send-test-btn');

    if (btn) { btn.disabled = true; btn.textContent = 'Sending...'; }
    try {
      await API.testSMTP({ email });
      this.toast('Test email sent successfully! Check your inbox.', 'success');
      this.closeModal();
    } catch(e) { 
      this.toast(e.message, 'error'); 
      if (btn) { btn.disabled = false; btn.textContent = 'Send Test'; }
    }
  },
  
  async handleLogout() {
    try { await API.logout(); } catch(e) {}
    localStorage.removeItem('pv_csrf_token');
    localStorage.removeItem('pv_user');
    this.currentUser = null;
    this.toast('Logged out');
    this.updateUserNav();
    this.renderSidebarCollections();
    this.route();
  },
  
  updateUserNav() {
    const avatar = document.getElementById('sidebar-user-avatar');
    const username = document.getElementById('sidebar-username');
    const role = document.getElementById('sidebar-user-role');
    const wrapper = document.getElementById('nav-login-wrapper');
    const settingsLink = document.getElementById('nav-settings');
    
    if (this.currentUser) {
      if (avatar) avatar.textContent = (this.currentUser.username || 'U').charAt(0).toUpperCase();
      if (username) username.textContent = this.currentUser.username;
      // The server sends the role's name (an added role has its own); before it does,
      // UI.roleName knows the built-in ones ('user' is an Uploader).
      if (role) role.textContent = this.currentUser.roleName || UI.roleName(this.currentUser.role);
      if (settingsLink) {
        settingsLink.style.display = UI.canOpenSettings() ? 'flex' : 'none';
      }
      if (wrapper) {
        wrapper.innerHTML = `
          <button class="btn-icon" onclick="App.handleLogout()" title="Log Out">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
          </button>`;
      }
    } else {
      if (avatar) avatar.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>';
      if (username) username.textContent = 'Guest User';
      if (role) role.textContent = 'Click to login';
      if (settingsLink) settingsLink.style.display = 'none';
      if (wrapper) {
        wrapper.innerHTML = `
          <button class="btn-icon" onclick="App.showLogin()" title="Login">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/></svg>
          </button>`;
      }
    }
  },

  handleUserProfileClick() {
    if (this.currentUser) {
      this.navigate('/profile');
    } else {
      this.showLogin();
    }
  },

  async renderProfile() {
    if (!this.currentUser) return this.navigate('/');
    
    this.el.innerHTML = `
      <div class="page-header">
        <div><h1 class="page-title">My Profile</h1><p class="page-subtitle">Manage your account settings and preferences</p></div>
      </div>
      <div class="settings-tabs" style="display:flex;gap:8px;margin-bottom:24px;border-bottom:1px solid var(--border);padding-bottom:1px">
        <button class="tab-btn active" data-tab="account" style="background:none;border:none;color:var(--text-secondary);padding:10px 20px;cursor:pointer;font-weight:600;border-bottom:2px solid transparent;transition:all .2s">Account Details</button>
        <button class="tab-btn" data-tab="appearance" style="background:none;border:none;color:var(--text-secondary);padding:10px 20px;cursor:pointer;font-weight:600;border-bottom:2px solid transparent;transition:all .2s">Local Appearance</button>
        <button class="tab-btn" data-tab="api" style="background:none;border:none;color:var(--text-secondary);padding:10px 20px;cursor:pointer;font-weight:600;border-bottom:2px solid transparent;transition:all .2s">API & Integrations</button>
      </div>
      <div id="profile-content"></div>`;

    const content = this.el.querySelector('#profile-content');
    const tabs = this.el.querySelectorAll('.tab-btn');
    const user = this.currentUser;

    const switchTab = (tab) => {
      tabs.forEach(t => {
        const active = t.dataset.tab === tab;
        t.style.color = active ? 'var(--accent-cyan)' : 'var(--text-secondary)';
        t.style.borderBottomColor = active ? 'var(--accent-cyan)' : 'transparent';
      });

      if (tab === 'account') {
        content.innerHTML = `
          <div class="glass-panel">
            <div class="panel-header"><div class="panel-title">Account Details</div></div>
            <div class="panel-body">
              <form onsubmit="App.handleUpdateProfile(event)" class="form-grid">
                <div class="form-group">
                  <label class="form-label">Username</label>
                  <input type="text" name="username" value="${UI.esc(user.username)}" required class="form-input">
                </div>
                <div class="form-group">
                  <label class="form-label">Email Address</label>
                  <input type="email" name="email" value="${UI.esc(user.email || '')}" required class="form-input">
                </div>
                <div class="form-group">
                  <label class="form-label">New Password</label>
                  <input type="password" name="password" autocomplete="new-password" placeholder="Leave blank to keep current" class="form-input">
                  <p style="font-size: 0.75rem; color: var(--text-muted); margin-top: 6px;">Must be at least 8 characters and contain letters and numbers.</p>
                </div>
                <div class="form-group">
                  <label class="form-label">Current Password</label>
                  <input type="password" name="current_password" autocomplete="current-password" placeholder="Needed only to set a new password" class="form-input">
                  <p style="font-size: 0.75rem; color: var(--text-muted); margin-top: 6px;">Changing the password signs out every other login and API key.</p>
                </div>
                <div class="form-group">
                  <label class="form-label">Preferred Slicer</label>
                  <select name="preferred_slicer" class="form-select">
                    <option value="" ${!user.preferred_slicer ? 'selected' : ''}>None (Ask every time)</option>
                    <option value="orcaslicer" ${user.preferred_slicer === 'orcaslicer' ? 'selected' : ''}>OrcaSlicer</option>
                    <option value="elegooslicer" ${user.preferred_slicer === 'elegooslicer' ? 'selected' : ''}>Elegoo Slicer</option>
            <option value="crealityprint" ${user.preferred_slicer === 'crealityprint' ? 'selected' : ''}>Creality Print</option>
                    <option value="cura" ${user.preferred_slicer === 'cura' ? 'selected' : ''}>Ultimaker Cura</option>
                    <option value="bambustudio" ${user.preferred_slicer === 'bambustudio' ? 'selected' : ''}>Bambu Studio</option>
                  </select>
                </div>
                <div style="margin-top:24px; padding-top:20px; border-top:1px solid var(--border); display:flex; justify-content:flex-end;">
                  <button type="submit" class="btn btn-primary">Save Changes</button>
                </div>
              </form>
            </div>
          </div>
          <div class="glass-panel" style="margin-top:16px">
            <div class="panel-header"><div class="panel-title">Sessions</div></div>
            <div class="panel-body">
              <p style="font-size:0.9rem; color:var(--text-muted); margin-bottom:16px; line-height:1.5;">Signs this account out on every device and ends every API key you made. You log in again afterwards.</p>
              <button type="button" class="btn btn-secondary" id="sign-out-everywhere" onclick="App.signOutEverywhere()">Sign out everywhere</button>
            </div>
          </div>
        `;
      } else if (tab === 'appearance') {
        const currentTheme = localStorage.getItem('gv_theme') || 'glass';
        const currentAccent = localStorage.getItem('gv_accent') || 'blue';
        content.innerHTML = `
          <div class="glass-panel">
            <div class="panel-header"><div class="panel-title">Local Appearance</div></div>
            <div class="panel-body">
              <p style="font-size: 0.9rem; color: var(--text-muted); margin-bottom: 20px;">These UI settings are saved only to your current browser context.</p>
              <div class="form-grid">
                <div class="form-group">
                  <label class="form-label">App Theme</label>
                  <select id="theme-selector" class="form-select theme-selector" onchange="App.previewTheme(this.value)">
                    <option value="glass" ${currentTheme === 'glass' ? 'selected' : ''}>Glass (Default)</option>
                    <option value="industrial" ${currentTheme === 'industrial' ? 'selected' : ''}>Industrial</option>
                    <option value="light" ${currentTheme === 'light' ? 'selected' : ''}>Clean Light</option>
                  </select>
                </div>
                <div class="form-group" style="margin-bottom:0">
                  <label class="form-label">Accent Color</label>
                  <p style="font-size:0.8rem; color:var(--text-muted); margin-bottom:12px">Choose your preferred studio accent color</p>
                  <div style="display:flex; gap:12px; margin-top:6px; flex-wrap:wrap;">
                    <button type="button" class="accent-color-btn" data-accent="blue" style="background:#3b82f6; outline: ${(currentAccent === 'blue' || currentAccent === 'cyan') ? '2px solid var(--text-primary)' : 'none'}; outline-offset: 2px;" onclick="App.setAccent('blue')" title="Studio Blue (Default)"></button>
                    <button type="button" class="accent-color-btn" data-accent="emerald" style="background:#10b981; outline: ${(currentAccent === 'emerald' || currentAccent === 'green') ? '2px solid var(--text-primary)' : 'none'}; outline-offset: 2px;" onclick="App.setAccent('emerald')" title="Emerald Green"></button>
                    <button type="button" class="accent-color-btn" data-accent="amber" style="background:#f59e0b; outline: ${(currentAccent === 'amber' || currentAccent === 'orange') ? '2px solid var(--text-primary)' : 'none'}; outline-offset: 2px;" onclick="App.setAccent('amber')" title="Amber Gold"></button>
                    <button type="button" class="accent-color-btn" data-accent="rose" style="background:#f43f5e; outline: ${(currentAccent === 'rose' || currentAccent === 'red') ? '2px solid var(--text-primary)' : 'none'}; outline-offset: 2px;" onclick="App.setAccent('rose')" title="Coral Rose"></button>
                    <button type="button" class="accent-color-btn" data-accent="violet" style="background:#8b5cf6; outline: ${(currentAccent === 'violet' || currentAccent === 'purple') ? '2px solid var(--text-primary)' : 'none'}; outline-offset: 2px;" onclick="App.setAccent('violet')" title="Studio Violet"></button>
                    <button type="button" class="accent-color-btn" data-accent="teal" style="background:#14b8a6; outline: ${(currentAccent === 'teal') ? '2px solid var(--text-primary)' : 'none'}; outline-offset: 2px;" onclick="App.setAccent('teal')" title="Teal Sage"></button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        `;
      } else if (tab === 'api') {
        content.innerHTML = `
          <div class="glass-panel">
            <div class="panel-header"><div class="panel-title">API & Integrations</div></div>
            <div class="panel-body">
              <div class="form-group" style="margin-bottom:0">
                <p style="font-size: 0.9rem; color: var(--text-muted); margin-bottom: 20px; line-height: 1.5;">Generate an API key to allow external tools (like OrcaSlicer post-processing scripts) to securely interact with your LayerLoft account. Keep this key secret.</p>
                <div id="api-key-result" style="display:none; margin-bottom:15px; background:color-mix(in srgb, var(--success) 10%, transparent); padding:12px; border-radius:var(--radius-sm); border:1px solid var(--success); color:var(--success); word-break:break-all; font-family:monospace; font-size:0.85rem"></div>
                <div class="form-group" style="max-width:260px">
                  <label class="form-label" for="api-key-days">Runs out after</label>
                  <select id="api-key-days" class="form-select">
                    <option value="30">30 days</option>
                    <option value="90">90 days</option>
                    <option value="365" selected>1 year</option>
                    <option value="0">Never</option>
                  </select>
                </div>
                <div id="api-key-expiry" style="display:none; margin-bottom:15px; font-size:0.85rem; color:var(--text-muted)"></div>
                <button type="button" class="btn btn-secondary" onclick="App.generateApiKey()">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="margin-right:6px"><path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"></path></svg>
                  Generate New API Key
                </button>
              </div>
            </div>
          </div>
        `;
      }
    };

    tabs.forEach(t => t.addEventListener('click', () => {
      localStorage.setItem('gv_profile_tab', t.dataset.tab);
      switchTab(t.dataset.tab);
    }));
    
    const defaultTab = localStorage.getItem('gv_profile_tab') || 'account';
    switchTab(defaultTab);
  },

  // ─── Collections ────────────────────────────────────────────────────────
  cachedProjects: [],
  selectedCollectionIds: [],
  collectionsSortBy: 'recent',
  collectionsSearchQuery: '',
  selectedCollectionModelIds: [],
  currentProject: null,
  collectionModelSearchQuery: '',

  async renderProjects() {
    if (!this.currentUser) {
      this.el.innerHTML = '<div class="empty-state"><div class="empty-state-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg></div><div class="empty-state-text">Login to view collections</div><div class="empty-state-sub">Collections are private and require an account</div><button class="btn btn-primary btn-sm" onclick="App.showLogin()" style="margin-top:16px">Login</button></div>';
      return;
    }
    const seq = this.routeSeq;
    this.el.innerHTML = '<div class="skeleton-grid"></div>';
    try {
      this.cachedProjects = await API.getProjects();
      if (seq !== this.routeSeq) return;
      // Collections deleted meanwhile are no longer selected.
      const ids = new Set(this.cachedProjects.map(p => p.id));
      this.selectedCollectionIds = (this.selectedCollectionIds || []).filter(id => ids.has(id));
      this.showCollectionsPage();
      this.renderSidebarCollections();
    } catch (e) { if (seq === this.routeSeq) this.toast('Failed to load collections', 'error'); }
  },

  handleCollectionsSearch(query) {
    this.collectionsSearchQuery = query || '';
    this.updateCollectionsGrid();
  },

  handleCollectionsSort(sort) {
    this.collectionsSortBy = sort || 'recent';
    this.updateCollectionsGrid();
  },

  // Draws the Collections page: the header, search, sort, grid and the bar for selected collections.
  showCollectionsPage() {
    this.el.innerHTML = UI.projectsPage(this.cachedProjects || [], this.collectionsSortBy, this.collectionsSearchQuery);
    this.updateCollectionsGrid();
  },

  updateCollectionsGrid() {
    const grid = document.getElementById('collections-grid');
    if (!grid) return;
    let filtered = (this.cachedProjects || []).slice();
    if (this.collectionsSearchQuery?.trim()) {
      const q = this.collectionsSearchQuery.toLowerCase().trim();
      filtered = filtered.filter(p => (p.name || '').toLowerCase().includes(q) || (p.description || '').toLowerCase().includes(q));
    }
    if (this.collectionsSortBy === 'name') {
      filtered.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    } else if (this.collectionsSortBy === 'models') {
      filtered.sort((a, b) => (b.model_count || 0) - (a.model_count || 0));
    } else {
      filtered.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
    }
    grid.innerHTML = filtered.map(p => UI.projectCard(p)).join('') || `
      <div class="empty-state" style="grid-column: 1/-1">
        <div class="empty-state-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg></div>
        <div class="empty-state-text">No collections found</div>
        <div class="empty-state-sub">Try a different search query</div>
      </div>
    `;
  },

  handleCollectionCardClick(e, id) {
    if (e.target.closest('.model-card-checkbox') || e.target.closest('.model-card-hover-actions') || e.target.closest('button') || e.target.closest('a')) {
      return;
    }
    // While collections are selected, a click on a card selects it too, as on the Models page.
    const p = (this.cachedProjects || []).find(c => c.id === Number(id));
    if ((e.shiftKey || e.ctrlKey || e.metaKey || this.selectedCollectionIds?.length) && UI.canEditCollection(p)) {
      this.toggleCollectionSelection(e, id);
      return;
    }
    this.navigate('/projects/' + id);
  },

  toggleCollectionSelection(e, id) {
    e?.stopPropagation();
    const numId = Number(id);
    if (!this.selectedCollectionIds) this.selectedCollectionIds = [];
    const idx = this.selectedCollectionIds.indexOf(numId);
    if (idx >= 0) {
      this.selectedCollectionIds.splice(idx, 1);
    } else {
      this.selectedCollectionIds.push(numId);
    }
    this.refreshCollectionsSelection();
  },

  clearCollectionSelection() {
    this.selectedCollectionIds = [];
    this.refreshCollectionsSelection();
  },

  // Marks the selected collection cards and shows or hides the bar, keeping the search box as it is.
  refreshCollectionsSelection() {
    const ids = this.selectedCollectionIds || [];
    document.querySelectorAll('.collection-card[data-collection-id]').forEach(c => {
      c.classList.toggle('selected', ids.includes(Number(c.dataset.collectionId)));
    });
    document.getElementById('collections-bulk-bar')?.remove();
    if (ids.length && document.getElementById('collections-grid')) {
      this.el.insertAdjacentHTML('beforeend', UI.collectionsBulkBar(ids.length));
    }
  },

  async bulkDeleteCollections() {
    if (!this.selectedCollectionIds?.length) return;
    const count = this.selectedCollectionIds.length;
    if (!confirm(`Are you sure you want to delete ${count} collection${count > 1 ? 's' : ''}? Models inside them will remain safely in your library.`)) return;
    try {
      await API.bulkDeleteProjects(this.selectedCollectionIds);
      this.toast(`Deleted ${count} collection${count > 1 ? 's' : ''}`);
      this.selectedCollectionIds = [];
      this.renderProjects();
      this.renderSidebarCollections();
    } catch (e) {
      this.toast(e.message || 'Failed to delete collections', 'error');
    }
  },

  async bulkSetCollectionsVisibility(visibility) {
    if (!this.selectedCollectionIds?.length) return;
    const count = this.selectedCollectionIds.length;
    try {
      await API.bulkSetProjectsVisibility(this.selectedCollectionIds, visibility);
      this.toast(`Updated ${count} collection${count > 1 ? 's' : ''} to ${visibility}`);
      this.selectedCollectionIds = [];
      this.renderProjects();
      this.renderSidebarCollections();
    } catch (e) {
      this.toast(e.message || 'Failed to update visibility', 'error');
    }
  },

  async renderProjectDetail(id) {
    this.selectedCollectionModelIds = [];
    this.collectionModelSearchQuery = '';
    const seq = this.routeSeq;
    this.el.innerHTML = '<div class="skeleton-grid"></div>';
    try {
      const project = await API.getProject(id);
      if (seq !== this.routeSeq) return;
      this.currentProject = project;
      this.el.innerHTML = UI.projectDetail(this.currentProject, this.collectionModelSearchQuery);
      if (typeof Viewer !== 'undefined' && Viewer.generateThumbnails) {
        setTimeout(() => Viewer.generateThumbnails(), 50);
      }
    } catch (e) { if (seq === this.routeSeq) this.toast('Failed to load collection', 'error'); }
  },

  // Redraws only the model cards of the collection page, so the search box keeps its focus.
  updateCollectionModelsGrid() {
    const grid = document.getElementById('collection-models-grid');
    if (!grid || !this.currentProject) return;
    grid.innerHTML = UI.collectionModelsGrid(this.currentProject, this.collectionModelSearchQuery);
    if (typeof Viewer !== 'undefined' && Viewer.generateThumbnails) {
      setTimeout(() => Viewer.generateThumbnails(), 50);
    }
  },

  handleCollectionModelsSearch(query) {
    this.collectionModelSearchQuery = query || '';
    this.updateCollectionModelsGrid();
  },

  handleCollectionModelCardClick(e, modelId, openId) {
    if (e?.target?.closest('.model-card-hover-actions') || e?.target?.closest('button') || e?.target?.closest('a')) return;
    if ((e?.shiftKey || e?.ctrlKey || e?.metaKey || this.selectedCollectionModelIds?.length) && UI.canEditCollection(this.currentProject)) {
      this.toggleCollectionModelSelection(e, modelId);
      return;
    }
    this.navigate(`/models/${openId}`);
  },

  // Marks the selected model cards and shows or hides the bar, without redrawing the 3D previews.
  refreshCollectionModelsSelection() {
    const ids = this.selectedCollectionModelIds || [];
    document.querySelectorAll('#collection-models-grid .model-card[data-model-id]').forEach(c => {
      c.classList.toggle('selected', ids.includes(Number(c.dataset.modelId)));
    });
    document.getElementById('collection-models-bulk-bar')?.remove();
    if (ids.length && this.currentProject && document.getElementById('collection-models-grid')) {
      this.el.insertAdjacentHTML('beforeend', UI.collectionModelsBulkBar(this.currentProject.id, ids.length));
    }
  },

  toggleCollectionModelSelection(e, modelId) {
    e?.stopPropagation();
    const numId = Number(modelId);
    if (!this.selectedCollectionModelIds) this.selectedCollectionModelIds = [];
    const idx = this.selectedCollectionModelIds.indexOf(numId);
    if (idx >= 0) {
      this.selectedCollectionModelIds.splice(idx, 1);
    } else {
      this.selectedCollectionModelIds.push(numId);
    }
    this.refreshCollectionModelsSelection();
  },

  clearCollectionModelSelection() {
    this.selectedCollectionModelIds = [];
    this.refreshCollectionModelsSelection();
  },

  async openAddModelsToCollectionModal(projectId) {
    try {
      const res = await API.getModels({ limit: 500 });
      const allModels = res.models || res || [];
      const currentModelIds = (this.currentProject?.models || []).map(m => m.id);
      this.openModal('Add Models to Collection', UI.addModelsToCollectionModal(allModels, currentModelIds, projectId));
    } catch (e) {
      this.toast('Failed to load library models: ' + e.message, 'error');
    }
  },

  filterModelPickerList(query) {
    const q = (query || '').toLowerCase().trim();
    const items = document.querySelectorAll('#model-picker-list .collection-model-picker-item');
    items.forEach(item => {
      const text = item.textContent.toLowerCase();
      item.style.display = text.includes(q) ? 'flex' : 'none';
    });
  },

  toggleSelectAllPickerModels() {
    // The search hides whole rows, so only the check boxes of rows still shown change (issue #78).
    const checkboxes = Array.from(document.querySelectorAll('#model-picker-list .collection-model-picker-item'))
      .filter(item => item.style.display !== 'none')
      .map(item => item.querySelector('input[type="checkbox"]'))
      .filter(Boolean);
    if (!checkboxes.length) return;
    const allChecked = Array.from(checkboxes).every(cb => cb.checked);
    checkboxes.forEach(cb => cb.checked = !allChecked);
  },

  async handleAddModelsToCollectionSubmit(e, projectId) {
    e.preventDefault();
    const fd = new FormData(e.target);
    const modelIds = fd.getAll('model_ids').map(Number);
    try {
      // First, get currently assigned models to compute additions & removals
      const currentIds = (this.currentProject?.models || []).map(m => m.id);
      const toAdd = modelIds.filter(id => !currentIds.includes(id));
      const toRemove = currentIds.filter(id => !modelIds.includes(id));

      if (toAdd.length > 0) {
        await API.bulkAddModelsToProject(projectId, toAdd);
      }
      if (toRemove.length > 0) {
        await API.bulkRemoveModelsFromProject(projectId, toRemove);
      }

      this.toast(`Collection updated (${toAdd.length} added, ${toRemove.length} removed)`);
      this.closeModal();
      this.renderProjectDetail(projectId);
      this.renderSidebarCollections();
    } catch (err) {
      this.toast(err.message || 'Failed to update collection models', 'error');
    }
  },

  async removeFromProject(projectId, modelId) {
    if (!confirm('Remove this model from the collection?')) return;
    try {
      await API.removeModelFromProject(projectId, modelId);
      this.toast('Model removed from collection');
      this.renderProjectDetail(projectId);
      this.renderSidebarCollections();
    } catch (e) {
      this.toast(e.message || 'Failed to remove model', 'error');
    }
  },

  async bulkRemoveFromCollection(projectId) {
    if (!this.selectedCollectionModelIds?.length) return;
    const count = this.selectedCollectionModelIds.length;
    if (!confirm(`Remove ${count} model${count > 1 ? 's' : ''} from this collection?`)) return;
    try {
      await API.bulkRemoveModelsFromProject(projectId, this.selectedCollectionModelIds);
      this.toast(`Removed ${count} model${count > 1 ? 's' : ''} from collection`);
      this.selectedCollectionModelIds = [];
      this.renderProjectDetail(projectId);
      this.renderSidebarCollections();
    } catch (e) {
      this.toast(e.message || 'Failed bulk removal', 'error');
    }
  },

  async bulkAddSelectedToAnotherCollection(currentProjectId) {
    if (!this.selectedCollectionModelIds?.length) return;
    try {
      const projects = await API.getProjects();
      const otherProjects = projects.filter(p => p.id !== Number(currentProjectId) && UI.canEditCollection(p) && !p.is_smart);
      if (!otherProjects.length) {
        this.toast('No other collections found to copy to', 'error');
        return;
      }
      // The selection form adds these models to every collection ticked in it.
      this.copyingCollectionModelIds = this.selectedCollectionModelIds.slice();
      this.openModal('Copy Models to Collection', UI.collectionSelectForm(otherProjects, [], null));
    } catch (e) {
      this.toast(e.message, 'error');
    }
  },

  downloadCollectionZip(projectId) {
    this.toast('Generating collection ZIP...', 'info');
    const a = document.createElement('a');
    a.href = `/api/projects/${projectId}/download`;
    a.download = `collection_${projectId}.zip`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  },

  showCreateProject() {
    this.smartDraft = null;
    this.openModal('New Collection', UI.projectForm());
  },

  async handleProjectSubmit(e, id) {
    e.preventDefault();
    const fd = new FormData(e.target);
    const data = {
      name: fd.get('name'),
      description: fd.get('description'),
      visibility: fd.get('visibility') || 'public'
    };
    if (fd.get('kind') === 'smart') {
      if (!this.smartDraft?.rules?.length || this.smartDraftIncomplete()) {
        this.toast('Fill in every rule of the smart collection first', 'error');
        return;
      }
      data.smart_rules = this.smartDraftRules();
    }
    try {
      if (id) {
        await API.updateProject(id, data);
        this.toast('Collection updated');
        this.closeModal();
        if (location.hash.startsWith('#/projects/') || location.hash.startsWith('#/collections/')) {
          this.renderProjectDetail(id);
        } else {
          this.renderProjects();
        }
      } else {
        await API.createProject(data);
        this.toast('Collection created');
        this.closeModal();
        // New Collection also opens from the sidebar on any page. Only the Collections
        // page is drawn again; anywhere else the page stays and the sidebar shows the
        // new collection (issue #77).
        if (document.getElementById('collections-grid')) {
          this.renderProjects();
        }
      }
      this.renderSidebarCollections();
    } catch (e) { this.toast(e.message, 'error'); }
  },

  async openEditProjectModal(projectId) {
    try {
      const project = await API.getProject(projectId);
      this.smartDraft = project.is_smart && project.smart_rules ? JSON.parse(JSON.stringify(project.smart_rules)) : (project.is_smart ? { match: 'all', rules: [] } : null);
      this.openModal('Edit Collection', UI.editProjectModal(project));
      if (project.is_smart) this.refreshSmartCount();
    } catch (e) {
      this.toast('Failed to load collection: ' + e.message, 'error');
    }
  },

  async handleProjectUpdateSubmit(e, projectId) {
    e.preventDefault();
    const fd = new FormData(e.target);
    const data = {
      name: fd.get('name'),
      description: fd.get('description'),
      visibility: fd.get('visibility')
    };
    if (fd.get('kind') === 'smart') {
      if (!this.smartDraft?.rules?.length || this.smartDraftIncomplete()) {
        this.toast('Fill in every rule of the smart collection first', 'error');
        return;
      }
      data.smart_rules = this.smartDraftRules();
    }
    try {
      await API.updateProject(projectId, data);
      this.toast('Collection updated');
      this.closeModal();
      if (location.hash.startsWith('#/projects/') || location.hash.startsWith('#/collections/')) {
        this.renderProjectDetail(projectId);
      } else {
        this.renderProjects();
      }
      this.renderSidebarCollections();
    } catch (err) {
      this.toast(err.message, 'error');
    }
  },

  async deleteProject(id) {
    if (!confirm('Are you sure you want to delete this collection? Models will not be deleted.')) return;
    try {
      await API.deleteProject(id);
      this.toast('Collection deleted');
      this.navigate('/collections');
      this.renderSidebarCollections();
    } catch (e) { this.toast(e.message, 'error'); }
  },

  // ─── Smart collections (#53) ──────────────────────────────────────────────
  // The rules being edited in the New or Edit Collection form: { match, rules }.
  smartDraft: null,
  smartCountTimer: null,
  smartCountSeq: 0,

  /** A new rule for a field, with its first operator and a starting value. */
  newSmartRule(fieldId = 'tag') {
    const field = UI.smartRuleFields().find(f => f.id === fieldId) || UI.smartRuleFields()[0];
    const rule = { field: field.id, op: field.ops[0][0] };
    rule.value = this.defaultSmartValue(field.ops[0][2]);
    if (field.key) rule.key = '';
    return rule;
  },

  defaultSmartValue(kind) {
    const first = list => (list && list.length ? list[0].id : '');
    if (kind === 'tag') return first(this.cache.tags);
    if (kind === 'category') return first(this.cache.categories);
    if (kind === 'user') return first(UI.smartRuleUsers());
    if (kind === 'fileType') return UI.smartFileTypes[0];
    if (kind === 'boolean') return 'true';
    if (kind === 'printer') return first(this.cache.printers);
    return '';
  },

  setCollectionKind(kind) {
    const section = document.getElementById('smart-rules-section');
    if (section) section.style.display = kind === 'smart' ? '' : 'none';
    if (kind === 'smart') {
      if (!this.smartDraft) this.smartDraft = { match: 'all', rules: [this.newSmartRule()] };
      this.redrawSmartRules();
    }
  },

  setSmartMatch(match) {
    if (!this.smartDraft) return;
    this.smartDraft.match = match === 'any' ? 'any' : 'all';
    this.refreshSmartCount();
  },

  addSmartRule() {
    if (!this.smartDraft) this.smartDraft = { match: 'all', rules: [] };
    this.smartDraft.rules.push(this.newSmartRule());
    this.redrawSmartRules();
  },

  removeSmartRule(index) {
    if (!this.smartDraft) return;
    this.smartDraft.rules.splice(Number(index), 1);
    this.redrawSmartRules();
  },

  // A new field or operator can need another kind of value box, so the rows are drawn
  // again; typing a value only updates the count, so the box keeps its focus.
  changeSmartRule(index, part, value) {
    const rule = this.smartDraft && this.smartDraft.rules[Number(index)];
    if (!rule) return;
    if (part === 'field') {
      this.smartDraft.rules[Number(index)] = this.newSmartRule(value);
      this.redrawSmartRules();
    } else if (part === 'op') {
      const field = UI.smartRuleFields().find(f => f.id === rule.field);
      const before = field && field.ops.find(o => o[0] === rule.op);
      const after = field && field.ops.find(o => o[0] === value);
      rule.op = value;
      if (!before || !after || before[2] !== after[2]) rule.value = this.defaultSmartValue(after ? after[2] : 'text');
      this.redrawSmartRules();
    } else {
      rule[part === 'key' ? 'key' : 'value'] = value;
      this.refreshSmartCount();
    }
  },

  redrawSmartRules() {
    const list = document.getElementById('smart-rules-list');
    if (list) list.innerHTML = UI.smartRuleRows(this.smartDraft);
    this.refreshSmartCount();
  },

  /** The rules to send to the server, with operators that take no value left without one. */
  smartDraftRules() {
    const draft = this.smartDraft || { match: 'all', rules: [] };
    const fields = UI.smartRuleFields();
    return {
      match: draft.match === 'any' ? 'any' : 'all',
      rules: draft.rules.map(r => {
        const field = fields.find(f => f.id === r.field);
        const op = field && field.ops.find(o => o[0] === r.op);
        const out = { field: r.field, op: r.op };
        if (field && field.key) out.key = r.key || '';
        if (!op || op[2] !== 'none') out.value = r.value;
        return out;
      })
    };
  },

  /** True while a rule still needs its value or its custom field name. */
  smartDraftIncomplete() {
    const fields = UI.smartRuleFields();
    return (this.smartDraft?.rules || []).some(r => {
      const field = fields.find(f => f.id === r.field);
      const op = field && field.ops.find(o => o[0] === r.op);
      if (!op) return true;
      if (field.key && !String(r.key || '').trim()) return true;
      return op[2] !== 'none' && !String(r.value === undefined || r.value === null ? '' : r.value).trim();
    });
  },

  // The live count under the rules: how many models they find now. Waits for typing to
  // stop, and only the newest answer is shown.
  refreshSmartCount() {
    const el = document.getElementById('smart-rules-count');
    if (!el) return;
    clearTimeout(this.smartCountTimer);
    this.smartCountSeq++;
    if (!this.smartDraft || !this.smartDraft.rules.length) {
      el.textContent = 'Add a rule to see which models match';
      el.classList.remove('error');
      return;
    }
    if (this.smartDraftIncomplete()) {
      el.textContent = 'Fill in every rule to see how many models match';
      el.classList.remove('error');
      return;
    }
    el.textContent = 'Counting…';
    const seq = ++this.smartCountSeq;
    this.smartCountTimer = setTimeout(async () => {
      try {
        const res = await API.previewSmartCollection(this.smartDraftRules());
        if (seq !== this.smartCountSeq) return;
        el.textContent = `${UI.countOf(res.count, 'model')} match`;
        el.classList.remove('error');
      } catch (e) {
        if (seq !== this.smartCountSeq) return;
        el.textContent = e.message || 'The rules could not be checked';
        el.classList.add('error');
      }
    }, 350);
  },

  // The Models page's search and filters, as the rules of a smart collection: the same
  // pieces the server uses for the search, so the collection finds the same models.
  smartRulesFromFilters() {
    const rules = [];
    const val = id => (document.getElementById(id)?.value || '').trim();
    const search = val('search-input');
    const category = val('filter-category');
    const tag = val('filter-tag');
    const user = val('filter-user');
    const printed = val('filter-printed');
    const fits = val('filter-fits');
    const format = this.currentFormatFilter && this.currentFormatFilter !== 'all' ? this.currentFormatFilter : '';
    if (search) rules.push({ field: 'search', op: 'matches', value: search });
    if (category) rules.push(category === 'uncategorized' ? { field: 'category', op: 'isEmpty' } : { field: 'category', op: 'is', value: category });
    if (tag) rules.push(tag === 'untagged' ? { field: 'tag', op: 'isEmpty' } : { field: 'tag', op: 'is', value: tag });
    if (format) rules.push({ field: 'fileType', op: 'is', value: format });
    if (user) rules.push({ field: 'uploader', op: 'is', value: user });
    if (printed === 'true' || printed === 'false') rules.push({ field: 'printed', op: 'is', value: printed });
    if (fits) rules.push({ field: 'fitsOn', op: 'is', value: fits });
    return rules;
  },

  /** Shows "Save search as smart collection" while a search or filter is set. */
  updateSaveSearchButton() {
    const btn = document.getElementById('save-smart-search-btn');
    if (!btn) return;
    const canCreate = this.can('createCollections');
    btn.style.display = canCreate && this.smartRulesFromFilters().length ? '' : 'none';
  },

  saveSearchAsSmartCollection() {
    const rules = this.smartRulesFromFilters();
    if (!rules.length) {
      this.toast('Search or pick a filter first', 'error');
      return;
    }
    this.smartDraft = { match: 'all', rules };
    this.openModal('New Collection', UI.projectForm(null, { smart: true }));
    const search = rules.find(r => r.field === 'search');
    const nameInput = document.querySelector('#modal-body input[name="name"]');
    if (nameInput && search) nameInput.value = search.value;
    this.refreshSmartCount();
  },

  async addToProject(modelId) {
    return this.openModelCollectionsModal(modelId);
  },

  async openModelCollectionsModal(modelId) {
    try {
      const [model, projects] = await Promise.all([API.getModel(modelId), API.getProjects()]);
      const selectedIds = (model.projects || []).map(p => p.id);
      // Only collections this user may change are listed; the model stays in any others.
      this.openModal('Manage Collections', UI.collectionSelectForm(projects.filter(p => UI.canEditCollection(p) && !p.is_smart), selectedIds, modelId));
    } catch (e) {
      this.toast('Failed to load collections: ' + e.message, 'error');
    }
  },

  async handleCollectionSelectionSubmit(e, modelId) {
    e.preventDefault();
    const fd = new FormData(e.target);
    const selectedProjectIds = fd.getAll('project_ids').map(Number);
    try {
      if (modelId) {
        await API.syncModelProjects(modelId, selectedProjectIds);
        this.toast('Collections updated successfully');
        this.closeModal();
        const onCollection = location.hash.match(/^#\/projects\/(\d+)/);
        if (location.hash.startsWith('#/models/')) {
          this.renderModelDetail(modelId);
        } else if (onCollection) {
          // On a collection's page the model may have just been taken out of it.
          this.renderProjectDetail(onCollection[1]);
        } else {
          this.fetchAndRenderModels();
        }
      } else if (this.copyingCollectionModelIds?.length > 0) {
        // Copy the models selected on a collection's page to other collections.
        const ids = this.copyingCollectionModelIds;
        for (const pid of selectedProjectIds) {
          await API.bulkAddModelsToProject(pid, ids);
        }
        this.toast(`Copied ${UI.countOf(ids.length, 'model')} to ${UI.countOf(selectedProjectIds.length, 'collection')}`);
        this.copyingCollectionModelIds = null;
        this.clearCollectionModelSelection();
        this.closeModal();
      } else if (this.selectedModelIds?.length > 0) {
        // Bulk add
        for (const pid of selectedProjectIds) {
          await API.bulkAddModelsToProject(pid, this.selectedModelIds);
        }
        this.toast(`Added ${UI.countOf(this.selectedModelIds.length, 'model')} to ${UI.countOf(selectedProjectIds.length, 'collection')}`);
        this.clearSelection();
        this.closeModal();
      }
      this.renderSidebarCollections();
    } catch (err) {
      this.toast(err.message, 'error');
    }
  },

  filterCollectionList(query) {
    const q = (query || '').toLowerCase().trim();
    const items = document.querySelectorAll('.collection-checkbox-item');
    items.forEach(item => {
      const text = item.textContent.toLowerCase();
      item.style.display = text.includes(q) ? 'flex' : 'none';
    });
  },

  // ─── Sharing ─────────────────────────────────────────────────────────
  showShareModal(modelId) {
    this.openModal('Share Model', UI.shareModal(modelId));
  },

  async generateShare(modelId) {
    const days = document.getElementById('share-expiry').value;
    try {
      const { slug } = await API.createShare(modelId, days);
      const link = `${window.location.origin}/#/share/${slug}`;
      const res = document.getElementById('share-result');
      const input = document.getElementById('share-link-input');
      input.value = link;
      res.style.display = 'block';
    } catch (e) { this.toast(e.message, 'error'); }
  },

  copyShareLink() {
    const input = document.getElementById('share-link-input');
    if (input) {
      this.copyToClipboard(input.value, 'Link copied to clipboard');
    }
  },

  // Admins hand a model to another account (#48).
  async showChangeOwner(modelId) {
    if (!this.can('changeModelOwner')) return;
    try {
      const [model, users] = await Promise.all([API.getModel(modelId), API.getUsers()]);
      this.openModal('Change Owner', UI.changeOwnerForm(model, users));
    } catch (err) { this.toast(err.message, 'error'); }
  },

  async handleChangeOwner(e, modelId) {
    e.preventDefault();
    const userId = Number(new FormData(e.target).get('user_id'));
    if (!userId) return;
    try {
      const res = await API.changeModelOwner(modelId, userId);
      this.toast(`${res.owner_name} owns this model now`);
      this.closeModal();
      this.renderModelDetail(modelId);
    } catch (err) { this.toast(err.message, 'error'); }
  },

  showCreateVersion(id, name) {
    const modelName = name || this.currentModel?.name || 'Model';
    const safeName = UI.escapeHtml(modelName);
    const html = `
      <form onsubmit="App.handleVersionSubmit(event, ${id})" class="form-grid">
        <div class="form-group">
          <label>Version Name</label>
          <input type="text" name="name" value="${safeName} (v2)" required class="form-input" placeholder="e.g. My Model v2">
        </div>
        <div class="form-group">
          <label>Description of changes (optional)</label>
          <textarea name="description" class="form-textarea" placeholder="What changed in this version?"></textarea>
        </div>
        <div style="margin-top:20px;display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="btn btn-secondary" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Create Version</button>
        </div>
      </form>`;
    this.openModal('New Version', html);
  },

  async handleVersionSubmit(e, id) {
    e.preventDefault();
    const fd = new FormData(e.target);
    const data = { name: fd.get('name'), description: fd.get('description') };
    try {
      const res = await API.createVersion(id, data);
      this.toast('Version created');
      this.closeModal();
      this.navigate(`/models/${res.id}`);
    } catch (e) { this.toast(e.message, 'error'); }
  },

  async renderSharedModel(slug) {
    const seq = this.routeSeq;
    this.el.innerHTML = '<div style="padding:40px;text-align:center">Loading shared model...</div>';
    try {
      const model = await API.getSharedModel(slug);
      if (seq !== this.routeSeq) return;
      this.el.innerHTML = UI.publicModelDetail(model);
      
      // The first file the 3D viewer can show, in the order the model cards use.
      const stlFile = ['stl', '3mf', 'obj', 'amf', 'gltf', 'ply', 'step'].map(t => model.files.find(f => f.file_type === t)).find(Boolean);
      if (stlFile && typeof Viewer !== 'undefined') {
        setTimeout(() => {
          // The file's .mtl colors, a .gltf's own files and its saved up axis (set with Upright).
          Viewer.create('public-viewer', stlFile.url, stlFile.file_type, {
            mtlFiles: stlFile.mtl_files || [],
            gltfFiles: stlFile.gltf_files || [],
            upAxis: stlFile.up_axis || null
          });
        }, 100);
      }
    } catch (e) {
      if (seq !== this.routeSeq) return;
      this.el.innerHTML = `<div class="empty-state"><div class="empty-state-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="color:var(--warning)"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg></div><div class="empty-state-text">Share link invalid or expired</div></div>`;
    }
  },

  openInSlicer(fileUrl, slicer) {
    const absoluteUrl = window.location.origin + fileUrl;
    let protocol = '';
    if (slicer === 'bambustudio') protocol = 'bambustudio://open?file=';
    else if (slicer === 'prusaslicer') protocol = 'prusaslicer://';
    else if (slicer === 'orcaslicer') protocol = 'orcaslicer://open?file=';
    else if (slicer === 'elegooslicer') protocol = 'elegooslicer://open?file=';
    else if (slicer === 'crealityprint') protocol = 'crealityprintlink://open?file=';
    
    if (protocol) {
      window.location.href = protocol + absoluteUrl;
      this.toast(`Opening in ${slicer}...`);
    } else {
      // Fallback for Cura: just download?
      window.open(fileUrl, '_blank');
    }
  },

  // ─── Model Detail ────────────────────────────────────────────────────
  async renderModelDetail(id) {
    // A model page that finishes loading after another page was opened draws nothing,
    // so it can't cover that page (see routeSeq in route()).
    const seq = this.routeSeq;
    if (typeof Viewer !== 'undefined') Viewer.cleanup();
    this.el.innerHTML = '<div style="padding:40px;text-align:center"><div class="skeleton" style="width:200px;height:30px;margin:0 auto 20px"></div><div class="skeleton" style="width:100%;height:200px"></div></div>';
    try {
      const model = await API.getModel(id);
      const config = await API.getSystemSettings().catch(() => ({}));
      if (seq !== this.routeSeq) return;
      let printers = [];
      try { if (config.printers) printers = JSON.parse(config.printers) || []; } catch(e){}
      // Only a printer with a Moonraker address can be sent files (issue #58).
      const hasPrinters = printers.some(p => p && p.url);

      this.el.innerHTML = `
        ${UI.modelDetail(model, hasPrinters)}`;
      this.loadThreeMfInfo();
      this.loadAiSuggestions(model.id);
      // Initialize 3D viewer using chosen 3D preview file or first stl/3mf
      const files = model.files || [];
      const cadFiles = files.filter(f => UI.isModelType(f.file_type));
      // With no preview file chosen, an OBJ is only shown when the model has nothing else to show.
      // A 3MF is shown before any other file: it is the project saved from a slicer, with the parts
      // placed and colored. (The preview file set for the grid picture still decides that picture.)
      const previewCadFile = cadFiles.find(f => f.file_type === '3mf') ||
        (model.preview_file_id && cadFiles.find(f => f.id === model.preview_file_id)) ||
        cadFiles.find(f => f.file_type !== 'obj') || cadFiles[0];

      // Kept so a file's own Preview button can show it with its colors and up axis.
      this.detailModel = model;
      this.loadBedCheck(model);
      if (previewCadFile && typeof Viewer !== 'undefined') {
        const stlUrl = `${previewCadFile.url || '/uploads/'+previewCadFile.filename}`;
        setTimeout(async () => {
          if (seq !== this.routeSeq) return;
          const v = Viewer.create(`stl-viewer-${model.id}`, stlUrl, previewCadFile.file_type, this.detailViewerMeta(model, previewCadFile));
          if (v && !model.thumbnail_url && !model.thumbnail) {
            Promise.resolve(v.ready).then(() => {
              setTimeout(() => Viewer.takeSnapshot(model.id, v.renderer, v.scene, v.camera), 2500);
            });
          }
        }, 100);
      }
    } catch (e) {
      if (seq !== this.routeSeq) return;
      this.el.innerHTML = '<div class="empty-state"><div class="empty-state-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="color:var(--warning)"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg></div><div class="empty-state-text">Model not found</div></div>';
    }
  },

  // What the model page's 3D viewer needs to show one of the model's 3D files.
  detailViewerMeta(model, file) {
    const cadFiles = (model.files || []).filter(f => UI.isModelType(f.file_type));
    return {
      modelId: model.id,
      activeFileId: file.id,
      modelFiles: cadFiles,
      mtlFiles: file.mtl_files || [],
      gltfFiles: file.gltf_files || [],
      upAxis: file.up_axis || null,
      // Shows the Upright button to whoever may change this model.
      canEdit: UI.canEditModel(model)
    };
  },

  async setPreviewFile(modelId, fileId) {
    try {
      await API.setPreviewFile(modelId, fileId);
      this.toast('Primary preview file updated');
      this.renderModelDetail(modelId);
    } catch (err) {
      this.toast(err.message, 'error');
    }
  },

  /**
   * Fills the model page's "Printer Fit" panel (#59). A 3D file with no size yet is
   * measured here, one at a time, with the viewer's own loaders; the size is saved
   * when this account may change the model, so the "Fits on" filter and smart rule
   * find it. Only the size is saved: the file itself is never changed.
   */
  async loadBedCheck(model) {
    const panel = () => document.getElementById('bed-check-panel');
    if (!panel() || typeof BedCheck === 'undefined') return;
    const printers = this.cache.printers || await this.loadPrinterBeds();
    const state = { measuring: [], failed: [], isAdmin: this.can('manageSettings') };
    // A newer call (another page, or an Upright change) takes over from this one.
    const run = this.bedCheckRun = {};
    const current = () => this.bedCheckRun === run && this.detailModel === model && panel();
    const draw = () => {
      const el = panel();
      if (!current()) return false;
      const html = UI.bedCheckPanel(model.files || [], printers, state);
      el.innerHTML = html;
      el.style.display = html ? 'block' : 'none';
      return true;
    };
    if (!draw() || !printers.length || typeof Viewer === 'undefined' || !Viewer.measureFile) return;
    const canEdit = this.detailViewerMeta(model, {}).canEdit;
    const todo = BedCheck.sizedFiles(model.files).filter(f => !BedCheck.cleanSize(f.size)).slice(0, 20);
    if (!todo.length) return;
    // Let the 3D viewer load its file first.
    await new Promise(r => setTimeout(r, 800));
    for (const file of todo) {
      if (!current()) return;
      state.measuring = [file.id];
      draw();
      const upAxis = file.up_axis || null;
      try {
        const size = await Viewer.measureFile({ url: file.url || `/uploads/${file.filename}`, file_type: file.file_type, up_axis: upAxis, mtl_files: file.mtl_files || [], gltf_files: file.gltf_files || [] });
        if (!current()) return;
        // Turned upright another way while it was measured: measure it again later.
        if ((file.up_axis || null) !== upAxis) continue;
        file.size = BedCheck.cleanSize(size);
        if (!file.size) throw new Error('No size');
        if (canEdit) {
          try {
            const res = await API.setFileSize(file.id, file.size, upAxis);
            if (res && res.size) file.size = res.size;
          } catch (e) { /* shown anyway; measured again next time */ }
        }
      } catch (e) {
        console.warn(`[Bed check] Could not measure ${file.original_name || file.id}: ${e.message}`);
        state.failed.push(file.id);
      }
    }
    state.measuring = [];
    draw();
  },

  /** Measures a file again after its up axis changed (the viewer's Upright button). */
  refreshBedCheck(file) {
    if (file) file.size = null;
    if (this.detailModel && document.getElementById('bed-check-panel')) this.loadBedCheck(this.detailModel);
  },

  /** Fills the model page's "3MF Project Info" panel from the 3MF files themselves. */
  async loadThreeMfInfo() {
    const blocks = [...document.querySelectorAll('.threemf-info-file')];
    await Promise.all(blocks.map(async (el) => {
      let html = '';
      try {
        const [res, pics] = await Promise.all([
          API.get3mfInfo(el.dataset.fileId).catch(() => null),
          API.get3mfPictures(el.dataset.fileId).catch(() => null)
        ]);
        const picturesHtml = pics ? UI.threeMfPicturesBlock(el.dataset.fileId, pics.pictures, pics.skipped) : '';
        html = UI.threeMfInfoBlock(el.dataset.fileName || '', (res && res.info) || {}, picturesHtml);
      } catch (e) {
        html = '';
      }
      // The page may have moved on to another model while the file was read.
      if (!el.isConnected) return;
      if (html) {
        el.innerHTML = html;
        el.style.display = 'block';
        const panel = document.getElementById('threemf-info-panel');
        if (panel) panel.style.display = 'block';
      }
    }));
  },

  switchModelDetailTab(tabName) {
    document.querySelectorAll('.model-detail-tab-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    document.querySelectorAll('.model-detail-tab-pane').forEach(pane => {
      pane.style.display = pane.id === `tab-pane-${tabName}` ? 'block' : 'none';
    });
  },

  setDefaultMaterial(val) {
    localStorage.setItem('gv_default_material', val);
    this.toast('Default print material updated');
  },

  toggleDescTab(tab) {
    const writeTab = document.getElementById('desc-tab-write');
    const prevTab = document.getElementById('desc-tab-preview');
    const input = document.getElementById('model-description-input');
    const preview = document.getElementById('model-description-preview');
    if (!writeTab || !prevTab || !input || !preview) return;

    if (tab === 'write') {
      writeTab.classList.add('active');
      prevTab.classList.remove('active');
      input.style.display = 'block';
      preview.style.display = 'none';
    } else {
      prevTab.classList.add('active');
      writeTab.classList.remove('active');
      input.style.display = 'none';
      preview.style.display = 'block';
      preview.innerHTML = UI.renderMarkdown(input.value) || '<div style="color:var(--text-muted);font-style:italic">No description entered yet.</div>';
    }
  },

  openBrowseFileModal(fileJsonEncoded) {
    let file;
    try {
      file = JSON.parse(decodeURIComponent(fileJsonEncoded));
    } catch (e) {
      console.error('Failed to parse file json', e);
      return;
    }

    const is3D = UI.isModelType(file.type);
    const isGcode = file.type === 'gcode';
    const meta = file.metadata || {};

    let metadataRows = '';
    const metaEntries = [];
    if (meta.printTime) metaEntries.push({ label: 'Est. Print Time', val: meta.printTime });
    if (meta.filamentType) metaEntries.push({ label: 'Filament', val: meta.filamentType });
    if (meta.tempNozzle) metaEntries.push({ label: 'Nozzle Temp', val: `${meta.tempNozzle}°C` });
    if (meta.tempBed) metaEntries.push({ label: 'Bed Temp', val: `${meta.tempBed}°C` });
    if (meta.layerHeight) metaEntries.push({ label: 'Layer Height', val: `${meta.layerHeight} mm` });
    if (meta.fillDensity) metaEntries.push({ label: 'Infill', val: meta.fillDensity });
    if (meta.slicer) metaEntries.push({ label: 'Slicer', val: meta.slicer });
    if (meta.printerModel) metaEntries.push({ label: 'Printer Model', val: meta.printerModel });
    if (meta.filamentWeight) metaEntries.push({ label: 'Filament Used', val: `${meta.filamentWeight}g` });

    if (metaEntries.length > 0) {
      metadataRows = `
        <div style="display:grid;grid-template-columns:repeat(auto-fill, minmax(130px, 1fr));gap:8px;margin-bottom:16px">
          ${metaEntries.map(e => `
            <div style="background:var(--bg-input);padding:8px 10px;border-radius:var(--radius-sm);border:1px solid var(--border)">
              <div style="color:var(--text-muted);font-size:0.65rem;text-transform:uppercase;letter-spacing:0.05em">${UI.esc(e.label)}</div>
              <div style="font-weight:600;font-size:0.85rem;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${UI.esc(e.val)}</div>
            </div>
          `).join('')}
        </div>
      `;
    }

    let viewerArea = '';
    if (is3D || isGcode) {
      viewerArea = `
        <div id="browse-file-viewer-container" style="width:100%;height:320px;background:var(--bg-secondary);border-radius:var(--radius-md);overflow:hidden;position:relative;margin-bottom:16px;border:1px solid var(--border)">
          <div style="display:flex;align-items:center;justify-content:center;height:100%;color:var(--text-muted)">Loading 3D Preview...</div>
        </div>
      `;
    } else if (file.type === 'image') {
      viewerArea = `
        <div style="width:100%;max-height:360px;display:flex;align-items:center;justify-content:center;background:var(--bg-secondary);border-radius:var(--radius-md);overflow:hidden;margin-bottom:16px;border:1px solid var(--border)">
          <img src="${UI.esc(file.url)}" style="max-width:100%;max-height:360px;object-fit:contain" alt="${UI.esc(file.name)}">
        </div>
      `;
    }

    const modalContent = `
      <div>
        ${viewerArea}
        ${metadataRows}
        <div style="display:flex;gap:8px;justify-content:space-between;align-items:center;margin-top:16px;flex-wrap:wrap">
          <div style="font-size:0.8rem;color:var(--text-muted);display:flex;align-items:center;gap:6px">
            <span>Size: <strong>${UI.formatSize(file.size)}</strong></span>
            ${file.folderPath ? `<span>·</span><span style="display:inline-flex;align-items:center;gap:3px;color:var(--folder)"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>${UI.esc(file.folderPath)}</span>` : ''}
          </div>
          <div style="display:flex;gap:8px;align-items:center">
            ${(is3D || isGcode) ? `<button class="btn btn-secondary btn-sm" onclick="App.previewFileModal(${UI.jsArg(file.url)}, ${UI.jsArg(file.name)}, ${UI.jsArg(file.type)}, ${UI.jsArg(JSON.stringify(file.gltfFiles || []))})">Full Screen</button>` : ''}
            ${file.id ? `<a href="/api/files/${file.id}/download" class="btn btn-primary btn-sm" download>Download</a>` : `<a href="${UI.esc(file.url)}" class="btn btn-primary btn-sm" download="${UI.esc(file.name)}">Download</a>`}
          </div>
        </div>
      </div>
    `;

    this.openModal(file.name, modalContent);

    if (is3D || isGcode) {
      setTimeout(() => {
        if (typeof Viewer !== 'undefined') {
          // A .gltf can keep its mesh and textures in files of their own.
          Viewer.create('browse-file-viewer-container', file.url, file.type, { gltfFiles: file.gltfFiles || [] });
        }
      }, 100);
    }
  },

  // ─── Library check of the store ───────────────────────────────────────
  libraryCheckTimer: null,
  libraryCheckStatus: null,

  /** Shows the last library check on the System & Storage page, if it is open. */
  async refreshLibraryCheck() {
    let status;
    try { status = await API.getStoreCheck(); } catch (e) { return null; }
    this.libraryCheckStatus = status;
    const box = document.getElementById('store-check-info');
    if (box) box.innerHTML = UI.storeCheckInfo(status);
    const btn = document.getElementById('store-check-btn');
    if (btn) btn.disabled = !!status.running;
    if (status.running) this.monitorLibraryCheck();
    return status;
  },

  async checkLibrary() {
    try {
      await API.startStoreCheck();
    } catch (err) {
      if (err.status !== 409) { this.toast('The library check could not start: ' + err.message, 'error'); return; }
    }
    this.toast('Checking the library…');
    this.monitorLibraryCheck(true);
  },

  monitorLibraryCheck(announce = false) {
    if (this.libraryCheckTimer) return;
    const toolbarBtn = document.getElementById('check-library-btn');
    if (toolbarBtn) toolbarBtn.disabled = true;
    const tick = async () => {
      const status = await this.refreshLibraryCheck();
      if (!status || status.running) return;
      clearInterval(this.libraryCheckTimer);
      this.libraryCheckTimer = null;
      const btn = document.getElementById('check-library-btn');
      if (btn) btn.disabled = false;
      const r = status.report;
      if (!announce || !r) return;
      if (r.error) { this.toast('The library check failed: ' + r.error, 'error'); return; }
      const c = r.counts;
      const found = c.missingFiles + c.modelsMissingFolder + c.notInLibrary + c.strayFiles + c.unknownEntries + c.brokenMeta;
      this.toast(found
        ? `Library check found ${found} thing${found === 1 ? '' : 's'} to look at. Details are in Settings, System & Storage.`
        : `✓ Library check: all ${r.models} models are complete in the store.`, found ? 'error' : undefined);
    };
    this.libraryCheckTimer = setInterval(tick, 1000);
    tick();
  },

  /** Adds models from the last check's "in the store but not in the library" list back. */
  async addBackToLibrary(hash) {
    const listed = (this.libraryCheckStatus && this.libraryCheckStatus.report && this.libraryCheckStatus.report.notInLibrary) || [];
    const hashes = hash ? [hash] : listed.map(n => n.hash);
    if (!hashes.length) return;
    try {
      const res = await API.addBackToLibrary(hashes);
      const added = res.added.length;
      this.toast(added
        ? `Added ${added} model${added === 1 ? '' : 's'} back to the library.${res.skipped.length ? ` ${res.skipped.length} skipped.` : ''}`
        : `Nothing was added: ${res.skipped.map(s => s.reason).join(', ')}`, added ? undefined : 'error');
      await this.refreshLibraryCheck();
    } catch (err) {
      this.toast('Adding back failed: ' + err.message, 'error');
    }
  },

  // ─── Folder / USB import ──────────────────────────────────────────────
  folderImportTimer: null,
  sortingRules: null,

  async openFolderImport() {
    let status = null;
    let rules = null;
    try { status = await API.getFolderImportStatus(); } catch (e) { /* not admin or offline */ }
    let adopt = null;
    try { rules = await API.getSortingRules(); } catch (e) { /* not admin or offline */ }
    try { adopt = await API.getAdoptLibraryStatus(); } catch (e) { /* not admin or offline */ }
    this.sortingRules = rules;
    this.openModal('Import from a Folder or USB Drive', UI.folderImportForm(status, rules, adopt));
    if (status && status.running) this.monitorFolderImport();
    if (adopt && adopt.running) this.monitorAdoptLibrary();
  },

  async adoptLibrary() {
    const btn = document.getElementById('adopt-library-btn');
    if (btn) btn.disabled = true;
    try {
      await API.startAdoptLibrary();
      this.monitorAdoptLibrary();
    } catch (err) {
      if (err.status === 409) this.monitorAdoptLibrary();
      else {
        this.toast('Copying could not start: ' + err.message, 'error');
        if (btn) btn.disabled = false;
      }
    }
  },

  monitorAdoptLibrary() {
    clearInterval(this.adoptLibraryTimer);
    const tick = async () => {
      let st;
      try { st = await API.getAdoptLibraryStatus(); } catch (e) { return; }
      const box = document.getElementById('adopt-library-info');
      if (box) box.innerHTML = UI.adoptLibraryInfo(st);
      if (!st.running) {
        clearInterval(this.adoptLibraryTimer);
        this.adoptLibraryTimer = null;
        if (st.finishedAt) {
          this.toast(`Copied ${st.stored} model(s) into the store. ${st.skipped + st.duplicates + st.failed} left where they are.`);
          await this.loadCache();
          if (location.hash === '#/models' || location.hash.startsWith('#/models?')) this.fetchAndRenderModels();
        }
      }
    };
    tick();
    this.adoptLibraryTimer = setInterval(tick, 1500);
  },

  async handleFolderImport(e) {
    e.preventDefault();
    const path = (new FormData(e.target).get('path') || '').toString().trim();
    if (!path) return;
    try {
      await API.startFolderImport(path);
      this.toast('Import started. The source folder is only read.');
      this.monitorFolderImport();
    } catch (err) {
      if (err.status === 409) {
        this.toast('An import is already running. Showing its progress.');
        this.monitorFolderImport();
      } else {
        this.toast('Import could not start: ' + err.message, 'error');
      }
    }
  },

  async sortUnsortedModels() {
    const btn = document.getElementById('sort-unsorted-btn');
    if (btn) btn.disabled = true;
    try {
      const r = await API.sortUnsortedModels();
      this.sortingRules = r.rules || this.sortingRules;
      this.toast(`Sorted ${r.sorted} of ${r.checked} unsorted models. ${r.stillUnsorted} still unsorted.`);
      await this.loadCache();
      if (location.hash === '#/models' || location.hash.startsWith('#/models?')) this.fetchAndRenderModels();
    } catch (err) {
      this.toast('Sorting failed: ' + err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  async cancelFolderImport() {
    try {
      await API.cancelFolderImport();
      this.toast('Stopping the import after the current model.');
    } catch (err) { this.toast(err.message, 'error'); }
  },

  monitorFolderImport() {
    if (this.folderImportTimer) return;
    const render = (st) => {
      const prog = document.getElementById('folder-import-progress');
      const start = document.getElementById('folder-import-start');
      const stop = document.getElementById('folder-import-cancel');
      const input = document.getElementById('folder-import-path');
      if (prog) {
        const cur = st.current ? ` - ${UI.esc(st.current)}` : '';
        prog.innerHTML = st.running
          ? `Importing: ${UI.countOf(st.foldersScanned, 'folder')} scanned, ${st.imported || 0} imported, ${st.duplicates || 0} already in the library, ${st.skipped || 0} skipped${cur}`
          : '';
      }
      if (start) start.disabled = !!st.running;
      if (input) input.disabled = !!st.running;
      if (stop) stop.style.display = st.running ? '' : 'none';
      const sortBtn = document.getElementById('sort-unsorted-btn');
      if (sortBtn) sortBtn.disabled = !!st.running;
    };
    const poll = async () => {
      try {
        const st = await API.getFolderImportStatus();
        render(st);
        if (!st.running) {
          clearInterval(this.folderImportTimer);
          this.folderImportTimer = null;
          if (st.error) {
            this.toast('Import stopped: ' + st.error, 'error');
          } else {
            this.toast(`Import finished: ${st.imported || 0} imported, ${st.duplicates || 0} already in the library${st.filesAdded ? ` (${st.filesAdded} new files added to them)` : ''}, ${st.skipped || 0} skipped, ${st.failed || 0} failed.`, st.failed ? 'error' : 'success');
          }
          if (document.getElementById('folder-import-form')) {
            this.openModal('Import from a Folder or USB Drive', UI.folderImportForm(st, this.sortingRules));
          }
          await this.loadCache();
          if (location.hash === '#/models' || location.hash.startsWith('#/models?')) {
            this.fetchAndRenderModels();
          }
        }
      } catch (e) {
        console.warn('Could not poll import status:', e);
      }
    };
    this.folderImportTimer = setInterval(poll, 1500);
    poll();
  },

  // gltfFilesJson: the JSON list of a .gltf's own files ({ name, url }), if any.
  previewFileModal(url, name, fileType = null, gltfFilesJson = '') {
    if (typeof Viewer === 'undefined') return;
    const modalHtml = `
      <div class="modal-overlay active" id="preview-file-overlay" style="z-index:9999;background:color-mix(in srgb, var(--shade) 85%, transparent)">
        <div class="modal" style="width:96vw;max-width:1400px;height:92vh;max-height:92vh;display:flex;flex-direction:column;overflow:hidden">
          <div class="modal-header" style="padding:16px 24px">
            <h5 class="modal-title" style="margin:0">${UI.esc(name)}</h5>
            <button type="button" class="modal-close" onclick="App.closePreviewFileModal(event)">✕</button>
          </div>
          <div class="modal-body" style="flex:1;padding:0;overflow:hidden;position:relative">
            <div id="full-preview-viewer" style="width:100%;height:100%">
              <div style="display:flex;align-items:center;justify-content:center;height:100%;color:var(--text-muted)">Loading 3D Viewer...</div>
            </div>
          </div>
        </div>
      </div>
    `;
    const container = document.createElement('div');
    container.id = 'preview-modal-container';
    container.innerHTML = modalHtml;
    document.body.appendChild(container);

    const overlay = container.querySelector('#preview-file-overlay');
    let overlayDown = false;
    if (overlay) {
      overlay.addEventListener('mousedown', (e) => {
        overlayDown = (e.target === overlay);
      });
      overlay.addEventListener('mouseup', (e) => {
        if (overlayDown && e.target === overlay) {
          this.closePreviewFileModal();
        }
        overlayDown = false;
      });
    }
    
    this.previewKeyHandler = (e) => { if (e.key === 'Escape') this.closePreviewFileModal(); };
    document.addEventListener('keydown', this.previewKeyHandler);
    
    const resolvedType = fileType || Viewer.typeFromUrl(name);
    let gltfFiles = [];
    try { gltfFiles = JSON.parse(gltfFilesJson || '[]'); } catch (e) { gltfFiles = []; }

    setTimeout(() => {
      Viewer.create('full-preview-viewer', url, resolvedType, { gltfFiles });
    }, 100);
  },

  closePreviewFileModal(e) {
    if (e && e.stopPropagation) e.stopPropagation();
    const el = document.getElementById('preview-modal-container');
    // Only the full screen preview's own viewer stops; the one in the file dialog under it keeps going (#178).
    if (typeof Viewer !== 'undefined') Viewer.releaseIn(el);
    if (el) el.remove();
    if (this.previewKeyHandler) {
      document.removeEventListener('keydown', this.previewKeyHandler);
      this.previewKeyHandler = null;
    }
  },

  previewStl(modelId, url, fileType = null) {
    if (typeof Viewer === 'undefined') return;
    Viewer.cleanup();
    const container = document.getElementById(`stl-viewer-${modelId}`);
    if (container) {
      if (container.nextElementSibling) {
        container.nextElementSibling.style.visibility = 'visible';
      }
      container.innerHTML = '<div style="display:flex;align-items:center;justify-content:center;height:100%;color:var(--text-muted)">Loading...</div>';
      container.dataset.stlUrl = url;
      // A 3D file of the open model is shown like on page load: with its part
      // list, .mtl colors, saved up axis and Upright button.
      const model = this.detailModel && this.detailModel.id === modelId ? this.detailModel : null;
      const file = model && (model.files || []).find(f => UI.isModelType(f.file_type) && (f.url || '/uploads/' + f.filename) === url);
      setTimeout(() => {
        if (file) {
          Viewer.create(`stl-viewer-${modelId}`, `${url}`, file.file_type, this.detailViewerMeta(model, file));
        } else {
          Viewer.create(`stl-viewer-${modelId}`, url, fileType);
        }
      }, 50);
    }
  },

  async renderSettings(initialTab = 'categories') {
    const isAdmin = this.can('manageTaxonomy');

    // The Settings menu, in groups. Each tab shows only for an account whose role has
    // the permission that tab is for (UI.SETTINGS_TAB_PERMISSIONS); About is for everyone.
    // On a wide screen the groups are a menu beside the tab; on a phone they are one
    // dropdown above it, so the tab shows without scrolling past the whole menu.
    const settingsIcons = {
      categories: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>',
      tags: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>',
      materials: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>',
      ui: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="21" x2="9" y2="9"/></svg>',
      printers: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>',
      ai: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z"/></svg>',
      modelSites: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>',
      mcp: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/></svg>',
      smtp: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>',
      system: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
      backup: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/></svg>',
      maintenance: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>',
      users: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
      security: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
      about: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>'
    };
    const settingsGroups = UI.settingsGroupsFor();
    const navMenu = settingsGroups.map(g => `
          <div class="settings-nav-group">
            <div class="settings-nav-group-title">${UI.esc(g.title)}</div>
            ${g.tabs.map(([tab, label]) => `
            <button class="settings-nav-btn" data-tab="${tab}">
              ${settingsIcons[tab]}
              <span>${UI.esc(label)}</span>
            </button>`).join('')}
          </div>`).join('');
    const navOptions = settingsGroups.map(g => `
            <optgroup label="${UI.escapeHtml(g.title)}">
              ${g.tabs.map(([tab, label]) => `<option value="${tab}">${UI.esc(label)}</option>`).join('')}
            </optgroup>`).join('');

    this.el.innerHTML = `
      <div class="page-header" style="margin-bottom:20px">
        <div>
          <h1 class="page-title">Settings</h1>
          <p class="page-subtitle">Configure and personalize your LayerLoft instance</p>
        </div>
      </div>

      <div class="settings-layout">
        <aside class="settings-nav-sidebar">${navMenu}
        </aside>

        <!-- On a phone: the same menu as one dropdown -->
        <div class="settings-nav-compact">
          <label class="form-label" for="settings-nav-select">Settings section</label>
          <select id="settings-nav-select" class="form-select">${navOptions}
          </select>
        </div>

        <!-- Right Content Area -->
        <main id="settings-content" style="min-width:0"></main>
      </div>`;

    const settingsContent = this.el.querySelector('#settings-content');
    // The menu stays in view and scrolls on its own. Its height leaves room for what
    // sits above it at the top of the page, so the whole menu is on screen there too.
    const navSidebar = this.el.querySelector('.settings-nav-sidebar');
    const navLayout = this.el.querySelector('.settings-layout');
    if (navSidebar && navLayout) {
      const above = Math.max(80, Math.round(navLayout.getBoundingClientRect().top + window.scrollY));
      navSidebar.style.maxHeight = `calc(100vh - ${above + 16}px)`;
    }
    const navBtns = this.el.querySelectorAll('.settings-nav-btn');
    const navSelect = this.el.querySelector('#settings-nav-select');
    let shownTab = null;

    // Each tab draws into its own box. Opening another tab replaces the box, so a
    // tab that finishes loading late draws into a box that is no longer on the page
    // and can't cover the tab picked after it.
    const switchTab = async (tab, { fromUser = false } = {}) => {
      // Unsaved changes on User Interface, System or Security ask before they're lost.
      if (fromUser && !this.confirmLeaveSettingsForm()) {
        navBtns.forEach(btn => btn.classList.toggle('active', btn.dataset.tab === shownTab));
        if (navSelect && shownTab) navSelect.value = shownTab;
        return;
      }
      this.settingsForm = null;
      // Drawing the open tab again, after a change on it, keeps the page where it was.
      const keepScroll = tab === shownTab ? window.scrollY : null;
      shownTab = tab;
      navBtns.forEach(btn => {
        btn.classList.toggle('active', btn.dataset.tab === tab);
      });
      // The menu scrolls on its own, so bring the open tab's button into it.
      const activeBtn = this.el.querySelector(`.settings-nav-btn[data-tab="${tab}"]`);
      const sidebar = activeBtn && activeBtn.closest('.settings-nav-sidebar');
      if (sidebar && sidebar.scrollHeight > sidebar.clientHeight) {
        const btnTop = activeBtn.getBoundingClientRect().top - sidebar.getBoundingClientRect().top + sidebar.scrollTop;
        const shown = sidebar.clientHeight;
        if (btnTop < sidebar.scrollTop) sidebar.scrollTop = Math.max(0, btnTop - 40);
        else if (btnTop + activeBtn.offsetHeight > sidebar.scrollTop + shown) {
          sidebar.scrollTop = btnTop + activeBtn.offsetHeight - shown + 16;
        }
      }
      if (navSelect && navSelect.value !== tab) navSelect.value = tab;
      // The address names the open tab, so a reload or Back opens it again.
      if (location.hash.startsWith('#/settings') && location.hash !== `#/settings?tab=${tab}`) {
        history.replaceState(null, '', `#/settings?tab=${tab}`);
      }
      const content = document.createElement('div');
      // While it loads, the box keeps the old tab's height, so the page doesn't
      // shrink and lose its place.
      content.style.minHeight = `${Math.max(settingsContent.offsetHeight, window.innerHeight)}px`;
      settingsContent.replaceChildren(content);
      content.innerHTML = '<div class="skeleton" style="height:320px;width:100%;border-radius:10px"></div>';
      // A tab picked from the menu or a button on another tab opens at its top.
      if (fromUser && keepScroll === null) this.scrollSettingsIntoView(settingsContent);

      try {
        if (tab === 'categories' || tab === 'tags' || tab === 'materials') {
          const items = await this.fetchTaxonomy(tab);
          content.innerHTML = UI.taxonomyTab(tab, items, { isAdmin });
        } else if (tab === 'printers') {
          const config = await API.getSystemSettings();
          let printers = [];
          try { if (config.printers) printers = JSON.parse(config.printers) || []; } catch(e){}
          if (!Array.isArray(printers)) printers = [];
          const enabled = !(config.enable_printers === 'false' || config.enable_printers === false);
          content.innerHTML = UI.printersSettingsTab(printers, { enabled, isConnected: id => this.printerConnected(id) });
        } else if (tab === 'security') {
          const config = await API.getSystemSettings();
          this.cachedSystemSettings = config;
          content.innerHTML = `
            <div class="glass-panel">
              <div class="panel-header"><div class="panel-title"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:6px"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>Security & Access Control</div></div>
              <div class="panel-body">${UI.securitySettingsForm(config)}</div>
            </div>`;
          this.watchSettingsForm(content.querySelector('form[data-settings-form]'));
          setTimeout(() => App.loadBlockedIps(), 50);
        } else if (tab === 'maintenance') {
          // Maintenance & Duplicates needs "Organize the library"; the logs, "Read the logs".
          const canMaintain = this.can('organizeLibrary');
          const canReadLogs = this.can('viewLogs');
          const logs = canReadLogs ? await API.getSystemLogs() : [];
          content.innerHTML = `
            ${canMaintain ? `<div class="glass-panel" style="margin-bottom:24px">
              <div class="panel-header"><div class="panel-title"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:6px"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>Maintenance & Duplicates</div></div>
              <div class="panel-body">${UI.maintenanceSettingsForm()}</div>
            </div>` : ''}
            ${canReadLogs ? `<div class="glass-panel">
              <div class="panel-header">
                <div class="panel-title">System Event Logs</div>
                <button class="btn btn-ghost btn-xs" onclick="App.handleClearLogs()" style="color:var(--error)">Clear Logs</button>
              </div>
              <div class="panel-body no-pad">
                <div id="system-logs-list" style="max-height:400px;overflow-y:auto;font-family:monospace;font-size:.75rem">
                  ${logs.length ? logs.map(l => `
                    <div style="padding:8px 16px;border-bottom:1px solid var(--border);display:flex;gap:12px;${l.level === 'warning' ? 'background:color-mix(in srgb, var(--warning) 5%, transparent);' : ''}">
                      <span style="color:var(--text-muted);white-space:nowrap">${new Date(l.created_at).toLocaleString()}</span>
                      <span style="color:var(--accent-${l.level === 'warning' ? 'pink' : 'cyan'});font-weight:700;width:60px">[${UI.esc(String(l.level).toUpperCase())}]</span>
                      <span style="color:var(--text-secondary)">${UI.esc(l.message)}</span>
                    </div>
                  `).join('') : '<div style="padding:20px;text-align:center;color:var(--text-muted)">No logs available</div>'}
                </div>
              </div>
            </div>` : ''}`;
        } else if (tab === 'smtp') {
          const config = await API.getSMTPSettings();
          content.innerHTML = `
            <div class="glass-panel">
              <div class="panel-header"><div class="panel-title">SMTP Mail Configuration</div></div>
              <div class="panel-body">${UI.smtpSettingsForm(config)}</div>
            </div>`;
        } else if (tab === 'ui') {
          const config = await API.getSystemSettings();
          this.cachedSystemSettings = config;
          content.innerHTML = `
            <div class="glass-panel">
              <div class="panel-header"><div class="panel-title"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:6px"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="21" x2="9" y2="9"/></svg>User Interface & Display</div></div>
              <div class="panel-body">${UI.uiSettingsForm(config)}</div>
            </div>`;
          this.watchSettingsForm(content.querySelector('form[data-settings-form]'));
        } else if (tab === 'system') {
          const config = await API.getSystemSettings();
          this.cachedSystemSettings = config;
          content.innerHTML = `
            <div class="glass-panel">
              <div class="panel-header"><div class="panel-title"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:6px"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>System & Storage</div></div>
              <div class="panel-body">${UI.systemSettingsForm(config)}</div>
            </div>`;
          this.watchSettingsForm(content.querySelector('form[data-settings-form]'));
          API.getStorageInfo()
            .then(info => { const el = document.getElementById('system-storage-info'); if (el) el.innerHTML = UI.storageInfo(info); })
            .catch(err => { const el = document.getElementById('system-storage-info'); if (el) el.innerHTML = UI.storageInfo({ error: err.message || 'unknown error' }); });
          this.refreshLibraryCheck();
        } else if (tab === 'backup') {
          await App.renderBackupSettingsTab(content);
        } else if (tab === 'ai') {
          await App.renderAiSettingsTab(content);
        } else if (tab === 'mcp') {
          content.innerHTML = `
            <div class="glass-panel">
              <div class="panel-header"><div class="panel-title"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:6px"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/></svg>Model Context Protocol (MCP) Server</div></div>
              <div class="panel-body">${UI.mcpSettingsForm()}</div>
            </div>`;
        } else if (tab === 'users') {
          const users = await API.getUsers();
          this.cache.users = users;
          await this.loadRoles();
          content.innerHTML = UI.usersTab(users, { meId: this.currentUser?.id, rolesInfo: this.rolesInfo });
        } else if (tab === 'modelSites') {
          // Add from link (#65), in public/js/model-links.js.
          await window.ModelLinks.renderSettings(content);
        } else if (tab === 'about') {
          // The update check at start-up gives the version from package.json; the public
          // config has it too, for when that check failed.
          content.innerHTML = UI.aboutSection(this.versionInfo || { currentVersion: (this.publicConfig && this.publicConfig.version) || '' });
        }
      } catch (e) {
        console.error(e);
        // A tab that can't load says so and offers to try again, instead of staying
        // on the loading box (#158).
        if (content.isConnected) {
          content.innerHTML = UI.settingsTabError(e);
          const retry = content.querySelector('[data-retry-tab]');
          if (retry) retry.addEventListener('click', () => switchTab(tab));
        }
      }
      content.style.minHeight = '';
      if (keepScroll !== null && content.isConnected) window.scrollTo(0, keepScroll);
    };

    navBtns.forEach(btn => btn.addEventListener('click', () => switchTab(btn.dataset.tab, { fromUser: true })));
    if (navSelect) navSelect.addEventListener('change', () => switchTab(navSelect.value, { fromUser: true }));
    // A tab this account may not open (from an old link) opens Categories instead.
    await switchTab(UI.canOpenSettingsTab(initialTab) ? initialTab : 'categories');
  },

  // ─── Actions ──────────────────────────────────────────────────────────
  async showCreateModel() {
    // Only logged-in users can create models. A guest gets the login dialog,
    // and the New Model dialog opens once they are logged in.
    if (!this.currentUser) {
      this.showLogin('Log in to create a model.', () => this.showCreateModel());
      return;
    }
    await this.loadCache();
    this.pendingFiles = [];
    this.draftPictureUid = null;
    this.draftUndo = null;
    let formHtml = UI.modelForm(null, this.cache.categories, this.cache.tags);
    
    // New models go into LayerLoft's own store. Made from a category folder in the
    // Folders view, they get that category.
    if (this.libraryViewMode === 'folder' && this.currentBrowsePath && this.currentBrowsePath.startsWith('@store/')) {
      const folderOptionsHtml = `<input type="hidden" name="parent_folder" value="${UI.esc(this.currentBrowsePath)}">`;
      formHtml = formHtml.replace('<div class="form-actions">', folderOptionsHtml + '<div class="form-actions">');
    }
    
    this.openModal('New Model', formHtml);
    // The Suggest with AI button shows when an AI provider is turned on.
    this.updateDraftBox();
    // Add from link (#65), in public/js/model-links.js.
    if (window.ModelLinks) window.ModelLinks.addToNewModelDialog();
    // Put the cursor in the name box, unless the user (or a test) is already typing
    // in another box of the dialog: moving the cursor then made Enter in the tag box
    // send the whole form.
    setTimeout(() => {
      const nameInput = document.getElementById('model-name-input');
      const active = document.activeElement;
      const typingElsewhere = active && active !== nameInput && active.closest('#modal-overlay') && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName);
      if (nameInput && !typingElsewhere) nameInput.focus();
    }, 100);
  },



  handleCreateFileSelect(e) {
    const files = Array.from(e.target.files);
    this.addPendingFiles(files);
  },

  handleCreateFileDrop(e) {
    const files = Array.from(e.dataTransfer.files);
    this.addPendingFiles(files);
  },

  switchFilesTab(e, tab) {
    const container = e.target.closest('.glass-panel');
    const tabEl = e.currentTarget || e.target.closest('div[onclick]');
    const tabs = container.querySelectorAll('.panel-header div[onclick]');
    tabs.forEach(t => {
      t.style.borderBottomColor = 'transparent';
      t.style.color = 'var(--text-muted)';
    });
    if (tabEl) {
      tabEl.style.borderBottomColor = 'var(--accent-cyan)';
      tabEl.style.color = 'var(--text-primary)';
    }
    
    container.querySelector('#tab-content-files').style.display = tab === 'files' ? 'block' : 'none';
    const docsContent = container.querySelector('#tab-content-docs');
    if(docsContent) docsContent.style.display = tab === 'docs' ? 'block' : 'none';
  },

  // Each picked file has a small picture made in the browser (FilePreview), kept here by file.
  pendingMeta: new WeakMap(),
  pendingUid: 0,
  pendingRenderQueue: Promise.resolve(),

  addPendingFiles(files) {
    const MAX_SIZE = 500 * 1024 * 1024; // 500MB
    const validFiles = [];
    for (const f of files) {
      if (f.size > MAX_SIZE) {
        this.toast(`File "${f.name}" exceeds the 500MB size limit.`, 'error');
      } else {
        validFiles.push(f);
      }
    }
    if (validFiles.length) {
      this.pendingFiles.push(...validFiles);
      for (const f of validFiles) {
        const kind = typeof FilePreview !== 'undefined' ? FilePreview.kind(f) : null;
        const box = document.createElement('div');
        box.style.cssText = 'width:100%;height:100%';
        this.pendingMeta.set(f, { uid: ++this.pendingUid, kind, state: kind ? 'loading' : 'none', dataUrl: null, box });
      }
      this.renderPendingFiles();
      for (const f of validFiles) this.startPendingPreview(f);
      this.updateDraftBox();
    }
  },

  /** Makes the small picture of a picked file. Drawn pictures wait their turn, one at a time. */
  startPendingPreview(file) {
    const meta = this.pendingMeta.get(file);
    if (!meta || meta.state !== 'loading') return;
    const run = async () => {
      const dataUrl = await FilePreview.make(file, meta.box);
      meta.dataUrl = dataUrl;
      meta.state = dataUrl ? 'ready' : 'none';
      if (dataUrl && !this.draftPictureUid) this.draftPictureUid = meta.uid;
      this.paintPendingThumb(file);
      this.updateDraftBox();
    };
    if (meta.kind === 'render') {
      this.pendingRenderQueue = this.pendingRenderQueue.then(run, run);
    } else {
      run();
    }
  },

  /** Shows one file's picture (or its type, when it has none) in the list. */
  paintPendingThumb(file) {
    const meta = this.pendingMeta.get(file);
    const el = meta && document.getElementById(`pf-thumb-${meta.uid}`);
    if (!el) return;
    el.classList.toggle('loading', meta.state === 'loading');
    el.classList.toggle('has-picture', Boolean(meta.dataUrl));
    el.classList.toggle('selected', Boolean(meta.dataUrl) && this.draftPictureUid === meta.uid);
    if (meta.dataUrl) {
      el.innerHTML = `<img src="${meta.dataUrl}" alt="">`;
      el.title = 'Click to use this picture for AI suggestions';
    } else if (meta.state === 'none') {
      el.textContent = (file.name.split('.').pop() || '?').slice(0, 5).toUpperCase();
      el.title = 'No picture for this kind of file';
    } else if (!el.contains(meta.box)) {
      el.appendChild(meta.box);
    }
  },

  removePendingFile(index) {
    const [gone] = this.pendingFiles.splice(index, 1);
    const meta = gone && this.pendingMeta.get(gone);
    if (meta && this.draftPictureUid === meta.uid) this.draftPictureUid = null;
    this.renderPendingFiles();
    this.updateDraftBox();
  },

  renderPendingFiles() {
    const list = document.getElementById('create-file-list');
    if (!list) return;
    if (!this.pendingFiles.length) { list.style.display = 'none'; list.innerHTML = ''; return; }
    list.style.display = 'block';
    // The first file that has a picture is the one the AI looks at, until another is chosen.
    if (!this.pendingFiles.some(f => { const m = this.pendingMeta.get(f); return m && m.uid === this.draftPictureUid && m.dataUrl; })) {
      const first = this.pendingFiles.map(f => this.pendingMeta.get(f)).find(m => m && m.dataUrl);
      this.draftPictureUid = first ? first.uid : null;
    }
    list.innerHTML = this.pendingFiles.map((f, i) => {
      const meta = this.pendingMeta.get(f) || { uid: 0 };
      return `<div class="upload-file-item">
        <div class="pf-thumb" id="pf-thumb-${meta.uid}" onclick="App.pickDraftPicture(${meta.uid})"></div>
        <span class="badge badge-${UI.esc(f.name.split('.').pop().toLowerCase())}">${UI.esc(f.name.split('.').pop().toUpperCase())}</span>
        <span class="pf-name">${UI.esc(f.name)}</span>
        <span style="color:var(--text-muted);font-size:.7rem">${UI.formatSize(f.size)}</span>
        <button class="remove-file" onclick="event.preventDefault();App.removePendingFile(${i})">×</button>
      </div>`;
    }).join('');
    for (const f of this.pendingFiles) this.paintPendingThumb(f);
  },

  addInlineTag() {
    const input = document.getElementById('new-tag-input');
    const container = document.getElementById('model-tags-container');
    if (!input || !container) return;
    const val = input.value.trim();
    if (!val) return;
    this.addTagPill(val);
    input.value = '';
    input.focus();
  },

  /** Adds a tag that does not exist yet to the tag list of the form, ticked. Returns its label. */
  addTagPill(val) {
    const container = document.getElementById('model-tags-container');
    if (!container) return null;
    const label = document.createElement('label');
    label.className = 'tag-pill-checkbox';
    // Use a prefix to identify it as a new tag string rather than an ID
    const safeVal = UI.esc(val);
    label.innerHTML = `
      <input type="checkbox" name="tags" value="NEW:${safeVal}" checked> 
      <span class="tag-pill new">${safeVal}</span>`;
    container.appendChild(label);
    return label;
  },

  addCustomMetaField() {
    const container = document.getElementById('custom-meta-container');
    if (!container) return;
    container.insertAdjacentHTML('beforeend', UI.customMetaRow());
    const inputs = container.querySelectorAll('input[name="meta_keys[]"]');
    if (inputs.length) inputs[inputs.length - 1].focus();
  },

  async showEditModel(id) {
    try {
      const [model] = await Promise.all([API.getModel(id), this.loadCache()]);
      this.openModal('Edit Model', UI.modelForm(model, this.cache.categories, this.cache.tags));
    } catch (e) { this.toast('Failed to load model', 'error'); }
  },

  async handleModelSubmit(e, id) {
    e.preventDefault();
    const form = new FormData(e.target);
    const tags = Array.from(e.target.querySelectorAll('input[name="tags"]:checked')).map(c => {
      if (c.value.startsWith('NEW:')) return c.value.substring(4);
      return parseInt(c.value);
    });
    
    const metaKeys = form.getAll('meta_keys[]');
    const metaValues = form.getAll('meta_values[]');
    const customMeta = {};
    for (let i = 0; i < metaKeys.length; i++) {
      if (metaKeys[i].trim()) customMeta[metaKeys[i].trim()] = metaValues[i].trim();
    }
    
    const data = {
      name: form.get('name'),
      description: form.get('description'),
      print_tips: form.get('print_tips'),
      source_url: form.get('source_url'),
      creator: form.get('creator') || '',
      license: form.get('license') || '',
      category_id: form.get('category_id') || null,
      custom_meta: customMeta,
      tags,
    };
    
    if (form.has('parent_folder')) {
      data.parent_folder = form.get('parent_folder');
    }
    if (form.has('create_subfolder')) {
      data.create_subfolder = form.get('create_subfolder') === 'true';
    }

    try {
      if (id) {
        await API.updateModel(id, data);
        this.toast('Model updated');
        this.closeModal();
        this.renderModelDetail(id);
      } else {
        const model = await API.createModel(data);
        // Upload pending files if any
        if (this.pendingFiles.length > 0) {
          const submitBtn = document.getElementById('model-submit-btn');
          if (submitBtn) { submitBtn.disabled = true; submitBtn.innerText = 'Uploading files...'; }
          const progress = document.getElementById('create-upload-progress');
          try {
            const uploadOpts = {
              parent_folder: data.parent_folder,
              create_subfolder: data.create_subfolder
            };
            const result = await API.uploadFiles(model.id, this.pendingFiles, uploadOpts, (p) => {
              if (progress) progress.innerHTML = UI.uploadProgressBox(p);
            });
            if (result && result.duplicate) {
              // The same model is already in the library: the files went to it instead.
              this.toast(result.message || 'This model is already in your library');
              this.pendingFiles = [];
              this.closeModal();
              await this.loadCache();
              this.navigate(`/models/${result.model_id}`);
              return;
            }
            this.toast(`Model created with ${this.pendingFiles.length} file(s)`);
          } catch (ue) {
            this.toast('Model created but file upload failed: ' + ue.message, 'error');
          }
          this.pendingFiles = [];
        } else {
          this.toast('Model created');
        }
        this.closeModal();
        // Sorting may have put the new model in a category that didn't exist yet.
        await this.loadCache();
        this.navigate(`/models/${model.id}`);
      }
    } catch (e) {
      if (e.status === 401) {
        // Logged out meanwhile (or the login expired). The form stays as it is.
        this.toast(id ? "You're not logged in anymore. Log in again to save this model." : "You're not logged in anymore. Log in again to create this model.", 'error');
        return;
      }
      if (e.suggested_names?.length || e.suggested_name || (e.message && e.message.includes('already exists'))) {
        const banner = document.getElementById('duplicate-warning-banner');
        const warnText = document.getElementById('duplicate-warning-text');
        const container = document.getElementById('duplicate-suggestions-container');
        if (banner) {
          banner.style.display = 'block';
          if (warnText) warnText.textContent = e.message || 'A model with this name already exists.';
          const suggestions = e.suggested_names && e.suggested_names.length ? e.suggested_names : (e.suggested_name ? [e.suggested_name] : []);
          this.pendingSuggestedName = suggestions[0] || null;
          if (container) {
            container.innerHTML = suggestions.map(s => `
              <button type="button" class="btn btn-secondary btn-xs" onclick="App.applySuggestedName(${UI.jsArg(s)})" style="background:var(--bg-input);border:1px solid var(--border-hover);color:var(--text-primary);padding:4px 10px;font-size:0.75rem;border-radius:6px;display:inline-flex;align-items:center;gap:4px">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg> ${UI.esc(s)}
              </button>
            `).join('');
          }
          return;
        }
      }
      this.toast(e.message, 'error');
    }
  },

  applySuggestedName(chosenName = null) {
    const nameToUse = chosenName || this.pendingSuggestedName;
    if (nameToUse) {
      const input = document.getElementById('model-name-input');
      if (input) input.value = nameToUse;
      const banner = document.getElementById('duplicate-warning-banner');
      if (banner) banner.style.display = 'none';
    }
  },

  async quickPreviewModel(modelId, event) {
    if (event && event.stopPropagation) event.stopPropagation();
    try {
      const model = await API.getModel(modelId);
      const files = model.files || [];
      const stlFile = files.find(f => f.file_type === 'stl' || f.file_type === '3mf' || f.file_type === 'gcode') ||
        ['obj', 'amf', 'gltf', 'ply'].map(t => files.find(f => f.file_type === t)).find(Boolean);
      if (stlFile) {
        const fileUrl = stlFile.url || `/uploads/${stlFile.filename}`;
        this.openBrowseFileModal(encodeURIComponent(JSON.stringify({
          name: stlFile.original_name || stlFile.filename,
          type: stlFile.file_type,
          url: fileUrl,
          gltfFiles: stlFile.gltf_files || [],
          size: stlFile.file_size
        })));
      } else if (model.thumbnail_url) {
        this.openModal(model.name, `<div style="display:flex;justify-content:center;align-items:center;background:var(--bg-primary);height:400px"><img src="${UI.esc(model.thumbnail_url)}" style="max-width:100%;max-height:100%;object-fit:contain"></div>`);
      } else {
        this.navigate(`/models/${modelId}`);
      }
    } catch (e) {
      this.navigate(`/models/${modelId}`);
    }
  },

  confirmDeleteModel(id, name) {
    if (!UI.canDeleteSomeModels()) {
      return this.toast('Your role can\'t delete models', 'error');
    }
    const modelName = name || this.currentModel?.name || '';
    this.openModal('Delete Model', UI.deleteModelForm(id, modelName));
  },

  async handleDeleteModel(e, id) {
    e.preventDefault();
    const form = new FormData(e.target);
    const deleteDisk = form.get('delete_disk') === 'on';
    try {
      await API.deleteModel(id, deleteDisk);
      this.toast('Model deleted');
      this.closeModal();
      this.navigate('/models');
    } catch (err) { this.toast(err.message, 'error'); }
  },

  copyToClipboard(text, message = 'Copied') {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(() => this.toast(message));
    } else {
      const textArea = document.createElement("textarea");
      textArea.value = text;
      textArea.style.position = "fixed";
      textArea.style.left = "-9999px";
      textArea.style.top = "0";
      document.body.appendChild(textArea);
      textArea.focus();
      textArea.select();
      try {
        document.execCommand('copy');
        this.toast(message);
      } catch (err) {
        console.error('Fallback copy failed', err);
        this.toast('Failed to copy', 'error');
      }
      document.body.removeChild(textArea);
    }
  },

  // ── Files ──
  showUploadFiles(modelId) {
    this.openModal('Upload Files', UI.uploadForm(modelId));
  },

  async handleFileSelect(e, modelId) {
    const files = Array.from(e.target.files);
    if (!files.length) return;
    await this.uploadFilesAction(modelId, files);
  },

  async handleFileDrop(e, modelId) {
    const files = Array.from(e.dataTransfer.files);
    if (!files.length) return;
    await this.uploadFilesAction(modelId, files);
  },

  async uploadFilesAction(modelId, files) {
    const MAX_SIZE = 500 * 1024 * 1024; // 500MB
    const tooLarge = files.find(f => f.size > MAX_SIZE);
    if (tooLarge) {
      this.toast(`File "${tooLarge.name}" exceeds the 500MB size limit.`, 'error');
      return;
    }
    const progress = document.getElementById('upload-progress');
    const totalSize = files.reduce((acc, f) => acc + f.size, 0);
    if (progress) progress.innerHTML = UI.uploadProgressBox({ percent: 0, loaded: 0, total: totalSize, speed: 0, etaSec: 0 });
    
    try {
      const result = await API.uploadFiles(modelId, files, {}, (p) => {
        if (progress) progress.innerHTML = UI.uploadProgressBox(p);
      });
      if (result && result.duplicate) {
        this.toast(result.message || 'This model is already in your library');
        this.closeModal();
        this.navigate(`/models/${result.model_id}`);
        return;
      }
      this.toast(`${files.length} file(s) uploaded`);
      this.closeModal();
      this.loadCache();
      this.renderModelDetail(modelId);
    } catch (e) {
      this.toast(e.message, 'error');
      if (progress) progress.innerHTML = `<div style="color:var(--error);font-size:.875rem;margin-top:8px;display:flex;align-items:center;gap:6px"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>${UI.esc(e.message)}</div>`;
    }
  },

  confirmDeleteFile(fileId, filename, modelId) {
    if (!UI.canEditSomeModels()) {
      return this.toast('Your role can\'t change models', 'error');
    }
    this.openModal('Delete File', UI.deleteFileForm(fileId, filename, modelId));
  },

  async handleDeleteFile(e, fileId, modelId) {
    e.preventDefault();
    const form = new FormData(e.target);
    const deleteDisk = form.get('delete_disk') === 'on';
    try {
      await API.deleteFile(fileId, deleteDisk);
      this.toast('File deleted');
      this.closeModal();
      this.renderModelDetail(modelId);
    } catch (err) { this.toast(err.message, 'error'); }
  },

  async sendToPrinter(fileId) {
    try {
      const config = await API.getSystemSettings();
      let printers = [];
      try { if (config.printers) printers = JSON.parse(config.printers) || []; } catch(e){}
      // A printer without a Moonraker address can't be sent files (issue #58).
      printers = printers.filter(p => p && p.url);
      
      if (printers.length === 0) {
        return this.toast('No printers with a Moonraker URL. Add one in Settings > 3D Printers.', 'error');
      }
      
      this.openModal('Send to Moonraker', UI.sendToPrinterForm(fileId, printers));
    } catch(err) {
      this.toast(err.message, 'error');
    }
  },

  async handleSendToPrinter(e, fileId) {
    e.preventDefault();
    const fd = new FormData(e.target);
    const printerId = fd.get('printer_id');
    const startPrint = fd.get('start_print') === 'true';
    const select = e.target.querySelector('select');
    const printerName = select
      ? select.options[select.selectedIndex].text.split(' (')[0]
      : (fd.get('printer_name') || 'the printer');
    try {
      this.toast('Sending to ' + printerName + '...', 'info');
      this.closeModal();
      const res = await API.sendToPrinter(fileId, printerId, startPrint);
      if (res && res.message) this.toast(res.message, 'info');
      else this.toast(res && res.started ? 'Sent to ' + printerName + ' and print started' : 'G-Code sent successfully to ' + printerName);
    } catch (err) { this.toast(err.message, 'error'); }
  },

  // ── Prints ──
  async showLogPrint(modelId) {
    await this.loadCache();
    this.openModal('Log Print', UI.printForm(modelId, this.cache.materials));
  },

  async handlePrintSubmit(e, modelId) {
    e.preventDefault();
    const form = new FormData(e.target);
    try {
      await API.addPrint(modelId, {
        material_id: form.get('material_id') || null,
        successful: e.target.querySelector('[name="successful"]').checked,
        notes: form.get('notes'),
        printed_at: form.get('printed_at'),
      });
      this.toast('Print logged');
      this.closeModal();
      this.renderModelDetail(modelId);
    } catch (e) { this.toast(e.message, 'error'); }
  },

  async deletePrint(printId, modelId) {
    if (!confirm('Delete this print entry?')) return;
    try {
      await API.deletePrint(printId);
      this.toast('Print entry deleted');
      this.renderModelDetail(modelId);
    } catch (e) { this.toast(e.message, 'error'); }
  },

  // ── Settings > Categories, Tags and Materials ──
  fetchTaxonomy(type) {
    if (type === 'categories') return API.getCategories();
    if (type === 'tags') return API.getTags();
    return API.getMaterials();
  },

  /**
   * Draws the list of the open Categories, Tags or Materials tab again, without
   * redrawing the tab, so the page keeps its place and the Add box keeps its focus.
   */
  async refreshTaxonomyTab(type) {
    const items = await this.fetchTaxonomy(type);
    await this.loadCache();
    const panel = document.querySelector(`.taxonomy-panel[data-taxonomy="${type}"]`);
    if (!panel) return items;
    const isAdmin = this.can('manageTaxonomy');
    panel.querySelector('.taxonomy-list-box').innerHTML = UI.taxonomyList(type, items, { isAdmin });
    panel.querySelector('.taxonomy-count').textContent = String(items.length);
    const select = panel.querySelector('#default-material-select');
    if (select) {
      const picked = select.value;
      select.innerHTML = items.map(m => `<option value="${UI.escapeHtml(m.id)}">${UI.esc(m.name)}</option>`).join('');
      if (items.some(m => String(m.id) === picked)) select.value = picked;
    }
    const filter = panel.querySelector('.taxonomy-filter');
    if (filter && filter.value) this.filterTaxonomyList(filter);
    return items;
  },

  /** The Find box on a long Categories, Tags or Materials list. */
  filterTaxonomyList(input) {
    const panel = input.closest('.taxonomy-panel');
    if (!panel) return;
    const q = input.value.trim().toLowerCase();
    let shown = 0;
    panel.querySelectorAll('.taxonomy-item').forEach(row => {
      const match = !q || row.dataset.name.includes(q);
      row.hidden = !match;
      if (match) shown++;
    });
    const none = panel.querySelector('[data-filter-empty]');
    if (none) none.hidden = shown > 0;
  },

  async addSettingsItem(type) {
    const input = document.getElementById(`add-${type}-input`);
    const name = input?.value?.trim();
    const w = UI.TAXONOMY_WORDS[type];
    if (!name) {
      if (input) input.focus();
      return this.toast(`Type a name for the new ${w.one}.`, 'error');
    }
    try {
      const data = { name };
      if (type === 'categories') {
        data.color = document.getElementById(`add-${type}-color`)?.value || '#8b5cf6';
        await API.createCategory(data);
      } else if (type === 'tags') await API.createTag(data);
      else await API.createMaterial(data);
      input.value = '';
      // The color stays chosen for the next one; its picker closes.
      const colorBtn = document.querySelector(`.color-picker-toggle[aria-controls="add-${type}-color-panel"]`);
      if (colorBtn) ColorPicker.togglePanel(colorBtn, false);
      this.toast(`${w.one[0].toUpperCase()}${w.one.slice(1)} "${name}" added`);
      await this.refreshTaxonomyTab(type);
      input.focus();
    } catch (e) {
      this.toast(e.message === 'Already exists' ? `There is already a ${w.one} called "${name}".` : e.message, 'error');
    }
  },

  async editSettingsItem(type, id) {
    try {
      const items = await this.fetchTaxonomy(type);
      const item = items.find(i => Number(i.id) === Number(id));
      const w = UI.TAXONOMY_WORDS[type];
      if (!item) {
        this.toast(`That ${w.one} was deleted.`, 'error');
        return this.refreshTaxonomyTab(type);
      }
      this.openModal(`Edit ${w.one}`, UI.taxonomyForm(type, item));
      setTimeout(() => document.getElementById('taxonomy-name')?.select(), 60);
    } catch (e) { this.toast(e.message, 'error'); }
  },

  async handleSaveSettingsItem(event, type, id) {
    event.preventDefault();
    const form = event.target;
    const w = UI.TAXONOMY_WORDS[type];
    const nameInput = form.elements.namedItem('name');
    const name = nameInput.value.trim();
    if (!name) {
      nameInput.focus();
      return this.toast(`Give the ${w.one} a name.`, 'error');
    }
    const data = { name };
    const colorInput = form.elements.namedItem('color');
    if (type === 'categories' && colorInput) data.color = colorInput.value;
    const button = form.querySelector('button[type="submit"]');
    if (button) button.disabled = true;
    try {
      if (type === 'categories') await API.updateCategory(id, data);
      else if (type === 'tags') await API.updateTag(id, data);
      else await API.updateMaterial(id, data);
      this.initialModalFormSnapshot = null;
      this.closeModal();
      this.toast(`${w.one[0].toUpperCase()}${w.one.slice(1)} saved`);
      await this.refreshTaxonomyTab(type);
    } catch (e) {
      if (button) button.disabled = false;
      this.toast(e.message, 'error');
    }
  },

  async deleteSettingsItem(type, id) {
    const w = UI.TAXONOMY_WORDS[type];
    try {
      const items = await this.fetchTaxonomy(type);
      const item = items.find(i => Number(i.id) === Number(id));
      if (!item) return this.refreshTaxonomyTab(type);
      const n = Number(type === 'materials' ? item.usage_count : item.model_count) || 0;
      if (!confirm(`Delete the ${w.one} "${item.name}"? ${w.deleteNote(n)}`)) return;
      if (type === 'categories') await API.deleteCategory(id);
      else if (type === 'tags') await API.deleteTag(id);
      else await API.deleteMaterial(id);
      this.toast(`${w.one[0].toUpperCase()}${w.one.slice(1)} "${item.name}" deleted`);
      await this.refreshTaxonomyTab(type);
    } catch (e) { this.toast(e.message, 'error'); }
  },

  async handleClearLogs() {
    if (!confirm('Clear all system logs?')) return;
    try {
      await API.clearSystemLogs();
      this.toast('Logs cleared');
      // The logs are on Maintenance & Logs, so stay there and show the empty list (issue #76).
      this.switchSettingsTab('maintenance');
    } catch (e) { this.toast(e.message, 'error'); }
  },

  /**
   * Brings the top of the Settings tab into view when it is above the screen (the
   * page was scrolled down) or below it (on a phone the menu comes first). When it
   * is already in view the page stays where it is.
   */
  scrollSettingsIntoView(el) {
    const bar = document.querySelector('.app-topbar');
    const barBottom = bar ? Math.max(0, bar.getBoundingClientRect().bottom) : 0;
    const top = el.getBoundingClientRect().top;
    if (top >= barBottom && top <= window.innerHeight - 160) return;
    // At the very top of the page the tab shows, under the page title: go there.
    // Otherwise put the tab's top just under the top bar.
    const pageTop = window.scrollY + top;
    window.scrollTo(0, pageTop <= window.innerHeight - 160 ? 0 : pageTop - barBottom - 16);
  },

  async switchSettingsTab(tab) {
    const tabs = document.querySelectorAll('.settings-nav-btn, .settings-tab');
    tabs.forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
    // Trigger the switch logic already defined in renderSettings
    const activeTab = Array.from(tabs).find(t => t.dataset.tab === tab);
    if (activeTab) activeTab.click();
  },

  async testMcpConnection() {
    const statusEl = document.getElementById('mcp-test-status');
    if (statusEl) {
      statusEl.style.display = 'block';
      statusEl.innerHTML = '<div style="padding: 12px 16px; background: color-mix(in srgb, var(--accent-cyan) 8%, transparent); border: 1px solid color-mix(in srgb, var(--accent-cyan) 25%, transparent); border-radius: var(--radius-md); font-size: 0.85rem; color: var(--accent-cyan)">Connecting to MCP server...</div>';
    }
    const startTime = Date.now();
    try {
      await API.pingMcp();
      const latency = Date.now() - startTime;
      const toolsRes = await API.getMcpTools().catch(() => null);
      const toolCount = (toolsRes && toolsRes.result && toolsRes.result.tools && toolsRes.result.tools.length) || 6;
      if (statusEl) {
        statusEl.innerHTML = `
          <div style="padding: 14px 18px; background: color-mix(in srgb, var(--success) 10%, transparent); border: 1px solid color-mix(in srgb, var(--success) 30%, transparent); border-radius: var(--radius-md); display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;">
            <div style="color: var(--success-text); font-weight: 600; font-size: 0.85rem; display: flex; align-items: center; gap: 8px;">
              <span>✓ MCP Server Connection Successful!</span>
              <span style="font-size: 0.75rem; color: var(--text-muted); font-weight: normal;">(Protocol: 2024-11-05 | Latency: ${latency}ms | Tools Available: ${toolCount})</span>
            </div>
            <button type="button" class="btn btn-ghost btn-xs" onclick="document.getElementById('mcp-test-status').style.display='none'">✕ Dismiss</button>
          </div>
        `;
      }
      this.toast('MCP Server is responsive and ready!');
    } catch (err) {
      if (statusEl) {
        statusEl.innerHTML = `
          <div style="padding: 14px 18px; background: color-mix(in srgb, var(--error) 10%, transparent); border: 1px solid color-mix(in srgb, var(--error) 30%, transparent); border-radius: var(--radius-md); color: var(--error-text); font-size: 0.85rem;">
            ✗ MCP Connection Failed: ${UI.esc(err.message || 'Server error')}
          </div>
        `;
      }
      this.toast('MCP connection test failed', 'error');
    }
  },

  async loadBlockedIps() {
    const el = document.getElementById('blocked-ips-list');
    if (!el) return;
    el.innerHTML = '<div style="color:var(--text-muted);font-size:.85rem">Loading blocked IPs...</div>';
    try {
      const ips = await API.getBlockedIps();
      if (!ips || ips.length === 0) {
        el.innerHTML = '<div style="color:var(--text-muted);font-size:.85rem;padding:8px 0">No IP addresses are currently blocked.</div>';
        return;
      }
      el.innerHTML = `
        <table class="table" style="width:100%;font-size:.85rem">
          <thead><tr><th>IP Address</th><th>Failed Attempts</th><th>Blocked At</th><th>Action</th></tr></thead>
          <tbody>
            ${ips.map(item => `
              <tr>
                <td><strong>${UI.esc(item.ip)}</strong></td>
                <td>${item.attempts}</td>
                <td>${UI.formatDate(item.blockedAt)}</td>
                <td><button type="button" class="btn btn-danger btn-xs" onclick="App.unblockIp(${UI.jsArg(item.ip)})">Unblock</button></td>
              </tr>
            `).join('')}
          </tbody>
        </table>`;
    } catch (e) {
      el.innerHTML = `<div style="color:var(--error);font-size:.85rem">${UI.esc(e.message || 'Failed to fetch blocked IPs')}</div>`;
    }
  },

  async unblockIp(ip) {
    try {
      await API.unblockIp(ip);
      this.toast(`Unblocked IP ${ip}`);
      this.loadBlockedIps();
    } catch (e) {
      this.toast(e.message, 'error');
    }
  },

  async scanForDuplicates() {
    const el = document.getElementById('duplicates-results');
    if (!el) return;
    el.innerHTML = '<div style="color:var(--accent-cyan);font-size:.85rem">⏳ Scanning library using SHA-256 hashes... Please wait.</div>';
    try {
      const res = await API.scanDuplicates();
      if (!res.groups || res.groups.length === 0) {
        el.innerHTML = '<div style="color:var(--success);font-size:.85rem;padding:8px 0">✓ Great news! No duplicate 3D model files found in your library.</div>';
        return;
      }
      el.innerHTML = `
        <div style="margin-bottom:10px;font-weight:600;color:var(--error)">Found ${res.duplicatesCount} group(s) of identical files:</div>
        <div style="display:flex;flex-direction:column;gap:12px">
          ${res.groups.map(group => `
            <div style="background:var(--bg-input);padding:12px;border-radius:6px;border:1px solid var(--border)">
              <div style="font-size:0.75rem;color:var(--text-muted);margin-bottom:6px">SHA256: <code>${group.hash.substring(0, 16)}...</code> (${UI.formatSize(group.size)})</div>
              <div style="display:flex;flex-direction:column;gap:4px">
                ${group.files.map(f => `
                  <div style="display:flex;justify-content:space-between;align-items:center;font-size:0.85rem">
                    <span style="display:inline-flex;align-items:center;gap:4px"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg><strong>${UI.esc(f.original_name)}</strong> in model <a href="#/models/${f.model_id}" style="color:var(--accent-cyan)">${UI.esc(f.model_name || 'Model #'+f.model_id)}</a></span>
                    <a href="#/models/${f.model_id}" class="btn btn-ghost btn-xs">View Model</a>
                  </div>
                `).join('')}
              </div>
            </div>
          `).join('')}
        </div>`;
    } catch (e) {
      el.innerHTML = `<div style="color:var(--error);font-size:.85rem">${UI.esc(e.message || 'Failed to scan duplicates')}</div>`;
    }
  }
};

// ── Drag-Safe Overlay Dismiss Handler (PR #51) ──
let overlayMouseDownTarget = null;
const modalOverlayEl = document.getElementById('modal-overlay');

if (modalOverlayEl) {
  modalOverlayEl.addEventListener('mousedown', (e) => {
    overlayMouseDownTarget = e.target;
  });

  modalOverlayEl.addEventListener('mouseup', (e) => {
    if (overlayMouseDownTarget === modalOverlayEl && e.target === modalOverlayEl) {
      App.dismissModal();
    }
    overlayMouseDownTarget = null;
  });

  window.addEventListener('mouseup', () => {
    overlayMouseDownTarget = null;
  });
}

// ── Close modal on Escape & Ctrl+K search shortcut ──
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    const previewContainer = document.getElementById('preview-modal-container');
    if (previewContainer) {
      App.closePreviewFileModal();
    } else if (document.getElementById('modal-overlay')?.classList.contains('active')) {
      App.dismissModal();
    }
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    const searchInput = document.getElementById('search-input');
    if (searchInput) searchInput.focus();
  }
});

// ── Initialize ──
document.addEventListener('DOMContentLoaded', () => App.init());
