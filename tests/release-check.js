/**
 * LayerLoft Automated Pre-Release Test Suite
 * Run via: npm test (or node tests/release-check.js)
 *
 * Covers:
 *  1. JS syntax & accidental duplicate template literal check (Issue #72 guard)
 *  2. Frontend UI.* component rendering smoke test with realistic data
 *  3. Frontend button/handler integrity (every onclick/onsubmit/onchange App.* & API.* exists)
 *  4. Live E2E API & Security tests against an isolated temporary database & library:
 *     - Health check (/healthz)
 *     - Auth & RBAC (Admin vs Viewer vs Unauthenticated)
 *     - Model creation & 3D file upload
 *     - Tagging, Category assignment (single & bulk), Collection assignment
 *     - Collection editing (name, description, visibility)
 *     - Unauthorized model/collection deletion blocked (Unauthenticated=401, Viewer=403, No-CSRF=403)
 *     - Authorized model deletion (single & bulk)
 *     - Settings toggle persistence (Issue #70 guard)
 */

const fs = require('fs');
const http = require('http');
const path = require('path');
const os = require('os');
const vm = require('vm');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');
const AdmZip = require('adm-zip');

const ROOT_DIR = path.resolve(__dirname, '..');
let passed = 0;
let failed = 0;
const failures = [];

function ok(name) {
  passed++;
  console.log(`  \x1b[32m✓\x1b[0m ${name}`);
}

function fail(name, err) {
  failed++;
  const msg = err instanceof Error ? err.message : String(err);
  failures.push({ name, msg });
  console.error(`  \x1b[31m✗\x1b[0m ${name}\n    \x1b[31m→ ${msg}\x1b[0m`);
}

async function check(name, fn) {
  try {
    await fn();
    ok(name);
  } catch (err) {
    fail(name, err);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'Assertion failed');
}

// ─── 1. STATIC SYNTAX & TEMPLATE LITERAL CHECKS ─────────────────────────────

function getJsFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'vendor' || entry.name === 'node_modules') continue;
      out.push(...getJsFiles(full));
    } else if (entry.name.endsWith('.js')) {
      out.push(full);
    }
  }
  return out;
}

async function runStaticAndUiChecks() {
  console.log('\n\x1b[1m[1/5] Frontend, Buttons & Static Integrity Checks\x1b[0m');

  const jsFiles = [
    ...getJsFiles(path.join(ROOT_DIR, 'server')),
    ...getJsFiles(path.join(ROOT_DIR, 'public', 'js'))
  ];

  await check(`All ${jsFiles.length} server & frontend JS files pass syntax check (node -c)`, () => {
    for (const f of jsFiles) {
      const stat = fs.statSync(f);
      assert(stat.size > 0, `File is empty (0 bytes): ${path.relative(ROOT_DIR, f)}`);
      execFileSync(process.execPath, ['-c', f], { stdio: 'pipe' });
    }
  });

  await check('No accidental back-to-back template literals (`...` `...`) in JS files (Issue #72 guard)', () => {
    for (const f of jsFiles) {
      const content = fs.readFileSync(f, 'utf8');
      const match = /`\s*\r?\n\s*`/.exec(content);
      if (match) {
        const line = content.substring(0, match.index).split('\n').length;
        throw new Error(`Back-to-back template literal found in ${path.relative(ROOT_DIR, f)}:${line}`);
      }
    }
  });

  await check('Static AST scope & undeclared identifier scanner across all server & client JS files (Issue #81 guard)', () => {
    const { checkAllScopes } = require('./ast-scope-checker');
    checkAllScopes(ROOT_DIR);
  });

  // Load API, UI, and App into a browser-like sandbox
  const sandbox = {
    window: { location: { hash: '', origin: 'http://localhost:3000', pathname: '/' }, addEventListener: () => {} },
    document: {
      getElementById: () => ({ innerHTML: '', textContent: '', style: {}, classList: { add: () => {}, remove: () => {}, toggle: () => {} }, addEventListener: () => {}, querySelectorAll: () => [], querySelector: () => null, appendChild: () => {} }),
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({ style: {}, classList: { add: () => {} }, appendChild: () => {} }),
      body: { appendChild: () => {}, setAttribute: () => {}, getAttribute: () => null, classList: { toggle: () => {}, add: () => {}, remove: () => {} }, style: {} },
      documentElement: { setAttribute: () => {}, getAttribute: () => null },
      addEventListener: () => {}
    },
    localStorage: {
      _store: {},
      getItem(k) { return this._store[k] || null; },
      setItem(k, v) { this._store[k] = String(v); },
      removeItem(k) { delete this._store[k]; }
    },
    navigator: { clipboard: { writeText: async () => {} } },
    location: { hash: '', search: '', pathname: '/', reload: () => {} },
    history: {
      replaceState: (st, tit, url) => {
        if (sandbox && sandbox.location) {
          sandbox.location.search = url.includes('?') ? '?' + url.split('?')[1].split('#')[0] : '';
        }
      }
    },
    fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
    FormData: class {},
    URLSearchParams,
    encodeURIComponent,
    decodeURIComponent,
    console,
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {}
  };
  sandbox.window.document = sandbox.document;
  sandbox.window.localStorage = sandbox.localStorage;
  sandbox.window.location = sandbox.location;
  sandbox.window.history = sandbox.history;

  const apiCode = fs.readFileSync(path.join(ROOT_DIR, 'public/js/api.js'), 'utf8');
  const compCode = fs.readFileSync(path.join(ROOT_DIR, 'public/js/components.js'), 'utf8');
  const appCode = fs.readFileSync(path.join(ROOT_DIR, 'public/js/app.js'), 'utf8');

  vm.createContext(sandbox);
  vm.runInContext(`${apiCode}\n${compCode}\n${appCode}\nthis.__API = API; this.__UI = UI; this.__App = App;`, sandbox);

  const { __API: API, __UI: UI, __App: App } = sandbox;
  App.currentUser = { id: 1, username: 'admin', email: 'admin@example.com', role: 'admin' };
  App.selectedModelIds = [1];
  App.selectedBrowsePaths = ['folderA/test.stl'];
  App.currentFormatFilter = 'all';

  const mockCategories = [{ id: 1, name: 'Functional', color: '#00d4ff', model_count: 5 }];
  const mockTags = [{ id: 1, name: 'gridfinity', model_count: 3 }];
  const mockUsers = [{ id: 1, username: 'admin', email: 'admin@example.com', role: 'admin', model_count: 5 }];
  const mockProjects = [{ id: 1, name: 'Voron Build', description: 'Printer parts', visibility: 'public', user_id: 1, model_count: 2, thumbnails: [] }];
  const mockModel = {
    id: 1,
    name: 'Voron Stealthburner',
    description: '# Stealthburner\nPrint in ABS.',
    category_id: 1,
    category_name: 'Functional',
    category_color: '#00d4ff',
    user_id: 1,
    uploader_name: 'admin',
    file_count: 2,
    file_types: ['stl', '3mf', 'step', 'gcode'],
    has_printed: true,
    print_count: 1,
    thumbnail: '/uploads/thumb.png',
    stl_file: '/uploads/part.stl',
    updated_at: '2026-09-27 12:00:00',
    created_at: '2026-09-27 12:00:00',
    tags: mockTags,
    projects: mockProjects,
    versions: [],
    files: [
      { id: 10, model_id: 1, filename: 'main_body.stl', original_name: 'main_body.stl', file_type: 'stl', file_size: 102400, url: '/uploads/main_body.stl', is_preview: true },
      { id: 11, model_id: 1, filename: 'plate.gcode', original_name: 'plate.gcode', file_type: 'gcode', file_size: 204800, url: '/uploads/plate.gcode', metadata: JSON.stringify({ printTime: '2h 15m', filamentType: 'PLA', weight: 42 }) }
    ],
    prints: [{ id: 1, material_name: 'PLA', success: 1, notes: 'Clean print', printed_at: '2026-09-27' }]
  };

  await check('All UI.* template functions render without runtime errors on populated data', () => {
    const renders = [
      ['UI.modelCard', () => UI.modelCard(mockModel)],
      ['UI.toolbar', () => UI.toolbar(mockCategories, mockTags, mockUsers, 'all')],
      ['UI.modelDetail', () => UI.modelDetail(mockModel, true)],
      ['UI.projectsPage', () => UI.projectsPage(mockProjects)],
      ['UI.projectCard', () => UI.projectCard(mockProjects[0])],
      ['UI.projectDetail', () => UI.projectDetail({ ...mockProjects[0], models: [mockModel] })],
      ['UI.folderCard', () => UI.folderCard({ name: 'Subfolder', path: 'Subfolder', itemCount: 4, thumbnails: ['/uploads/a.png', '/uploads/b.png'] })],
      ['UI.browseFileCard', () => UI.browseFileCard({ name: 'part.stl', type: 'stl', ext: 'stl', size: 50000, url: '/library-files/part.stl', folderPath: 'Subfolder', metadata: { printTime: '1h', filamentType: 'PETG', tempNozzle: 240 } })],
      ['UI.bulkActionBar', () => UI.bulkActionBar(2)],
      ['UI.bulkBrowseActionBar', () => UI.bulkBrowseActionBar(2, false)],
      ['UI.bulkTagForm', () => UI.bulkTagForm(mockTags)],
      ['UI.bulkMoveForm', () => UI.bulkMoveForm(mockCategories, 2)],
      ['UI.bulkBrowseCategoryForm', () => UI.bulkBrowseCategoryForm(mockCategories, 2)],
      ['UI.bulkCollectionForm', () => UI.bulkCollectionForm(mockProjects)],
      ['UI.collectionSelectForm', () => UI.collectionSelectForm(mockProjects, [1], 1)],
      ['UI.bulkDeleteForm', () => UI.bulkDeleteForm(2)],
      ['UI.bulkBrowseDeleteForm', () => UI.bulkBrowseDeleteForm(2)],
      ['UI.modelForm', () => UI.modelForm(mockModel, mockCategories, mockTags)],
      ['UI.projectForm', () => UI.projectForm(mockProjects[0])],
      ['UI.uiSettingsForm', () => UI.uiSettingsForm({ default_landing_page: 'models', enable_categories: 'true', default_view_mode: 'grid' })],
      ['UI.systemSettingsForm', () => UI.systemSettingsForm({ scan_zip_archives: 'true', scan_method: 'folder' })],
      ['UI.storageInfo (loading)', () => UI.storageInfo(null)],
      ['UI.storageInfo', () => UI.storageInfo({ store_path: '/srv/store', data_dir: '/srv/data', database_bytes: 4096, library_folder: false, library_path: null, store: { models: 2, files: 7, bytes: 123456 } })],
      ['UI.storageInfo (error)', () => UI.storageInfo({ error: 'Forbidden' })],
      ['UI.storeCheckInfo (loading)', () => UI.storeCheckInfo(null)],
      ['UI.storeCheckInfo (running)', () => UI.storeCheckInfo({ running: true, report: null })],
      ['UI.storeCheckInfo (none yet)', () => UI.storeCheckInfo({ running: false, report: null })],
      ['UI.storeCheckInfo', () => UI.storeCheckInfo({ running: false, report: { finishedAt: '2026-12-13T01:00:00Z', models: 3, filesChecked: 9,
        counts: { missingFiles: 1, modelsMissingFolder: 1, notInLibrary: 2, strayFiles: 1, unknownEntries: 1, brokenMeta: 1 },
        missingFiles: [{ fileId: 1, modelId: 2, modelName: 'Bin <b>', file: 'bin.png' }], modelsMissingFolder: [{ modelId: 3, name: 'Hook' }],
        notInLibrary: [{ hash: 'a'.repeat(64), name: 'Cone', category: 'Toys', files: 2 }, { hash: 'b'.repeat(64), name: 'Vase', category: null, files: 1 }],
        strayFiles: [{ modelId: 2, modelName: 'Bin', path: 'ab/x/files/y.stl' }], unknownEntries: [{ path: 'stuff' }], brokenMeta: [{ path: 'cd/z', error: 'bad JSON' }] } })],
      ['UI.aboutSection', () => UI.aboutSection({ currentVersion: '2.5.0' })],
      ['UI.securitySettingsForm', () => UI.securitySettingsForm({ private_instance: 'false', open_registration: 'false' })],
      ['UI.maintenanceSettingsForm', () => UI.maintenanceSettingsForm()],
      ['UI.loginForm', () => UI.loginForm(true, { oidc_enabled: true, oidc_button_label: 'SSO Login' })],
      ['UI.pagination', () => UI.pagination(5, 2)]
    ];

    for (const [label, fn] of renders) {
      const html = fn();
      assert(typeof html === 'string' && html.trim().length > 10, `${label} returned empty or non-string output`);
    }
  });

  await check('Every onclick / onchange / onsubmit App.* handler in HTML & components.js exists on App', () => {
    const htmlSources = [
      fs.readFileSync(path.join(ROOT_DIR, 'public/index.html'), 'utf8'),
      compCode,
      appCode
    ].join('\n');

    const handlerRegex = /\bApp\.([a-zA-Z0-9_]+)\s*\(/g;
    const missingHandlers = new Set();
    let m;
    while ((m = handlerRegex.exec(htmlSources)) !== null) {
      const fnName = m[1];
      if (typeof App[fnName] !== 'function') {
        missingHandlers.add(`App.${fnName}`);
      }
    }
    assert(missingHandlers.size === 0, `Missing App handlers: ${[...missingHandlers].join(', ')}`);
  });

  await check('WhatsNew popup only triggers once and Detail Header CSS does not overflow button row (Issues #79 & #80 guard)', () => {
    let openedCount = 0;
    const origOpen = App.openWhatsNew;
    App.openWhatsNew = function () {
      openedCount++;
      sandbox.localStorage.setItem('gv_last_seen_version', this.WHATS_NEW_VERSION || '2.0.2');
    };
    const origSetTimeout = sandbox.setTimeout;
    sandbox.setTimeout = (fn) => { fn(); return 1; };

    // Legacy '2.0.0' seen value should be recognized and NOT trigger popup
    sandbox.localStorage.setItem('gv_last_seen_version', '2.0.0');
    App.checkWhatsNew();
    assert(openedCount === 0, 'Expected checkWhatsNew not to open when gv_last_seen_version is 2.0.0 (Issue #79)');
    assert(sandbox.localStorage.getItem('gv_last_seen_version') === App.WHATS_NEW_VERSION, 'Expected 2.0.0 to upgrade to WHATS_NEW_VERSION');

    // Fresh user: triggers once, then subsequent refreshes never trigger again
    sandbox.localStorage.removeItem('gv_last_seen_version');
    App.checkWhatsNew();
    assert(openedCount === 1, 'Expected checkWhatsNew to open once for fresh user');
    App.checkWhatsNew();
    assert(openedCount === 1, 'Expected checkWhatsNew NOT to open on second refresh (Issue #79)');

    sandbox.setTimeout = origSetTimeout;
    App.openWhatsNew = origOpen;

    // Guest vs Logged-in Download All (.zip) & no duplicate ZIP button check
    const savedUser = App.currentUser;
    App.currentUser = null;
    const guestDetailHtml = UI.modelDetail(mockModel, false);
    assert(!guestDetailHtml.includes('Download All (.zip)'), 'Guest user should NOT see Download All (.zip) button');
    assert(!guestDetailHtml.includes('+ Log Print'), 'Guest user should NOT see + Log Print button');

    App.currentUser = savedUser;
    const authDetailHtml = UI.modelDetail(mockModel, false);
    const dlMatches = authDetailHtml.split('/api/models/1/download');
    assert(dlMatches.length - 1 === 1, `Expected exactly 1 model ZIP download button for logged-in user, found ${dlMatches.length - 1}`);

        // Issue #80 CSS check
    const cssContent = fs.readFileSync(path.join(ROOT_DIR, 'public/css/style.css'), 'utf8');
    assert(!cssContent.includes('.detail-header{display:grid;grid-template-columns:minmax(0, 1fr) var(--detail-sidebar-width)'), 'Expected .detail-header not to constrain actions to --detail-sidebar-width (Issue #80)');
    assert(cssContent.includes('.detail-actions .btn{white-space:nowrap'), 'Expected .detail-actions .btn to have white-space:nowrap (Issue #80)');
  });

  await check('Format filter resets when changing categories or navigating without format param (Issue #76 guard)', () => {
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'public/js/app.js'), 'utf8');
    assert(appSrc.includes("const activeFormat = params.format || 'all';"), 'renderModels must reset activeFormat to "all" when params.format is omitted');
    assert(appSrc.includes("this.lastCategoryFilter"), 'handleFilter must track lastCategoryFilter to reset format when switching categories');
  });

    await check('Every API.* method called in app.js & components.js exists on API in api.js', () => {
    const frontendSources = `${compCode}\n${appCode}`;
    const apiCallRegex = /\bAPI\.([a-zA-Z0-9_]+)\s*\(/g;
    const missingApi = new Set();
    let m;
    while ((m = apiCallRegex.exec(frontendSources)) !== null) {
      const fnName = m[1];
      if (typeof API[fnName] !== 'function') {
        missingApi.add(`API.${fnName}`);
      }
    }
    assert(missingApi.size === 0, `Missing API methods: ${[...missingApi].join(', ')}`);
  });

  await check('Creality Print Slicer integration & Protocol Handler verification', () => {
    const compContent = fs.readFileSync(path.join(ROOT_DIR, 'public/js/components.js'), 'utf8');
    const appContent = fs.readFileSync(path.join(ROOT_DIR, 'public/js/app.js'), 'utf8');

    assert(compContent.includes("'crealityprint'"), 'Expected crealityprint in slicerLinks in components.js');
    assert(compContent.includes('crealityprintlink://open?file='), 'Expected crealityprintlink schema in components.js');
    assert(appContent.includes("slicer === 'crealityprint'"), 'Expected crealityprint protocol handling in App.openInSlicer in app.js');
  });

  await check('.3MF Surface Shading vertex normal calculation guard', () => {
    const viewerContent = fs.readFileSync(path.join(ROOT_DIR, 'public/js/viewer.js'), 'utf8');
    assert(viewerContent.includes('geometry.index'), 'Expected geometry.index check in smoothGeometryNormals');
    assert(viewerContent.includes('geometry.computeVertexNormals()'), 'Expected geometry.computeVertexNormals() call in smoothGeometryNormals');
  });

  await check('3D Viewer responsive height (.viewer-fill) & auto-rotate stop on drag (PR #88 & #89 guards)', () => {
    const cssContent = fs.readFileSync(path.join(ROOT_DIR, 'public/css/style.css'), 'utf8');
    const compContent = fs.readFileSync(path.join(ROOT_DIR, 'public/js/components.js'), 'utf8');
    const viewerContent = fs.readFileSync(path.join(ROOT_DIR, 'public/js/viewer.js'), 'utf8');

    assert(cssContent.includes('.viewer-fill'), 'Expected .viewer-fill class in style.css (PR #88)');
    assert(cssContent.includes('calc(100vh - 424px)'), 'Expected 100vh calculation for viewer-fill in style.css (PR #88)');
    assert(compContent.includes('viewer-fill'), 'Expected viewer-fill class attached to stl-viewer in components.js (PR #88)');
    assert(viewerContent.includes("controls.addEventListener('start'"), 'Expected controls start listener to stop autoRotate in viewer.js (PR #89)');
    assert(viewerContent.includes("controls.autoRotate = false"), 'Expected autoRotate to be set to false on start in viewer.js (PR #89)');
  });

  await check('Card SVG quick actions, model detail collection badges & maintenance filters render correctly', async () => {
    // 1. UI.modelCard quick-actions and tooltips (Issue #82)
    const cardHtml = UI.modelCard(mockModel);
    assert(cardHtml.includes('class="model-card-hover-actions"'), 'Expected .model-card-hover-actions in modelCard');
    assert(cardHtml.includes('App.quickPreviewModel'), 'Expected App.quickPreviewModel in quick actions');
    assert(cardHtml.includes('App.addToProject'), 'Expected App.addToProject in quick actions');
    assert(cardHtml.includes('/download'), 'Expected download link in quick actions');
    assert(cardHtml.includes('<svg'), 'Expected SVG elements in quick actions');
    assert(!cardHtml.includes('👁️') && !cardHtml.includes('📁') && !cardHtml.includes('📥'), 'Quick actions must use SVG icons, not emojis');
    assert(cardHtml.includes('title="Voron Stealthburner"'), 'Expected title attribute on modelCard name (Issue #82)');

    // Folder card tooltip (Issue #82)
    const folderCardHtml = UI.folderCard({ name: 'Gadgets & Tools', path: 'gadgets', itemCount: 3, thumbnails: [] });
    assert(folderCardHtml.includes('title="Gadgets &amp; Tools"'), 'Expected title attribute on folderCard name (Issue #82)');

    // 2. UI.modelDetail collection badges
    const detailHtml = UI.modelDetail({ ...mockModel, projects: mockProjects });
    assert(detailHtml.includes('badge-collection'), 'Expected badge-collection in modelDetail');
    assert(detailHtml.includes('/collections/1'), 'Expected link to collection in modelDetail');

    // 3. Maintenance filters in UI.toolbar
    const toolbarHtml = UI.toolbar(mockCategories, mockTags, mockUsers, 'all');
    assert(toolbarHtml.includes('value="uncategorized"'), 'Expected uncategorized option in toolbar category filter');
    assert(toolbarHtml.includes('value="untagged"'), 'Expected untagged option in toolbar tag filter');

    // 4. Settings Forms (UI Form: landing page, module toggles; System Form: backup, scanner, sync interval)
    const uiSettingsHtml = UI.uiSettingsForm({ default_landing_page: 'models', enable_categories: 'true' });
    assert(uiSettingsHtml.includes('name="default_landing_page"'), 'Expected default_landing_page select in UI settings');
    assert(uiSettingsHtml.includes('name="enable_categories"'), 'Expected enable_categories toggle in UI settings');
    assert(uiSettingsHtml.includes('name="enable_collections"'), 'Expected enable_collections toggle in UI settings');
    assert(uiSettingsHtml.includes('name="default_theme"'), 'Expected default_theme select in UI settings');
    assert(uiSettingsHtml.includes('name="default_accent"'), 'Expected default_accent in UI settings');
    assert(uiSettingsHtml.includes('accent-color-btn'), 'Expected accent-color-btn in UI settings');

    const systemSettingsHtml = UI.systemSettingsForm({ scan_zip_archives: 'true', auto_sync_interval: 2 });
    assert(systemSettingsHtml.includes('/api/system/backup'), 'Expected backup download link in system settings');
    assert(systemSettingsHtml.includes('name="auto_sync_interval"'), 'Expected auto_sync_interval input in system settings (Issue #83)');
    assert(systemSettingsHtml.includes('name="auto_scan_interval"'), 'Expected auto_scan_interval input in system settings');
    assert(!/Scanning Engine|data\/store/.test(systemSettingsHtml), 'System settings still describe the old scanning engine or a hard-coded data/store path');
    assert(systemSettingsHtml.includes('id="system-storage-info"') && systemSettingsHtml.includes('Import Folder Grouping'), 'Expected the store info box and the Import Folder grouping choice in system settings');
    assert(/not your model files/.test(systemSettingsHtml) && systemSettingsHtml.includes('npm run rebuild'), 'Expected the backup section to say the download has no model files and how to rebuild from the store');
    assert(!appCode.includes("currentVersion: '2.0.2'"), 'The About tab still shows a hard-coded version');
    const saveSystem = appCode.slice(appCode.indexOf('async handleSaveSystemSettings('), appCode.indexOf('scanPollTimer:'));
    assert(/publicConfig\.library_folder[\s\S]*Would you like to run a library scan/.test(saveSystem), 'Changing the grouping must only offer a library scan when the library folder is on');

    // Forms full width (no max-width: 580px)
    const smtpHtml = UI.smtpSettingsForm({});
    assert(!smtpHtml.includes('max-width: 580px;'), 'Expected SMTP form to be full width without max-width: 580px');
    const printersHtml = UI.printersSettingsForm([]);
    assert(!printersHtml.includes('max-width: 580px;'), 'Expected Printers form to be full width without max-width: 580px');

    // 5. OIDC SSO Login Form rendering (Issue #84 guard)
    const oidcLoginHtml = UI.loginForm(false, { oidc_enabled: true, oidc_button_label: 'Pocket-ID SSO' });
    assert(oidcLoginHtml.includes('href="/api/auth/oidc/login"'), 'Expected SSO button link in login form when oidc_enabled (Issue #84)');
    assert(oidcLoginHtml.includes('Pocket-ID SSO'), 'Expected custom oidc_button_label in SSO button (Issue #84)');

    const standardLoginHtml = UI.loginForm(false, { oidc_enabled: false });
    assert(!standardLoginHtml.includes('/api/auth/oidc/login'), 'SSO button must not render when oidc_enabled is false (Issue #84)');

    // 6. OIDC SSO Client Session Handling & Toggle Persistence (Issue #84 guard)
    sandbox.localStorage.removeItem('pv_user');
    sandbox.localStorage.removeItem('pv_csrf_token');
    sandbox.location.search = '?sso=1';
    API.getMe = async () => ({ id: 99, username: 'sso_user', role: 'admin', csrfToken: 'mock_csrf_99' });
    API.getPublicConfig = async () => ({ oidc_enabled: true });
    API.getCategories = async () => [];
    API.getTags = async () => [];
    API.getProjects = async () => [];
    App.route = () => {};
    await App.init();
    assert(App.currentUser && App.currentUser.username === 'sso_user', 'App.init() should establish currentUser after SSO callback (Issue #84)');
    assert(sandbox.localStorage.getItem('pv_user'), 'Expected pv_user to be persisted after SSO login (Issue #84)');
    assert(sandbox.localStorage.getItem('pv_csrf_token') === 'mock_csrf_99', 'Expected pv_csrf_token to be persisted after SSO login (Issue #84)');
    assert(!sandbox.location.search.includes('sso'), 'Expected sso query parameter to be removed after SSO init (Issue #84)');

    App.cachedSystemSettings = { oidc_enabled: 'false' };
    App.publicConfig = { oidc_enabled: false };
    API.saveSystemSettings = async (data) => Object.assign(App.cachedSystemSettings, data);
    await App.handleToggleSystemSetting('oidc_enabled', true, 'OIDC');
    assert(App.cachedSystemSettings.oidc_enabled === 'true', 'Expected cachedSystemSettings.oidc_enabled to be "true" (Issue #84)');
    assert(App.publicConfig.oidc_enabled === true, 'Expected publicConfig.oidc_enabled to be true (Issue #84)');

    // 7. Multi-line Print Tips CSS & Rendering Guard (Issue #85)
    const styleCss = fs.readFileSync(path.join(ROOT_DIR, 'public/css/style.css'), 'utf8');
    assert(styleCss.includes('.detail-tips{font-size:.875rem;color:var(--text-secondary);line-height:1.6;white-space:pre-wrap;word-break:break-word}'), 'Expected white-space: pre-wrap on .detail-tips (Issue #85)');
    assert(styleCss.includes('.detail-tips-box{background:rgba(245,158,11,0.06);border:1px solid rgba(245,158,11,0.18);border-radius:6px;padding:14px 16px;color:var(--text-secondary);font-size:.8125rem;line-height:1.6;margin-bottom:16px;white-space:pre-wrap;word-break:break-word}'), 'Expected white-space: pre-wrap on .detail-tips-box (Issue #85)');

    // 8. Model Versions Ordering, Banner & Card Badges (Issue #87)
    const olderModel = {
      id: 10,
      name: 'Original Widget (v1)',
      is_latest_version: false,
      latest_version: { id: 11, name: 'Upgraded Widget (v2)', created_at: '2026-11-01' },
      versions: [
        { id: 11, name: 'Upgraded Widget (v2)', created_at: '2026-11-01', file_count: 3, is_latest: true, is_newer: true }
      ]
    };
    const olderDetailHtml = UI.modelDetail(olderModel);
    assert(olderDetailHtml.includes('version-alert-banner'), 'Expected version-alert-banner when viewing an older model version (Issue #87)');
    assert(olderDetailHtml.includes('View Latest Version →'), 'Expected View Latest Version button on older model detail (Issue #87)');
    assert(olderDetailHtml.includes('LATEST'), 'Expected LATEST badge on newer version in Other Versions panel (Issue #87)');

    const cardWithVersions = UI.modelCard({
      id: 10,
      name: 'Original Widget',
      version_count: 1,
      latest_version_id: 11
    });
    assert(cardWithVersions.includes('v2'), 'Expected v2 badge on card with newer version (Issue #87)');
    assert(cardWithVersions.includes('App.handleModelCardClick(event, 11)'), 'Expected card click to navigate to latest_version_id (Issue #87)');

    // 9. 3MF Multi-Color & Object Tree in 3D Viewer (Issue #6)
    const viewerJs = fs.readFileSync(path.join(ROOT_DIR, 'public/js/viewer.js'), 'utf8');
    assert(viewerJs.includes('parts-drawer'), 'Expected 3MF parts drawer in viewer.js (Issue #6)');
    assert(viewerJs.includes('swatch-orig'), 'Expected original 3MF color swatch in viewer.js (Issue #6)');
    assert(viewerJs.includes('btn-tree'), 'Expected 3MF parts button in viewer.js (Issue #6)');

    // 10. Grid Density & Card Display Toggles
    assert(styleCss.includes('.model-grid.grid-compact'), 'Expected grid-compact CSS rules');
    assert(styleCss.includes('.model-grid.grid-large'), 'Expected grid-large CSS rules');
    assert(typeof App.setGridDensity === 'function', 'Expected App.setGridDensity function to exist');
    const uiFormHtml = UI.uiSettingsForm({});
    assert(uiFormHtml.includes('Gallery Grid Density'), 'Expected Gallery Grid Density in UI settings form');
    assert(uiFormHtml.includes('name="show_card_format_badges"'), 'Expected show_card_format_badges in UI settings');

    // 11. Backup Restore UI Guard
    const systemFormHtml = UI.systemSettingsForm({});
    assert(systemFormHtml.includes('Restore from Backup (.zip)'), 'Expected Restore from Backup button in system settings');
    assert(typeof API.restoreBackup === 'function', 'Expected API.restoreBackup function in api.js');

    // 12. Toggle Switch CSS & Density Indicator
    assert(styleCss.includes('.toggle-card input[type="checkbox"]:checked + .toggle-switch'), 'Expected toggle-card checked switch CSS');
    assert(uiFormHtml.includes('density-btn-group'), 'Expected density-btn-group in UI settings form');
    assert(uiFormHtml.includes('density-btn active'), 'Expected active density-btn to indicate selected density');

    // 13. MCP Settings UI Guard
    assert(typeof UI.mcpSettingsForm === 'function', 'Expected UI.mcpSettingsForm function in components.js');
    const mcpFormHtml = UI.mcpSettingsForm();
    assert(mcpFormHtml.includes('/api/mcp/sse'), 'Expected SSE endpoint in MCP settings form');
    assert(mcpFormHtml.includes('search_models'), 'Expected search_models tool in MCP settings form');
    assert(systemFormHtml.includes('Model Context Protocol (MCP)'), 'Expected MCP callout in system settings form');
    assert(typeof API.pingMcp === 'function', 'Expected API.pingMcp in api.js');
    assert(typeof App.testMcpConnection === 'function', 'Expected App.testMcpConnection in app.js');

    // 14. Light Theme Polish & Viewer Overlay High-Contrast Guards
    assert(styleCss.includes('html[data-theme="light"] .settings-list'), 'Expected light theme settings-list override');
    assert(styleCss.includes('html[data-theme="light"] .filter-select'), 'Expected light theme filter-select override');
    assert(styleCss.includes('html[data-theme="light"] .sidebar-nav-item.active'), 'Expected light theme sidebar active item override');
    assert(styleCss.includes('.viewer-pill select'), 'Expected viewer-pill select styling');
  });
}

