// Adding models, their cards and pictures, the 3D viewer, tags, categories,
// custom fields and search.
const { test, expect, expectNoBrowserErrors, toasts, modal, createModel, expectViewerLoaded, api, preparePage, BASE_URL } = require('./support/test');

/** Waits for a model card's picture (from the server or drawn in the browser) to load. */
async function expectCardPicture(page, modelId, timeout = 20000) {
  const card = page.locator(`#models-grid .model-card[data-model-id="${modelId}"]`);
  await expect(card).toBeVisible();
  const img = card.locator('.model-card-thumb img');
  await expect(img).toHaveCount(1, { timeout });
  await expect.poll(() => img.evaluate(el => el.complete && el.naturalWidth), { timeout }).toBeGreaterThan(0);
}

test('upload an STL with a tag and a custom field, see it in the viewer and as a card', async ({ page }) => {
  await page.goto('/#/dashboard');
  const id = await createModel(page, {
    name: 'E2E Cube STL',
    files: ['cube.stl'],
    variant: 'library',
    customFields: { Nozzle: '0.4 mm' },
    newTags: ['e2e-tag']
  });
  await expect(toasts(page)).toContainText('Model created with 1 file');
  await expectViewerLoaded(page, id);
  await expect(page.locator('.custom-field-badge')).toHaveText('Nozzle: 0.4 mm');
  await expect(page.locator('.badge-tag')).toHaveText('e2e-tag');

  await page.goto('/#/models');
  await expectCardPicture(page, id);
  await expect(page.locator(`.model-card[data-model-id="${id}"] .model-card-name`)).toHaveText('E2E Cube STL');
  expectNoBrowserErrors(page);
});

test('3MF, OBJ with its MTL, and ZIP models open in the 3D viewer and get card pictures', async ({ page }) => {
  await page.goto('/#/dashboard');
  const ids = {};
  ids['3mf'] = await createModel(page, { name: 'E2E Cube 3MF', files: ['cube.3mf'], variant: 'viewer' });
  await expectViewerLoaded(page, ids['3mf']);

  ids.obj = await createModel(page, { name: 'E2E Cube OBJ', files: ['cube.obj', 'cube.mtl'], variant: 'viewer' });
  await expectViewerLoaded(page, ids.obj);
  await expect(page.getByText('cube.mtl').first()).toBeVisible();

  ids.zip = await createModel(page, { name: 'E2E Cube ZIP', files: ['cube-pack.zip'], variant: 'viewer' });
  await expectViewerLoaded(page, ids.zip);

  await page.goto('/#/models');
  for (const id of Object.values(ids)) await expectCardPicture(page, id);
  expectNoBrowserErrors(page);
});

test('AMF, GLB, glTF with its .bin, PLY and STEP models open in the 3D viewer at their real size and get card pictures', async ({ page }) => {
  test.setTimeout(180000);
  await page.goto('/#/dashboard');
  const ids = {};
  for (const [kind, files] of [['AMF', ['cube.amf']], ['GLB', ['cube.glb']], ['glTF', ['cube.gltf', 'cube.bin']], ['PLY', ['cube.ply']], ['PLY points', ['cloud.ply']], ['STEP', ['cube.step']]]) {
    ids[kind] = await createModel(page, { name: `E2E Cube ${kind}`, files, variant: 'formats' });
    await expectViewerLoaded(page, ids[kind]);
    // Every sample is a 20 mm cube: a glTF in metres is shown in millimetres like the others.
    await expect(page.locator(`#stl-viewer-${ids[kind]}-dims .dims-text`)).toHaveText('20.0 × 20.0 × 20.0 mm', { timeout: 30000 });
  }

  await page.goto('/#/models');
  for (const id of Object.values(ids)) await expectCardPicture(page, id, 60000);
  expectNoBrowserErrors(page);
});

test('make a category in Settings, then edit a model into it without losing its custom field', async ({ page }) => {
  await page.goto('/#/settings?tab=categories');
  await page.locator('#add-categories-input').fill('E2E Category');
  await page.locator('.add-inline').getByRole('button', { name: 'Add' }).click();
  await expect(toasts(page)).toContainText('Category "E2E Category" added');
  // Exactly this name: escaping.spec.js adds a category whose name starts with "E2E category".
  await expect(page.locator('#settings-content .settings-item-name').filter({ hasText: /^\s*E2E Category\s*$/ })).toBeVisible();

  const id = await createModel(page, { name: 'E2E Edit Me', files: ['cube.stl'], variant: 'edit', customFields: { Infill: '15%' } });
  await page.locator('.detail-actions').getByRole('button', { name: 'Edit' }).click();
  const dialog = modal(page);
  await expect(dialog.locator('#modal-title')).toHaveText('Edit Model');
  await expect(dialog.locator('input[name="meta_keys[]"]')).toHaveValue('Infill');
  await dialog.locator('#model-name-input').fill('E2E Edited');
  await dialog.locator('select[name="category_id"]').selectOption({ label: 'E2E Category' });
  await dialog.locator('#model-submit-btn').click();
  await expect(toasts(page)).toContainText('Model updated');

  await expect(page.locator('.detail-title')).toHaveText('E2E Edited');
  await expect(page.locator('.detail-meta .badge-category')).toHaveText('E2E Category');
  await expect(page.locator('.custom-field-badge')).toHaveText('Infill: 15%');

  // The same after a reload, so it was saved and not only shown.
  await page.reload();
  await expect(page.locator('.detail-title')).toHaveText('E2E Edited');
  await expect(page.locator('.custom-field-badge')).toHaveText('Infill: 15%');
  expect(page.url()).toContain(`#/models/${id}`);
  expectNoBrowserErrors(page);
});

