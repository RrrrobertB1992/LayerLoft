// The Folders view: one folder per category, one per model, and back to the grid;
// tagging from it, and new or deleted categories showing in the sidebar at once.
const { test, expect, expectNoBrowserErrors, selectCard, toasts, modal, api, createModel } = require('./support/test');

test('Folders view shows the category and model folders and opens the model page', async ({ page }) => {
  await page.goto('/#/dashboard');
  const id = await createModel(page, { name: 'E2E Folder Model', files: ['cube.stl'], variant: 'folder' });
  const category = (await api(page, 'GET', `/api/models/${id}`)).body.category_name;
  expect(category, 'the model was sorted into a category').toBeTruthy();

  await page.goto('/#/models');
  await page.locator('#view-mode-folders').click();
  await expect(page.locator('#browse-tree')).toContainText(category);
  await expect(page.locator('#browse-counter')).toBeVisible();

  const categoryFolder = page.locator('#browse-content .model-card[data-path]').filter({ has: page.locator('.model-card-name', { hasText: category }) });
  await categoryFolder.first().click();
  await expect(page).toHaveURL(/#\/models\?path=/);
  const modelFolder = page.locator('#browse-content .model-card[data-path]').filter({ has: page.locator('.model-card-name', { hasText: 'E2E Folder Model' }) });
  await expect(modelFolder).toHaveCount(1);
  await modelFolder.click();

  // Inside the model's folder: its file, and a button to its model page.
  await expect(page.locator('#browse-content .model-card-name', { hasText: 'cube-folder.stl' })).toBeVisible();
  await expect(page.locator('#browse-counter')).toContainText('1 Files');
  await page.locator('#browse-header').getByRole('button', { name: 'Open model page' }).click();
  await expect(page).toHaveURL(new RegExp(`#/models/${id}$`));
  await expect(page.locator('.detail-title')).toHaveText('E2E Folder Model');

  // The Folders choice is remembered; the Grid button goes back to the cards.
  await page.goto('/#/models');
  await expect(page.locator('#browse-content')).toBeVisible();
  await page.locator('#view-mode-grid').click();
  await expect(page.locator(`#models-grid .model-card[data-model-id="${id}"]`)).toBeVisible();
  expectNoBrowserErrors(page);
});

test('Tag Items in the Folders view adds the tags, and new or deleted categories reach the sidebar', async ({ page }) => {
  await page.goto('/#/dashboard');
  const id = await createModel(page, { name: 'E2E Folder Tag Model', files: ['cube.stl'], variant: 'foldertag' });
  const category = (await api(page, 'GET', `/api/models/${id}`)).body.category_name;
  expect(category, 'the model was sorted into a category').toBeTruthy();
  const oldTag = await api(page, 'POST', '/api/tags', { name: 'e2e-folder-old-tag' });
  expect(oldTag.status).toBe(201);

  // Tag the model from its category folder: one existing tag and one typed new one (issue #80).
  // The page is loaded afresh so its tag list has the tag made through the API above.
  await page.goto('/#/models');
  await page.reload();
  await page.locator('#view-mode-folders').click();
  await page.locator('#browse-content .model-card[data-path]').filter({ has: page.locator('.model-card-name', { hasText: category }) }).first().click();
  const modelFolder = page.locator('#browse-content .model-card[data-path]').filter({ has: page.locator('.model-card-name', { hasText: 'E2E Folder Tag Model' }) });
  await expect(modelFolder).toHaveCount(1);
  await selectCard(modelFolder);
  await page.locator('.bulk-action-bar.active').getByRole('button', { name: 'Tag', exact: true }).click();
  const dialog = modal(page);
  await expect(dialog.locator('#modal-title')).toHaveText('Bulk Tag Items');
  await dialog.locator('label.tag-pill-checkbox', { hasText: 'e2e-folder-old-tag' }).click();
  await dialog.locator('#new-bulk-tag-input').fill('e2e-folder-new-tag');
  await dialog.getByRole('button', { name: 'Tag Items' }).click();
  await expect(toasts(page)).toContainText('Tagged 1 items');
  const tags = (await api(page, 'GET', `/api/models/${id}`)).body.tags.map(t => (typeof t === 'string' ? t : t.name));
  expect(tags).toEqual(expect.arrayContaining(['e2e-folder-old-tag', 'e2e-folder-new-tag']));
  expect(await page.evaluate(() => App.cache.tags.map(t => t.name))).toContain('e2e-folder-new-tag');

  // A new category shows in the sidebar straight away, and leaves it when deleted (issue #82).
  // The name starts with 0 so it is among the first categories the sidebar lists.
  const name = '0 E2E Folder Category';
  await page.locator('#browse-tree .tree-node').first().click();
  page.once('dialog', d => d.accept(name));
  await page.locator('#browse-header').getByRole('button', { name: '+ New Category' }).click();
  await expect(toasts(page)).toContainText('Folder created');
  await expect(page.locator('#sidebar-categories-list')).toContainText(name);
  const newFolder = page.locator('#browse-content .model-card[data-path]').filter({ has: page.locator('.model-card-name', { hasText: name }) });
  await expect(newFolder).toHaveCount(1);
  await selectCard(newFolder);
  await page.locator('.bulk-action-bar.active').getByRole('button', { name: 'Delete', exact: true }).click();
  await modal(page).locator('button[type="submit"]').click();
  await expect(toasts(page)).toContainText('Deleted 1 items');
  await expect(page.locator('#sidebar-categories-list')).not.toContainText(name);
  expectNoBrowserErrors(page);
});

// Issue #178: closing the Full Screen preview stopped every 3D viewer, also the one in
// the file dialog under it. Now it stops only its own, and closing the file dialog
// stops the dialog's viewer.
test('closing the Full Screen preview keeps the file dialog\'s 3D viewer, and closing the dialog stops it', async ({ page }) => {
  await page.goto('/#/dashboard');
  const id = await createModel(page, { name: 'E2E Full Screen Model', files: ['cube.stl'], variant: 'fullscreen' });
  const category = (await api(page, 'GET', `/api/models/${id}`)).body.category_name;
  expect(category, 'the model was sorted into a category').toBeTruthy();
  const viewers = () => page.evaluate(() => Viewer.activeViewers.map(v => v.container && v.container.id));
  /** How many frames the file dialog's viewer draws in half a second. */
  const dialogFrames = () => page.evaluate(() => new Promise(resolve => {
    const v = Viewer.activeViewers.find(x => x.container && x.container.id === 'browse-file-viewer-container');
    if (!v) return resolve(0);
    let frames = 0;
    const draw = v.renderer.render.bind(v.renderer);
    v.renderer.render = (...args) => { frames++; return draw(...args); };
    setTimeout(() => { v.renderer.render = draw; resolve(frames); }, 500);
  }));

  // The model's file, from the Folders view.
  await page.goto('/#/models');
  await page.locator('#view-mode-folders').click();
  await page.locator('#browse-content .model-card[data-path]').filter({ has: page.locator('.model-card-name', { hasText: category }) }).first().click();
  await page.locator('#browse-content .model-card[data-path]').filter({ has: page.locator('.model-card-name', { hasText: 'E2E Full Screen Model' }) }).click();
  await page.locator('#browse-content .model-card-name', { hasText: 'cube-fullscreen.stl' }).click();
  const dialog = modal(page);
  await expect(dialog.locator('#browse-file-viewer-container canvas')).toBeVisible({ timeout: 20000 });
  await expect.poll(viewers).toEqual(['browse-file-viewer-container']);

  // Full Screen opens a second viewer; closing it leaves the dialog's viewer drawing.
  await dialog.getByRole('button', { name: 'Full Screen' }).click();
  await expect(page.locator('#full-preview-viewer canvas')).toBeVisible({ timeout: 20000 });
  await expect.poll(viewers).toEqual(['browse-file-viewer-container', 'full-preview-viewer']);
  await page.locator('#preview-file-overlay .modal-close').click();
  await expect(page.locator('#preview-modal-container')).toHaveCount(0);
  await expect.poll(viewers).toEqual(['browse-file-viewer-container']);
  expect(await dialogFrames(), 'the file dialog\'s viewer still draws').toBeGreaterThan(0);

  // Closing the file dialog stops its viewer too.
  await page.locator('#modal-close-btn').click();
  await expect(page.locator('#modal-overlay')).not.toHaveClass(/active/);
  await expect.poll(viewers).toEqual([]);
  expectNoBrowserErrors(page);
});

test('the Folder Explorer landing page opens the Models page in the Folders view', async ({ page }) => {
  await page.goto('/#/dashboard');
  const before = (await api(page, 'GET', '/api/system/public-config')).body;
  const saved = await api(page, 'POST', '/api/settings/system', { default_landing_page: 'browse' });
  expect(saved.status).toBe(200);
  try {
    // A fresh start at the address with no page opens the landing page.
    await page.evaluate(() => localStorage.removeItem('layerloft_library_view'));
    await page.goto('/');
    await expect(page).toHaveURL(/#\/models$/);
    await expect(page.locator('#browse-content')).toBeVisible();
    await expect(page.locator('#browse-counter')).toBeVisible();
    await expect(page.locator('#nav-models')).toHaveClass(/active/);
    await expect(page.locator('.page-title')).toHaveText('Models');
  } finally {
    await api(page, 'POST', '/api/settings/system', { default_landing_page: (before && before.default_landing_page) || 'dashboard' });
  }
  expectNoBrowserErrors(page);
});

// Issue #185: inside a model's folder, a 3MF's card asked for its picture at
// /uploads/thumbs/..., which doesn't exist, so the picture was broken. The picture
// lives in the model's own thumbs/ folder in the store, like the folder card above it.
test('a file card inside a model\'s folder shows the file\'s picture from the store', async ({ page }) => {
  await page.goto('/#/dashboard');
  const id = await createModel(page, { name: 'E2E Folder Picture Model', files: ['cube-picture.3mf'], variant: 'folderpicture' });
  const category = (await api(page, 'GET', `/api/models/${id}`)).body.category_name;
  expect(category, 'the model was sorted into a category').toBeTruthy();

  await page.goto('/#/models');
  await page.locator('#view-mode-folders').click();
  await page.locator('#browse-content .model-card[data-path]').filter({ has: page.locator('.model-card-name', { hasText: category }) }).first().click();
  const modelFolder = page.locator('#browse-content .model-card[data-path]').filter({ has: page.locator('.model-card-name', { hasText: 'E2E Folder Picture Model' }) });
  await expect(modelFolder).toHaveCount(1);
  const folderPicture = await modelFolder.locator('img').first().getAttribute('src');
  expect(folderPicture, 'the model folder shows the 3MF\'s picture').toMatch(/^\/store-files\/.+\/thumbs\//);
  await modelFolder.click();

  const fileCard = page.locator('#browse-content .model-card').filter({ has: page.locator('.model-card-name', { hasText: 'cube-picture-folderpicture.3mf' }) });
  await expect(fileCard).toHaveCount(1);
  const picture = fileCard.locator('img').first();
  await expect(picture).toHaveAttribute('src', /^\/store-files\/.+\/thumbs\//);
  expect(await picture.getAttribute('src'), 'the file card and its folder card show the same picture').toBe(folderPicture);
  await expect.poll(() => picture.evaluate(img => img.complete && img.naturalWidth), { message: 'the picture loads' }).toBeGreaterThan(0);
  expectNoBrowserErrors(page);
});
