// TEMPORARY (issue #175): looks at every page at Galaxy S26 size and prints what
// doesn't fit, plus a picture of each page, into the test log. Not for merging.
const zlib = require('zlib');
const { test, expect, preparePage, selectCard, modal, api, createModel, expectViewerLoaded, BASE_URL } = require('./support/test');

const PORTRAIT = { width: 384, height: 832 };
const LANDSCAPE = { width: 832, height: 384 };
test.use({ viewport: PORTRAIT, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
test.setTimeout(15 * 60 * 1000);

async function audit(page) {
  return page.evaluate(() => {
    const vw = window.innerWidth, vh = window.innerHeight;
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
        if (cs.overflowX !== 'visible') {
          const pr = p.getBoundingClientRect();
          if (pr.right <= vw + 1 && pr.left >= -1) return true;
        }
      }
      return false;
    };
    const out = { pageOverflowX: document.documentElement.scrollWidth - vw, wide: [], scrollers: [], small: [], cut: [] };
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
      if (r.width < 32 || r.height < 32) out.small.push(`${desc(el)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    // Dialog bigger than the screen, or off it
    const m = document.querySelector('#modal-overlay.active #modal');
    if (m) {
      const r = m.getBoundingClientRect();
      out.modal = `${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)} (screen ${vw}x${vh})`;
    }
    out.small = [...new Set(out.small)];
    return out;
  });
}

let seq = 0;
async function shot(page, name, { full = true } = {}) {
  await page.waitForTimeout(600);
  const result = await audit(page);
  seq += 1;
  const label = `${String(seq).padStart(2, '0')}-${name}`;
  const size = page.viewportSize();
  let buf;
  if (full) {
    const h = await page.evaluate(() => Math.min(document.documentElement.scrollHeight, 4000));
    buf = await page.screenshot({ type: 'jpeg', quality: 55, scale: 'css', fullPage: h <= 4000, clip: h > 4000 ? { x: 0, y: 0, width: size.width, height: 4000 } : undefined });
  } else {
    buf = await page.screenshot({ type: 'jpeg', quality: 55, scale: 'css' });
  }
  console.log(`@@AUDIT ${label} ${JSON.stringify(result)}`);
  const b64 = buf.toString('base64');
  for (let i = 0; i < b64.length; i += 6000) console.log(`@@IMG ${label} ${b64.slice(i, i + 6000)}`);
  console.log(`@@END ${label}`);
}

async function settle(page) {
  await expect(page.locator('.skeleton')).toHaveCount(0, { timeout: 15000 }).catch(() => {});
}

async function closeModal(page) {
  await page.evaluate(() => App.closeModal && App.closeModal());
  await page.waitForTimeout(300);
}

test('phone audit, portrait and landscape', async ({ page }) => {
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

  for (const orientation of ['portrait', 'landscape']) {
    await page.setViewportSize(orientation === 'portrait' ? PORTRAIT : LANDSCAPE);
    const p = orientation === 'portrait' ? '' : 'land-';
    await page.goto('/#/dashboard'); await settle(page); await shot(page, p + 'dashboard');
    await page.locator('.mobile-menu-btn').click(); await shot(page, p + 'sidebar-open', { full: false });
    await page.evaluate(() => App.toggleMobileSidebar(false));
    await page.goto('/#/models'); await settle(page);
    await page.evaluate(() => App.setViewMode('grid')); await page.goto('/#/models'); await settle(page); await shot(page, p + 'models-grid');
    if (orientation === 'landscape') {
      await page.goto(`/#/models/${a}`); await settle(page); await shot(page, p + 'model-page');
      await page.evaluate(() => App.showCreateModel()); await shot(page, p + 'new-model-dialog', { full: false }); await closeModal(page);
      await page.goto('/#/settings?tab=categories'); await settle(page); await shot(page, p + 'settings-categories');
      continue;
    }
    await selectCard(page.locator('#models-grid .model-card').first()); await shot(page, 'models-grid-selected', { full: false });
    await page.goto('/#/dashboard'); await page.goto('/#/models'); await settle(page);
    await page.locator('#view-mode-list').click(); await shot(page, 'models-list');
    await page.locator('#view-mode-folders').click(); await settle(page); await shot(page, 'folders');
    await page.locator('#browse-content .model-card[data-path]').first().click().catch(() => {}); await settle(page); await shot(page, 'folders-inside');
    await page.evaluate(() => App.setViewMode('grid'));
    await page.locator('#topbar-search-input').fill('Phone'); await page.waitForTimeout(800); await shot(page, 'search', { full: false });
    await page.locator('#topbar-search-input').fill('');
    await page.goto(`/#/models/${a}`); await settle(page); await page.waitForTimeout(1500); await shot(page, 'model-page');
    await page.evaluate(id => App.showEditModel(id), a); await page.waitForTimeout(800); await shot(page, 'edit-model-dialog', { full: false });
    await page.locator('#modal').evaluate(el => el.scrollTo(0, el.scrollHeight)).catch(() => {}); await shot(page, 'edit-model-dialog-bottom', { full: false });
    await closeModal(page);
    await page.evaluate(id => App.showShareModal(id), a); await shot(page, 'share-dialog', { full: false }); await closeModal(page);
    await page.evaluate(id => App.showLogPrint(id), a); await page.waitForTimeout(500); await shot(page, 'log-print-dialog', { full: false }); await closeModal(page);
    await page.evaluate(id => App.showUploadFiles(id), a); await shot(page, 'upload-files-dialog', { full: false }); await closeModal(page);
    await page.evaluate(() => App.showCreateModel()); await page.waitForTimeout(500); await shot(page, 'new-model-dialog', { full: false }); await closeModal(page);
    await page.goto('/#/collections'); await settle(page); await shot(page, 'collections');
    await page.evaluate(() => App.showCreateProject()); await shot(page, 'new-collection-dialog', { full: false }); await closeModal(page);
    await page.goto(`/#/projects/${col.body.id}`); await settle(page); await shot(page, 'collection-page');
    await page.evaluate(id => App.openAddModelsToCollectionModal(id), col.body.id); await page.waitForTimeout(600); await shot(page, 'add-models-dialog', { full: false }); await closeModal(page);
    await page.goto('/#/profile'); await settle(page); await shot(page, 'profile');
    for (const tab of ['appearance', 'api']) {
      await page.locator(`.tab-btn[data-tab="${tab}"]`).click().catch(() => {}); await shot(page, `profile-${tab}`);
    }
    for (const tab of ['categories', 'tags', 'materials', 'ui', 'printers', 'ai', 'modelSites', 'mcp', 'smtp', 'system', 'backup', 'maintenance', 'users', 'security', 'about']) {
      await page.goto(`/#/settings?tab=${tab}`); await settle(page); await page.waitForTimeout(400); await shot(page, `settings-${tab}`);
    }
    await page.goto('/#/settings?tab=users'); await settle(page);
    await page.evaluate(() => App.openInviteForm()); await shot(page, 'invite-dialog', { full: false }); await closeModal(page);
    await page.evaluate(() => App.openRoleForm && App.openRoleForm()).catch(() => {}); await page.waitForTimeout(400); await shot(page, 'role-dialog', { full: false }); await closeModal(page);
    await page.goto('/#/settings?tab=printers'); await settle(page);
    await page.evaluate(() => App.openPrinterForm()); await page.waitForTimeout(600); await shot(page, 'printer-form');
    await closeModal(page);
    await page.goto('/#/settings?tab=categories'); await settle(page);
    await page.locator('#settings-content button', { hasText: 'Edit' }).first().click().catch(() => {}); await page.waitForTimeout(500); await shot(page, 'category-edit', { full: false }); await closeModal(page);
    await page.evaluate(() => App.openWhatsNew && App.openWhatsNew()).catch(() => {}); await page.waitForTimeout(600); await shot(page, 'whats-new', { full: false }); await closeModal(page);
  }

  // A guest: login and register.
  const ctx = await page.context().browser().newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] }, viewport: PORTRAIT, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const guest = await preparePage(await ctx.newPage());
  await guest.goto('/#/dashboard'); await settle(guest); await shot(guest, 'guest-dashboard');
  await guest.evaluate(() => App.showLogin()); await shot(guest, 'login-dialog', { full: false });
  await guest.evaluate(() => App.showRegister()); await shot(guest, 'register-dialog', { full: false });
  await guest.evaluate(() => App.showForgotPassword()); await shot(guest, 'forgot-dialog', { full: false });
  await ctx.close();
});