// ─── Shared helpers for tests that start their own server ───────────────────

/**
 * Starts the real server in a child process with its own data and library folders.
 * Returns { baseUrl, logs(), stop(), exited }.
 */
async function startTestServer({ dataDir, libDir, port, extraEnv = {} }) {
  const proc = spawn(process.execPath, [path.join(ROOT_DIR, 'server/index.js')], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      LIBRARY_PATH: libDir,
      NODE_ENV: 'test',
      ...extraEnv
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let logs = '';
  proc.stdout.on('data', d => { logs += d.toString(); });
  proc.stderr.on('data', d => { logs += d.toString(); });
  const exited = new Promise(resolve => proc.on('exit', code => resolve(code)));
  const baseUrl = `http://127.0.0.1:${port}`;

  const start = Date.now();
  let ready = false;
  let exitCode;
  exited.then(code => { exitCode = code; });
  while (Date.now() - start < 8000) {
    if (exitCode !== undefined) break;
    try {
      const r = await fetch(`${baseUrl}/healthz`);
      if (r.ok) { ready = true; break; }
    } catch (e) {}
    await new Promise(r => setTimeout(r, 150));
  }

  const stop = async () => {
    if (exitCode === undefined) {
      proc.kill('SIGTERM');
      await Promise.race([exited, new Promise(r => setTimeout(r, 3000))]);
    }
  };
  return { baseUrl, ready, logs: () => logs, stop, exited, get exitCode() { return exitCode; } };
}

/** Logs in and returns { cookie, csrfToken } for use with sessionFetch. */
async function loginSession(baseUrl, username, password) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  const data = await res.json().catch(() => ({}));
  if (res.status !== 200) throw new Error(`Login as ${username} failed (${res.status}): ${JSON.stringify(data)}`);
  return { cookie: (res.headers.get('set-cookie') || '').split(';')[0], csrfToken: data.csrfToken };
}

async function sessionFetch(baseUrl, session, endpoint, { method = 'GET', body = null, raw = false } = {}) {
  const headers = {};
  if (session?.cookie) headers['Cookie'] = session.cookie;
  if (session?.csrfToken && method !== 'GET') headers['X-CSRF-Token'] = session.csrfToken;
  let payload = body;
  if (body && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${endpoint}`, { method, headers, body: payload });
  const data = raw ? Buffer.from(await res.arrayBuffer()) : await res.json().catch(() => ({}));
  return { status: res.status, data, headers: res.headers };
}

// ─── 2. DATABASE MIGRATIONS ─────────────────────────────────────────────────

async function runMigrationTests() {
  console.log('\n\x1b[1m[2/5] Database Migrations\x1b[0m');
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  const migrationsMod = require('../server/migrations');
  const { runMigrations, getSchemaVersion, latestVersion, tableColumns, MIGRATIONS } = migrationsMod;

  // A database shaped like an old GyroidVault release, from before most of the
  // columns that migration 1 adds existed, and before schema_migrations existed.
  function buildLegacyDb() {
    const db = new SQL.Database();
    db.run(`CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, role TEXT DEFAULT 'user', created_at DATETIME DEFAULT (datetime('now')))`);
    db.run(`CREATE TABLE system_settings (key TEXT PRIMARY KEY, value TEXT)`);
    db.run(`CREATE TABLE projects (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, description TEXT DEFAULT '', thumbnail TEXT, user_id INTEGER, created_at DATETIME DEFAULT (datetime('now')))`);
    db.run(`CREATE TABLE project_models (project_id INTEGER NOT NULL, model_id INTEGER NOT NULL, PRIMARY KEY (project_id, model_id))`);
    db.run(`CREATE TABLE categories (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, color TEXT DEFAULT '#8b5cf6', created_at DATETIME DEFAULT (datetime('now')))`);
    db.run(`CREATE TABLE tags (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, created_at DATETIME DEFAULT (datetime('now')))`);
    db.run(`CREATE TABLE materials (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, is_preset INTEGER DEFAULT 0, created_at DATETIME DEFAULT (datetime('now')))`);
    db.run(`CREATE TABLE models (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, description TEXT DEFAULT '', print_tips TEXT DEFAULT '', category_id INTEGER, thumbnail TEXT, created_at DATETIME DEFAULT (datetime('now')), updated_at DATETIME DEFAULT (datetime('now')))`);
    db.run(`CREATE TABLE model_tags (model_id INTEGER NOT NULL, tag_id INTEGER NOT NULL, PRIMARY KEY (model_id, tag_id))`);
    db.run(`CREATE TABLE files (id INTEGER PRIMARY KEY AUTOINCREMENT, model_id INTEGER NOT NULL, filename TEXT NOT NULL, original_name TEXT NOT NULL, file_type TEXT NOT NULL, file_size INTEGER DEFAULT 0, uploaded_at DATETIME DEFAULT (datetime('now')))`);
    db.run(`CREATE TABLE print_history (id INTEGER PRIMARY KEY AUTOINCREMENT, model_id INTEGER NOT NULL, printed_at DATETIME DEFAULT (datetime('now')), material_id INTEGER, successful INTEGER DEFAULT 1, notes TEXT DEFAULT '')`);

    const bcrypt = require('bcryptjs');
    db.run('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)', ['legacy_admin', bcrypt.hashSync('Password123!', 4), 'admin']);
    db.run("INSERT INTO system_settings (key, value) VALUES ('seeded_defaults', 'true')");
    db.run("INSERT INTO categories (name, color) VALUES ('Legacy Tools', '#123456')");
    db.run("INSERT INTO tags (name) VALUES ('legacy-tag')");
    db.run("INSERT INTO materials (name, is_preset) VALUES ('PLA', 1)");
    db.run("INSERT INTO models (name, description, category_id) VALUES ('Legacy Wrench', 'Made before migrations', 1)");
    db.run("INSERT INTO model_tags (model_id, tag_id) VALUES (1, 1)");
    db.run("INSERT INTO files (model_id, filename, original_name, file_type, file_size) VALUES (1, 'wrench.stl', 'wrench.stl', 'stl', 1234)");
    db.run("INSERT INTO print_history (model_id, material_id, successful, notes) VALUES (1, 1, 1, 'printed fine')");
    db.run("INSERT INTO projects (name, user_id) VALUES ('Legacy Collection', 1)");
    db.run("INSERT INTO project_models (project_id, model_id) VALUES (1, 1)");
    return db;
  }

  function count(db, sql) {
    return db.exec(sql)[0].values[0][0];
  }

  await check('Migrations: numbers are unique, start at 1 and have no gaps', () => {
    const versions = MIGRATIONS.map(m => m.version).sort((a, b) => a - b);
    versions.forEach((v, i) => assert(v === i + 1, `Expected migration ${i + 1}, found ${v}`));
    MIGRATIONS.forEach(m => assert(typeof m.name === 'string' && m.name && typeof m.up === 'function', `Migration ${m.version} needs a name and an up() function`));
  });

  await check('Migrations: a pre-versioning database is upgraded to the latest version without losing data', () => {
    const db = buildLegacyDb();
    assert(getSchemaVersion(db) === 0, 'A database without schema_migrations should report version 0');
    const result = runMigrations(db);
    assert(result.from === 0 && result.to === latestVersion(), `Expected 0 -> ${latestVersion()}, got ${result.from} -> ${result.to}`);
    assert(result.applied.length === MIGRATIONS.length, `Expected all ${MIGRATIONS.length} migrations to run, ran ${result.applied.length}`);

    for (const col of ['user_id', 'parent_id', 'source_url', 'preview_file_id', 'library_path', 'custom_meta']) {
      assert(tableColumns(db, 'models').includes(col), `models.${col} missing after migration`);
    }
    for (const col of ['user_id', 'thumbnail', 'metadata', 'library_path', 'is_archive_entry', 'archive_entry_path']) {
      assert(tableColumns(db, 'files').includes(col), `files.${col} missing after migration`);
    }
    for (const col of ['email', 'password_reset_token', 'password_reset_expires', 'preferred_slicer', 'oidc_sub']) {
      assert(tableColumns(db, 'users').includes(col), `users.${col} missing after migration`);
    }
    assert(tableColumns(db, 'projects').includes('visibility'), 'projects.visibility missing after migration');

    assert(count(db, "SELECT COUNT(*) FROM models WHERE name='Legacy Wrench' AND description='Made before migrations' AND category_id=1") === 1, 'Legacy model row changed or lost');
    assert(count(db, 'SELECT COUNT(*) FROM model_tags WHERE model_id=1 AND tag_id=1') === 1, 'Legacy tag link lost');
    assert(count(db, "SELECT COUNT(*) FROM files WHERE filename='wrench.stl' AND file_size=1234") === 1, 'Legacy file row lost');
    assert(count(db, "SELECT COUNT(*) FROM print_history WHERE notes='printed fine'") === 1, 'Legacy print history lost');
    assert(count(db, "SELECT COUNT(*) FROM projects WHERE name='Legacy Collection' AND visibility='public'") === 1, 'Legacy collection lost or visibility default not applied');
    assert(count(db, "SELECT COUNT(*) FROM users WHERE username='legacy_admin'") === 1, 'Legacy user lost');
    assert(count(db, 'SELECT COUNT(*) FROM schema_migrations') === MIGRATIONS.length, 'Every applied migration should be recorded in schema_migrations');
  });

  await check('Migrations: running again on an up-to-date database changes nothing', () => {
    const db = buildLegacyDb();
    runMigrations(db);
    const before = Buffer.from(db.export());
    const again = runMigrations(db);
    assert(again.applied.length === 0, `Expected no migrations on second run, got ${again.applied.join(',')}`);
    assert(Buffer.compare(before, Buffer.from(db.export())) === 0, 'Second run should not change the database');
  });

  await check('Migrations: a failing migration is rolled back, recorded nowhere, and stops later ones', () => {
    const db = buildLegacyDb();
    runMigrations(db);
    const base = latestVersion();
    let laterRan = false;
    const broken = [
      ...MIGRATIONS,
      { version: base + 1, name: 'test-adds-column-then-fails', up(d) { d.run('ALTER TABLE models ADD COLUMN test_col TEXT'); d.run('INSERT INTO no_such_table VALUES (1)'); } },
      { version: base + 2, name: 'test-should-not-run', up() { laterRan = true; } }
    ];
    let threw = null;
    try { runMigrations(db, { migrations: broken }); } catch (e) { threw = e; }
    assert(threw && /rolled back/.test(threw.message), `Expected a rolled-back error, got ${threw && threw.message}`);
    assert(!tableColumns(db, 'models').includes('test_col'), 'Column added by the failed migration should have been rolled back');
    assert(getSchemaVersion(db) === base, `Schema version should stay at ${base}, got ${getSchemaVersion(db)}`);
    assert(!laterRan, 'Migrations after the failed one must not run');
    assert(count(db, "SELECT COUNT(*) FROM models WHERE name='Legacy Wrench'") === 1, 'Data should be untouched after a failed migration');
  });

  await check('Migrations: a database from a newer LayerLoft is refused instead of being used', () => {
    const db = buildLegacyDb();
    runMigrations(db);
    db.run('INSERT INTO schema_migrations (version, name) VALUES (?, ?)', [latestVersion() + 5, 'from-the-future']);
    let threw = null;
    try { runMigrations(db); } catch (e) { threw = e; }
    assert(threw && /newer LayerLoft/.test(threw.message), `Expected a newer-version error, got ${threw && threw.message}`);
  });

  await check('Migrations: the real server upgrades an old database file on start, keeps a backup, and serves the old data', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-migrate-'));
    const dataDir = path.join(tmpRoot, 'data');
    const libDir = path.join(tmpRoot, 'library');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(libDir, { recursive: true });
    const legacyBytes = Buffer.from(buildLegacyDb().export());
    fs.writeFileSync(path.join(dataDir, 'layerloft.db'), legacyBytes);

    const server = await startTestServer({ dataDir, libDir, port: 3497 });
    try {
      assert(server.ready, `Server did not start on the legacy database. Logs:\n${server.logs()}`);
      const session = await loginSession(server.baseUrl, 'legacy_admin', 'Password123!');
      const list = await sessionFetch(server.baseUrl, session, '/api/models');
      const wrench = (list.data.models || []).find(m => m.name === 'Legacy Wrench');
      assert(wrench, `Legacy model missing from /api/models: ${JSON.stringify(list.data).slice(0, 300)}`);
      assert(wrench.category_name === 'Legacy Tools', `Expected category "Legacy Tools", got ${wrench.category_name}`);
      assert(wrench.tags.some(t => t.name === 'legacy-tag'), 'Legacy tag missing');
      assert(wrench.print_count === 1, `Expected print_count=1, got ${wrench.print_count}`);
    } finally {
      await server.stop();
    }

    const backups = fs.readdirSync(dataDir).filter(f => f.startsWith('layerloft.db.before-migration-v0-to-v'));
    assert(backups.length === 1, `Expected one pre-migration backup, found ${JSON.stringify(fs.readdirSync(dataDir))}`);
    assert(Buffer.compare(fs.readFileSync(path.join(dataDir, backups[0])), legacyBytes) === 0, 'Backup should be the untouched original database');

    const upgraded = new SQL.Database(fs.readFileSync(path.join(dataDir, 'layerloft.db')));
    assert(getSchemaVersion(upgraded) === latestVersion(), `Saved database should be at version ${latestVersion()}, got ${getSchemaVersion(upgraded)}`);

    // Starting again must not run migrations or make another backup
    const server2 = await startTestServer({ dataDir, libDir, port: 3497 });
    try {
      assert(server2.ready, `Server did not restart. Logs:\n${server2.logs()}`);
      assert(!/Applying database migration/.test(server2.logs()), 'No migrations should run on the second start');
    } finally {
      await server2.stop();
    }
    assert(fs.readdirSync(dataDir).filter(f => f.includes('before-migration')).length === 1, 'Second start should not make another backup');
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  await check('Migrations: the server refuses to start on a database from a newer LayerLoft and leaves the file alone', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-newer-'));
    const dataDir = path.join(tmpRoot, 'data');
    const libDir = path.join(tmpRoot, 'library');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(libDir, { recursive: true });
    const db = buildLegacyDb();
    runMigrations(db);
    db.run('INSERT INTO schema_migrations (version, name) VALUES (?, ?)', [latestVersion() + 1, 'from-the-future']);
    const bytes = Buffer.from(db.export());
    fs.writeFileSync(path.join(dataDir, 'layerloft.db'), bytes);

    const server = await startTestServer({ dataDir, libDir, port: 3496 });
    try {
      assert(!server.ready, 'Server should not start on a database from a newer version');
      const code = await Promise.race([server.exited, new Promise(r => setTimeout(() => r('timeout'), 5000))]);
      assert(code === 1, `Expected exit code 1, got ${code}. Logs:\n${server.logs()}`);
    } finally {
      await server.stop();
    }
    assert(Buffer.compare(fs.readFileSync(path.join(dataDir, 'layerloft.db')), bytes) === 0, 'Database file must be left unchanged');
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });
}

// ─── 3. HASH LIBRARY (store, import, sorting, browse, rebuild) ───────────────

// Tiny fixtures, made in code. Each STL gets its own content, so its own hash.
function makeStl(label, size = 1) {
  return `solid ${label}\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex ${size} 0 0\nvertex 0 ${size} 0\nendloop\nendfacet\nendsolid ${label}\n`;
}
// A valid 1x1 PNG.
const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
function make3mf(label) {
  const zip = new AdmZip();
  zip.addFile('[Content_Types].xml', Buffer.from('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'));
  zip.addFile('3D/3dmodel.model', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Title">${label}</metadata><resources><object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object></resources><build><item objectid="1"/></build></model>`));
  zip.addFile('Metadata/thumbnail.png', TINY_PNG);
  return zip.toBuffer();
}
function makeZip(entries) {
  const zip = new AdmZip();
  for (const [name, content] of Object.entries(entries)) zip.addFile(name, Buffer.isBuffer(content) ? content : Buffer.from(content));
  return zip.toBuffer();
}
function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}
/** Every file below a folder, with its size and hash, to prove a folder was left alone. */
function snapshotTree(dir) {
  const out = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { out[path.relative(dir, p) + '/'] = 'dir'; walk(p); }
      else { const b = fs.readFileSync(p); out[path.relative(dir, p)] = `${b.length}:${sha256(b)}:${fs.statSync(p).mtimeMs}`; }
    }
  };
  walk(dir);
  return out;
}

