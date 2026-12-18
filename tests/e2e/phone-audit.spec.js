// TEMPORARY (issue #175): looks at every page at Galaxy S26 size and prints what
// doesn't fit, plus a picture of each page, into the test log. Not for merging.
const zlib = require('zlib');
const { test, expect, preparePage, selectCard, modal, api, createModel, expectViewerLoaded, BASE_URL } = require('./support/test');

const PORTRAIT = { width: 360, height: 780 };
const LANDSCAPE = { width: 780, height: 360 };
test.use({ viewport: PORTRAIT, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
test.setTimeout(15 * 60 * 1000);

async function audit(page) {
  const size = page.viewportSize();
  return page.evaluate(({ vw, vh }) => {
    const desc = el => {
      let s = el.tagName.toLowerCase();
      if (el.id) s += '#' + el.id;
      const c = [...el.classList].slice(0, 3).join('.');
      if (c) s += '.' + c;
      const t = (el.getAttribute('title') || el.getAttribute('aria-label') || el.placeholder || el.innerText || el.value || '').trim().replace(/\s+/g, ' ').slice(0, 40);
      return t ? `${s} "${t}"` : s;
    };
    const visible = el => {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return false;
      const cs = getComputedStyle(el);
      return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.05;
    };
    const clipped = el => {
      for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
        const cs = getComputedStyle(p);
        if (cs.overflowX === 'auto' || cs.overflowX === 'scroll') return true;
        if (cs.position === 'fixed') return false;
      }
      return false;
    };
    const out = { innerWidth: window.innerWidth, zoom: window.visualViewport ? window.visualViewport.scale : null, docWidth: document.documentElement.scrollWidth, wide: [], scrollers: [], small: [], cut: [] };
    const wide = new Set();
    for (const el of document.querySelectorAll('body *')) {
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.right <= 0) continue; // off-canvas on purpose (closed sidebar)
      if ((r.right > vw + 1 || r.left < -1) && !clipped(el)) wide.add(el);
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 2 && el.tagName !== 'TEXTAREA') {
        out.scrollers.push(`${desc(el)} shows ${el.clientWidth}px of ${el.scrollWidth}px`);
      }
      if (cs.overflow === 'hidden' && el.scrollWidth > el.clientWidth + 2 && cs.textOverflow !== 'ellipsis'
        && [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) {
        out.cut.push(`${desc(el)} ${el.clientWidth}/${el.scrollWidth}px`);
      }
    }
    for (const el of wide) {
      if (wide.has(el.parentElement)) continue;
      const r = el.getBoundingClientRect();
      out.wide.push(`${desc(el)} x ${Math.round(r.left)} to ${Math.round(r.right)}`);
    }
    const tappable = 'button, a[href], input:not([type=hidden]), select, textarea, [onclick], [role=button], summary';
    for (const el of document.querySelectorAll(tappable)) {
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.right <= 0 || r.bottom <= 0) continue;
      if (el.closest('label') && /checkbox|radio/.test(el.type || '')) continue;
      if (r.width < 24 || r.height < 24) out.small.push(`${desc(el)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    // Dialog bigger than the screen, or off it
    const m = document.querySelector('#modal-overlay.active #modal');
    if (m) {
      const r = m.getBoundingClientRect();
      out.modal = `${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)} (screen ${vw}x${vh})`;
    }
    out.small = [...new Set(out.small)];
    return out;
  }, { vw: size.width, vh: size.height });
}

let seq = 0;
async function shot(page, name, { full = true } = {}) {
  try {
    await page.waitForTimeout(600);
    const result = await audit(page);
    seq += 1;
    const label = `${String(seq).padStart(2, '0')}-${name}`;
    console.log(`@@AUDIT ${label} ${JSON.stringify(result)}`);
    const size = page.viewportSize();
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    const slices = full ? Math.min(4, Math.ceil(height / (size.height * 0.9))) : 1;
    for (let i = 0; i < slices; i++) {
      if (full) await page.evaluate(y => window.scrollTo(0, y), Math.round(i * size.height * 0.9));
      await page.waitForTimeout(150);
      const buf = await page.screenshot({ type: 'jpeg', quality: 55, scale: 'css' });
      const b64 = buf.toString('base64');
      const id = slices > 1 ? `${label}-${i + 1}` : label;
      for (let j = 0; j < b64.length; j += 6000) console.log(`@@IMG ${id} ${b64.slice(j, j + 6000)}`);
    }
    if (full) await page.evaluate(() => window.scrollTo(0, 0));
  } catch (e) {
    console.log(`@@FAIL ${name} ${e.message.split('\n')[0]}`);
  }
}

/** Runs one step; a step that fails is logged and the check goes on. */
async function step(name, fn) {
  try { await fn(); } catch (e) { console.log(`@@FAIL ${name} ${e.message.split('\n')[0]}`); }
}

async function settle(page) {
  await expect(page.locator('.skeleton')).toHaveCount(0, { timeout: 15000 }).catch(() => {});
}

async function closeModal(page) {
  await page.evaluate(() => App.closeModal && App.closeModal());
  await page.waitForTimeout(300);
}

test('phone audit, portrait and landscape', async ({ page: firstPage }) => {
  let page = firstPage;
  // Some content to look at.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/#/dashboard');
  const a = await createModel(page, { name: 'Phone Audit Benchy With A Fairly Long Name For Testing', files: ['cube.stl'], variant: 'pa-a', customFields: { Designer: 'Someone', Nozzle: '0.4 mm' }, newTags: ['phone-audit', 'calibration'] });
  await expectViewerLoaded(page, a);
  const b = await createModel(page, { name: 'Phone Audit Cube', files: ['cube.3mf'], variant: 'pa-b' });
  await createModel(page, { name: 'Phone Audit OBJ', files: ['cube.obj', 'cube.mtl'], variant: 'pa-c' });
  const col = await api(page, 'POST', '/api/projects', { name: 'Phone Audit Collection', description: 'Things to print on a phone check', visibility: 'private' });
  await api(page, 'POST', `/api/projects/${col.body.id}/models`, { model_id: a });
  await api(page, 'POST', `/api/projects/${col.body.id}/models`, { model_id: b });
  await api(page, 'POST', '/api/settings/system', { enable_printers: 'true', printers: JSON.stringify([{ id: 'pa1', name: 'Snapmaker U1', bed_width: 270, bed_depth: 270, bed_height: 270 }]) });

  page.setDefaultTimeout(8000);
  const S = step;
  const mainPage = page;
  for (const orientation of ['portrait', 'landscape']) {
    if (orientation === 'landscape') {
      const lctx = await mainPage.context().browser().newContext({ baseURL: BASE_URL, storageState: await mainPage.context().storageState(), viewport: LANDSCAPE, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
      page = await preparePage(await lctx.newPage());
      page.setDefaultTimeout(8000);
    } else {
      await page.setViewportSize(PORTRAIT);
    }
    const p = orientation === 'portrait' ? '' : 'land-';
    await S('dashboard', async () => { await page.goto('/#/dashboard'); await settle(page); await shot(page, p + 'dashboard'); });
    await S('sidebar', async () => { await page.locator('.mobile-menu-btn').click(); await shot(page, p + 'sidebar-open', { full: false }); await page.evaluate(() => App.toggleMobileSidebar(false)); });
    await S('grid', async () => { await page.evaluate(() => App.setViewMode('grid')); await page.goto('/#/models'); await settle(page); await shot(page, p + 'models-grid'); });
    if (orientation === 'landscape') {
      await S('land model', async () => { await page.goto(`/#/models/${a}`); await settle(page); await page.waitForTimeout(2000); await shot(page, p + 'model-page'); });
      await S('land models list', async () => { await page.goto('/#/models'); await settle(page); await page.locator('#view-mode-folders').click(); await settle(page); await shot(page, p + 'folders'); await page.evaluate(() => App.setViewMode('grid')); });
      await S('land toast', async () => { await page.goto('/#/dashboard'); await page.evaluate(() => App.toast('A message that says something happened, a little long', 'success')); await page.waitForTimeout(300); await shot(page, p + 'toast', { full: false }); });
      await S('land new', async () => { await page.evaluate(() => App.showCreateModel()); await page.waitForTimeout(500); await shot(page, p + 'new-model-dialog', { full: false }); await closeModal(page); });
      await S('land settings', async () => { await page.goto('/#/settings?tab=categories'); await settle(page); await shot(page, p + 'settings-categories'); });
      await S('land collections', async () => { await page.goto('/#/collections'); await settle(page); await shot(page, p + 'collections'); });
      continue;
    }
    await S('select', async () => { await page.locator('#models-grid .model-card').first().locator('.model-card-checkbox').click({ force: true }); await shot(page, 'models-grid-selected', { full: false }); await page.goto('/#/dashboard'); });
    await S('list', async () => { await page.goto('/#/models'); await settle(page); await page.locator('#view-mode-list').click(); await settle(page); await shot(page, 'models-list'); });
    await S('folders', async () => { await page.locator('#view-mode-folders').click(); await settle(page); await shot(page, 'folders'); });
    await S('folders-in', async () => { await page.locator('#browse-content .model-card[data-path]').first().click({ force: true }); await settle(page); await shot(page, 'folders-inside'); });
    await S('file popup', async () => {
      // Into a model folder, then open its 3D file.
      await page.locator('#browse-content .model-card[data-path]').first().click({ force: true }); await settle(page);
      await shot(page, 'folders-model-folder');
      await page.locator('#browse-content .model-card-name', { hasText: /\.(stl|3mf|obj)$/i }).first().click({ force: true });
      await expect(page.locator('#browse-file-viewer-container canvas')).toBeVisible({ timeout: 20000 });
      await page.waitForTimeout(1500);
      await shot(page, 'file-popup', { full: false });
      await page.locator('#modal').getByRole('button', { name: 'Full Screen' }).click({ force: true });
      await expect(page.locator('#full-preview-viewer canvas')).toBeVisible({ timeout: 20000 });
      await page.waitForTimeout(1500);
      await shot(page, 'file-popup-fullscreen', { full: false });
      const r = await page.evaluate(() => { const o = document.getElementById('preview-file-overlay'); const b = o && o.getBoundingClientRect(); return b && [b.left, b.top, b.width, b.height]; });
      console.log('@@FS overlay rect ' + JSON.stringify(r));
      await page.locator('#preview-file-overlay .modal-close').click({ force: true });
      await closeModal(page);
    });
    await S('grid back', async () => { await page.evaluate(() => App.setViewMode('grid')); });
    await S('search', async () => { await page.goto('/#/models'); await page.locator('#topbar-search-input').fill('Phone'); await page.waitForTimeout(1000); await shot(page, 'search', { full: false }); await page.locator('#topbar-search-input').fill(''); await page.waitForTimeout(1500); });
    await S('model', async () => { await page.goto(`/#/models/${a}`); await settle(page); await page.waitForTimeout(2000); await shot(page, 'model-page'); });
    await S('model tabs', async () => {
      const tabs = page.locator('.model-detail-tab-btn');
      const n = await tabs.count();
      for (let i = 1; i < n; i++) { await tabs.nth(i).click({ force: true }); await page.waitForTimeout(300); await shot(page, `model-tab-${i}`); }
    });
    await S('edit', async () => { await page.evaluate(id => App.showEditModel(id), a); await page.waitForTimeout(800); await shot(page, 'edit-model-dialog', { full: false });
      await page.locator('#modal').evaluate(el => { const sc = el.querySelector('.modal-body') || el; sc.scrollTo(0, sc.scrollHeight); }); await shot(page, 'edit-model-dialog-bottom', { full: false }); await closeModal(page); });
    for (const [n, fn] of [['share-dialog', id => App.showShareModal(id)], ['log-print-dialog', id => App.showLogPrint(id)], ['upload-files-dialog', id => App.showUploadFiles(id)], ['model-collections-dialog', id => App.openModelCollectionsModal(id)]]) {
      await S(n, async () => { await page.evaluate(fn, a); await page.waitForTimeout(600); await shot(page, n, { full: false }); await closeModal(page); });
    }
    await S('viewer full', async () => { await page.locator('.viewer-tool-btn[title*="ull"]').first().click({ force: true }); await page.waitForTimeout(800); await shot(page, 'viewer-fullscreen', { full: false }); await page.keyboard.press('Escape'); await page.goto('/#/dashboard'); });
    await S('new model', async () => { await page.evaluate(() => App.showCreateModel()); await page.waitForTimeout(600); await shot(page, 'new-model-dialog', { full: false }); await closeModal(page); });
    await S('collections', async () => { await page.goto('/#/collections'); await settle(page); await shot(page, 'collections'); });
    await S('new collection', async () => { await page.evaluate(() => App.showCreateProject()); await page.waitForTimeout(400); await shot(page, 'new-collection-dialog', { full: false }); await closeModal(page); });
    await S('collection page', async () => { await page.goto(`/#/projects/${col.body.id}`); await settle(page); await shot(page, 'collection-page'); });
    await S('add models', async () => { await page.evaluate(id => App.openAddModelsToCollectionModal(id), col.body.id); await page.waitForTimeout(700); await shot(page, 'add-models-dialog', { full: false }); await closeModal(page); });
    await S('profile', async () => { await page.goto('/#/profile'); await settle(page); await shot(page, 'profile'); });
    for (const tab of ['appearance', 'api']) {
      await S('profile ' + tab, async () => { await page.locator(`.tab-btn[data-tab="${tab}"]`).click({ force: true }); await shot(page, `profile-${tab}`); });
    }
    for (const tab of ['categories', 'tags', 'materials', 'ui', 'printers', 'ai', 'modelSites', 'mcp', 'smtp', 'system', 'backup', 'maintenance', 'users', 'security', 'about']) {
      await S('settings ' + tab, async () => { await page.goto(`/#/settings?tab=${tab}`); await settle(page); await page.waitForTimeout(500); await shot(page, `settings-${tab}`); });
    }
    await S('invite', async () => { await page.goto('/#/settings?tab=users'); await settle(page); await page.evaluate(() => App.openInviteForm()); await page.waitForTimeout(400); await shot(page, 'invite-dialog', { full: false }); await closeModal(page); });
    await S('role', async () => { await page.evaluate(() => App.openRoleForm()); await page.waitForTimeout(500); await shot(page, 'role-dialog', { full: false }); await closeModal(page); });
    await S('printer form', async () => { await page.goto('/#/settings?tab=printers'); await settle(page); await page.evaluate(() => App.openPrinterForm()); await page.waitForTimeout(700); await shot(page, 'printer-form'); await closeModal(page); });
    await S('category edit', async () => { await page.goto('/#/settings?tab=categories'); await settle(page); await page.locator('#settings-content button', { hasText: 'Edit' }).first().click({ force: true }); await page.waitForTimeout(500); await shot(page, 'category-edit', { full: false }); await closeModal(page); });
    await S('whats new', async () => { await page.evaluate(() => App.openWhatsNew()); await page.waitForTimeout(800); await shot(page, 'whats-new', { full: false }); await closeModal(page); });
    await S('toast', async () => { await page.goto('/#/dashboard'); await page.evaluate(() => App.toast('A message that says something happened, a little long', 'success')); await page.waitForTimeout(300); await shot(page, 'toast', { full: false }); });
  }

  // A guest: login and register.
  await S('guest', async () => {
    const ctx = await mainPage.context().browser().newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] }, viewport: PORTRAIT, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
    const guest = await preparePage(await ctx.newPage());
    guest.setDefaultTimeout(8000);
    await guest.goto('/#/dashboard'); await settle(guest); await shot(guest, 'guest-dashboard');
    await guest.evaluate(() => App.showLogin()); await shot(guest, 'login-dialog', { full: false });
    await guest.evaluate(() => App.showRegister()); await shot(guest, 'register-dialog', { full: false });
    await guest.evaluate(() => App.showForgotPassword()); await shot(guest, 'forgot-dialog', { full: false });
    await ctx.close();
  });
});
