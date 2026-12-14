// Collections: making one, adding and removing models with the picker, the
// card's "Add to collection" button and the bulk bars, the ZIP download, and the
// collection buttons for making collections private and deleting them, and the
// sidebar staying up to date.
const AdmZip = require('adm-zip');
const fs = require('fs');
const { test, expect, expectNoBrowserErrors, selectCard, toasts, modal, api, createModel, expectViewerLoaded } = require('./support/test');

async function createCollection(page, name, description = '') {
  await page.goto('/#/collections');
  await page.getByRole('button', { name: '+ New Collection' }).click();
  const dialog = modal(page);
  await expect(dialog.locator('#modal-title')).toHaveText('New Collection');
  await dialog.locator('input[name="name"]').fill(name);
  if (description) await dialog.locator('textarea[name="description"]').fill(description);
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(toasts(page)).toContainText('Collection created');
  const card = page.locator('#collections-grid .collection-card').filter({ hasText: name });
  await expect(card).toBeVisible();
  return Number(await card.getAttribute('data-collection-id'));
}

/** Waits until the model has a saved picture (the viewer saves one a few seconds after it loads). */
async function waitForSavedThumbnail(page, modelId) {
  await expect.poll(async () => (await api(page, 'GET', `/api/models/${modelId}`)).body?.thumbnail || null, { timeout: 20000 }).not.toBeNull();
}

test('make a collection, add models with the picker, see its picture, and download it as a ZIP', async ({ page }) => {
  await page.goto('/#/dashboard');
  const a = await createModel(page, { name: 'E2E Collection A', files: ['cube.stl'], variant: 'col-a' });
  await expectViewerLoaded(page, a);
  await waitForSavedThumbnail(page, a);
  const b = await createModel(page, { name: 'E2E Collection B', files: ['cube.3mf'], variant: 'col-b' });

  const id = await createCollection(page, 'E2E Picker Collection', 'Made by the browser tests');
  await page.locator(`#collections-grid .collection-card[data-collection-id="${id}"] .collection-card-title`).click();
  await expect(page).toHaveURL(new RegExp(`#/projects/${id}$`));
  await expect(page.getByText('No models in this collection yet')).toBeVisible();

  await page.getByRole('button', { name: '+ Add Models' }).click();
  const dialog = modal(page);
  await expect(dialog.locator('#modal-title')).toHaveText('Add Models to Collection');
  await dialog.locator(`#model-picker-list input[name="model_ids"][value="${a}"]`).check();
  await dialog.locator(`#model-picker-list input[name="model_ids"][value="${b}"]`).check();
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(toasts(page)).toContainText('Collection updated (2 added, 0 removed)');
  await expect(page.locator(`#collection-models-grid .model-card[data-model-id="${a}"]`)).toBeVisible();
  await expect(page.locator(`#collection-models-grid .model-card[data-model-id="${b}"]`)).toBeVisible();

  // The collection's card on the Collections page shows its count and a working picture.
  await page.goto('/#/collections');
  const card = page.locator(`#collections-grid .collection-card[data-collection-id="${id}"]`);
  await expect(card.locator('.model-card-meta')).toHaveText('2 models');
  const pictures = card.locator('.collection-thumb-wrapper img');
  await expect(pictures.first()).toBeVisible();
  for (const img of await pictures.all()) {
    await expect.poll(() => img.evaluate(el => el.complete && el.naturalWidth), { timeout: 20000 }).toBeGreaterThan(0);
  }

  // Download ZIP gives a ZIP with both models' files.
  await page.goto(`/#/projects/${id}`);
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download ZIP' }).click();
  const download = await downloadPromise;
  const zipPath = await download.path();
  const names = new AdmZip(fs.readFileSync(zipPath)).getEntries().map(e => e.entryName);
  expect(names.some(n => n.endsWith('.stl')), `files in the ZIP: ${names.join(', ')}`).toBe(true);
  expect(names.some(n => n.endsWith('.3mf')), `files in the ZIP: ${names.join(', ')}`).toBe(true);
  expectNoBrowserErrors(page);
});