async function runHashLibraryTests() {
  console.log('\n\x1b[1m[3/5] Hash Library (store, import, sorting, folders, rebuild)\x1b[0m');

  await check('Sorting rules: the shipped rules match names by whole words, plurals, phrases and camelCase, nearest name first', () => {
    const sorting = require('../server/utils/sorting');
    const compiled = sorting.compileRules(JSON.parse(fs.readFileSync(sorting.DEFAULT_RULES_PATH, 'utf8')));
    const c = (name, mainFile, folders) => sorting.classify({ name, mainFile, folders }, compiled);
    const cases = [
      [c('Gridfinity 2x3 Bins'), 'Organization & Storage', ['gridfinity', 'storage']],
      [c('Raspberry Pi 4 Case'), 'Electronics & Enclosures', ['electronics']],
      [c('Ender3FanDuct'), '3D Printer Parts & Upgrades', ['printer-parts']],
      [c('Articulated Dragon - print in place'), 'Toys & Fun', ['articulated', 'print-in-place', 'toy']],
      [c('part_07', 'part_07.stl', ['Board Games', 'Catan Expansion']), 'Tabletop Games & Dice', ['tabletop']],
      [c('Minimal Shape'), 'Unsorted', []],
      [c('Traffic Cone', 'traffic-cone.stl', ['Road Things']), 'Unsorted', []]
    ];
    for (const [got, cat, tags] of cases) {
      assert(got.category === cat, `Expected ${cat}, got ${JSON.stringify(got)}`);
      assert(JSON.stringify(got.tags) === JSON.stringify(tags), `Expected tags ${tags.join(',')}, got ${JSON.stringify(got)}`);
    }
    assert(!c('Minimal Shape').matched && c('Benchy').matched, 'matched flag is wrong');
    // The model's own name wins over its folders.
    assert(c('Dice Tower', 'tower.stl', ['Miniatures']).category === 'Tabletop Games & Dice', 'Folder name won over the model name');
    // A folder decides when the name says nothing.
    assert(c('thing_v2', 'thing_v2.stl', ['Miniatures', 'Elves']).category === 'Miniatures & Figures', 'Folder name was not used');
  });

  await check('Sorting rules: a broken rule is reported with its number instead of being used', () => {
    const sorting = require('../server/utils/sorting');
    let msg = '';
    try { sorting.compileRules({ rules: [{ category: 'A', keywords: ['a'] }, { category: 'B' }] }); } catch (e) { msg = e.message; }
    assert(/Rule 2 \(B\) has no "keywords"/.test(msg), `Unexpected error: ${msg}`);
    const custom = sorting.compileRules({ unsortedCategory: 'Inbox', rules: [{ category: 'Cones', tags: ['Road'], keywords: ['traffic cone'] }] });
    const r = sorting.classify({ name: 'Big TrafficCones' }, custom);
    assert(r.category === 'Cones' && r.tags[0] === 'road', `Custom rule did not match: ${JSON.stringify(r)}`);
    assert(sorting.classify({ name: 'Shoe' }, custom).category === 'Inbox', 'Custom unsorted category not used');
  });

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-store-'));
  const dataDir = path.join(tmpRoot, 'data');
  const libDir = path.join(tmpRoot, 'library');
  // The store sits inside the library folder here on purpose: the folder scanner must
  // never index hash folders, even then.
  const storeDir = path.join(libDir, 'store');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(libDir, { recursive: true });
  const port = 3495;
  // These checks also cover the old library folder next to the store (scanning,
  // sync, disk folders in the Folders view), so it is turned on here. The default,
  // with it off, is checked in [4/5].
  const env = { STORE_PATH: storeDir, SYNC_INTERVAL_HOURS: '0', USE_LIBRARY_FOLDER: 'true' };
  let server = await startTestServer({ dataDir, libDir, port, extraEnv: env });
  const base = server.baseUrl;
  let session;
  const api = (endpoint, opts) => sessionFetch(base, session, endpoint, opts);
  const importFiles = async (files, fields = {}) => {
    const form = new FormData();
    const paths = [];
    for (const [relPath, content] of files) {
      form.append('files', new Blob([content]), path.basename(relPath));
      paths.push(relPath);
    }
    form.append('paths', JSON.stringify(paths));
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    return api('/api/store/import', { method: 'POST', body: form });
  };
  const hashDir = hash => path.join(storeDir, hash.slice(0, 2), hash);
  const listModels = async () => (await api('/api/models?limit=500')).data.models || [];

  try {
    await check('Hash store: the server starts with a separate store folder', async () => {
      assert(server.ready, `Server did not start. Logs:\n${server.logs()}`);
      const reg = await fetch(`${base}/api/auth/register`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'storeadmin', password: 'Password123!', email: 'store@example.com' })
      });
      assert(reg.status === 201 || reg.status === 200, `Register failed: ${reg.status}`);
      session = await loginSession(base, 'storeadmin', 'Password123!');
      assert(fs.existsSync(storeDir), 'Store folder was not created');
    });

    const coneStl = makeStl('cone', 3);
    const coneHash = sha256(coneStl);
    let coneId;

    await check('Hash store: an import copies all files into one folder named by the SHA-256 of the main file, with meta.json', async () => {
      const res = await importFiles([
        ['Cone/cone.stl', coneStl],
        ['Cone/cone.png', TINY_PNG],
        ['Cone/parts/cone_base.stl', makeStl('cone-base', 4)],
        ['Cone/notes.txt', 'print with 3 walls']
      ], { name: 'Traffic Cone', category: 'Road Things', tags: 'cones,orange' });
      assert(res.status === 201, `Expected 201, got ${res.status}: ${JSON.stringify(res.data)}`);
      assert(res.data.status === 'imported', `Expected status imported, got ${res.data.status}`);
      assert(res.data.hash === coneHash, `Expected hash of cone.stl ${coneHash}, got ${res.data.hash}`);
      coneId = res.data.model_id;

      const dir = hashDir(coneHash);
      assert(fs.existsSync(path.join(dir, 'meta.json')), `No meta.json in ${dir}`);
      assert(fs.readFileSync(path.join(dir, 'files/Cone/cone.stl')).equals(Buffer.from(coneStl)), 'Main file was not copied byte for byte');
      assert(fs.existsSync(path.join(dir, 'files/Cone/parts/cone_base.stl')), 'Subfolder structure was not kept');
      assert(fs.existsSync(path.join(dir, 'files/Cone/notes.txt')), 'Extra file was not stored');
      assert(!fs.existsSync(path.join(storeDir, '.staging')) || fs.readdirSync(path.join(storeDir, '.staging')).length === 0, 'Staging folder was left behind');

      const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
      assert(meta.hash === coneHash && meta.name === 'Traffic Cone', `meta.json hash/name wrong: ${JSON.stringify(meta)}`);
      assert(meta.mainFile === 'files/Cone/cone.stl', `Expected main file files/Cone/cone.stl, got ${meta.mainFile}`);
      assert(meta.category === 'Road Things', `meta.json category: ${meta.category}`);
      assert(JSON.stringify(meta.tags) === JSON.stringify(['cones', 'orange']), `meta.json tags: ${JSON.stringify(meta.tags)}`);
      assert(meta.thumbnail === 'files/Cone/cone.png', `Expected the companion image as thumbnail, got ${meta.thumbnail}`);
      assert(meta.files.length === 4, `Expected 4 files in meta.json, got ${meta.files.length}`);
      const mainEntry = meta.files.find(f => f.path === 'files/Cone/cone.stl');
      assert(mainEntry && mainEntry.sha256 === coneHash && mainEntry.size === coneStl.length, 'Main file entry in meta.json is wrong');

      const detail = await api(`/api/models/${coneId}`);
      assert(detail.data.content_hash === coneHash, 'Database does not map the model to its hash');
      assert(detail.data.category_name === 'Road Things', `Category not mapped: ${detail.data.category_name}`);
      assert((detail.data.tags || []).map(t => t.name).sort().join(',') === 'cones,orange', 'Tags not mapped');
      assert(detail.data.files.length === 4, `Expected 4 files in the database, got ${detail.data.files.length}`);
      assert(detail.data.thumbnail_url && detail.data.thumbnail_url.startsWith('/store-files/'), `Thumbnail URL should point at the store, got ${detail.data.thumbnail_url}`);
      const thumbRes = await fetch(base + detail.data.thumbnail_url, { headers: { Cookie: session.cookie } });
      assert(thumbRes.status === 200, `Thumbnail not served: ${thumbRes.status}`);
    });

    await check('Hash store: importing the same main file again makes no duplicate, under any name and with any extra files', async () => {
      const before = (await listModels()).length;
      const again = await importFiles([['cone.stl', coneStl]], { name: 'Traffic Cone' });
      assert(again.status === 200 && again.data.status === 'duplicate' && again.data.model_id === coneId, `Expected duplicate of ${coneId}: ${JSON.stringify(again.data)}`);
      const renamed = await importFiles([['other/name.stl', coneStl], ['other/extra.png', TINY_PNG]], { name: 'Some Other Name' });
      assert(renamed.data.status === 'duplicate' && renamed.data.model_id === coneId, `Expected duplicate under another name: ${JSON.stringify(renamed.data)}`);
      assert((await listModels()).length === before, 'A duplicate import added a model');
      const folders = fs.readdirSync(path.join(storeDir, coneHash.slice(0, 2)));
      assert(folders.length === 1, `Expected one hash folder, found ${folders.join(', ')}`);
    });

    await check('Storage page: /api/system/storage shows the STORE_PATH in use and counts its models, files and bytes, for admins only', async () => {
      const res = await api('/api/system/storage');
      assert(res.status === 200, `Storage info failed: ${res.status} ${JSON.stringify(res.data)}`);
      assert(res.data.store_path === path.resolve(storeDir), `store_path should be the STORE_PATH in use, got ${res.data.store_path}`);
      assert(res.data.data_dir === path.resolve(dataDir), `data_dir is wrong: ${res.data.data_dir}`);
      assert(res.data.library_folder === true && res.data.library_path === path.resolve(libDir), `Library folder info is wrong: ${JSON.stringify(res.data)}`);
      const files = Object.entries(snapshotTree(storeDir)).filter(([k]) => !k.endsWith('/'));
      const bytes = files.reduce((n, [, v]) => n + Number(v.split(':')[0]), 0);
      const metas = files.filter(([k]) => /^[0-9a-f]{2}\/[0-9a-f]{64}\/meta\.json$/.test(k.split(path.sep).join('/'))).length;
      assert(metas > 0, 'The test store has no models yet');
      assert(res.data.store.models === metas, `Expected ${metas} models, got ${res.data.store.models}`);
      assert(res.data.store.files === files.length && res.data.store.bytes === bytes, `Expected ${files.length} files and ${bytes} bytes, got ${JSON.stringify(res.data.store)}`);
      assert(res.data.database_bytes > 0, 'database_bytes should be the size of the database file');
      const anon = await fetch(`${base}/api/system/storage`);
      assert(anon.status === 401, `Anonymous callers should be refused, got ${anon.status}`);
    });

    await check('Hash store: the main file is chosen by format, then folder depth, then name, so the same files always give the same hash', async () => {
      const gcode = '; generated by test\nG28\n';
      const stlDeep = makeStl('deep', 5);
      const stlTopB = makeStl('top-b', 6);
      const stlTopA = makeStl('top-a', 7);
      const res = await importFiles([
        ['Bracket/print.gcode', gcode],
        ['Bracket/sub/deep.stl', stlDeep],
        ['Bracket/b.stl', stlTopB],
        ['Bracket/a.stl', stlTopA]
      ], { name: 'Bracket' });
      assert(res.data.status === 'imported', JSON.stringify(res.data));
      assert(res.data.hash === sha256(stlTopA), 'Expected a.stl (STL, top level, first by name) to be the main file');
      const gcodeOnly = await importFiles([['Only/print.gcode', '; only gcode\nG28\n']], { name: 'Gcode only' });
      assert(gcodeOnly.data.status === 'imported' && gcodeOnly.data.hash === sha256('; only gcode\nG28\n'), 'A G-code file alone should be its own main file');
      const noModel = await importFiles([['readme.txt', 'nothing to print']], { name: 'No model' });
      assert(noModel.status === 400, `Expected 400 for files without any model, got ${noModel.status}`);
    });

    await check('Hash store: a 3MF gets its thumbnail in thumbs/, and the files inside a ZIP are listed', async () => {
      const mf = make3mf('gear');
      const r3 = await importFiles([['gear.3mf', mf]], { name: 'Gear' });
      assert(r3.data.status === 'imported', JSON.stringify(r3.data));
      const meta = JSON.parse(fs.readFileSync(path.join(hashDir(r3.data.hash), 'meta.json'), 'utf8'));
      assert(meta.thumbnail && meta.thumbnail.startsWith('thumbs/') && fs.existsSync(path.join(hashDir(r3.data.hash), meta.thumbnail)), `Expected a 3MF thumbnail in thumbs/, got ${meta.thumbnail}`);

      const zipBuf = makeZip({ 'clip.stl': makeStl('clip-in-zip', 2), 'clip.png': TINY_PNG });
      const rz = await importFiles([['clip-pack.zip', zipBuf]], { name: 'Clip pack' });
      assert(rz.data.status === 'imported' && rz.data.hash === sha256(zipBuf), JSON.stringify(rz.data));
      const detail = await api(`/api/models/${rz.data.model_id}`);
      const entry = detail.data.files.find(f => f.is_archive_entry === 1 && f.filename === 'clip.stl');
      assert(entry, `Expected the STL inside the ZIP to be listed: ${JSON.stringify(detail.data.files.map(f => f.original_name))}`);
      const streamed = await fetch(`${base}/api/files/${entry.id}/stream`, { headers: { Cookie: session.cookie } });
      assert(streamed.status === 200 && (await streamed.text()).includes('solid clip-in-zip'), 'STL inside a stored ZIP could not be streamed');
    });

    await check('Hash store: files are streamed, downloaded, converted to 3MF and zipped from the store', async () => {
      const detail = await api(`/api/models/${coneId}`);
      const main = detail.data.files.find(f => f.original_name === 'Cone/cone.stl');
      assert(main && main.url.startsWith('/store-files/'), `Expected a /store-files/ URL, got ${main && main.url}`);
      const direct = await fetch(base + main.url, { headers: { Cookie: session.cookie } });
      assert(direct.status === 200 && (await direct.text()) === coneStl, 'Static store URL did not serve the STL');
      const stream = await sessionFetch(base, session, `/api/files/${main.id}/stream`, { raw: true });
      assert(stream.status === 200 && stream.data.toString() === coneStl, `Stream failed: ${stream.status}`);
      const dl = await sessionFetch(base, session, `/api/files/${main.id}/download`, { raw: true });
      assert(dl.status === 200 && dl.data.toString() === coneStl, `Download failed: ${dl.status}`);
      const mf = await sessionFetch(base, session, `/api/files/${main.id}/3mf`, { raw: true });
      assert(mf.status === 200 && mf.data.slice(0, 2).toString() === 'PK', `3MF conversion failed: ${mf.status}`);
      const all = await sessionFetch(base, session, `/api/models/${coneId}/download`, { raw: true });
      assert(all.status === 200, `Model ZIP failed: ${all.status}`);
      const names = new AdmZip(all.data).getEntries().map(e => e.entryName).sort();
      assert(names.length === 4, `Expected 4 files in the model ZIP, got ${names.join(', ')}`);
      const meta = await api(`/api/store/models/${coneId}/meta`);
      assert(meta.status === 200 && meta.data.hash === coneHash, 'meta.json endpoint failed');
      fs.mkdirSync(path.join(storeDir, '.staging'), { recursive: true });
      fs.writeFileSync(path.join(storeDir, '.staging', 'half-copied.txt'), 'staging-secret');
      const staging = await fetch(`${base}/store-files/.staging/half-copied.txt`, { headers: { Cookie: session.cookie } });
      assert(!(await staging.text()).includes('staging-secret'), 'The staging folder must never be served');
      fs.rmSync(path.join(storeDir, '.staging', 'half-copied.txt'));
    });

    await check('Hash store: adding a file to a stored model puts it in files/ and in meta.json; the main file cannot be removed alone', async () => {
      const form = new FormData();
      form.append('files', new Blob(['extra notes']), 'extra.txt');
      const up = await api(`/api/models/${coneId}/files`, { method: 'POST', body: form });
      assert(up.status === 201, `Upload failed: ${up.status} ${JSON.stringify(up.data)}`);
      assert(fs.existsSync(path.join(hashDir(coneHash), 'files/extra.txt')), 'Uploaded file is not in files/');
      let meta = JSON.parse(fs.readFileSync(path.join(hashDir(coneHash), 'meta.json'), 'utf8'));
      assert(meta.files.some(f => f.path === 'files/extra.txt' && f.sha256 === sha256('extra notes')), 'meta.json does not list the uploaded file');
      assert(meta.source && meta.source.kind === 'upload', 'Syncing meta.json lost the import source');

      const detail = await api(`/api/models/${coneId}`);
      const main = detail.data.files.find(f => f.original_name === 'Cone/cone.stl');
      const delMain = await api(`/api/files/${main.id}?deleteDisk=true`, { method: 'DELETE' });
      assert(delMain.status === 409, `Deleting the main file alone should be refused, got ${delMain.status}`);
      assert(fs.existsSync(path.join(hashDir(coneHash), 'files/Cone/cone.stl')), 'Main file was deleted');

      const extra = detail.data.files.find(f => f.original_name === 'extra.txt');
      const delExtra = await api(`/api/files/${extra.id}?deleteDisk=true`, { method: 'DELETE' });
      assert(delExtra.status === 200, `Deleting an extra file failed: ${delExtra.status}`);
      meta = JSON.parse(fs.readFileSync(path.join(hashDir(coneHash), 'meta.json'), 'utf8'));
      assert(!meta.files.some(f => f.path === 'files/extra.txt'), 'meta.json still lists a deleted file');
    });

    await check('Hash store: the folder scanner and disk sync never touch stored models, even with a store file missing', async () => {
      const before = await listModels();
      const scan = await api('/api/library/scan', { method: 'POST' });
      assert(scan.status === 200, `Scan did not start: ${scan.status}`);
      for (let i = 0; i < 50; i++) {
        const st = await api('/api/library/scan/status');
        if (!st.data.isScanning) break;
        await new Promise(r => setTimeout(r, 100));
      }
      const afterScan = await listModels();
      assert(afterScan.length === before.length, `Scanner indexed hash folders: ${before.length} -> ${afterScan.length} models`);

      fs.unlinkSync(path.join(hashDir(coneHash), 'files/Cone/notes.txt'));
      const sync = await api('/api/library/sync', { method: 'POST' });
      assert(sync.status === 200, `Sync failed: ${sync.status}`);
      const detail = await api(`/api/models/${coneId}`);
      assert(detail.status === 200 && detail.data.files.some(f => f.original_name === 'Cone/notes.txt'), 'Disk sync removed a stored model file from the database');
    });

    await check('Hash store: a model removed from the app but not from disk comes back from meta.json when imported again', async () => {
      const del = await api(`/api/models/${coneId}?deleteDisk=false`, { method: 'DELETE' });
      assert(del.status === 200, `Delete failed: ${del.status}`);
      assert(fs.existsSync(path.join(hashDir(coneHash), 'meta.json')), 'Folder should stay when not deleting from disk');
      const back = await importFiles([['whatever.stl', coneStl]], { name: 'New name' });
      assert(back.data.status === 'restored', `Expected restored, got ${JSON.stringify(back.data)}`);
      const detail = await api(`/api/models/${back.data.model_id}`);
      assert(detail.data.name === 'Traffic Cone' && detail.data.category_name === 'Road Things', 'Restored model did not take its name and category from meta.json');
      assert(detail.data.files.length >= 3, `Restored model lost its files: ${detail.data.files.length}`);
      coneId = back.data.model_id;
    });

    await check('Hash store: deleting a stored model from disk removes its whole hash folder', async () => {
      const del = await api(`/api/models/${coneId}?deleteDisk=true`, { method: 'DELETE' });
      assert(del.status === 200, `Delete failed: ${del.status}`);
      assert(!fs.existsSync(hashDir(coneHash)), 'Hash folder is still there');
      assert(fs.existsSync(storeDir), 'The store folder itself must stay');
    });

    // ─── Import from a folder or USB drive ───────────────────────────────
    const usbDir = path.join(tmpRoot, 'usb');
    const robotStl = makeStl('robot', 5);
    const gearZip = makeZip({ 'gear.stl': makeStl('gear', 6), 'readme.txt': 'gear readme' });
    const plate3mf = make3mf('Plate');
    const usbFiles = {
      'Toys/Robot/robot.stl': robotStl,
      'Toys/Robot/robot.png': TINY_PNG,
      'Toys/Robot/parts/arm.stl': makeStl('arm', 7),
      'Kits/Box/stl files/box_lid.stl': makeStl('box-lid', 8),
      'Kits/Box/stl files/box_base.stl': makeStl('box-base', 9),
      'Kits/Box/instructions.txt': 'glue the lid',
      'loose_vase.stl': makeStl('vase', 10),
      'Archive/gear.zip': gearZip,
      'Plates/plate.3mf': plate3mf,
      '.Trashes/deleted.stl': makeStl('trash', 11),
      'System Volume Information/junk.stl': makeStl('junk', 12)
    };
    for (const [rel, content] of Object.entries(usbFiles)) {
      fs.mkdirSync(path.dirname(path.join(usbDir, rel)), { recursive: true });
      fs.writeFileSync(path.join(usbDir, rel), content);
    }
    const expectedNames = ['Archive', 'Box', 'Plates', 'Robot', 'loose_vase'];
    const runFolderImport = async (sourcePath) => {
      const start = await api('/api/store/import-folder', { method: 'POST', body: { path: sourcePath } });
      assert(start.status === 202, `Import did not start: ${start.status} ${JSON.stringify(start.data)}`);
      for (let i = 0; i < 100; i++) {
        const st = await api('/api/store/import-folder/status');
        if (!st.data.running) return st.data;
        await new Promise(r => setTimeout(r, 100));
      }
      throw new Error('Import did not finish within 10 seconds');
    };
    const importedIds = {};

    await check('Folder import: copies every model of a source folder into hash folders and leaves the source untouched', async () => {
      const before = snapshotTree(usbDir);
      const countBefore = (await listModels()).length;
      const st = await runFolderImport(usbDir);
      assert(!st.error && st.failed === 0, `Import reported problems: ${JSON.stringify(st)}`);
      assert(st.imported === expectedNames.length, `Expected ${expectedNames.length} imported, got ${st.imported} (${JSON.stringify(st.importedModels)})`);
      const after = snapshotTree(usbDir);
      assert(JSON.stringify(after) === JSON.stringify(before), 'The source folder changed during the import');
      const models = await listModels();
      assert(models.length === countBefore + expectedNames.length, `Expected ${countBefore + expectedNames.length} models, got ${models.length}`);
      for (const m of st.importedModels) importedIds[m.name] = m.id;
      assert(JSON.stringify(Object.keys(importedIds).sort()) === JSON.stringify(expectedNames), `Wrong models: ${Object.keys(importedIds).sort().join(', ')}`);
      assert(fs.existsSync(path.join(hashDir(sha256(robotStl)), 'files/Robot/parts/arm.stl')), 'Robot subfolder file was not copied into its hash folder');
      const robot = await api(`/api/models/${importedIds.Robot}`);
      assert(robot.data.files.length === 3, `Robot should have 3 files, got ${robot.data.files.length}`);
      assert(robot.data.thumbnail, 'Robot image was not used as its thumbnail');
      const meta = JSON.parse(fs.readFileSync(path.join(hashDir(sha256(robotStl)), 'meta.json'), 'utf8'));
      assert(meta.source && meta.source.kind === 'folder' && meta.source.folder === 'Toys' && meta.source.mainFile === 'Toys/Robot/robot.stl', `meta.json source is wrong: ${JSON.stringify(meta.source)}`);
      const box = await api(`/api/models/${importedIds.Box}`);
      assert(box.data.files.some(f => f.original_name === 'Box/stl files/box_lid.stl'), 'Box files inside "stl files" were not imported with the model');
      const archive = await api(`/api/models/${importedIds.Archive}`);
      assert(archive.data.files.some(f => f.original_name.endsWith('gear.stl')), 'ZIP entries were not listed for the imported archive');
      assert(!models.some(m => /trash|junk|deleted/i.test(m.name)), 'Hidden or system folders were imported');
    });

    await check('Folder import: a second import of the same folder copies nothing and adds no model', async () => {
      const countBefore = (await listModels()).length;
      const dirsBefore = fs.readdirSync(storeDir).length;
      const st = await runFolderImport(usbDir);
      assert(st.imported === 0 && st.skipped === expectedNames.length, `Expected all ${expectedNames.length} skipped, got ${JSON.stringify(st)}`);
      assert((await listModels()).length === countBefore, 'A second import added models');
      assert(fs.readdirSync(storeDir).length === dirsBefore, 'A second import created store folders');
    });

    await check('Folder import: a copy of the same models in another folder is recognised by hash, not imported twice', async () => {
      const copyDir = path.join(tmpRoot, 'usb-copy');
      fs.cpSync(usbDir, copyDir, { recursive: true });
      const countBefore = (await listModels()).length;
      const st = await runFolderImport(copyDir);
      assert(st.imported === 0 && st.duplicates === expectedNames.length, `Expected ${expectedNames.length} duplicates, got ${JSON.stringify(st)}`);
      assert((await listModels()).length === countBefore, 'Copies were imported as new models');
      fs.rmSync(copyDir, { recursive: true, force: true });
    });

    await check('Folder import: another folder with the same main file adds only the files the stored model lacks', async () => {
      const otherDir = path.join(tmpRoot, 'usb-other');
      const extraGcode = ';FLAVOR:Marlin\n;TIME:600\nG28\nG1 X1 Y1\n';
      fs.mkdirSync(path.join(otherDir, 'Robot v2'), { recursive: true });
      fs.writeFileSync(path.join(otherDir, 'Robot v2', 'robot.stl'), robotStl);
      fs.writeFileSync(path.join(otherDir, 'Robot v2', 'robot.png'), TINY_PNG);
      fs.writeFileSync(path.join(otherDir, 'Robot v2', 'robot_PLA.gcode'), extraGcode);
      const before = await api(`/api/models/${importedIds.Robot}`);
      const st = await runFolderImport(otherDir);
      assert(st.imported === 0 && st.duplicates === 1 && st.filesAdded === 1, `Expected 1 duplicate with 1 file added, got ${JSON.stringify(st)}`);
      const after = await api(`/api/models/${importedIds.Robot}`);
      assert(after.data.files.length === before.data.files.length + 1, `Expected one more file, got ${before.data.files.length} -> ${after.data.files.length}`);
      assert(fs.readFileSync(path.join(hashDir(sha256(robotStl)), 'files/Robot v2/robot_PLA.gcode'), 'utf8') === extraGcode, 'The new G-code was not copied into the hash folder');
      const meta = JSON.parse(fs.readFileSync(path.join(hashDir(sha256(robotStl)), 'meta.json'), 'utf8'));
      assert(meta.files.some(f => f.path === 'files/Robot v2/robot_PLA.gcode' && f.sha256 === sha256(extraGcode)), 'meta.json does not list the added G-code');
      assert(meta.files.filter(f => f.sha256 === sha256(TINY_PNG)).length === 1, 'The identical image was copied a second time');
      fs.rmSync(otherDir, { recursive: true, force: true });
    });

    await check('Folder import: refuses LayerLoft\'s own folders, relative paths, missing folders and anonymous callers', async () => {
      for (const bad of [storeDir, dataDir, tmpRoot, 'relative/models', path.join(tmpRoot, 'not-there')]) {
        const r = await api('/api/store/import-folder', { method: 'POST', body: { path: bad } });
        assert(r.status === 400, `Expected 400 for ${bad}, got ${r.status}`);
      }
      const anon = await fetch(`${base}/api/store/import-folder`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: usbDir }) });
      assert(anon.status === 401 || anon.status === 403, `Anonymous import should be refused, got ${anon.status}`);
    });

    await check('Folder import: a model deleted in the app is not imported again from the same drive', async () => {
      const del = await api(`/api/models/${importedIds.Robot}?deleteDisk=true`, { method: 'DELETE' });
      assert(del.status === 200, `Delete failed: ${del.status}`);
      const later = new Date(Date.now() + 60000);
      fs.utimesSync(path.join(usbDir, 'Toys/Robot/robot.stl'), later, later);
      const st = await runFolderImport(usbDir);
      assert(st.imported === 0, `Deleted model was imported again: ${JSON.stringify(st)}`);
      assert(!fs.existsSync(hashDir(sha256(robotStl))), 'Deleted model came back into the store');
    });

    await check('Folder import: after the source folder is deleted, every imported model is still listed and served', async () => {
      fs.rmSync(usbDir, { recursive: true, force: true });
      await server.stop();
      server = await startTestServer({ dataDir, libDir, port, extraEnv: env });
      session = await loginSession(base, 'storeadmin', 'Password123!');
      const models = await listModels();
      for (const name of expectedNames.filter(n => n !== 'Robot')) {
        const m = models.find(x => x.id === importedIds[name]);
        assert(m, `${name} is no longer listed`);
        const detail = await api(`/api/models/${m.id}`);
        for (const f of detail.data.files) {
          if (f.is_archive_entry) continue;
          const dl = await sessionFetch(base, session, `/api/files/${f.id}/download`, { raw: true });
          assert(dl.status === 200 && dl.data.length === f.file_size, `${name}/${f.original_name} not served: ${dl.status}, ${dl.data.length} of ${f.file_size} bytes`);
        }
      }
      const vase = await api(`/api/models/${importedIds.loose_vase}`);
      const vaseFile = vase.data.files[0];
      const body = await sessionFetch(base, session, `/api/files/${vaseFile.id}/download`, { raw: true });
      assert(body.data.toString() === usbFiles['loose_vase.stl'], 'Served file content differs from the original');
    });

    // ─── Automatic sorting ───────────────────────────────────────────────
    const rulesFile = path.join(dataDir, 'sorting-rules.json');
    const catOf = async id => (await api(`/api/models/${id}`)).data;
    const sortSrc = path.join(tmpRoot, 'sort-source');
    const sortIds = {};

    await check('Sorting: the rules file is created in the data folder from the shipped rules', async () => {
      const info = await api('/api/store/sorting-rules');
      assert(info.status === 200 && info.data.path === rulesFile && !info.data.error, `Unexpected rules info: ${JSON.stringify(info.data)}`);
      assert(fs.readFileSync(rulesFile, 'utf8') === fs.readFileSync(path.join(ROOT_DIR, 'server/sorting/default-rules.json'), 'utf8'), 'Rules file is not a copy of the shipped rules');
    });

    await check('Sorting: an import puts models into categories and tags by the rules, the rest into Unsorted', async () => {
      const files = {
        'Storage/Gridfinity Bin 2x3/bin.stl': makeStl('gf-bin', 13),
        'Minis/Dragon Bust/dragon_bust.stl': makeStl('dragon', 14),
        'Misc/Mystery Thing/thing.stl': makeStl('mystery', 15)
      };
      for (const [rel, content] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(sortSrc, rel)), { recursive: true });
        fs.writeFileSync(path.join(sortSrc, rel), content);
      }
      const st = await runFolderImport(sortSrc);
      assert(st.imported === 3, `Expected 3 imported, got ${JSON.stringify(st)}`);
      for (const m of st.importedModels) sortIds[m.name] = m.id;
      const bin = await catOf(sortIds['Gridfinity Bin 2x3']);
      assert(bin.category_name === 'Organization & Storage', `Bin category: ${bin.category_name}`);
      const binTags = (bin.tags || []).map(t => t.name || t).sort();
      assert(binTags.includes('gridfinity') && binTags.includes('storage'), `Bin tags: ${binTags}`);
      assert((await catOf(sortIds['Dragon Bust'])).category_name === 'Miniatures & Figures', 'Dragon Bust not sorted into Miniatures & Figures');
      assert((await catOf(sortIds['Mystery Thing'])).category_name === 'Unsorted', 'Unmatched model is not in Unsorted');
      const meta = JSON.parse(fs.readFileSync(path.join(hashDir(sha256(files['Storage/Gridfinity Bin 2x3/bin.stl'])), 'meta.json'), 'utf8'));
      assert(meta.category === 'Organization & Storage' && meta.tags.includes('gridfinity'), `meta.json does not hold the sorting: ${JSON.stringify(meta)}`);
      assert(meta.autoSorted && meta.autoSorted.matched && /gridfinity/i.test(meta.autoSorted.reason), `meta.json does not say why: ${JSON.stringify(meta.autoSorted)}`);
    });

    await check('Sorting: an upload with its own category keeps it and only gains tags', async () => {
      const res = await importFiles([['gridfinity_lid.stl', makeStl('gf-lid', 16)]], { name: 'Gridfinity Lid', category: 'My Stuff' });
      assert(res.status === 201, `Import failed: ${res.status}`);
      const m = await catOf(res.data.model_id);
      assert(m.category_name === 'My Stuff', `Given category was replaced: ${m.category_name}`);
      assert((m.tags || []).map(t => t.name || t).includes('gridfinity'), 'Rule tags were not added');
    });

    await check('Sorting: after editing the rules file, "sort unsorted" moves only unsorted models', async () => {
      const rules = JSON.parse(fs.readFileSync(rulesFile, 'utf8'));
      rules.rules.unshift({ category: 'Mysteries', tags: ['odd'], keywords: ['mystery'] });
      // A rule that would also match an already sorted model: it must not move it.
      rules.rules.unshift({ category: 'Dragons', keywords: ['dragon'] });
      fs.writeFileSync(rulesFile, JSON.stringify(rules, null, 2));
      const r = await api('/api/store/sort-unsorted', { method: 'POST' });
      assert(r.status === 200 && r.data.sorted >= 1, `Sort failed: ${r.status} ${JSON.stringify(r.data)}`);
      const mystery = await catOf(sortIds['Mystery Thing']);
      assert(mystery.category_name === 'Mysteries' && (mystery.tags || []).map(t => t.name || t).includes('odd'), `Mystery Thing not re-sorted: ${mystery.category_name}`);
      assert((await catOf(sortIds['Dragon Bust'])).category_name === 'Miniatures & Figures', 'A sorted model was moved');
      const meta = JSON.parse(fs.readFileSync(path.join(hashDir(sha256(makeStl('mystery', 15))), 'meta.json'), 'utf8'));
      assert(meta.category === 'Mysteries' && meta.tags.includes('odd'), 'meta.json was not updated by the re-sort');
    });

    await check('Sorting: a broken rules file is reported and imports fall back to the shipped rules', async () => {
      const good = fs.readFileSync(rulesFile, 'utf8');
      fs.writeFileSync(rulesFile, '{ "rules": [ { "category": "Broken" ');
      const info = await api('/api/store/sorting-rules');
      assert(info.data.error && info.data.source === 'default', `Broken file not reported: ${JSON.stringify(info.data)}`);
      const res = await importFiles([['Benchy/3DBenchy.stl', makeStl('benchy', 17)]]);
      assert(res.status === 201, `Import failed: ${res.status}`);
      assert((await catOf(res.data.model_id)).category_name === 'Calibration & Test Prints', 'Shipped rules were not used while the file is broken');
      assert(fs.readFileSync(rulesFile, 'utf8').startsWith('{ "rules"'), 'The broken rules file was overwritten');
      fs.writeFileSync(rulesFile, good);
      fs.rmSync(sortSrc, { recursive: true, force: true });
    });

    // ─── Folder view of the library ──────────────────────────────────────
    const browse = (p = '') => api(`/api/browse${p ? `?path=${encodeURIComponent(p)}` : ''}`);
    const dragonHash = sha256(makeStl('dragon', 14));
    const dragonId = sortIds['Dragon Bust'];
    const dragonPath = () => `@store/Miniatures & Figures/Dragon Bust #${dragonId}`;

    await check('Folders: the library shows as category and model folders, never as hash folders', async () => {
      const top = await browse();
      assert(top.status === 200 && top.data.currentPath === '@store', `With an empty disk library the top should open the library, got ${JSON.stringify(top.data).slice(0, 200)}`);
      const names = top.data.folders.map(f => f.name);
      assert(names.includes('Miniatures & Figures') && names.includes('Unsorted'), `Category folders missing: ${names.join(', ')}`);
      assert(!names.some(n => /^[0-9a-f]{2}$/.test(n) || n === 'store'), `Hash or store folders shown: ${names.join(', ')}`);
      const mini = top.data.folders.find(f => f.name === 'Miniatures & Figures');
      assert(mini.itemCount === 1, `Expected 1 model in Miniatures & Figures, got ${mini.itemCount}`);

      const cat = await browse(mini.path);
      const dragon = cat.data.folders.find(f => f.model_id === dragonId);
      assert(dragon && dragon.name === 'Dragon Bust' && dragon.path === dragonPath(), `Model folder wrong: ${JSON.stringify(cat.data.folders)}`);
      const model = await browse(dragon.path);
      assert(model.data.model_id === dragonId && model.data.files.length === 1, `Model folder should list its file: ${JSON.stringify(model.data)}`);
      const f = model.data.files[0];
      assert(f.url.startsWith('/store-files/') && f.name === 'dragon_bust.stl', `File entry wrong: ${JSON.stringify(f)}`);
      const dl = await fetch(base + f.url, { headers: { Cookie: session.cookie } });
      assert(dl.status === 200 && (await dl.text()) === makeStl('dragon', 14), 'File from the folder view is not served');
    });

    await check('Folders: disk folders sit next to the library, LayerLoft\'s own folders stay hidden', async () => {
      fs.mkdirSync(path.join(libDir, 'Disk Models'), { recursive: true });
      fs.writeFileSync(path.join(libDir, 'Disk Models', 'disk_part.stl'), makeStl('disk', 18));
      const top = await browse();
      const names = top.data.folders.map(f => f.name);
      assert(top.data.currentPath === '' && names[0] === 'LayerLoft Library' && top.data.folders[0].path === '@store', `Library folder should come first: ${names.join(', ')}`);
      assert(names.includes('Disk Models') && !names.includes('store'), `Disk folders wrong: ${names.join(', ')}`);
      const tree = await api('/api/browse/tree');
      assert(tree.data[0].path === '@store' && tree.data[0].children.some(c => c.name === 'Miniatures & Figures'), 'Tree does not start with the library');
      assert(!tree.data.some(n => n.name === 'store'), 'Tree shows the store folder');
      const found = await api('/api/browse/search?q=dragon');
      assert(found.data.folders.some(f => f.path === dragonPath()), 'Search does not find library models');
    });

    await check('Folders: moving a model folder onto a category changes its category, and nothing moves on disk', async () => {
      const before = snapshotTree(hashDir(dragonHash));
      const mv = await api('/api/browse/move', { method: 'POST', body: { source: dragonPath(), target: '@store/Mysteries' } });
      assert(mv.status === 200, `Move failed: ${mv.status} ${JSON.stringify(mv.data)}`);
      assert((await catOf(dragonId)).category_name === 'Mysteries', 'Category did not change');
      let meta = JSON.parse(fs.readFileSync(path.join(hashDir(dragonHash), 'meta.json'), 'utf8'));
      assert(meta.category === 'Mysteries', 'meta.json was not updated');
      const after = snapshotTree(hashDir(dragonHash));
      delete before['meta.json']; delete after['meta.json'];
      assert(JSON.stringify(before) === JSON.stringify(after), 'Model files changed on disk');

      const none = await api('/api/browse/bulk-move', { method: 'POST', body: { paths: [`@store/Mysteries/Dragon Bust #${dragonId}`], target: '@store/@none' } });
      assert(none.status === 200 && !(await catOf(dragonId)).category_name, 'Bulk move to No category failed');
      const back = await api('/api/browse/move', { method: 'POST', body: { source: `@store/@none/Dragon Bust #${dragonId}`, target: '@store/Miniatures & Figures' } });
      assert(back.status === 200 && (await catOf(dragonId)).category_name === 'Miniatures & Figures', 'Move back failed');

      const catIntoCat = await api('/api/browse/move', { method: 'POST', body: { source: '@store/Mysteries', target: '@store/Unsorted' } });
      assert(catIntoCat.status === 400, `Nesting categories should be refused, got ${catIntoCat.status}`);
      const toDisk = await api('/api/browse/move', { method: 'POST', body: { source: dragonPath(), target: 'Disk Models' } });
      assert(toDisk.status === 400 && fs.existsSync(hashDir(dragonHash)), `Moving a library model to disk should be refused, got ${toDisk.status}`);
      const fromDisk = await api('/api/browse/move', { method: 'POST', body: { source: 'Disk Models', target: '@store/Unsorted' } });
      assert(fromDisk.status === 400 && fs.existsSync(path.join(libDir, 'Disk Models', 'disk_part.stl')), `Moving a disk folder into the library should be refused, got ${fromDisk.status}`);
    });

    await check('Folders: new folders in the library are categories; bulk tag and category work on library folders', async () => {
      const mk = await api('/api/browse/mkdir', { method: 'POST', body: { parentPath: '@store', folderName: 'Favorites' } });
      assert(mk.status === 200, `mkdir failed: ${mk.status}`);
      assert((await browse('@store')).data.folders.some(f => f.name === 'Favorites' && f.itemCount === 0), 'New category folder not listed');
      assert((await api('/api/browse/mkdir', { method: 'POST', body: { parentPath: '@store', folderName: 'Favorites' } })).status === 409, 'Duplicate category not refused');
      assert((await api('/api/browse/mkdir', { method: 'POST', body: { parentPath: '@store/Favorites', folderName: 'Sub' } })).status === 400, 'Nested category not refused');
      assert(!fs.existsSync(path.join(libDir, '@store')), 'A folder named @store was made on disk');

      const tag = await api('/api/browse/bulk-tag', { method: 'POST', body: { paths: [dragonPath()], tags: ['NEW:painted'] } });
      assert(tag.status === 200, `bulk-tag failed: ${tag.status}`);
      const meta = JSON.parse(fs.readFileSync(path.join(hashDir(dragonHash), 'meta.json'), 'utf8'));
      assert(meta.tags.includes('painted'), 'Tag not written to meta.json');
      const favId = (await api('/api/categories')).data.find(c => c.name === 'Favorites').id;
      const cat = await api('/api/browse/bulk-category', { method: 'POST', body: { paths: ['@store/Mysteries'], category_id: favId } });
      assert(cat.status === 200 && cat.data.updated === 1, `bulk-category on a category folder failed: ${JSON.stringify(cat.data)}`);
      assert((await catOf(sortIds['Mystery Thing'])).category_name === 'Favorites', 'Model in the category folder did not move');
    });

    await check('Folders: deleting a category with models is refused; deleting a model folder removes the model and its hash folder', async () => {
      const full = await api('/api/browse/bulk-delete', { method: 'POST', body: { paths: ['@store/Favorites'] } });
      assert(full.status === 409 && (await catOf(sortIds['Mystery Thing'])).id, `Deleting a full category should be refused, got ${full.status}`);
      const mixed = await api('/api/browse/bulk-delete', { method: 'POST', body: { paths: ['@store/Mysteries', '@store/Nope'] } });
      assert(mixed.status === 404 && (await api('/api/categories')).data.some(c => c.name === 'Mysteries'), 'A bad path should stop the whole delete before anything is deleted');
      const empty = await api('/api/browse/bulk-delete', { method: 'POST', body: { paths: ['@store/Mysteries'] } });
      assert(empty.status === 200 && !(await api('/api/categories')).data.some(c => c.name === 'Mysteries'), 'Empty category was not deleted');
      const mysteryHash = sha256(makeStl('mystery', 15));
      const del = await api('/api/browse/bulk-delete', { method: 'POST', body: { paths: [`@store/Favorites/Mystery Thing #${sortIds['Mystery Thing']}`] } });
      assert(del.status === 200, `Model delete failed: ${del.status}`);
      assert((await api(`/api/models/${sortIds['Mystery Thing']}`)).status === 404, 'Model still exists');
      assert(!fs.existsSync(hashDir(mysteryHash)), 'Hash folder still exists');
    });

    await check('Folders: LayerLoft\'s own folders can\'t be moved, deleted or written into from the disk view', async () => {
      const storeBefore = fs.readdirSync(storeDir).sort().join(',');
      assert((await api('/api/browse/bulk-delete', { method: 'POST', body: { paths: ['store'] } })).status === 403, 'Deleting the store folder was not refused');
      assert((await api('/api/browse/move', { method: 'POST', body: { source: 'store', target: 'Disk Models' } })).status === 403, 'Moving the store folder was not refused');
      assert((await api('/api/browse/move', { method: 'POST', body: { source: 'Disk Models', target: 'store' } })).status === 403, 'Moving into the store folder was not refused');
      assert((await api('/api/browse/mkdir', { method: 'POST', body: { parentPath: 'store', folderName: 'x' } })).status === 403, 'mkdir in the store folder was not refused');
      assert((await api('/api/browse/bulk-tag', { method: 'POST', body: { paths: ['store'], tags: ['NEW:x'] } })).status === 403, 'Tagging through the store folder was not refused');
      assert(fs.readdirSync(storeDir).sort().join(',') === storeBefore, 'The store folder changed');
      const m = await api('/api/models', { method: 'POST', body: { name: 'Folder View Model', parent_folder: `@store/Unsorted` } });
      assert(m.status === 201 || m.status === 200, `Creating a model from a library folder failed: ${m.status} ${JSON.stringify(m.data)}`);
      assert(!fs.existsSync(path.join(libDir, '@store')), 'A model created from a library folder made a folder named @store on disk');
      fs.rmSync(path.join(libDir, 'Disk Models'), { recursive: true, force: true });
    });

    // ─── Rebuild from disk ───────────────────────────────────────────────
    const rebuildScript = path.join(ROOT_DIR, 'scripts/rebuild-from-store.js');
    const runRebuild = (...args) => {
      try {
        const out = execFileSync(process.execPath, [rebuildScript, ...args], {
          cwd: ROOT_DIR, stdio: 'pipe',
          env: { ...process.env, DATA_DIR: dataDir, LIBRARY_PATH: libDir, STORE_PATH: storeDir, NODE_ENV: 'test' }
        });
        return { code: 0, out: out.toString() };
      } catch (e) {
        return { code: e.status, out: String(e.stdout || '') + String(e.stderr || '') };
      }
    };
    const snapshotModels = async () => {
      const out = {};
      for (const m of await listModels()) {
        const d = (await api(`/api/models/${m.id}`)).data;
        if (!d.content_hash) continue;
        out[d.content_hash] = {
          name: d.name, description: d.description || '', category: d.category_name || null,
          tags: (d.tags || []).map(t => t.name || t).sort(), thumbnail: d.thumbnail || null,
          printTips: d.print_tips || '', sourceUrl: d.source_url || '',
          preview: (d.files.find(f => f.id === d.preview_file_id) || {}).original_name || null,
          files: d.files.filter(f => !f.is_archive_entry).map(f => `${f.original_name}|${f.file_type}|${f.file_size}`).sort(),
          archiveEntries: d.files.filter(f => f.is_archive_entry).length
        };
      }
      return out;
    };
    const metaOf = hash => JSON.parse(fs.readFileSync(path.join(hashDir(hash), 'meta.json'), 'utf8'));

    const binHash = sha256(makeStl('gf-bin', 13));
    const binId = sortIds['Gridfinity Bin 2x3'];
    await check('Rebuild: edits made in the app reach meta.json', async () => {
      const put = await api(`/api/models/${binId}`, { method: 'PUT', body: { name: 'Traffic Cone XL', description: 'Edited', print_tips: '0.2 mm', source_url: 'https://example.com/cone', tags: ['NEW:road', 'NEW:orange'] } });
      assert(put.status === 200, `Edit failed: ${put.status}`);
      let meta = metaOf(binHash);
      assert(meta.name === 'Traffic Cone XL' && meta.description === 'Edited' && meta.printTips === '0.2 mm' && meta.sourceUrl === 'https://example.com/cone', `meta.json not updated after edit: ${JSON.stringify(meta)}`);
      assert(JSON.stringify(meta.tags) === '["orange","road"]', `Tags in meta.json: ${meta.tags}`);

      const cats = (await api('/api/categories')).data;
      const tools = cats.find(c => c.name === 'Tools') || (await api('/api/categories', { method: 'POST', body: { name: 'Tools' } })).data;
      const bulk = await api('/api/models/bulk-update', { method: 'POST', body: { ids: [binId], category_id: tools.id, remove_tags: ['orange'] } });
      assert(bulk.status === 200, `Bulk update failed: ${bulk.status}`);
      meta = metaOf(binHash);
      assert(meta.category === 'Tools' && JSON.stringify(meta.tags) === '["road"]', `meta.json not updated after bulk update: ${meta.category} ${meta.tags}`);

      const ren = await api(`/api/categories/${tools.id}`, { method: 'PUT', body: { name: 'Road & Tools' } });
      assert(ren.status === 200 && metaOf(binHash).category === 'Road & Tools', 'Renaming a category did not reach meta.json');
      const roadTag = (await api('/api/tags')).data.find(t => t.name === 'road');
      assert((await api(`/api/tags/${roadTag.id}`, { method: 'DELETE' })).status === 200, 'Tag delete failed');
      assert(metaOf(binHash).tags.length === 0, 'Deleting a tag did not reach meta.json');

      // A model with more than one file: pick its second file as the preview.
      let multi = null;
      for (const m of await listModels()) {
        const d = (await api(`/api/models/${m.id}`)).data;
        const own = d.content_hash ? d.files.filter(f => !f.is_archive_entry && f.file_type !== 'image') : [];
        if (own.length > 1) { multi = { d, file: own.find(f => f.id !== d.preview_file_id) }; break; }
      }
      assert(multi, 'No stored model with two files to test the preview with');
      assert((await api(`/api/models/${multi.d.id}/preview-file`, { method: 'PUT', body: { file_id: multi.file.id } })).status === 200, 'Setting the preview file failed');
      const pf = metaOf(multi.d.content_hash).previewFile;
      assert(pf && pf.endsWith(path.basename(multi.file.filename)), `previewFile not in meta.json: ${pf}`);
    });

    await check('Rebuild: refuses to run while the server is running', async () => {
      const dbBefore = fs.readFileSync(path.join(dataDir, 'layerloft.db'));
      const r = runRebuild();
      assert(r.code === 1 && /is running on this data folder/.test(r.out), `Rebuild ran next to a running server: ${r.code} ${r.out}`);
      assert(Buffer.compare(dbBefore, fs.readFileSync(path.join(dataDir, 'layerloft.db'))) === 0, 'Database changed');
      assert(runRebuild('--nonsense').code === 2, 'An unknown option was accepted');
    });

    await check('Rebuild: after deleting the database, the rebuild restores the same model list from meta.json', async () => {
      const before = await snapshotModels();
      const storeBefore = snapshotTree(storeDir);
      assert(Object.keys(before).length >= 8, `Expected the stored models from the tests above, got ${Object.keys(before).length}`);
      await server.stop();
      assert(!fs.existsSync(path.join(dataDir, 'layerloft.pid')), 'The server did not remove its pid file on shutdown');
      fs.rmSync(path.join(dataDir, 'layerloft.db'));
      const r = runRebuild();
      assert(r.code === 0, `Rebuild failed: ${r.code} ${r.out}`);
      const n = Object.keys(before).length;
      assert(r.out.includes(`Found ${n} models in the store: ${n} restored, 0 already in the database, 0 failed.`), `Unexpected output: ${r.out}`);
      assert(JSON.stringify(snapshotTree(storeDir)) === JSON.stringify(storeBefore), 'The rebuild changed the store');

      server = await startTestServer({ dataDir, libDir, port, extraEnv: env });
      assert(server.ready, `Server did not start on the rebuilt database. Logs:\n${server.logs()}`);
      const reg = await fetch(`${base}/api/auth/register`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'storeadmin', password: 'Password123!', email: 'store@example.com' })
      });
      assert(reg.status === 201 || reg.status === 200, `Register after rebuild failed: ${reg.status}`);
      session = await loginSession(base, 'storeadmin', 'Password123!');
      const after = await snapshotModels();
      for (const [hash, m] of Object.entries(before)) {
        assert(JSON.stringify(after[hash]) === JSON.stringify(m), `Model ${m.name} differs after rebuild:\nbefore ${JSON.stringify(m)}\nafter  ${JSON.stringify(after[hash])}`);
      }
      assert(Object.keys(after).length === n, `Rebuild made ${Object.keys(after).length} models, expected ${n}`);
      const bin = (await listModels()).find(m => m.name === 'Traffic Cone XL');
      const binFiles = (await api(`/api/models/${bin.id}`)).data.files.filter(f => !f.is_archive_entry);
      for (const f of binFiles) {
        const dl = await sessionFetch(base, session, `/api/files/${f.id}/download`, { raw: true });
        assert(dl.status === 200 && dl.data.length === f.file_size, `${f.original_name} not served after rebuild`);
      }
      const top = await api('/api/browse?path=%40store');
      assert(top.data.currentPath === '@store' && top.data.folders.some(f => f.name === 'Road & Tools' && f.itemCount === 1), `The folders view does not show the rebuilt library: ${JSON.stringify(top.data).slice(0, 400)}`);
    });

    await check('Rebuild: running it on a database that has the models adds nothing; a broken meta.json is reported and the rest restored', async () => {
      await server.stop();
      const again = runRebuild();
      assert(again.code === 0 && / 0 restored, \d+ already in the database, 0 failed/.test(again.out), `Second rebuild was not a no-op: ${again.out}`);

      const metaPath = path.join(hashDir(binHash), 'meta.json');
      const good = fs.readFileSync(metaPath);
      fs.writeFileSync(metaPath, '{ broken');
      fs.rmSync(path.join(dataDir, 'layerloft.db'));
      const r = runRebuild();
      fs.writeFileSync(metaPath, good);
      assert(r.code === 1 && /could not restore .*meta\.json|could not restore/.test(r.out) && / 1 failed\./.test(r.out), `Broken meta.json not reported: ${r.out}`);
      assert(/\d+ restored/.test(r.out) && !/ 0 restored/.test(r.out), `The other models were not restored: ${r.out}`);
      server = await startTestServer({ dataDir, libDir, port, extraEnv: env });
      assert(server.ready, 'Server did not start after the partial rebuild');
    });
  } finally {
    await server.stop();
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {}
  }
}

