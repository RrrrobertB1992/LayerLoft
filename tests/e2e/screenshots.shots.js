// Screenshots of every main page at phone, tablet and computer sizes (issue #64).
// They are the "before" pictures for the redesign in issue #67. This file is not a
// test and doesn't run with `npm run test:e2e`: run it with `npm run screenshots`,
// or let the Screenshots workflow run it (.github/workflows/screenshots.yml). The
// pictures go to screenshots/current/ (or the folder in SHOTS_DIR), one folder per
// size. That folder is not committed: Git ignores it.
const fs = require('fs');
const path = require('path');
const { test, expect, preparePage, modal, api, createModel, expectViewerLoaded, ADMIN_STATE, BASE_URL } = require('./support/test');

const OUT = path.resolve(process.env.SHOTS_DIR || path.join(__dirname, '..', '..', 'screenshots', 'current'));

// Phone is a Galaxy S26 (360 x 780, issue #175). Pictures are at 2x, not the
// phone's 3x, to keep the files small.
const SIZES = [
  { name: 'phone', viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  { name: 'tablet', viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  { name: 'computer', viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false }
];

test.describe.configure({ mode: 'serial' });
test.setTimeout(15 * 60 * 1000);

/** Waits until the page has finished drawing: no loading skeletons, no requests running, pictures loaded. */
async function settle(page) {
  await expect(page.locator('.main-content .skeleton')).toHaveCount(0, { timeout: 20000 });
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.evaluate(() => Promise.all([...document.images].filter(img => !img.complete).map(img => new Promise(done => { img.onload = img.onerror = done; }))));
  await page.waitForTimeout(600);
}

async function shoot(page, size, name) {
  const dir = path.join(OUT, size.name);
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`), fullPage: true, animations: 'disabled' });
}

async function open(page, hash) {
  await page.goto(`/#${hash}`);
  await settle(page);
}

let ids = {};

/**
 * Waits for the model's saved card picture. The 3D viewer saves it a few seconds
 * after it loads, so this runs while the model page is still open. A model without
 * one still gets a picture drawn on its card, so a missing one doesn't stop the shots.
 */
async function waitForPicture(page, id) {
  await expect.poll(async () => (await api(page, 'GET', `/api/models/${id}`)).body?.thumbnail || null, { timeout: 20000 })
    .not.toBeNull()
    .catch(() => console.log(`[screenshots] model ${id} has no saved picture yet`));
}

test('add sample models, categories and a collection', async ({ page }) => {
  await page.goto('/#/dashboard');
  const figures = await api(page, 'POST', '/api/categories', { name: 'Figures', color: '#8b5cf6' });
  const tools = await api(page, 'POST', '/api/categories', { name: 'Tools', color: '#22c55e' });
  const home = await api(page, 'POST', '/api/categories', { name: 'Home', color: '#f59e0b' });

  ids.cube = await createModel(page, { name: 'Calibration Cube', files: ['cube.stl'], variant: 'shot-cube', newTags: ['calibration'], customFields: { Nozzle: '0.4 mm' } });
  await expectViewerLoaded(page, ids.cube);
  await waitForPicture(page, ids.cube);
  ids.box = await createModel(page, { name: 'Parts Box', files: ['cube.3mf'], variant: 'shot-box', newTags: ['storage'] });
  await expectViewerLoaded(page, ids.box);
  await waitForPicture(page, ids.box);
  ids.knight = await createModel(page, { name: 'Chess Knight', files: ['cube.obj', 'cube.mtl'], variant: 'shot-knight', newTags: ['chess', 'figure'] });
  await expectViewerLoaded(page, ids.knight);
  await waitForPicture(page, ids.knight);
  ids.pack = await createModel(page, { name: 'Desk Organizer Pack', files: ['cube-pack.zip'], variant: 'shot-pack' });

  const cat = (res) => res.body && (res.body.id || (res.body.category && res.body.category.id));
  if (cat(tools)) await api(page, 'PUT', `/api/models/${ids.cube}`, { category_id: cat(tools) });
  if (cat(home)) await api(page, 'PUT', `/api/models/${ids.box}`, { category_id: cat(home) });
  if (cat(figures)) await api(page, 'PUT', `/api/models/${ids.knight}`, { category_id: cat(figures) });

  const collection = await api(page, 'POST', '/api/projects', { name: 'Desk Setup', description: 'Things for the desk', visibility: 'public' });
  ids.collection = collection.body && (collection.body.id || (collection.body.project && collection.body.project.id));
  if (ids.collection) {
    await api(page, 'POST', `/api/projects/${ids.collection}/models/bulk`, { model_ids: [ids.cube, ids.box, ids.pack] });
  }
});

for (const size of SIZES) {
  test(`pages at ${size.name} size`, async ({ browser }) => {
    const { name, ...options } = size;
    const context = await browser.newContext({ ...options, baseURL: BASE_URL, storageState: ADMIN_STATE });
    const page = await preparePage(await context.newPage());

    await open(page, '/dashboard');
    await shoot(page, size, '01-dashboard');

    await page.evaluate(() => { localStorage.setItem('layerloft_library_view', 'grid'); localStorage.setItem('gv_view_mode', 'grid'); });
    await open(page, '/models');
    await shoot(page, size, '02-models-grid');

    await page.evaluate(() => localStorage.setItem('gv_view_mode', 'list'));
    await open(page, '/models');
    await shoot(page, size, '03-models-list');

    await page.evaluate(() => { localStorage.setItem('gv_view_mode', 'grid'); localStorage.setItem('layerloft_library_view', 'folder'); });
    await open(page, '/models');
    await shoot(page, size, '04-folders');
    await page.evaluate(() => localStorage.setItem('layerloft_library_view', 'grid'));

    await page.goto(`/#/models/${ids.cube}`);
    await expectViewerLoaded(page, ids.cube);
    await settle(page);
    await shoot(page, size, '05-model-page');

    await open(page, '/collections');
    await shoot(page, size, '06-collections');

    if (ids.collection) {
      await open(page, `/collections/${ids.collection}`);
      await shoot(page, size, '07-collection');
    }

    for (const [n, tab] of [['08', 'categories'], ['09', 'ui'], ['10', 'printers'], ['11', 'users'], ['12', 'system']]) {
      await open(page, `/settings?tab=${tab}`);
      await shoot(page, size, `${n}-settings-${tab}`);
    }

    await open(page, '/profile');
    await shoot(page, size, '13-profile');

    await open(page, '/dashboard');
    await page.locator('.topbar-actions').getByRole('button', { name: 'New Model' }).click();
    await expect(modal(page).locator('#modal-title')).toHaveText('New Model');
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(OUT, size.name, '14-new-model-dialog.png'), animations: 'disabled' });
    await page.keyboard.press('Escape');

    if (size.name !== 'computer') {
      await open(page, '/dashboard');
      await page.evaluate(() => App.toggleMobileSidebar(true));
      await page.waitForTimeout(500);
      await page.screenshot({ path: path.join(OUT, size.name, '15-menu-open.png'), animations: 'disabled' });
    }
    await context.close();

    // Someone who isn't logged in: the guest view and the Login window.
    const guest = await browser.newContext({ ...options, baseURL: BASE_URL, storageState: { cookies: [], origins: [] } });
    const guestPage = await preparePage(await guest.newPage());
    await open(guestPage, '/dashboard');
    await shoot(guestPage, size, '16-guest-dashboard');
    await guestPage.evaluate(() => App.showLogin());
    await expect(modal(guestPage).locator('#modal-title')).toHaveText('Login');
    await guestPage.waitForTimeout(400);
    await guestPage.screenshot({ path: path.join(OUT, size.name, '17-login.png'), animations: 'disabled' });
    await guest.close();
  });
}
