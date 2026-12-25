/* ─── UI Components ───────────────────────────────────────────────────── */
const UI = {
  /**
   * What each built-in role may do: a copy of ROLE_PERMISSIONS in server/utils/roles.js,
   * for a page that hasn't heard from the server yet. The server sends the signed-in
   * account's own list (App.currentUser.permissions), and that list wins. A test
   * checks that this copy and the server's table agree.
   */
  ROLE_PERMISSIONS: (() => {
    const all = ['upload', 'editOwnModels', 'deleteOwnModels', 'editAnyModel', 'deleteAnyModel', 'changeModelOwner',
      'createCollections', 'manageAllCollections', 'addOwnPrinters', 'sendToPrinter', 'importFolder', 'organizeLibrary', 'manageTaxonomy',
      'addOwnKeys', 'manageSettings', 'manageBackups', 'viewLogs', 'manageUsers'];
    const uploader = ['upload', 'editOwnModels', 'deleteOwnModels', 'createCollections', 'addOwnPrinters', 'sendToPrinter', 'addOwnKeys'];
    return { owner: all, admin: all, uploader, user: uploader, viewer: ['addOwnPrinters'] };
  })(),

  /** The permissions that a Settings tab is for (SETTINGS_PERMISSIONS on the server). */
  SETTINGS_PERMISSIONS: ['manageTaxonomy', 'manageSettings', 'manageBackups', 'viewLogs', 'manageUsers', 'organizeLibrary'],

  /** The signed-in account's permissions (or `user`'s): the server's list, else the role's. */
  permissionsOf(user = App.currentUser) {
    if (!user) return [];
    if (user.role === 'owner') return this.ROLE_PERMISSIONS.owner;
    if (Array.isArray(user.permissions)) return user.permissions;
    const role = (this.ROLES || []).find(r => r.id === (user.role === 'user' ? 'uploader' : user.role));
    if (role) return role.permissions;
    return this.ROLE_PERMISSIONS[user.role] || [];
  },

  /** The roles from /api/roles (App.loadRoles), or null before they arrive. */
  ROLES: null,

  /** The name people see for a role: an added role's own name, or Owner, Admin, Uploader, Viewer. */
  roleName(role) {
    const id = role === 'user' ? 'uploader' : role;
    const found = (this.ROLES || []).find(r => r.id === id) || [this.OWNER_ROLE, ...this.USER_ROLES].map(([rid, name]) => ({ id: rid, name })).find(r => r.id === id);
    return found ? found.name : String(role || 'Member');
  },

  /** May the signed-in account do it? `permission` is a key such as 'manageSettings'. */
  can(permission, user = App.currentUser) {
    return this.permissionsOf(user).includes(permission);
  },
  canEditSomeModels(user = App.currentUser) { return this.can('editOwnModels', user) || this.can('editAnyModel', user); },
  canDeleteSomeModels(user = App.currentUser) { return this.can('deleteOwnModels', user) || this.can('deleteAnyModel', user); },
  /** Permissions about the account's own things only (PERSONAL_PERMISSIONS on the server). */
  PERSONAL_PERMISSIONS: ['addOwnPrinters', 'addOwnKeys'],
  /** A role with no permissions, or only personal ones (a viewer), only looks at the library. */
  canChangeAnything(user = App.currentUser) { return this.permissionsOf(user).some(p => !this.PERSONAL_PERMISSIONS.includes(p)); },
  canOpenSettings(user = App.currentUser) { return this.SETTINGS_PERMISSIONS.some(p => this.can(p, user)); },

  /**
   * Which permission each Settings tab needs. null: anyone who may open Settings sees
   * it (Categories, Tags and Materials are read-only without "Manage categories, tags
   * and materials"). An array: any one of them.
   */
  SETTINGS_TAB_PERMISSIONS: {
    categories: null, tags: null, materials: null,
    ui: 'manageSettings', printers: 'manageSettings', ai: 'manageSettings', modelSites: 'manageSettings', mcp: 'manageSettings', smtp: 'manageSettings',
    system: 'manageSettings', backup: 'manageBackups', maintenance: ['organizeLibrary', 'viewLogs'],
    users: 'manageUsers', security: 'manageSettings', about: null
  },

  /** May the signed-in account open this Settings tab? */
  canOpenSettingsTab(tab, user = App.currentUser) {
    if (!(tab in this.SETTINGS_TAB_PERMISSIONS)) return false;
    const need = this.SETTINGS_TAB_PERMISSIONS[tab];
    if (need == null) return true;
    return (Array.isArray(need) ? need : [need]).some(p => this.can(p, user));
  },

  /** The Settings menu's groups, with only the tabs the signed-in account may open. */
  settingsGroupsFor(user = App.currentUser) {
    return [
      { title: 'Library', tabs: [['categories', 'Categories'], ['tags', 'Tags'], ['materials', 'Materials']] },
      { title: 'Appearance', tabs: [['ui', 'User Interface']] },
      { title: 'Connections', tabs: [['printers', '3D Printers'], ['ai', 'AI'], ['modelSites', 'Model Sites'], ['mcp', 'MCP Server'], ['smtp', 'SMTP & Mail']] },
      { title: 'Storage & Data', tabs: [['system', 'System & Storage'], ['backup', 'Backup & Data Protection'], ['maintenance', 'Maintenance & Logs']] },
      { title: 'Accounts & Security', tabs: [['users', 'Users & Roles'], ['security', 'Security']] },
      { title: 'About', tabs: [['about', 'About LayerLoft']] }
    ].map(g => ({ ...g, tabs: g.tabs.filter(([tab]) => this.canOpenSettingsTab(tab, user)) }))
      .filter(g => g.tabs.length);
  },

  /** "1 model", "2 models": a count with its word, singular for exactly one. */
  countOf(n, word) {
    const num = Number(n) || 0;
    return `${num} ${num === 1 ? word : word + 's'}`;
  },

  // HTML entity escaping helper
  escapeHtml(str) {
    if (str === null || str === undefined) return "";
    return String(str).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  },
  esc(str) { return this.escapeHtml(str); },
  /** A JavaScript string for an inline handler, safe inside a double-quoted HTML attribute:
   *  an onclick that passes ${UI.jsArg(name)}. Escapes quotes, backslashes and HTML. */
  jsArg(value) { return this.escapeHtml(JSON.stringify(value === null || value === undefined ? '' : String(value))); },
  /** The support link from Settings ('' when none is set, which hides the Support buttons). */
  supportUrl() { return (typeof App !== 'undefined' && App.supportUrl) ? App.supportUrl() : ''; },
  _origEscapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  },

  // Safe URL protocol validator (only http, https, mailto allowed)
  safeUrl(url) {
    if (!url || typeof url !== 'string') return '';
    const trimmed = url.trim();
    if (/^(https?:\/\/|mailto:)/i.test(trimmed)) return trimmed;
    if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.includes('\\')) return trimmed;
    return '';
  },

  // Gradient generator based on string hash
  gradient(str) {
    let h = 0;
    for (let i = 0; i < str.length; i++) h = str.charCodeAt(i) + ((h << 5) - h);
    const h1 = Math.abs(h % 360), h2 = (h1 + 40) % 360;
    return `linear-gradient(135deg, hsl(${h1},70%,25%), hsl(${h2},60%,15%))`;
  },

  formatSize(bytes) {
    if (!bytes || isNaN(bytes)) return '0 B';
    const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
    let i = Math.floor(Math.log(bytes) / Math.log(1024));
    if (i < 0) i = 0;
    if (i >= u.length) i = u.length - 1;
    return (bytes / Math.pow(1024, i)).toFixed(i ? 1 : 0) + ' ' + u[i];
  },

  formatDate(d) {
    if (!d) return '';
    const date = new Date(d);
    return date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  },

  formatDateShort(d) {
    if (!d) return '';
    const date = new Date(d);
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  },

  // The 3D file types the viewer can show (the same list as Viewer.MODEL_TYPES in viewer.js).
  MODEL_TYPES: ['stl', '3mf', 'step', 'obj', 'amf', 'gltf', 'ply'],
  isModelType(type) { return this.MODEL_TYPES.includes(String(type || '').toLowerCase()); },

  fileTypeIcon(type) {
    const icons = {
      stl: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path><polyline points="3.27 6.96 12 12.01 20.73 6.96"></polyline><line x1="12" y1="22.08" x2="12" y2="12"></line></svg>',
      gcode: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12V7H5a2 2 0 0 1 0-4h14"></path><path d="M3 5v14a2 2 0 0 0 2 2h16v-5"></path><path d="M18 12H9"></path><path d="M15 9H9"></path><path d="M12 15H9"></path></svg>',
      bgcode: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12V7H5a2 2 0 0 1 0-4h14"></path><path d="M3 5v14a2 2 0 0 0 2 2h16v-5"></path><path d="M18 12H9"></path><path d="M15 9H9"></path><path d="M12 15H9"></path></svg>',
      image: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg>',
      '3mf': '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"></path><path d="M2 17l10 5 10-5"></path><path d="M2 12l10 5 10-5"></path></svg>',
      step: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m11.5 2.1-4.8 1.4c-.6.2-1 .6-1.1 1.2l-.7 4.2c-.1.5.1 1 .5 1.3l3.2 2.7c.4.3.9.4 1.4.2l4.8-1.4c.6-.2 1-.6 1.1-1.2l.7-4.2c.1-.5-.1-1-.5-1.3L12.9 2.3c-.4-.3-.9-.4-1.4-.2Z"></path><path d="M6 15v4a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-4"></path><path d="m12 11 4 3"></path><path d="m12 11-4 3"></path><path d="M12 11v6"></path></svg>',
      f3d: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path><path d="M3.27 6.96L12 12.01l8.73-5.05"></path><path d="M12 22.08V12"></path></svg>',
      obj: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"></path><path d="M2 17l10 5 10-5"></path><path d="M2 12l10 5 10-5"></path></svg>',
      amf: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"></path><path d="M2 17l10 5 10-5"></path><path d="M2 12l10 5 10-5"></path></svg>',
      gltf: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"></path><path d="M2 17l10 5 10-5"></path><path d="M2 12l10 5 10-5"></path></svg>',
      ply: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"></path><path d="M2 17l10 5 10-5"></path><path d="M2 12l10 5 10-5"></path></svg>'
    };
    const icon = icons[type] || `<span style="font-size:.65rem">${this.esc(String(type).toUpperCase().substring(0,3))}</span>`;
    return `<div class="file-icon ${this.esc(type)}">${icon}</div>`;
  },

  // dashboard stats 
  statsCards(stats) {
    return `<div class="stats-grid">
      <div class="stat-card"><div class="stat-icon cyan"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg></div><div class="stat-value">${stats.totalModels}</div><div class="stat-label">Total Models</div></div>
      <div class="stat-card"><div class="stat-icon green"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg></div><div class="stat-value">${stats.printedModels}</div><div class="stat-label">Printed Models</div></div>
      <div class="stat-card"><div class="stat-icon purple"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg></div><div class="stat-value">${stats.successRate}%</div><div class="stat-label">Success Rate</div></div>
      <div class="stat-card"><div class="stat-icon pink"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg></div><div class="stat-value">${stats.totalFiles}</div><div class="stat-label">Total Files (${this.formatSize(stats.totalSize)})</div></div>
    </div>`;
  },
  // breadcrumb nav for folder browser
  breadcrumbs(currentPath) {
    const parts = currentPath ? currentPath.split('/').filter(Boolean) : [];
    let crumbs = `<a href="#" onclick="event.preventDefault();App.browseTo('')" style="color:var(--accent-cyan);text-decoration:none;font-weight:600;display:inline-flex;align-items:center;gap:4px"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>Home</a>`;
    
    let accumulated = '';
    // LayerLoft's own library uses "@store" paths; show them by name.
    const label = (part) => part === '@store' ? 'LayerLoft Library' : (part === '@none' ? 'No category' : this.escapeHtml(part));
    for (let i = 0; i < parts.length; i++) {
      accumulated += (accumulated ? '/' : '') + parts[i];
      const isLast = i === parts.length - 1;
      if (isLast) {
        crumbs += ` <span style="color:var(--text-muted);margin:0 6px">›</span> <span style="color:var(--text-primary);font-weight:600">${label(parts[i])}</span>`;
      } else {
        const pathCopy = accumulated;
        crumbs += ` <span style="color:var(--text-muted);margin:0 6px">›</span> <a href="#" onclick="event.preventDefault();App.browseTo(${this.jsArg(pathCopy)})" style="color:var(--accent-cyan);text-decoration:none">${label(parts[i])}</a>`;
      }
    }
    
    return `<div style="display:flex;align-items:center;flex-wrap:wrap;gap:2px;padding:0;font-size:.9rem">${crumbs}</div>`;
  },

  // sidebar tree for folder browser
  folderTree(nodes, activePath = '') {
    function renderNode(node, depth = 0) {
      const isActive = activePath === node.path;
      const isParent = activePath.startsWith(node.path + '/');
      const isOpen = isActive || isParent;
      const hasChildren = node.children && node.children.length > 0;
      const indent = depth * 16;
      
      const arrow = hasChildren 
        ? `<span style="display:inline-block;width:14px;font-size:10px;transition:transform .2s;transform:rotate(${isOpen ? '90' : '0'}deg);cursor:pointer" onclick="event.stopPropagation();const childDiv = this.parentElement.nextElementSibling; if(childDiv && childDiv.classList.contains('tree-children')) { childDiv.classList.toggle('collapsed'); childDiv.style.display = childDiv.style.display === 'none' ? 'block' : 'none'; } this.style.transform=this.style.transform.includes('90')?'rotate(0deg)':'rotate(90deg)'">▶</span>`
        : `<span style="display:inline-block;width:14px"></span>`;
      
      let html = `<div class="tree-node" style="padding:4px 8px 4px ${8 + indent}px;cursor:pointer;border-radius:4px;font-size:.8rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;${isActive ? 'background:var(--accent-cyan);background:color-mix(in srgb, var(--accent-cyan) 15%, transparent);color:var(--accent-cyan);font-weight:600' : 'color:var(--text-secondary)'}" onclick="App.browseTo(${UI.jsArg(node.path)})" title="${UI.esc(node.name)}" ondragover="event.preventDefault(); this.classList.add('drag-over')" ondragleave="this.classList.remove('drag-over')" ondrop="App.handleDrop(event, ${UI.jsArg(node.path)})">
        ${arrow} <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:4px;color:var(--folder)"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>${UI.esc(node.name)}
      </div>`;
      
      if (hasChildren) {
        const childrenHtml = node.children.map(c => renderNode(c, depth + 1)).join('');
        html += `<div class="tree-children ${isOpen ? '' : 'collapsed'}" style="${isOpen ? '' : 'display:none'}">${childrenHtml}</div>`;
      }
      return html;
    }
    
    // root item
    const isRootActive = activePath === '';
    let html = `<div class="tree-node" style="padding:4px 8px;cursor:pointer;border-radius:4px;font-size:.8rem;font-weight:600;display:flex;align-items:center;gap:6px;${isRootActive ? 'background:color-mix(in srgb, var(--accent-cyan) 15%, transparent);color:var(--accent-cyan)' : 'color:var(--text-secondary)'}" onclick="App.browseTo('')" ondragover="event.preventDefault(); this.classList.add('drag-over')" ondragleave="this.classList.remove('drag-over')" ondrop="App.handleDrop(event, '')">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>Library Root
    </div>`;
    
    html += nodes.map(n => renderNode(n, 0)).join('');
    
    return `<div class="folder-tree-sidebar" style="width:25%;min-width:260px;max-width:500px;resize:horizontal;max-height:calc(100vh - 200px);overflow-y:auto;overflow-x:hidden;background:var(--bg-card);border:1px solid var(--border);border-radius:8px;padding:8px 4px">
      ${html}
    </div>`;
  },

  folderCard(folder) {
    const isSelected = App.selectedBrowsePaths?.includes(folder.path);
    // Moving, selecting and dropping are admin-only on the server (#81).
    const canBrowseManage = UI.can('organizeLibrary');
    const dragAttrs = canBrowseManage
      ? `draggable="true" ondragstart="App.handleDragStart(event, ${this.jsArg(folder.path)})" ondragover="event.preventDefault(); this.classList.add('drag-over')" ondragleave="this.classList.remove('drag-over')" ondrop="App.handleDrop(event, ${this.jsArg(folder.path)})"`
      : '';
    return `<div class="model-card ${isSelected ? 'selected' : ''}" data-path="${this.esc(folder.path)}" onclick="App.browseTo(${this.jsArg(folder.path)})" style="cursor:pointer" ${dragAttrs}>
      ${canBrowseManage ? `<div class="model-card-checkbox" onclick="event.stopPropagation(); App.toggleBrowseSelection(${this.jsArg(folder.path)})"></div>` : ''}
      <div class="model-card-thumb">
        ${folder.thumbnails && folder.thumbnails.length > 0 
          ? (folder.thumbnails.length === 1
            ? `<img src="${this.esc(folder.thumbnails[0])}" style="width:100%;height:100%;object-fit:cover" loading="lazy">`
            : `<div style="display:grid;grid-template-columns:1fr 1fr;grid-template-rows:${folder.thumbnails.length > 2 ? '1fr 1fr' : '1fr'};width:100%;height:100%;gap:1px;background:var(--bg-card)">
                ${folder.thumbnails.map((t, i) => `<img src="${this.esc(t)}" style="width:100%;height:100%;object-fit:cover;${folder.thumbnails.length === 3 && i === 2 ? 'grid-column:span 2' : ''}" loading="lazy">`).join('')}
              </div>`)
          : `<div class="model-card-placeholder" style="background:linear-gradient(135deg, hsl(220,50%,22%), hsl(240,40%,16%));display:flex;align-items:center;justify-content:center;color:var(--text-muted);opacity:.5"><svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg></div>`
        }
      </div>
      <div class="model-card-body">
        <div class="model-card-name" title="${this.escapeHtml(folder.name)}">${this.escapeHtml(folder.name)}</div>
        <div class="model-card-meta"><span class="badge badge-stl">${folder.itemCount} ${folder.virtual === 'category' || folder.virtual === 'root' ? (folder.itemCount === 1 ? 'model' : 'models') : (folder.virtual === 'model' ? (folder.itemCount === 1 ? 'file' : 'files') : 'items')}</span>${folder.size ? `<span class="folder-card-size" style="font-size:.75rem;color:var(--text-muted);margin-left:6px">${this.formatSize(folder.size)}</span>` : ''}</div>
      </div>
    </div>`;
  },

  browseFileCard(file) {
    // A STEP file in the Folders view keeps its icon: drawing it needs the 7.6 MB converter.
    // So does a .gltf, which may keep its mesh in a .bin file this card doesn't list.
    const is3D = this.isModelType(file.type) && file.type !== 'step' && !/\.gltf$/i.test(String(file.name || ''));
    const isGcode = file.type === 'gcode';
    let thumb;
    if (file.thumbnailUrl) {
      thumb = `<img src="${this.esc(file.thumbnailUrl)}" alt="${this.esc(file.name)}">`;
    } else if (is3D) {
      thumb = `<div class="model-card-placeholder stl-thumb-target" data-stl-url="${this.esc(file.url)}" data-file-type="${this.esc(file.type)}" style="background:${this.gradient(String(file.name))};display:flex;align-items:center;justify-content:center"><svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="opacity:.4"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg></div>`;
    } else if (file.type === 'image') {
      thumb = `<img src="${this.esc(file.url)}" alt="${this.esc(file.name)}">`;
    } else if (isGcode) {
      thumb = `<div class="model-card-placeholder" style="background:linear-gradient(135deg, #78350f, #b45309);color:#fbbf24;display:flex;align-items:center;justify-content:center"><svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="opacity:.6"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg></div>`;
    } else {
      thumb = `<div class="model-card-placeholder" style="background:${this.gradient(String(file.name))};display:flex;align-items:center;justify-content:center"><svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="opacity:.4"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg></div>`;
    }
    
    const folderLabel = file.folderPath ? `<div style="font-size:0.65rem;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px;display:flex;align-items:center;gap:3px" title="${this.esc(file.folderPath)}"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color:var(--folder)"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>${this.esc(file.folderPath)}</div>` : '';
    const itemPath = `${file.folderPath ? file.folderPath+'/' : ''}${file.name}`;
    const isSelected = App.selectedBrowsePaths?.includes(itemPath);
    
    // Metadata summary chips
    let metaChips = '';
    if (file.metadata) {
      const chips = [];
      if (file.metadata.printTime) chips.push(`<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:2px"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>${this.esc(file.metadata.printTime)}`);
      if (file.metadata.filamentType) chips.push(`<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:2px"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/></svg>${this.esc(file.metadata.filamentType)}`);
      if (file.metadata.tempNozzle) chips.push(`<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:2px"><path d="M14 14.76V3.5a2.5 2.5 0 0 0-5 0v11.26a4.5 4.5 0 1 0 5 0z"/></svg>${this.esc(file.metadata.tempNozzle)}°C`);
      if (chips.length) {
        metaChips = `<div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:4px">${chips.map(c => `<span style="font-size:0.65rem;background:var(--bg-input);padding:1px 5px;border-radius:4px;color:var(--text-secondary);border:1px solid var(--border)">${c}</span>`).join('')}</div>`;
      }
    }

    const clickData = encodeURIComponent(JSON.stringify(file));
    const clickHandler = `onclick="App.openBrowseFileModal(${this.jsArg(clickData)})" style="cursor:pointer"`;

    const canBrowseManage = UI.can('organizeLibrary');
    const browseCheckboxHtml = canBrowseManage ? `<div class="model-card-checkbox" onclick="event.stopPropagation(); App.toggleBrowseSelection(${this.jsArg(itemPath)})"></div>` : '';

    return `<div class="model-card ${isSelected ? 'selected' : ''}" data-path="${this.esc(itemPath)}" ${canBrowseManage ? `draggable="true" ondragstart="App.handleDragStart(event, ${this.jsArg(itemPath)})"` : ''} ${clickHandler}>
      ${browseCheckboxHtml}
      <div class="model-card-thumb">${thumb}<div class="model-card-badges"><span class="badge badge-${this.esc(file.ext || file.type)}">${this.esc(file.ext || file.type)}</span></div></div>
      <div class="model-card-body">
        <div class="model-card-name" title="${this.esc(file.name)}">${this.esc(file.name)}</div>
        ${folderLabel}
        <div class="model-card-meta" style="font-size:.75rem;color:var(--text-muted)">${this.formatSize(file.size)}</div>
        ${metaChips}
      </div>
    </div>`;
  },

  // ── Model Card ──
  // opts.collectionId: the card is on that collection's page, which its owner can change.
  // opts.smartCollection: the card is on a smart collection's page (#53), which has no collection buttons.
  modelCard(m, opts = {}) {
    const inCollection = opts.collectionId ? Number(opts.collectionId) : null;
    let thumb;
    if (m.thumbnail) {
      const thumbUrl = m.thumbnail.startsWith('/') ? m.thumbnail : `/uploads/${m.thumbnail}`;
      thumb = `<img src="${this.esc(thumbUrl)}" alt="${this.esc(m.name)}">`;
    } else if (m.stl_file) {
      const stlUrl = m.stl_file.startsWith('/') ? m.stl_file : `/uploads/${m.stl_file}`;
      const fileTypeAttr = m.stl_file_type ? ` data-file-type="${this.esc(m.stl_file_type)}"` : '';
      // An OBJ's .mtl files, for its colors in the preview.
      const mtlAttr = Array.isArray(m.mtl_files) && m.mtl_files.length ? ` data-mtl-files="${this.esc(JSON.stringify(m.mtl_files))}"` : '';
      // The up axis set for the file with the viewer's Upright button, if any.
      const upAttr = m.up_axis === 'y' || m.up_axis === 'z' ? ` data-up-axis="${m.up_axis}"` : '';
      // A .gltf's .bin and texture files, which it keeps apart from itself.
      const gltfAttr = Array.isArray(m.gltf_files) && m.gltf_files.length ? ` data-gltf-files="${this.esc(JSON.stringify(m.gltf_files))}"` : '';
      thumb = `<div class="model-card-placeholder stl-thumb-target" data-stl-url="${this.esc(stlUrl)}"${fileTypeAttr}${mtlAttr}${upAttr}${gltfAttr} style="background:${this.gradient(String(m.name))};display:flex;align-items:center;justify-content:center"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="opacity:.35"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg></div>`;
    } else {
      thumb = `<div class="model-card-placeholder" style="background:${this.gradient(String(m.name))};display:flex;align-items:center;justify-content:center"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="opacity:.35"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg></div>`;
    }
    const types = (m.file_types || []).filter(t => t !== 'image').map(t =>
      `<span class="badge badge-${this.esc(t)}" style="cursor:pointer" onclick="event.stopPropagation();App.setFormatFilter(${this.jsArg(String(t).toLowerCase())})" title="Filter by ${this.esc(String(t).toUpperCase())}">${this.esc(t)}</span>`
    ).join('');
    const printed = m.has_printed
      ? '<span class="badge badge-printed model-card-printed-status">✓ Printed</span>'
      : '<span class="badge badge-not-printed model-card-printed-status">Not printed</span>';
    const cat = m.category_name
      ? `<span class="badge badge-category" style="background:${this.esc(m.category_color)}20;color:${this.esc(m.category_color)};border:1px solid ${this.esc(m.category_color)}33;cursor:pointer" onclick="event.stopPropagation();App.navigate('/models?category=${m.category_id}')" title="Filter by category: ${this.escapeHtml(m.category_name)}">${this.esc(m.category_name)}</span>`
      : '';
    const canManage = this.canChangeAnything();
    const canCollect = this.can('createCollections') || this.can('manageAllCollections');
    const canEdit = this.canEditModel(m);
    const collectionButtons = !opts.smartCollection;
    const plusBtn = canEdit && collectionButtons ? `<button class="btn btn-ghost btn-xs btn-collection-action" onclick="event.stopPropagation();App.addToProject(${m.id})" title="Add to project" style="margin-top:-4px;margin-right:-8px;padding:4px"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg></button>` : '';

    const isSelected = inCollection ? App.selectedCollectionModelIds?.includes(m.id) : App.selectedModelIds?.includes(m.id);
    const checkboxHtml = inCollection
      ? `<div class="model-card-checkbox" onclick="App.toggleCollectionModelSelection(event, ${m.id})" title="Select"></div>`
      : (canManage ? `<div class="model-card-checkbox" onclick="App.toggleModelSelection(event, ${m.id})"></div>` : '');

    const quickActions = `
      <div class="model-card-hover-actions">
        <button type="button" class="card-hover-btn" onclick="App.quickPreviewModel(${m.id}, event)" title="Quick 3D Preview" aria-label="Quick 3D Preview">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
        </button>
        ${canCollect && collectionButtons ? `<button type="button" class="card-hover-btn btn-collection-action" onclick="event.stopPropagation();App.addToProject(${m.id})" title="Add to collection" aria-label="Add to collection">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/><line x1="12" y1="11" x2="12" y2="17"/><line x1="9" y1="14" x2="15" y2="14"/></svg>
        </button>` : ''}
        ${inCollection ? `<button type="button" class="card-hover-btn" onclick="event.stopPropagation();App.removeFromProject(${inCollection}, ${m.id})" title="Remove from this collection (the model stays in your library)" aria-label="Remove from this collection">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/><line x1="9" y1="14" x2="15" y2="14"/></svg>
        </button>` : ''}
        <a href="/api/models/${m.id}/download" class="card-hover-btn" onclick="event.stopPropagation()" download title="Download all files (.zip)" aria-label="Download all files (.zip)">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
        </a>
      </div>
    `;

    const versionBadge = m.version_count > 0 ? `<span class="badge" style="background:color-mix(in srgb, var(--success) 15%, transparent);color:var(--success);border:1px solid color-mix(in srgb, var(--success) 30%, transparent);font-size:0.65rem;padding:1px 5px" title="${m.version_count + 1} versions available">v${m.version_count + 1}</span>` : '';

    const cardClick = inCollection
      ? `App.handleCollectionModelCardClick(event, ${m.id}, ${m.latest_version_id || m.id})`
      : `App.handleModelCardClick(event, ${m.latest_version_id || m.id})`;
    return `<div class="model-card ${isSelected ? 'selected' : ''}" onclick="${cardClick}" data-model-id="${m.id}">
      ${checkboxHtml}
      <div class="model-card-thumb">${thumb}<div class="model-card-badges">${types} ${versionBadge}</div>${quickActions}</div>
      <div class="model-card-body">
        <div style="display:flex;justify-content:space-between;align-items:flex-start">
          <div class="model-card-name" style="flex:1" title="${this.escapeHtml(m.name)}">${this.esc(m.name)}</div>
          ${plusBtn}
        </div>
        <div class="model-card-meta">${cat} ${printed}</div>
      </div>
      <div class="model-card-footer">
        <span class="model-card-file-count" style="font-size:.75rem;color:var(--text-muted)">${m.file_count || 0} files</span>
        <span style="font-size:.75rem;color:var(--text-muted)">${this.formatDate(m.updated_at)}</span>
      </div>
    </div>`;
  },

  bulkActionBar(count) {
    return `
      <div class="bulk-action-bar ${count > 0 ? 'active' : ''}">
        <div class="bulk-count">${count} ${count === 1 ? 'item' : 'items'} selected</div>
        <div class="bulk-actions">
          <button class="btn btn-secondary btn-sm" onclick="App.openBulkTag()" style="display:inline-flex;align-items:center;gap:4px"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>Tag</button>
          <button class="btn btn-secondary btn-sm" onclick="App.openBulkMove()" style="display:inline-flex;align-items:center;gap:4px"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>Category</button>
          <button class="btn btn-secondary btn-sm" onclick="App.openBulkAddToCollection()" style="display:inline-flex;align-items:center;gap:4px"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/><line x1="12" y1="11" x2="12" y2="17"/><line x1="9" y1="14" x2="15" y2="14"/></svg>Collection</button>
          ${App.aiStatus && App.aiStatus.available ? '<button class="btn btn-secondary btn-sm" id="bulk-ai-suggest-btn" onclick="App.openBulkAiSuggest()" style="display:inline-flex;align-items:center;gap:4px">Suggest tags</button>' : ''}
          <button class="btn btn-danger btn-sm" onclick="App.openBulkDelete()" style="display:inline-flex;align-items:center;gap:4px"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>Delete</button>
          <button class="btn btn-ghost btn-sm" onclick="App.clearSelection()">✕ Clear</button>
        </div>
      </div>`;
  },

  bulkBrowseActionBar(count, isAllSelected) {
    return `
      <div class="bulk-action-bar ${count > 0 ? 'active' : ''}">
        <div class="bulk-count">${count} ${count === 1 ? 'item' : 'items'} selected</div>
        <div class="bulk-actions">
          <button class="btn btn-secondary btn-sm" onclick="App.toggleBrowseSelectAll()">${isAllSelected ? '✕ Deselect All' : '✓ Select All'}</button>
          <button class="btn btn-secondary btn-sm" onclick="App.openBulkBrowseMove()" style="display:inline-flex;align-items:center;gap:4px"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>Move</button>
          <button class="btn btn-secondary btn-sm" onclick="App.openBulkBrowseTag()" style="display:inline-flex;align-items:center;gap:4px"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>Tag</button>
          <button class="btn btn-secondary btn-sm" onclick="App.openBulkBrowseCategory()" style="display:inline-flex;align-items:center;gap:4px"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>Category</button>
          <button class="btn btn-danger btn-sm" onclick="App.openBulkBrowseDelete()" style="display:inline-flex;align-items:center;gap:4px"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>Delete</button>
          <button class="btn btn-ghost btn-sm" onclick="App.clearBrowseSelection()">✕ Clear</button>
        </div>
      </div>`;
  },

  sortingRulesInfo(rules = null) {
    if (!rules) return 'New models are sorted into categories and tags by keyword rules.';
    const err = rules.error ? `<div style="color:var(--error);margin-top:4px">The rules file has a problem, so the built-in rules are used: ${this.esc(rules.error)}</div>` : '';
    return `New models are sorted by ${rules.rules || 0} category rules and ${rules.tagRules || 0} tag rules from <code>${this.esc(rules.path || '')}</code>. Models no rule matches go to "${this.esc(rules.unsortedCategory || 'Unsorted')}". Edit that file, then sort the unsorted models again.${err}`;
  },

  adoptLibraryInfo(st) {
    if (!st) return '';
    const problems = (st.problems || []).length ? `
          <details style="margin-top:6px"><summary>${st.problems.length} model(s) left where they are</summary>
            <ul style="margin:6px 0 0 18px">${st.problems.map(p => `<li>${this.esc(p.name)}: ${this.esc(p.reason || '')}</li>`).join('')}</ul>
          </details>` : '';
    if (st.running) {
      return `Copying models into the store: ${st.done} of ${st.total}${st.current ? ` (${this.esc(st.current)})` : ''}.${problems}`;
    }
    const last = st.finishedAt ? `<div style="margin-top:6px">Last copy: ${st.stored} copied, ${st.duplicates} already in the store, ${st.skipped} skipped, ${st.failed} failed.</div>${problems}` : '';
    if (!st.remaining) return `Every model is in LayerLoft's own store.${last}`;
    return `
          ${st.remaining} model(s) still have their files outside the store (in the old library folder or in uploads).
          Copying puts them in the store and sorts them; their tags, collections and print history stay. The old files are not changed or deleted.
          <div style="margin-top:8px"><button type="button" class="btn btn-secondary btn-sm" id="adopt-library-btn" onclick="App.adoptLibrary()">Copy into the store</button></div>${last}`;
  },

  folderImportForm(status = null, rules = null, adopt = null) {
    const running = status && status.running;
    const last = status && status.finishedAt ? status : null;
    const lastHtml = last ? `
        <div id="folder-import-last" style="margin-top:16px;font-size:0.85rem;color:var(--text-secondary)">
          ${last.sourcePath ? `Last import from <span class="folder-import-last-path" style="font-family:monospace;color:var(--text-primary);word-break:break-all">${this.esc(last.sourcePath)}</span>` : 'Last import'}: ${last.imported || 0} imported, ${last.duplicates || 0} already in the library${last.filesAdded ? ` (${last.filesAdded} new files added to them)` : ''}, ${last.skipped || 0} skipped, ${last.failed || 0} failed${last.cancelled ? ' (cancelled)' : ''}${last.error ? ' - ' + this.esc(last.error) : ''}.
        </div>` : '';
    return `
      <form id="folder-import-form" onsubmit="App.handleFolderImport(event)">
        <div style="margin-bottom:16px;color:var(--text-secondary)">
          LayerLoft copies every model it finds into its own library, so the folder or USB drive can be unplugged afterwards.
          The source folder is only read, never changed. Models that were imported before are skipped.
        </div>
        <div class="form-group">
          <label class="form-label" for="folder-import-path">Folder path on the server</label>
          <input type="text" class="form-input" id="folder-import-path" name="path" placeholder="/media/usb/Models or E:\\Models" value="${this.esc((status && status.sourcePath) || '')}" required ${running ? 'disabled' : ''}>
        </div>
        <div id="folder-import-progress" style="font-size:0.9rem;color:var(--text-secondary);min-height:1.4em"></div>
        ${lastHtml}
        <div id="sorting-rules-info" style="margin-top:16px;padding-top:12px;border-top:1px solid var(--border);font-size:0.85rem;color:var(--text-secondary)">
          ${this.sortingRulesInfo(rules)}
          <div style="margin-top:8px">
            <button type="button" class="btn btn-secondary btn-sm" id="sort-unsorted-btn" onclick="App.sortUnsortedModels()" ${running ? 'disabled' : ''}>Sort Unsorted models</button>
          </div>
        </div>
        ${adopt ? `<div id="adopt-library-info" style="margin-top:16px;padding-top:12px;border-top:1px solid var(--border);font-size:0.85rem;color:var(--text-secondary)">${this.adoptLibraryInfo(adopt)}</div>` : ''}
        <div class="form-actions" style="margin-top:24px">
          <button type="button" class="btn btn-secondary" onclick="App.closeModal()">Close</button>
          <button type="button" class="btn btn-danger" id="folder-import-cancel" onclick="App.cancelFolderImport()" style="${running ? '' : 'display:none'}">Stop import</button>
          <button type="submit" class="btn btn-primary" id="folder-import-start" ${running ? 'disabled' : ''}>Import</button>
        </div>
      </form>`;
  },

  bulkDeleteForm(count) {
    return `
      <form id="bulk-delete-form" onsubmit="App.handleBulkDelete(event)">
        <div style="margin-bottom: 20px; color: var(--text-secondary)">
          Are you sure you want to delete <strong>${UI.countOf(count, 'model')}</strong>?<br>
          This action cannot be undone.
        </div>
        <div class="form-group" style="padding: 12px; background: color-mix(in srgb, var(--error) 10%, transparent); border-radius: 6px; border: 1px solid color-mix(in srgb, var(--error) 20%, transparent)">
          <label class="form-checkbox" style="color: var(--error); font-weight: 600; margin: 0">
            <input type="checkbox" name="delete_disk"> 
            Also delete LayerLoft's copies in the store
            <span style="display:block;font-weight:400;font-size:0.75rem;color:var(--text-muted);margin-top:4px">Files outside the store, like the originals you imported from, are never deleted.</span>
          </label>
        </div>
        <div class="form-actions" style="margin-top: 24px">
          <button type="button" class="btn btn-secondary" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-danger">Delete ${count} Models</button>
        </div>
      </form>`;
  },

  bulkMoveForm(categories = [], count = 0) {
    if (!categories || categories.length === 0) {
      return `
        <div style="text-align:center;padding:24px 10px;color:var(--text-muted)">
          <div style="font-size:1.5rem;margin-bottom:8px">📁</div>
          <p style="font-size:.9rem;margin-bottom:14px">No categories found in the system.</p>
          <button type="button" class="btn btn-secondary btn-sm" onclick="App.closeModal()">Close</button>
        </div>`;
    }
    const options = categories.map(c => `<option value="${c.id}">${this.esc(c.name)}</option>`).join('');
    return `
      <form onsubmit="App.handleBulkMove(event)">
        <div style="margin-bottom:16px;color:var(--text-secondary);font-size:0.9rem">
          Select a category to assign to the <strong>${UI.countOf(count || App.selectedModelIds?.length || 0, 'selected model')}</strong>:
        </div>
        <div class="form-group">
          <label class="form-label">Category</label>
          <select class="form-select" name="category_id">
            <option value="">(None / Remove Category)</option>
            ${options}
          </select>
        </div>
        <div class="form-actions" style="margin-top:20px">
          <button type="button" class="btn btn-secondary" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Assign Category</button>
        </div>
      </form>`;
  },

  bulkBrowseCategoryForm(categories = [], count = 0) {
    if (!categories || categories.length === 0) {
      return `
        <div style="text-align:center;padding:24px 10px;color:var(--text-muted)">
          <div style="font-size:1.5rem;margin-bottom:8px">📁</div>
          <p style="font-size:.9rem;margin-bottom:14px">No categories found in the system.</p>
          <button type="button" class="btn btn-secondary btn-sm" onclick="App.closeModal()">Close</button>
        </div>`;
    }
    const options = categories.map(c => `<option value="${c.id}">${this.esc(c.name)}</option>`).join('');
    return `
      <form onsubmit="App.handleBulkBrowseCategorySubmit(event)">
        <div style="margin-bottom:16px;color:var(--text-secondary);font-size:0.9rem">
          Select a category to assign to models within the <strong>${count || App.selectedBrowsePaths?.length || 0} selected items</strong>:
        </div>
        <div class="form-group">
          <label class="form-label">Category</label>
          <select class="form-select" name="category_id">
            <option value="">(None / Remove Category)</option>
            ${options}
          </select>
        </div>
        <div class="form-actions" style="margin-top:20px">
          <button type="button" class="btn btn-secondary" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Assign Category</button>
        </div>
      </form>`;
  },

  bulkCollectionForm(projects = []) {
    const options = projects.map(p => `<option value="${p.id}">${this.esc(p.name)}</option>`).join('');
    return `
      <form onsubmit="App.handleBulkAddToCollectionSubmit(event)">
        <div class="form-group">
          <label class="form-label">Select Collection</label>
          <select class="form-select" name="project_id">
            ${options}
          </select>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Add to Collection</button>
        </div>
      </form>`;
  },

  collectionSelectForm(projects = [], selectedIds = [], modelId = null) {
    if (!projects || projects.length === 0) {
      return `
        <div style="text-align:center;padding:24px 10px;color:var(--text-muted)">
          <div style="font-size:1.5rem;margin-bottom:8px">📁</div>
          <p style="font-size:.9rem;margin-bottom:14px">No collections found.</p>
          <button type="button" class="btn btn-primary btn-sm" onclick="App.closeModal();App.showCreateProject()">Create Collection</button>
        </div>`;
    }

    const items = projects.map(p => {
      const isChecked = selectedIds.includes(p.id) ? 'checked' : '';
      return `
        <label class="collection-checkbox-item" style="display:flex;align-items:center;gap:10px;padding:8px 12px;border-radius:6px;cursor:pointer;user-select:none;transition:background 0.15s ease;">
          <input type="checkbox" name="project_ids" value="${p.id}" ${isChecked} style="accent-color:var(--accent-cyan);width:16px;height:16px;cursor:pointer;">
          <span style="font-weight:500;font-size:.88rem;color:var(--text-primary);flex:1">${this.escapeHtml(p.name)}</span>
          ${p.visibility === 'private' ? '<span style="font-size:.7rem;color:var(--text-muted);background:var(--bg-tertiary);padding:2px 6px;border-radius:4px;border:1px solid var(--border)">🔒 Private</span>' : ''}
        </label>
      `;
    }).join('');

    return `
      <form onsubmit="App.handleCollectionSelectionSubmit(event, ${modelId ? Number(modelId) : 'null'})">
        <div style="margin-bottom:12px">
          <input type="text" class="form-input" placeholder="Search collections..." oninput="App.filterCollectionList(this.value)" style="width:100%;font-size:.85rem;padding:8px 12px">
        </div>
        <div style="max-height:260px;overflow-y:auto;display:flex;flex-direction:column;gap:2px;margin-bottom:18px;border:1px solid var(--border);border-radius:8px;padding:6px;background:var(--bg-secondary)">
          ${items}
        </div>
        <div class="form-actions" style="display:flex;justify-content:flex-end;gap:10px">
          <button type="button" class="btn btn-secondary" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Collections</button>
        </div>
      </form>`;
  },


  bulkBrowseMoveForm() {
    return `
      <form onsubmit="App.handleBulkBrowseMoveSubmit(event)">
        <div class="form-group">
          <label class="form-label">Destination Path</label>
          <input type="text" class="form-input" name="target_path" placeholder="e.g. /3dprints/toys" required>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Move Items</button>
        </div>
      </form>`;
  },

  bulkBrowseDeleteForm(count) {
    return `
      <form onsubmit="App.handleBulkBrowseDeleteSubmit(event)">
        <div style="margin-bottom: 20px; color: var(--text-secondary)">
          Are you sure you want to delete <strong>${count} items</strong>?<br>
          This action cannot be undone.
        </div>
        <div class="form-actions" style="margin-top: 24px">
          <button type="button" class="btn btn-secondary" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-danger">Delete ${count} Items</button>
        </div>
      </form>`;
  },

  bulkBrowseTagForm(tags = []) {
    const tagCheckboxes = tags.map(t =>
      `<label class="tag-pill-checkbox">
        <input type="checkbox" name="tags" value="${this.esc(t.name)}">
        <span class="tag-pill">${this.esc(t.name)}</span>
      </label>`
    ).join('');

    return `
      <form onsubmit="App.handleBulkBrowseTagSubmit(event)">
        <div class="form-group">
          <label class="form-label">Tags</label>
          <div id="bulk-browse-tags-container" style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:8px">
            ${tagCheckboxes}
          </div>
          <div class="add-inline" style="max-width:250px;margin-top:4px">
            <input type="text" id="new-bulk-tag-input" class="form-input" placeholder="Add new tag (comma separated)...">
          </div>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Tag Items</button>
        </div>
      </form>`;
  },

  bulkTagForm(tags = []) {
    const tagCheckboxes = tags.map(t =>
      `<label class="tag-pill-checkbox">
        <input type="checkbox" name="tags" value="${this.esc(t.name)}">
        <span class="tag-pill">${this.esc(t.name)}</span>
      </label>`
    ).join('');

    return `
      <form onsubmit="App.handleBulkTagSubmit(event)">
        <div class="form-group">
          <label class="form-label">Tags</label>
          <div id="bulk-tags-container" style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:8px">
            ${tagCheckboxes}
          </div>
          <div class="add-inline" style="max-width:250px;margin-top:4px">
            <input type="text" id="new-bulk-tag-input" class="form-input" placeholder="Add new tag (comma separated)...">
          </div>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Tag Models</button>
        </div>
      </form>`;
  },

  /** The 3MF project information of one file, in the same cells as the G-code details. */
  // The pictures saved in a 3MF project, as small tiles that open the full picture.
  // The first five show at once, the rest behind a button.
  threeMfPicturesBlock(fileId, pictures, skipped = 0) {
    const list = Array.isArray(pictures) ? pictures : [];
    if (!list.length && !skipped) return '';
    const id = Number(fileId);
    const tile = p => `
                    <a href="/api/files/${id}/3mf-pictures/${Number(p.index)}" target="_blank" rel="noopener noreferrer" title="${this.escapeHtml(p.name)} (${this.formatSize(p.size)})" style="display:block; aspect-ratio:1; background:var(--bg-input); border-radius:var(--radius-sm); overflow:hidden">
                      <img src="/api/files/${id}/3mf-pictures/${Number(p.index)}" alt="${this.escapeHtml(p.name)}" loading="lazy" style="width:100%; height:100%; object-fit:cover; display:block">
                    </a>`;
    const grid = 'display:grid; grid-template-columns: repeat(auto-fill, minmax(72px, 1fr)); gap:8px';
    const first = list.slice(0, 5).map(tile).join('');
    const rest = list.slice(5);
    const more = rest.length ? `
                  <button type="button" class="btn btn-ghost btn-sm" style="margin-top:8px" onclick="this.nextElementSibling.style.display='grid'; this.remove()">Show ${rest.length} more picture${rest.length === 1 ? '' : 's'}</button>
                  <div style="${grid}; margin-top:8px; display:none">${rest.map(tile).join('')}</div>` : '';
    const left = skipped ? `
                  <div style="color:var(--text-muted); font-size:0.75rem; margin-top:8px">${Number(skipped)} picture${skipped === 1 ? ' was' : 's were'} left out: only PNG, JPEG and WebP pictures up to 4 MB are shown.</div>` : '';
    return `
                <div class="threemf-pictures" style="grid-column: span 2">
                  <div style="color:var(--text-muted); font-size:0.65rem; text-transform:uppercase; letter-spacing:0.05em; margin-bottom:6px">Pictures${list.length ? ` (${list.length})` : ''}</div>
                  ${list.length ? `<div style="${grid}">${first}</div>` : ''}${more}${left}
                </div>`;
  },

  threeMfInfoBlock(fileName, info, picturesHtml = '') {
    const cell = (label, val, wide = false) => `
                  <div style="background:var(--bg-input); padding:8px; border-radius:var(--radius-sm)${wide ? '; grid-column: span 2' : ''}">
                    <div style="color:var(--text-muted); font-size:0.65rem; text-transform:uppercase; letter-spacing:0.05em">${label}</div>
                    <div style="font-weight:600; word-break:break-word">${this.escapeHtml(val)}</div>
                  </div>`;
    const cells = [];
    if (info.title) cells.push(cell('Title', info.title, true));
    if (info.designer) cells.push(cell('Designer', info.designer));
    if (info.license) cells.push(cell('License', info.license));
    if (info.copyright) cells.push(cell('Copyright', info.copyright, true));
    if (info.creationDate) cells.push(cell('Created', info.creationDate));
    if (info.modificationDate) cells.push(cell('Modified', info.modificationDate));
    if (info.application) cells.push(cell('Saved With', info.application, true));
    // The description is plain text from the server: any HTML in it was removed there,
    // and it is escaped here, so links and pictures in it are never loaded.
    const description = info.description ? `
                  <div style="background:var(--bg-input); padding:8px; border-radius:var(--radius-sm); grid-column: span 2">
                    <div style="color:var(--text-muted); font-size:0.65rem; text-transform:uppercase; letter-spacing:0.05em">Description</div>
                    <div class="threemf-description" style="font-size:0.8rem; line-height:1.45; white-space:pre-line; word-break:break-word; max-height:180px; overflow:auto; margin-top:2px">${this.escapeHtml(info.description)}</div>
                  </div>` : '';
    if (!cells.length && !description && !picturesHtml) return '';
    return `
              <div style="padding:16px; border-bottom:1px solid var(--border)">
                <div style="font-weight:600; margin-bottom:10px; word-break:break-all; font-size: 0.9rem;">${this.escapeHtml(fileName)}</div>
                <div style="display:grid; grid-template-columns: 1fr 1fr; gap:10px; font-size:0.85rem;">
                  ${cells.join('')}
                  ${description}
                  ${picturesHtml}
                </div>
              </div>`;
  },

  modelDetail(model, hasPrinters = false) {
    const canEdit = this.canEditModel(model);
    const cat = model.category_name
      ? `<span class="badge badge-category" style="background:${this.esc(model.category_color)}20;color:${this.esc(model.category_color)};border:1px solid ${this.esc(model.category_color)}33;cursor:pointer" onclick="App.navigate('/models?category=${model.category_id}')" title="Filter by category: ${this.escapeHtml(model.category_name)}">${this.esc(model.category_name)}</span>`
      : '';
    const collectionBadges = (model.projects || []).map(p =>
      `<span class="badge badge-collection" style="cursor:pointer;display:inline-flex;align-items:center;gap:4px" onclick="App.navigate('/collections/${p.id}')" title="View Collection: ${this.escapeHtml(p.name)}"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>${this.escapeHtml(p.name)}</span>`
    ).join(' ');
    const tags = (model.tags || []).map(t => `<span class="badge badge-tag" style="cursor:pointer" onclick="App.navigate('/models?tag=${t.id}')" title="Filter by tag: ${this.escapeHtml(t.name)}">${this.esc(t.name)}</span>`).join('');
    const printed = model.has_printed
      ? '<span class="badge badge-printed">✓ Printed</span>'
      : '<span class="badge badge-not-printed">Not printed</span>';
    // Creator and License filter the library to models with the same value.
    const creditSearch = (key, value) => `App.navigate('/models?search=' + encodeURIComponent(${JSON.stringify(key + ':"')} + this.dataset.value + '"'))`;
    const creditBadge = (key, label, value) => value
      ? `<span class="badge badge-category" style="cursor:pointer;background:var(--bg-tertiary);color:var(--text-primary);border:1px solid var(--border)" data-value="${this.escapeHtml(String(value).replace(/"/g, ''))}" onclick="${this.escapeHtml(creditSearch(key))}" title="Show models with this ${label.toLowerCase()}">${label}: ${this.escapeHtml(value)}</span>`
      : '';
    const credits = creditBadge('creator', 'Creator', model.creator) + creditBadge('license', 'License', model.license);
    const customFields = this.customMetaEntries(model)
      .map(([k, v]) => `<span class="badge badge-category custom-field-badge" style="background:var(--bg-tertiary);color:var(--text-primary);border:1px solid var(--border)">${this.escapeHtml(k)}: ${this.escapeHtml(v)}</span>`)
      .join('');
    const cleanSourceUrl = this.safeUrl(model.source_url);
    const sourceLink = cleanSourceUrl
      ? `<a href="${this.escapeHtml(cleanSourceUrl)}" target="_blank" rel="noopener noreferrer" class="badge badge-category" style="background:var(--bg-tertiary);color:var(--accent-cyan);text-decoration:none;border:1px solid var(--border)"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:4px"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>Source</a>`
      : '';

    // Find the first file the 3D viewer can show (STL, 3MF, STEP, OBJ, AMF, glTF or PLY)
    const stlFile = (model.files || []).find(f => this.isModelType(f.file_type));
    let viewerHtml;

    if (stlFile) {
      viewerHtml = `
      <div class="glass-panel" style="margin-bottom:24px;overflow:visible">
        <div class="panel-header">
          <div class="panel-title"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:6px"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>3D Studio</div>
        </div>
        <div class="panel-body no-pad">
          <div class="viewer-container viewer-fill" id="stl-viewer-${model.id}" data-stl-url="${this.esc(stlFile.url || '/uploads/'+stlFile.filename)}" data-fallback-thumbnail="${this.esc(model.thumbnail_url || '')}">
            <div style="display:flex;align-items:center;justify-content:center;height:100%;color:var(--text-muted)">Loading 3D preview...</div>
          </div>
          <div style="padding:12px 16px;font-size:.7rem;color:var(--text-muted);border-top:1px solid var(--border);background:var(--bg-tertiary)">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:4px"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>Drag to rotate · Scroll to zoom · Right-click to pan
          </div>
        </div>
      </div>`;
    } else if (model.thumbnail_url) {
      viewerHtml = `
      <div class="glass-panel" style="margin-bottom:24px;overflow:hidden">
        <div class="panel-header">
          <div class="panel-title"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:6px"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>Model Preview</div>
        </div>
        <div class="panel-body no-pad" style="height:400px;background:var(--bg-primary);display:flex;align-items:center;justify-content:center">
          <img src="${this.esc(model.thumbnail_url)}" style="max-width:100%;max-height:100%;object-fit:contain">
        </div>
      </div>`;
    } else {
      viewerHtml = `
      <div class="glass-panel" style="margin-bottom:24px;overflow:visible">
        <div class="panel-header">
          <div class="panel-title"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:6px"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>3D Studio</div>
        </div>
        <div class="panel-body">
          <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:350px;color:var(--text-muted);text-align:center">
            <div style="margin-bottom:16px;opacity:.25;color:var(--text-muted)"><svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg></div>
            <div style="font-size:1.1rem;font-weight:600;color:var(--text-secondary)">No 3D Preview Available</div>
            <div style="font-size:.85rem;margin-top:6px;max-width:280px">Upload an STL, 3MF, STEP or OBJ file to this model to enable the interactive 3D viewer.</div>
          </div>
        </div>
      </div>`;
    }

    const gcodeFiles = (model.files || []).filter(f => f.file_type === 'gcode');
    let gcodeHtml = '';
    if (gcodeFiles.length > 0) {
      gcodeHtml = `
        <div class="glass-panel" style="margin-bottom:16px; border: 1px solid var(--accent-cyan); box-shadow: 0 0 10px color-mix(in srgb, var(--accent-cyan) 10%, transparent);">
          <div class="panel-header">
            <div class="panel-title" style="color:var(--accent-cyan)"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:6px"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>G-Code Profiles</div>
          </div>
          <div class="panel-body no-pad">
            ${gcodeFiles.map(f => {
              const meta = typeof f.metadata === 'string' ? JSON.parse(f.metadata) : f.metadata || {};
              return `
              <div style="padding:16px; border-bottom:1px solid var(--border)">
                <div style="font-weight:600; margin-bottom:10px; word-break:break-all; font-size: 0.9rem;">${this.esc(f.original_name || f.filename)}</div>
                <div style="display:grid; grid-template-columns: 1fr 1fr; gap:10px; font-size:0.85rem;">
                  <div style="background:var(--bg-input); padding:8px; border-radius:var(--radius-sm)">
                    <div style="color:var(--text-muted); font-size:0.65rem; text-transform:uppercase; letter-spacing:0.05em">Est. Time</div>
                    <div style="font-weight:600">${this.esc(meta.printTime || 'Unknown')}</div>
                  </div>
                  <div style="background:var(--bg-input); padding:8px; border-radius:var(--radius-sm)">
                    <div style="color:var(--text-muted); font-size:0.65rem; text-transform:uppercase; letter-spacing:0.05em">Weight</div>
                    <div style="font-weight:600">${this.esc(meta.weight ? meta.weight + 'g' : 'Unknown')}</div>
                  </div>
                  <div style="background:var(--bg-input); padding:8px; border-radius:var(--radius-sm)">
                    <div style="color:var(--text-muted); font-size:0.65rem; text-transform:uppercase; letter-spacing:0.05em">Material</div>
                    <div style="font-weight:600">${this.esc(meta.filamentType || 'Unknown')}</div>
                  </div>
                  <div style="background:var(--bg-input); padding:8px; border-radius:var(--radius-sm)">
                    <div style="color:var(--text-muted); font-size:0.65rem; text-transform:uppercase; letter-spacing:0.05em">Layer Height</div>
                    <div style="font-weight:600">${this.esc(meta.layerHeight ? meta.layerHeight + 'mm' : 'Unknown')}</div>
                  </div>
                  
                  ${(meta.infill || meta.infillPattern || meta.tempNozzle || meta.tempBed || meta.supports !== undefined || meta.slicer || meta.printerModel || meta.wallLoops || meta.topBottomLayers || meta.filamentCost || meta.maxVolumetricSpeed) ? `
                  <div id="gcode-extra-${f.id}" style="display:none; grid-column: span 2; margin-top:4px;">
                    <div style="display:grid; grid-template-columns: 1fr 1fr; gap:10px; font-size:0.85rem;">
                      ${meta.infill || meta.infillPattern ? `
                      <div style="background:var(--bg-input); padding:8px; border-radius:var(--radius-sm)">
                        <div style="color:var(--text-muted); font-size:0.65rem; text-transform:uppercase; letter-spacing:0.05em">Infill</div>
                        <div style="font-weight:600">${this.esc(meta.infill ? meta.infill + (!String(meta.infill).endsWith('%') ? '%' : '') : '')} ${this.esc(meta.infillPattern ? '(' + meta.infillPattern + ')' : '')}</div>
                      </div>` : ''}
                      ${meta.wallLoops || meta.topBottomLayers ? `
                      <div style="background:var(--bg-input); padding:8px; border-radius:var(--radius-sm)">
                        <div style="color:var(--text-muted); font-size:0.65rem; text-transform:uppercase; letter-spacing:0.05em">Walls & Layers</div>
                        <div style="font-weight:600">${this.esc(meta.wallLoops ? meta.wallLoops + ' Walls' : '')} ${this.esc(meta.topBottomLayers ? (meta.wallLoops ? ' / ' : '') + meta.topBottomLayers + ' Top/Bot' : '')}</div>
                      </div>` : ''}
                      ${meta.tempNozzle ? `
                      <div style="background:var(--bg-input); padding:8px; border-radius:var(--radius-sm)">
                        <div style="color:var(--text-muted); font-size:0.65rem; text-transform:uppercase; letter-spacing:0.05em">Nozzle Temp</div>
                        <div style="font-weight:600">${this.esc(meta.tempNozzle)}</div>
                      </div>` : ''}
                      ${meta.tempBed ? `
                      <div style="background:var(--bg-input); padding:8px; border-radius:var(--radius-sm)">
                        <div style="color:var(--text-muted); font-size:0.65rem; text-transform:uppercase; letter-spacing:0.05em">Bed Temp</div>
                        <div style="font-weight:600">${this.esc(meta.tempBed)}</div>
                      </div>` : ''}
                      ${meta.supports !== undefined ? `
                      <div style="background:var(--bg-input); padding:8px; border-radius:var(--radius-sm)">
                        <div style="color:var(--text-muted); font-size:0.65rem; text-transform:uppercase; letter-spacing:0.05em">Supports</div>
                        <div style="font-weight:600">${meta.supports === '1' || meta.supports === 1 || meta.supports === 'true' ? 'Yes' : 'No'}</div>
                      </div>` : ''}
                      ${meta.maxVolumetricSpeed ? `
                      <div style="background:var(--bg-input); padding:8px; border-radius:var(--radius-sm)">
                        <div style="color:var(--text-muted); font-size:0.65rem; text-transform:uppercase; letter-spacing:0.05em">Max Vol. Speed</div>
                        <div style="font-weight:600">${this.esc(meta.maxVolumetricSpeed)} mm³/s</div>
                      </div>` : ''}
                      ${meta.filamentCost ? `
                      <div style="background:var(--bg-input); padding:8px; border-radius:var(--radius-sm)">
                        <div style="color:var(--text-muted); font-size:0.65rem; text-transform:uppercase; letter-spacing:0.05em">Print Cost</div>
                        <div style="font-weight:600">${this.esc(meta.filamentCost)}</div>
                      </div>` : ''}
                      ${meta.slicer ? `
                      <div style="background:var(--bg-input); padding:8px; border-radius:var(--radius-sm)">
                        <div style="color:var(--text-muted); font-size:0.65rem; text-transform:uppercase; letter-spacing:0.05em">Slicer</div>
                        <div style="font-weight:600">${this.esc(meta.slicer)}</div>
                      </div>` : ''}
                      ${meta.printerModel ? `
                      <div style="background:var(--bg-input); padding:8px; border-radius:var(--radius-sm)">
                        <div style="color:var(--text-muted); font-size:0.65rem; text-transform:uppercase; letter-spacing:0.05em">Printer</div>
                        <div style="font-weight:600">${this.esc(meta.printerModel)}</div>
                      </div>` : ''}
                    </div>
                  </div>
                  <div style="grid-column: span 2; text-align:center; margin-top:4px;">
                    <button class="btn btn-ghost btn-xs" style="color:var(--text-muted)" onclick="const el = document.getElementById('gcode-extra-${f.id}'); const isHidden = el.style.display === 'none'; el.style.display = isHidden ? 'block' : 'none'; this.innerText = isHidden ? 'Hide Details' : 'Show More Details';">Show More Details</button>
                  </div>
                  ` : ''}
                </div>
                <div style="margin-top:12px; display:flex; gap:8px">
                  <button class="btn btn-ghost btn-sm" style="color:var(--accent-cyan);border:1px solid color-mix(in srgb, var(--accent-cyan) 40%, transparent);" onclick="App.previewStl(${model.id}, ${this.jsArg(f.url || '/uploads/'+f.filename)}, 'gcode')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:4px"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>Preview G-Code</button>
                  ${hasPrinters ? `<button class="btn btn-primary btn-sm" style="flex:1" onclick="App.sendToPrinter(${f.id})">Send to Printer</button>` : ''}
                  <a href="/api/files/${f.id}/download/${encodeURIComponent(f.filename)}" class="btn btn-secondary btn-sm" download>Download</a>
                </div>
              </div>
              `;
            }).join('')}
          </div>
        </div>
      `;
    }

    // 3MF project information (title, designer, license, ...). App.loadThreeMfInfo
    // reads it after the page is drawn and shows the panel when a 3MF has some.
    const threeMfFiles = (model.files || []).filter(f => f.file_type === '3mf').slice(0, 10);
    const threeMfInfoHtml = threeMfFiles.length ? `
        <div class="glass-panel" id="threemf-info-panel" style="margin-bottom:16px;display:none">
          <div class="panel-header">
            <div class="panel-title"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:6px"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>3MF Project Info</div>
          </div>
          <div class="panel-body no-pad">
            ${threeMfFiles.map(f => `<div class="threemf-info-file" id="threemf-info-${f.id}" data-file-id="${f.id}" data-file-name="${this.escapeHtml(f.original_name || f.filename)}" style="display:none"></div>`).join('')}
          </div>
        </div>` : '';

    const filesHtml = (model.files || []).filter(f => f.file_type !== 'document').map(f => {
      let metaHtml = '';
      const isPreview = Boolean(f.is_preview || f.id === model.preview_file_id);
      const is3D = this.isModelType(f.file_type);
      // Slicers don't open glTF or PLY files, so those get no "Open in slicer" button.
      const canSlice = is3D && f.file_type !== 'gltf' && f.file_type !== 'ply';
      const isImage = f.file_type === 'image';
      const isGcode = f.file_type === 'gcode' || f.file_type === 'bgcode';
      const canBePreview = is3D || isImage;

      const slicerLinks = {
        'orcaslicer': { name: 'OrcaSlicer', url: `orcaslicer://open?file=${encodeURI(window.location.origin + '/api/files/' + f.id + '/download/model.' + f.file_type)}` },
        'elegooslicer': { name: 'Elegoo Slicer', url: `elegooslicer://open?file=${encodeURI(window.location.origin + '/api/files/' + f.id + '/download/model.' + f.file_type)}` },
        'crealityprint': { name: 'Creality Print', url: `crealityprintlink://open?file=${encodeURI(window.location.origin + '/api/files/' + f.id + '/download/model.' + f.file_type)}` },
        'cura': { name: 'Ultimaker Cura', url: `cura://open?file=${encodeURI(window.location.origin + '/api/files/' + f.id + '/download/model.' + f.file_type)}` },
        'bambustudio': { name: 'Bambu Studio', url: `bambustudio://open?file=${encodeURI(window.location.origin + '/api/files/' + f.id + '/3mf/model.3mf')}` }
      };
      const pref = App.currentUser?.preferred_slicer;

      let slicerBtnHtml = '';
      if (canSlice) {
        if (pref && slicerLinks[pref]) {
          slicerBtnHtml = `
            <div style="display:inline-flex;align-items:stretch">
              <a href="${slicerLinks[pref].url}" class="btn btn-ghost btn-xs" title="Open in ${slicerLinks[pref].name}" style="color:var(--accent-purple);font-weight:600;font-size:0.7rem;border:1px solid var(--accent-purple);border-right:none;padding:3px 8px;border-radius:4px 0 0 4px;line-height:1;white-space:nowrap;display:inline-flex;align-items:center;gap:5px">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                OPEN IN ${slicerLinks[pref].name.toUpperCase()}
              </a>
              <div class="dropdown">
                <button class="btn btn-ghost btn-xs" style="color:var(--accent-purple);border:1px solid var(--accent-purple);padding:3px 6px;border-radius:0 4px 4px 0;height:100%;display:flex;align-items:center"><svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg></button>
                <div class="dropdown-content">
                  <div class="dropdown-header">Other Slicers</div>
                  ${Object.entries(slicerLinks).filter(([k]) => k !== pref).map(([_, s]) => `<a href="${s.url}">${s.name}</a>`).join('')}
                </div>
              </div>
            </div>
          `;
        } else {
          slicerBtnHtml = `
            <div class="dropdown" style="display:inline-block">
              <button class="btn btn-ghost btn-xs" title="Open in Slicer" style="color:var(--accent-purple);font-weight:600;font-size:0.7rem;border:1px solid var(--accent-purple);padding:3px 8px;border-radius:4px;line-height:1;white-space:nowrap;display:inline-flex;align-items:center;gap:5px">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                OPEN IN SLICER
                <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
              </button>
              <div class="dropdown-content">
                <div class="dropdown-header">Open in Slicer</div>
                ${Object.values(slicerLinks).map(s => `<a href="${s.url}">${s.name}</a>`).join('')}
              </div>
            </div>
          `;
        }
      }

      const hasBottomBar = (canEdit && !isPreview && canBePreview) || canSlice;

      return `
      <div class="file-item-card" style="padding:10px 14px;border-bottom:1px solid var(--border);transition:background var(--transition)">
        <!-- Top Row: Icon, File Details, Quick Action Buttons -->
        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px">
          <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1">
            ${this.fileTypeIcon(f.file_type)}
            <div style="min-width:0;flex:1">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                <span class="file-name" style="font-weight:600;font-size:0.85rem;color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%" title="${this.esc(f.original_name)}">${this.esc(f.original_name)}</span>
                ${isPreview ? `<span class="badge badge-primary badge-xs" style="font-size:0.65rem;padding:2px 6px;background:color-mix(in srgb, var(--accent-cyan) 15%, transparent);color:var(--accent-cyan);border:1px solid color-mix(in srgb, var(--accent-cyan) 30%, transparent);display:inline-flex;align-items:center;gap:3px"><svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>${isImage ? 'Cover Image' : 'Primary 3D'}</span>` : ''}
              </div>
              <div class="file-meta" style="font-size:0.72rem;color:var(--text-muted);display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-top:2px">
                <span>${this.formatSize(f.file_size)}</span>
                <span>·</span>
                <span>${this.formatDateShort(f.uploaded_at)}</span>
                <span>·</span>
                <span style="display:inline-flex;align-items:center;gap:3px">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-1px;opacity:0.8"><circle cx="12" cy="7" r="4"/><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/></svg>
                  ${this.esc(f.uploader_name || 'System')}
                </span>
              </div>
            </div>
          </div>
          <!-- Quick Actions: 3D Preview Eye, Download, Delete -->
          <div style="display:flex;align-items:center;gap:5px;flex-shrink:0">
            ${(is3D || isGcode) ? `<button class="file-action-btn preview" onclick="event.stopPropagation();App.previewStl(${model.id},${this.jsArg(f.url || '/uploads/'+f.filename)}, ${this.jsArg(f.file_type)})" title="Preview 3D / G-Code"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg></button>` : ''}
            <a href="/api/files/${f.id}/download" class="file-action-btn" title="Download file"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg></a>
            ${canEdit ? `<button class="file-action-btn delete" onclick="event.stopPropagation();App.confirmDeleteFile(${f.id},${this.jsArg(f.original_name || f.filename)},${model.id})" title="Delete file"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg></button>` : ''}
          </div>
        </div>

        <!-- Optional Bottom Action Bar (Slicer / Set Preview / Set Cover) -->
        ${hasBottomBar ? `
        <div style="display:flex;align-items:center;gap:6px;margin-top:8px;padding-top:8px;border-top:1px dashed color-mix(in srgb, var(--tint) 6%, transparent);flex-wrap:wrap">
          ${(canEdit && !isPreview && canBePreview) ? `<button class="btn btn-ghost btn-xs" style="color:var(--text-secondary);font-size:0.7rem;border:1px solid var(--border);padding:3px 8px;border-radius:4px;display:inline-flex;align-items:center;gap:4px;transition:all var(--transition)" onclick="event.stopPropagation();App.setPreviewFile(${model.id}, ${f.id})" title="${isImage ? 'Set this image as model cover thumbnail' : 'Use this file as model 3D preview'}"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>${isImage ? 'Set as Cover' : 'Set as Preview'}</button>` : ''}
          ${slicerBtnHtml}
        </div>` : ''}
      </div>`;
    }).join('');

    const docsHtml = (model.files || []).filter(f => f.file_type === 'document').map(f => {
      return `
      <div class="file-item">
        <div class="file-type-icon" style="background:color-mix(in srgb, var(--doc) 20%, transparent);color:var(--doc);width:36px;height:36px;border-radius:8px;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:0.7rem">DOC</div>
        <div class="file-info">
          <div class="file-name">${this.esc(f.original_name)}</div>
          <div class="file-meta" style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-top:2px">
            <span>${this.formatSize(f.file_size)}</span>
            <span>·</span>
            <span>${this.formatDate(f.uploaded_at)}</span>
            <span>·</span>
            <span style="display:inline-flex;align-items:center;gap:3px">
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
              ${this.esc(f.uploader_name || 'System')}
            </span>
          </div>
        </div>
        <div class="file-actions" style="display:flex;gap:4px;align-items:center">
          <a href="/api/files/${f.id}/download" target="_blank" class="btn btn-ghost" style="padding:6px;color:var(--accent-cyan)" title="View Document"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg></a>
          ${canEdit ? `<button class="btn btn-ghost" style="padding:6px;color:var(--error)" onclick="event.stopPropagation();App.confirmDeleteFile(${f.id},${this.jsArg(f.original_name || f.filename)},${model.id})" title="Delete"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg></button>` : ''}
        </div>
      </div>`;
    }).join('');

    const printsHtml = (model.prints || []).map(p => `
      <div class="print-item">
        <div class="print-status ${p.successful ? 'success' : 'failed'}"></div>
        <div class="print-info">
          <div class="print-material">${this.esc(p.material_name || 'Unknown material')} ${p.successful ? '' : '<span style="color:var(--error);font-size:.75rem"> — Failed</span>'}</div>
          <div class="print-date">${this.formatDate(p.printed_at)}</div>
          ${p.notes ? `<div class="print-notes">${this.esc(p.notes)}</div>` : ''}
        </div>
        ${canEdit ? `<button class="btn btn-ghost" style="padding:6px;color:var(--error)" onclick="App.deletePrint(${p.id},${model.id})" title="Delete"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg></button>` : ''}
      </div>
    `).join('');

    const breadcrumbs = `
      <div class="breadcrumbs">
        <a href="#/models">Library</a>
        <span>/</span>
        ${model.category_id ? `<a href="#/models?category=${model.category_id}">${this.esc(model.category_name)}</a><span>/</span>` : ''}
        <span class="current">${this.esc(model.name)}</span>
      </div>
    `;

    const versionAlertBanner = (!model.is_latest_version && model.latest_version) ? `
      <div class="version-alert-banner" style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 18px;margin-bottom:18px;background:color-mix(in srgb, var(--warning) 12%, transparent);border:1px solid color-mix(in srgb, var(--warning) 30%, transparent);border-radius:8px;color:var(--text-primary)">
        <div style="display:flex;align-items:center;gap:12px">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color:var(--warning);flex-shrink:0"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
          <div>
            <div style="font-weight:700;font-size:0.875rem">You are viewing an older version of this model</div>
            <div style="font-size:0.78rem;color:var(--text-secondary);margin-top:2px">A newer version is available: <strong style="color:var(--text-primary)">${this.escapeHtml(model.latest_version.name)}</strong> (${this.formatDateShort(model.latest_version.created_at)})</div>
          </div>
        </div>
        <a href="#/models/${model.latest_version.id}" class="btn btn-primary btn-sm" style="display:inline-flex;align-items:center;gap:6px;white-space:nowrap;font-weight:600;text-decoration:none">
          View Latest Version →
        </a>
      </div>
    ` : '';

    return `
      ${breadcrumbs}
      ${versionAlertBanner}
      <div class="detail-header">
        <div>
          <div class="detail-title">${this.escapeHtml(model.name)}</div>
          <div class="detail-meta">${cat} ${collectionBadges} ${printed}</div>
        </div>
        <div class="detail-actions">
          ${(App.currentUser && model.files && model.files.length > 0) ? `
          <a href="/api/models/${model.id}/download" class="btn btn-secondary btn-sm" download title="Download all files as .zip" style="display:inline-flex;align-items:center;gap:5px;text-decoration:none;white-space:nowrap">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            Download All (.zip)
          </a>` : ''}
          ${canEdit ? `
          <button class="btn btn-secondary btn-sm" onclick="App.showShareModal(${model.id})" title="Share Model">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>
            Share
          </button>
          <button class="btn btn-secondary btn-sm" onclick="App.addToProject(${model.id})" title="Add to Collection">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
            Collection
          </button>
          <button class="btn btn-secondary btn-sm" onclick="App.showCreateVersion(${model.id})">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            New Version
          </button>
          <button class="btn btn-secondary btn-sm" onclick="App.showEditModel(${model.id})">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
            Edit
          </button>
          ${UI.can('changeModelOwner') ? `
          <button class="btn btn-secondary btn-sm" onclick="App.showChangeOwner(${model.id})" title="Hand this model to another account">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><polyline points="17 11 19 13 23 9"/></svg>
            Change Owner
          </button>` : ''}
          ` : ''}
          ${this.canDeleteModel(model) ? `
          <button class="btn btn-danger btn-sm" onclick="App.confirmDeleteModel(${model.id})">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>
            Delete
          </button>
          ` : ''}
        </div>
      </div>

      <div class="detail-layout">
        <div>
          ${viewerHtml}
          ${model.description ? `
          <div class="glass-panel" style="margin-bottom:24px">
            <div class="panel-header"><div class="panel-title"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:6px"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>Description</div></div>
            <div class="panel-body"><div class="detail-description">${this.renderMarkdown(model.description)}</div></div>
          </div>` : ''}
          ${(tags || sourceLink || credits || customFields) ? `
          <div class="glass-panel" style="margin-bottom:24px">
            <div class="panel-header"><div class="panel-title"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:6px"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>Tags & Links</div></div>
            <div class="panel-body">
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                ${credits}
                ${customFields}
                ${tags}
                ${sourceLink}
              </div>
            </div>
          </div>` : ''}
          ${canEdit ? this.aiSuggestSlot(model) : ''}
        </div>

        <div>
          ${gcodeHtml}
          ${threeMfInfoHtml}
          <div class="glass-panel" id="bed-check-panel" style="margin-bottom:16px;display:none"></div>
          <div class="glass-panel">
            <div class="panel-header">
              <div class="panel-title"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:6px"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>Print History</div>
              ${canEdit ? `<button class="btn btn-secondary btn-sm" onclick="App.showLogPrint(${model.id})">+ Log Print</button>` : ''}
            </div>
            <div class="panel-body">
              <div class="print-history-list">
                ${printsHtml || '<div style="color:var(--text-muted);font-size:.875rem;text-align:center;padding:16px 0">No prints recorded yet</div>'}
              </div>
            </div>
          </div>

          <div class="glass-panel" style="margin-top:16px">
            <div class="panel-header" style="border-bottom:1px solid var(--border);padding:0">
              <div style="display:flex;width:100%;align-items:center;">
                <div style="display:flex;gap:20px;padding:16px 16px 0 16px;flex:1">
                  <div onclick="App.switchFilesTab(event, 'files')" style="font-size:0.95rem;font-weight:600;line-height:1.4;padding-bottom:12px;cursor:pointer;border-bottom:2px solid var(--accent-cyan);color:var(--text-primary);display:inline-flex;align-items:center;gap:6px">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/></svg>
                    Files (${model.files?.filter(f => f.file_type !== 'document').length || 0})
                  </div>
                  ${docsHtml ? `<div onclick="App.switchFilesTab(event, 'docs')" style="font-size:0.95rem;font-weight:600;line-height:1.4;padding-bottom:12px;cursor:pointer;border-bottom:2px solid transparent;color:var(--text-muted);display:inline-flex;align-items:center;gap:6px">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                    Documentation (${model.files?.filter(f => f.file_type === 'document').length || 0})
                  </div>` : ''}
                </div>
                <div style="padding:12px 16px;display:flex;gap:8px;align-items:center">
                  ${canEdit ? `<button class="btn btn-primary btn-xs" onclick="App.showUploadFiles(${model.id})" style="display:inline-flex;align-items:center;gap:4px"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>Upload</button>` : ''}
                </div>
              </div>
            </div>
            <div class="panel-body no-pad" style="overflow:visible">
              <div id="tab-content-files">
                ${filesHtml || '<div class="empty-state" style="padding:30px"><div class="empty-state-text">No files yet</div><div class="empty-state-sub">Upload STL, Gcode, or 3MF files</div></div>'}
              </div>
              ${docsHtml ? `
              <div id="tab-content-docs" style="display:none">
                ${docsHtml}
              </div>` : ''}
            </div>
          </div>

          ${model.versions?.length ? `
          <div class="glass-panel" style="margin-top:16px">
            <div class="panel-header"><div class="panel-title"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle;margin-right:6px"><path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"/></svg>Other Versions</div></div>
            <div class="panel-body no-pad">
              ${model.versions.map(v => {
                const badge = v.is_latest
                  ? '<span class="badge" style="background:color-mix(in srgb, var(--success) 15%, transparent);color:var(--success);border:1px solid color-mix(in srgb, var(--success) 30%, transparent);font-size:0.65rem;padding:1px 5px;margin-left:6px">LATEST</span>'
                  : (v.is_newer
                    ? '<span class="badge" style="background:color-mix(in srgb, var(--accent-cyan) 15%, transparent);color:var(--accent-cyan);border:1px solid color-mix(in srgb, var(--accent-cyan) 30%, transparent);font-size:0.65rem;padding:1px 5px;margin-left:6px">NEWER</span>'
                    : '<span class="badge" style="background:color-mix(in srgb, var(--neutral) 15%, transparent);color:var(--neutral);border:1px solid color-mix(in srgb, var(--neutral) 30%, transparent);font-size:0.65rem;padding:1px 5px;margin-left:6px">OLDER</span>');
                return `
                <div class="activity-item" style="cursor:pointer;padding:12px" onclick="App.navigate('/models/${v.id}')">
                  <div style="flex:1">
                    <div style="font-weight:600;font-size:.85rem;display:flex;align-items:center">${this.escapeHtml(v.name)} ${badge}</div>
                    <div style="font-size:.7rem;color:var(--text-muted)">${this.formatDateShort(v.created_at)} · ${v.file_count || 0} files</div>
                  </div>
                  <div style="color:var(--accent-cyan);font-size:.8rem">View →</div>
                </div>`;
              }).join('')}
            </div>
          </div>` : ''}
          ${model.print_tips ? `
          <div class="glass-panel" style="margin-top:16px">
            <div class="panel-header"><div class="panel-title"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:6px"><path d="M9 18h6"/><path d="M10 22h4"/><path d="M15.09 14c.18-.98.65-1.74 1.41-2.5A4.65 4.65 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .23 2.23 1.5 3.5.76.76 1.23 1.52 1.41 2.5"/></svg>Print Tips</div></div>
            <div class="panel-body"><div class="detail-tips">${this.renderMarkdown(model.print_tips)}</div></div>
          </div>` : ''}
        </div>
      </div>`;
  },

  // ── Create/Edit Model Form ──
  /** A model's custom fields as [key, value] pairs, from the JSON text or object the API gives. */
  customMetaEntries(model) {
    let meta = model && model.custom_meta;
    if (typeof meta === 'string') { try { meta = JSON.parse(meta || '{}'); } catch (e) { meta = {}; } }
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return [];
    return Object.entries(meta)
      .map(([k, v]) => [String(k).trim(), v == null ? '' : (typeof v === 'object' ? JSON.stringify(v) : String(v))])
      .filter(([k]) => k);
  },

  /** One row of the Custom Fields part of the model form. */
  customMetaRow(key = '', value = '') {
    return `<div class="custom-meta-row" style="display:flex;gap:8px;margin-bottom:8px">
      <input type="text" class="form-input" name="meta_keys[]" maxlength="100" placeholder="Field (e.g. Designer)" value="${this.escapeHtml(key)}" style="flex:1">
      <input type="text" class="form-input" name="meta_values[]" maxlength="1000" placeholder="Value" value="${this.escapeHtml(value)}" style="flex:2">
      <button type="button" class="btn btn-ghost btn-sm" onclick="this.parentElement.remove()" title="Remove this field" aria-label="Remove this field">✕</button>
    </div>`;
  },

  modelForm(model = null, categories = [], tags = []) {
    const isEdit = !!model;
    const selTags = model?.tags?.map(t => t.id) || [];
    const catOptions = categories.map(c =>
      `<option value="${c.id}" ${model?.category_id == c.id ? 'selected' : ''}>${this.esc(c.name)}</option>`
    ).join('');
    const tagCheckboxes = tags.map(t =>
      `<label class="tag-pill-checkbox">
        <input type="checkbox" name="tags" value="${t.id}" ${selTags.includes(t.id) ? 'checked' : ''}>
        <span class="tag-pill">${this.esc(t.name)}</span>
      </label>`
    ).join('');

    return `
      <form id="model-form" onsubmit="App.handleModelSubmit(event,${model?.id || 'null'})">
        ${!isEdit ? `
        <div class="form-group">
          <label class="form-label">Files (optional)</label>
          <div class="upload-zone" id="create-upload-zone" onclick="document.getElementById('create-file-input').click()"
            ondragover="event.preventDefault();this.classList.add('dragover')"
            ondragleave="this.classList.remove('dragover')"
            ondrop="event.preventDefault();this.classList.remove('dragover');App.handleCreateFileDrop(event)">
            <div class="upload-zone-icon" style="color:var(--accent-cyan);opacity:0.8"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg></div>
            <div class="upload-zone-text"><strong>Click to browse</strong> or drag & drop files</div>
            <div style="color:var(--text-muted);font-size:.7rem;margin-top:4px">STL · Gcode · BGCODE · 3MF · OBJ · STEP · F3D · Images · Documents</div>
            <input type="file" id="create-file-input" multiple accept=".stl,.gcode,.bgcode,.3mf,.obj,.mtl,.step,.stp,.amf,.glb,.gltf,.bin,.ply,.f3d,.png,.jpg,.jpeg,.gif,.webp,.pdf,.txt,.md" onchange="App.handleCreateFileSelect(event)">
          </div>
          <div id="create-file-list" class="upload-file-list" style="display:none"></div>
          <div id="ai-draft-box" style="display:none;margin-top:10px">
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
              <button type="button" class="btn btn-secondary btn-sm" id="ai-draft-btn" onclick="App.suggestDraft()">${this.aiIcon(14)}Suggest with AI</button>
              <span id="ai-draft-providers">${this.aiProviderButtons("App.suggestDraft('PROVIDER')")}</span>
              <span id="ai-draft-status" style="font-size:.78rem;color:var(--text-muted)"></span>
            </div>
          </div>
          <div id="create-upload-progress" style="margin-top:12px"></div>
        </div>` : ''}
        <div class="form-group">
          <label class="form-label">Name *</label>
          <input class="form-input" name="name" required value="${this.esc(model?.name || '')}" placeholder="e.g. Phone Stand v2" id="model-name-input">
          <div id="ai-name-suggestion" style="display:none;margin-top:6px;font-size:.78rem"></div>
        </div>
        <div class="form-group">
          <label class="form-label">Category</label>
          <select class="form-select" name="category_id">
            <option value="">No category</option>${catOptions}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Source URL (optional)</label>
          <input class="form-input" type="url" name="source_url" value="${this.esc(model?.source_url || '')}" placeholder="e.g. https://www.printables.com/...">
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
          <div class="form-group">
            <label class="form-label">Creator (optional)</label>
            <input class="form-input" type="text" name="creator" maxlength="200" value="${this.escapeHtml(model?.creator || '')}" placeholder="Who designed it">
          </div>
          <div class="form-group">
            <label class="form-label">License (optional)</label>
            <input class="form-input" type="text" name="license" maxlength="200" value="${this.escapeHtml(model?.license || '')}" placeholder="e.g. CC BY-SA 4.0" list="license-suggestions">
            <datalist id="license-suggestions">${['CC BY 4.0', 'CC BY-SA 4.0', 'CC BY-NC 4.0', 'CC BY-NC-SA 4.0', 'CC BY-ND 4.0', 'CC BY-NC-ND 4.0', 'CC0 1.0', 'GPL 3.0', 'MIT', 'Standard Digital File License'].map(l => `<option value="${l}">`).join('')}</datalist>
          </div>
        </div>
        <div class="form-group">
          <label class="form-label">Custom Fields (optional)</label>
          <div id="custom-meta-container">${this.customMetaEntries(model).map(([k, v]) => this.customMetaRow(k, v)).join('')}</div>
          <button type="button" class="btn btn-secondary btn-sm" id="add-custom-field-btn" onclick="App.addCustomMetaField()">+ Add Field</button>
        </div>
        <div class="form-group">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
            <label class="form-label" style="margin-bottom:0">Description (Markdown)</label>
            <div style="display:flex;gap:4px">
              <button type="button" class="btn btn-ghost btn-xs active" id="desc-tab-write" onclick="App.toggleDescTab('write')" style="padding:2px 8px;font-size:0.75rem">Write</button>
              <button type="button" class="btn btn-ghost btn-xs" id="desc-tab-preview" onclick="App.toggleDescTab('preview')" style="padding:2px 8px;font-size:0.75rem">Preview</button>
            </div>
          </div>
          <textarea class="form-textarea" id="model-description-input" name="description" placeholder="Describe this model using Markdown formatting, lists, links, images..." rows="4">${this.esc(model?.description || '')}</textarea>
          <div id="model-description-preview" class="glass-panel" style="display:none;padding:12px;min-height:90px;max-height:220px;overflow-y:auto;background:var(--bg-input)"></div>
        </div>
        <div class="form-group">
          <label class="form-label">Print Tips</label>
          <textarea class="form-textarea" name="print_tips" placeholder="Recommended settings, supports needed, etc...">${this.esc(model?.print_tips || '')}</textarea>
        </div>
        <div class="form-group">
          <label class="form-label">Tags</label>
          <div id="model-tags-container" style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:8px">
            ${tagCheckboxes}
          </div>
          <div class="add-inline" style="max-width:250px;margin-top:4px">
            <input type="text" id="new-tag-input" class="form-input" placeholder="Add new tag..." onkeydown="if(event.key==='Enter'){event.preventDefault();App.addInlineTag();}">
            <button type="button" class="btn btn-secondary btn-sm" onclick="App.addInlineTag()">Add</button>
          </div>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary" id="model-submit-btn">${isEdit ? 'Save Changes' : 'Create Model'}</button>
        </div>
      </form>`;
  },

  // ── Upload Files Form ──
  uploadForm(modelId) {
    return `
      <div class="upload-zone" id="upload-zone" onclick="document.getElementById('file-input').click()"
        ondragover="event.preventDefault();this.classList.add('dragover')"
        ondragleave="this.classList.remove('dragover')"
        ondrop="event.preventDefault();this.classList.remove('dragover');App.handleFileDrop(event,${modelId})">
        <div class="upload-zone-icon" style="color:var(--accent-cyan);opacity:0.8"><svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg></div>
        <div class="upload-zone-text"><strong>Click to browse</strong> or drag & drop files</div>
        <div style="color:var(--text-muted);font-size:.75rem;margin-top:6px">STL · Gcode · BGCODE · 3MF · OBJ · STEP · F3D · Images · Documents</div>
        <input type="file" id="file-input" multiple accept=".stl,.gcode,.bgcode,.3mf,.obj,.mtl,.step,.stp,.amf,.glb,.gltf,.bin,.ply,.f3d,.png,.jpg,.jpeg,.gif,.webp,.pdf,.txt,.md" onchange="App.handleFileSelect(event,${modelId})">
      </div>
      <div id="upload-progress" style="margin-top:14px"></div>`;
  },

  // ── Log Print Form ──
  printForm(modelId, materials = []) {
    const matOptions = materials.map(m =>
      `<option value="${m.id}">${this.esc(m.name)}${m.is_preset ? '' : ' (custom)'}</option>`
    ).join('');

    return `
      <form id="print-form" onsubmit="App.handlePrintSubmit(event,${modelId})">
        <div class="form-row">
          <div class="form-group">
            <label class="form-label">Material</label>
            <select class="form-select" name="material_id">${matOptions}</select>
          </div>
          <div class="form-group">
            <label class="form-label">Date</label>
            <input class="form-input" type="date" name="printed_at" value="${new Date().toISOString().split('T')[0]}">
          </div>
        </div>
        <div class="form-group">
          <label class="form-checkbox" style="font-weight:600">
            <input type="checkbox" name="successful" checked> Successful print
          </label>
        </div>
        <div class="form-group">
          <label class="form-label">Notes (optional)</label>
          <textarea class="form-textarea" name="notes" placeholder="Print settings, observations..." rows="2"></textarea>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Log Print</button>
        </div>
      </form>`;
  },

  // Admins hand a model to another account (#48). users: the accounts from /api/users.
  changeOwnerForm(model = {}, users = []) {
    const current = (users || []).find(u => Number(u.id) === Number(model.user_id));
    const currentText = current
      ? `It belongs to <strong>${this.escapeHtml(current.username)}</strong> now.`
      : 'It has no owner now, so only admins can change it.';
    const options = (users || []).map(u =>
      `<option value="${Number(u.id)}" ${current && Number(u.id) === Number(current.id) ? 'selected' : ''}>${this.escapeHtml(u.username)}${!this.canEditSomeModels(u) ? ' (can\'t change models)' : ''}</option>`
    ).join('');
    return `
      <form id="change-owner-form" onsubmit="App.handleChangeOwner(event, ${Number(model.id)})">
        <div style="margin-bottom:16px;color:var(--text-secondary);font-size:.875rem">
          Only the account that owns a model, and admins, can change it. ${currentText}
        </div>
        <div class="form-group">
          <label class="form-label">New owner</label>
          <select class="form-select" name="user_id" required>
            ${current ? '' : '<option value="" selected disabled>Choose an account</option>'}
            ${options}
          </select>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Change Owner</button>
        </div>
      </form>`;
  },

  // ── Delete Confirmations ──
  deleteModelForm(id, name) {
    const safeName = this.escapeHtml(name || '');
    return `
      <form id="delete-model-form" onsubmit="App.handleDeleteModel(event, ${id})">
        <div style="margin-bottom: 20px; color: var(--text-secondary)">
          Are you sure you want to delete <strong>"${safeName}"</strong>?<br>
          This will remove the model, all its files, and print history from LayerLoft.
        </div>
        <div class="form-group" style="padding: 12px; background: color-mix(in srgb, var(--error) 10%, transparent); border-radius: 6px; border: 1px solid color-mix(in srgb, var(--error) 20%, transparent)">
          <label class="form-checkbox" style="color: var(--error); font-weight: 600; margin: 0">
            <input type="checkbox" name="delete_disk"> 
            Also delete LayerLoft's copies in the store
            <span style="display:block;font-weight:400;font-size:0.75rem;color:var(--text-muted);margin-top:4px">Files outside the store, like the originals you imported from, are never deleted.</span>
          </label>
        </div>
        <div class="form-actions" style="margin-top: 24px">
          <button type="button" class="btn btn-secondary" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-danger">Delete Model</button>
        </div>
      </form>
    `;
  },

  deleteFileForm(fileId, filename, modelId) {
    return `
      <form id="delete-file-form" onsubmit="App.handleDeleteFile(event, ${fileId}, ${modelId})">
        <div style="margin-bottom: 20px; color: var(--text-secondary)">
          Are you sure you want to delete <strong>"${this.esc(filename)}"</strong> from LayerLoft?
        </div>
        <div class="form-group" style="padding: 12px; background: color-mix(in srgb, var(--error) 10%, transparent); border-radius: 6px; border: 1px solid color-mix(in srgb, var(--error) 20%, transparent)">
          <label class="form-checkbox" style="color: var(--error); font-weight: 600; margin: 0">
            <input type="checkbox" name="delete_disk"> 
            Also delete LayerLoft's copy in the store
            <span style="display:block;font-weight:400;font-size:0.75rem;color:var(--text-muted);margin-top:4px">Files outside the store, like the originals you imported from, are never deleted.</span>
          </label>
        </div>
        <div class="form-actions" style="margin-top: 24px">
          <button type="button" class="btn btn-secondary" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-danger">Delete File</button>
        </div>
      </form>
    `;
  },

  // ── Toolbar ──
  toolbar(categories = [], tags = [], users = [], activeFormat = 'all') {
    const catOpts = categories.map(c => `<option value="${c.id}">${this.esc(c.name)}</option>`).join('');
    const tagOpts = tags.map(t => `<option value="${t.id}">${this.esc(t.name)}</option>`).join('');
    const userOpts = users.map(u => `<option value="${u.id}">${this.esc(u.username)}</option>`).join('');
    const formats = [
      { id: 'all', label: 'All' },
      { id: 'stl', label: 'STL' },
      { id: '3mf', label: '3MF' },
      { id: 'step', label: 'STEP' },
      { id: 'gcode', label: 'G-Code' },
      { id: 'obj', label: 'OBJ' },
      { id: 'amf', label: 'AMF' },
      { id: 'gltf', label: 'glTF' },
      { id: 'ply', label: 'PLY' }
    ];
    const formatPills = formats.map(f =>
      `<button type="button" id="pill-format-${f.id}" class="format-pill ${activeFormat === f.id ? 'active' : ''}" onclick="App.setFormatFilter('${f.id}', this)">${f.label}</button>`
    ).join('');

    return `
      <div class="toolbar models-toolbar">
        <div class="search-box">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          <input type="text" placeholder="Search models, tags, categories..." id="search-input" oninput="App.handleSearch(this.value)">
        </div>
        <select class="filter-select" id="filter-category" onchange="App.handleFilter()">
          <option value="">All Categories</option>
          <option value="uncategorized">⚠ Uncategorized</option>
          ${catOpts}
        </select>
        <select class="filter-select" id="filter-tag" onchange="App.handleFilter()">
          <option value="">All Tags</option>
          <option value="untagged">⚠ Untagged</option>
          ${tagOpts}
        </select>
        <select class="filter-select" id="filter-user" onchange="App.handleFilter()">
          <option value="">All Users</option>${userOpts}
        </select>
        <select class="filter-select" id="filter-printed" onchange="App.handleFilter()">
          <option value="">All Status</option>
          <option value="true">Printed</option>
          <option value="false">Not Printed</option>
        </select>
        ${this.fitsFilterSelect()}
        <select class="filter-select" id="filter-sort" onchange="App.handleFilter()">
          <option value="updated">Last Updated</option>
          <option value="created">Date Created</option>
          <option value="name">Name</option>
          <option value="prints">Most Printed</option>
          <option value="size">Size (largest first)</option>
          <option value="creator">Creator (A to Z)</option>
        </select>
        <select class="filter-select" id="filter-limit" onchange="App.handleFilter()">
          <option value="24">24 per page</option>
          <option value="48">48 per page</option>
          <option value="96">96 per page</option>
        </select>
        <div class="toolbar-view-modes">
          <button class="btn btn-ghost btn-sm" id="view-mode-grid" onclick="App.setViewMode('grid')" title="Grid View" style="padding:8px">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7"></rect><rect x="14" y="3" width="7" height="7"></rect><rect x="14" y="14" width="7" height="7"></rect><rect x="3" y="14" width="7" height="7"></rect></svg>
          </button>
          <button class="btn btn-ghost btn-sm" id="view-mode-list" onclick="App.setViewMode('list')" title="List View" style="padding:8px">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"></line><line x1="8" y1="12" x2="21" y2="12"></line><line x1="8" y1="18" x2="21" y2="18"></line><line x1="3" y1="6" x2="3.01" y2="6"></line><line x1="3" y1="12" x2="3.01" y2="12"></line><line x1="3" y1="18" x2="3.01" y2="18"></line></svg>
          </button>
          <button class="btn btn-ghost btn-sm" id="view-mode-folders" onclick="App.setLibraryView('folder')" title="Folders View" aria-label="Folders View" style="padding:8px">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>
          </button>
        </div>
        <button class="btn btn-secondary btn-sm" onclick="App.selectAll()">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-right:4px"><polyline points="9 11 12 14 22 4"></polyline><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path></svg>
          Select All
        </button>
        <button class="btn btn-secondary btn-sm" id="import-folder-btn" onclick="App.openFolderImport()" title="Copy models from a folder or USB drive into LayerLoft's own library">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-right:4px"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path><polyline points="12 11 12 17"></polyline><polyline points="9 14 12 17 15 14"></polyline></svg>
          Import Folder
        </button>
        <button class="btn btn-secondary btn-sm" id="check-library-btn" onclick="App.checkLibrary()" title="Check that every file in LayerLoft's library is still in the store">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-right:4px"><path d="M9 11l3 3L22 4"></path><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path></svg>
          Check Library
        </button>
        <div class="format-filter-bar" style="width:100%;display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:10px;border-top:1px solid var(--border);flex-wrap:wrap">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <span style="font-size:0.75rem;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.04em;margin-right:2px">Format:</span>
            ${formatPills}
          </div>
          <div id="library-summary-stats" style="font-size:0.8rem;color:var(--text-muted);font-weight:500;margin-left:auto"></div>
          <button type="button" class="btn btn-secondary btn-sm btn-collection-action" id="save-smart-search-btn" style="display:none" onclick="App.saveSearchAsSmartCollection()" title="Make a smart collection that always holds the models this search finds">${this.smartIcon(13)} Save search as smart collection</button>
        </div>
      </div>`;
  },

  // ── Pagination ──
  pagination(totalPages, currentPage) {
    if (totalPages <= 1) return '';
    
    let buttons = '';
    const maxButtons = 5;
    let startPage = Math.max(1, currentPage - Math.floor(maxButtons / 2));
    let endPage = Math.min(totalPages, startPage + maxButtons - 1);

    if (endPage - startPage + 1 < maxButtons) {
      startPage = Math.max(1, endPage - maxButtons + 1);
    }

    // Always render Prev button to prevent UI jumping
    const prevDisabled = currentPage <= 1 ? 'disabled style="opacity:0.3;cursor:default"' : `onclick="App.goToPage(${currentPage - 1})"`;
    buttons += `<button class="btn btn-secondary btn-sm" ${prevDisabled}>← Prev</button>`;

    if (startPage > 1) {
      buttons += `<button class="btn btn-secondary btn-sm" onclick="App.goToPage(1)">1</button>`;
      if (startPage > 2) buttons += `<span style="padding: 4px 8px; color: var(--text-muted)">...</span>`;
    }

    for (let i = startPage; i <= endPage; i++) {
      const activeClass = i === currentPage ? 'btn-primary' : 'btn-secondary';
      buttons += `<button class="btn ${activeClass} btn-sm" onclick="App.goToPage(${i})">${i}</button>`;
    }

    if (endPage < totalPages) {
      if (endPage < totalPages - 1) buttons += `<span style="padding: 4px 8px; color: var(--text-muted)">...</span>`;
      buttons += `<button class="btn btn-secondary btn-sm" onclick="App.goToPage(${totalPages})">${totalPages}</button>`;
    }

    // Always render Next button to prevent UI jumping
    const nextDisabled = currentPage >= totalPages ? 'disabled style="opacity:0.3;cursor:default"' : `onclick="App.goToPage(${currentPage + 1})"`;
    buttons += `<button class="btn btn-secondary btn-sm" ${nextDisabled}>Next →</button>`;

    return `
      <div class="pagination-container" style="display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; margin-top: 32px; padding-bottom: 24px;">
        ${buttons}
      </div>
    `;
  },

  // ── Settings panels ──
  /** Words for the Categories, Tags and Materials tabs, by tab. */
  TAXONOMY_WORDS: {
    categories: { title: 'Categories', one: 'category', none: 'No categories yet.', uses: n => `${n} ${n === 1 ? 'model' : 'models'}`, usesNone: 'No models', deleteNote: n => n ? `${n} ${n === 1 ? 'model loses' : 'models lose'} this category and ${n === 1 ? 'goes' : 'go'} back to no category. The models stay.` : 'No model uses it.' },
    tags: { title: 'Tags', one: 'tag', none: 'No tags yet.', uses: n => `${n} ${n === 1 ? 'model' : 'models'}`, usesNone: 'No models', deleteNote: n => n ? `It is taken off ${n} ${n === 1 ? 'model' : 'models'}. The models stay.` : 'No model uses it.' },
    materials: { title: 'Materials', one: 'material', none: 'No materials yet.', uses: n => `Used in ${n} ${n === 1 ? 'print' : 'prints'}`, usesNone: 'Not used yet', deleteNote: n => n ? `${n} logged ${n === 1 ? 'print keeps' : 'prints keep'} their entry, without a material.` : 'No logged print uses it.' }
  },

  /**
   * The Categories, Tags or Materials tab: a header with the count and (for admins) an
   * Add box, then the list with Edit and Delete on each row. `type` is the tab's name.
   */
  taxonomyTab(type, items = [], { isAdmin = false } = {}) {
    const w = this.TAXONOMY_WORDS[type];
    const iconMap = {
      categories: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>',
      tags: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"></path><line x1="7" y1="7" x2="7.01" y2="7"/></svg>',
      materials: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2L2 7l10 5 10-5-10-5z"></path><path d="M2 17l10 5 10-5"></path><path d="M2 12l10 5 10-5"></path></svg>'
    };
    // A category's Add box has a color button that opens the color picker under it.
    const colorInput = type === 'categories' ? `
            <button type="button" class="taxonomy-color color-picker-toggle" aria-expanded="false" aria-controls="add-${type}-color-panel" title="Color for the new category" aria-label="Color for the new category">
              <span class="taxonomy-color-dot" data-color-of="add-${type}-color" style="background:#8b5cf6"></span>
              <svg class="color-picker-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>
            </button>` : '';
    const colorPanel = type === 'categories' ? `
          <div class="taxonomy-add-color" id="add-${type}-color-panel" hidden>
            ${this.colorPicker({ id: `add-${type}-color`, value: '#8b5cf6', label: 'Color for the new category' })}
          </div>` : '';
    const def = (() => { try { return localStorage.getItem('gv_default_material') || 'PLA'; } catch (e) { return 'PLA'; } })();
    const defaultMat = type === 'materials' ? `
        <div class="form-group taxonomy-default">
          <label class="form-label" for="default-material-select">Default material for new prints</label>
          <select class="form-select" id="default-material-select" onchange="App.setDefaultMaterial(this.value)">
            ${items.map(m => {
              const isSel = String(m.id) === String(def) || String(m.name).toLowerCase() === String(def).toLowerCase();
              return `<option value="${this.escapeHtml(m.id)}" ${isSel ? 'selected' : ''}>${this.esc(m.name)}</option>`;
            }).join('')}
          </select>
          <p class="form-hint">Picked first when you log a print. Saved in this browser.</p>
        </div>` : '';
    const filter = items.length > 8 ? `
        <input type="search" class="form-input taxonomy-filter" id="filter-${type}-input" placeholder="Find a ${w.one}" aria-label="Find a ${w.one}" oninput="App.filterTaxonomyList(this)">` : '';
    return `
      <div class="glass-panel taxonomy-panel" data-taxonomy="${type}">
        <div class="panel-header">
          <div class="panel-title">${iconMap[type] || ''}${w.title}</div>
          <span class="taxonomy-count">${items.length}</span>
        </div>
        <div class="panel-body">
          ${defaultMat}
          ${isAdmin ? `
          <div class="taxonomy-add">
            <div class="add-inline">
              <input class="form-input" id="add-${type}-input" maxlength="100" placeholder="New ${w.one} name" aria-label="New ${w.one} name" onkeydown="if (event.key === 'Enter') { event.preventDefault(); App.addSettingsItem('${type}'); }">
              ${colorInput}
              <button type="button" class="btn btn-primary btn-sm" onclick="App.addSettingsItem('${type}')">Add</button>
            </div>
            ${colorPanel}
          </div>` : ''}
          ${filter}
          <div class="taxonomy-list-box">${this.taxonomyList(type, items, { isAdmin })}</div>
        </div>
      </div>`;
  },

  /** The rows of the Categories, Tags or Materials tab. */
  taxonomyList(type, items = [], { isAdmin = false } = {}) {
    const w = this.TAXONOMY_WORDS[type];
    if (!items.length) return `<div class="taxonomy-empty">${w.none}${isAdmin ? ` Add one above.` : ''}</div>`;
    const rows = items.map(item => {
      const n = Number(type === 'materials' ? item.usage_count : item.model_count) || 0;
      const color = type === 'categories' ? `<span class="color-dot" style="background:${this.esc(item.color || '#8b5cf6')}"></span>` : '';
      const preset = item.is_preset ? '<span class="printer-chip" title="Comes with LayerLoft">Built in</span>' : '';
      const canChange = isAdmin && !(type === 'materials' && item.is_preset);
      return `
        <div class="settings-item taxonomy-item" data-id="${this.escapeHtml(item.id)}" data-name="${this.escapeHtml(String(item.name).toLowerCase())}">
          <div class="taxonomy-item-main">
            <span class="settings-item-name">${color}<span>${this.esc(item.name)}</span>${preset}</span>
            <span class="taxonomy-uses">${n ? w.uses(n) : w.usesNone}</span>
          </div>
          ${canChange ? `
          <div class="settings-item-actions printer-item-actions">
            <button type="button" class="btn btn-secondary btn-sm" title="Edit ${this.escapeHtml(item.name)}" onclick="App.editSettingsItem('${type}', ${Number(item.id)})">Edit</button>
            <button type="button" class="btn btn-ghost btn-sm printer-delete-btn" title="Delete ${this.escapeHtml(item.name)}" onclick="App.deleteSettingsItem('${type}', ${Number(item.id)})">Delete</button>
          </div>` : ''}
        </div>`;
    }).join('');
    return `<div class="settings-list taxonomy-list">${rows}</div><div class="taxonomy-empty" data-filter-empty hidden>No match.</div>`;
  },

  /** The Edit pop-up for a category, tag or material. */
  taxonomyForm(type, item) {
    const w = this.TAXONOMY_WORDS[type];
    const n = Number(type === 'materials' ? item.usage_count : item.model_count) || 0;
    const note = type === 'materials'
      ? (n ? `The ${n} logged ${n === 1 ? 'print' : 'prints'} that use it show the new name.` : '')
      : (n ? `The ${n} ${n === 1 ? 'model' : 'models'} with this ${w.one} keep it, under the new name.` : '');
    const rulesNote = type === 'materials' ? '' : ' Automatic sorting rules that name the old name keep using it until you change them.';
    return `
      <form id="taxonomy-form" class="taxonomy-form" onsubmit="App.handleSaveSettingsItem(event, '${type}', ${Number(item.id)})" novalidate>
        <div class="form-group">
          <label class="form-label" for="taxonomy-name">Name</label>
          <input id="taxonomy-name" type="text" name="name" required maxlength="100" class="form-input" value="${this.escapeHtml(item.name)}">
        </div>
        ${type === 'categories' ? `
        <div class="form-group">
          <span class="form-label" id="taxonomy-color-label">Color</span>
          ${this.colorPicker({ id: 'taxonomy-color', name: 'color', value: item.color || '#8b5cf6', label: 'Color' })}
        </div>` : ''}
        ${note || rulesNote ? `<p class="form-hint">${note}${rulesNote}</p>` : ''}
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Save</button>
        </div>
      </form>`;
  },

  // ── Color picker (a category's color) ──
  // LayerLoft's own picker instead of the browser's: the chosen color with its name
  // and hex code on top, then a Custom color button, then the preset colors. Custom
  // color shows Hue, Saturation and Lightness sliders and a hex box, set to the
  // chosen color, in place of the presets; the button then reads Preset colors. The color is kept
  // in a hidden input with the given id and name, so a form reads it like any field.
  // ColorPicker (at the end of this file) makes it work.

  /** The preset colors, as [hex, name]. */
  COLOR_PRESETS: [
    ['#ef4444', 'Red'], ['#f97316', 'Orange'], ['#f59e0b', 'Amber'], ['#eab308', 'Yellow'],
    ['#84cc16', 'Lime'], ['#22c55e', 'Green'], ['#10b981', 'Emerald'], ['#14b8a6', 'Teal'],
    ['#06b6d4', 'Cyan'], ['#0ea5e9', 'Sky'], ['#3b82f6', 'Blue'], ['#6366f1', 'Indigo'],
    ['#8b5cf6', 'Violet'], ['#a855f7', 'Purple'], ['#ec4899', 'Pink'], ['#f43f5e', 'Rose'],
    ['#78716c', 'Stone'], ['#64748b', 'Slate']
  ],

  /**
   * The color picker's HTML. `id` and `name` go on the hidden input that holds the
   * color; `label` names the picker for screen readers.
   */
  colorPicker({ id, name = '', value, label = 'Color' } = {}) {
    const hex = ColorPicker.normalize(value) || '#8b5cf6';
    const preset = this.COLOR_PRESETS.find(([h]) => h === hex);
    const check = '<svg class="color-swatch-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="5 12.5 10 17.5 19 7"/></svg>';
    const swatches = this.COLOR_PRESETS.map(([h, n]) => {
      const on = h === hex;
      return `<button type="button" class="color-swatch${on ? ' selected' : ''}" role="radio" aria-checked="${on}" tabindex="${on || (!preset && h === this.COLOR_PRESETS[0][0]) ? 0 : -1}" data-color="${h}" title="${n}" aria-label="${n}" style="--swatch:${h};--swatch-ink:${ColorPicker.inkFor(h)}">${check}</button>`;
    }).join('');
    const hsl = ColorPicker.hexToHsl(hex);
    // The Saturation and Lightness tracks show the colors they would give.
    const tracks = {
      h: '',
      s: `linear-gradient(to right, hsl(${hsl.h} 0% ${hsl.l}%), hsl(${hsl.h} 100% ${hsl.l}%))`,
      l: `linear-gradient(to right, hsl(0 0% 0%), hsl(${hsl.h} ${hsl.s}% 50%), hsl(0 0% 100%))`
    };
    const slider = (key, text, max, val) => `
          <label class="color-slider">
            <span class="color-slider-label">${text}<span class="color-slider-value" data-value="${key}">${val}${key === 'h' ? '°' : '%'}</span></span>
            <input type="range" class="color-range color-range-${key}" min="0" max="${max}" step="1" value="${val}" aria-label="${text}"${tracks[key] ? ` style="--track:${tracks[key]}"` : ''}>
          </label>`;
    return `
      <div class="color-picker${preset ? '' : ' is-custom'}" data-color-picker id="${this.escapeHtml(id)}-picker">
        <input type="hidden" id="${this.escapeHtml(id)}"${name ? ` name="${this.escapeHtml(name)}"` : ''} value="${hex}">
        <div class="color-picker-current">
          <span class="color-picker-preview" style="background:${hex}"></span>
          <span class="color-picker-text">
            <span class="color-picker-name">${preset ? preset[1] : 'Custom color'}</span>
            <span class="color-picker-hex">${hex.toUpperCase()}</span>
          </span>
        </div>
        <button type="button" class="color-picker-custom-btn${preset ? '' : ' selected'}" aria-expanded="${!preset}" aria-controls="${this.escapeHtml(id)}-custom">
          <span class="color-picker-rainbow" aria-hidden="true"></span>
          <span class="color-picker-custom-label">${preset ? 'Custom color' : 'Preset colors'}</span>
        </button>
        <div class="color-picker-swatches" role="radiogroup" aria-label="${this.escapeHtml(label)}"${preset ? '' : ' hidden'}>${swatches}</div>
        <div class="color-picker-custom" id="${this.escapeHtml(id)}-custom"${preset ? ' hidden' : ''}>
          ${slider('h', 'Hue', 360, hsl.h)}
          ${slider('s', 'Saturation', 100, hsl.s)}
          ${slider('l', 'Lightness', 100, hsl.l)}
          <label class="color-hex-field">
            <span class="color-slider-label">Hex code</span>
            <input type="text" class="form-input color-hex-input" value="${hex}" maxlength="7" spellcheck="false" autocomplete="off" aria-label="Hex code" placeholder="#8b5cf6">
          </label>
          <p class="form-hint color-hex-hint">Type a code like #8b5cf6, or drag the sliders.</p>
        </div>
      </div>`;
  },

  // ── Settings > Users & Roles ──
  // A list of accounts in the printer tab's row style, with an Invite button that
  // opens a pop-up. Changing a role or deleting an account only redraws the list.

  /** The roles as they came, for before /api/roles has answered. The Owner is in the
   *  guide only: it is always the first account, and nobody can be made the Owner. */
  OWNER_ROLE: ['owner', 'Owner', 'The first account. Everything with no limits, also showing saved keys and resetting LayerLoft. It can\'t be deleted or changed'],
  USER_ROLES: [
    ['admin', 'Admin', 'Everything, including Settings and other accounts, except what only the Owner can do'],
    ['uploader', 'Uploader', 'Adds models and changes the ones their account added'],
    ['viewer', 'Viewer', 'Looks at and downloads models, and can add their own printers']
  ],

  /** /api/roles's answer, or the roles as they came when there is none. */
  rolesInfoOrDefault(info) {
    if (info && Array.isArray(info.roles)) return info;
    const roles = [this.OWNER_ROLE, ...this.USER_ROLES].map(([id, name, description]) => ({ id, name, description, builtIn: true, locked: id === 'owner', permissions: this.ROLE_PERMISSIONS[id] || [], canGive: id !== 'owner' }));
    return { permissions: [], roles, canEdit: false };
  },

  /** The Users & Roles tab. `meId` is the logged-in account's id; `rolesInfo` is /api/roles's answer. */
  usersTab(users = [], { meId = null, rolesInfo = null } = {}) {
    const info = this.rolesInfoOrDefault(rolesInfo);
    const icon = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>';
    return `
      <div class="glass-panel users-panel">
        <div class="panel-header">
          <div class="panel-title">${icon}Users &amp; Roles <span class="taxonomy-count users-count">${users.length}</span></div>
          <button type="button" class="btn btn-primary btn-sm" onclick="App.openInviteForm()">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            Invite
          </button>
        </div>
        <div class="panel-body">
          <ul class="users-roles-guide">
            ${info.roles.map(r => `<li><strong>${this.esc(r.name)}:</strong> ${this.esc(r.description || this.rolePermissionSummary(r, info))}</li>`).join('')}
          </ul>
          <div id="users-list-box">${this.usersList(users, { meId, rolesInfo: info })}</div>
        </div>
      </div>
      ${info.canEdit ? `<div id="roles-panel-box">${this.rolesPanel(info)}</div>` : ''}`;
  },

  /** "3 of 16 permissions", "Every permission" or "No permissions". */
  rolePermissionSummary(role, info) {
    const total = (info && info.permissions && info.permissions.length) || this.ROLE_PERMISSIONS.owner.length;
    const n = (role.permissions || []).length;
    if (role.id === 'owner' || n >= total) return 'Every permission';
    if (!n) return 'No permissions: looks only';
    return `${n} of ${total} permissions`;
  },

  /** The account rows: the Owner (the first account) first, then by username. */
  usersList(users = [], { meId = null, rolesInfo = null } = {}) {
    if (!users.length) return '<div class="taxonomy-empty">No accounts yet.</div>';
    const info = this.rolesInfoOrDefault(rolesInfo);
    const meIsOwner = App.currentUser && App.currentUser.role === 'owner';
    const myPerms = this.permissionsOf();
    const isOwner = u => u.role === 'owner';
    const sorted = [...users].sort((a, b) => (isOwner(a) ? -1 : isOwner(b) ? 1 : String(a.username).localeCompare(String(b.username), undefined, { sensitivity: 'base' })));
    const rows = sorted.map(u => {
      const id = Number(u.id);
      const owner = isOwner(u);
      const isMe = meId != null && id === Number(meId);
      const role = u.role === 'user' ? 'uploader' : u.role;
      const current = info.roles.find(r => r.id === role);
      // Someone who isn't the Owner may change or delete only an account whose role
      // has nothing theirs lacks, and not their own (the server checks the same).
      const mayManage = meIsOwner || (!isMe && (!current || current.permissions.every(p => myPerms.includes(p))));
      const initial = String(u.username || '?').trim().charAt(0).toUpperCase() || '?';
      const chips = [
        owner ? '<span class="printer-chip user-chip-owner" title="The first account. It can do everything, its role can\'t be changed and it can\'t be deleted.">Owner</span>' : '',
        isMe ? '<span class="printer-chip user-chip-me">You</span>' : ''
      ].join('');
      const givable = info.roles.filter(r => r.id !== 'owner' && (r.canGive !== false || r.id === role));
      const roleControl = owner || !mayManage
        ? `<span class="user-role-fixed">${this.esc(current ? current.name : this.roleName(role))}</span>`
        : `<select class="form-select user-role-select" aria-label="Role of ${this.escapeHtml(u.username)}" onchange="App.changeUserRole(${id}, this)">
            ${givable.map(r => `<option value="${this.escapeHtml(r.id)}" ${role === r.id ? 'selected' : ''}>${this.esc(r.name)}</option>`).join('')}
          </select>`;
      const canDelete = !owner && !isMe && mayManage;
      return `
        <div class="settings-item user-item" data-user-id="${id}">
          <span class="user-avatar" aria-hidden="true">${this.esc(initial)}</span>
          <div class="user-item-main">
            <div class="user-item-name"><span class="user-name">${this.esc(u.username)}</span>${chips}</div>
            <div class="user-item-email">${u.email ? this.esc(u.email) : 'No email'}</div>
          </div>
          <div class="settings-item-actions user-item-actions">
            ${roleControl}
            ${canDelete ? `<button type="button" class="btn btn-ghost btn-sm printer-delete-btn" title="Delete ${this.escapeHtml(u.username)}" onclick="App.deleteUser(${id})">Delete</button>` : ''}
          </div>
        </div>`;
    }).join('');
    return `<div class="settings-list users-list">${rows}</div>`;
  },

  /** The Owner's Roles panel: every role with what it may do, Add role, Edit and Delete. */
  rolesPanel(info) {
    const icon = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>';
    const rows = info.roles.map(r => {
      const count = r.userCount != null ? `${r.userCount} ${r.userCount === 1 ? 'account' : 'accounts'}` : '';
      const chip = r.id === 'owner' ? '<span class="printer-chip user-chip-owner">Locked</span>' : r.builtIn ? '<span class="printer-chip">Built in</span>' : '';
      const id = this.escapeHtml(r.id);
      return `
        <div class="settings-item role-item" data-role-id="${id}">
          <div class="user-item-main">
            <div class="user-item-name"><span class="role-name">${this.esc(r.name)}</span>${chip}</div>
            <div class="user-item-email">${this.esc(this.rolePermissionSummary(r, info))}${count ? ` · ${count}` : ''}</div>
          </div>
          <div class="settings-item-actions">
            ${r.id === 'owner' ? '' : `<button type="button" class="btn btn-ghost btn-sm" title="Edit ${this.escapeHtml(r.name)}" onclick="App.openRoleForm('${id}')">Edit</button>`}
            ${r.builtIn ? '' : `<button type="button" class="btn btn-ghost btn-sm printer-delete-btn" title="Delete ${this.escapeHtml(r.name)}" onclick="App.deleteRole('${id}')">Delete</button>`}
          </div>
        </div>`;
    }).join('');
    return `
      <div class="glass-panel roles-panel" style="margin-top:24px">
        <div class="panel-header">
          <div class="panel-title">${icon}Roles <span class="taxonomy-count roles-count">${info.roles.length}</span></div>
          <button type="button" class="btn btn-primary btn-sm" onclick="App.openRoleForm()">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            Add role
          </button>
        </div>
        <div class="panel-body">
          <p class="form-hint" style="margin-top:0">Choose what each role may do. The Owner always has everything. Admin, Uploader and Viewer can't be renamed or deleted: new accounts start as Uploaders, and an account whose role you delete becomes a Viewer.</p>
          <div class="settings-list roles-list">${rows}</div>
        </div>
      </div>`;
  },

  /** The Add role / Edit role pop-up's form, with a checkbox for each permission. */
  roleForm(role, info) {
    const isNew = !role;
    const r = role || { id: '', name: '', description: '', permissions: [], builtIn: false };
    const groups = [];
    for (const p of info.permissions || []) {
      let g = groups.find(x => x.name === p.group);
      if (!g) groups.push(g = { name: p.group, items: [] });
      g.items.push(p);
    }
    const grid = groups.map(g => `
      <fieldset class="role-permission-group">
        <legend>${this.esc(g.name)}</legend>
        ${g.items.map(p => `
          <label class="role-permission">
            <input type="checkbox" name="permissions" value="${this.escapeHtml(p.key)}" ${r.permissions.includes(p.key) ? 'checked' : ''}>
            <span><strong>${this.esc(p.label)}</strong><small>${this.esc(p.description)}</small></span>
          </label>`).join('')}
      </fieldset>`).join('');
    return `
      <form id="role-form" class="role-form" data-role-id="${this.escapeHtml(r.id)}" onsubmit="App.saveRole(event)" novalidate>
        <div class="form-group">
          <label class="form-label" for="role-name">Name</label>
          <input id="role-name" name="name" class="form-input" maxlength="40" required value="${this.escapeHtml(r.name)}" ${r.builtIn ? 'readonly title="A built-in role keeps its name"' : ''} placeholder="Printer operator" autocomplete="off">
        </div>
        <div class="form-group">
          <label class="form-label" for="role-description">Description <span class="form-hint">(optional)</span></label>
          <input id="role-description" name="description" class="form-input" maxlength="200" value="${this.escapeHtml(r.description || '')}" placeholder="What this role is for" autocomplete="off">
        </div>
        <div class="role-permission-grid">${grid}</div>
        <div class="form-actions">
          ${r.builtIn ? `<button type="button" class="btn btn-ghost" onclick="App.resetRole('${this.escapeHtml(r.id)}')">Put back as it came</button>` : ''}
          <button type="button" class="btn btn-secondary" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">${isNew ? 'Add role' : 'Save'}</button>
        </div>
      </form>`;
  },

  /** The Invite pop-up's form. */
  inviteForm() {
    return `
      <form id="invite-form" class="invite-form" onsubmit="App.handleInviteUser(event)" novalidate>
        <div class="form-group">
          <label class="form-label" for="invite-email">Email address</label>
          <input id="invite-email" type="email" name="email" required maxlength="254" class="form-input" placeholder="name@example.com" autocomplete="off">
          <p class="form-hint">The new account starts as an Uploader; you can change its role after it signs up. The invite works for 7 days.</p>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Send invite</button>
        </div>
      </form>`;
  },

  /** Shown in the Invite pop-up when no email went out, so the admin can pass the link on. */
  inviteLinkPanel(email, link, emailError = '') {
    const why = !emailError || /not configured/i.test(emailError)
      ? 'Email isn\'t set up in <strong>Settings &gt; SMTP &amp; Mail</strong>, so no email went out.'
      : `LayerLoft couldn't send the email (${this.esc(emailError)}).`;
    return `
      <div class="invite-result">
        <p class="invite-result-text">${why} Send this link to <strong>${this.esc(email)}</strong> yourself. It works for 7 days, and only with that email address.</p>
        <div class="invite-link-row">
          <input id="invite-link" class="form-input" type="text" readonly value="${this.escapeHtml(link)}" aria-label="Invite link" onfocus="this.select()">
          <button type="button" class="btn btn-secondary btn-sm" onclick="App.copyInviteLink()">Copy</button>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-primary" onclick="App.closeModal()">Done</button>
        </div>
      </div>`;
  },

  // ── Dashboard sections ──
  recentModels(models) {
    if (!models.length) return '<div style="color:var(--text-muted);padding:8px 0;font-size:.875rem">No models yet</div>';
    return models.map(m => `
      <div class="activity-item" style="cursor:pointer" onclick="App.navigate('/models/${m.id}')">
        <div class="activity-dot" style="background:${this.esc(m.category_color || 'var(--text-muted)')}"></div>
        <div style="flex:1;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${this.escapeHtml(m.name)}">${this.esc(m.name)}</div>
        <span style="font-size:.75rem;color:var(--text-muted)">${this.formatDateShort(m.created_at)}</span>
      </div>`).join('');
  },

  recentPrints(prints) {
    if (!prints.length) return '<div style="color:var(--text-muted);padding:8px 0;font-size:.875rem">No prints logged yet</div>';
    return prints.map(p => `
      <div class="activity-item" style="cursor:pointer" onclick="App.navigate('/models/${p.model_id}')">
        <div class="print-status ${p.successful ? 'success' : 'failed'}"></div>
        <div style="flex:1"><span style="font-weight:500">${this.esc(p.model_name)}</span> <span style="color:var(--text-muted);font-size:.8rem">— ${this.esc(p.material_name || 'Unknown')}</span></div>
        <span style="font-size:.75rem;color:var(--text-muted)">${this.formatDateShort(p.printed_at)}</span>
      </div>`).join('');
  },

  materialChart(usage) {
    if (!usage.length) return '<div style="color:var(--text-muted);padding:8px 0;font-size:.875rem">No data yet</div>';
    const max = Math.max(...usage.map(u => u.count));
    return usage.map(u => `
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px">
        <span style="width:50px;font-size:.8rem;font-weight:600;text-align:right">${this.esc(u.name)}</span>
        <div style="flex:1;height:24px;background:var(--bg-input);border-radius:6px;overflow:hidden">
          <div style="height:100%;width:${(u.count/max)*100}%;background:var(--accent-gradient);border-radius:6px;transition:width .5s ease"></div>
        </div>
        <span style="font-size:.75rem;color:var(--text-muted);width:24px">${u.count}</span>
      </div>`).join('');
  },

  loginForm(allowRegistration = false, oidcConfig = null, notice = '') {
    const oidc = oidcConfig || (typeof App !== 'undefined' && App.publicConfig) || {};
    const oidcEnabled = oidc.oidc_enabled === true || oidc.oidc_enabled === 'true';
    const oidcLabel = oidc.oidc_button_label || 'Single Sign-On';

    return `
      <form onsubmit="App.handleLogin(event)" class="form-grid">
        ${notice ? `<div class="login-notice" style="grid-column:1 / -1;padding:10px 14px;border-radius:var(--radius-md);background:var(--bg-input);border:1px solid var(--border-hover);color:var(--text-primary);font-size:.875rem">${this.escapeHtml(notice)}</div>` : ''}
        ${oidcEnabled ? `
          <div style="grid-column: 1 / -1; margin-bottom: 4px;">
            <a href="/api/auth/oidc/login" class="btn btn-secondary" style="width: 100%; display: flex; align-items: center; justify-content: center; gap: 10px; padding: 11px 16px; font-weight: 600; text-decoration: none; border-radius: var(--radius-md); background: var(--bg-secondary); border: 1px solid var(--border); color: var(--text-primary); transition: all 0.2s ease;">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color: var(--accent-cyan);">
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
                <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
              </svg>
              <span>${this.escapeHtml(oidcLabel)}</span>
            </a>
            <div style="display: flex; align-items: center; margin: 18px 0 14px 0; gap: 12px;">
              <div style="flex: 1; height: 1px; background: var(--border);"></div>
              <span style="font-size: 0.72rem; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.5px; font-weight: 600;">or password</span>
              <div style="flex: 1; height: 1px; background: var(--border);"></div>
            </div>
          </div>
        ` : ''}
        <div class="form-group">
          <label>Username or Email</label>
          <input type="text" name="username" required placeholder="Enter username or email" class="form-input">
        </div>
        <div class="form-group">
          <label>Password</label>
          <input type="password" name="password" required placeholder="Enter password" class="form-input">
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:20px">
          <div style="display:flex; flex-direction:column; gap:4px">
            ${allowRegistration ? `<a href="#" onclick="event.preventDefault();App.showRegister()" style="font-size:.85rem;color:var(--accent-cyan)">No account? Register</a>` : ''}
            <a href="#" onclick="event.preventDefault();App.showForgotPassword()" style="font-size:.75rem;color:var(--text-muted)">Forgot password?</a>
          </div>
          <button type="submit" class="btn btn-primary">Login</button>
        </div>
      </form>`;
  },

  registerForm(token = '') {
    return `
      <form onsubmit="App.handleRegister(event)" class="form-grid">
        <input type="hidden" name="token" value="${this.esc(token)}">
        <div class="form-group">
          <label>Username</label>
          <input type="text" name="username" required placeholder="Choose username" class="form-input">
        </div>
        <div class="form-group">
          <label>Email</label>
          <input type="email" name="email" required placeholder="Your email address" class="form-input">
        </div>
        <div class="form-group">
          <label>Password</label>
          <input type="password" name="password" required placeholder="Choose password" class="form-input">
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:20px">
          <a href="#" onclick="event.preventDefault();App.showLogin()" style="font-size:.85rem;color:var(--accent-cyan)">Already have an account? Login</a>
          <button type="submit" class="btn btn-primary">Register</button>
        </div>
      </form>`;
  },

  forgotPasswordForm() {
    return `
      <form onsubmit="App.handleForgotPassword(event)" class="form-grid">
        <p style="color:var(--text-secondary);font-size:.85rem;margin-bottom:16px">Enter your email and we'll send you a reset link.</p>
        <div class="form-group">
          <label>Email</label>
          <input type="email" name="email" required placeholder="Your email address" class="form-input">
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:20px">
          <a href="#" onclick="event.preventDefault();App.showLogin()" style="font-size:.85rem;color:var(--accent-cyan)">Back to Login</a>
          <button type="submit" class="btn btn-primary">Send Link</button>
        </div>
      </form>`;
  },

  resetPasswordForm(token) {
    return `
      <form onsubmit="App.handleResetPassword(event)" class="form-grid">
        <input type="hidden" name="token" value="${this.esc(token)}">
        <div class="form-group">
          <label>New Password</label>
          <input type="password" name="password" required placeholder="Enter new password" class="form-input">
        </div>
        <div class="form-group">
          <label>Confirm Password</label>
          <input type="password" name="confirm" required placeholder="Confirm new password" class="form-input">
        </div>
        <div style="display:flex;justify-content:flex-end;margin-top:20px">
          <button type="submit" class="btn btn-primary">Reset Password</button>
        </div>
      </form>`;
  },

  // Common printers and their build volume (width x depth x max height, in mm),
  // for the preset list on the printer form (issue #58). Rectangular beds only.
  // Sizes from each maker's own spec page. Older models stay in the list because
  // people still own them. The list shows one group per maker, in this order
  // (makers A to Z, then each maker's models).
  PRINTER_PRESETS: [
    { maker: 'Anycubic', name: 'Anycubic Kobra S1', bed_width: 250, bed_depth: 250, bed_height: 250 },
    { maker: 'Bambu Lab', name: 'Bambu Lab A1', bed_width: 256, bed_depth: 256, bed_height: 256 },
    { maker: 'Bambu Lab', name: 'Bambu Lab A1 mini', bed_width: 180, bed_depth: 180, bed_height: 180 },
    { maker: 'Bambu Lab', name: 'Bambu Lab P1S', bed_width: 256, bed_depth: 256, bed_height: 256 },
    { maker: 'Bambu Lab', name: 'Bambu Lab P2S', bed_width: 256, bed_depth: 256, bed_height: 256 },
    { maker: 'Bambu Lab', name: 'Bambu Lab X1C', bed_width: 256, bed_depth: 256, bed_height: 256 },
    { maker: 'Bambu Lab', name: 'Bambu Lab H2D', bed_width: 325, bed_depth: 320, bed_height: 325 },
    { maker: 'Bambu Lab', name: 'Bambu Lab H2S', bed_width: 340, bed_depth: 320, bed_height: 340 },
    { maker: 'Creality', name: 'Creality Ender 3', bed_width: 220, bed_depth: 220, bed_height: 250 },
    { maker: 'Creality', name: 'Creality Ender-3 V3 SE', bed_width: 220, bed_depth: 220, bed_height: 250 },
    { maker: 'Creality', name: 'Creality K2 Plus', bed_width: 350, bed_depth: 350, bed_height: 350 },
    { maker: 'Elegoo', name: 'Elegoo Centauri Carbon', bed_width: 256, bed_depth: 256, bed_height: 256 },
    { maker: 'Flashforge', name: 'Flashforge Adventurer 5M', bed_width: 220, bed_depth: 220, bed_height: 220 },
    { maker: 'Flashforge', name: 'Flashforge Adventurer 5M Pro', bed_width: 220, bed_depth: 220, bed_height: 220 },
    { maker: 'Flashforge', name: 'Flashforge AD5X', bed_width: 220, bed_depth: 220, bed_height: 220 },
    { maker: 'Flashforge', name: 'Flashforge Creator 5', bed_width: 256, bed_depth: 256, bed_height: 256 },
    { maker: 'Flashforge', name: 'Flashforge Creator 5 Pro', bed_width: 256, bed_depth: 256, bed_height: 256 },
    { maker: 'Prusa', name: 'Prusa MK4', bed_width: 250, bed_depth: 210, bed_height: 220 },
    { maker: 'Prusa', name: 'Prusa MK4S', bed_width: 250, bed_depth: 210, bed_height: 220 },
    { maker: 'Prusa', name: 'Prusa Core One', bed_width: 250, bed_depth: 220, bed_height: 270 },
    { maker: 'Prusa', name: 'Prusa Core One L', bed_width: 300, bed_depth: 300, bed_height: 330 },
    { maker: 'Prusa', name: 'Prusa XL', bed_width: 360, bed_depth: 360, bed_height: 360 },
    { maker: 'Snapmaker', name: 'Snapmaker U1', bed_width: 270, bed_depth: 270, bed_height: 270 },
    { maker: 'Voron', name: 'Voron 2.4 (250)', bed_width: 250, bed_depth: 250, bed_height: 250 },
    { maker: 'Voron', name: 'Voron 2.4 (300)', bed_width: 300, bed_depth: 300, bed_height: 300 },
    { maker: 'Voron', name: 'Voron 2.4 (350)', bed_width: 350, bed_depth: 350, bed_height: 350 }
  ],

  /** A printer's bed size as "270 × 270 × 270 mm", or '' when it has none. */
  printerBedText(p) {
    if (!p || !(p.bed_width > 0 && p.bed_depth > 0 && p.bed_height > 0)) return '';
    const n = v => String(Math.round(Number(v) * 10) / 10);
    return `${n(p.bed_width)} × ${n(p.bed_depth)} × ${n(p.bed_height)} mm`;
  },

  /**
   * How a printer's temperatures show in the sidebar: 'first' (the first nozzle and
   * the bed, the default), 'all' (every nozzle, then the bed) or 'hidden'. Printers
   * saved by 4.4.2 had two checkboxes instead; hidden wins if both were ticked.
   * The server turns those into this one choice too (server/utils/printers.js).
   */
  printerTempsMode(p) {
    if (!p || typeof p !== 'object') return 'first';
    if (['first', 'all', 'hidden'].includes(p.sidebar_temps)) return p.sidebar_temps;
    if (p.hide_temps === true || p.hide_temps === 'true') return 'hidden';
    if (p.show_all_nozzles === true || p.show_all_nozzles === 'true') return 'all';
    return 'first';
  },

  /**
   * The nozzle heaters in a Moonraker object list, in toolhead order:
   * extruder, extruder1, extruder2... Klipper names every toolhead's heater this way.
   */
  printerExtruders(objects) {
    const names = (Array.isArray(objects) ? objects : []).filter(n => typeof n === 'string' && /^extruder\d*$/.test(n));
    const num = n => (n === 'extruder' ? 0 : Number(n.slice(8)));
    return [...new Set(names)].sort((a, b) => num(a) - num(b));
  },

  /**
   * The sidebar temperature line of a printer: the nozzles, then the bed.
   * One nozzle reads "N: 26°C"; with several, each is numbered by its toolhead
   * (extruder is N1, extruder1 is N2...). `temps` maps a heater's name to its temperature.
   */
  printerTempsHtml(temps = {}, extruders = ['extruder']) {
    const t = v => (typeof v === 'number' && Number.isFinite(v) ? `${Math.round(v)}°C` : '--°C');
    const list = extruders && extruders.length ? extruders : ['extruder'];
    const many = list.length > 1;
    const nozzles = list.map(name => {
      const n = name === 'extruder' ? 1 : Number(name.slice(8)) + 1;
      const label = many ? `N${n}` : 'N';
      return `<span class="nozzle-temp" data-heater="${this.escapeHtml(name)}" title="${many ? `Nozzle ${n}` : 'Nozzle'}">${label}: ${t(temps[name])}</span>`;
    }).join('');
    return `${nozzles}<span class="bed-temp" title="Bed">B: ${t(temps.heater_bed)}</span>`;
  },

  /**
   * How long is left, as "45 min left" or "1 h 12 min left", from how long the print has run
   * and how far along it is (0 to 1). Empty until there is enough progress to guess from.
   */
  printerTimeLeft(durationSeconds, progress) {
    if (!(durationSeconds > 0) || !(progress >= 0.01) || progress >= 1) return '';
    const minutes = Math.max(1, Math.round((durationSeconds * (1 - progress) / progress) / 60));
    if (minutes < 60) return `${minutes} min left`;
    const h = Math.floor(minutes / 60);
    if (h >= 100) return `${h} h left`;
    return `${h} h ${minutes % 60} min left`;
  },

  /**
   * The line under a printer's temperatures in the sidebar while it prints or is paused:
   * the file name, a progress bar with the percent, and the time left. job is what the
   * printer's connection knows ({ state, filename, duration, sdcardProgress, displayProgress }).
   * Returns '' for a printer that is doing nothing.
   */
  printerJobHtml(job = {}) {
    if (!job || (job.state !== 'printing' && job.state !== 'paused')) return '';
    const raw = typeof job.sdcardProgress === 'number' ? job.sdcardProgress : job.displayProgress;
    const progress = typeof raw === 'number' && Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : null;
    const name = String(job.filename || '').split('/').pop().replace(/\.(gcode|bgcode|g|gco)$/i, '') || 'Print';
    const percent = progress === null ? null : Math.floor(progress * 100);
    const left = job.state === 'paused' ? 'Paused' : this.printerTimeLeft(job.duration, progress);
    return `<div class="printer-job-name" title="${this.escapeHtml(job.filename || '')}">${this.escapeHtml(name)}</div>`
      + (percent === null ? '' : `<div class="printer-job-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}"><span style="width:${percent}%"></span></div>`)
      + `<div class="printer-job-info"><span class="printer-job-percent">${percent === null ? '' : percent + '%'}</span><span class="printer-job-left">${this.escapeHtml(left)}</span></div>`;
  },

  /** What a Settings tab shows when its settings can't be loaded (#158), with a Try again button. */
  settingsTabError(err) {
    const why = (err && err.message) || 'unknown error';
    return `
      <div class="glass-panel settings-tab-error" role="alert">
        <div class="panel-header"><div class="panel-title">Couldn't load this tab</div></div>
        <div class="panel-body">
          <p style="margin:0 0 14px;color:var(--text-secondary);font-size:.875rem;line-height:1.5">LayerLoft couldn't get this tab's settings: ${this.esc(why)}. Check that LayerLoft is still running and that you are logged in, then try again.</p>
          <button type="button" class="btn btn-primary btn-sm" data-retry-tab>Try again</button>
        </div>
      </div>`;
  },

  // ── Settings > 3D Printers ──
  // The tab is a list of printers with an Add printer button; Add and Edit open
  // the same form in a pop-up. Saving or deleting only redraws the list.

  /** The 3D Printers tab: the on/off switch, then the list. */
  printersSettingsTab(printers = [], { enabled = true, isConnected = null } = {}) {
    const icon = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>';
    return `
      <div class="glass-panel printers-panel">
        <div class="panel-header">
          <div class="panel-title">${icon}3D Printers</div>
          <button type="button" class="btn btn-primary btn-sm" onclick="App.openPrinterForm()">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            Add printer
          </button>
        </div>
        <div class="panel-body">
          <label class="toggle-card printers-toggle">
            <div class="toggle-card-main">
              <div class="toggle-card-icon">${icon}</div>
              <div class="toggle-card-text">
                <div class="toggle-card-title">Use 3D printers</div>
                <div class="toggle-card-desc">Shows Moonraker (Klipper) printers in the sidebar, lets you send G-code to them, and checks which beds a model fits on.</div>
              </div>
            </div>
            <input type="checkbox" name="enable_printers" value="true" ${enabled ? 'checked' : ''} onchange="App.handleTogglePrinters(this.checked)">
            <span class="toggle-switch"></span>
          </label>
          <p class="printers-off-note" ${enabled ? 'hidden' : ''}>Printers are turned off. They stay saved, but don't show in the sidebar, Send to printer or the bed check until you turn this back on.</p>
          <div id="printers-list-box">${this.printersList(printers, { isConnected })}</div>
        </div>
      </div>`;
  },

  /**
   * The list of saved printers. `isConnected(id)` says whether a printer's sidebar
   * connection is open (true), trying (null) or closed (false).
   */
  printersList(printers = [], { isConnected = null } = {}) {
    if (!printers.length) {
      return `
        <div class="printers-empty">
          <div class="printers-empty-title">No printers added yet</div>
          <p>Add a printer with its bed size for the bed check, a Moonraker address to see it in the sidebar, or both.</p>
          <button type="button" class="btn btn-secondary btn-sm" onclick="App.openPrinterForm()">Add printer</button>
        </div>`;
    }
    const rows = printers.map(p => {
      const bed = this.printerBedText(p);
      const mode = this.printerTempsMode(p);
      const state = !p.url ? 'none' : (isConnected ? isConnected(p.id) : null);
      const status = this.printerStatusHtml(state);
      const chips = [
        bed ? `<span class="printer-chip printer-bed" title="Bed size">Bed ${bed}</span>` : '',
        p.url && mode === 'all' ? '<span class="printer-chip printer-temps-mode">All nozzles shown</span>' : '',
        p.url && mode === 'hidden' ? '<span class="printer-chip printer-temps-mode">Temperatures hidden</span>' : '',
        p.url && (p.has_api_key || p.api_key) ? '<span class="printer-chip">API key saved</span>' : ''
      ].filter(Boolean).join('');
      return `
        <div class="settings-item printer-item" data-printer-id="${this.escapeHtml(p.id)}">
          <div class="printer-item-main">
            <div class="printer-item-name">${status}<span>${this.escapeHtml(p.name)}</span></div>
            <div class="printer-item-meta">
              <span class="printer-url">${p.url ? this.escapeHtml(p.url) : 'No network connection'}</span>
              ${chips}
            </div>
          </div>
          <div class="settings-item-actions printer-item-actions">
            <button type="button" class="btn btn-secondary btn-sm" title="Edit ${this.escapeHtml(p.name)}" onclick="App.editPrinter(${this.jsArg(p.id)})">Edit</button>
            <button type="button" class="btn btn-ghost btn-sm printer-delete-btn" title="Delete ${this.escapeHtml(p.name)}" onclick="App.deletePrinter(${this.jsArg(p.id)})">Delete</button>
          </div>
        </div>`;
    }).join('');
    return `<div class="settings-list printers-list">${rows}</div>`;
  },

  /** A printer row's status dot and words: 'none' (no address), true, false or null (connecting). */
  printerStatusHtml(state) {
    const [key, text] = state === 'none' ? ['none', 'No address, so no live status']
      : state === true ? ['online', 'Connected']
      : state === false ? ['offline', 'Not connected']
      : ['connecting', 'Connecting'];
    return `<span class="printer-status-dot" data-state="${key}" title="${text}" aria-label="${text}" role="img"></span>`;
  },

  /** The Add or Edit printer form, in a pop-up. `editing` is the saved printer, or null to add one. */
  printerForm(editing = null) {
    const e = editing || {};
    const tempsMode = this.printerTempsMode(e);
    const val = v => (v === undefined || v === null) ? '' : this.escapeHtml(String(v));
    // One group per maker; each option's value is its place in PRINTER_PRESETS.
    const makers = [];
    this.PRINTER_PRESETS.forEach((p, i) => {
      let group = makers.find(g => g.maker === p.maker);
      if (!group) makers.push(group = { maker: p.maker, options: [] });
      group.options.push(`<option value="${i}">${this.escapeHtml(p.name)} (${this.printerBedText(p)})</option>`);
    });
    const presets = makers.map(g => `<optgroup label="${this.escapeHtml(g.maker)}">${g.options.join('')}</optgroup>`).join('');
    const hasKey = Boolean(editing && (e.has_api_key || e.api_key));
    return `
      <form id="printer-form" class="printer-form" onsubmit="App.handleSavePrinter(event)" novalidate>
        ${editing ? `<input type="hidden" name="id" value="${val(e.id)}">` : ''}
        <section class="form-section">
          <h4 class="form-section-title">Printer</h4>
          <div class="form-group">
            <label class="form-label" for="printer-preset">Fill in from a common printer (optional)</label>
            <select id="printer-preset" name="preset" class="form-select" onchange="App.applyPrinterPreset(this)">
              <option value="">Choose a printer…</option>
              ${presets}
            </select>
          </div>
          <div class="form-group">
            <label class="form-label" for="printer-name">Name</label>
            <input id="printer-name" type="text" name="name" required maxlength="100" placeholder="Voron 2.4, Ender 3 V3, etc." class="form-input" value="${val(e.name)}">
          </div>
        </section>
        <section class="form-section">
          <h4 class="form-section-title">Bed size</h4>
          <p class="form-hint">Optional. Used by the bed check and the Fits on filter. Fill in all three, in mm.</p>
          <div class="printer-bed-fields">
            <div><label class="form-label" for="printer-bed-width">Width (X)</label><input id="printer-bed-width" type="number" name="bed_width" min="1" max="5000" step="any" aria-label="Bed width in mm" class="form-input" value="${val(e.bed_width)}"></div>
            <div><label class="form-label" for="printer-bed-depth">Depth (Y)</label><input id="printer-bed-depth" type="number" name="bed_depth" min="1" max="5000" step="any" aria-label="Bed depth in mm" class="form-input" value="${val(e.bed_depth)}"></div>
            <div><label class="form-label" for="printer-bed-height">Max height (Z)</label><input id="printer-bed-height" type="number" name="bed_height" min="1" max="5000" step="any" aria-label="Max print height in mm" class="form-input" value="${val(e.bed_height)}"></div>
          </div>
        </section>
        <section class="form-section">
          <h4 class="form-section-title">Network connection</h4>
          <p class="form-hint">Optional. With a Moonraker (Klipper) address, the printer shows in the sidebar and can be sent G-code.</p>
          <div class="form-group">
            <label class="form-label" for="printer-url">Moonraker address</label>
            <input id="printer-url" type="url" name="url" placeholder="http://192.168.1.150:7125" class="form-input" value="${val(e.url)}" oninput="App.updatePrinterFormConnection(this.form)">
          </div>
          <div class="printer-connection-fields" ${e.url ? '' : 'hidden'}>
            <div class="form-group">
              <label class="form-label" for="printer-sidebar-temps">Temperatures in the sidebar</label>
              <select id="printer-sidebar-temps" name="sidebar_temps" class="form-select">
                ${[
                  ['first', 'First nozzle and the bed (N, B)'],
                  ['all', 'Every nozzle and the bed (N1, N2…, B)'],
                  ['hidden', 'Hidden (only whether it is connected)']
                ].map(([v, text]) => `<option value="${v}" ${tempsMode === v ? 'selected' : ''}>${text}</option>`).join('')}
              </select>
              <p class="form-hint">Every nozzle is for printers with more than one toolhead, like the Snapmaker U1.</p>
            </div>
            <div class="form-group">
              <label class="form-label" for="printer-api-key">API key (optional)</label>
              <input id="printer-api-key" type="password" name="api_key" autocomplete="new-password" placeholder="${hasKey ? 'Leave empty to keep the saved key' : 'Only if Moonraker asks for one'}" class="form-input">
              ${hasKey ? `<div class="printer-key-actions"><label class="form-checkbox printer-remove-key"><input type="checkbox" name="remove_api_key" value="true"> Remove the saved API key</label>${this.secretReveal(`printer:${e.id}`, 'key')}</div>` : ''}
            </div>
            <div class="printer-test-row">
              <button type="button" class="btn btn-secondary btn-sm" onclick="App.testPrinterConnection(this.form)">Test connection</button>
              <span class="printer-test-result" role="status"></span>
            </div>
          </div>
        </section>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" onclick="App.dismissModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">${editing ? 'Save printer' : 'Add printer'}</button>
        </div>
      </form>`;
  },

  sendToPrinterForm(fileId, printers = []) {
    const options = printers.map(p => `<option value="${this.esc(p.id)}">${this.esc(p.name)} (${this.esc(p.url)})</option>`).join('');
    // One printer needs no choice: its name is shown and sent as it is.
    const chooser = printers.length === 1
      ? `<input type="hidden" name="printer_id" value="${this.esc(printers[0].id)}"><input type="hidden" name="printer_name" value="${this.esc(printers[0].name)}"><div class="form-group"><label class="form-label">Printer</label><div>${this.esc(printers[0].name)} (${this.esc(printers[0].url)})</div></div>`
      : `<div class="form-group">
          <label class="form-label">Select Printer</label>
          <select class="form-select" name="printer_id">
            ${options}
          </select>
        </div>`;
    return `
      <form onsubmit="App.handleSendToPrinter(event, ${fileId})">
        ${chooser}
        <div class="form-group">
          <label class="form-checkbox"><input type="checkbox" name="start_print" value="true"> Start printing right away</label>
          <p class="form-hint" style="font-size:0.78rem; color:var(--text-muted); margin-top:6px">The printer starts moving as soon as the file is there. Make sure the bed is clear. Nothing starts if the printer is already printing.</p>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Send to Printer</button>
        </div>
      </form>`;
  },

  /**
   * The bar at the end of the User Interface, System & Storage and Security tabs. Every
   * switch and field on those tabs waits for Save, as on the other Settings tabs. The
   * bar stays at the bottom of the window, says whether anything is unsaved, and offers
   * Discard changes; App.watchSettingsForm keeps it up to date.
   */
  settingsSaveBar(label) {
    return `
        <div class="settings-save-bar" data-save-bar>
          <span class="settings-save-status" data-save-status role="status">No unsaved changes</span>
          <div class="settings-save-actions">
            <button type="button" class="btn btn-secondary" data-discard disabled onclick="App.discardSettingsForm(this.form)" aria-label="Discard changes"><span class="label-long">Discard changes</span><span class="label-short">Discard</span></button>
            <button type="submit" class="btn btn-primary" data-save disabled aria-label="${this.escapeHtml(label)}"><span class="label-long">${this.esc(label)}</span><span class="label-short">Save</span></button>
          </div>
        </div>`;
  },

  uiSettingsForm(config = {}) {
    config = config || {};
    const currentTheme = (typeof localStorage !== 'undefined' && localStorage.getItem('gv_theme')) || config.default_theme || 'glass';
    const currentAccent = (typeof localStorage !== 'undefined' && localStorage.getItem('gv_accent')) || config.default_accent || 'blue';
    const currentViewMode = config.library_view_mode || 'grid';
    const currentDensity = (typeof localStorage !== 'undefined' && localStorage.getItem('gv_grid_density')) || 'comfortable';

    return `
      <form onsubmit="App.handleSaveSystemSettings(event)" class="form-grid" data-settings-form="User Interface" data-tab="ui">
        <!-- 1. Theme & Visual Appearance -->
        <div style="grid-column: 1 / -1; margin-bottom: 24px">
          <h3 style="margin-bottom: 6px; font-size: 1.05rem; font-weight: 700; color: var(--text-primary); display: flex; align-items: center; gap: 8px;">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color: var(--accent-cyan)"><circle cx="12" cy="12" r="5"/><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/></svg>
            Theme & Studio Appearance
          </h3>
          <p style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 14px;">Personalize your visual theme and highlight colors across the application.</p>

          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(min(300px, 100%), 1fr)); gap: 28px; background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 20px 22px;">
            <div style="display: flex; flex-direction: column; justify-content: space-between;">
              <div>
                <label style="font-weight: 600; font-size: 0.875rem; color: var(--text-primary); display: block; margin-bottom: 8px;">Application Theme</label>
                <select id="ui-theme-selector" name="default_theme" class="form-input" onchange="App.previewSettingsTheme(this.value)" style="width: 100%; margin-bottom: 8px;">
                  <option value="glass" ${currentTheme === 'glass' ? 'selected' : ''}>Glass / Studio Dark (Default)</option>
                  <option value="industrial" ${currentTheme === 'industrial' ? 'selected' : ''}>Industrial (Monospace High-Contrast)</option>
                  <option value="light" ${currentTheme === 'light' ? 'selected' : ''}>Clean Studio Light</option>
                </select>
              </div>
              <span style="font-size: 0.75rem; color: var(--text-muted); display: block; margin-top: 4px;">You see it right away. Save keeps it, for this browser and as the default for new visitors.</span>
            </div>

            <div style="display: flex; flex-direction: column; justify-content: space-between;">
              <div>
                <label style="font-weight: 600; font-size: 0.875rem; color: var(--text-primary); display: block; margin-bottom: 8px;">Accent Color</label>
                <input type="hidden" name="default_accent" id="setting-default-accent" value="${this.esc(currentAccent)}">
                <div style="display: flex; gap: 12px; align-items: center; flex-wrap: wrap; padding: 6px 2px 8px 2px; min-height: 44px;">
                  <button type="button" class="accent-color-btn" data-accent="blue" style="background:#3b82f6; box-shadow: ${(currentAccent === 'blue' || currentAccent === 'cyan') ? '0 0 0 2px var(--bg-secondary), 0 0 0 4px var(--text-primary)' : 'none'};" onclick="App.previewSettingsAccent('blue')" title="Studio Blue (Default)"></button>
                  <button type="button" class="accent-color-btn" data-accent="emerald" style="background:#10b981; box-shadow: ${(currentAccent === 'emerald' || currentAccent === 'green') ? '0 0 0 2px var(--bg-secondary), 0 0 0 4px var(--text-primary)' : 'none'};" onclick="App.previewSettingsAccent('emerald')" title="Emerald Green"></button>
                  <button type="button" class="accent-color-btn" data-accent="amber" style="background:#f59e0b; box-shadow: ${(currentAccent === 'amber' || currentAccent === 'orange') ? '0 0 0 2px var(--bg-secondary), 0 0 0 4px var(--text-primary)' : 'none'};" onclick="App.previewSettingsAccent('amber')" title="Amber Gold"></button>
                  <button type="button" class="accent-color-btn" data-accent="rose" style="background:#f43f5e; box-shadow: ${(currentAccent === 'rose' || currentAccent === 'red') ? '0 0 0 2px var(--bg-secondary), 0 0 0 4px var(--text-primary)' : 'none'};" onclick="App.previewSettingsAccent('rose')" title="Coral Rose"></button>
                  <button type="button" class="accent-color-btn" data-accent="violet" style="background:#8b5cf6; box-shadow: ${(currentAccent === 'violet' || currentAccent === 'purple') ? '0 0 0 2px var(--bg-secondary), 0 0 0 4px var(--text-primary)' : 'none'};" onclick="App.previewSettingsAccent('violet')" title="Studio Violet"></button>
                  <button type="button" class="accent-color-btn" data-accent="teal" style="background:#14b8a6; box-shadow: ${(currentAccent === 'teal') ? '0 0 0 2px var(--bg-secondary), 0 0 0 4px var(--text-primary)' : 'none'};" onclick="App.previewSettingsAccent('teal')" title="Teal Sage"></button>
                </div>
              </div>
              <span style="font-size: 0.75rem; color: var(--text-muted); display: block; margin-top: 4px;">Used for active navigation tabs, buttons, and badges.</span>
            </div>
          </div>
        </div>

        <!-- 2. Library & Navigation Defaults -->
        <div style="grid-column: 1 / -1; margin-bottom: 24px">
          <h3 style="margin-bottom: 6px; font-size: 1.05rem; font-weight: 700; color: var(--text-primary); display: flex; align-items: center; gap: 8px;">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color: var(--accent-cyan)"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>
            Library View & Navigation Defaults
          </h3>
          <p style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 14px;">Select how your 3D library renders by default and which screen opens at launch.</p>

          <label style="font-weight: 600; font-size: 0.875rem; color: var(--text-primary); display: block; margin-bottom: 8px;">Default Library View Mode</label>
          <p style="font-size:.8rem;color:var(--text-muted);margin:0 0 8px">Each person can still switch with the Grid and Folders buttons on the Models page.</p>
          <input type="hidden" name="library_view_mode" id="setting-library-view-mode" value="${this.esc(currentViewMode)}">
          
          <div class="view-mode-selector-grid" style="margin-bottom: 16px;">
            <div class="view-mode-card ${currentViewMode === 'grid' ? 'active' : ''}" data-mode="grid" onclick="App.selectViewMode('grid')">
              <div class="view-mode-card-header">
                <div class="view-mode-icon" style="background: color-mix(in srgb, var(--accent-cyan) 12%, transparent); color: var(--accent-cyan);">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>
                </div>
                <div class="view-mode-radio"></div>
              </div>
              <div class="view-mode-title">All Models (Flat Grid Gallery)</div>
              <div class="view-mode-desc">Shows every model in one gallery. Best for searching, tag filtering and print status.</div>
            </div>

            <div class="view-mode-card ${currentViewMode === 'folder' ? 'active' : ''}" data-mode="folder" onclick="App.selectViewMode('folder')">
              <div class="view-mode-card-header">
                <div class="view-mode-icon" style="background: color-mix(in srgb, var(--warning) 12%, transparent); color: var(--warning);">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
                </div>
                <div class="view-mode-radio"></div>
              </div>
              <div class="view-mode-title">Folders View (By Category)</div>
              <div class="view-mode-desc">Shows one folder per category, and one per model with its files. Drag a model onto a category to change its category; no files move on disk.</div>
            </div>
          </div>

          <div style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 14px 18px; display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap;">
            <div>
              <div style="font-weight: 600; font-size: 0.875rem; color: var(--text-primary)">Default Landing Page</div>
              <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: 1px;">Determines which section loads when navigating to the root application address.</div>
            </div>
            <select name="default_landing_page" class="form-input" style="min-width: 260px; max-width: 320px;">
              <option value="dashboard" ${(config.default_landing_page || 'dashboard') === 'dashboard' ? 'selected' : ''}>Dashboard (Overview & Metrics)</option>
              <option value="models" ${config.default_landing_page === 'models' ? 'selected' : ''}>All Models (Direct Library Grid)</option>
              <option value="browse" ${config.default_landing_page === 'browse' ? 'selected' : ''}>Folder Explorer (Disk Hierarchy)</option>
              <option value="collections" ${config.default_landing_page === 'collections' ? 'selected' : ''}>Collections (Organized Projects)</option>
            </select>
          </div>
        </div>

        <!-- 3. Module & Feature Toggles -->
        <div style="grid-column: 1 / -1; margin-bottom: 24px">
          <h3 style="margin-bottom: 6px; font-size: 1.05rem; font-weight: 700; color: var(--text-primary); display: flex; align-items: center; gap: 8px;">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color: var(--accent-cyan)"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>
            Module & Feature Toggles
          </h3>
          <p style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 14px;">Toggle sections, taxonomies, and integrated features on or off to tailor your workspace.</p>

          <div class="toggle-grid">
            <!-- 1. Categories -->
            <label class="toggle-card">
              <div class="toggle-card-main">
                <div class="toggle-card-icon">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M4 12h16M4 18h7"/></svg>
                </div>
                <div class="toggle-card-text">
                  <div class="toggle-card-title">Categories Taxonomy</div>
                  <div class="toggle-card-desc">Hierarchical category sorting and sidebar taxonomy.</div>
                </div>
              </div>
              <input type="checkbox" name="enable_categories" value="true" ${config.enable_categories === 'false' || config.enable_categories === false ? '' : 'checked'}>
              <span class="toggle-switch"></span>
            </label>

            <!-- 2. Collections -->
            <label class="toggle-card">
              <div class="toggle-card-main">
                <div class="toggle-card-icon">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
                </div>
                <div class="toggle-card-text">
                  <div class="toggle-card-title">Collections & Projects</div>
                  <div class="toggle-card-desc">Curated multi-part model collections and project binders.</div>
                </div>
              </div>
              <input type="checkbox" name="enable_collections" value="true" ${config.enable_collections === 'false' || config.enable_collections === false ? '' : 'checked'}>
              <span class="toggle-switch"></span>
            </label>

            <!-- 3. Tags -->
            <label class="toggle-card">
              <div class="toggle-card-main">
                <div class="toggle-card-icon">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>
                </div>
                <div class="toggle-card-text">
                  <div class="toggle-card-title">Tags Taxonomy</div>
                  <div class="toggle-card-desc">Freeform labels, model card tag pills, and tag filters.</div>
                </div>
              </div>
              <input type="checkbox" name="enable_tags" value="true" ${config.enable_tags === 'false' || config.enable_tags === false ? '' : 'checked'}>
              <span class="toggle-switch"></span>
            </label>

            <!-- 4. Favorites -->
            <label class="toggle-card">
              <div class="toggle-card-main">
                <div class="toggle-card-icon">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                </div>
                <div class="toggle-card-text">
                  <div class="toggle-card-title">Favorites</div>
                  <div class="toggle-card-desc">Quick-access favorite stars and starred models filter.</div>
                </div>
              </div>
              <input type="checkbox" name="enable_favorites" value="true" ${config.enable_favorites === 'false' || config.enable_favorites === false ? '' : 'checked'}>
              <span class="toggle-switch"></span>
            </label>

            <!-- 5. Folder Explorer -->
            <label class="toggle-card">
              <div class="toggle-card-main">
                <div class="toggle-card-icon">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z"/></svg>
                </div>
                <div class="toggle-card-text">
                  <div class="toggle-card-title">Folders View</div>
                  <div class="toggle-card-desc">The Folders button on the Models page: one folder per category, and one per model.</div>
                </div>
              </div>
              <input type="checkbox" name="enable_browse" value="true" ${config.enable_browse === 'false' || config.enable_browse === false ? '' : 'checked'}>
              <span class="toggle-switch"></span>
            </label>

            <!-- 6. Statistics Dashboard -->
            <label class="toggle-card">
              <div class="toggle-card-main">
                <div class="toggle-card-icon">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>
                </div>
                <div class="toggle-card-text">
                  <div class="toggle-card-title">Statistics Dashboard</div>
                  <div class="toggle-card-desc">Storage metrics, model format stats, and analytics.</div>
                </div>
              </div>
              <input type="checkbox" name="enable_stats" value="true" ${config.enable_stats === 'false' || config.enable_stats === false ? '' : 'checked'}>
              <span class="toggle-switch"></span>
            </label>

            <!-- 7. Format Quick-Pills -->
            <label class="toggle-card">
              <div class="toggle-card-main">
                <div class="toggle-card-icon">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>
                </div>
                <div class="toggle-card-text">
                  <div class="toggle-card-title">Format Quick-Pills</div>
                  <div class="toggle-card-desc">Toolbar quick filters (STL, 3MF, STEP, G-Code, OBJ).</div>
                </div>
              </div>
              <input type="checkbox" name="enable_format_pills" value="true" ${config.enable_format_pills === 'false' || config.enable_format_pills === false ? '' : 'checked'}>
              <span class="toggle-switch"></span>
            </label>

            <!-- 8. Print History & Materials -->
            <label class="toggle-card">
              <div class="toggle-card-main">
                <div class="toggle-card-icon">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
                </div>
                <div class="toggle-card-text">
                  <div class="toggle-card-title">Print History & Materials</div>
                  <div class="toggle-card-desc">Filament spool tracker, print logging, and cost estimates.</div>
                </div>
              </div>
              <input type="checkbox" name="enable_print_history" value="true" ${config.enable_print_history === 'false' || config.enable_print_history === false ? '' : 'checked'}>
              <span class="toggle-switch"></span>
            </label>

            <!-- 9. Public Model Sharing -->
            <label class="toggle-card">
              <div class="toggle-card-main">
                <div class="toggle-card-icon">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>
                </div>
                <div class="toggle-card-text">
                  <div class="toggle-card-title">Public Model Sharing</div>
                  <div class="toggle-card-desc">Generate secure public view & download share links.</div>
                </div>
              </div>
              <input type="checkbox" name="enable_sharing" value="true" ${config.enable_sharing === 'false' || config.enable_sharing === false ? '' : 'checked'}>
              <span class="toggle-switch"></span>
            </label>
          </div>
        </div>

                <!-- 4. Model Cards & Grid Density -->
        <div style="grid-column: 1 / -1; margin-bottom: 24px">
          <h3 style="margin-bottom: 6px; font-size: 1.05rem; font-weight: 700; color: var(--text-primary); display: flex; align-items: center; gap: 8px;">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color: var(--accent-cyan)"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>
            Model Cards & Grid Density
          </h3>
          <p style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 14px;">Adjust model card sizing and choose which metadata elements are displayed on cards.</p>

          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(min(280px, 100%), 1fr)); gap: 16px; margin-bottom: 16px;">
            <div style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 16px;">
              <label style="font-weight: 600; font-size: 0.875rem; color: var(--text-primary); display: block; margin-bottom: 8px;">Gallery Grid Density</label>
              <input type="hidden" name="local_grid_density" id="setting-grid-density" value="${this.esc(currentDensity)}">
              <div class="density-btn-group">
                <button type="button" class="btn btn-sm density-btn ${currentDensity === 'compact' ? 'active' : 'btn-ghost'}" onclick="App.previewSettingsDensity('compact', this)">Compact</button>
                <button type="button" class="btn btn-sm density-btn ${currentDensity === 'comfortable' ? 'active' : 'btn-ghost'}" onclick="App.previewSettingsDensity('comfortable', this)">Comfortable (Default)</button>
                <button type="button" class="btn btn-sm density-btn ${currentDensity === 'large' ? 'active' : 'btn-ghost'}" onclick="App.previewSettingsDensity('large', this)">Large</button>
              </div>
              <span style="font-size: 0.75rem; color: var(--text-muted); display: block; margin-top: 8px;">Controls the card thumbnail size and number of columns per row, in this browser only.</span>
            </div>
          </div>

          <div class="toggle-grid">
            <label class="toggle-card">
              <div class="toggle-card-main">
                <div class="toggle-card-icon">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/></svg>
                </div>
                <div class="toggle-card-text">
                  <div class="toggle-card-title">Format Badges</div>
                  <div class="toggle-card-desc">Show STL, 3MF, STEP format pills on model cards.</div>
                </div>
              </div>
              <input type="checkbox" name="show_card_format_badges" value="true" ${config.show_card_format_badges === 'false' || config.show_card_format_badges === false ? '' : 'checked'}>
              <span class="toggle-switch"></span>
            </label>

            <label class="toggle-card">
              <div class="toggle-card-main">
                <div class="toggle-card-icon">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                </div>
                <div class="toggle-card-text">
                  <div class="toggle-card-title">File Count in Footer</div>
                  <div class="toggle-card-desc">Show number of files contained in each model.</div>
                </div>
              </div>
              <input type="checkbox" name="show_card_file_count" value="true" ${config.show_card_file_count === 'false' || config.show_card_file_count === false ? '' : 'checked'}>
              <span class="toggle-switch"></span>
            </label>

            <label class="toggle-card">
              <div class="toggle-card-main">
                <div class="toggle-card-icon">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg>
                </div>
                <div class="toggle-card-text">
                  <div class="toggle-card-title">Print Status Badge</div>
                  <div class="toggle-card-desc">Show "Printed" or "Not printed" badge on cards.</div>
                </div>
              </div>
              <input type="checkbox" name="show_card_print_status" value="true" ${config.show_card_print_status === 'false' || config.show_card_print_status === false ? '' : 'checked'}>
              <span class="toggle-switch"></span>
            </label>
          </div>
        </div>

        <!-- 5. Support Link -->
        <div style="grid-column: 1 / -1; margin-bottom: 24px">
          <h3 style="margin-bottom: 6px; font-size: 1.05rem; font-weight: 700; color: var(--text-primary); display: flex; align-items: center; gap: 8px;">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color: var(--accent-cyan)"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg>
            Support Link
          </h3>
          <p style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 14px;">The page the Support buttons open, in the sidebar, the About page and the What's New window. Leave it empty to hide those buttons.</p>
          <div style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 16px;">
            <label for="support-url-input" style="font-weight: 600; font-size: 0.875rem; color: var(--text-primary); display: block; margin-bottom: 8px;">Support page address</label>
            <input type="url" id="support-url-input" name="support_url" value="${this.escapeHtml(config.support_url || '')}" placeholder="https://ko-fi.com/yourname" class="form-input" style="width: 100%">
            <span style="font-size: 0.75rem; color: var(--text-muted); display: block; margin-top: 8px;">For example a Ko-fi, GitHub Sponsors or Buy Me a Coffee page. Only addresses starting with https:// or http:// are accepted.</span>
          </div>
        </div>

        ${this.settingsSaveBar('Save User Interface Settings')}
      </form>`;
  },

  /** The store's real location and size, filled in after the System & Storage page loads. */
  storageInfo(info) {
    const row = (label, value) => `<div style="display:flex;flex-wrap:wrap;column-gap:12px;row-gap:2px;padding:4px 0;font-size:0.8rem"><span style="color:var(--text-muted);min-width:110px">${label}</span><span style="color:var(--text-primary);overflow-wrap:anywhere;min-width:0;flex:1 1 180px">${value}</span></div>`;
    if (!info) {
      return `<div style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 14px 18px; font-size: 0.8rem; color: var(--text-muted);">Reading the store…</div>`;
    }
    if (info.error) {
      return `<div style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 14px 18px; font-size: 0.8rem; color: var(--text-muted);">Could not read the store: ${this.escapeHtml(info.error)}</div>`;
    }
    const store = info.store || {};
    return `
      <div style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 14px 18px;">
        ${row('Store folder', `<code>${this.escapeHtml(info.store_path)}</code>`)}
        ${row('Store size', `${this.formatSize(store.bytes || 0)} in ${store.files || 0} file${store.files === 1 ? '' : 's'}, ${store.models || 0} model${store.models === 1 ? '' : 's'}`)}
        ${row('Data folder', `<code>${this.escapeHtml(info.data_dir)}</code> (database ${this.formatSize(info.database_bytes || 0)})`)}
        ${info.old_library_path ? row('Old library folder', `<code>${this.escapeHtml(info.old_library_path)}</code> (only read, for <strong>Copy into the store</strong>; never changed)`) : ''}
        <div style="font-size:0.725rem;color:var(--text-muted);margin-top:6px">LayerLoft manages the store folder itself. Don't add, rename or change files in it by hand; use Upload or Import Folder. Set <code>STORE_PATH</code> or <code>DATA_DIR</code> before starting LayerLoft to keep the store somewhere else.</div>
      </div>`;
  },

  /** The last library check of the store, for the System & Storage page. */
  storeCheckInfo(status) {
    const muted = (text) => `<div style="font-size:0.8rem;color:var(--text-muted)">${text}</div>`;
    if (!status) return muted('Reading the last check…');
    if (status.running) return muted('Checking the library…');
    const r = status.report;
    if (!r) return muted('No check has run since LayerLoft started. Press Check Now to run one.');
    const when = r.finishedAt ? new Date(r.finishedAt).toLocaleString() : '';
    if (r.error) return muted(`The last check (${this.escapeHtml(when)}) could not finish: ${this.escapeHtml(r.error)}`);
    const c = r.counts || {};
    const total = (c.missingFiles || 0) + (c.modelsMissingFolder || 0) + (c.notInLibrary || 0) + (c.strayFiles || 0) + (c.unknownEntries || 0) + (c.brokenMeta || 0);
    const head = `<div style="font-size:0.8rem;color:var(--text-secondary);margin-bottom:8px">Last check ${this.escapeHtml(when)}: ${r.models} model${r.models === 1 ? '' : 's'}, ${r.filesChecked} file${r.filesChecked === 1 ? '' : 's'}.</div>`;
    if (!total) return head + `<div style="font-size:0.85rem;color:var(--success)">✓ Every file in the library is in the store, and the store holds nothing else.</div>`;
    const SHOW = 20;
    const section = (title, desc, count, items, render) => {
      if (!count) return '';
      const more = count > Math.min(items.length, SHOW) ? `<li style="color:var(--text-muted)">and ${count - Math.min(items.length, SHOW)} more</li>` : '';
      return `<div style="margin-top:10px">
        <div style="font-weight:600;font-size:0.85rem;color:var(--text-primary)">${title} (${count})</div>
        <div style="font-size:0.75rem;color:var(--text-muted);margin:2px 0 4px">${desc}</div>
        <ul style="margin:0;padding-left:18px;font-size:0.8rem;color:var(--text-secondary)">${items.slice(0, SHOW).map(render).join('')}${more}</ul>
      </div>`;
    };
    const modelLink = (id, name) => `<a href="#/models/${Number(id)}">${this.escapeHtml(name)}</a>`;
    const code = (p) => `<code>${this.escapeHtml(p)}</code>`;
    const notIn = r.notInLibrary || [];
    return head
      + section('Missing files', 'The library lists these files, but they are gone from the store. Restore them from a backup of the store folder.', c.missingFiles, r.missingFiles || [],
        f => `<li>${modelLink(f.modelId, f.modelName)}: ${this.escapeHtml(f.file)}</li>`)
      + section('Models with no folder', 'The whole store folder of these models is gone. Restore it from a backup of the store folder.', c.modelsMissingFolder, r.modelsMissingFolder || [],
        m => `<li>${modelLink(m.modelId, m.name)}</li>`)
      + section('In the store but not in the library', 'Usually models that were removed from LayerLoft but kept on disk, or ones the database lost. Add them back to show them in the library again.', c.notInLibrary, notIn,
        n => `<li>${this.escapeHtml(n.name)}${n.category ? ` (${this.escapeHtml(n.category)})` : ''}, ${n.files} file${n.files === 1 ? '' : 's'} <button type="button" class="btn btn-ghost btn-xs" onclick="App.addBackToLibrary(${this.jsArg(n.hash)})">Add back</button></li>`)
      + (notIn.length > 1 ? `<button type="button" class="btn btn-secondary btn-xs" style="margin-top:6px" onclick="App.addBackToLibrary()">Add all ${notIn.length} back</button>` : '')
      + section('Files added by hand', 'These files are inside a model\'s store folder, but the library doesn\'t list them, so LayerLoft ignores them. Add files with Upload on the model\'s page instead.', c.strayFiles, r.strayFiles || [],
        f => `<li>${modelLink(f.modelId, f.modelName)}: ${code(f.path)}</li>`)
      + section('Other things in the store', 'These are not LayerLoft model folders, so LayerLoft ignores them.', c.unknownEntries, r.unknownEntries || [],
        e => `<li>${code(e.path)}${e.reason ? ` (${this.escapeHtml(e.reason)})` : ''}</li>`)
      + section('Unreadable meta.json', 'LayerLoft cannot read these model descriptions, so a rebuild would skip them.', c.brokenMeta, r.brokenMeta || [],
        e => `<li>${code(e.path)}: ${this.escapeHtml(e.error)}</li>`);
  },

  /**
   * The Backup & Data Protection tab (#55): the backup and restore that were on
   * System & Storage, scheduled backups (#56) and the info export and import (#54).
   * data is the answer of GET /api/system/backups, or null while it loads.
   */
  backupSettingsForm(data) {
    const box = 'background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 16px 20px; margin-bottom: 12px;';
    const heading = (icon, title) => `
          <h3 style="margin-bottom: 6px; font-size: 1.05rem; font-weight: 700; color: var(--text-primary); display: flex; align-items: center; gap: 8px;">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color: var(--accent-cyan)">${icon}</svg>
            ${title}
          </h3>`;
    return `
      <div class="form-grid">
        <!-- 1. Database backup and restore (moved from System & Storage) -->
        <div style="grid-column: 1 / -1; margin-bottom: 24px">
          ${heading('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>', 'Backup &amp; Data Protection')}
          <p style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 14px;">Your models and your database are backed up separately. The download below holds the database, not your model files or their cover images, which are kept with each model in the store.</p>

          <div id="backup-storage-info" style="margin-bottom: 12px;">${this.storageInfo(null)}</div>

          <div style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 16px 20px; margin-bottom: 12px;">
            <div style="font-weight: 600; font-size: 0.95rem; color: var(--text-primary)">Back Up Your Models</div>
            <div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 3px; max-width: 680px;">Copy the store folder shown above to your backup drive. It holds every model's files, its thumbnails and a <code>meta.json</code> with its name, category and tags. If the database is ever lost, stop LayerLoft and run <code>npm run rebuild</code>: it restores the models in the database from those <code>meta.json</code> files. Collections, print history and settings are only in the database, so keep a database backup too.</div>
          </div>

          <div style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 16px 20px; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 14px;">
            <div>
              <div style="font-weight: 600; font-size: 0.95rem; color: var(--text-primary)">Database Backup</div>
              <div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 3px; max-width: 580px;">Packages your SQLite database (models, collections, tags, materials, print logs, and settings) into a single compressed <code>.zip</code> file. Cover images of models in the store are kept with the model in the store folder, so back up the store for those. Pictures still in the data folder's <code>uploads</code> (covers of models that aren't in the store, such as a model saved without files) are included. It does not include model files or your sorting rules (<code>sorting-rules.json</code> in the data folder).</div>
            </div>
            <a href="/api/system/backup" class="btn btn-secondary" download style="display: inline-flex; align-items: center; gap: 8px; text-decoration: none; white-space: nowrap; padding: 10px 18px; font-weight: 600;">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
              Download Backup (.zip)
            </a>
          </div>

          <div style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 16px 20px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 14px;">
            <div>
              <div style="font-weight: 600; font-size: 0.95rem; color: var(--text-primary)">Restore Database</div>
              <div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 3px; max-width: 580px;">Upload a previously generated <code>.zip</code> backup archive. This replaces your current database, and puts back any pictures from the backup's <code>uploads</code>. Model files and cover images in the store are never changed. (A temporary <code>.bak</code> file is saved automatically as a safety fallback).</div>
              <div id="restore-mode-choice" style="display: flex; flex-direction: column; gap: 8px; margin-top: 10px; max-width: 580px;">
                <label style="display: flex; gap: 8px; align-items: flex-start; font-size: 0.82rem; color: var(--text-secondary); cursor: pointer;">
                  <input type="radio" name="restore-mode" value="databaseOnly" checked style="margin-top: 3px;">
                  <span><strong style="color: var(--text-primary)">Database only.</strong> The store's model info files (<code>meta.json</code>) keep today's names, categories and tags, so <code>npm run rebuild</code> can bring back models and changes made after the backup.</span>
                </label>
                <label style="display: flex; gap: 8px; align-items: flex-start; font-size: 0.82rem; color: var(--text-secondary); cursor: pointer;">
                  <input type="radio" name="restore-mode" value="databaseAndStore" style="margin-top: 3px;">
                  <span><strong style="color: var(--text-primary)">Database and store info.</strong> Also rolls each model's <code>meta.json</code> back to match the backup. Models added after the backup are moved into the store's <code>.restored-away</code> folder, with copies of the replaced <code>meta.json</code> files, so nothing is deleted.</span>
                </label>
              </div>
            </div>
            <div>
              <input type="file" id="backup-restore-file" accept=".zip" style="display: none;" onchange="App.handleBackupRestore(event)">
              <button type="button" class="btn btn-warning" onclick="document.getElementById('backup-restore-file').click()" style="display: inline-flex; align-items: center; gap: 8px; white-space: nowrap; padding: 10px 18px; font-weight: 600;">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 16 12 12 8 16"/><line x1="12" y1="12" x2="12" y2="21"/><path d="M20.39 18.39A5 5 0 0 0 18 9h-1.26A8 8 0 1 0 3 16.3"/></svg>
                Restore from Backup (.zip)
              </button>
            </div>
          </div>
        </div>

        <!-- 2. Scheduled backups (#56) -->
        <div style="grid-column: 1 / -1; margin-bottom: 24px" id="scheduled-backups">
          ${heading('<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>', 'Scheduled Backups')}
          <p style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 14px;">LayerLoft can save a database backup by itself, with a readable copy of your organizing info (<code>-info.json</code>) beside each one. It keeps the newest ones and deletes only its own older scheduled backups; other files in the folder are never touched. Model files are not in these backups: keep copying the store folder to another drive.</p>
          ${data ? this.backupScheduleForm(data) : `<div style="${box} font-size: 0.8rem; color: var(--text-muted);">Reading the backup settings…</div>`}
          <div id="saved-backups-list">${data ? this.savedBackupsList(data.backups || []) : ''}</div>
        </div>

        <!-- 3. Info export and import (#54) -->
        <div style="grid-column: 1 / -1; margin-bottom: 24px" id="info-export-import">
          ${heading('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="16" y2="17"/>', 'Organizing Info')}
          <p style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 14px;">Your categories, tags, materials, collections (with smart collection rules) and each model's category, tags, collections, description, print tips, creator, license, source link, custom fields and print history, as a readable <code>.json</code> file. Use it to move your organizing to a new install or to undo a mistake. It holds no model files, and an import never changes, moves or deletes them.</p>
          <div style="${box} display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 14px;">
            <div>
              <div style="font-weight: 600; font-size: 0.95rem; color: var(--text-primary)">Export Info</div>
              <div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 3px; max-width: 580px;">Downloads the organizing info of the whole library. Models are matched by their main file, so the info finds them again on another install with the same models.</div>
            </div>
            <a href="/api/system/info-export" class="btn btn-secondary" download id="info-export-link" style="display: inline-flex; align-items: center; gap: 8px; text-decoration: none; white-space: nowrap; padding: 10px 18px; font-weight: 600;">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
              Export Info (.json)
            </a>
          </div>
          <div style="${box}">
            <div style="display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 14px;">
              <div>
                <div style="font-weight: 600; font-size: 0.95rem; color: var(--text-primary)">Import Info</div>
                <div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 3px; max-width: 580px;">Pick an info export. LayerLoft shows what it would change before anything is changed, and saves a backup of the database in the backups folder before it imports.</div>
                <div id="info-import-mode-choice" style="display: flex; flex-direction: column; gap: 8px; margin-top: 10px; max-width: 580px;">
                  <label style="display: flex; gap: 8px; align-items: flex-start; font-size: 0.82rem; color: var(--text-secondary); cursor: pointer;">
                    <input type="radio" name="info-import-mode" value="merge" checked style="margin-top: 3px;" onchange="App.previewInfoImport()">
                    <span><strong style="color: var(--text-primary)">Merge.</strong> Adds what the file has: tags, collections, custom fields and prints are added, and a field is filled in only where it is empty now.</span>
                  </label>
                  <label style="display: flex; gap: 8px; align-items: flex-start; font-size: 0.82rem; color: var(--text-secondary); cursor: pointer;">
                    <input type="radio" name="info-import-mode" value="replace" style="margin-top: 3px;" onchange="App.previewInfoImport()">
                    <span><strong style="color: var(--text-primary)">Replace.</strong> The models in the file take its info: category, tags, collections, text and custom fields are set to what the file says. Prints are only added. Models that aren't in the file stay as they are.</span>
                  </label>
                </div>
              </div>
              <div>
                <input type="file" id="info-import-file" accept=".json,application/json" style="display: none;" onchange="App.handleInfoImportFile(event)">
                <button type="button" class="btn btn-secondary" onclick="document.getElementById('info-import-file').click()" style="display: inline-flex; align-items: center; gap: 8px; white-space: nowrap; padding: 10px 18px; font-weight: 600;">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 16 12 12 8 16"/><line x1="12" y1="12" x2="12" y2="21"/><path d="M20.39 18.39A5 5 0 0 0 18 9h-1.26A8 8 0 1 0 3 16.3"/></svg>
                  Choose Info File (.json)
                </button>
              </div>
            </div>
            <div id="info-import-preview"></div>
          </div>
        </div>
${App.currentUser?.role === 'owner' ? this.resetToStockSection() : ''}
      </div>`;
  },

  /**
   * Reset to stock, at the bottom of Backup & Data Protection. Only the Owner
   * (the first account) sees it; the server checks that too, and asks for their password.
   */
  resetToStockSection() {
    return `
        <!-- 4. Reset to stock (Owner only) -->
        <div style="grid-column: 1 / -1; margin-bottom: 8px" id="reset-to-stock">
          <h3 style="margin-bottom: 6px; font-size: 1.05rem; font-weight: 700; color: var(--text-primary); display: flex; align-items: center; gap: 8px;">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color: var(--error)"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>
            Reset LayerLoft to Stock
          </h3>
          <div style="background: var(--bg-secondary); border: 1px solid var(--error); border-radius: var(--radius-md); padding: 16px 20px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 14px;">
            <div style="font-size: 0.8rem; color: var(--text-muted); max-width: 580px;">Removes every model from the store and everything in the database except your Owner account, so LayerLoft is like a new install. Your own folders, such as the ones you imported from, are never touched. This can't be undone, so make a backup first if you may want anything back. Only you, the master admin, can see this.</div>
            <button type="button" class="btn btn-danger" id="reset-to-stock-btn" onclick="App.openResetToStock()" style="display: inline-flex; align-items: center; gap: 8px; white-space: nowrap; padding: 10px 18px; font-weight: 600;">Reset LayerLoft…</button>
          </div>
        </div>`;
  },

  /**
   * The Show button beside a saved API key, token or password. Only the Owner
   * (the first account) gets one; the server checks that too, and asks for their password.
   * secret names what is saved (see server/utils/savedSecrets.js), and what is the
   * word on the button: 'key', 'token', 'password' or 'secret'.
   */
  secretReveal(secret, what = 'key') {
    const u = App.currentUser;
    // Anyone may show their own printers', AI and Thingiverse keys (#67); the other saved keys are the Owner's.
    if (!u || (u.role !== 'owner' && !/^(printer:|ai:|thingiverse$)/.test(String(secret)))) return '';
    return `<span class="secret-reveal" data-secret="${this.esc(secret)}" data-what="${this.esc(what)}">${this.secretRevealButton(what)}</span>`;
  },

  secretRevealButton(what = 'key') {
    return `<button type="button" class="btn btn-ghost btn-xs secret-reveal-btn" onclick="App.startSecretReveal(this)">Show ${this.esc(what)}</button>`;
  },

  /** The dialog that asks for the word RESET and the Owner's password. */
  resetToStockForm() {
    const item = text => `<li style="margin-bottom: 4px;">${text}</li>`;
    return `
      <form id="reset-to-stock-form" onsubmit="App.handleResetToStock(event)" autocomplete="off">
        <p style="font-size: 0.85rem; color: var(--text-secondary); margin-bottom: 10px;">This takes LayerLoft back to a new install. <strong style="color: var(--error)">It can't be undone.</strong></p>
        <div style="font-size: 0.8rem; color: var(--text-secondary); margin-bottom: 4px; font-weight: 600;">Removed:</div>
        <ul style="font-size: 0.8rem; color: var(--text-muted); margin: 0 0 10px 18px; padding: 0;">
          ${item('Every model in the store, with its files, thumbnails and info files')}
          ${item('Everything in the database: other accounts, categories, tags, materials you added, collections, print history, logs and settings (printers, AI keys, mail, sign-in)')}
          ${item('Pictures in the data folder\'s uploads, and the Thingiverse settings')}
        </ul>
        <div style="font-size: 0.8rem; color: var(--text-secondary); margin-bottom: 4px; font-weight: 600;">Kept:</div>
        <ul style="font-size: 0.8rem; color: var(--text-muted); margin: 0 0 12px 18px; padding: 0;">
          ${item('Your Owner account, with its username and password. You log in again after the reset.')}
          ${item('Your own folders: the folders you imported from are never changed or deleted')}
          ${item('Your sorting rules (<code>sorting-rules.json</code>)')}
          ${item('LayerLoft\'s saved backups, unless you tick the box below')}
        </ul>
        <label style="display: flex; gap: 8px; align-items: flex-start; font-size: 0.82rem; color: var(--text-secondary); cursor: pointer; margin-bottom: 14px;">
          <input type="checkbox" name="delete_backups" id="reset-delete-backups" style="margin-top: 3px;">
          <span><strong style="color: var(--text-primary)">Also delete LayerLoft's own backups</strong> (the saved backups and the database's safety copies), so nothing of the old library is left. Other files in the backups folder are not touched.</span>
        </label>
        <div class="form-group">
          <label class="form-label" for="reset-confirm-word">Type RESET to confirm</label>
          <input class="form-input" type="text" id="reset-confirm-word" name="confirm" autocomplete="off" spellcheck="false" required>
        </div>
        <div class="form-group">
          <label class="form-label" for="reset-password">Your password</label>
          <input class="form-input" type="password" id="reset-password" name="password" autocomplete="current-password" required>
        </div>
        <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 16px;">
          <button type="button" class="btn btn-secondary" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-danger" id="reset-to-stock-submit">Reset LayerLoft</button>
        </div>
      </form>`;
  },

  /** The schedule's settings form and its last result, from GET /api/system/backups. */
  backupScheduleForm(data) {
    const s = data.settings || {};
    const intervals = data.intervals || [6, 12, 24, 168];
    const label = h => (h === 168 ? 'Every week' : `Every ${h} hours`);
    const status = [];
    if (s.lastAt) status.push(`Last backup: <strong style="color: var(--text-primary)">${this.escapeHtml(new Date(s.lastAt).toLocaleString())}</strong>${s.lastFile ? ` (<code>${this.escapeHtml(s.lastFile)}</code>)` : ''}`);
    else status.push('No backup saved yet.');
    if (s.enabled && s.lastAt) status.push(`Next one due: ${this.escapeHtml(new Date(Date.parse(s.lastAt) + s.hours * 3600 * 1000).toLocaleString())}`);
    else if (s.enabled) status.push('The first one is saved within a few minutes.');
    const error = s.lastError ? `<div id="backup-last-error" style="margin-top: 8px; padding: 8px 12px; border-radius: var(--radius-sm); background: color-mix(in srgb, var(--error) 10%, transparent); border: 1px solid color-mix(in srgb, var(--error) 30%, transparent); color: var(--error-text); font-size: 0.8rem;">The last backup failed${s.lastErrorAt ? ` (${this.escapeHtml(new Date(s.lastErrorAt).toLocaleString())})` : ''}: ${this.escapeHtml(s.lastError)}</div>` : '';
    return `
          <form id="backup-schedule-form" onsubmit="App.handleSaveBackupSchedule(event)" style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 16px 20px; margin-bottom: 12px;">
            <label class="toggle-card" style="margin: 0 0 14px;">
              <div class="toggle-card-main">
                <div class="toggle-card-text">
                  <div class="toggle-card-title">Save Backups on a Schedule</div>
                  <div class="toggle-card-desc">Off until you turn it on.</div>
                </div>
              </div>
              <input type="checkbox" name="enabled" value="true" ${s.enabled ? 'checked' : ''}>
              <span class="toggle-switch"></span>
            </label>
            <div style="display: flex; gap: 16px; flex-wrap: wrap;">
              <div>
                <label style="font-weight: 600; font-size: 0.875rem; color: var(--text-primary); display: block; margin-bottom: 4px;">How Often</label>
                <select name="hours" class="form-input" style="width: 200px;">
                  ${intervals.map(h => `<option value="${Number(h)}" ${Number(h) === Number(s.hours) ? 'selected' : ''}>${label(Number(h))}</option>`).join('')}
                </select>
              </div>
              <div>
                <label style="font-weight: 600; font-size: 0.875rem; color: var(--text-primary); display: block; margin-bottom: 4px;">Backups to Keep</label>
                <input type="number" name="keep" min="1" max="${Number(data.maxKeep) || 365}" value="${Number(s.keep) || 7}" class="form-input" style="width: 140px;">
              </div>
              <div style="flex: 1; min-width: 260px;">
                <label style="font-weight: 600; font-size: 0.875rem; color: var(--text-primary); display: block; margin-bottom: 4px;">Backups Folder</label>
                <input type="text" name="folder" value="${this.escapeHtml(s.folder || '')}" placeholder="${this.escapeHtml(s.defaultFolder || '')}" class="form-input" style="width: 100%;">
                <span style="font-size: 0.725rem; color: var(--text-muted); display: block; margin-top: 4px;">A full path. Empty uses <code>${this.escapeHtml(s.defaultFolder || '')}</code>. A folder on another drive also keeps the backups if this one fails. In use now: <code>${this.escapeHtml(s.folderInUse || '')}</code></span>
              </div>
            </div>
            <div id="backup-schedule-status" style="font-size: 0.8rem; color: var(--text-muted); margin-top: 12px;">${status.join(' ')}${error}</div>
            <div style="display: flex; gap: 10px; margin-top: 14px; flex-wrap: wrap;">
              <button type="submit" class="btn btn-primary btn-sm">Save Schedule</button>
              <button type="button" class="btn btn-secondary btn-sm" id="backup-now-btn" onclick="App.backupNow()">Back Up Now</button>
            </div>
          </form>`;
  },

  /** The backups saved in the backups folder, with Download, Restore and Delete. */
  savedBackupsList(list) {
    if (!list.length) {
      return `<div style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 14px 18px; font-size: 0.8rem; color: var(--text-muted);">No saved backups in the backups folder yet.</div>`;
    }
    const kind = b => (b.kind === 'before-import' ? 'Before an info import' : 'Backup');
    return `
          <div style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); overflow-x: auto;">
            <table class="settings-table" id="saved-backups-table">
              <thead><tr><th>Saved</th><th>Kind</th><th>Size</th><th style="text-align:right">Actions</th></tr></thead>
              <tbody>
                ${list.map(b => `
                <tr data-backup="${this.escapeHtml(b.name)}">
                  <td><span style="color: var(--text-primary); font-weight: 600;">${this.escapeHtml(b.createdAt ? new Date(b.createdAt).toLocaleString() : b.name)}</span><div style="font-size: 0.7rem; color: var(--text-muted);"><code>${this.escapeHtml(b.name)}</code></div></td>
                  <td>${kind(b)}</td>
                  <td>${this.formatSize(b.size || 0)}</td>
                  <td style="text-align:right; white-space: nowrap;">
                    <a class="btn btn-ghost btn-xs" href="/api/system/backups/${encodeURIComponent(b.name)}" download>Download</a>
                    ${b.infoFile ? `<a class="btn btn-ghost btn-xs" href="/api/system/backups/${encodeURIComponent(b.infoFile)}" download>Info</a>` : ''}
                    <button type="button" class="btn btn-warning btn-xs" onclick="App.restoreSavedBackup(${this.jsArg(b.name)})">Restore</button>
                    <button type="button" class="btn btn-danger btn-xs" onclick="App.deleteSavedBackup(${this.jsArg(b.name)})">Delete</button>
                  </td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
          <div style="font-size: 0.725rem; color: var(--text-muted); margin-top: 6px;">Restore uses the choice under Restore Database above (database only, or database and store info).</div>`;
  },

  /** What an info import would do (or did), from POST /api/system/info-import. */
  infoImportSummary(res) {
    const s = res.summary || {};
    const list = (title, names) => (names && names.length
      ? `<div style="margin-top: 6px;"><span style="color: var(--text-muted);">${title}:</span> ${names.slice(0, 30).map(n => `<code>${this.escapeHtml(n)}</code>`).join(', ')}${names.length > 30 ? ` and ${names.length - 30} more` : ''}</div>`
      : '');
    const warnings = (s.warnings || []).map(w => `<div style="margin-top: 6px; color: var(--warning-text);">${this.escapeHtml(w)}</div>`).join('');
    return `
      <div id="info-import-summary" style="margin-top: 14px; padding: 12px 16px; border-radius: var(--radius-md); background: var(--bg-primary); border: 1px solid var(--border); font-size: 0.82rem; color: var(--text-secondary);">
        <div style="font-weight: 600; color: var(--text-primary);">${res.applied ? this.escapeHtml(res.message || 'Imported') : `This import would change: ${this.escapeHtml(res.message || '')}`}</div>
        <div style="margin-top: 6px;">${Number(s.willChange) || 0} of ${Number(s.matched) || 0} matched model${Number(s.matched) === 1 ? '' : 's'} ${res.applied ? 'changed' : 'would change'} (${res.mode === 'replace' ? 'replace' : 'merge'}).</div>
        ${list('Not found in this library', s.notFoundNames)}
        ${list('New categories', s.newCategories)}
        ${list('New tags', s.newTags)}
        ${list('New materials', s.newMaterials)}
        ${list('New collections', s.newCollections)}
        ${list('Category colours that change', s.recoloredCategories)}
        ${warnings}
        ${res.applied
          ? (res.backup ? `<div style="margin-top: 6px;">The database as it was before is saved as <code>${this.escapeHtml(res.backup)}</code>.</div>` : '')
          : `<div style="display: flex; gap: 10px; margin-top: 12px;">
              <button type="button" class="btn btn-primary btn-sm" id="info-import-apply-btn" onclick="App.applyInfoImport()">Import</button>
              <button type="button" class="btn btn-ghost btn-sm" onclick="App.cancelInfoImport()">Cancel</button>
            </div>`}
      </div>`;
  },

  systemSettingsForm(config = {}) {
    config = config || {};
    const currentScanMode = config.scan_grouping_mode || 'folder';

    return `
      <form onsubmit="App.handleSaveSystemSettings(event)" class="form-grid" data-settings-form="System &amp; Storage" data-tab="system">
        <!-- 1. Model Store & Import -->
        <div style="grid-column: 1 / -1; margin-bottom: 24px">
          <h3 style="margin-bottom: 6px; font-size: 1.05rem; font-weight: 700; color: var(--text-primary); display: flex; align-items: center; gap: 8px;">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color: var(--accent-cyan)"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
            Model Store & Import
          </h3>
          <p style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 14px;">The store is LayerLoft's library: it keeps its own copy of every model there and manages the folder itself. Uploads, slicer sends and Import Folder copy models there and sort them automatically. LayerLoft never changes, moves or deletes the files in the folders you import from, or in an old GyroidVault library folder.</p>

          <div id="system-storage-info" style="margin-bottom: 16px;">${this.storageInfo(null)}</div>

          <div style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 14px 18px; margin-bottom: 16px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:6px">
              <div style="font-weight: 600; font-size: 0.95rem; color: var(--text-primary)">Library Check</div>
              <button type="button" class="btn btn-secondary btn-sm" id="store-check-btn" onclick="App.checkLibrary()">Check Now</button>
            </div>
            <div style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 10px;">Compares LayerLoft's library with the store: files that went missing, models that are in the store but not in the library, and files added to the store by hand. It only reports; nothing is deleted or changed.</div>
            <div id="store-check-info">${this.storeCheckInfo(null)}</div>
            <label style="font-weight: 600; font-size: 0.875rem; color: var(--text-primary); display: block; margin: 12px 0 4px;">Library Check Interval (Hours)</label>
            <input type="number" name="store_check_interval" value="${config.store_check_interval !== undefined && config.store_check_interval !== '' ? this.escapeHtml(config.store_check_interval) : 24}" min="0" max="168" class="form-input" style="width: 100%; max-width: 240px;">
            <span style="font-size: 0.725rem; color: var(--text-muted); display: block; margin-top: 4px;">How often LayerLoft checks the store by itself. Set to 0 to disable (lets NAS/HDDs spin down). Default is 24h.</span>
          </div>

          <label style="font-weight: 600; font-size: 0.875rem; color: var(--text-primary); display: block; margin-bottom: 4px;">Import Folder Grouping</label>
          <span style="font-size: 0.75rem; color: var(--text-muted); display: block; margin-bottom: 8px;">How <strong>Import Folder</strong> turns the files in the folder you import into models.</span>
          <input type="hidden" name="scan_grouping_mode" id="setting-scan-grouping-mode" value="${this.esc(currentScanMode)}">
          
          <div class="view-mode-selector-grid" style="margin-bottom: 16px;">
            <div class="scan-mode-card ${currentScanMode === 'folder' ? 'active' : ''}" data-mode="folder" onclick="App.selectScanMode('folder')">
              <div class="view-mode-card-header">
                <div class="view-mode-icon" style="background: color-mix(in srgb, var(--accent-cyan) 12%, transparent); color: var(--accent-cyan);">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
                </div>
                <div class="view-mode-radio"></div>
              </div>
              <div class="view-mode-title">Folder Mode (Recommended)</div>
              <div class="view-mode-desc">Each subfolder of the imported folder becomes one model with all its files. Ideal for multi-part prints, assemblies, and projects with several parts in one folder.</div>
            </div>

            <div class="scan-mode-card ${currentScanMode === 'file' ? 'active' : ''}" data-mode="file" onclick="App.selectScanMode('file')">
              <div class="view-mode-card-header">
                <div class="view-mode-icon" style="background: color-mix(in srgb, var(--success) 12%, transparent); color: var(--success);">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                </div>
                <div class="view-mode-radio"></div>
              </div>
              <div class="view-mode-title">File Mode (Individual Files)</div>
              <div class="view-mode-desc">Each 3D file in the imported folder becomes its own model. Files sharing the same base name (e.g. <code>part.stl</code>, <code>part.png</code>, <code>part.gcode</code>) are paired together.</div>
            </div>
          </div>

          <label class="toggle-card" style="margin: 0; align-self: stretch;">
            <div class="toggle-card-main">
              <div class="toggle-card-icon">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/></svg>
              </div>
              <div class="toggle-card-text">
                <div class="toggle-card-title">List Files Inside ZIP Archives</div>
                <div class="toggle-card-desc">List the 3D files and cover images inside .zip files you add, without unpacking them.</div>
              </div>
            </div>
            <input type="checkbox" name="scan_zip_archives" value="true" ${config.scan_zip_archives === 'false' || config.scan_zip_archives === false ? '' : 'checked'}>
            <span class="toggle-switch"></span>
          </label>
        </div>

        <!-- 2. Backups and the MCP server have their own tabs (#55). This box only points there. -->
        <div class="settings-related" style="grid-column: 1 / -1; margin-bottom: 24px">
          <div class="settings-related-text">Database backups, restore and the info export are under <strong>Backup &amp; Data Protection</strong>. Connecting AI assistants to the library with the Model Context Protocol (MCP) is under <strong>MCP Server</strong>.</div>
          <div class="settings-related-actions">
            <button type="button" class="btn btn-secondary btn-sm" onclick="App.switchSettingsTab('backup')">Open Backup &amp; Data Protection</button>
            <button type="button" class="btn btn-secondary btn-sm" onclick="App.switchSettingsTab('mcp')">Open MCP Server</button>
          </div>
        </div>

        ${this.settingsSaveBar('Save System Settings')}
      </form>`;
  },
  securitySettingsForm(config = {}) {
    config = config || {};
    const oidcEnabled = config.oidc_enabled === 'true' || config.oidc_enabled === true;
    return `
      <form onsubmit="App.handleSaveSystemSettings(event)" class="form-grid" data-settings-form="Security" data-tab="security">
        <!-- 1. Access Control & Registration -->
        <div style="grid-column: 1 / -1; margin-bottom: 24px">
          <h3 style="margin-bottom: 6px; font-size: 1.05rem; font-weight: 700; color: var(--text-primary); display: flex; align-items: center; gap: 8px;">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color: var(--accent-cyan)"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
            Instance Security & Access Policy
          </h3>
          <p style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 14px;">Manage visitor visibility and public account registration rules.</p>

          <div class="toggle-grid">
            <label class="toggle-card">
              <div class="toggle-card-main">
                <div class="toggle-card-icon">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="20" y1="8" x2="20" y2="14"/><line x1="23" y1="11" x2="17" y2="11"/></svg>
                </div>
                <div class="toggle-card-text">
                  <div class="toggle-card-title">Enable Open Registration</div>
                  <div class="toggle-card-desc">Allows any visitor to create an account without an invite.</div>
                </div>
              </div>
              <input type="checkbox" name="open_registration" value="true" ${config.open_registration === 'true' || config.open_registration === true ? 'checked' : ''}>
              <span class="toggle-switch"></span>
            </label>

            <label class="toggle-card">
              <div class="toggle-card-main">
                <div class="toggle-card-icon">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
                </div>
                <div class="toggle-card-text">
                  <div class="toggle-card-title">Private Instance Mode</div>
                  <div class="toggle-card-desc">Forces all visitors to log in before viewing any models.</div>
                </div>
              </div>
              <input type="checkbox" name="require_login_to_view" value="true" ${config.require_login_to_view === 'true' || config.require_login_to_view === true ? 'checked' : ''}>
              <span class="toggle-switch"></span>
            </label>
          </div>
        </div>

        <!-- 2. Single Sign-On (OIDC / SSO) -->
        <div style="grid-column: 1 / -1; margin-bottom: 24px">
          <h3 style="margin-bottom: 6px; font-size: 1.05rem; font-weight: 700; color: var(--text-primary); display: flex; align-items: center; gap: 8px;">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color: var(--accent-cyan)"><rect x="2" y="3" width="20" height="14" rx="2" ry="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>
            Single Sign-On (OpenID Connect / OAuth2)
          </h3>
          <p style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 14px;">Integrate with your identity provider (Authentik, Keycloak, Authelia, Pocket ID, Okta, etc.).</p>

          <div style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 18px 20px;">
            <label class="toggle-card" style="margin-bottom: 16px; background: color-mix(in srgb, var(--tint) 2%, transparent)">
              <div class="toggle-card-main">
                <div class="toggle-card-icon" style="color: var(--accent-cyan)">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/></svg>
                </div>
                <div class="toggle-card-text">
                  <div class="toggle-card-title">Enable Single Sign-On (OIDC)</div>
                  <div class="toggle-card-desc">Display an SSO login button on the login modal and authenticate via OpenID Connect.</div>
                </div>
              </div>
              <input type="checkbox" name="oidc_enabled" value="true" ${oidcEnabled ? 'checked' : ''}>
              <span class="toggle-switch"></span>
            </label>

            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(min(280px, 100%), 1fr)); gap: 14px;">
              <div style="grid-column: 1 / -1">
                <label style="font-weight: 600; font-size: 0.85rem; color: var(--text-primary); display: block; margin-bottom: 4px;">Issuer Discovery URL</label>
                <div style="display: flex; gap: 8px; flex-wrap: wrap;">
                  <input type="url" name="oidc_issuer_url" value="${this.esc(config.oidc_issuer_url || '')}" placeholder="https://auth.example.com/application/o/layerloft/" class="form-input" style="flex: 1 1 220px; min-width: 0">
                  <button type="button" class="btn btn-secondary btn-sm" onclick="App.testOidcDiscovery()" style="white-space: nowrap">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-right: 4px"><circle cx="12" cy="12" r="10"/><path d="m4.93 4.93 4.24 4.24"/><path d="m14.83 9.17 4.24-4.24"/><path d="m14.83 14.83 4.24 4.24"/><path d="m9.17 14.83-4.24 4.24"/></svg>
                    Test Discovery
                  </button>
                </div>
                <div id="oidc-test-result" style="margin-top: 6px;"></div>
                <span style="font-size: 0.725rem; color: var(--text-muted); display: block; margin-top: 4px;">The base URL of your identity provider containing <code>.well-known/openid-configuration</code>.</span>
              </div>

              <div>
                <label style="font-weight: 600; font-size: 0.85rem; color: var(--text-primary); display: block; margin-bottom: 4px;">Client ID</label>
                <input type="text" name="oidc_client_id" autocomplete="off" value="${this.esc(config.oidc_client_id || '')}" placeholder="layerloft-client" class="form-input" style="width: 100%">
              </div>

              <div>
                <label style="font-weight: 600; font-size: 0.85rem; color: var(--text-primary); display: block; margin-bottom: 4px;">Client Secret</label>
                <input type="password" name="oidc_client_secret" autocomplete="new-password" placeholder="${config.oidc_has_secret ? '•••••••• (Secret Configured)' : 'Enter client secret'}" class="form-input" style="width: 100%">
                ${config.oidc_has_secret ? `<div style="margin-top: 6px;">${this.secretReveal('oidc', 'secret')}</div>` : ''}
              </div>

              <div>
                <label style="font-weight: 600; font-size: 0.85rem; color: var(--text-primary); display: block; margin-bottom: 4px;">SSO Button Label</label>
                <input type="text" name="oidc_button_label" value="${this.esc(config.oidc_button_label || 'Single Sign-On')}" placeholder="Login with Authentik" class="form-input" style="width: 100%">
              </div>

              <div>
                <label style="font-weight: 600; font-size: 0.85rem; color: var(--text-primary); display: block; margin-bottom: 4px;">Admin Group Claim (Optional)</label>
                <input type="text" name="oidc_admin_group" value="${this.esc(config.oidc_admin_group || '')}" placeholder="layerloft-admins" class="form-input" style="width: 100%">
              </div>
            </div>
          </div>
        </div>

        <!-- 3. Brute Force & IP Security -->
        <div style="grid-column: 1 / -1; margin-bottom: 24px">
          <h3 style="margin-bottom: 6px; font-size: 1.05rem; font-weight: 700; color: var(--text-primary); display: flex; align-items: center; gap: 8px;">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color: var(--accent-purple)"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>
            Blocked IP Addresses (Brute-Force Protection)
          </h3>
          <p style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 14px;">IP addresses temporarily blocked due to repeated failed login attempts.</p>

          <div style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 18px 20px;">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
              <span style="font-size: 0.8rem; color: var(--text-muted)">Unblock IP addresses flagged by the rate limiter.</span>
              <button type="button" class="btn btn-secondary btn-sm" onclick="App.loadBlockedIps()">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-right: 4px"><path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"/></svg>
                Refresh
              </button>
            </div>
            <div id="blocked-ips-container">
              <div id="blocked-ips-list"></div>
            </div>
          </div>
        </div>

        ${this.settingsSaveBar('Save Security Settings')}
      </form>
    `;
  },

  maintenanceSettingsForm() {
    return `
      <div>
        <h3 style="margin-bottom: 6px; font-size: 1.05rem; font-weight: 700; color: var(--text-primary); display: flex; align-items: center; gap: 8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color: var(--accent-cyan)"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          SHA-256 Duplicate File Finder
        </h3>
        <p style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 14px;">Compute cryptographic checksums across all 3D files in your storage directory to detect identical duplicate models.</p>

        <div style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 18px 20px;">
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px;">
            <div>
              <div style="font-weight: 600; font-size: 0.95rem; color: var(--text-primary)">Library Integrity & Hash Scanner</div>
              <div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 2px;">Scans STLs, 3MFs, STEPs, and OBJ models to find duplicate assets stored across different folders.</div>
            </div>
            <button type="button" class="btn btn-primary" onclick="App.scanForDuplicates()" style="padding: 9px 18px; font-weight: 600;">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-right: 6px"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
              Scan for Duplicate Files
            </button>
          </div>
          <div id="duplicates-results" style="margin-top: 14px"></div>
        </div>

        <!-- 2. 3D Cover Thumbnail Maintenance -->
        <div style="margin-top: 24px">
          <h3 style="margin-bottom: 6px; font-size: 1.05rem; font-weight: 700; color: var(--text-primary); display: flex; align-items: center; gap: 8px;">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color: var(--accent-cyan)"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
            Automatic 3D Thumbnail Generator
          </h3>
          <p style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 14px;">Scan your library for 3D models lacking a cover image or thumbnail, and prepare snapshots.</p>

          <div style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 18px 20px;">
            <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px;">
              <div>
                <div style="font-weight: 600; font-size: 0.95rem; color: var(--text-primary)">Scan & Generate Missing Cover Images</div>
                <div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 2px;">Checks models with STL/3MF files that do not have a photo yet, enabling seamless 3D rendering.</div>
              </div>
              <button type="button" class="btn btn-secondary" onclick="App.handleBatchGenerateThumbnails()" style="padding: 9px 18px; font-weight: 600;">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-right: 6px"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
                Scan Missing Thumbnails
              </button>
            </div>
          </div>
        </div>
      </div>
    `;
  },

  mcpSettingsForm() {
    const origin = (typeof window !== 'undefined' && window.location.origin) || 'http://localhost:3200';
    const sseUrl = `${origin}/api/mcp/sse`;
    const httpUrl = `${origin}/api/mcp`;
    const claudeDesktopConfig = JSON.stringify({
      mcpServers: {
        layerloft: {
          command: "node",
          args: ["PATH_TO_LAYERLOFT/app/scripts/mcp-server.js"]
        }
      }
    }, null, 2);
    // The HTTP endpoints need an API key (#103); the stdio server runs on this computer.
    const remoteSseConfig = JSON.stringify({
      mcpServers: {
        layerloft: {
          url: sseUrl,
          headers: { Authorization: 'Bearer YOUR_LAYERLOFT_API_KEY' }
        }
      }
    }, null, 2);

    return `
      <div>
        <!-- MCP Status Header -->
        <div style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 20px; margin-bottom: 24px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 16px;">
          <div style="display: flex; align-items: center; gap: 14px;">
            <div style="width: 44px; height: 44px; border-radius: var(--radius-sm); background: color-mix(in srgb, var(--accent-cyan) 12%, transparent); color: var(--accent-cyan); display: flex; align-items: center; justify-content: center; flex-shrink: 0;">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/></svg>
            </div>
            <div>
              <div style="font-weight: 700; font-size: 1.05rem; color: var(--text-primary); display: flex; align-items: center; gap: 8px;">
                Model Context Protocol (MCP) Server
                <span class="badge" style="background: color-mix(in srgb, var(--success) 15%, transparent); color: var(--success-text); border: 1px solid color-mix(in srgb, var(--success) 30%, transparent); font-size: 0.72rem; padding: 2px 8px;">● Active</span>
              </div>
              <div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 3px;">
                Open MCP standard (Protocol 2024-11-05). Allows AI coding assistants (Claude Desktop, Cursor, Antigravity, Cline) to explore and interact with your 3D library in natural language.
              </div>
            </div>
          </div>
          <button type="button" class="btn btn-secondary" onclick="App.testMcpConnection()" style="display: flex; align-items: center; gap: 6px;">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>
            Test Connection (Ping)
          </button>
        </div>

        <div id="mcp-test-status" style="display: none; margin-bottom: 20px;"></div>

        <!-- API key needed (#103) -->
        <div id="mcp-api-key-note" style="background: color-mix(in srgb, var(--warning) 8%, transparent); border: 1px solid color-mix(in srgb, var(--warning) 30%, transparent); border-radius: var(--radius-md); padding: 14px 16px; margin-bottom: 24px; font-size: 0.82rem; color: var(--text-secondary); line-height: 1.5;">
          <strong style="color: var(--text-primary);">An API key is needed.</strong> The SSE and JSON-RPC endpoints answer only with a LayerLoft API key, sent as <code>Authorization: Bearer &lt;key&gt;</code>. Make one under <a href="#/profile" style="color: var(--accent-cyan);">Profile &gt; API &amp; Integrations</a>. The AI tool then sees and changes only what that account may: private collections stay private, and only a model's owner or an admin can change it. A viewer account's key can search and read but changes nothing. The stdio server runs on the LayerLoft computer itself and reads the database directly, so it needs no key and has full access.
        </div>

        <!-- 1. Connection Endpoints -->
        <div style="margin-bottom: 24px;">
          <h3 style="margin-bottom: 6px; font-size: 1.05rem; font-weight: 700; color: var(--text-primary); display: flex; align-items: center; gap: 8px;">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color: var(--accent-cyan)"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>
            Connection Endpoints
          </h3>
          <p style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 14px;">Connect over HTTP Server-Sent Events (SSE) or standard input/output (stdio).</p>

          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(min(320px, 100%), 1fr)); gap: 14px;">
            <div style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 16px;">
              <label style="font-weight: 600; font-size: 0.85rem; color: var(--text-primary); display: block; margin-bottom: 6px;">SSE Endpoint (Web / Network Clients)</label>
              <div style="display: flex; gap: 8px;">
                <input type="text" class="form-input" readonly value="${sseUrl}" id="mcp-sse-url" style="font-family: monospace; font-size: 0.8rem; flex: 1;">
                <button type="button" class="btn btn-secondary btn-sm" onclick="navigator.clipboard.writeText(document.getElementById('mcp-sse-url').value); App.toast('Copied SSE URL!')">Copy</button>
              </div>
              <span style="font-size: 0.72rem; color: var(--text-muted); margin-top: 6px; display: block;">Supports bi-directional SSE streaming + <code>POST /api/mcp/messages</code>.</span>
            </div>

            <div style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 16px;">
              <label style="font-weight: 600; font-size: 0.85rem; color: var(--text-primary); display: block; margin-bottom: 6px;">JSON-RPC Direct Endpoint</label>
              <div style="display: flex; gap: 8px;">
                <input type="text" class="form-input" readonly value="${httpUrl}" id="mcp-http-url" style="font-family: monospace; font-size: 0.8rem; flex: 1;">
                <button type="button" class="btn btn-secondary btn-sm" onclick="navigator.clipboard.writeText(document.getElementById('mcp-http-url').value); App.toast('Copied HTTP URL!')">Copy</button>
              </div>
              <span style="font-size: 0.72rem; color: var(--text-muted); margin-top: 6px; display: block;">Standard JSON-RPC 2.0 endpoint for direct POST requests.</span>
            </div>
          </div>
        </div>

        <!-- 2. Client Configurations -->
        <div style="margin-bottom: 24px;">
          <h3 style="margin-bottom: 6px; font-size: 1.05rem; font-weight: 700; color: var(--text-primary); display: flex; align-items: center; gap: 8px;">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color: var(--accent-cyan)"><rect x="4" y="4" width="16" height="16" rx="2" ry="2"/><rect x="9" y="9" width="6" height="6"/><line x1="9" y1="1" x2="9" y2="4"/><line x1="15" y1="1" x2="15" y2="4"/><line x1="9" y1="20" x2="9" y2="23"/><line x1="15" y1="20" x2="15" y2="23"/><line x1="20" y1="9" x2="23" y2="9"/><line x1="20" y1="14" x2="23" y2="14"/><line x1="1" y1="9" x2="4" y2="9"/><line x1="1" y1="14" x2="4" y2="14"/></svg>
            Quick Client Setup
          </h3>
          <p style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 14px;">Add LayerLoft to your AI tool configuration files (e.g. <code>claude_desktop_config.json</code> or Cursor MCP settings).</p>

          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(min(320px, 100%), 1fr)); gap: 14px;">
            <div style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 16px;">
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                <span style="font-weight: 600; font-size: 0.85rem; color: var(--text-primary)">Claude Desktop / Cursor (Stdio)</span>
                <button type="button" class="btn btn-secondary btn-xs" onclick="navigator.clipboard.writeText(document.getElementById('mcp-json-stdio').textContent); App.toast('Copied Stdio JSON!')">Copy JSON</button>
              </div>
              <pre id="mcp-json-stdio" style="background: var(--bg-primary); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 12px; font-size: 0.75rem; color: var(--accent-cyan); overflow-x: auto; margin: 0;">${claudeDesktopConfig}</pre>
              <span style="font-size: 0.72rem; color: var(--text-muted); margin-top: 6px; display: block;">Replace <code>PATH_TO_LAYERLOFT</code> with your full LayerLoft project directory.</span>
            </div>

            <div style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 16px;">
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                <span style="font-weight: 600; font-size: 0.85rem; color: var(--text-primary)">Remote / SSE Client Configuration</span>
                <button type="button" class="btn btn-secondary btn-xs" onclick="navigator.clipboard.writeText(document.getElementById('mcp-json-sse').textContent); App.toast('Copied SSE JSON!')">Copy JSON</button>
              </div>
              <pre id="mcp-json-sse" style="background: var(--bg-primary); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 12px; font-size: 0.75rem; color: var(--accent-cyan); overflow-x: auto; margin: 0;">${remoteSseConfig}</pre>
              <span style="font-size: 0.72rem; color: var(--text-muted); margin-top: 6px; display: block;">Works with any network client supporting standard MCP SSE transport. Replace <code>YOUR_LAYERLOFT_API_KEY</code> with your API key.</span>
            </div>
          </div>
        </div>

        <!-- 3. Available Tools Reference -->
        <div>
          <h3 style="margin-bottom: 6px; font-size: 1.05rem; font-weight: 700; color: var(--text-primary); display: flex; align-items: center; gap: 8px;">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color: var(--accent-cyan)"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>
            Available MCP Tools (6 Registered)
          </h3>
          <p style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 14px;">The following actions are exposed to connected AI assistants:</p>

          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(min(280px, 100%), 1fr)); gap: 12px;">
            <div style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 14px 16px;">
              <div style="font-family: monospace; font-size: 0.85rem; font-weight: 700; color: var(--accent-cyan); margin-bottom: 4px;">search_models</div>
              <div style="font-size: 0.78rem; color: var(--text-muted);">Search models by query, tags, category, or print status with result limits.</div>
            </div>

            <div style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 14px 16px;">
              <div style="font-family: monospace; font-size: 0.85rem; font-weight: 700; color: var(--accent-cyan); margin-bottom: 4px;">get_model_details</div>
              <div style="font-size: 0.78rem; color: var(--text-muted);">Fetch full model metadata, files list, print history, tags, and versions.</div>
            </div>

            <div style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 14px 16px;">
              <div style="font-family: monospace; font-size: 0.85rem; font-weight: 700; color: var(--accent-cyan); margin-bottom: 4px;">list_collections</div>
              <div style="font-size: 0.78rem; color: var(--text-muted);">List all project binders and curated model collections with model counts.</div>
            </div>

            <div style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 14px 16px;">
              <div style="font-family: monospace; font-size: 0.85rem; font-weight: 700; color: var(--accent-cyan); margin-bottom: 4px;">get_collection</div>
              <div style="font-size: 0.78rem; color: var(--text-muted);">Fetch details and list of 3D models contained inside a collection.</div>
            </div>

            <div style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 14px 16px;">
              <div style="font-family: monospace; font-size: 0.85rem; font-weight: 700; color: var(--accent-cyan); margin-bottom: 4px;">get_slicer_link</div>
              <div style="font-size: 0.78rem; color: var(--text-muted);">Generate direct <code>orcaslicer://</code>, <code>bambustudio://</code>, or <code>prusa://</code> deep links.</div>
            </div>

            <div style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 14px 16px;">
              <div style="font-family: monospace; font-size: 0.85rem; font-weight: 700; color: var(--accent-cyan); margin-bottom: 4px;">update_model</div>
              <div style="font-size: 0.78rem; color: var(--text-muted);">Update the title, print tips or tags of a model you own (admins: any model).</div>
            </div>
          </div>
        </div>
      </div>
    `;
  },

  smtpSettingsForm(config = {}) {
    config = config || {};
    return `
      <form onsubmit="App.handleSaveSMTP(event)">
        <div style="margin-bottom: 24px">
          <h3 style="margin-bottom: 6px; font-size: 1.05rem; font-weight: 700; color: var(--text-primary); display: flex; align-items: center; gap: 8px;">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color: var(--accent-cyan)"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>
            Outbound Mail Server (SMTP)
          </h3>
          <p style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 16px;">Configure an SMTP server for sending user invitations and password reset emails.</p>

          <div style="background: var(--bg-secondary); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 22px 24px; display: flex; flex-direction: column; gap: 16px;">
            <div>
              <label style="font-weight: 600; font-size: 0.85rem; color: var(--text-primary); display: block; margin-bottom: 5px;">SMTP Host</label>
              <input type="text" name="smtp_host" value="${this.esc(config.smtp_host || '')}" placeholder="smtp.gmail.com" class="form-input" style="width: 100%">
            </div>

            <div>
              <label style="font-weight: 600; font-size: 0.85rem; color: var(--text-primary); display: block; margin-bottom: 5px;">SMTP Port</label>
              <input type="number" name="smtp_port" value="${this.esc(config.smtp_port || 587)}" class="form-input" style="width: 100%">
            </div>

            <div>
              <label style="font-weight: 600; font-size: 0.85rem; color: var(--text-primary); display: block; margin-bottom: 5px;">Security & Encryption</label>
              <select name="smtp_secure" class="form-input" style="width: 100%">
                <option value="false" ${config.smtp_secure === 'false' ? 'selected' : ''}>STARTTLS (Port 587)</option>
                <option value="true" ${config.smtp_secure === 'true' ? 'selected' : ''}>SSL / TLS (Port 465)</option>
              </select>
            </div>

            <div>
              <label style="font-weight: 600; font-size: 0.85rem; color: var(--text-primary); display: block; margin-bottom: 5px;">SMTP Username</label>
              <input type="text" name="smtp_user" autocomplete="off" value="${this.esc(config.smtp_user || '')}" placeholder="user@example.com" class="form-input" style="width: 100%">
            </div>

            <div>
              <label style="font-weight: 600; font-size: 0.85rem; color: var(--text-primary); display: block; margin-bottom: 5px;">SMTP Password</label>
              <input type="password" name="smtp_pass" autocomplete="new-password" value="${this.esc(config.smtp_pass || '')}" placeholder="••••••••" class="form-input" style="width: 100%">
              ${config.smtp_has_pass ? `<div style="margin-top: 6px;">${this.secretReveal('smtp', 'password')}</div>` : ''}
            </div>

            <div style="grid-column: 1 / -1">
              <label for="instance-url-input" style="font-weight: 600; font-size: 0.85rem; color: var(--text-primary); display: block; margin-bottom: 5px;">LayerLoft web address</label>
              <input type="url" id="instance-url-input" name="instance_url" value="${this.esc(config.instance_url || '')}" placeholder="https://layerloft.example.com" class="form-input" style="width: 100%">
              <span style="font-size: 0.725rem; color: var(--text-muted); display: block; margin-top: 4px;">The address people open LayerLoft at. Links in password reset and invitation emails start with it. Without it, reset emails are only sent when LayerLoft is opened by an address on your own network (such as 192.168.1.20 or layerloft.local).</span>
            </div>

            <div>
              <label style="font-weight: 600; font-size: 0.85rem; color: var(--text-primary); display: block; margin-bottom: 5px;">Sender Email (From)</label>
              <input type="text" name="smtp_from" value="${this.esc(config.smtp_from || '')}" placeholder="LayerLoft &lt;noreply@example.com&gt;" class="form-input" style="width: 100%">
              <span style="font-size: 0.725rem; color: var(--text-muted); display: block; margin-top: 4px;">Display name and sender email address visible to recipients.</span>
            </div>
          </div>
        </div>

        <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; padding-top: 10px; border-top: 1px solid var(--border);">
          <button type="button" class="btn btn-secondary" onclick="App.testSMTP(event)" style="padding: 10px 18px; font-weight: 600;">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-right: 6px"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
            Send Test Email
          </button>
          <button type="submit" class="btn btn-primary" style="padding: 10px 24px; font-weight: 600;">Save SMTP Settings</button>
        </div>
      </form>`;
  },

  profilePage(user) {
    return `
      <div class="page-header">
        <div><h1 class="page-title">My Profile</h1><p class="page-subtitle">Manage your account settings</p></div>
      </div>
      <div class="card" style="max-width:600px">
        <form onsubmit="App.handleUpdateProfile(event)" class="form-grid">
          <div class="form-group">
            <label>Username</label>
            <input type="text" name="username" value="${this.esc(user.username)}" required class="form-input">
          </div>
          <div class="form-group">
            <label>Email</label>
            <input type="email" name="email" value="${this.esc(user.email || '')}" required class="form-input">
          </div>
          <div class="form-group">
            <label>New Password (leave blank to keep current)</label>
            <input type="password" name="password" placeholder="••••••••" class="form-input">
            <p style="font-size: 0.75rem; color: var(--text-muted); margin-top: 4px;">Must be at least 8 characters and contain both letters and numbers.</p>
          </div>
          <div class="form-group">
            <label>Preferred Slicer</label>
            <select name="preferred_slicer" class="form-input">
              <option value="" ${!user.preferred_slicer ? 'selected' : ''}>None (Ask every time)</option>
              <option value="orcaslicer" ${user.preferred_slicer === 'orcaslicer' ? 'selected' : ''}>OrcaSlicer</option>
              <option value="elegooslicer" ${user.preferred_slicer === 'elegooslicer' ? 'selected' : ''}>Elegoo Slicer</option>
                  <option value="crealityprint" ${user.preferred_slicer === 'crealityprint' ? 'selected' : ''}>Creality Print</option>
              <option value="cura" ${user.preferred_slicer === 'cura' ? 'selected' : ''}>Ultimaker Cura</option>
              <option value="bambustudio" ${user.preferred_slicer === 'bambustudio' ? 'selected' : ''}>Bambu Studio</option>
            </select>
          </div>
          <div style="margin-top:20px">
            <button type="submit" class="btn btn-primary">Update Profile</button>
          </div>
        </form>
      </div>`;
  },

  // Can the signed-in user change this model? The edit lock (#48), the same rule as
  // canEditModel in server/utils/editLock.js: "Change any model" changes every model,
  // "Change their own models" only the models their account added. A model with no
  // owner needs "Change any model".
  canEditModel(model) {
    const u = App.currentUser;
    if (!u || !model) return false;
    if (this.can('editAnyModel')) return true;
    return this.can('editOwnModels') && model.user_id != null && u.id != null && Number(model.user_id) === Number(u.id);
  },

  // Can the signed-in user delete this model? The same rule with the delete permissions.
  canDeleteModel(model) {
    const u = App.currentUser;
    if (!u || !model) return false;
    if (this.can('deleteAnyModel')) return true;
    return this.can('deleteOwnModels') && model.user_id != null && u.id != null && Number(model.user_id) === Number(u.id);
  },

  // Can the signed-in user change this collection? Its owner (with "Make collections"),
  // or an account that may manage every collection (mayChangeCollection on the server).
  canEditCollection(p) {
    const u = App.currentUser;
    if (!u || !p) return false;
    if (this.can('manageAllCollections')) return true;
    return this.can('createCollections') && p.user_id != null && Number(p.user_id) === Number(u.id);
  },

  projectsPage(projects = [], sortBy = 'recent', searchQuery = '') {
    const canCreate = this.can('createCollections');
    const selected = (App.selectedCollectionIds || []).filter(id => projects.some(p => p.id === id));
    const sortOpt = (v, label) => `<option value="${v}" ${sortBy === v ? 'selected' : ''}>${label}</option>`;
    return `
      <div class="page-header">
        <div><h1 class="page-title">Collections</h1><p class="page-subtitle">Group models into collections</p></div>
        ${canCreate ? '<button class="btn btn-primary" onclick="App.showCreateProject()">+ New Collection</button>' : ''}
      </div>
      <div class="toolbar">
        <div class="search-box">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          <input type="text" placeholder="Search collections..." id="collections-search-input" value="${this.esc(searchQuery)}" oninput="App.handleCollectionsSearch(this.value)">
        </div>
        <select class="filter-select" id="collections-sort" onchange="App.handleCollectionsSort(this.value)" title="Sort collections">
          ${sortOpt('recent', 'Newest first')}${sortOpt('name', 'Name')}${sortOpt('models', 'Most models')}
        </select>
      </div>
      <div class="model-grid" id="collections-grid"></div>
      ${selected.length ? this.collectionsBulkBar(selected.length) : ''}`;
  },

  collectionsBulkBar(count) {
    return `
      <div class="bulk-action-bar active" id="collections-bulk-bar">
        <div class="bulk-count">${this.countOf(count, 'collection')} selected</div>
        <div class="bulk-actions">
          <button class="btn btn-secondary btn-sm" onclick="App.bulkSetCollectionsVisibility('public')" title="Everyone signed in can see them">Make Public</button>
          <button class="btn btn-secondary btn-sm" onclick="App.bulkSetCollectionsVisibility('private')" title="Only the owner and admins can see them">Make Private</button>
          <button class="btn btn-danger btn-sm" onclick="App.bulkDeleteCollections()" style="display:inline-flex;align-items:center;gap:4px"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>Delete</button>
          <button class="btn btn-ghost btn-sm" onclick="App.clearCollectionSelection()">✕ Clear</button>
        </div>
      </div>`;
  },

  projectCard(p) {
    const thumbs = (p.sample_thumbnails || []).filter(Boolean);
    let thumb;
    if (thumbs.length >= 2) {
      const cells = thumbs.slice(0, 4).map(t => `<div class="collection-collage-cell"><img src="${this.esc(t)}" alt="" loading="lazy"></div>`).join('');
      thumb = `<div class="collection-collage-grid">${cells}</div>`;
    } else if (thumbs.length === 1) {
      thumb = `<img class="collection-single-thumb" src="${this.esc(thumbs[0])}" alt="" loading="lazy">`;
    } else {
      thumb = '<div class="collection-empty-thumb"><svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg></div>';
    }
    const lock = p.visibility === 'private' ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="flex-shrink:0;color:var(--accent-purple)" aria-label="Private"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>' : '';
    const canEdit = this.canEditCollection(p);
    const isSelected = (App.selectedCollectionIds || []).includes(p.id);
    const checkbox = canEdit ? `<div class="model-card-checkbox" onclick="App.toggleCollectionSelection(event, ${p.id})" title="Select"></div>` : '';
    return `
      <div class="model-card collection-card ${isSelected ? 'selected' : ''}" data-collection-id="${p.id}" onclick="App.handleCollectionCardClick(event, ${p.id})">
        ${checkbox}
        <div class="collection-thumb-wrapper">${thumb}</div>
        <div class="collection-card-body">
          <div class="collection-card-title">${lock}<span style="overflow:hidden;text-overflow:ellipsis">${this.esc(p.name)}</span>${p.is_smart ? this.smartIcon(14) : ''}</div>
          ${p.description ? `<div class="collection-card-desc">${this.esc(p.description)}</div>` : ''}
          <div class="model-card-meta">${this.countOf(p.model_count || 0, 'model')}</div>
        </div>
      </div>`;
  },

  // The model cards on a collection's page: the same cards as the Models page, with
  // this collection's own selection and a button that takes the model out of it.
  collectionModelsGrid(project, searchQuery = '') {
    const q = (searchQuery || '').toLowerCase().trim();
    const models = (project.models || []).filter(m => !q
      || (m.name || '').toLowerCase().includes(q)
      || (m.description || '').toLowerCase().includes(q)
      || (m.category_name || '').toLowerCase().includes(q));
    if (!models.length) {
      const empty = project.is_smart ? 'No models match the rules of this smart collection yet' : 'No models in this collection yet';
      return `<div class="empty-state" style="grid-column: 1/-1">${(project.models || []).length ? 'No models in this collection match your search' : empty}</div>`;
    }
    // A smart collection's models come from its rules: no remove or collection buttons (#53).
    const canEdit = this.canEditCollection(project) && !project.is_smart;
    return models.map(m => this.modelCard(m, { collectionId: canEdit ? project.id : null, smartCollection: !!project.is_smart })).join('');
  },

  collectionModelsBulkBar(projectId, count) {
    return `
      <div class="bulk-action-bar active" id="collection-models-bulk-bar">
        <div class="bulk-count">${this.countOf(count, 'model')} selected</div>
        <div class="bulk-actions">
          <button class="btn btn-secondary btn-sm" onclick="App.bulkAddSelectedToAnotherCollection(${projectId})" style="display:inline-flex;align-items:center;gap:4px"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/><line x1="12" y1="11" x2="12" y2="17"/><line x1="9" y1="14" x2="15" y2="14"/></svg>Copy to Collection</button>
          <button class="btn btn-danger btn-sm" onclick="App.bulkRemoveFromCollection(${projectId})" title="The models stay in your library">Remove from Collection</button>
          <button class="btn btn-ghost btn-sm" onclick="App.clearCollectionModelSelection()">✕ Clear</button>
        </div>
      </div>`;
  },

  projectDetail(project, searchQuery = '') {
    const canEdit = this.canEditCollection(project);
    const count = (project.models || []).length;
    const selected = (App.selectedCollectionModelIds || []).filter(id => (project.models || []).some(m => m.id === id));
    const types = (project.file_types || []).filter(t => t !== 'image').map(t => `<span class="badge badge-${this.esc(t)}">${this.esc(t)}</span>`).join(' ');
    const lock = project.visibility === 'private' ? '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:6px;color:var(--accent-purple)"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>' : '';
    const smartLine = project.is_smart
      ? `<p class="smart-rules-summary">${this.smartIcon(14)} ${this.esc(project.smart_rules_error || this.smartRulesSummary(project.smart_rules))}</p>`
      : '';
    const editButtons = canEdit ? `
          ${project.is_smart ? '' : `<button class="btn btn-primary btn-sm" onclick="App.openAddModelsToCollectionModal(${project.id})">+ Add Models</button>`}
          <button class="btn btn-secondary btn-sm" onclick="App.openEditProjectModal(${project.id})">Edit</button>
          <button class="btn btn-danger btn-sm" onclick="App.deleteProject(${project.id})" style="display:inline-flex;align-items:center;gap:4px"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>Delete</button>` : '';
    return `
      <div class="page-header">
        <div>
          <div class="breadcrumbs" style="margin-bottom:8px">
            <a href="#/collections"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg> Back to Collections</a>
          </div>
          <h1 class="page-title">${lock}${this.esc(project.name)}${project.is_smart ? ` ${this.smartIcon(18)}` : ''}</h1>
          <p class="page-subtitle">${project.description ? this.esc(project.description) : 'No description'}</p>
          ${smartLine}
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          ${count ? `<button class="btn btn-secondary btn-sm" onclick="App.downloadCollectionZip(${project.id})" title="Download every model's files as one .zip">Download ZIP</button>` : ''}
          ${editButtons}
        </div>
      </div>
      <div class="collection-stats-ribbon">
        <span class="collection-stat-pill"><strong>${this.countOf(count, 'model')}</strong></span>
        <span class="collection-stat-divider"></span>
        <span class="collection-stat-pill"><strong>${this.countOf(project.total_files || 0, 'file')}</strong></span>
        <span class="collection-stat-divider"></span>
        <span class="collection-stat-pill"><strong>${this.formatSize(project.total_size || 0)}</strong></span>
        ${types ? `<span class="collection-stat-divider"></span><span class="collection-stat-pill">${types}</span>` : ''}
      </div>
      ${count ? `
      <div class="toolbar">
        <div class="search-box">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          <input type="text" placeholder="Search this collection..." id="collection-models-search-input" value="${this.esc(searchQuery)}" oninput="App.handleCollectionModelsSearch(this.value)">
        </div>
      </div>` : ''}
      <div class="model-grid" id="collection-models-grid">
        ${this.collectionModelsGrid(project, searchQuery)}
      </div>
      ${canEdit && !project.is_smart && selected.length ? this.collectionModelsBulkBar(project.id, selected.length) : ''}`;
  },

  // Add or take out models: every library model with a tick for those in the collection.
  addModelsToCollectionModal(models = [], currentModelIds = [], projectId) {
    const items = models.map(m => `
        <label class="collection-model-picker-item" style="display:flex;align-items:center;flex-wrap:wrap;column-gap:10px;row-gap:2px;padding:8px 12px;border-radius:6px;cursor:pointer;user-select:none">
          <input type="checkbox" name="model_ids" value="${m.id}" ${currentModelIds.includes(m.id) ? 'checked' : ''} style="accent-color:var(--accent-cyan);width:16px;height:16px;cursor:pointer">
          <span style="font-weight:500;font-size:.88rem;color:var(--text-primary);flex:1 1 160px;min-width:0;overflow-wrap:anywhere">${this.esc(m.name)}</span>
          ${m.category_name ? `<span style="font-size:.72rem;color:var(--text-muted);margin-left:auto">${this.esc(m.category_name)}</span>` : ''}
        </label>`).join('');
    return `
      <form onsubmit="App.handleAddModelsToCollectionSubmit(event, ${Number(projectId)})">
        <p style="font-size:.85rem;color:var(--text-secondary);margin-bottom:10px">Ticked models are in this collection. Untick a model to take it out; it stays in your library.</p>
        <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px">
          <input type="text" class="form-input" placeholder="Search models..." oninput="App.filterModelPickerList(this.value)" style="flex:1 1 160px;min-width:0;font-size:.85rem;padding:8px 12px">
          <button type="button" class="btn btn-secondary btn-sm" onclick="App.toggleSelectAllPickerModels()">Tick / untick all shown</button>
        </div>
        <div id="model-picker-list" style="max-height:320px;overflow-y:auto;display:flex;flex-direction:column;gap:2px;margin-bottom:18px;border:1px solid var(--border);border-radius:8px;padding:6px;background:var(--bg-secondary)">
          ${items || '<div style="padding:16px;text-align:center;color:var(--text-muted)">Your library has no models yet</div>'}
        </div>
        <div class="form-actions" style="display:flex;justify-content:flex-end;gap:10px">
          <button type="button" class="btn btn-secondary" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Save</button>
        </div>
      </form>`;
  },

  editProjectModal(project) {
    return `
      <form onsubmit="App.handleProjectUpdateSubmit(event, ${Number(project.id)})" class="form-grid">
        <div class="form-group">
          <label>Collection Name</label>
          <input type="text" name="name" value="${this.esc(project.name || '')}" required class="form-input">
        </div>
        <div class="form-group">
          <label>Description</label>
          <textarea name="description" class="form-textarea">${this.esc(project.description || '')}</textarea>
        </div>
        <div class="form-group">
          <label>Visibility</label>
          <select name="visibility" class="form-input">
            <option value="public" ${project.visibility !== 'private' ? 'selected' : ''}>Public (Visible to everyone)</option>
            <option value="private" ${project.visibility === 'private' ? 'selected' : ''}>Private (Only you can see this)</option>
          </select>
        </div>
        ${project.is_smart ? `
        <input type="hidden" name="kind" value="smart">
        <div class="form-group">
          <label>Rules</label>
          ${this.smartRulesBuilder(App.smartDraft)}
        </div>` : ''}
        <div style="margin-top:20px;display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="btn btn-secondary" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Save</button>
        </div>
      </form>`;
  },

  // smart: true opens the form on a smart collection (#53), with App.smartDraft as its rules.
  projectForm(project = null, { smart = false } = {}) {
    return `
      <form onsubmit="App.handleProjectSubmit(event, ${project?.id || 'null'})" class="form-grid">
        <div class="form-group">
          <label>Collection Name</label>
          <input type="text" name="name" value="${this.esc(project?.name || '')}" required class="form-input" placeholder="e.g. Iron Man Helm">
        </div>
        <div class="form-group">
          <label>Description</label>
          <textarea name="description" class="form-textarea" placeholder="What is this collection about?">${this.esc(project?.description || '')}</textarea>
        </div>
        <div class="form-group">
          <label>Visibility</label>
          <select name="visibility" class="form-input">
            <option value="public" ${project?.visibility === 'public' ? 'selected' : ''}>Public (Visible to everyone)</option>
            <option value="private" ${project?.visibility === 'private' ? 'selected' : ''}>Private (Only you can see this)</option>
          </select>
        </div>
        ${project ? '' : `
        <div class="form-group">
          <label>Kind</label>
          <div class="collection-kind-choice">
            <label><input type="radio" name="kind" value="normal" ${smart ? '' : 'checked'} onchange="App.setCollectionKind(this.value)"> Normal: you add models by hand</label>
            <label><input type="radio" name="kind" value="smart" ${smart ? 'checked' : ''} onchange="App.setCollectionKind(this.value)"> ${this.smartIcon(13)} Smart: fills itself from rules</label>
          </div>
        </div>
        <div class="form-group" id="smart-rules-section" style="${smart ? '' : 'display:none'}">
          <label>Rules</label>
          ${this.smartRulesBuilder(App.smartDraft)}
        </div>`}
        <div style="margin-top:20px;display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="btn btn-secondary" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">${project ? 'Save' : 'Create'}</button>
        </div>
      </form>`;
  },

  /**
   * The model page's "Printer Fit" panel (#59): for each 3D file, which printers it
   * fits on. files are the model's files with their `size` (null until measured),
   * printers the printers with a bed size. measuring: ids of files being measured now;
   * failed: ids of files that could not be measured. Returns '' when there is nothing to show.
   */
  bedCheckPanel(files, printers, { measuring = [], failed = [], isAdmin = false } = {}) {
    const sized = (typeof BedCheck !== 'undefined' ? BedCheck.sizedFiles(files) : []).slice(0, 20);
    if (!sized.length) return '';
    if (!printers.length && !isAdmin) return '';
    const icon = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:6px"><rect x="3" y="14" width="18" height="6" rx="1"/><path d="M7 14V8l5-4 5 4v6"/></svg>';
    const header = `<div class="panel-header"><div class="panel-title">${icon}Printer Fit</div></div>`;
    if (!printers.length) {
      return `${header}<div class="panel-body"><p class="bed-check-empty" style="margin:0;color:var(--text-muted);font-size:.85rem">Add your printers' bed sizes in Settings &gt; 3D Printers to see which ones this model fits on.</p></div>`;
    }
    const line = (file, p) => {
      const fit = BedCheck.fileFit(file.size, p);
      const name = this.esc(p.name);
      if (fit.status === 'fits') return `<li class="bed-fit bed-fit-yes" data-printer-id="${this.esc(p.id)}"><span style="color:var(--success)">✓</span> Fits on <strong>${name}</strong>${fit.rotated ? ', turned 90° on the bed' : ''}</li>`;
      if (fit.status === 'batches') return `<li class="bed-fit bed-fit-batches" data-printer-id="${this.esc(p.id)}"><span style="color:var(--warning-text)">◐</span> Fits on <strong>${name}</strong>, but not all at once: print the objects in batches${fit.rotated ? ' (the largest one turned 90°)' : ''}</li>`;
      const why = fit.status === 'tooTall' ? 'too tall' : 'too big for the bed';
      return `<li class="bed-fit bed-fit-no" data-printer-id="${this.esc(p.id)}"><span style="color:var(--error)">✕</span> Doesn't fit on <strong>${name}</strong>: ${why}</li>`;
    };
    const blocks = sized.map(f => {
      const name = this.esc(f.original_name || f.filename || 'File');
      let body;
      if (f.size && BedCheck.cleanSize(f.size)) {
        const box = BedCheck.cleanSize(f.size);
        const largest = box.largest ? `, largest object ${BedCheck.sizeText(box.largest)}` : '';
        body = `<div class="bed-check-size" style="font-size:.8rem;color:var(--text-muted)">${BedCheck.sizeText(box)}${largest}</div>
          <ul style="list-style:none;margin:6px 0 0;padding:0;display:flex;flex-direction:column;gap:4px;font-size:.85rem">${printers.map(p => line(f, p)).join('')}</ul>`;
      } else if (failed.includes(f.id)) {
        body = '<div class="bed-check-size" style="font-size:.8rem;color:var(--text-muted)">Could not measure this file.</div>';
      } else if (measuring.includes(f.id)) {
        body = '<div class="bed-check-size" style="font-size:.8rem;color:var(--text-muted)">Measuring…</div>';
      } else {
        body = '<div class="bed-check-size" style="font-size:.8rem;color:var(--text-muted)">Not measured yet.</div>';
      }
      return `<div class="bed-check-file" data-file-id="${Number(f.id)}" style="padding:10px 16px;border-bottom:1px solid var(--border)">
          <div style="font-weight:600;font-size:.85rem;word-break:break-all">${name}</div>
          ${body}
        </div>`;
    }).join('');
    return `${header}<div class="panel-body no-pad">${blocks}</div>`;
  },

  /**
   * The Models page's "Fits on" filter (#59): the printers with a bed size. Only
   * shown when there is one. `current` is a printer id from the address, which
   * still shows when that printer was removed.
   */
  fitsFilterSelect(current = '') {
    const printers = ((typeof App !== 'undefined' && App.cache && App.cache.printers) || []);
    if (!printers.length && !current) return '';
    const opts = printers.map(p => `<option value="${this.esc(p.id)}" ${String(p.id) === String(current) ? 'selected' : ''}>Fits on ${this.esc(p.name)}</option>`);
    if (current && !printers.some(p => String(p.id) === String(current))) opts.unshift(`<option value="${this.esc(current)}" selected>Fits on (removed printer)</option>`);
    return `<select class="filter-select" id="filter-fits" onchange="App.handleFilter()" title="Models whose 3D files fit a printer's bed" aria-label="Fits on printer">
          <option value="">Any Printer</option>${opts.join('')}
        </select>`;
  },

  // ─── Smart collections (#53) ──────────────────────────────────────────────
  // The fields a smart collection's rules can use, with their operators. Each
  // operator is [id, label, value kind]. The server checks the same list.
  smartRuleFields() {
    const text = [['contains', 'contains', 'text'], ['notContains', 'does not contain', 'text'], ['is', 'is', 'text'], ['isEmpty', 'is empty', 'none']];
    return [
      { id: 'tag', label: 'Tag', ops: [['is', 'is', 'tag'], ['isNot', 'is not', 'tag'], ['contains', 'name contains', 'text'], ['notContains', 'name does not contain', 'text'], ['isEmpty', 'has no tags', 'none']] },
      { id: 'category', label: 'Category', ops: [['is', 'is', 'category'], ['isNot', 'is not', 'category'], ['contains', 'name contains', 'text'], ['isEmpty', 'is not set', 'none']] },
      { id: 'creator', label: 'Creator', ops: text },
      { id: 'license', label: 'License', ops: text },
      { id: 'fileType', label: 'File type', ops: [['is', 'has a file of type', 'fileType'], ['isNot', 'has no file of type', 'fileType']] },
      { id: 'fileSize', label: 'File size', ops: [['greaterThan', 'is over (MB)', 'megabytes'], ['lessThan', 'is under (MB)', 'megabytes']] },
      { id: 'dateAdded', label: 'Date added', ops: [['inLastDays', 'is in the last (days)', 'days'], ['before', 'is before', 'date'], ['after', 'is after', 'date']] },
      { id: 'uploader', label: 'Uploader account', ops: [['is', 'is', 'user'], ['isNot', 'is not', 'user']] },
      { id: 'customField', label: 'Custom field', key: true, ops: [['contains', 'contains', 'text'], ['is', 'is', 'text'], ['isSet', 'is filled in', 'none'], ['isNotSet', 'is empty', 'none']] },
      { id: 'printed', label: 'Has a printed log', ops: [['is', 'is', 'boolean']] },
      { id: 'fitsOn', label: 'Fits on printer', ops: [['is', 'is', 'printer']] },
      { id: 'search', label: 'Search text', ops: [['matches', 'finds the model', 'text']] }
    ];
  },

  smartFileTypes: ['stl', '3mf', 'step', 'obj', 'amf', 'gltf', 'ply', 'gcode', 'f3d', 'scad', 'zip', 'image', 'document'],

  /** The small icon beside a smart collection's name. */
  smartIcon(size = 13) {
    return `<svg class="smart-collection-icon" width="${Number(size)}" height="${Number(size)}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="Smart collection"><title>Smart collection: fills itself from its rules</title><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`;
  },

  /** The value box of one rule, by the kind of value its operator takes. */
  smartRuleValueInput(rule, kind, index) {
    const attrs = `name="smart_value" class="form-input smart-rule-value" aria-label="Value of rule ${index + 1}"`;
    const set = `App.changeSmartRule(${index}, 'value', this.value)`;
    const value = rule.value === undefined || rule.value === null ? '' : String(rule.value);
    const options = (items, current, missing = '(deleted)') => {
      const list = items.map(([v, label]) => `<option value="${this.esc(v)}" ${String(v) === current ? 'selected' : ''}>${this.esc(label)}</option>`);
      // A choice that is gone (a deleted tag, say) still shows, so it can be changed.
      if (current && !items.some(([v]) => String(v) === current)) list.unshift(`<option value="${this.esc(current)}" selected>${this.esc(missing)}</option>`);
      return list.join('');
    };
    const cache = (typeof App !== 'undefined' && App.cache) || {};
    switch (kind) {
      case 'none': return '';
      case 'tag': return `<select ${attrs} onchange="${set}">${options((cache.tags || []).map(t => [t.id, t.name]), value)}</select>`;
      case 'category': return `<select ${attrs} onchange="${set}">${options((cache.categories || []).map(c => [c.id, c.name]), value)}</select>`;
      case 'user': {
        // Only admins get the list of accounts; anyone else can pick their own.
        const users = this.smartRuleUsers();
        return `<select ${attrs} onchange="${set}">${options(users.map(u => [u.id, u.username]), value, (cache.users || []).length ? '(deleted)' : `account #${value}`)}</select>`;
      }
      case 'fileType': return `<select ${attrs} onchange="${set}">${options(this.smartFileTypes.map(t => [t, t.toUpperCase()]), value)}</select>`;
      case 'boolean': return `<select ${attrs} onchange="${set}">${options([['true', 'yes'], ['false', 'no']], value)}</select>`;
      // The printers with a bed size (#59). A printer removed since still shows, so it can be changed.
      case 'printer': return `<select ${attrs} onchange="${set}">${options((cache.printers || []).map(p => [p.id, p.name]), value, '(removed printer)')}</select>`;
      case 'megabytes': return `<input type="number" min="0" step="any" ${attrs} value="${this.esc(value)}" placeholder="MB" oninput="${set}">`;
      case 'days': return `<input type="number" min="1" step="1" ${attrs} value="${this.esc(value)}" placeholder="days" oninput="${set}">`;
      case 'date': return `<input type="date" ${attrs} value="${this.esc(value)}" onchange="${set}">`;
      default: return `<input type="text" maxlength="200" ${attrs} value="${this.esc(value)}" oninput="${set}">`;
    }
  },

  smartRuleUsers() {
    const cache = (typeof App !== 'undefined' && App.cache) || {};
    if ((cache.users || []).length) return cache.users;
    const me = typeof App !== 'undefined' && App.currentUser;
    return me ? [me] : [];
  },

  smartRuleRow(rule, index) {
    const fields = this.smartRuleFields();
    const field = fields.find(f => f.id === rule.field) || fields[0];
    const op = field.ops.find(o => o[0] === rule.op) || field.ops[0];
    const fieldOpts = fields.map(f => `<option value="${f.id}" ${f.id === field.id ? 'selected' : ''}>${this.esc(f.label)}</option>`).join('');
    const opOpts = field.ops.map(o => `<option value="${o[0]}" ${o[0] === op[0] ? 'selected' : ''}>${this.esc(o[1])}</option>`).join('');
    const key = field.key ? `<input type="text" name="smart_key" maxlength="200" class="form-input smart-rule-key" placeholder="Field name" aria-label="Custom field name of rule ${index + 1}" value="${this.esc(rule.key || '')}" oninput="App.changeSmartRule(${index}, 'key', this.value)">` : '';
    return `
      <div class="smart-rule-row" data-rule-index="${index}">
        <select name="smart_field" class="form-input smart-rule-field" aria-label="Field of rule ${index + 1}" onchange="App.changeSmartRule(${index}, 'field', this.value)">${fieldOpts}</select>
        ${key}
        <select name="smart_op" class="form-input smart-rule-op" aria-label="Operator of rule ${index + 1}" onchange="App.changeSmartRule(${index}, 'op', this.value)">${opOpts}</select>
        ${this.smartRuleValueInput(rule, op[2], index)}
        <button type="button" class="btn btn-ghost btn-xs smart-rule-remove" onclick="App.removeSmartRule(${index})" title="Remove this rule" aria-label="Remove rule ${index + 1}">✕</button>
      </div>`;
  },

  smartRuleRows(draft) {
    const rules = (draft && draft.rules) || [];
    return rules.length
      ? rules.map((r, i) => this.smartRuleRow(r, i)).join('')
      : '<div class="smart-rules-empty">No rules yet. Add one to choose which models go in.</div>';
  },

  /** The rule builder of a smart collection, with the live count of matching models. */
  smartRulesBuilder(draft) {
    const match = draft && draft.match === 'any' ? 'any' : 'all';
    return `
      <div class="smart-rules-builder" id="smart-rules-builder">
        <div class="smart-rules-match">
          Models that match
          <select name="smart_match" class="form-input" aria-label="Match all or any of the rules" onchange="App.setSmartMatch(this.value)">
            <option value="all" ${match === 'all' ? 'selected' : ''}>all</option>
            <option value="any" ${match === 'any' ? 'selected' : ''}>any</option>
          </select>
          of these rules:
        </div>
        <div id="smart-rules-list">${this.smartRuleRows(draft)}</div>
        <div class="smart-rules-footer">
          <button type="button" class="btn btn-secondary btn-sm" onclick="App.addSmartRule()">+ Add rule</button>
          <span id="smart-rules-count" class="smart-rules-count" aria-live="polite"></span>
        </div>
      </div>`;
  },

  /** One line that says what a smart collection's rules find, for its page. */
  smartRulesSummary(smartRules) {
    if (!smartRules || !Array.isArray(smartRules.rules)) return '';
    const fields = this.smartRuleFields();
    const cache = (typeof App !== 'undefined' && App.cache) || {};
    const nameOf = (list, id, prop) => {
      const item = (list || []).find(x => Number(x.id) === Number(id));
      return item ? item[prop] : '(deleted)';
    };
    const parts = smartRules.rules.map(r => {
      const field = fields.find(f => f.id === r.field);
      if (!field) return '';
      const op = field.ops.find(o => o[0] === r.op) || ['', r.op, 'text'];
      let value = r.value;
      if (op[2] === 'tag') value = nameOf(cache.tags, r.value, 'name');
      else if (op[2] === 'category') value = nameOf(cache.categories, r.value, 'name');
      else if (op[2] === 'user') {
        const name = nameOf(this.smartRuleUsers(), r.value, 'username');
        // Only admins have the list of accounts, so for anyone else an unknown one is just a number.
        value = name === '(deleted)' && !(cache.users || []).length ? `account #${r.value}` : name;
      }
      else if (op[2] === 'boolean') value = r.value ? 'yes' : 'no';
      else if (op[2] === 'printer') {
        const printer = (cache.printers || []).find(p => String(p.id) === String(r.value));
        value = printer ? printer.name : '(removed printer)';
      }
      const label = field.key ? `${field.label} "${r.key}"` : field.label;
      return `${label} ${op[1]}${op[2] === 'none' ? '' : ` ${value}`}`;
    }).filter(Boolean);
    return `${smartRules.match === 'any' ? 'Any' : 'All'} of: ${parts.join('; ')}`;
  },

  smtpTestModal(defaultEmail = '') {
    return `
      <form onsubmit="App.handleSendTestEmail(event)" class="form-grid">
        <p style="font-size: 0.9rem; color: var(--text-secondary); margin-bottom: 16px;">
          Enter the email address where you would like to receive the test message.
        </p>
        <div class="form-group">
          <label>Recipient Email</label>
          <input type="email" name="test_email" value="${this.esc(defaultEmail)}" required placeholder="e.g. you@example.com" class="form-input">
        </div>
        <div style="margin-top:20px; display:flex; justify-content:flex-end; gap:10px;">
          <button type="button" class="btn btn-secondary" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary" id="send-test-btn">Send Test</button>
        </div>
      </form>`;
  },

  shareModal(modelId) {
    return `
      <div class="form-grid">
        <p style="color:var(--text-secondary);font-size:.9rem;margin-bottom:16px">Create a public link to share this model with others.</p>
        <div class="form-group">
          <label>Expiry (optional)</label>
          <select id="share-expiry" class="form-input">
            <option value="">Never expires</option>
            <option value="1">1 day</option>
            <option value="7">7 days</option>
            <option value="30">30 days</option>
          </select>
        </div>
        <button class="btn btn-primary" onclick="App.generateShare(${modelId})" style="width:100%;margin-top:10px">Generate Link</button>
        <div id="share-result" style="margin-top:20px;display:none">
          <label>Public Link</label>
          <div style="display:flex;gap:8px;margin-top:8px">
            <input type="text" id="share-link-input" readonly class="form-input" style="flex:1">
            <button class="btn btn-secondary" onclick="App.copyShareLink()">Copy</button>
          </div>
        </div>
      </div>`;
  },

  publicModelDetail(model) {
    // Simplified version of modelDetail for public viewing
    // The first file the 3D viewer can show, in the order the model cards use.
    const stlFile = ['stl', '3mf', 'obj', 'amf', 'gltf', 'ply', 'step'].map(t => model.files.find(f => f.file_type === t)).find(Boolean);
    return `
      <div style="max-width:1000px;margin:0 auto;padding:20px">
        <div class="detail-header">
          <div><h1 class="page-title">${this.esc(model.name)}</h1><p class="page-subtitle">Public Shared Model</p></div>
        </div>
        <div class="detail-layout">
          <div>
            ${stlFile ? `
              <div class="glass-panel" style="margin-bottom:24px">
                <div class="panel-header"><div class="panel-title"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:6px"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>3D Studio Preview</div></div>
                <div class="panel-body no-pad">
                  <div class="viewer-container" id="public-viewer" data-stl-url="${this.esc(stlFile.url)}"></div>
                </div>
              </div>` : ''}
            <div class="glass-panel">
              <div class="panel-header"><div class="panel-title"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:6px"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>Description</div></div>
              <div class="panel-body">${this.esc(model.description || 'No description')}</div>
            </div>
          </div>
          <div>
            <div class="glass-panel">
              <div class="panel-header" style="display:flex;justify-content:space-between;align-items:center"><div class="panel-title"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:6px"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>Files</div>${(model.files && model.files.length > 0) ? `<a href="/api/models/${model.id}/download${model.share_slug ? '?share=' + encodeURIComponent(model.share_slug) : ''}" class="btn btn-primary btn-xs" download style="display:inline-flex;align-items:center;gap:4px;text-decoration:none"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>Download All (.zip)</a>` : ''}</div>
              <div class="panel-body no-pad">
                ${model.files.map(f => `
                  <div class="file-item">
                    <div style="display:flex;align-items:center;gap:10px;flex:1;min-width:0">
                      ${this.fileTypeIcon(f.file_type)}
                      <div style="min-width:0;flex:1">
                        <div class="file-name" title="${this.esc(f.original_name)}">${this.esc(f.original_name)}</div>
                        <div class="file-meta">${this.formatSize(f.file_size)}</div>
                      </div>
                    </div>
                    <a href="${this.esc(f.url)}" download class="file-action-btn" title="Download"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg></a>
                  </div>`).join('')}
              </div>
            </div>
          </div>
        </div>
      </div>`;
  },

  aboutSection(versionInfo = {}) {
    const supportUrl = this.supportUrl();
    const renderedChangelog = this.renderMarkdown(versionInfo.changelog || 'No release notes available.');
    return `
      <div class="glass-panel">
        <div class="panel-header"><div class="panel-title">About LayerLoft</div></div>
        <div class="panel-body">
          <div style="display:flex;gap:24px;align-items:flex-start;margin-bottom:24px;flex-wrap:wrap">
            <div style="display:flex;align-items:center;justify-content:center">
              <img src="/img/logo-icon.png?v=36" alt="LayerLoft" style="width:84px;height:84px;object-fit:contain;filter:drop-shadow(0 6px 18px rgba(37,99,235,0.4)) drop-shadow(0 2px 6px rgba(56,189,248,0.25))">
            </div>
            <div style="flex:1">
              <h3 style="margin:0 0 4px 0;font-size:1.4rem;background:var(--accent-gradient);-webkit-background-clip:text;-webkit-text-fill-color:transparent">LayerLoft</h3>
              <p style="margin:0;font-size:.9rem;color:var(--text-secondary)">Self-hosted 3D model management for enthusiasts and professionals.</p>
              <div style="margin-top:12px;display:flex;gap:12px">
                <a href="https://github.com/RrrrobertB1992/LayerLoft" target="_blank" class="btn btn-secondary btn-xs">
                  <svg height="14" viewBox="0 0 16 16" width="14" style="vertical-align:middle;margin-right:6px"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"></path></svg>
                  GitHub Repository
                </a>
                ${supportUrl ? `<a href="${this.escapeHtml(supportUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-xs" style="color:var(--amber);border-color:color-mix(in srgb, var(--amber) 30%, transparent)">
                  <svg height="14" viewBox="0 0 24 24" width="14" style="vertical-align:middle;margin-right:6px"><path fill="currentColor" d="M23.881 8.948c-.773-4.085-4.859-4.593-4.859-4.593H.724c-.304 0-.55.245-.55.55v14.23c0 .305.246.55.55.55h16.471c.305 0 .55-.245.55-.55 0-2.81 2.503-2.658 2.503-6.19 0-1.63-.231-3.081-.231-3.081s4.536.852 3.864-1.416zm-7.653 4.295c-.328.328-.775.464-1.121.353-.346-.111-.57-.424-.57-.751 0-.327.224-.64.57-.751.346-.111.793.025 1.121.353.328.328.328.86 0 1.188z"></path></svg>
                  Buy me a Coffee
                </a>` : ''}
            </div>
          </div>
          
          <div style="border-top:1px solid var(--border);padding-top:20px;margin-top:20px">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
              <div style="font-weight:600;font-size:.95rem">Version Information</div>
              <span class="badge badge-tag" style="background:var(--bg-input)">${versionInfo.currentVersion ? 'v' + this.escapeHtml(versionInfo.currentVersion) : 'Version unknown'}</span>
            </div>
            
            ${versionInfo.hasUpdate ? `
              <div style="background:color-mix(in srgb, var(--amber) 10%, transparent);border:1px solid color-mix(in srgb, var(--amber) 20%, transparent);padding:16px;border-radius:8px;margin-bottom:20px">
                <div style="display:flex;justify-content:space-between;align-items:center">
                  <div style="color:var(--amber);font-weight:600;display:flex;align-items:center;gap:6px"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/></svg>Update available: v${this.esc(versionInfo.latestVersion)}</div>
                  <a href="${this.esc(this.safeUrl(versionInfo.url))}" target="_blank" class="btn btn-primary btn-xs">View on GitHub</a>
                </div>
              </div>
            ` : '<div style="color:var(--success);font-size:.85rem;margin-bottom:20px">✓ You are running the latest version</div>'}

            <div style="font-weight:600;font-size:.95rem;margin-bottom:12px">What\'s New</div>
            <div class="changelog-body" style="background:color-mix(in srgb, var(--tint) 3%, transparent);border:1px solid var(--border);border-radius:12px;padding:20px;max-height:600px;overflow-y:auto;font-size:.9rem;line-height:1.6;color:var(--text-secondary)">${renderedChangelog}</div>
          </div>
        </div>
      </div>`;
  },

  renderMarkdown(text) {
    if (!text) return '';
    let escaped = String(text)
      .replace(/\u0000/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

    // Code is set aside first, so the formatting below (bold, headers, lists, line
    // breaks) never changes what is inside it, and put back at the end.
    const codeParts = [];
    const keepCode = html => `\u0000${codeParts.push(html) - 1}\u0000`;
    escaped = escaped.replace(/```([\s\S]*?)```/g, (m, code) => keepCode(`<pre><code>${code.trim()}</code></pre>`));
    escaped = escaped.replace(/`([^`]+)`/g, (m, code) => keepCode(`<code>${code}</code>`));

    // Headers
    escaped = escaped.replace(/^#### (.*$)/gim, '<h4>$1</h4>');
    escaped = escaped.replace(/^### (.*$)/gim, '<h3>$1</h3>');
    escaped = escaped.replace(/^## (.*$)/gim, '<h2>$1</h2>');
    escaped = escaped.replace(/^# (.*$)/gim, '<h1>$1</h1>');

    // Bold / Italic / Strike
    escaped = escaped.replace(/\*\*\*(.*?)\*\*\*/g, '<strong><em>$1</em></strong>');
    escaped = escaped.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
    escaped = escaped.replace(/\*(.*?)\*/g, '<em>$1</em>');
    escaped = escaped.replace(/~~(.*?)~~/g, '<del>$1</del>');

    // Blockquotes
    escaped = escaped.replace(/^\> (.*$)/gim, '<blockquote>$1</blockquote>');

    // Horizontal Rule
    escaped = escaped.replace(/^---$/gim, '<hr>');

    // Images: enforce safe protocol on src and safe alt text
    escaped = escaped.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (m, alt, src) => {
      const cleanSrc = this.safeUrl(src);
      if (!cleanSrc) return '';
      // The text was escaped above already, so its & is &amp; here: not escaped twice.
      return `<img src="${cleanSrc}" alt="${alt}" loading="lazy">`;
    });

    // Links: enforce safe protocol on href
    escaped = escaped.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (m, label, href) => {
      const cleanHref = this.safeUrl(href);
      if (!cleanHref) return label;
      return `<a href="${cleanHref}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    });

    // Lists
    escaped = escaped.replace(/^\s*[-*+]\s+(.*)$/gim, '<li style="margin-left:20px">$1</li>');
    escaped = escaped.replace(/^\s*\d+\.\s+(.*)$/gim, '<li style="margin-left:20px">$1</li>');

    // A picture alone on its line is a block of its own.
    escaped = escaped.replace(/^[ \t]*(<img [^>\n]*>)[ \t]*$/gim, '<div class="md-figure">$1</div>');

    // Newlines to BR
    escaped = escaped.replace(/\n/gim, '<br>');
    escaped = escaped.replace(/\u0000(\d+)\u0000/g, (m, i) => codeParts[Number(i)]);

    // Headings, rules, code blocks and lone pictures space themselves: the line breaks next to
    // them (a blank line before or after) would only add a gap.
    escaped = escaped.replace(/(?:<br>)+(?=<(?:h[1-4]|hr|pre|div class="md-figure")[ >])/g, '');
    escaped = escaped.replace(/(<\/h[1-4]>|<hr>|<\/pre>|<\/div>)(?:<br>)+/g, '$1');

    return `<div class="markdown-body">${escaped}</div>`;
  },

  uploadProgressBox(progress = {}) {
    const { percent = 0, loaded = 0, total = 0, speed = 0, etaSec = 0 } = progress;
    const speedStr = speed > 1024 * 1024 
      ? `${(speed / (1024 * 1024)).toFixed(1)} MB/s` 
      : `${(speed / 1024).toFixed(0)} KB/s`;
    
    let etaStr = '';
    if (etaSec > 60) {
      const m = Math.floor(etaSec / 60);
      const s = etaSec % 60;
      etaStr = `~${m}m ${s}s remaining`;
    } else if (etaSec > 0) {
      etaStr = `~${etaSec}s remaining`;
    } else {
      etaStr = 'Finishing...';
    }

    return `
      <div class="upload-progress-box">
        <div class="upload-progress-header">
          <span style="color:var(--accent-cyan)">⏳ Uploading...</span>
          <span style="font-weight:700">${percent}%</span>
        </div>
        <div class="upload-progress-track">
          <div class="upload-progress-fill" style="width:${percent}%"></div>
        </div>
        <div class="upload-progress-footer">
          <span>${this.formatSize(loaded)} / ${this.formatSize(total)} (${speedStr})</span>
          <span>${etaStr}</span>
        </div>
      </div>
    `;
  },

  whatsNewModal(version = '', releaseNotes = []) {
    const supportUrl = this.supportUrl();
    const latestNote = releaseNotes && releaseNotes.length ? releaseNotes[0] : null;
    const changelogHtml = latestNote ? `
      <div class="markdown-body" style="font-size: 0.875rem; line-height: 1.6; max-height: 380px; overflow-y: auto; padding: 16px; background: var(--bg-primary); border-radius: 10px; border: 1px solid var(--border);">
        <h3 style="margin-top:0;margin-bottom:12px;color:var(--accent-cyan)">${this.escapeHtml(latestNote.title || 'LayerLoft ' + version)}</h3>
        <div style="white-space: pre-wrap; font-family: var(--font); color: var(--text-secondary); font-size: 0.82rem;">${this.escapeHtml(latestNote.content || latestNote.rawMarkdown || '')}</div>
      </div>
    ` : `
      <div style="text-align:center;padding:28px 20px;color:var(--text-muted);font-size:0.875rem;background:var(--bg-primary);border-radius:10px;border:1px solid var(--border)">
        Changelog details are available on <a href="https://github.com/RrrrobertB1992/LayerLoft/releases" target="_blank" rel="noopener noreferrer" style="color:var(--accent-cyan);font-weight:600">GitHub Releases</a>.
      </div>
    `;

    return `
      <div class="whats-new-container" style="max-width: 720px; margin: 0 auto">
        <!-- Hero Header with Official Logo -->
        <div style="text-align:center;padding:10px 10px 18px;position:relative">
          <div style="position:relative;margin-bottom:16px;display:inline-block">
            <img src="/img/logo-icon.png?v=36" alt="LayerLoft" width="94" height="94" style="display:block;margin:0 auto;filter:drop-shadow(0 8px 24px rgba(37,99,235,0.4)) drop-shadow(0 2px 8px rgba(56,189,248,0.3));object-fit:contain">
          </div>

          <div style="display:flex;align-items:center;justify-content:center;gap:8px;margin-bottom:10px">
            <div style="display:inline-flex;align-items:center;gap:6px;background:color-mix(in srgb, var(--blue) 12%, transparent);color:var(--blue-text);border:1px solid color-mix(in srgb, var(--blue) 30%, transparent);padding:3px 12px;border-radius:20px;font-size:0.75rem;font-weight:700;letter-spacing:0.06em;text-transform:uppercase">
              <span style="width:6px;height:6px;border-radius:50%;background:var(--sky-text);box-shadow:0 0 8px var(--sky-text)"></span>
              ${version ? `Version ${this.escapeHtml(version)}` : 'LayerLoft'}
            </div>
          </div>

          <h2 style="font-size:1.55rem;font-weight:800;letter-spacing:-0.02em;margin:0 0 8px;color:var(--text-primary)">
            Welcome to LayerLoft
          </h2>
          <p style="color:var(--text-secondary);font-size:0.88rem;line-height:1.55;max-width:540px;margin:0 auto">
            Your self-hosted 3D vault and slicing workspace — now with unmounted storage protection, full-height 3D studio, intuitive orbit controls, and native MCP.
          </p>
        </div>

        

        <!-- Tabs Navigation -->
        <div style="display:flex;gap:8px;margin-bottom:16px;border-bottom:1px solid var(--border);padding-bottom:10px">
          <button id="whatsnew-tab-btn-highlights" class="btn btn-secondary btn-sm active" onclick="App.switchWhatsNewTab('highlights')" style="font-weight:600;display:inline-flex;align-items:center;gap:6px">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
            <span>Highlights & Features</span>
          </button>
          <button id="whatsnew-tab-btn-changelog" class="btn btn-secondary btn-sm" onclick="App.switchWhatsNewTab('changelog')" style="font-weight:600;display:inline-flex;align-items:center;gap:6px">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
            <span>Full Changelog</span>
          </button>
        </div>

        <!-- Highlights Content -->
        <div id="whatsnew-content-highlights" style="display:block">
          <!-- 4-Card Bento Grid -->
          <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(min(280px, 100%), 1fr));gap:12px;margin-bottom:18px">
            <div style="background:var(--bg-card);border:1px solid var(--border);border-radius:12px;padding:15px;display:flex;gap:12px;align-items:flex-start;box-shadow:0 2px 8px color-mix(in srgb, var(--shade) 15%, transparent)">
              <div style="width:38px;height:38px;border-radius:10px;background:color-mix(in srgb, var(--accent-cyan) 15%, transparent);color:var(--accent-cyan);display:flex;align-items:center;justify-content:center;flex-shrink:0">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>
              </div>
              <div>
                <div style="font-weight:700;font-size:0.9rem;color:var(--text-primary);margin-bottom:3px">Unmounted Storage Guard</div>
                <div style="font-size:0.8rem;color:var(--text-secondary);line-height:1.45">Safeguards your database against accidental wipes if library shares or NAS arrays are unmounted or empty during sync. (by @zampierilucas)</div>
              </div>
            </div>

            <div style="background:var(--bg-card);border:1px solid var(--border);border-radius:12px;padding:15px;display:flex;gap:12px;align-items:flex-start;box-shadow:0 2px 8px color-mix(in srgb, var(--shade) 15%, transparent)">
              <div style="width:38px;height:38px;border-radius:10px;background:color-mix(in srgb, var(--success) 15%, transparent);color:var(--success);display:flex;align-items:center;justify-content:center;flex-shrink:0">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
              </div>
              <div>
                <div style="font-weight:700;font-size:0.9rem;color:var(--text-primary);margin-bottom:3px">Full-Height 3D Studio</div>
                <div style="font-size:0.8rem;color:var(--text-secondary);line-height:1.45">Responsive viewer canvas expands to fill the viewport height on 1080p, 1440p, and 4K displays with zero wasted space. (by @zampierilucas)</div>
              </div>
            </div>

            <div style="background:var(--bg-card);border:1px solid var(--border);border-radius:12px;padding:15px;display:flex;gap:12px;align-items:flex-start;box-shadow:0 2px 8px color-mix(in srgb, var(--shade) 15%, transparent)">
              <div style="width:38px;height:38px;border-radius:10px;background:color-mix(in srgb, var(--accent-purple) 15%, transparent);color:var(--accent-purple);display:flex;align-items:center;justify-content:center;flex-shrink:0">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>
              </div>
              <div>
                <div style="font-weight:700;font-size:0.9rem;color:var(--text-primary);margin-bottom:3px">Intuitive Orbit Controls</div>
                <div style="font-size:0.8rem;color:var(--text-secondary);line-height:1.45">Auto-rotation instantly stops upon manual mouse drag or pan, locking the model securely at your chosen angle. (by @zampierilucas)</div>
              </div>
            </div>

            <div style="background:var(--bg-card);border:1px solid var(--border);border-radius:12px;padding:15px;display:flex;gap:12px;align-items:flex-start;box-shadow:0 2px 8px color-mix(in srgb, var(--shade) 15%, transparent)">
              <div style="width:38px;height:38px;border-radius:10px;background:color-mix(in srgb, var(--amber) 15%, transparent);color:var(--amber);display:flex;align-items:center;justify-content:center;flex-shrink:0">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
              </div>
              <div>
                <div style="font-weight:700;font-size:0.9rem;color:var(--text-primary);margin-bottom:3px">Native MCP Server & 3MF Studio</div>
                <div style="font-size:0.8rem;color:var(--text-secondary);line-height:1.45">Connect Claude & Cursor directly via MCP, inspect multi-color 3MF assemblies, and restore backups with 1 click.</div>
              </div>
            </div>
          </div>

          <!-- Open Source & Support Section: only when a support link is set -->
          ${supportUrl ? `
          <div style="background:linear-gradient(135deg, color-mix(in srgb, var(--amber) 8%, transparent), color-mix(in srgb, var(--blue) 6%, transparent));border:1px solid color-mix(in srgb, var(--amber) 25%, transparent);border-radius:12px;padding:14px 18px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:20px">
            <div>
              <div style="font-weight:700;font-size:0.88rem;color:var(--text-primary);display:flex;align-items:center;gap:6px;margin-bottom:3px">
                <span>Support LayerLoft Development</span>
              </div>
              <div style="font-size:0.8rem;color:var(--text-secondary);line-height:1.4">
                LayerLoft is 100% free and open source. Consider supporting its maintenance!
              </div>
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
              <a href="https://github.com/RrrrobertB1992/LayerLoft" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="font-weight:600">GitHub</a>
              <a href="${this.escapeHtml(supportUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm" style="background:var(--amber);border-color:var(--amber);color:var(--shade);font-weight:700">Support</a>
            </div>
          ` : ''}
          </div>
        </div>

        <!-- Changelog Content -->
        <div id="whatsnew-content-changelog" style="display:none;margin-bottom:20px">
          ${changelogHtml}
        </div>

        <!-- Dismiss / CTA -->
        <div>
          <button class="btn btn-primary btn-md" onclick="App.dismissWhatsNew()" style="width:100%;font-weight:700;padding:11px 20px;font-size:0.92rem;border-radius:8px">
            Get Started with v${version}
          </button>
        </div>
      </div>
    `;
  }
};