// ─── 4. EVERYTHING IN THE STORE (library folder off, the default) ───────────

async function runStoreOnlyTests() {
  console.log('\n\x1b[1m[4/5] Everything in the store (uploads, slicer, old library folder)\x1b[0m');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-storeonly-'));
  const dataDir = path.join(tmpRoot, 'data');
  const libDir = path.join(tmpRoot, 'library');
  const storeDir = path.join(dataDir, 'store');
  fs.mkdirSync(dataDir, { recursive: true });
  const port = 3494;
  const env = { SYNC_INTERVAL_HOURS: '0' };
  let server = await startTestServer({ dataDir, libDir, port, extraEnv: env });
  const base = server.baseUrl;
  let session;
  const api = (endpoint, opts) => sessionFetch(base, session, endpoint, opts);
  const hashDir = hash => path.join(storeDir, hash.slice(0, 2), hash);
  const readMeta = hash => JSON.parse(fs.readFileSync(path.join(hashDir(hash), 'meta.json'), 'utf8'));
  const upload = async (modelId, files) => {
    const form = new FormData();
    for (const [name, content] of files) form.append('files', new Blob([content]), name);
    return api(`/api/models/${modelId}/files`, { method: 'POST', body: form });
  };
  const slicerSend = async (name, content) => {
    const form = new FormData();
    form.append('file', new Blob([content]), name);
    return api('/api/upload-slicer', { method: 'POST', body: form });
  };
  const restart = async (extra = {}) => {
    await server.stop();
    server = await startTestServer({ dataDir, libDir, port, extraEnv: { ...env, ...extra } });
    assert(server.ready, `Server did not restart. Logs:\n${server.logs()}`);
    session = await loginSession(base, 'onlyadmin', 'Password123!');
  };
  const uploadsTemp = () => fs.readdirSync(path.join(dataDir, 'uploads')).filter(n => /^\d+-[0-9a-f]{16}\./.test(n));

  const binStl = makeStl('drawer-bin', 5);
  const binHash = sha256(binStl);
  let binId;

  try {
    await check('Store only: by default the library folder is not created, scanned or synced', async () => {
      assert(server.ready, `Server did not start. Logs:\n${server.logs()}`);
      const reg = await fetch(`${base}/api/auth/register`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'onlyadmin', password: 'Password123!', email: 'only@example.com' })
      });
      assert(reg.status === 201 || reg.status === 200, `Register failed: ${reg.status}`);
      session = await loginSession(base, 'onlyadmin', 'Password123!');
      assert(!fs.existsSync(libDir), 'The library folder was created although it is turned off');
      const cfg = await api('/api/system/public-config');
      assert(cfg.data.library_folder === false, `public-config should say library_folder false, got ${cfg.data.library_folder}`);
      const scan = await api('/api/library/scan', { method: 'POST' });
      assert(scan.status === 409 && /USE_LIBRARY_FOLDER/.test(scan.data.error), `Scan was not refused: ${scan.status} ${JSON.stringify(scan.data)}`);
      const sync = await api('/api/library/sync', { method: 'POST' });
      assert(sync.status === 409, `Sync was not refused: ${sync.status}`);
    });

    await check('Storage page: with no STORE_PATH the store is data/store, the library folder is off, and the public config has the version from package.json', async () => {
      const res = await api('/api/system/storage');
      assert(res.status === 200, `Storage info failed: ${res.status}`);
      assert(res.data.store_path === path.resolve(storeDir), `store_path should default to DATA_DIR/store, got ${res.data.store_path}`);
      assert(res.data.library_folder === false && res.data.library_path === null, `Library folder should be off: ${JSON.stringify(res.data)}`);
      assert(res.data.store.models === 0 && res.data.store.files === 0 && res.data.store.bytes === 0, `An empty store should count nothing: ${JSON.stringify(res.data.store)}`);
      const pub = await api('/api/system/public-config');
      const pkgVersion = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8')).version;
      assert(pub.data.version === pkgVersion, `public-config version should be ${pkgVersion}, got ${pub.data.version}`);
      assert(!('store_path' in pub.data), 'public-config must not show the store path to visitors');
    });

    await check('Store only: a new model with uploaded files goes into the store, sorted by the rules, with no library folder', async () => {
      const m = await api('/api/models', { method: 'POST', body: { name: 'Drawer Bin', description: 'Small bin', tags: ['NEW:mine'] } });
      assert(m.status === 201, `Create failed: ${m.status} ${JSON.stringify(m.data)}`);
      binId = m.data.id;
      assert(m.data.library_path === null, `A new model got a library folder: ${m.data.library_path}`);
      const up = await upload(binId, [['drawer_bin.stl', binStl], ['drawer_bin.png', TINY_PNG], ['drawer_bin.gcode', '; estimated printing time = 1h 2m\nG28\n']]);
      assert(up.status === 201, `Upload failed: ${up.status} ${JSON.stringify(up.data)}`);
      assert(Array.isArray(up.data) && up.data.length === 3, `Expected the 3 new file rows back, got ${JSON.stringify(up.data)}`);
      const d = (await api(`/api/models/${binId}`)).data;
      assert(d.content_hash === binHash, `Model is not in the store under the STL's hash: ${d.content_hash}`);
      assert(d.files.every(f => f.library_path.startsWith(hashDir(binHash) + path.sep)), 'A file is not in the hash folder');
      assert(fs.readFileSync(path.join(hashDir(binHash), 'files/drawer_bin.stl')).equals(Buffer.from(binStl)), 'STL not copied byte for byte');
      assert(d.category_name === 'Organization & Storage', `Expected the rules to sort it into Organization & Storage, got ${d.category_name}`);
      assert(d.tags.some(t => t.name === 'mine'), 'The tag typed in for the model was lost');
      const meta = readMeta(binHash);
      assert(meta.name === 'Drawer Bin' && meta.description === 'Small bin' && meta.category === 'Organization & Storage', `meta.json is wrong: ${JSON.stringify(meta)}`);
      assert(meta.autoSorted && meta.autoSorted.matched, 'meta.json does not record the automatic sorting');
      assert(meta.files.length === 3 && meta.thumbnail === 'files/drawer_bin.png', `meta.json files/thumbnail wrong: ${JSON.stringify(meta.files.map(f => f.path))} ${meta.thumbnail}`);
      assert(!fs.existsSync(libDir), 'The upload wrote into the library folder');
      assert(uploadsTemp().length === 0, `Temporary uploads were left behind: ${uploadsTemp()}`);
      const dl = await api(`/api/files/${d.files.find(f => f.file_type === 'stl').id}/download`, { raw: true });
      assert(dl.status === 200 && dl.data.equals(Buffer.from(binStl)), `Download of the stored STL failed: ${dl.status}`);
    });

    await check('Store only: uploading a model that is already there adds only the new files to it and keeps no empty copy', async () => {
      const m = await api('/api/models', { method: 'POST', body: { name: 'Bin Again', tags: ['NEW:second'] } });
      const up = await upload(m.data.id, [['bin_copy.stl', binStl], ['extra_lid.stl', makeStl('lid', 2)]]);
      assert(up.status === 200 && up.data.duplicate === true && up.data.model_id === binId, `Expected a duplicate answer pointing at model ${binId}: ${up.status} ${JSON.stringify(up.data)}`);
      assert(up.data.added === 1, `Expected 1 new file added, got ${up.data.added}`);
      assert((await api(`/api/models/${m.data.id}`)).status === 404, 'The empty second model was kept');
      const d = (await api(`/api/models/${binId}`)).data;
      assert(d.files.some(f => f.original_name === 'extra_lid.stl'), 'The new file was not added to the existing model');
      assert(d.files.filter(f => f.file_type === 'stl').length === 2, 'The same STL was stored twice');
      assert(d.tags.some(t => t.name === 'second'), 'The tag typed in for the second model was not kept');
      assert(readMeta(binHash).files.some(f => f.path === 'files/extra_lid.stl'), 'meta.json does not list the added file');
      assert(uploadsTemp().length === 0, 'Temporary uploads were left behind');
    });

    await check('Store only: files uploaded to a stored model stay in its hash folder', async () => {
      const up = await upload(binId, [['notes.txt', 'use 0.2 mm layers']]);
      assert(up.status === 201, `Upload failed: ${up.status}`);
      assert(fs.existsSync(path.join(hashDir(binHash), 'files/notes.txt')), 'notes.txt is not in the hash folder');
    });

    await check('Store only: a slicer send is stored and sorted; sending it again finds the same model', async () => {
      const gcode = '; generated by PrusaSlicer 2.8\n; estimated printing time = 42m\nG28\nG1 Z5\n';
      const r = await slicerSend('benchy_0.2mm_PLA.gcode', gcode);
      assert(r.status === 201 && r.data.model_id, `Slicer send failed: ${r.status} ${JSON.stringify(r.data)}`);
      const d = (await api(`/api/models/${r.data.model_id}`)).data;
      assert(d.content_hash === sha256(gcode), 'The sliced file is not in the store under its hash');
      assert(d.category_name === 'Calibration & Test Prints', `Expected the rules to sort it, got ${d.category_name}`);
      assert(fs.readFileSync(path.join(hashDir(d.content_hash), 'files/benchy_0.2mm_PLA.gcode'), 'utf8') === gcode, 'G-code not copied exactly');
      assert(readMeta(d.content_hash).source.kind === 'slicer', 'meta.json does not say it came from a slicer');
      const again = await slicerSend('benchy_0.2mm_PLA.gcode', gcode);
      assert(again.status === 200 && again.data.model_id === r.data.model_id && again.data.status === 'duplicate', `Second send: ${again.status} ${JSON.stringify(again.data)}`);
      const notModel = await slicerSend('readme.txt', 'hello');
      assert(notModel.status === 400, `A text file from a slicer should be refused, got ${notModel.status}`);
      assert(!fs.existsSync(libDir), 'The slicer send wrote into the library folder');
      assert(uploadsTemp().length === 0, 'Temporary uploads were left behind');
    });

    await check('Store only: the Folders view shows only LayerLoft\'s library and refuses disk paths', async () => {
      const root = await api('/api/browse');
      assert(root.status === 200 && root.data.currentPath === '@store', `Root is not the store: ${JSON.stringify(root.data).slice(0, 200)}`);
      assert(root.data.folders.some(f => f.name === 'Organization & Storage'), 'Category folder missing at the root');
      assert((await api('/api/browse?path=Some%20Folder')).status === 404, 'A disk path was listed');
      assert((await api('/api/browse/mkdir', { method: 'POST', body: { parentPath: '', folderName: 'x' } })).status === 409, 'mkdir on disk was not refused');
      const tree = await api('/api/browse/tree');
      assert(tree.data.length === 1 && tree.data[0].path === '@store', `Tree shows more than the store: ${JSON.stringify(tree.data)}`);
      const search = await api('/api/browse/search?q=drawer');
      assert(search.data.folders.some(f => f.name.includes('Drawer Bin')), 'Search did not find the stored model');
    });

    // An install that used GyroidVault's library folder: scan it once with the folder on.
    const oldHook = makeStl('desk-hook', 6);
    const oldLib = {
      'Office/Desk Hook/hook.stl': oldHook,
      'Office/Desk Hook/hook.png': TINY_PNG,
      'Office/Desk Hook/parts/screw.stl': makeStl('screw', 2),
      'Old Bin/bin.stl': binStl,
      'Gone/gone.stl': makeStl('gone', 3)
    };
    let hookId;
    await check('Old library folder: models scanned there keep working after the folder is turned off', async () => {
      for (const [rel, content] of Object.entries(oldLib)) {
        fs.mkdirSync(path.dirname(path.join(libDir, rel)), { recursive: true });
        fs.writeFileSync(path.join(libDir, rel), content);
      }
      await restart({ USE_LIBRARY_FOLDER: 'true' });
      const scan = await api('/api/library/scan', { method: 'POST' });
      assert(scan.status === 200, `Scan did not start: ${scan.status}`);
      for (let i = 0; i < 100; i++) {
        const st = await api('/api/library/scan/status');
        if (!st.data.isScanning) break;
        await new Promise(r => setTimeout(r, 100));
      }
      const models = (await api('/api/models?limit=500')).data.models;
      const hook = models.find(m => m.name === 'Desk Hook');
      assert(hook && !hook.content_hash, `Desk Hook was not scanned as a library model: ${JSON.stringify(models.map(m => m.name))}`);
      hookId = hook.id;
      await api(`/api/models/${hookId}`, { method: 'PUT', body: { tags: ['NEW:keepme'] } });
      const proj = await api('/api/projects', { method: 'POST', body: { name: 'Desk Stuff', visibility: 'private' } });
      await api(`/api/models/${hookId}/projects`, { method: 'PUT', body: { project_ids: [proj.data.id] } });
      await api(`/api/models/${hookId}/prints`, { method: 'POST', body: { notes: 'printed fine' } });
      fs.rmSync(path.join(libDir, 'Gone/gone.stl'));

      await restart();
      const st = await api('/api/store/adopt-library/status');
      assert(st.status === 200 && st.data.remaining === 3, `Expected 3 models outside the store, got ${JSON.stringify(st.data)}`);
      const dl = await api(`/api/files/${(await api(`/api/models/${hookId}`)).data.files.find(f => f.original_name === 'hook.stl' || f.filename === 'hook.stl').id}/download`, { raw: true });
      assert(dl.status === 200 && dl.data.equals(Buffer.from(oldHook)), 'A library model could not be downloaded with the folder turned off');
    });

    await check('Old library folder: "Copy into the store" copies its models in, keeping ids, tags, collections and prints, and leaves the old files alone', async () => {
      const before = {};
      for (const rel of Object.keys(oldLib)) if (fs.existsSync(path.join(libDir, rel))) before[rel] = sha256(fs.readFileSync(path.join(libDir, rel)));
      const start = await api('/api/store/adopt-library', { method: 'POST' });
      assert(start.status === 202, `Copy did not start: ${start.status} ${JSON.stringify(start.data)}`);
      let st;
      for (let i = 0; i < 100; i++) {
        st = (await api('/api/store/adopt-library/status')).data;
        if (!st.running) break;
        await new Promise(r => setTimeout(r, 100));
      }
      assert(st.stored === 1 && st.duplicates === 1 && st.skipped === 1 && st.failed === 0, `Unexpected result: ${JSON.stringify(st)}`);
      assert(st.problems.some(p => p.name === 'Old Bin' && /already in the store/.test(p.reason)), 'The duplicate was not reported');
      assert(st.problems.some(p => p.name === 'Gone' && /can't be read/.test(p.reason)), 'The model with a missing file was not reported');
      assert(st.remaining === 2, `Expected the 2 problem models to stay outside the store, got ${st.remaining}`);

      const d = (await api(`/api/models/${hookId}`)).data;
      const h = sha256(oldHook);
      assert(d.id === hookId && d.content_hash === h, `Desk Hook was not moved into the store under its own id: ${d.id} ${d.content_hash}`);
      assert(d.files.length === 3 && d.files.every(f => f.library_path.startsWith(hashDir(h) + path.sep)), 'Not every file points into the store');
      assert(fs.existsSync(path.join(hashDir(h), 'files/parts/screw.stl')), 'The subfolder structure was not kept');
      assert(d.tags.some(t => t.name === 'keepme'), 'A tag was lost');
      assert(d.projects && d.projects.some(p => p.name === 'Desk Stuff'), 'The collection was lost');
      assert(d.category_name && d.category_name !== 'Unsorted' && readMeta(h).autoSorted, `Expected the rules to sort it, got ${d.category_name}`);
      const prints = d.prints || d.print_history || [];
      assert(prints.length === 1, `The print history was lost: ${JSON.stringify(prints)}`);
      for (const [rel, sum] of Object.entries(before)) {
        assert(fs.existsSync(path.join(libDir, rel)) && sha256(fs.readFileSync(path.join(libDir, rel))) === sum, `${rel} in the old library folder was changed or removed`);
      }
      const old = (await api('/api/models?limit=500')).data.models.find(m => m.name === 'Old Bin');
      assert(old && !old.content_hash, 'The duplicate old model was changed');
      assert(readMeta(h).tags.includes('keepme'), 'meta.json does not have the tags');
    });

    await check('Old library folder: with the folder turned on again, a rescan does not add copied models a second time', async () => {
      const clip = makeStl('new-clip', 4);
      fs.mkdirSync(path.join(libDir, 'Office/New Clip'), { recursive: true });
      fs.writeFileSync(path.join(libDir, 'Office/New Clip/clip.stl'), clip);
      const countBefore = (await api('/api/models?limit=500')).data.models.length;
      await restart({ USE_LIBRARY_FOLDER: 'true' });
      const scan = await api('/api/library/scan', { method: 'POST' });
      assert(scan.status === 200, `Scan did not start: ${scan.status}`);
      for (let i = 0; i < 100; i++) {
        const st = await api('/api/library/scan/status');
        if (!st.data.isScanning) break;
        await new Promise(r => setTimeout(r, 100));
      }
      const models = (await api('/api/models?limit=500')).data.models;
      const hooks = models.filter(m => m.name === 'Desk Hook');
      assert(hooks.length === 1 && hooks[0].id === hookId, `Desk Hook was added again by the rescan: ${JSON.stringify(hooks.map(m => m.id))}`);
      assert(models.some(m => m.name === 'New Clip' && !m.content_hash), 'A new file in the library folder was not scanned');
      assert(models.length === countBefore + 1, `Expected only New Clip to be added, got ${models.length - countBefore} new models: ${JSON.stringify(models.map(m => m.name))}`);
      const d = (await api(`/api/models/${hookId}`)).data;
      assert(d.files.length === 3 && d.files.every(f => f.library_path.startsWith(hashDir(sha256(oldHook)) + path.sep)), 'The rescan changed the stored Desk Hook');
      await restart();
    });

    await check('Store only: when copying into the store fails, the model and its files stay as they were', async () => {
      // A file where the store's folder for this hash should go makes the copy fail.
      const goneStl = oldLib['Gone/gone.stl'];
      fs.writeFileSync(path.join(libDir, 'Gone/gone.stl'), goneStl);
      const block = path.join(storeDir, sha256(goneStl).slice(0, 2));
      fs.writeFileSync(block, 'not a folder');
      const gone = (await api('/api/models?limit=500')).data.models.find(m => m.name === 'Gone');
      const up = await upload(gone.id, [['gone_notes.txt', 'keep me']]);
      assert(up.status >= 400, `Upload should fail while the store folder is blocked, got ${up.status}`);
      let d = (await api(`/api/models/${gone.id}`)).data;
      assert(!d.content_hash && d.files.length === 1 && d.files[0].library_path === path.join(libDir, 'Gone/gone.stl'), `The model changed after a failed copy: ${JSON.stringify(d.files)}`);
      const dl = await api(`/api/files/${d.files[0].id}/download`, { raw: true });
      assert(dl.status === 200 && dl.data.equals(Buffer.from(goneStl)), 'The file can no longer be downloaded after a failed copy');
      assert(!fs.readdirSync(path.join(storeDir, '.staging')).length, 'A half-copied model was left in the staging folder');
      assert(uploadsTemp().length === 0, 'Temporary uploads were left behind');
      fs.rmSync(block);
      const again = await upload(gone.id, [['gone_notes.txt', 'keep me']]);
      assert(again.status === 201, `Upload after unblocking failed: ${again.status} ${JSON.stringify(again.data)}`);
      d = (await api(`/api/models/${gone.id}`)).data;
      assert(d.content_hash === sha256(goneStl) && d.files.length === 2, 'The retry did not store the model with both files');
      assert(fs.existsSync(path.join(libDir, 'Gone/gone.stl')), 'The old file was removed');
    });

    await check('Old library folder: an adopted model survives a database rebuild from the store', async () => {
      await server.stop();
      fs.rmSync(path.join(dataDir, 'layerloft.db'));
      const out = execFileSync(process.execPath, [path.join(ROOT_DIR, 'scripts/rebuild-from-store.js')], {
        cwd: ROOT_DIR, stdio: 'pipe', env: { ...process.env, DATA_DIR: dataDir, LIBRARY_PATH: libDir, NODE_ENV: 'test' }
      }).toString();
      assert(/ 0 failed\./.test(out), `Rebuild reported failures: ${out}`);
      server = await startTestServer({ dataDir, libDir, port, extraEnv: env });
      // The rebuilt database has no users yet.
      await fetch(`${base}/api/auth/register`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'onlyadmin', password: 'Password123!', email: 'only@example.com' })
      });
      session = await loginSession(base, 'onlyadmin', 'Password123!');
      const models = (await api('/api/models?limit=500')).data.models;
      const hook = models.find(m => m.name === 'Desk Hook');
      assert(hook && hook.content_hash === sha256(oldHook), 'Desk Hook was not restored');
      const d = (await api(`/api/models/${hook.id}`)).data;
      assert(d.files.length === 3 && d.tags.some(t => t.name === 'keepme'), `Restored Desk Hook is incomplete: ${d.files.length} files, tags ${JSON.stringify(d.tags)}`);
    });

    // ─── Library check: the store is LayerLoft's own library ─────────────
    const runLibraryCheck = async () => {
      const start = await api('/api/store/check', { method: 'POST' });
      assert(start.status === 202, `Library check did not start: ${start.status} ${JSON.stringify(start.data)}`);
      for (let i = 0; i < 100; i++) {
        const st = await api('/api/store/check');
        if (!st.data.running) {
          assert(st.data.report && !st.data.report.error, `Library check failed: ${JSON.stringify(st.data.report)}`);
          return st.data.report;
        }
        await new Promise(r => setTimeout(r, 100));
      }
      throw new Error('Library check did not finish');
    };
    const hookHash = sha256(oldHook);

    await check('Library check: a store that matches the library reports nothing and changes nothing', async () => {
      const before = snapshotTree(storeDir);
      const report = await runLibraryCheck();
      const stored = (await api('/api/models?limit=500')).data.models.filter(m => m.content_hash).length;
      assert(report.models >= stored && stored > 0 && report.filesChecked > 0, `Expected ${stored} models checked: ${JSON.stringify(report)}`);
      const found = Object.values(report.counts).reduce((a, b) => a + b, 0);
      assert(found === 0, `A clean store reported problems: ${JSON.stringify(report.counts)} ${JSON.stringify(report).slice(0, 600)}`);
      assert(JSON.stringify(snapshotTree(storeDir)) === JSON.stringify(before), 'The check changed something in the store');
    });

    let missingName;
    await check('Library check: reports a missing file, a model kept on disk, files added by hand and a stranger folder, and changes nothing', async () => {
      const models = (await api('/api/models?limit=500')).data.models;
      const bin = models.find(m => m.content_hash === binHash);
      const hook = models.find(m => m.content_hash === hookHash);
      assert(bin && hook, 'Drawer Bin and Desk Hook should be in the library');
      const binDetail = (await api(`/api/models/${bin.id}`)).data;
      const extra = binDetail.files.find(f => !/\.stl$/i.test(f.original_name) && !f.is_archive_entry);
      assert(extra, `Drawer Bin has no extra file to remove: ${JSON.stringify(binDetail.files.map(f => f.original_name))}`);
      missingName = extra.original_name;
      fs.unlinkSync(extra.library_path);
      fs.writeFileSync(path.join(hashDir(binHash), 'files', 'by-hand.stl'), makeStl('by-hand', 2));
      fs.mkdirSync(path.join(storeDir, 'my-own-folder'), { recursive: true });
      fs.writeFileSync(path.join(storeDir, 'my-own-folder', 'dropped.stl'), makeStl('dropped', 3));
      const del = await api(`/api/models/${hook.id}?deleteDisk=false`, { method: 'DELETE' });
      assert(del.status === 200, `Removing Desk Hook from the app failed: ${del.status}`);
      const count = (await api('/api/models?limit=500')).data.models.length;

      const before = snapshotTree(storeDir);
      const report = await runLibraryCheck();
      assert(JSON.stringify(snapshotTree(storeDir)) === JSON.stringify(before), 'The check changed something in the store');
      assert(report.counts.missingFiles === 1 && report.missingFiles[0].file === missingName && report.missingFiles[0].modelId === bin.id, `Missing file not reported: ${JSON.stringify(report.missingFiles)}`);
      assert(report.counts.notInLibrary === 1 && report.notInLibrary[0].hash === hookHash && report.notInLibrary[0].name === 'Desk Hook', `Model kept on disk not reported: ${JSON.stringify(report.notInLibrary)}`);
      assert(report.strayFiles.some(f => f.path.endsWith('/files/by-hand.stl') && f.modelId === bin.id), `File added by hand not reported: ${JSON.stringify(report.strayFiles)}`);
      assert(report.unknownEntries.some(e => e.path === 'my-own-folder'), `Stranger folder not reported: ${JSON.stringify(report.unknownEntries)}`);
      assert(report.counts.modelsMissingFolder === 0 && report.counts.brokenMeta === 0, `Unexpected findings: ${JSON.stringify(report.counts)}`);
      // Nothing was imported from the files added by hand, and the missing file is still listed.
      assert((await api('/api/models?limit=500')).data.models.length === count, 'The check added or removed models');
      const after = (await api(`/api/models/${bin.id}`)).data;
      assert(after.files.some(f => f.original_name === missingName), 'The check removed the missing file from the library');
      assert(!after.files.some(f => f.original_name.endsWith('by-hand.stl')), 'The check added a file someone put in by hand');
    });

    await check('Library check: "Add back" restores a model kept on disk from meta.json, only on request and only once', async () => {
      assert((await fetch(`${base}/api/store/check/add-back`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hashes: [hookHash] }) })).status === 401, 'Anonymous add-back was not refused');
      assert((await api('/api/store/check/add-back', { method: 'POST', body: { hashes: [] } })).status === 400, 'An empty list was not refused');
      const res = await api('/api/store/check/add-back', { method: 'POST', body: { hashes: [hookHash, 'not-a-hash', binHash] } });
      assert(res.status === 200 && res.data.added.length === 1 && res.data.added[0].hash === hookHash, `Desk Hook was not added back: ${JSON.stringify(res.data)}`);
      assert(res.data.skipped.some(s => s.hash === binHash && /already/.test(s.reason)) && res.data.skipped.some(s => s.hash === 'not-a-hash'), `Wrong skips: ${JSON.stringify(res.data.skipped)}`);
      const d = (await api(`/api/models/${res.data.added[0].modelId}`)).data;
      assert(d.name === 'Desk Hook' && d.files.length === 3, `Added-back model is incomplete: ${d.name}, ${d.files && d.files.length} files`);
      const st = (await api('/api/store/check')).data;
      assert(!st.report.notInLibrary.some(n => n.hash === hookHash) && st.report.counts.notInLibrary === 0, 'The report still lists the model that was added back');
      const again = await api('/api/store/check/add-back', { method: 'POST', body: { hashes: [hookHash] } });
      assert(again.data.added.length === 0, 'A model was added twice');
    });

    await check('Library check: the interval is saved with the system settings, and 0 turns it off', async () => {
      assert((await api('/api/store/check')).data.interval_hours === 24, 'The default interval should be 24 hours');
      assert((await api('/api/settings/system', { method: 'POST', body: { store_check_interval: '0' } })).status === 200, 'Saving the interval failed');
      assert((await api('/api/store/check')).data.interval_hours === 0, 'An interval of 0 should turn the check off');
      await api('/api/settings/system', { method: 'POST', body: { store_check_interval: '12' } });
      assert((await api('/api/store/check')).data.interval_hours === 12, 'The interval was not saved');
      assert((await api('/api/settings/system')).data.store_check_interval === '12', 'The settings API does not return the interval');
    });
  } finally {
    await server.stop();
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {}
  }
}

