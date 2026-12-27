// The `test` and `expect` every browser test uses, plus small helpers for the
// steps many tests share. Each page records browser errors, so a test can check
// that a page loaded without any.
const path = require('path');
const base = require('@playwright/test');
const { fixture } = require('./fixtures');

const PORT = Number(process.env.E2E_PORT || 3123);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const ADMIN = { username: 'admin', email: 'admin@example.test', password: 'E2eTestPass123' };
const ADMIN_STATE = path.join(__dirname, '..', '.auth', 'admin.json');

/**
 * Gets a page ready for testing: records its browser errors in page.browserErrors,
 * blocks calls to other sites and skips the welcome window. The `page` every test
 * gets is already ready; call this for pages from a context a test makes itself.
 */
async function preparePage(page) {
  const errors = [];
  // Uncaught exceptions, and console errors from LayerLoft's own pages and files.
  // Errors about other sites (the web font) are left out: the tests block them.
  page.on('pageerror', err => errors.push(`Uncaught error: ${err.message}`));
  page.on('console', msg => {
    if (msg.type() !== 'error') return;
    const where = (msg.location() && msg.location().url) || '';
    if (where && !where.startsWith(BASE_URL)) return;
    // A refused request (not logged in, or not allowed) is logged by the browser too.
    // Those answers are expected in some tests and checked there; a 404 or a 500 is not.
    if (/Failed to load resource: the server responded with a status of 40[13]\b/.test(msg.text())) return;
    errors.push(`Console error: ${msg.text()}${where ? ` (${where})` : ''}`);
  });
  // No calls to other sites: the web font is blocked, and the update check gets a
  // fixed answer instead of asking GitHub.
  await page.route(/^https?:\/\/fonts\.(googleapis|gstatic)\.com\//, route => route.abort());
  await page.route('**/api/system/updates', route => route.fulfill({
    json: { currentVersion: 'test', latestVersion: 'test', hasUpdate: false, changelog: '', url: '' }
  }));
  // Printers' websockets (Moonraker, at /websocket) get a fake that answers nothing,
  // so a test printer saved by a test running beside this one never shows as a
  // refused connection here. A test that checks a printer's status routes its own.
  await page.routeWebSocket(/\/websocket$/, ws => ws.onMessage(() => {}));
  // The welcome window opens once per browser; the tests start past it.
  await page.addInitScript(() => {
    if (!localStorage.getItem('gv_last_seen_version')) localStorage.setItem('gv_last_seen_version', '2.5.0');
  });
  // No background blur. The test browser draws without a graphics card, and the
  // blur behind a dialog (.modal-overlay) every so often freezes the page for
  // seconds just after the dialog opens: timers fire late and checks see old text
  // (issue #134). Everything else looks and works as in a normal browser.
  await page.addInitScript(() => {
    const noBlur = () => {
      const style = document.createElement('style');
      style.dataset.e2e = 'no-blur';
      style.textContent = '*,*::before,*::after{backdrop-filter:none !important;-webkit-backdrop-filter:none !important}';
      document.head.appendChild(style);
    };
    if (document.head) noBlur();
    else document.addEventListener('DOMContentLoaded', noBlur, { once: true });
  });
  page.browserErrors = errors;
  return page;
}

const test = base.test.extend({
  page: async ({ page }, use) => {
    await use(await preparePage(page));
  }
});

const { expect } = base;

/** Ticks a card's select box, which shows while the pointer is over the card. */
async function selectCard(card) {
  await card.hover();
  await card.locator('.model-card-checkbox').click();
}

/** Fails with the list of browser errors the page has shown so far, if any. */
function expectNoBrowserErrors(page) {
  expect(page.browserErrors, 'errors in the browser console').toEqual([]);
}

/** The toast messages area, for checking what LayerLoft told the user. */
function toasts(page) {
  return page.locator('#toast-container');
}

/** The open dialog (LayerLoft's own modal window). */
function modal(page) {
  return page.locator('#modal-overlay.active #modal');
}

/** Calls LayerLoft's API from the page, as the logged-in user, and returns { status, body }. */
async function api(page, method, url, body) {
  if (method === 'GET') {
    // Reads go through Playwright, with the page's login, so an expected 404 doesn't
    // show up as an error in the page's console.
    const res = await page.request.get(url);
    let json = null;
    try { json = await res.json(); } catch (e) { /* not JSON */ }
    return { status: res.status(), body: json };
  }
  return page.evaluate(async ({ method, url, body }) => {
    const headers = { 'Content-Type': 'application/json' };
    const csrf = localStorage.getItem('pv_csrf_token');
    if (csrf) headers['X-CSRF-Token'] = csrf;
    const res = await fetch(url, { method, headers, credentials: 'same-origin', body: body === undefined ? undefined : JSON.stringify(body) });
    let json = null;
    try { json = await res.json(); } catch (e) { /* not JSON */ }
    return { status: res.status, body: json };
  }, { method, url, body });
}

/**
 * Makes a model with the New Model dialog and returns its id once its page is open.
 * files are fixture names, e.g. ['cube.stl'], made in the variant given.
 */
async function createModel(page, { name, files = [], variant = '', customFields = {}, newTags = [] }) {
  if (!/#\//.test(page.url())) await page.goto('/#/dashboard');
  await page.locator('.topbar-actions').getByRole('button', { name: 'New Model' }).click();
  const dialog = modal(page);
  await expect(dialog.locator('#modal-title')).toHaveText('New Model');
  await dialog.locator('#model-name-input').fill(name);
  for (const [key, value] of Object.entries(customFields)) {
    await dialog.locator('#add-custom-field-btn').click();
    await dialog.locator('input[name="meta_keys[]"]').last().fill(key);
    await dialog.locator('input[name="meta_values[]"]').last().fill(value);
  }
  for (const tag of newTags) {
    await dialog.locator('#new-tag-input').fill(tag);
    await dialog.locator('#new-tag-input').press('Enter');
  }
  if (files.length) {
    await dialog.locator('#create-file-input').setInputFiles(files.map(f => fixture(f, /\.(mtl|bin)$/.test(f) ? '' : variant)));
    await expect(dialog.locator('#create-file-list .upload-file-item')).toHaveCount(files.length);
  }
  await dialog.locator('#model-submit-btn').click();
  // The new model's page opens once the files are uploaded. Wait for its title, not
  // only the address, which may still be the page the dialog was opened from.
  await expect(page.locator('#modal-overlay')).not.toHaveClass(/active/, { timeout: 30000 });
  await expect(page.locator('.detail-title')).toHaveText(name, { timeout: 30000 });
  await expect(page).toHaveURL(/#\/models\/\d+$/);
  return Number(page.url().match(/#\/models\/(\d+)$/)[1]);
}

/** Waits until the model page's 3D viewer has loaded its file, and checks that it shows no error. */
async function expectViewerLoaded(page, modelId) {
  const viewer = page.locator(`#stl-viewer-${modelId}`);
  await expect(viewer.locator('canvas')).toBeVisible({ timeout: 20000 });
  await page.waitForFunction(() => typeof Viewer !== 'undefined' && Viewer.activeViewers.length > 0, null, { timeout: 20000 });
  await page.evaluate(() => Promise.resolve(Viewer.activeViewers[Viewer.activeViewers.length - 1].ready));
  await expect(viewer.locator('.viewer-status')).toHaveCount(0, { timeout: 20000 });
  const size = await viewer.locator('canvas').boundingBox();
  expect(size && size.width).toBeGreaterThan(100);
  expect(size && size.height).toBeGreaterThan(100);
}

module.exports = { test, expect, preparePage, selectCard, expectNoBrowserErrors, toasts, modal, api, createModel, expectViewerLoaded, fixture, ADMIN, ADMIN_STATE, BASE_URL, PORT };