/* ─── Color picker behavior ─────────────────────────────────────────────── */
// Works every picker that UI.colorPicker draws, wherever it is on the page, by
// listening on the document: clicks and arrow keys on the preset colors, the
// Custom color button, the sliders and the hex box. Each change sets the hidden
// input and fires an input event on it.
const ColorPicker = {
  // The check mark on a chosen color is dark or light by that color, not by the theme.
  INK_DARK: '#0b0f19',
  INK_LIGHT: '#ffffff',

  // A hex code in any usual form (with or without the #, three or six digits) as
  // lowercase '#rrggbb'; anything else as null.
  normalize(value) {
    let v = String(value ?? '').trim().toLowerCase();
    if (v.startsWith('#')) v = v.slice(1);
    if (/^[0-9a-f]{3}$/.test(v)) v = v.split('').map(c => c + c).join('');
    return /^[0-9a-f]{6}$/.test(v) ? `#${v}` : null;
  },

  /** The color's relative luminance (WCAG), 0 for black to 1 for white. */
  luminance(hex) {
    const n = parseInt(hex.slice(1), 16);
    const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  },

  /** The dark or light ink, whichever stands out more on the color (for the check mark). */
  inkFor(hex) {
    const l = this.luminance(this.normalize(hex) || '#8b5cf6');
    const dark = (l + 0.05) / (this.luminance(this.INK_DARK) + 0.05);
    const light = (this.luminance(this.INK_LIGHT) + 0.05) / (l + 0.05);
    return dark >= light ? this.INK_DARK : this.INK_LIGHT;
  },

  hexToHsl(hex) {
    const n = parseInt((this.normalize(hex) || '#8b5cf6').slice(1), 16);
    const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    const l = (max + min) / 2;
    let h = 0, s = 0;
    if (d) {
      s = d / (1 - Math.abs(2 * l - 1));
      if (max === r) h = ((g - b) / d) % 6;
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
  },

  hslToHex(h, s, l) {
    s /= 100; l /= 100;
    const k = n => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return '#' + [f(0), f(8), f(4)].map(x => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
  },

  /** The hidden input that holds a picker's color. */
  input(picker) { return picker.querySelector('input[type="hidden"]'); },

  /** The picker's color, as '#rrggbb'. */
  value(picker) { return this.normalize(this.input(picker)?.value) || '#8b5cf6'; },

  /**
   * Shows `hex` as the picker's color. `from` says which control set it, so that
   * control isn't rewritten while someone types or drags in it.
   */
  set(picker, hex, { from = '' } = {}) {
    hex = this.normalize(hex);
    if (!picker || !hex) return;
    const input = this.input(picker);
    const changed = input && input.value !== hex;
    if (input) input.value = hex;
    const preset = UI.COLOR_PRESETS.find(([h]) => h === hex);
    picker.classList.toggle('is-custom', !preset);
    const preview = picker.querySelector('.color-picker-preview');
    if (preview) preview.style.background = hex;
    const nameEl = picker.querySelector('.color-picker-name');
    if (nameEl) nameEl.textContent = preset ? preset[1] : 'Custom color';
    const hexEl = picker.querySelector('.color-picker-hex');
    if (hexEl) hexEl.textContent = hex.toUpperCase();
    const swatches = [...picker.querySelectorAll('.color-swatch')];
    swatches.forEach(s => {
      const on = s.dataset.color === hex;
      s.classList.toggle('selected', on);
      s.setAttribute('aria-checked', String(on));
    });
    // One preset color is in the Tab order: the chosen one, or the first.
    const focusable = swatches.find(s => s.dataset.color === hex) || swatches[0];
    swatches.forEach(s => { s.tabIndex = s === focusable ? 0 : -1; });
    const customBtn = picker.querySelector('.color-picker-custom-btn');
    if (customBtn) customBtn.classList.toggle('selected', !preset);
    if (from !== 'slider') {
      const hsl = this.hexToHsl(hex);
      for (const key of ['h', 's', 'l']) {
        const range = picker.querySelector(`.color-range-${key}`);
        if (range) range.value = hsl[key];
      }
    }
    this.paintSliders(picker);
    const hexInput = picker.querySelector('.color-hex-input');
    if (hexInput && from !== 'hex') {
      hexInput.value = hex;
      hexInput.classList.remove('invalid');
      hexInput.removeAttribute('aria-invalid');
    }
    if (input?.id) document.querySelectorAll(`[data-color-of="${input.id}"]`).forEach(el => { el.style.background = hex; });
    if (changed) input.dispatchEvent(new Event('input', { bubbles: true }));
  },

  /** Opens or closes a picker that sits under a toggle button (the Add box's color). */
  togglePanel(btn, open) {
    const panel = document.getElementById(btn.getAttribute('aria-controls'));
    if (!panel) return;
    const show = open ?? panel.hidden;
    panel.hidden = !show;
    btn.setAttribute('aria-expanded', String(show));
    if (show) {
      const picker = panel.querySelector('.color-picker');
      if (picker) this.paintSliders(picker);
      const custom = picker && !picker.querySelector('.color-picker-custom').hidden;
      (custom ? panel.querySelector('.color-range-h') : panel.querySelector('.color-swatch[tabindex="0"]'))?.focus();
    }
  },

  /** Colors each slider's track for the other two values, and shows the numbers. */
  paintSliders(picker) {
    const get = key => Number(picker.querySelector(`.color-range-${key}`)?.value || 0);
    const h = get('h'), s = get('s'), l = get('l');
    const sTrack = picker.querySelector('.color-range-s');
    if (sTrack) sTrack.style.setProperty('--track', `linear-gradient(to right, hsl(${h} 0% ${l}%), hsl(${h} 100% ${l}%))`);
    const lTrack = picker.querySelector('.color-range-l');
    if (lTrack) lTrack.style.setProperty('--track', `linear-gradient(to right, hsl(0 0% 0%), hsl(${h} ${s}% 50%), hsl(0 0% 100%))`);
    for (const [key, unit] of [['h', '°'], ['s', '%'], ['l', '%']]) {
      const out = picker.querySelector(`[data-value="${key}"]`);
      if (out) out.textContent = `${get(key)}${unit}`;
    }
  },

  /**
   * Shows the Custom color sliders and hex box in place of the preset colors, set to
   * the chosen color, or the presets again. The button names the other view.
   */
  toggleCustom(picker, open) {
    const btn = picker.querySelector('.color-picker-custom-btn');
    const panel = picker.querySelector('.color-picker-custom');
    const swatches = picker.querySelector('.color-picker-swatches');
    if (!btn || !panel) return;
    const show = open ?? panel.hidden;
    panel.hidden = !show;
    if (swatches) swatches.hidden = show;
    btn.setAttribute('aria-expanded', String(show));
    const label = btn.querySelector('.color-picker-custom-label');
    if (label) label.textContent = show ? 'Preset colors' : 'Custom color';
    if (show) this.set(picker, this.value(picker));
  },

  /** Listens on the document once; every picker drawn later works too. */
  init() {
    if (this.ready) return;
    this.ready = true;
    document.addEventListener('click', e => {
      const toggle = e.target.closest('.color-picker-toggle');
      if (toggle) {
        this.togglePanel(toggle);
        return;
      }
      const swatch = e.target.closest('.color-picker .color-swatch');
      if (swatch) {
        this.set(swatch.closest('.color-picker'), swatch.dataset.color);
        return;
      }
      const customBtn = e.target.closest('.color-picker .color-picker-custom-btn');
      if (customBtn) {
        const picker = customBtn.closest('.color-picker');
        this.toggleCustom(picker);
        if (!picker.querySelector('.color-picker-custom').hidden) picker.querySelector('.color-range-h')?.focus();
        else picker.querySelector('.color-swatch[tabindex="0"]')?.focus();
      }
    });
    document.addEventListener('keydown', e => {
      const swatch = e.target.closest?.('.color-picker .color-swatch');
      if (swatch) {
        // Arrow keys move along the preset colors and choose, as in a radio group.
        const all = [...swatch.closest('.color-picker-swatches').querySelectorAll('.color-swatch')];
        const i = all.indexOf(swatch);
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        let next = null;
        if (step) next = all[(i + step + all.length) % all.length];
        else if (e.key === 'Home') next = all[0];
        else if (e.key === 'End') next = all[all.length - 1];
        if (next) {
          e.preventDefault();
          this.set(next.closest('.color-picker'), next.dataset.color);
          next.focus();
        }
        return;
      }
      const hexInput = e.target.closest?.('.color-picker .color-hex-input');
      if (hexInput && e.key === 'Enter') {
        // Enter takes the typed code and doesn't send the form while it's wrong.
        const hex = this.normalize(hexInput.value);
        if (!hex) {
          e.preventDefault();
          hexInput.classList.add('invalid');
          hexInput.setAttribute('aria-invalid', 'true');
        } else {
          this.set(hexInput.closest('.color-picker'), hex);
          if (!hexInput.form) e.preventDefault();
        }
      }
    });
    document.addEventListener('input', e => {
      const range = e.target.closest?.('.color-picker .color-range');
      if (range) {
        const picker = range.closest('.color-picker');
        const get = key => Number(picker.querySelector(`.color-range-${key}`).value);
        this.set(picker, this.hslToHex(get('h'), get('s'), get('l')), { from: 'slider' });
        return;
      }
      const hexInput = e.target.closest?.('.color-picker .color-hex-input');
      if (hexInput) {
        const hex = this.normalize(hexInput.value);
        hexInput.classList.toggle('invalid', !hex && hexInput.value.trim() !== '');
        if (hex) {
          hexInput.removeAttribute('aria-invalid');
          this.set(hexInput.closest('.color-picker'), hex, { from: 'hex' });
        }
      }
    });
    // Leaving the hex box with a wrong code puts the picker's color back in it.
    document.addEventListener('focusout', e => {
      const hexInput = e.target.closest?.('.color-picker .color-hex-input');
      if (hexInput && !this.normalize(hexInput.value)) {
        hexInput.value = this.value(hexInput.closest('.color-picker'));
        hexInput.classList.remove('invalid');
        hexInput.removeAttribute('aria-invalid');
      }
    });
  }
};
// The tests load this file where there is no page.
if (typeof document !== 'undefined' && document.addEventListener) ColorPicker.init();