// ─── 5. END-TO-END API, FUNCTIONAL & SECURITY TESTS ─────────────────────────

async function runE2ETests() {
  console.log('\n\x1b[1m[5/5] End-to-End API, Functional & Security Tests\x1b[0m');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-test-'));
  const tmpDataDir = path.join(tmpRoot, 'data');
  const tmpLibDir = path.join(tmpRoot, 'library');
  fs.mkdirSync(tmpDataDir, { recursive: true });
  fs.mkdirSync(tmpLibDir, { recursive: true });

  const testPort = 3498;
  const baseUrl = `http://127.0.0.1:${testPort}`;

  const serverProc = spawn(process.execPath, [path.join(ROOT_DIR, 'server/index.js')], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      PORT: String(testPort),
      DATA_DIR: tmpDataDir,
      LIBRARY_PATH: tmpLibDir,
      // GyroidVault's library scanner checks below need the library folder turned on.
      USE_LIBRARY_FOLDER: 'true',
      NODE_ENV: 'test'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let serverLogs = '';
  serverProc.stdout.on('data', d => { serverLogs += d.toString(); });
  serverProc.stderr.on('data', d => { serverLogs += d.toString(); });

  const waitReady = async () => {
    const start = Date.now();
    while (Date.now() - start < 8000) {
      try {
        const r = await fetch(`${baseUrl}/healthz`);
        if (r.ok) return;
      } catch (e) {}
      await new Promise(r => setTimeout(r, 150));
    }
    throw new Error(`Server did not start within 8s. Logs:\n${serverLogs}`);
  };

  async function apiReq(endpoint, { method = 'GET', body = null, session = null, includeCsrf = true, headers = {}, redirect = 'follow', raw = false } = {}) {
    const reqHeaders = { ...headers };
    if (body && !(body instanceof FormData)) {
      reqHeaders['Content-Type'] = 'application/json';
    }
    if (session?.cookie) {
      reqHeaders['Cookie'] = session.cookie;
    }
    if (includeCsrf && session?.csrfToken && ['POST', 'PUT', 'DELETE', 'PATCH'].includes(method)) {
      reqHeaders['X-CSRF-Token'] = session.csrfToken;
    }
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method,
      headers: reqHeaders,
      body: body && !(body instanceof FormData) ? JSON.stringify(body) : body,
      redirect
    });
    const setCookie = res.headers.get('set-cookie');
    const location = res.headers.get('location');
    let data;
    if (raw) {
      const buf = await res.arrayBuffer();
      data = Buffer.from(buf);
    } else {
      data = await res.json().catch(() => ({}));
    }
    return { status: res.status, ok: res.ok, data, setCookie, location, headers: res.headers };
  }

  try {
    await check('Server starts cleanly and /healthz returns 200 OK', async () => {
      await waitReady();
      const { status, data } = await apiReq('/healthz');
      assert(status === 200, `Expected 200, got ${status}`);
      assert(data.status === 'ok', `Expected status="ok", got ${JSON.stringify(data)}`);
    });

    const adminSession = { cookie: '', csrfToken: '' };
    const viewerSession = { cookie: '', csrfToken: '' };

    await check('First registered user becomes Admin; can log in and create a Viewer user', async () => {
      const reg1 = await apiReq('/api/auth/register', {
        method: 'POST',
        body: { username: 'admin_test', email: 'admin@test.local', password: 'Password123!' }
      });
      assert(reg1.status === 201 || reg1.status === 200, `Admin register failed (${reg1.status}): ${JSON.stringify(reg1.data)}`);
      assert(reg1.data.role === 'admin', `Expected first user role="admin", got "${reg1.data.role}"`);

      // Login as Admin to get session cookie & CSRF token
      const login1 = await apiReq('/api/auth/login', {
        method: 'POST',
        body: { username: 'admin_test', password: 'Password123!' }
      });
      assert(login1.status === 200, `Admin login failed (${login1.status}): ${JSON.stringify(login1.data)}`);
      adminSession.cookie = (login1.setCookie || '').split(';')[0];
      adminSession.csrfToken = login1.data.csrfToken;
      assert(adminSession.cookie && adminSession.csrfToken, 'Missing cookie or csrfToken for admin');

      // Enable open registration temporarily so we can register a second user
      await apiReq('/api/settings/system', {
        method: 'POST',
        session: adminSession,
        body: { open_registration: 'true' }
      });

      const reg2 = await apiReq('/api/auth/register', {
        method: 'POST',
        body: { username: 'viewer_test', email: 'viewer@test.local', password: 'Password123!' }
      });
      assert(reg2.status === 201 || reg2.status === 200, `Second user register failed (${reg2.status}): ${JSON.stringify(reg2.data)}`);

      // Set second user's role explicitly to 'viewer'
      const roleRes = await apiReq(`/api/users/${reg2.data.id}/role`, {
        method: 'PUT',
        session: adminSession,
        body: { role: 'viewer' }
      });
      assert(roleRes.status === 200, `Setting viewer role failed (${roleRes.status}): ${JSON.stringify(roleRes.data)}`);

      // Login as Viewer
      const login2 = await apiReq('/api/auth/login', {
        method: 'POST',
        body: { username: 'viewer_test', password: 'Password123!' }
      });
      assert(login2.status === 200, `Viewer login failed (${login2.status})`);
      assert(login2.data.user?.role === 'viewer', `Expected role="viewer", got "${login2.data.user?.role}"`);
      viewerSession.cookie = (login2.setCookie || '').split(';')[0];
      viewerSession.csrfToken = login2.data.csrfToken;
    });

    let createdModelId = null;

    await check('Can create a model and upload a 3D (.stl) file', async () => {
      const createRes = await apiReq('/api/models', {
        method: 'POST',
        session: adminSession,
        body: { name: 'Gridfinity 1x2 Bin', description: 'Storage bin with magnet holes' }
      });
      assert((createRes.status === 200 || createRes.status === 201) && createRes.data.id, `Model create failed (${createRes.status}): ${JSON.stringify(createRes.data)}`);
      createdModelId = createRes.data.id;

      const stlContent = 'solid test\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 10 0\nendloop\nendfacet\nendsolid test\n';
      const form = new FormData();
      form.append('files', new Blob([stlContent], { type: 'model/stl' }), 'gridfinity_bin.stl');

      const upRes = await apiReq(`/api/models/${createdModelId}/files`, {
        method: 'POST',
        session: adminSession,
        body: form
      });
      assert(upRes.status === 200 || upRes.status === 201, `File upload failed (${upRes.status}): ${JSON.stringify(upRes.data)}`);

      const listRes = await apiReq('/api/models', { session: adminSession });
      assert(listRes.status === 200, `GET /api/models failed (${listRes.status})`);
      const found = (listRes.data.models || []).find(m => m.id === createdModelId);
      assert(found, 'Created model not returned in GET /api/models');
      assert(found.file_count === 1, `Expected file_count=1, got ${found.file_count}`);
      assert(Array.isArray(found.file_types) && found.file_types.includes('stl'), `Expected file_types to include "stl", got ${JSON.stringify(found.file_types)}`);
    });

    let matrixModelId = null;

    await check('Multi-format file upload matrix (.stl, .zip archive with internal scan, .3mf, .gcode, .step, images)', async () => {
      const createRes = await apiReq('/api/models', {
        method: 'POST',
        session: adminSession,
        body: { name: 'Multi-Format Matrix Model', description: 'Testing multi-format file uploads' }
      });
      assert((createRes.status === 200 || createRes.status === 201) && createRes.data.id, 'Failed to create matrix model');
      matrixModelId = createRes.data.id;

      const AdmZip = require('adm-zip');
      const { meshTo3mf, stlToMesh } = require('../server/utils/3mf');

      const stlContent = 'solid test\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 10 0\nendloop\nendfacet\nendsolid test\n';
      const gcodeContent = '; generated by PrusaSlicer 2.7\n; filament used [mm] = 120.5\n; estimated printing time = 15m\nG28\nG1 Z10\n';
      const stepContent = 'ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION((\'STEP AP214\'),\'1\');\nFILE_NAME(\'cube.step\',\'2026-10-01\',(\'Author\'),(\'Org\'),\'\',\'\',\'\');\nFILE_SCHEMA((\'AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }\'));\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n';
      const pngBuf = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

      const mesh = stlToMesh(Buffer.from(stlContent, 'utf8'));
      const threeMfBuf = meshTo3mf(mesh);

      const zip = new AdmZip();
      zip.addFile('nested_part.stl', Buffer.from(stlContent, 'utf8'));
      zip.addFile('docs/readme.txt', Buffer.from('Archive info', 'utf8'));
      const zipBuf = zip.toBuffer();

      const form = new FormData();
      form.append('files', new Blob([zipBuf], { type: 'application/zip' }), 'archive_bundle.zip');
      form.append('files', new Blob([threeMfBuf], { type: 'model/3mf' }), 'matrix_cube.3mf');
      form.append('files', new Blob([gcodeContent], { type: 'text/x-gcode' }), 'test_toolpath.gcode');
      form.append('files', new Blob([stepContent], { type: 'model/step' }), 'matrix_bracket.step');
      form.append('files', new Blob([pngBuf], { type: 'image/png' }), 'render_photo.png');

      const upRes = await apiReq(`/api/models/${matrixModelId}/files`, {
        method: 'POST',
        session: adminSession,
        body: form
      });
      assert(upRes.status === 200 || upRes.status === 201, `Multi-format file upload failed (${upRes.status}): ${JSON.stringify(upRes.data)}`);

      const getRes = await apiReq(`/api/models/${matrixModelId}`, { session: adminSession });
      assert(getRes.status === 200, `GET /api/models/${matrixModelId} failed (${getRes.status})`);
      const files = getRes.data.files || [];
      const types = files.map(f => f.file_type);

      assert(types.includes('zip'), 'ZIP archive file type missing from model files');
      assert(types.includes('3mf'), '3MF file type missing from model files');
      assert(types.includes('gcode'), 'Gcode file type missing from model files');
      assert(types.includes('step'), 'STEP file type missing from model files');
      assert(types.includes('image'), 'Image file type missing from model files');

      const zipInternalEntry = files.find(f => f.library_path && f.library_path.includes('::nested_part.stl'));
      assert(zipInternalEntry, 'Internal STL inside uploaded ZIP archive was not indexed');
      assert(zipInternalEntry.file_type === 'stl', `Expected internal zip file to be "stl", got ${zipInternalEntry.file_type}`);
    });

    await check('Direct slicer file upload endpoint (/api/upload-slicer)', async () => {
      const gcodeContent = '; generated by PrusaSlicer 2.7\n; filament used [mm] = 250.0\n; estimated printing time = 30m\nG28\nG1 Z15\n';
      const form = new FormData();
      form.append('file', new Blob([gcodeContent], { type: 'text/x-gcode' }), 'slicer_direct_print.gcode');

      const slicerRes = await apiReq('/api/upload-slicer', {
        method: 'POST',
        session: adminSession,
        body: form
      });
      assert(slicerRes.status === 201, `Slicer upload failed (${slicerRes.status}): ${JSON.stringify(slicerRes.data)}`);
      assert(slicerRes.data.model_id, 'Slicer upload response missing model_id');

      const getRes = await apiReq(`/api/models/${slicerRes.data.model_id}`, { session: adminSession });
      assert(getRes.status === 200, 'Failed to fetch model created by slicer upload');
      assert(getRes.data.files && getRes.data.files.length >= 1, 'No files associated with slicer model');
      assert(getRes.data.files[0].file_type === 'gcode', `Expected slicer file type "gcode", got ${getRes.data.files[0].file_type}`);
    });

    let categoryId = null;
    let projectId = null;

    await check('Can assign Category, Tags, and Collection to a model (single & bulk)', async () => {
      const catRes = await apiReq('/api/categories', {
        method: 'POST',
        session: adminSession,
        body: { name: 'Workshop Organization', color: '#10b981' }
      });
      assert((catRes.status === 200 || catRes.status === 201) && catRes.data.id, `Category create failed: ${JSON.stringify(catRes.data)}`);
      categoryId = catRes.data.id;

      const bulkCatRes = await apiReq('/api/models/bulk-update', {
        method: 'POST',
        session: adminSession,
        body: { ids: [createdModelId], category_id: categoryId, add_tags: ['NEW:gridfinity', 'NEW:modular'] }
      });
      assert(bulkCatRes.status === 200, `Bulk update category/tags failed: ${JSON.stringify(bulkCatRes.data)}`);

      const projRes = await apiReq('/api/projects', {
        method: 'POST',
        session: adminSession,
        body: { name: 'Desk Setup', description: 'Desk organization parts', visibility: 'public' }
      });
      assert((projRes.status === 200 || projRes.status === 201) && projRes.data.id, `Collection create failed: ${JSON.stringify(projRes.data)}`);
      projectId = projRes.data.id;

      const syncProjRes = await apiReq(`/api/models/${createdModelId}/projects`, {
        method: 'PUT',
        session: adminSession,
        body: { project_ids: [projectId] }
      });
      assert(syncProjRes.status === 200, `Sync model collections failed: ${JSON.stringify(syncProjRes.data)}`);

      const detailRes = await apiReq(`/api/models/${createdModelId}`, { session: adminSession });
      assert(detailRes.status === 200, 'GET /api/models/:id failed');
      assert(detailRes.data.category_id === categoryId, `Expected category_id=${categoryId}, got ${detailRes.data.category_id}`);
      assert(detailRes.data.tags.some(t => t.name === 'gridfinity'), `Expected tag "gridfinity" on model, got ${JSON.stringify(detailRes.data.tags)}`);
      assert(detailRes.data.projects.some(p => p.id === projectId), `Expected project ${projectId} on model`);
    });

    await check('Search finds models by Name, Tag, Category, and Collection (Issue #73 guard)', async () => {
      for (const query of ['1x2 Bin', 'magnet holes', 'modular', 'Workshop Organization', 'Desk Setup']) {
        const res = await apiReq(`/api/models?search=${encodeURIComponent(query)}`, { session: adminSession });
        assert(res.status === 200, `Search for "${query}" failed with status ${res.status}`);
        const found = (res.data.models || []).some(m => m.id === createdModelId);
        assert(found, `Expected search for "${query}" to return model ${createdModelId}, got ${JSON.stringify(res.data.models?.map(m => m.name))}`);
      }
      const emptyRes = await apiReq('/api/models?search=nonexistent_xyz_999', { session: adminSession });
      assert(emptyRes.status === 200 && (emptyRes.data.models || []).length === 0, 'Expected 0 results for nonexistent search query');
    });

    await check('Can edit a Collection (name, description, visibility)', async () => {
      const editRes = await apiReq(`/api/projects/${projectId}`, {
        method: 'PUT',
        session: adminSession,
        body: { name: 'Ultimate Desk Setup', description: 'Updated collection description', visibility: 'private' }
      });
      assert(editRes.status === 200, `Collection edit failed (${editRes.status}): ${JSON.stringify(editRes.data)}`);

      const getProj = await apiReq(`/api/projects/${projectId}`, { session: adminSession });
      assert(getProj.status === 200, `GET /api/projects/${projectId} failed`);
      assert(getProj.data.name === 'Ultimate Desk Setup', `Expected updated name, got "${getProj.data.name}"`);
      assert(getProj.data.description === 'Updated collection description', 'Expected updated description');
      assert(getProj.data.visibility === 'private', `Expected visibility="private", got "${getProj.data.visibility}"`);
    });

    await check('Security: Unauthenticated user CANNOT delete or modify models/collections (returns 401)', async () => {
      const delSingle = await apiReq(`/api/models/${createdModelId}`, { method: 'DELETE' });
      assert(delSingle.status === 401, `Unauthenticated DELETE /api/models/:id should be 401, got ${delSingle.status}`);

      const delBulk = await apiReq('/api/models/bulk-delete', { method: 'POST', body: { ids: [createdModelId] } });
      assert(delBulk.status === 401, `Unauthenticated bulk-delete should be 401, got ${delBulk.status}`);

      const updBulk = await apiReq('/api/models/bulk-update', { method: 'POST', body: { ids: [createdModelId], category_id: null } });
      assert(updBulk.status === 401, `Unauthenticated bulk-update should be 401, got ${updBulk.status}`);

      const delProj = await apiReq(`/api/projects/${projectId}`, { method: 'DELETE' });
      assert(delProj.status === 401, `Unauthenticated DELETE /api/projects/:id should be 401, got ${delProj.status}`);

      const unauthSync = await apiReq('/api/library/sync', { method: 'POST' });
      assert(unauthSync.status === 401, `Unauthenticated POST /api/library/sync should be 401, got ${unauthSync.status}`);
    });

    await check('Security: Viewer role CANNOT delete or modify models/collections (returns 403)', async () => {
      const delSingle = await apiReq(`/api/models/${createdModelId}`, { method: 'DELETE', session: viewerSession });
      assert(delSingle.status === 403, `Viewer DELETE /api/models/:id should be 403, got ${delSingle.status}`);

      const delBulk = await apiReq('/api/models/bulk-delete', { method: 'POST', session: viewerSession, body: { ids: [createdModelId] } });
      assert(delBulk.status === 403, `Viewer bulk-delete should be 403, got ${delBulk.status}`);

      const updBulk = await apiReq('/api/models/bulk-update', { method: 'POST', session: viewerSession, body: { ids: [createdModelId], category_id: null } });
      assert(updBulk.status === 403, `Viewer bulk-update should be 403, got ${updBulk.status}`);

      const browseCat = await apiReq('/api/browse/bulk-category', { method: 'POST', session: viewerSession, body: { paths: ['test'], category_id: null } });
      assert(browseCat.status === 403, `Viewer browse bulk-category should be 403, got ${browseCat.status}`);

      const viewerSync = await apiReq('/api/library/sync', { method: 'POST', session: viewerSession });
      assert(viewerSync.status === 403, `Viewer POST /api/library/sync should be 403, got ${viewerSync.status}`);
    });

    await check('Security: Admin request without CSRF token is rejected (returns 403)', async () => {
      const noCsrf = await apiReq(`/api/models/${createdModelId}`, {
        method: 'DELETE',
        session: adminSession,
        includeCsrf: false
      });
      assert(noCsrf.status === 403, `Request without CSRF token should be 403, got ${noCsrf.status}`);

      const checkStillThere = await apiReq(`/api/models/${createdModelId}`, { session: adminSession });
      assert(checkStillThere.status === 200, 'Model was unexpectedly deleted!');
    });

    await check('Settings: Toggling a General Setting does not reset Security Settings (Issue #70 guard)', async () => {
      await apiReq('/api/settings/system', {
        method: 'POST',
        session: adminSession,
        body: { private_instance: 'true' }
      });
      await apiReq('/api/settings/system', {
        method: 'POST',
        session: adminSession,
        body: { scan_zip_archives: 'false' }
      });

      const sysRes = await apiReq('/api/settings/system', { session: adminSession });
      assert(sysRes.status === 200, 'GET /api/settings/system failed');
      assert(sysRes.data.private_instance === 'true', `Expected private_instance="true", got "${sysRes.data.private_instance}"`);
      assert(sysRes.data.scan_zip_archives === 'false', `Expected scan_zip_archives="false", got "${sysRes.data.scan_zip_archives}"`);
    });

    await check('Settings: Auto-sync interval persists and reconfigures background sync (Issue #83)', async () => {
      await apiReq('/api/settings/system', {
        method: 'POST',
        session: adminSession,
        body: { auto_sync_interval: '12' }
      });

      let sysRes = await apiReq('/api/settings/system', { session: adminSession });
      assert(sysRes.status === 200, 'GET /api/settings/system failed');
      assert(sysRes.data.auto_sync_interval === '12', `Expected auto_sync_interval="12", got "${sysRes.data.auto_sync_interval}"`);

      // Test disabling auto sync (0 hours)
      await apiReq('/api/settings/system', {
        method: 'POST',
        session: adminSession,
        body: { auto_sync_interval: '0' }
      });

      sysRes = await apiReq('/api/settings/system', { session: adminSession });
      assert(sysRes.data.auto_sync_interval === '0', `Expected auto_sync_interval="0", got "${sysRes.data.auto_sync_interval}"`);

      // Reset back to 1
      await apiReq('/api/settings/system', {
        method: 'POST',
        session: adminSession,
        body: { auto_sync_interval: '1' }
      });
    });

    await check('3D Viewer Streaming, File Download & 3MF Conversion work (/api/files/:id/*)', async () => {
      const detailRes = await apiReq(`/api/models/${createdModelId}`, { session: adminSession });
      assert(detailRes.status === 200 && detailRes.data.files?.length === 1, 'Expected 1 file on model');
      const fileId = detailRes.data.files[0].id;

      const streamRes = await fetch(`${baseUrl}/api/files/${fileId}/stream`, {
        headers: { Cookie: adminSession.cookie }
      });
      assert(streamRes.status === 200, `Expected 200 from /api/files/:id/stream, got ${streamRes.status}`);
      const streamText = await streamRes.text();
      assert(streamText.includes('solid test'), 'Streamed STL content did not match uploaded STL');

      const dlRes = await fetch(`${baseUrl}/api/files/${fileId}/download`, {
        headers: { Cookie: adminSession.cookie }
      });
      assert(dlRes.status === 200, `Expected 200 from /api/files/:id/download, got ${dlRes.status}`);

      const mfRes = await fetch(`${baseUrl}/api/files/${fileId}/3mf`, {
        headers: { Cookie: adminSession.cookie }
      });
      assert(mfRes.status === 200, `Expected 200 from /api/files/:id/3mf, got ${mfRes.status}`);
      const mfBuf = Buffer.from(await mfRes.arrayBuffer());
      assert(mfBuf.length > 4 && mfBuf[0] === 0x50 && mfBuf[1] === 0x4b, 'Expected valid ZIP/3MF PK header');

      // Download All files of a model as .zip (Issue #75 guard)
      const zipAllRes = await fetch(`${baseUrl}/api/models/${createdModelId}/download`, {
        headers: { Cookie: adminSession.cookie }
      });
      assert(zipAllRes.status === 200, `Expected 200 from /api/models/:id/download (Issue #75), got ${zipAllRes.status}`);
      const zipAllBuf = Buffer.from(await zipAllRes.arrayBuffer());
      const AdmZip = require('adm-zip');
      const dlZip = new AdmZip(zipAllBuf);
      assert(dlZip.getEntries().some(e => e.entryName === 'gridfinity_bin.stl'), 'Expected gridfinity_bin.stl inside model ZIP download');
    });

    await check('Materials & Print History logging work (/api/materials & /api/models/:id/prints)', async () => {
      const matRes = await apiReq('/api/materials', {
        method: 'POST',
        session: adminSession,
        body: { name: 'PLA Matte Black' }
      });
      assert((matRes.status === 200 || matRes.status === 201) && matRes.data.id, `Material create failed: ${JSON.stringify(matRes.data)}`);

      const printRes = await apiReq(`/api/models/${createdModelId}/prints`, {
        method: 'POST',
        session: adminSession,
        body: { material_id: matRes.data.id, successful: true, notes: 'Clean first layer' }
      });
      assert(printRes.status === 200 || printRes.status === 201, `Print log failed: ${JSON.stringify(printRes.data)}`);

      const detailRes = await apiReq(`/api/models/${createdModelId}`, { session: adminSession });
      assert(detailRes.data.prints?.length === 1, `Expected 1 print record, got ${detailRes.data.prints?.length}`);

      const listRes = await apiReq('/api/models?printed=true', { session: adminSession });
      assert((listRes.data.models || []).some(m => m.id === createdModelId), 'Expected model in ?printed=true filter');
    });

    await check('Public Share Links work for unauthenticated visitors even on private instance (/api/shares)', async () => {
      const shareRes = await apiReq('/api/shares', {
        method: 'POST',
        session: adminSession,
        body: { model_id: createdModelId, expires_days: 7 }
      });
      assert((shareRes.status === 200 || shareRes.status === 201) && shareRes.data.slug, `Share create failed: ${JSON.stringify(shareRes.data)}`);
      const slug = shareRes.data.slug;

      // Unauthenticated visitor accesses share metadata
      const pubShare = await apiReq(`/api/shares/${slug}`);
      assert(pubShare.status === 200 && pubShare.data.id === createdModelId, `Unauthenticated share fetch failed (${pubShare.status})`);

      // Unauthenticated visitor streams file using share token
      const fileId = pubShare.data.files[0].id;
      const pubStream = await fetch(`${baseUrl}/api/files/${fileId}/stream?share=${slug}`);
      assert(pubStream.status === 200, `Public share file stream failed (${pubStream.status})`);

      // Invalid share token is rejected
      const badStream = await fetch(`${baseUrl}/api/files/${fileId}/stream?share=invalid_slug_123`);
      assert(badStream.status === 403, `Expected 403 for invalid share token, got ${badStream.status}`);
    });

    await check('Security: Standard User can manage own models, but CANNOT modify Admin models or view Private Collections', async () => {
      // Enable open registration temporarily to create standard user
      await apiReq('/api/settings/system', {
        method: 'POST',
        session: adminSession,
        body: { open_registration: 'true' }
      });
      const regUser = await apiReq('/api/auth/register', {
        method: 'POST',
        body: { username: 'maker_user', email: 'maker@example.com', password: 'UserPass123!' }
      });
      assert(regUser.status === 200 || regUser.status === 201, `User registration failed: ${JSON.stringify(regUser.data)}`);

      const loginUser = await apiReq('/api/auth/login', {
        method: 'POST',
        body: { username: 'maker_user', password: 'UserPass123!' }
      });
      const userSession = {
        cookie: (loginUser.setCookie || '').split(';')[0],
        csrfToken: loginUser.data.csrfToken
      };

      // Cannot delete or update Admin's model
      const delAdminModel = await apiReq(`/api/models/${createdModelId}`, { method: 'DELETE', session: userSession });
      assert(delAdminModel.status === 403, `User should get 403 deleting Admin model, got ${delAdminModel.status}`);
      const editAdminModel = await apiReq(`/api/models/${createdModelId}`, { method: 'PUT', session: userSession, body: { name: 'Hacked' } });
      assert(editAdminModel.status === 403, `User should get 403 editing Admin model, got ${editAdminModel.status}`);

      // Cannot view Admin's private collection
      const privProj = await apiReq(`/api/projects/${projectId}`, { session: userSession });
      assert(privProj.status === 403, `User should get 403 viewing Admin private collection, got ${privProj.status}`);

      // Can create, edit, and delete own model
      const ownModel = await apiReq('/api/models', { method: 'POST', session: userSession, body: { name: 'My Custom Bracket' } });
      assert((ownModel.status === 200 || ownModel.status === 201) && ownModel.data.id, 'User failed to create own model');
      const editOwn = await apiReq(`/api/models/${ownModel.data.id}`, { method: 'PUT', session: userSession, body: { name: 'My Custom Bracket v2' } });
      assert(editOwn.status === 200, 'User failed to edit own model');
      const delOwn = await apiReq(`/api/models/${ownModel.data.id}`, { method: 'DELETE', session: userSession });
      assert(delOwn.status === 200, 'User failed to delete own model');
    });

    await check('Library Scanner indexes nested folders, ZIP+cover folders (with deep ZIP scan off), and re-scans cleanly after DB delete (Issue #74 guard)', async () => {
      // 1. Nested subfolder with STL
      const nestedFolder = path.join(tmpLibDir, 'Toolbox', 'Scanned Cable Clip');
      fs.mkdirSync(nestedFolder, { recursive: true });
      const stlContent = 'solid clip\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 5 0 0\nvertex 0 5 0\nendloop\nendfacet\nendsolid clip\n';
      fs.writeFileSync(path.join(nestedFolder, 'cable_clip.stl'), stlContent, 'utf8');

      // 2. Folder with ONLY a cover image and a .zip file while scan_zip_archives is 'false'
      const zipOnlyFolder = path.join(tmpLibDir, 'Zip Only Model');
      fs.mkdirSync(zipOnlyFolder, { recursive: true });
      fs.writeFileSync(path.join(zipOnlyFolder, 'cover.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
      const AdmZip = require('adm-zip');
      const z = new AdmZip();
      z.addFile('part.stl', Buffer.from(stlContent, 'utf8'));
      z.writeZip(path.join(zipOnlyFolder, 'archive.zip'));

      const runScanAndWait = async () => {
        const startScan = await apiReq('/api/library/scan', { method: 'POST', session: adminSession });
        assert(startScan.status === 200, `Scan start failed (${startScan.status}): ${JSON.stringify(startScan.data)}`);
        for (let i = 0; i < 40; i++) {
          await new Promise(r => setTimeout(r, 100));
          const st = await apiReq('/api/library/scan/status', { session: adminSession });
          if (st.status === 200 && !st.data.isScanning) return;
        }
        throw new Error('Library scanner did not complete within 4s');
      };

      await runScanAndWait();

      const searchScanned = await apiReq('/api/models?search=Scanned%20Cable%20Clip', { session: adminSession });
      const scannedModel = (searchScanned.data.models || []).find(m => m.name === 'Scanned Cable Clip');
      assert(scannedModel, 'Scanner did not index nested "Scanned Cable Clip" folder');
      assert(scannedModel.file_count === 1, `Expected nested scanned model to have 1 file, got ${scannedModel.file_count}`);

      const searchZipModel = await apiReq('/api/models?search=Zip%20Only%20Model', { session: adminSession });
      const zipModel = (searchZipModel.data.models || []).find(m => m.name === 'Zip Only Model');
      assert(zipModel, 'Scanner did not index "Zip Only Model" folder');
      assert(zipModel.file_count === 2, `Expected Zip Only Model (cover.jpg + archive.zip with deep scan off) to have 2 files, got ${zipModel.file_count}`);
      assert(zipModel.thumbnail, 'Expected cover.jpg to be set as thumbnail on Zip Only Model');

      // 3. Delete both models from DB ONLY (deleteDisk=false) after saveDb debounce (>1.1s) and re-scan (#74 regression check)
      await new Promise(r => setTimeout(r, 1100)); // ensure saveDb() / db.export() has run
      await apiReq(`/api/models/${scannedModel.id}?deleteDisk=false`, { method: 'DELETE', session: adminSession });
      await apiReq(`/api/models/${zipModel.id}?deleteDisk=false`, { method: 'DELETE', session: adminSession });

      await runScanAndWait();

      const rescan1 = await apiReq('/api/models?search=Scanned%20Cable%20Clip', { session: adminSession });
      const rescannedModel = (rescan1.data.models || []).find(m => m.name === 'Scanned Cable Clip');
      assert(rescannedModel && rescannedModel.file_count === 1, `After DB delete + re-scan, expected file_count=1, got ${rescannedModel?.file_count} (Issue #74)`);

      const rescan2 = await apiReq('/api/models?search=Zip%20Only%20Model', { session: adminSession });
      const rescannedZip = (rescan2.data.models || []).find(m => m.name === 'Zip Only Model');
      assert(rescannedZip && rescannedZip.file_count === 2, `After DB delete + re-scan, expected Zip Only Model file_count=2, got ${rescannedZip?.file_count} (Issue #74)`);

      const browseRes = await apiReq('/api/browse', { session: adminSession });
      assert(browseRes.status === 200 && (browseRes.data.folders || []).some(f => f.name === 'Toolbox'), 'Expected "Toolbox" in /api/browse folders');

      // 4. Streaming ZIP with 64-bit ZIP64 Data Descriptor (Printables format, Issue #77 guard)
      await apiReq('/api/settings/system', {
        method: 'POST',
        session: adminSession,
        body: { scan_zip_archives: 'true' }
      });
      const zlib = require('zlib');
      const stlBuf = Buffer.from(stlContent, 'utf8');
      const rawDeflated = zlib.deflateRawSync(stlBuf);
      const crc = zlib.crc32(stlBuf);
      const fname = Buffer.from('printables_part.stl');
      const lfh = Buffer.alloc(30 + fname.length);
      lfh.writeUInt32LE(0x04034b50, 0);
      lfh.writeUInt16LE(45, 4);
      lfh.writeUInt16LE(0x0008, 6); // Bit 3: Data Descriptor
      lfh.writeUInt16LE(8, 8);
      lfh.writeUInt16LE(fname.length, 26);
      fname.copy(lfh, 30);
      const dd = Buffer.alloc(24); // 64-bit ZIP64 descriptor that triggers ADM-ZIP DESCRIPTOR_FAULTY
      dd.writeUInt32LE(0x08074b50, 0);
      dd.writeUInt32LE(crc >>> 0, 4);
      dd.writeBigUInt64LE(BigInt(rawDeflated.length), 8);
      dd.writeBigUInt64LE(BigInt(stlBuf.length), 16);
      const cdOffset = lfh.length + rawDeflated.length + dd.length;
      const cdh = Buffer.alloc(46 + fname.length);
      cdh.writeUInt32LE(0x02014b50, 0);
      cdh.writeUInt16LE(45, 4);
      cdh.writeUInt16LE(45, 6);
      cdh.writeUInt16LE(0x0008, 8);
      cdh.writeUInt16LE(8, 10);
      cdh.writeUInt32LE(crc >>> 0, 16);
      cdh.writeUInt32LE(rawDeflated.length, 20);
      cdh.writeUInt32LE(stlBuf.length, 24);
      cdh.writeUInt16LE(fname.length, 28);
      fname.copy(cdh, 46);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(1, 8);
      eocd.writeUInt16LE(1, 10);
      eocd.writeUInt32LE(cdh.length, 12);
      eocd.writeUInt32LE(cdOffset, 16);

      const printablesFolder = path.join(tmpLibDir, 'Printables Zip64 Model');
      fs.mkdirSync(printablesFolder, { recursive: true });
      fs.writeFileSync(path.join(printablesFolder, 'modular-desk-organizer-model_files.zip'), Buffer.concat([lfh, rawDeflated, dd, cdh, eocd]));

      await runScanAndWait();

      const pSearch = await apiReq('/api/models?search=Printables%20Zip64%20Model', { session: adminSession });
      const pModel = (pSearch.data.models || []).find(m => m.name === 'Printables Zip64 Model');
      assert(pModel, 'Expected Printables Zip64 Model to be indexed');
      const pDetail = await apiReq(`/api/models/${pModel.id}`, { session: adminSession });
      const zipEntryFile = (pDetail.data.files || []).find(f => f.is_archive_entry === 1 && f.filename === 'printables_part.stl');
      assert(zipEntryFile, 'Expected printables_part.stl archive entry to be indexed');

      const zStream = await fetch(`${baseUrl}/api/files/${zipEntryFile.id}/stream`, { headers: { Cookie: adminSession.cookie } });
      assert(zStream.status === 200, `Expected 200 streaming Printables ZIP64 entry (Issue #77), got ${zStream.status}`);
      const zText = await zStream.text();
      assert(zText.includes('solid clip'), 'Streamed Printables ZIP64 STL did not match original');

      // 5. Subfolders named "stl files" / "Version 1" / "Version 2" & doc-only folders + disabled ZIP scan cleanup (Issue #78 guard)
      await apiReq('/api/settings/system', {
        method: 'POST',
        session: adminSession,
        body: { scan_zip_archives: 'false' }
      });

      const standRoot = path.join(tmpLibDir, 'Blue Curved Stand');
      fs.mkdirSync(path.join(standRoot, 'Version 1', 'stl files'), { recursive: true });
      fs.mkdirSync(path.join(standRoot, 'Version 2', 'stl files'), { recursive: true });
      fs.writeFileSync(path.join(standRoot, 'Version 1', 'stl files', 'stand_v1.stl'), stlContent, 'utf8');
      fs.writeFileSync(path.join(standRoot, 'Version 2', 'readme.txt'), 'Print instructions', 'utf8');
      fs.writeFileSync(path.join(standRoot, 'Version 2', 'changelog.pdf'), '%PDF-1.4', 'utf8');
      fs.writeFileSync(path.join(standRoot, 'Version 2', 'stl files', 'stand_v2.stl'), stlContent, 'utf8');

      const docsOnlyDir = path.join(tmpLibDir, 'Random Notes Folder');
      fs.mkdirSync(docsOnlyDir, { recursive: true });
      fs.writeFileSync(path.join(docsOnlyDir, 'notes.txt'), 'Just text notes, no 3D files', 'utf8');

      await runScanAndWait();

      const allScannedRes = await apiReq('/api/models?limit=100', { session: adminSession });
      const allScannedModels = allScannedRes.data.models || [];
      const bogusSubfolderModel = allScannedModels.find(m => ['stl files', 'Version 1', 'Version 2', 'Random Notes Folder'].includes(m.name));
      assert(!bogusSubfolderModel, `Expected no standalone model named "${bogusSubfolderModel?.name}" (Issue #78)`);

      const standModel = allScannedModels.find(m => m.name === 'Blue Curved Stand');
      assert(standModel, 'Expected parent folder "Blue Curved Stand" to be indexed as a single model (Issue #78)');
      assert(standModel.file_count === 4, `Expected "Blue Curved Stand" to have all 4 files from its Version/stl subfolders, got ${standModel.file_count}`);

      const pDetailAfterDisable = await apiReq(`/api/models/${pModel.id}`, { session: adminSession });
      const remainingArchiveEntries = (pDetailAfterDisable.data.files || []).filter(f => f.is_archive_entry === 1);
      assert(remainingArchiveEntries.length === 0, `Expected 0 virtual archive entries after disabling scan_zip_archives, got ${remainingArchiveEntries.length} (Issue #78)`);
    });

    await check('Scan Method: Folder Mode (with root file grouping) vs. File Mode (companion pairing & re-scan) (Issue #5 guard)', async () => {
      const runScanAndWait = async () => {
        const startScan = await apiReq('/api/library/scan', { method: 'POST', session: adminSession });
        assert(startScan.status === 200, `Scan start failed (${startScan.status}): ${JSON.stringify(startScan.data)}`);
        for (let i = 0; i < 40; i++) {
          await new Promise(r => setTimeout(r, 100));
          const st = await apiReq('/api/library/scan/status', { session: adminSession });
          if (st.status === 200 && !st.data.isScanning) return;
        }
        throw new Error('Library scanner did not complete within 4s');
      };

      // 1. Verify default system setting is 'folder'
      const sysSettings = await apiReq('/api/settings/system', { session: adminSession });
      assert((sysSettings.data.scan_grouping_mode || 'folder') === 'folder', 'Default scan_grouping_mode should be "folder"');

      // 2. Test Folder Mode root file grouping:
      // Direct root files with matching base name (e.g. root_cube.stl + root_cube.png + root_cube.gcode)
      // must NOT be lumped into a single generic "tmp-library" or "library" model.
      const dummyStl = 'solid rootcube\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid rootcube\n';
      fs.writeFileSync(path.join(tmpLibDir, 'root_cube.stl'), dummyStl, 'utf8');
      fs.writeFileSync(path.join(tmpLibDir, 'root_cube.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47])); // dummy PNG header
      fs.writeFileSync(path.join(tmpLibDir, 'root_cube.gcode'), '; G-Code generated\nG28\nG1 Z10\n', 'utf8');

      await runScanAndWait();

      const searchRoot = await apiReq('/api/models?search=root_cube', { session: adminSession });
      const rootCubeModel = (searchRoot.data.models || []).find(m => m.name === 'root_cube');
      assert(rootCubeModel, 'Scanner did not index loose root files as "root_cube" model (Issue #5)');
      assert(rootCubeModel.file_count === 3, `Expected root_cube model to have 3 grouped files (stl, png, gcode), got ${rootCubeModel.file_count}`);
      assert(rootCubeModel.thumbnail && rootCubeModel.thumbnail.includes('root_cube.png'), `Expected root_cube thumbnail to include "root_cube.png", got "${rootCubeModel.thumbnail}"`);

      // 3. Test File Mode:
      // Subfolder "Animals" containing multiple models with companion files
      const animalsDir = path.join(tmpLibDir, 'Animals');
      fs.mkdirSync(animalsDir, { recursive: true });
      fs.writeFileSync(path.join(animalsDir, 'baby_turtle.stl'), dummyStl, 'utf8');
      fs.writeFileSync(path.join(animalsDir, 'baby_turtle.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      fs.writeFileSync(path.join(animalsDir, 'baby_turtle.gcode'), '; G-Code baby turtle\n', 'utf8');
      fs.writeFileSync(path.join(animalsDir, 'baby_turtle.pdf'), '%PDF-1.4 baby turtle', 'utf8');

      fs.writeFileSync(path.join(animalsDir, 'articulated_gecko.3mf'), 'PK\x03\x04gecko', 'utf8');
      fs.writeFileSync(path.join(animalsDir, 'articulated_gecko.webp'), Buffer.from([0x52, 0x49, 0x46, 0x46]));

      fs.writeFileSync(path.join(animalsDir, 'solitary_frog.stl'), dummyStl, 'utf8');

      // Test multi-format identical stems in File Mode (benchy.stl + benchy.3mf + benchy.step in 1 model)
      const benchyDir = path.join(tmpLibDir, 'Benchies');
      fs.mkdirSync(benchyDir, { recursive: true });
      fs.writeFileSync(path.join(benchyDir, '3d_benchy.stl'), dummyStl, 'utf8');
      fs.writeFileSync(path.join(benchyDir, '3d_benchy.3mf'), 'PK\x03\x043mf_benchy', 'utf8');
      fs.writeFileSync(path.join(benchyDir, '3d_benchy.step'), 'ISO-10303-21; benchy', 'utf8');

      // Test companion suffix & punctuation variation: Mechanical Dragon.STL + Mechanical_Dragon_preview.PNG
      const dragonDir = path.join(tmpLibDir, 'Dragons');
      fs.mkdirSync(dragonDir, { recursive: true });
      fs.writeFileSync(path.join(dragonDir, 'Mechanical Dragon.STL'), dummyStl, 'utf8');
      fs.writeFileSync(path.join(dragonDir, 'Mechanical_Dragon_preview.PNG'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));

      // Test single-item folder fallback thumbnail: SingleItem with lamp.stl + cover.jpg
      const lampDir = path.join(tmpLibDir, 'Desk Lamp');
      fs.mkdirSync(lampDir, { recursive: true });
      fs.writeFileSync(path.join(lampDir, 'lamp_base.stl'), dummyStl, 'utf8');
      fs.writeFileSync(path.join(lampDir, 'cover.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

      // Switch to File Mode
      await apiReq('/api/settings/system', {
        method: 'POST',
        session: adminSession,
        body: { scan_grouping_mode: 'file' }
      });

      await runScanAndWait();

      // Check baby_turtle model
      const turtleSearch = await apiReq('/api/models?search=baby_turtle', { session: adminSession });
      const turtleModel = (turtleSearch.data.models || []).find(m => m.name === 'baby_turtle');
      assert(turtleModel, 'File mode did not index individual model "baby_turtle"');
      assert(turtleModel.file_count === 4, `Expected baby_turtle to have 4 files (stl, png, gcode, pdf), got ${turtleModel.file_count}`);
      assert(turtleModel.thumbnail && turtleModel.thumbnail.includes('baby_turtle.png'), `Expected baby_turtle thumbnail to include baby_turtle.png, got ${turtleModel.thumbnail}`);

      // Check articulated_gecko model
      const geckoSearch = await apiReq('/api/models?search=articulated_gecko', { session: adminSession });
      const geckoModel = (geckoSearch.data.models || []).find(m => m.name === 'articulated_gecko');
      assert(geckoModel, 'File mode did not index individual model "articulated_gecko"');
      assert(geckoModel.file_count === 2, `Expected articulated_gecko to have 2 files (3mf, webp), got ${geckoModel.file_count}`);
      assert(geckoModel.thumbnail && geckoModel.thumbnail.includes('articulated_gecko.webp'), `Expected articulated_gecko thumbnail to include articulated_gecko.webp, got ${geckoModel.thumbnail}`);

      // Check solitary_frog model
      const frogSearch = await apiReq('/api/models?search=solitary_frog', { session: adminSession });
      const frogModel = (frogSearch.data.models || []).find(m => m.name === 'solitary_frog');
      assert(frogModel && frogModel.file_count === 1, 'File mode did not index solitary_frog');

      // Check multi-format benchy model (3 files under 1 model)
      const benchySearch = await apiReq('/api/models?search=3d_benchy', { session: adminSession });
      const benchyModel = (benchySearch.data.models || []).find(m => m.name === '3d_benchy');
      assert(benchyModel && benchyModel.file_count === 3, `Expected 3d_benchy to have 3 multi-format files (.stl, .3mf, .step), got ${benchyModel?.file_count}`);

      // Check companion suffix matching on Mechanical Dragon
      const dragonSearch = await apiReq('/api/models?search=Mechanical%20Dragon', { session: adminSession });
      const dragonModel = (dragonSearch.data.models || []).find(m => m.name === 'Mechanical Dragon');
      assert(dragonModel, 'Expected model "Mechanical Dragon" to be indexed in File Mode');
      assert(dragonModel.thumbnail && dragonModel.thumbnail.includes('Mechanical_Dragon_preview.PNG'), `Expected dragon thumbnail to match preview companion, got ${dragonModel.thumbnail}`);

      // Check single-item folder thumbnail fallback on Desk Lamp
      const lampSearch = await apiReq('/api/models?search=lamp_base', { session: adminSession });
      const lampModel = (lampSearch.data.models || []).find(m => m.name === 'lamp_base');
      assert(lampModel, 'Expected model "lamp_base" to be indexed in File Mode');
      assert(lampModel.thumbnail && lampModel.thumbnail.includes('cover.jpg'), `Expected lamp_base to adopt single folder cover.jpg fallback, got ${lampModel.thumbnail}`);

      // Verify Browse API (/api/browse) file-to-model linkage in File Mode
      const browseAnimals = await apiReq('/api/browse?path=Animals', { session: adminSession });
      assert(browseAnimals.status === 200, `Browse Animals failed (${browseAnimals.status})`);
      const browseFiles = browseAnimals.data.files || [];
      const browseTurtleStl = browseFiles.find(f => f.name === 'baby_turtle.stl');
      const browseGecko3mf = browseFiles.find(f => f.name === 'articulated_gecko.3mf');
      assert(browseTurtleStl && browseTurtleStl.model_id === turtleModel.id, `Browse file baby_turtle.stl should link to model_id=${turtleModel.id}, got ${browseTurtleStl?.model_id}`);
      assert(browseGecko3mf && browseGecko3mf.model_id === geckoModel.id, `Browse file articulated_gecko.3mf should link to model_id=${geckoModel.id}, got ${browseGecko3mf?.model_id}`);

      // Verify that no folder model named "Animals" was created in File Mode
      const animalsFolderSearch = await apiReq('/api/models?search=Animals', { session: adminSession });
      const animalsFolderModel = (animalsFolderSearch.data.models || []).find(m => m.name === 'Animals');
      assert(!animalsFolderModel, 'In File Mode, folder "Animals" should not be created as a model');

      // 4. Test Switching back to Folder Mode and Re-scanning
      await apiReq('/api/settings/system', {
        method: 'POST',
        session: adminSession,
        body: { scan_grouping_mode: 'folder' }
      });

      await runScanAndWait();

      // In Folder Mode, "Animals" folder must now be a single consolidated model containing all 7 files
      const animalsRes = await apiReq('/api/models?search=Animals', { session: adminSession });
      const consolidatedAnimals = (animalsRes.data.models || []).find(m => m.name === 'Animals');
      assert(consolidatedAnimals, 'After switching back to Folder Mode, "Animals" model should exist');
      assert(consolidatedAnimals.file_count === 7, `Expected consolidated "Animals" model to contain all 7 files, got ${consolidatedAnimals.file_count}`);

      // Standalone file-mode models should have been cleanly cleaned up
      const oldTurtleRes = await apiReq('/api/models?search=baby_turtle', { session: adminSession });
      const oldTurtle = (oldTurtleRes.data.models || []).find(m => m.name === 'baby_turtle');
      assert(!oldTurtle, 'After re-scanning to Folder Mode, standalone baby_turtle model should have been cleaned up');
    });

    await check('Scan Method: Physical Disk Deletion & Manual Disk Sync on File-Mode models (Issue #5 guard)', async () => {
      const runScanAndWait = async () => {
        const startScan = await apiReq('/api/library/scan', { method: 'POST', session: adminSession });
        assert(startScan.status === 200, `Scan start failed (${startScan.status}): ${JSON.stringify(startScan.data)}`);
        for (let i = 0; i < 40; i++) {
          await new Promise(r => setTimeout(r, 100));
          const st = await apiReq('/api/library/scan/status', { session: adminSession });
          if (st.status === 200 && !st.data.isScanning) return;
        }
        throw new Error('Library scanner did not complete within 4s');
      };

      // 1. Switch to File Mode and create a model with companion files for physical deletion testing
      await apiReq('/api/settings/system', {
        method: 'POST',
        session: adminSession,
        body: { scan_grouping_mode: 'file' }
      });

      const robotStl = path.join(tmpLibDir, 'robot_warrior.stl');
      const robotPng = path.join(tmpLibDir, 'robot_warrior.png');
      const robotGcode = path.join(tmpLibDir, 'robot_warrior.gcode');
      const dummyStl = 'solid robot\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid robot\n';
      fs.writeFileSync(robotStl, dummyStl, 'utf8');
      fs.writeFileSync(robotPng, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      fs.writeFileSync(robotGcode, '; robot gcode\n', 'utf8');

      await runScanAndWait();

      const searchRobot = await apiReq('/api/models?search=robot_warrior', { session: adminSession });
      const robotModel = (searchRobot.data.models || []).find(m => m.name === 'robot_warrior');
      assert(robotModel, 'Expected robot_warrior model to exist');

      // 2. Perform physical deletion (?deleteDisk=true) on file-mode model
      const delRobotRes = await apiReq(`/api/models/${robotModel.id}?deleteDisk=true`, {
        method: 'DELETE',
        session: adminSession
      });
      assert(delRobotRes.status === 200, `DELETE /api/models/:id?deleteDisk=true failed (${delRobotRes.status}): ${JSON.stringify(delRobotRes.data)}`);

      // Verify physical files are unlinked from disk without ENOTDIR error
      assert(!fs.existsSync(robotStl), 'robot_warrior.stl should be physically deleted from disk');
      assert(!fs.existsSync(robotPng), 'robot_warrior.png companion thumbnail should be physically deleted from disk');
      assert(!fs.existsSync(robotGcode), 'robot_warrior.gcode companion file should be physically deleted from disk');

      // Verify model is deleted from DB
      const afterDel = await apiReq(`/api/models/${robotModel.id}`, { session: adminSession });
      assert(afterDel.status === 404, `Expected 404 after deleting robot model, got ${afterDel.status}`);

      // 3. Test Manual Disk Sync (/api/library/sync) on deleted physical file
      const ghostStl = path.join(tmpLibDir, 'ghost_component.stl');
      fs.writeFileSync(ghostStl, dummyStl, 'utf8');

      await runScanAndWait();

      const searchGhost = await apiReq('/api/models?search=ghost_component', { session: adminSession });
      const ghostModel = (searchGhost.data.models || []).find(m => m.name === 'ghost_component');
      assert(ghostModel, 'Expected ghost_component to be indexed');

      // Delete physical file directly from filesystem (simulating manual NAS file deletion)
      fs.unlinkSync(ghostStl);
      assert(!fs.existsSync(ghostStl), 'ghost_component.stl should be gone from disk');

      // Trigger disk sync endpoint
      const syncRes = await apiReq('/api/library/sync', {
        method: 'POST',
        session: adminSession
      });
      assert(syncRes.status === 200, `POST /api/library/sync failed (${syncRes.status}): ${JSON.stringify(syncRes.data)}`);

      // Verify ghost_component was pruned from database
      const afterSync = await apiReq('/api/models?search=ghost_component', { session: adminSession });
      const remainingGhost = (afterSync.data.models || []).find(m => m.name === 'ghost_component');
      assert(!remainingGhost, 'Ghost model should have been purged by disk sync after physical file removal');

      // 4. Restore default Folder Mode
      await apiReq('/api/settings/system', {
        method: 'POST',
        session: adminSession,
        body: { scan_grouping_mode: 'folder' }
      });
    });

    await check('Library Sync empty/unreadable library guard: Refuses to purge models when disk is empty (PR #90 guard)', async () => {
      // 1. Temporarily rename library files or move them aside to simulate unmounted NAS share
      const backupDir = path.join(tmpRoot, 'lib_backup_temp');
      fs.renameSync(tmpLibDir, backupDir);
      fs.mkdirSync(tmpLibDir, { recursive: true }); // empty mount point

      try {
        const modelsBefore = await apiReq('/api/models', { session: adminSession });
        const initialCount = (modelsBefore.data.models || []).length;
        assert(initialCount > 0, 'Expected models in database before sync');

        // 2. Trigger library disk sync
        const syncRes = await apiReq('/api/library/sync', {
          method: 'POST',
          session: adminSession
        });
        assert(syncRes.status === 200, `POST /api/library/sync failed: ${syncRes.status}`);

        // 3. Verify models were NOT wiped
        const modelsAfter = await apiReq('/api/models', { session: adminSession });
        const afterCount = (modelsAfter.data.models || []).length;
        assert(afterCount === initialCount, `Expected model count to stay ${initialCount}, but got ${afterCount}`);
      } finally {
        // Restore library directory
        fs.rmSync(tmpLibDir, { recursive: true, force: true });
        fs.renameSync(backupDir, tmpLibDir);
      }
    });

    await check('Model Download All (.zip) stream & extraction verification (Issue #75 guard)', async () => {
      // 1. Authenticated Admin download
      const dlRes = await fetch(`${baseUrl}/api/models/${createdModelId}/download`, {
        headers: { Cookie: adminSession.cookie }
      });
      assert(dlRes.status === 200, `Model download failed (${dlRes.status})`);
      const dlBuffer = Buffer.from(await dlRes.arrayBuffer());
      const AdmZip = require('adm-zip');
      const zip = new AdmZip(dlBuffer);
      const entries = zip.getEntries();
      assert(entries.length > 0, 'Downloaded model zip archive was empty');
      assert(entries.some(e => e.entryName.includes('gridfinity_bin.stl')), 'ZIP did not contain uploaded STL file');

      // 2. Public share token download (unauthenticated)
      const shareRes = await apiReq('/api/shares', {
        method: 'POST',
        session: adminSession,
        body: { model_id: createdModelId, expires_days: 1 }
      });
      const slug = shareRes.data.slug;
      const pubDlRes = await fetch(`${baseUrl}/api/models/${createdModelId}/download?share=${slug}`);
      assert(pubDlRes.status === 200, `Public share ZIP download failed (${pubDlRes.status})`);

      // 3. Invalid share token or missing auth is rejected
      const unauthDl = await fetch(`${baseUrl}/api/models/${createdModelId}/download`);
      assert(unauthDl.status === 401, `Expected 401 for unauthenticated download without share, got ${unauthDl.status}`);
      const badShareDl = await fetch(`${baseUrl}/api/models/${createdModelId}/download?share=invalid_slug_xyz`);
      assert(badShareDl.status === 403, `Expected 403 for invalid share token, got ${badShareDl.status}`);
    });

    await check('Security: Path traversal and filename injection guards on uploads and slicer', async () => {
      // 1. Attempt path traversal in model files upload
      const form = new FormData();
      form.append('files', new Blob(['solid safe\nendsolid safe\n'], { type: 'model/stl' }), '../../evil_traversal.stl');
      const upRes = await apiReq(`/api/models/${createdModelId}/files`, {
        method: 'POST',
        session: adminSession,
        body: form
      });
      assert(upRes.status === 200 || upRes.status === 201, `Upload with traversal name failed (${upRes.status})`);
      
      // Verify file was never written outside library or upload directories
      assert(!fs.existsSync(path.join(tmpRoot, 'evil_traversal.stl')), 'File escaped into parent tmp directory!');
      assert(!fs.existsSync(path.join(ROOT_DIR, 'evil_traversal.stl')), 'File escaped into project root!');

      // 2. Attempt path traversal in slicer upload
      const slicerForm = new FormData();
      slicerForm.append('file', new Blob(['; gcode safe\nG28\n'], { type: 'text/x-gcode' }), '../../../slicer_evil.gcode');
      const slicerRes = await apiReq('/api/upload-slicer', {
        method: 'POST',
        session: adminSession,
        body: slicerForm
      });
      assert(slicerRes.status === 201, `Slicer upload with traversal name failed (${slicerRes.status})`);
      assert(!fs.existsSync(path.join(tmpRoot, 'slicer_evil.gcode')), 'Slicer file escaped into parent directory!');
    });

    await check('Taxonomy deletion cascade: Removing Category or Collection cleans up model associations', async () => {
      // 1. Category cascade to models
      const testCat = await apiReq('/api/categories', {
        method: 'POST',
        session: adminSession,
        body: { name: 'Temporary Category', color: '#ff0055' }
      });
      const catId = testCat.data.id;
      await apiReq(`/api/models/${createdModelId}`, {
        method: 'PUT',
        session: adminSession,
        body: { category_id: catId }
      });

      const beforeCatDel = await apiReq(`/api/models/${createdModelId}`, { session: adminSession });
      assert(beforeCatDel.data.category_id === catId, 'Category was not assigned to model');

      const delCatRes = await apiReq(`/api/categories/${catId}`, { method: 'DELETE', session: adminSession });
      assert(delCatRes.status === 200, `Category delete failed (${delCatRes.status})`);

      const afterCatDel = await apiReq(`/api/models/${createdModelId}`, { session: adminSession });
      assert(afterCatDel.status === 200 && (afterCatDel.data.category_id === null || afterCatDel.data.category_id === undefined),
        `Expected model category_id to be reset to null, got ${afterCatDel.data.category_id}`);

      // 2. Collection delete cascade to project_models
      const testProj = await apiReq('/api/projects', {
        method: 'POST',
        session: adminSession,
        body: { name: 'Temporary Collection', visibility: 'public' }
      });
      const tempProjId = testProj.data.id;
      await apiReq(`/api/models/${createdModelId}/projects`, {
        method: 'PUT',
        session: adminSession,
        body: { project_ids: [tempProjId] }
      });

      const delProjRes = await apiReq(`/api/projects/${tempProjId}`, { method: 'DELETE', session: adminSession });
      assert(delProjRes.status === 200, `Collection delete failed (${delProjRes.status})`);

      const getDelProj = await apiReq(`/api/projects/${tempProjId}`, { session: adminSession });
      assert(getDelProj.status === 404, 'Deleted collection should return 404');
    });

    await check('Auth security: Password strength enforcement and Invite Token lifecycle', async () => {
      // 1. Weak passwords rejected
      const weak1 = await apiReq('/api/auth/register', {
        method: 'POST',
        body: { username: 'weak_user1', email: 'w1@example.com', password: 'short1' }
      });
      assert(weak1.status === 400 && weak1.data.error.includes('at least 8 characters'), 'Short password should be rejected');

      const weak2 = await apiReq('/api/auth/register', {
        method: 'POST',
        body: { username: 'weak_user2', email: 'w2@example.com', password: 'onlylettersnopassword' }
      });
      assert(weak2.status === 400 && weak2.data.error.includes('both letters and numbers'), 'Letter-only password should be rejected');

      const weak3 = await apiReq('/api/auth/register', {
        method: 'POST',
        body: { username: 'weak_user3', email: 'w3@example.com', password: '1234567890123' }
      });
      assert(weak3.status === 400 && weak3.data.error.includes('both letters and numbers'), 'Digit-only password should be rejected');

      // 2. Disable open registration and verify invite token enforcement
      await apiReq('/api/settings/system', {
        method: 'POST',
        session: adminSession,
        body: { open_registration: 'false' }
      });

      const uninvited = await apiReq('/api/auth/register', {
        method: 'POST',
        body: { username: 'uninvited_user', email: 'uninvited@example.com', password: 'StrongPass123!' }
      });
      assert(uninvited.status === 403, `Expected 403 for registration without invite token, got ${uninvited.status}`);

      // 3. Admin generates invite token
      const inviteRes = await apiReq('/api/auth/invite', {
        method: 'POST',
        session: adminSession,
        body: { email: 'invited@example.com' }
      });
      assert(inviteRes.status === 200 && inviteRes.data.token, `Invite creation failed: ${JSON.stringify(inviteRes.data)}`);
      const inviteToken = inviteRes.data.token;

      // 4. Registration with mismatched email fails
      const wrongEmail = await apiReq('/api/auth/register', {
        method: 'POST',
        body: { username: 'wrong_email_user', email: 'other@example.com', password: 'StrongPass123!', invite_token: inviteToken }
      });
      assert(wrongEmail.status === 400 && wrongEmail.data.error.includes('does not match'), 'Wrong email should be rejected for invite token');

      // 5. Registration with correct invite succeeds
      const goodInvite = await apiReq('/api/auth/register', {
        method: 'POST',
        body: { username: 'invited_vip', email: 'invited@example.com', password: 'StrongPass123!', invite_token: inviteToken }
      });
      assert(goodInvite.status === 201 && goodInvite.data.id, `Invited user registration failed: ${JSON.stringify(goodInvite.data)}`);

      // 6. Token is consumed and cannot be reused
      const reuseInvite = await apiReq('/api/auth/register', {
        method: 'POST',
        body: { username: 'reused_user', email: 'invited@example.com', password: 'StrongPass123!', invite_token: inviteToken }
      });
      assert(reuseInvite.status === 400, `Reused invite token should be rejected, got ${reuseInvite.status}`);
    });

    await check('Single Sign-On (OIDC): Discovery, code exchange, JIT provisioning, group mapping, and account linking', async () => {
      const mockUsers = {
        'auth_code_admin': {
          sub: 'oidc_sub_admin_123',
          email: 'oidc_admin@company.local',
          preferred_username: 'oidc_bob',
          groups: ['gyroid_admins', 'employees']
        },
        'auth_code_link': {
          sub: 'oidc_sub_existing_456',
          email: 'admin@test.local',
          preferred_username: 'admin_test',
          groups: []
        }
      };

      const mockIdpServer = http.createServer((req, res) => {
        const u = new URL(req.url, `http://${req.headers.host}`);
        if (u.pathname === '/.well-known/openid-configuration') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            issuer: `http://${req.headers.host}`,
            authorization_endpoint: `http://${req.headers.host}/authorize`,
            token_endpoint: `http://${req.headers.host}/token`,
            userinfo_endpoint: `http://${req.headers.host}/userinfo`
          }));
        } else if (u.pathname === '/token' && req.method === 'POST') {
          let body = '';
          req.on('data', d => body += d);
          req.on('end', () => {
            const params = new URLSearchParams(body);
            const code = params.get('code');
            const user = mockUsers[code];
            if (!user) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              return res.end(JSON.stringify({ error: 'invalid_grant' }));
            }
            const idTokenPayload = {
              sub: user.sub,
              email: user.email,
              preferred_username: user.preferred_username,
              aud: 'gyroid_client_id'
            };
            const idToken = 'eyJhbGciOiJub25lIn0.' + Buffer.from(JSON.stringify(idTokenPayload)).toString('base64url') + '.';
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
              access_token: 'mock_access_' + code,
              id_token: idToken,
              token_type: 'Bearer'
            }));
          });
        } else if (u.pathname === '/userinfo') {
          const auth = req.headers['authorization'] || '';
          const code = auth.replace('Bearer mock_access_', '');
          const user = mockUsers[code];
          if (!user) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ error: 'unauthorized' }));
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(user));
        } else {
          res.writeHead(404);
          res.end();
        }
      });

      await new Promise(r => mockIdpServer.listen(0, '127.0.0.1', r));
      const idpPort = mockIdpServer.address().port;
      const idpUrl = `http://127.0.0.1:${idpPort}`;

      try {
        const saveConf = await apiReq('/api/settings/system', {
          method: 'POST',
          session: adminSession,
          body: {
            oidc_enabled: 'true',
            oidc_issuer_url: idpUrl,
            oidc_client_id: 'gyroid_client_id',
            oidc_client_secret: 'super_secret_key_123',
            oidc_button_label: 'Authentik SSO',
            oidc_admin_group: 'gyroid_admins',
            oidc_auto_create_user: 'true',
            oidc_default_role: 'uploader'
          }
        });
        assert(saveConf.status === 200, `Saving OIDC settings failed: ${JSON.stringify(saveConf.data)}`);

        const testDisc = await apiReq('/api/settings/oidc/test', {
          method: 'POST',
          session: adminSession,
          body: { issuer_url: idpUrl }
        });
        assert(testDisc.status === 200 && testDisc.data.success, `OIDC test discovery failed: ${JSON.stringify(testDisc.data)}`);
        assert(testDisc.data.endpoints.token_endpoint.includes('/token'), 'Expected token_endpoint in discovered endpoints');

        const pub = await apiReq('/api/system/public-config');
        assert(pub.data.oidc_enabled === true, 'Expected oidc_enabled=true in public config');
        assert(pub.data.oidc_button_label === 'Authentik SSO', `Expected oidc_button_label="Authentik SSO", got ${pub.data.oidc_button_label}`);
        assert(!JSON.stringify(pub.data).includes('super_secret_key_123'), 'Public config must not leak client secret');

        const loginRes = await apiReq('/api/auth/oidc/login', { redirect: 'manual' });
        assert(loginRes.status === 302, `Expected 302 redirect from /api/auth/oidc/login, got ${loginRes.status}`);
        const redirectUrl = new URL(loginRes.location);
        assert(redirectUrl.pathname === '/authorize', `Expected redirect to /authorize, got ${redirectUrl.pathname}`);
        assert(redirectUrl.searchParams.get('client_id') === 'gyroid_client_id', 'Expected client_id param');
        const stateParam = redirectUrl.searchParams.get('state');
        assert(stateParam, 'Expected state query parameter');

        const stateCookie = (loginRes.setCookie || '').match(/oidc_state=([^;]+)/)?.[1];
        assert(stateCookie, 'Expected oidc_state cookie to be set');

        const badStateRes = await apiReq(`/api/auth/oidc/callback?code=auth_code_admin&state=wrong_state`, {
          redirect: 'manual',
          headers: { 'Cookie': `oidc_state=${stateCookie}` }
        });
        assert(badStateRes.status === 302, 'Expected 302 on failed state');
        assert(badStateRes.location.includes('error=sso_failed'), `Expected error redirect on state mismatch: ${badStateRes.location}`);

        const goodCallback = await apiReq(`/api/auth/oidc/callback?code=auth_code_admin&state=${stateParam}`, {
          redirect: 'manual',
          headers: { 'Cookie': `oidc_state=${stateCookie}` }
        });
        assert(goodCallback.status === 302, `Expected 302 from callback, got ${goodCallback.status}`);
        assert(goodCallback.location.includes('sso=1'), `Expected redirect to /?sso=1, got ${goodCallback.location}`);

        const sessionCookie = (goodCallback.setCookie || '').match(/pv_token=([^;]+)/)?.[0];
        assert(sessionCookie, 'Expected pv_token session cookie in OIDC callback response');

        const meRes = await apiReq('/api/auth/me', {
          headers: { 'Cookie': sessionCookie }
        });
        assert(meRes.status === 200, `GET /api/auth/me with OIDC session failed: ${meRes.status}`);
        assert(meRes.data.username === 'oidc_bob', `Expected username "oidc_bob", got "${meRes.data.username}"`);
        assert(meRes.data.role === 'admin', `Expected mapped role "admin", got "${meRes.data.role}"`);

        const loginRes2 = await apiReq('/api/auth/oidc/login', { redirect: 'manual' });
        const redirectUrl2 = new URL(loginRes2.location);
        const stateParam2 = redirectUrl2.searchParams.get('state');
        const stateCookie2 = (loginRes2.setCookie || '').match(/oidc_state=([^;]+)/)?.[1];

        const linkCallback = await apiReq(`/api/auth/oidc/callback?code=auth_code_link&state=${stateParam2}`, {
          redirect: 'manual',
          headers: { 'Cookie': `oidc_state=${stateCookie2}` }
        });
        assert(linkCallback.status === 302 && linkCallback.location.includes('sso=1'), `Linking callback failed: ${linkCallback.location}`);
        const linkSession = (linkCallback.setCookie || '').match(/pv_token=([^;]+)/)?.[0];
        const linkedMe = await apiReq('/api/auth/me', { headers: { 'Cookie': linkSession } });
        assert(linkedMe.status === 200, 'Linked user /me failed');
        assert(linkedMe.data.email === 'admin@test.local', 'Expected linked email admin@test.local');

      } finally {
        await new Promise(r => mockIdpServer.close(r));
      }
    });

    await check('Security: Public config (/api/system/public-config) does not leak secrets', async () => {
      const pubConfRes = await apiReq('/api/system/public-config');
      assert(pubConfRes.status === 200, `/api/system/public-config returned ${pubConfRes.status}`);
      const data = pubConfRes.data;

      assert(typeof data.open_registration === 'boolean', 'Expected open_registration boolean in public config');
      assert(typeof data.require_login_to_view === 'boolean', 'Expected require_login_to_view boolean in public config');

      const jsonStr = JSON.stringify(data).toLowerCase();
      const forbiddenTokens = ['secret', 'jwt', 'token', 'password', 'smtp_pass', 'hash', 'private'];
      for (const token of forbiddenTokens) {
        assert(!jsonStr.includes(`"${token}"`), `Public config leaked sensitive property: ${token}`);
      }
    });

    await check('Maintenance Filters: "Uncategorized" & "Untagged" queries', async () => {
      // Create a test category and tag
      const catRes = await apiReq('/api/categories', { method: 'POST', session: adminSession, body: { name: 'Maint Cat', color: '#3b82f6' } });
      const tagRes = await apiReq('/api/tags', { method: 'POST', session: adminSession, body: { name: 'maint_tag' } });
      const catId = catRes.data.id;
      const tagId = tagRes.data.id;

      // Model 1: has category + tag
      const mBoth = await apiReq('/api/models', { method: 'POST', session: adminSession, body: { name: 'Maint Both', category_id: catId } });
      await apiReq(`/api/models/${mBoth.data.id}`, { method: 'PUT', session: adminSession, body: { tags: [tagId] } });

      // Model 2: has category, no tag
      const mCatOnly = await apiReq('/api/models', { method: 'POST', session: adminSession, body: { name: 'Maint CatOnly', category_id: catId } });

      // Model 3: has no category, but has tag
      const mTagOnly = await apiReq('/api/models', { method: 'POST', session: adminSession, body: { name: 'Maint TagOnly' } });
      await apiReq(`/api/models/${mTagOnly.data.id}`, { method: 'PUT', session: adminSession, body: { tags: [tagId] } });

      // Model 4: has neither category nor tag
      const mClean = await apiReq('/api/models', { method: 'POST', session: adminSession, body: { name: 'Maint Clean' } });

      // Test uncategorized filter
      const uncatRes = await apiReq('/api/models?category=uncategorized&limit=100', { session: adminSession });
      const uncatIds = uncatRes.data.models.map(m => m.id);
      assert(uncatIds.includes(mTagOnly.data.id), 'Expected mTagOnly in uncategorized');
      assert(uncatIds.includes(mClean.data.id), 'Expected mClean in uncategorized');
      assert(!uncatIds.includes(mBoth.data.id), 'Did not expect mBoth in uncategorized');
      assert(!uncatIds.includes(mCatOnly.data.id), 'Did not expect mCatOnly in uncategorized');

      // Test untagged filter
      const untagRes = await apiReq('/api/models?tag=untagged&limit=100', { session: adminSession });
      const untagIds = untagRes.data.models.map(m => m.id);
      assert(untagIds.includes(mCatOnly.data.id), 'Expected mCatOnly in untagged');
      assert(untagIds.includes(mClean.data.id), 'Expected mClean in untagged');
      assert(!untagIds.includes(mBoth.data.id), 'Did not expect mBoth in untagged');
      assert(!untagIds.includes(mTagOnly.data.id), 'Did not expect mTagOnly in untagged');

      // Combined uncategorized + untagged
      const bothFilterRes = await apiReq('/api/models?category=uncategorized&tag=untagged&limit=100', { session: adminSession });
      const bothFilterIds = bothFilterRes.data.models.map(m => m.id);
      assert(bothFilterIds.includes(mClean.data.id), 'Expected mClean in uncategorized + untagged');
      assert(!bothFilterIds.includes(mCatOnly.data.id), 'Did not expect mCatOnly in both');
      assert(!bothFilterIds.includes(mTagOnly.data.id), 'Did not expect mTagOnly in both');
      assert(!bothFilterIds.includes(mBoth.data.id), 'Did not expect mBoth in both');
    });

    await check('Typed Search Syntax (tag:, -tag:, cat:, format:)', async () => {
      // Create specific category and tags for syntax tests
      const catRes = await apiReq('/api/categories', { method: 'POST', session: adminSession, body: { name: 'SyntaxCat', color: '#10b981' } });
      const tagAlphaRes = await apiReq('/api/tags', { method: 'POST', session: adminSession, body: { name: 'syntax_alpha' } });
      const tagBetaRes = await apiReq('/api/tags', { method: 'POST', session: adminSession, body: { name: 'syntax_beta' } });

      // Model A: SyntaxCat + syntax_alpha
      const mA = await apiReq('/api/models', { method: 'POST', session: adminSession, body: { name: 'Searchable Alpha Dragon', category_id: catRes.data.id } });
      await apiReq(`/api/models/${mA.data.id}`, { method: 'PUT', session: adminSession, body: { tags: [tagAlphaRes.data.id] } });

      // Model B: SyntaxCat + syntax_beta
      const mB = await apiReq('/api/models', { method: 'POST', session: adminSession, body: { name: 'Searchable Beta Benchy', category_id: catRes.data.id } });
      await apiReq(`/api/models/${mB.data.id}`, { method: 'PUT', session: adminSession, body: { tags: [tagBetaRes.data.id] } });

      // Test tag:syntax_alpha
      const resAlpha = await apiReq('/api/models?search=' + encodeURIComponent('tag:syntax_alpha'), { session: adminSession });
      const idsAlpha = resAlpha.data.models.map(m => m.id);
      assert(idsAlpha.includes(mA.data.id), 'Expected mA in tag:syntax_alpha');
      assert(!idsAlpha.includes(mB.data.id), 'Did not expect mB in tag:syntax_alpha');

      // Test cat:SyntaxCat -tag:syntax_alpha
      const resBeta = await apiReq('/api/models?search=' + encodeURIComponent('cat:SyntaxCat -tag:syntax_alpha'), { session: adminSession });
      const idsBeta = resBeta.data.models.map(m => m.id);
      assert(idsBeta.includes(mB.data.id), 'Expected mB in cat:SyntaxCat -tag:syntax_alpha');
      assert(!idsBeta.includes(mA.data.id), 'Did not expect mA in cat:SyntaxCat -tag:syntax_alpha');

      // Test combined free text + tag
      const resCombo = await apiReq('/api/models?search=' + encodeURIComponent('tag:syntax_beta Benchy'), { session: adminSession });
      const idsCombo = resCombo.data.models.map(m => m.id);
      assert(idsCombo.includes(mB.data.id), 'Expected mB in tag:syntax_beta Benchy');
      assert(!idsCombo.includes(mA.data.id), 'Did not expect mA in tag:syntax_beta Benchy');
    });

    await check('1-Click Database & Thumbnail Backup (GET /api/system/backup)', async () => {
      // Security: Unauthenticated request must be blocked
      const unauthRes = await apiReq('/api/system/backup');
      assert(unauthRes.status === 401, `Expected 401 for unauthenticated backup, got ${unauthRes.status}`);

      // Security: Viewer request must be blocked
      const viewerRes = await apiReq('/api/system/backup', { session: viewerSession });
      assert(viewerRes.status === 403, `Expected 403 for viewer backup, got ${viewerRes.status}`);

      // Authorized Admin request returns valid ZIP
      const backupRes = await apiReq('/api/system/backup', { session: adminSession, raw: true });
      assert(backupRes.status === 200, `Expected 200 for admin backup, got ${backupRes.status}`);
      assert(backupRes.headers.get('content-type') === 'application/zip', 'Expected application/zip content type');
      const disp = backupRes.headers.get('content-disposition') || '';
      assert(disp.includes('attachment; filename="layerloft-backup-'), `Expected backup filename in Content-Disposition: ${disp}`);

      // Verify ZIP archive integrity
      const zip = new AdmZip(backupRes.data);
      const dbEntry = zip.getEntry('layerloft.db');
      assert(dbEntry !== null, 'Expected layerloft.db inside backup ZIP archive');
      assert(dbEntry.header.size > 0, 'Expected layerloft.db in backup ZIP to have non-zero size');
    });

    await check('Configurable Default Landing Page & Module Toggles (system_settings + public-config)', async () => {
      // Default state in public-config
      const initialPub = await apiReq('/api/system/public-config');
      assert(initialPub.data.default_landing_page === 'dashboard', `Expected default_landing_page="dashboard", got ${initialPub.data.default_landing_page}`);
      assert(initialPub.data.enable_categories === true, 'Expected enable_categories=true by default');
      assert(initialPub.data.enable_collections === true, 'Expected enable_collections=true by default');
      assert(initialPub.data.enable_tags === true, 'Expected enable_tags=true by default');

      // Admin toggles landing page and module toggles
      const saveRes = await apiReq('/api/settings/system', {
        method: 'POST',
        session: adminSession,
        body: {
          default_landing_page: 'models',
          enable_categories: 'false',
          enable_tags: 'false'
        }
      });
      assert(saveRes.status === 200, 'Expected 200 saving system settings');

      // Verify public-config reflects the changes immediately for unauthenticated visitors
      const updatedPub = await apiReq('/api/system/public-config');
      assert(updatedPub.data.default_landing_page === 'models', `Expected default_landing_page="models", got ${updatedPub.data.default_landing_page}`);
      assert(updatedPub.data.enable_categories === false, 'Expected enable_categories=false');
      assert(updatedPub.data.enable_tags === false, 'Expected enable_tags=false');
      assert(updatedPub.data.enable_collections === true, 'Expected enable_collections to remain true');

      // Reset back to defaults
      await apiReq('/api/settings/system', {
        method: 'POST',
        session: adminSession,
        body: {
          default_landing_page: 'dashboard',
          enable_categories: 'true',
          enable_tags: 'true'
        }
      });
    });

    await check('Authorized Admin CAN delete models (single & bulk)', async () => {
      const delRes = await apiReq(`/api/models/${createdModelId}?deleteDisk=true`, {
        method: 'DELETE',
        session: adminSession
      });
      assert(delRes.status === 200, `Admin DELETE /api/models/:id failed (${delRes.status}): ${JSON.stringify(delRes.data)}`);

      const afterGet = await apiReq(`/api/models/${createdModelId}`, { session: adminSession });
      assert(afterGet.status === 404, `Expected 404 after delete, got ${afterGet.status}`);

      const m2 = await apiReq('/api/models', { method: 'POST', session: adminSession, body: { name: 'Bulk Del 1' } });
      const m3 = await apiReq('/api/models', { method: 'POST', session: adminSession, body: { name: 'Bulk Del 2' } });
      const bulkDel = await apiReq('/api/models/bulk-delete', {
        method: 'POST',
        session: adminSession,
        body: { ids: [m2.data.id, m3.data.id], deleteDisk: true }
      });
      assert(bulkDel.status === 200, `Bulk delete failed: ${JSON.stringify(bulkDel.data)}`);
    });

    await check('Model Versions API: Order, Parent/Child Linking & Latest Version resolution (Issue #87)', async () => {
      // Create root model v1
      const rootRes = await apiReq('/api/models', {
        method: 'POST',
        session: adminSession,
        body: { name: 'Versioned Gadget v1', description: 'First release' }
      });
      assert(rootRes.status === 201, `Failed to create root model: ${JSON.stringify(rootRes.data)}`);
      const v1Id = rootRes.data.id;

      // Create v2 version
      const v2Res = await apiReq(`/api/models/${v1Id}/versions`, {
        method: 'POST',
        session: adminSession,
        body: { name: 'Versioned Gadget v2', description: 'Updated release' }
      });
      assert(v2Res.status === 201, `Failed to create version: ${JSON.stringify(v2Res.data)}`);
      const v2Id = v2Res.data.id;

      // Verify GET /api/models shows root model annotated with latest_version_id and version_count
      const listRes = await apiReq('/api/models', { session: adminSession });
      const foundRoot = listRes.data.models.find(m => m.id === v1Id);
      assert(foundRoot, 'Expected root model to appear in model list');
      assert(foundRoot.version_count === 1, `Expected version_count=1, got ${foundRoot.version_count}`);
      assert(foundRoot.latest_version_id === v2Id, `Expected latest_version_id=${v2Id}, got ${foundRoot.latest_version_id}`);

      // Verify GET /api/models/:id for v1 (older version)
      const v1Detail = await apiReq(`/api/models/${v1Id}`, { session: adminSession });
      assert(v1Detail.data.is_latest_version === false, 'Expected is_latest_version=false on older version (Issue #87)');
      assert(v1Detail.data.latest_version && v1Detail.data.latest_version.id === v2Id, 'Expected latest_version to point to v2');
      assert(v1Detail.data.versions && v1Detail.data.versions.length === 1, 'Expected 1 other version in list');
      assert(v1Detail.data.versions[0].is_latest === true, 'Expected version to be marked as latest');

      // Verify GET /api/models/:id for v2 (latest version)
      const v2Detail = await apiReq(`/api/models/${v2Id}`, { session: adminSession });
      assert(v2Detail.data.is_latest_version === true, 'Expected is_latest_version=true on latest version (Issue #87)');
      assert(v2Detail.data.latest_version === null, 'Expected latest_version=null on latest version');
      assert(v2Detail.data.versions[0].is_latest === false, 'Expected older version to not be marked as latest');
    });

    await check('Backup Restore Endpoint (POST /api/system/restore)', async () => {
      // 1. Download current backup
      const backupRes = await apiReq('/api/system/backup', { session: adminSession, raw: true });
      assert(backupRes.status === 200, 'Expected 200 on backup download');

      // 2. Unauthorized or Viewer request must be rejected (401/403)
      const unauthRestore = await apiReq('/api/system/restore', { method: 'POST' });
      assert(unauthRestore.status === 401, `Expected 401 unauthenticated, got ${unauthRestore.status}`);

      const viewerRestore = await apiReq('/api/system/restore', { method: 'POST', session: viewerSession });
      assert(viewerRestore.status === 403, `Expected 403 for viewer, got ${viewerRestore.status}`);

      // 3. Admin restore using multipart boundary
      const boundary = '----WebKitFormBoundary' + crypto.randomBytes(8).toString('hex');
      const header = Buffer.from(
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="backup"; filename="test-backup.zip"\r\n` +
        `Content-Type: application/zip\r\n\r\n`
      );
      const footer = Buffer.from(`\r\n--${boundary}--\r\n`);
      const multipartBody = Buffer.concat([header, backupRes.data, footer]);

      const restoreRes = await fetch(`http://127.0.0.1:${testPort}/api/system/restore`, {
        method: 'POST',
        headers: {
          'Cookie': adminSession.cookie,
          'x-csrf-token': adminSession.csrfToken,
          'Content-Type': `multipart/form-data; boundary=${boundary}`
        },
        body: multipartBody
      });
      const restoreData = await restoreRes.json();
      assert(restoreRes.status === 200, `Expected 200 on restore, got ${restoreRes.status}: ${JSON.stringify(restoreData)}`);
      assert(restoreData.success === true, 'Expected success=true in restore response');
    });

    await check('Native Model Context Protocol (MCP) Server: protocol negotiation, tools/list & tools/call', async () => {
      // 1. Protocol initialize negotiation
      const initRes = await apiReq('/api/mcp', {
        method: 'POST',
        body: {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { clientInfo: { name: 'test-agent', version: '1.0' } }
        }
      });
      assert(initRes.status === 200, `Expected 200 for MCP initialize, got ${initRes.status}`);
      assert(initRes.data.result.protocolVersion === '2024-11-05', 'Expected MCP protocolVersion 2024-11-05');
      assert(initRes.data.result.serverInfo.name === 'layerloft-mcp', 'Expected serverInfo.name layerloft-mcp');

      // 2. Discover MCP tools list
      const listToolsRes = await apiReq('/api/mcp', {
        method: 'POST',
        body: { jsonrpc: '2.0', id: 2, method: 'tools/list' }
      });
      assert(listToolsRes.status === 200, `Expected 200 for tools/list, got ${listToolsRes.status}`);
      const toolNames = listToolsRes.data.result.tools.map(t => t.name);
      assert(toolNames.includes('search_models'), 'Expected search_models tool in MCP');
      assert(toolNames.includes('get_model_details'), 'Expected get_model_details tool in MCP');
      assert(toolNames.includes('list_collections'), 'Expected list_collections tool in MCP');
      assert(toolNames.includes('get_slicer_link'), 'Expected get_slicer_link tool in MCP');
      assert(toolNames.includes('update_model'), 'Expected update_model tool in MCP');

      // 3. Execute tools/call: search_models
      const searchCallRes = await apiReq('/api/mcp', {
        method: 'POST',
        body: {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'search_models', arguments: { query: 'Versioned' } }
        }
      });
      assert(searchCallRes.status === 200, `Expected 200 for tools/call, got ${searchCallRes.status}`);
      const parsedContent = JSON.parse(searchCallRes.data.result.content[0].text);
      assert(parsedContent.count >= 1, 'Expected at least 1 model in MCP search results');
    });

  } finally {
    serverProc.kill();
    await new Promise(r => setTimeout(r, 300));
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {}
  }
}

(async () => {
  console.log('\x1b[1;36m═══ LayerLoft Automated Pre-Release Verification Suite ═══\x1b[0m');
  const start = Date.now();
  await runStaticAndUiChecks();
  await runMigrationTests();
  await runHashLibraryTests();
  await runStoreOnlyTests();
  await runE2ETests();
  const elapsed = ((Date.now() - start) / 1000).toFixed(2);

  console.log(`\n\x1b[1mSummary:\x1b[0m \x1b[32m${passed} passed\x1b[0m, \x1b[31m${failed} failed\x1b[0m (${elapsed}s)`);
  if (failed > 0) {
    process.exit(1);
  }
})();