test("a model card's Add to collection button adds it, and the collection's bulk bar takes it out", async ({ page }) => {
  await page.goto('/#/dashboard');
  const m = await createModel(page, { name: 'E2E Card Button Model', files: ['cube.stl'], variant: 'card-btn' });
  const id = await createCollection(page, 'E2E Card Button Collection');

  await page.goto('/#/models');
  const card = page.locator(`#models-grid .model-card[data-model-id="${m}"]`);
  await card.hover();
  await card.locator('button[title="Add to collection"]').click();
  const dialog = modal(page);
  await expect(dialog.locator('#modal-title')).toHaveText('Manage Collections');
  await dialog.locator(`input[name="project_ids"][value="${id}"]`).check();
  await dialog.getByRole('button', { name: 'Save Collections' }).click();
  await expect(toasts(page)).toContainText('Collections updated successfully');

  // The model page lists the collection; its badge opens the collection.
  await page.goto(`/#/models/${m}`);
  await page.locator('.badge-collection', { hasText: 'E2E Card Button Collection' }).click();
  await expect(page).toHaveURL(new RegExp(`#/collections/${id}$`));
  const inCollection = page.locator(`#collection-models-grid .model-card[data-model-id="${m}"]`);
  await expect(inCollection).toBeVisible();

  // Select it and use Remove from Collection on the bulk bar.
  await selectCard(inCollection);
  await expect(page.locator('#collection-models-bulk-bar')).toBeVisible();
  page.once('dialog', d => d.accept());
  await page.locator('#collection-models-bulk-bar').getByRole('button', { name: 'Remove from Collection' }).click();
  await expect(toasts(page)).toContainText('Removed 1 model from collection');
  await expect(inCollection).toHaveCount(0);
  await expect(page.getByText('No models in this collection yet')).toBeVisible();

  // The model itself stays in the library.
  await page.goto('/#/models');
  await expect(page.locator(`#models-grid .model-card[data-model-id="${m}"]`)).toBeVisible();
  expectNoBrowserErrors(page);
});

test('the Collections bulk bar makes collections private and deletes them', async ({ page }) => {
  const one = await createCollection(page, 'E2E Bulk One');
  const two = await createCollection(page, 'E2E Bulk Two');

  const cardOne = page.locator(`#collections-grid .collection-card[data-collection-id="${one}"]`);
  const cardTwo = page.locator(`#collections-grid .collection-card[data-collection-id="${two}"]`);
  await selectCard(cardOne);
  await selectCard(cardTwo);
  const bar = page.locator('#collections-bulk-bar');
  await expect(bar).toContainText('2 collections selected');

  await bar.getByRole('button', { name: 'Make Private' }).click();
  await expect(toasts(page)).toContainText('Updated 2 collections to private');
  expect((await api(page, 'GET', `/api/projects/${one}`)).body?.visibility).toBe('private');
  expect((await api(page, 'GET', `/api/projects/${two}`)).body?.visibility).toBe('private');
  await expect(cardOne.locator('[aria-label="Private"]')).toBeVisible();
  await expect(cardTwo.locator('[aria-label="Private"]')).toBeVisible();

  // The selection is cleared after a change; select both again to delete them.
  await expect(bar).toHaveCount(0);
  await selectCard(cardOne);
  await selectCard(cardTwo);
  await expect(bar).toContainText('2 collections selected');
  page.once('dialog', d => d.accept());
  await bar.getByRole('button', { name: 'Delete' }).click();
  await expect(toasts(page)).toContainText('Deleted 2 collections');
  await expect(cardOne).toHaveCount(0);
  await expect(cardTwo).toHaveCount(0);
  expect((await api(page, 'GET', `/api/projects/${one}`)).status).toBe(404);
  expectNoBrowserErrors(page);
});