test('a tag on a model page filters the library, and search finds a model by name', async ({ page }) => {
  await page.goto('/#/dashboard');
  const tagged = await createModel(page, { name: 'E2E Tagged Model', files: ['cube.stl'], variant: 'tagged', newTags: ['e2e-filter'] });
  const other = await createModel(page, { name: 'E2E Untagged Model', files: ['cube.stl'], variant: 'untagged' });

  await page.goto(`/#/models/${tagged}`);
  await page.locator('.badge-tag', { hasText: 'e2e-filter' }).click();
  await expect(page).toHaveURL(/#\/models\?tag=\d+/);
  await expect(page.locator(`#models-grid .model-card[data-model-id="${tagged}"]`)).toBeVisible();
  await expect(page.locator(`#models-grid .model-card[data-model-id="${other}"]`)).toHaveCount(0);

  await page.goto('/#/models');
  await page.locator('#search-input').fill('Untagged');
  await expect(page.locator(`#models-grid .model-card[data-model-id="${other}"]`)).toBeVisible();
  await expect(page.locator(`#models-grid .model-card[data-model-id="${tagged}"]`)).toHaveCount(0);
  expectNoBrowserErrors(page);
});

test('a slow dashboard does not draw over the page opened after it', async ({ page }) => {
  // Hold the dashboard's numbers back until the Models page is open.
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/api/stats', async route => { await held; await route.continue(); });
  const statsAsked = page.waitForRequest(req => req.url().includes('/api/stats'));
  await page.goto('/#/dashboard');
  await statsAsked;
  await page.goto('/#/models');
  await expect(page.locator('#models-grid')).toBeVisible();
  const statsDone = page.waitForResponse(res => res.url().includes('/api/stats'));
  release();
  await statsDone;
  // Give the dashboard time to finish; the Models page must still be there.
  await page.waitForTimeout(500);
  await expect(page.locator('#models-grid')).toBeVisible();
  await expect(page.locator('.page-title')).not.toHaveText('Dashboard');
  expectNoBrowserErrors(page);
});

// Issue #142: a model page that loaded late drew itself over the Models page opened
// after it, so the Models page's buttons were gone. And a model page's 3D viewer kept
// drawing after the page was left.
test('a slow model page does not draw over the page opened after it, and its 3D viewer stops when the page is left', async ({ page }) => {
  await page.goto('/#/dashboard');
  const id = await createModel(page, { name: 'E2E Late Model Page', files: ['cube.stl'], variant: 'latepage' });
  await expectViewerLoaded(page, id);
  const viewers = () => page.evaluate(() => Viewer.activeViewers.length);

  // Leaving the model page stops its viewer.
  await page.goto('/#/models');
  await expect(page.locator('#view-mode-folders')).toBeVisible();
  await expect.poll(viewers).toBe(0);

  // Hold the model's answer back until the Models page is open again.
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const isModel = url => new URL(url).pathname === `/api/models/${id}`;
  const matchModel = url => isModel(url.href);
  await page.route(matchModel, async route => { await held; await route.continue(); });
  const modelAsked = page.waitForRequest(req => isModel(req.url()));
  await page.goto(`/#/models/${id}`);
  await modelAsked;
  await page.goto('/#/models');
  await expect(page.locator('#view-mode-folders')).toBeVisible();
  const modelDone = page.waitForResponse(res => isModel(res.url()));
  release();
  await modelDone;
  // Give the model page time to finish (its viewer starts 100 ms after it draws).
  await page.waitForTimeout(800);
  await expect(page.locator('.page-title')).toHaveText('Models');
  await expect(page.locator('.detail-title')).toHaveCount(0);
  await expect(page.locator('#view-mode-folders')).toBeVisible();
  expect(await viewers()).toBe(0);
  await page.unroute(matchModel);
  expectNoBrowserErrors(page);
});

// A model that is only in a private collection is not on the Models page or the
// Dashboard for anyone who can't open it (#104, #110), and its search finds nothing.
test('the Models page and the Dashboard leave out a model that is only in a private collection for a guest', async ({ page, browser }) => {
  await page.goto('/#/dashboard');
  const shown = await api(page, 'POST', '/api/models', { name: 'E2E Public Pot' });
  const hidden = await api(page, 'POST', '/api/models', { name: 'E2E Private Pot' });
  expect(shown.status).toBe(201);
  expect(hidden.status).toBe(201);
  const collection = await api(page, 'POST', '/api/projects', { name: 'E2E Private Pots', description: '', visibility: 'private' });
  expect(collection.status).toBeLessThan(300);
  expect((await api(page, 'POST', `/api/projects/${collection.body.id}/models`, { model_id: hidden.body.id })).status).toBe(200);

  // The admin sees both.
  await page.goto('/#/models');
  await expect(page.locator(`#models-grid .model-card[data-model-id="${hidden.body.id}"]`)).toBeVisible();

  // A guest, in a browser of their own, sees only the public one. A new context gets
  // the admin's login from the config unless it's given an empty one.
  const guestContext = await browser.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] } });
  try {
    const guest = await preparePage(await guestContext.newPage());
    await guest.goto('/#/models');
    await expect(guest.locator(`#models-grid .model-card[data-model-id="${shown.body.id}"]`)).toBeVisible();
    await expect(guest.locator(`#models-grid .model-card[data-model-id="${hidden.body.id}"]`)).toHaveCount(0);

    // The Dashboard's recent models leave it out too (#110).
    await guest.goto('/#/dashboard');
    const recent = guest.locator('.activity-item');
    await expect(recent.filter({ hasText: 'E2E Public Pot' })).toHaveCount(1);
    await expect(recent.filter({ hasText: 'E2E Private Pot' })).toHaveCount(0);
    expectNoBrowserErrors(guest);
  } finally {
    await guestContext.close();
  }
});