// Issues #77, #78 and #79: a collection made from the sidebar leaves the page as it
// is, adding models from the Models page updates the sidebar's counts, and the
// picker's "Tick / untick all shown" only ticks the models the search shows.
test('New Collection from the sidebar, sidebar counts, and ticking only the models shown', async ({ page }) => {
  await page.goto('/#/dashboard');
  const shown = await createModel(page, { name: 'E2E Tick Shown Model', files: ['cube.stl'], variant: 'tick-shown' });
  const hidden = await createModel(page, { name: 'E2E Tick Hidden Model', files: ['cube.stl'], variant: 'tick-hidden' });

  // On a model's page, the sidebar's + makes a collection and the model's page stays.
  await page.goto(`/#/models/${shown}`);
  await expect(page.locator('.detail-title')).toHaveText('E2E Tick Shown Model');
  await page.locator('#sidebar-collections-group button[title="New Collection"]').click();
  const dialog = modal(page);
  await expect(dialog.locator('#modal-title')).toHaveText('New Collection');
  await dialog.locator('input[name="name"]').fill('E2E Sidebar Collection');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(toasts(page)).toContainText('Collection created');
  await expect(page).toHaveURL(new RegExp(`#/models/${shown}$`));
  await expect(page.locator('.detail-title')).toHaveText('E2E Tick Shown Model');
  await expect(page.locator('#collections-grid')).toHaveCount(0);
  const sidebarLink = page.locator('#sidebar-collections-list .sidebar-sub-item', { hasText: 'E2E Sidebar Collection' });
  await expect(sidebarLink).toBeVisible();
  await expect(sidebarLink.locator('span').last()).toHaveText('0');
  const id = Number((await sidebarLink.getAttribute('href')).match(/(\d+)$/)[1]);

  // The Models page's bulk Collection button updates the sidebar's count at once.
  await page.goto('/#/models?search=E2E%20Tick%20Shown%20Model');
  const card = page.locator(`#models-grid .model-card[data-model-id="${shown}"]`);
  await expect(card).toBeVisible();
  await selectCard(card);
  await page.locator('#bulk-action-bar-container .bulk-action-bar.active').getByRole('button', { name: 'Collection', exact: true }).click();
  await expect(dialog.locator('#modal-title')).toHaveText('Add to Collection');
  await dialog.locator('select[name="project_id"]').selectOption(String(id));
  await dialog.getByRole('button', { name: 'Add to Collection' }).click();
  await expect(toasts(page)).toContainText('Added 1 model to collection');
  await expect(sidebarLink.locator('span').last()).toHaveText('1');

  // In the picker, after a search, "Tick / untick all shown" leaves hidden models alone.
  await page.goto(`/#/projects/${id}`);
  await page.getByRole('button', { name: '+ Add Models' }).click();
  await expect(dialog.locator('#modal-title')).toHaveText('Add Models to Collection');
  const shownBox = dialog.locator(`#model-picker-list input[name="model_ids"][value="${shown}"]`);
  const hiddenBox = dialog.locator(`#model-picker-list input[name="model_ids"][value="${hidden}"]`);
  await expect(shownBox).toBeChecked();
  await expect(hiddenBox).not.toBeChecked();
  await dialog.getByPlaceholder('Search models...').fill('E2E Tick Shown');
  await expect(hiddenBox).toBeHidden();
  // Everything shown is ticked, so the button unticks it; then ticks it again.
  await dialog.getByRole('button', { name: 'Tick / untick all shown' }).click();
  await expect(shownBox).not.toBeChecked();
  await dialog.getByRole('button', { name: 'Tick / untick all shown' }).click();
  await expect(shownBox).toBeChecked();
  await expect(hiddenBox).not.toBeChecked();
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(toasts(page)).toContainText('Collection updated (0 added, 0 removed)');
  await expect(page.locator(`#collection-models-grid .model-card[data-model-id="${hidden}"]`)).toHaveCount(0);
  const project = await api(page, 'GET', `/api/projects/${id}`);
  expect(project.body.models.map(m => m.id)).toEqual([shown]);
  expectNoBrowserErrors(page);
});
