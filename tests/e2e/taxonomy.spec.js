// Settings > Categories, Tags and Materials: adding keeps the tab and the Add box
// in place, each row can be renamed in a pop-up (a category's color too), models
// keep their tags and category under the new name, materials that come with
// LayerLoft stay as they are, deleting says how many models it touches, and a
// long list gets a Find box.
const { test, expect, expectNoBrowserErrors, toasts, modal, api, createModel } = require('./support/test');

const panel = (page, type) => page.locator(`#settings-content .taxonomy-panel[data-taxonomy="${type}"]`);
const row = (page, type, name) => panel(page, type).locator('.taxonomy-item').filter({ has: page.locator('.settings-item-name', { hasText: new RegExp(`^\\s*${name}\\s*(Built in)?\\s*$`) }) });

async function idOf(page, type, name) {
  const { body } = await api(page, 'GET', `/api/${type}`);
  const item = (body || []).find(i => i.name === name);
  return item ? item.id : null;
}

test('adding a tag with Enter keeps the tab and the Add box, and the count goes up', async ({ page }) => {
  await page.goto('/#/settings?tab=tags');
  const tags = panel(page, 'tags');
  await expect(tags).toBeVisible();
  const before = Number(await tags.locator('.taxonomy-count').textContent());
  await tags.evaluate(el => { el.dataset.e2eMark = 'same'; });

  // An empty name says what to do, and adds nothing.
  await tags.getByRole('button', { name: 'Add' }).click();
  await expect(toasts(page)).toContainText('Type a name for the new tag.');

  const input = page.locator('#add-tags-input');
  await expect(input).toHaveAttribute('placeholder', 'New tag name');
  await input.fill('e2e-enter-tag');
  await input.press('Enter');
  await expect(toasts(page)).toContainText('Tag "e2e-enter-tag" added');
  await expect(row(page, 'tags', 'e2e-enter-tag')).toBeVisible();
  await expect(row(page, 'tags', 'e2e-enter-tag').locator('.taxonomy-uses')).toHaveText('No models');
  await expect(tags.locator('.taxonomy-count')).toHaveText(String(before + 1));
  // The tab wasn't drawn again: same panel, empty Add box that still has the focus.
  await expect(tags).toHaveAttribute('data-e2e-mark', 'same');
  await expect(input).toHaveValue('');
  await expect(input).toBeFocused();

  // The same name again says so.
  await input.fill('E2E-ENTER-TAG');
  await input.press('Enter');
  await expect(toasts(page)).toContainText('There is already a tag called "E2E-ENTER-TAG".');
  await expect(row(page, 'tags', 'E2E-ENTER-TAG')).toHaveCount(0);
  page.browserErrors.splice(0, page.browserErrors.length, ...page.browserErrors.filter(e => !/status of 409 .*\/api\/tags/.test(e)));

  // The categories box says "category" now, not "categorie" (issue #148).
  await page.locator('.settings-nav-btn[data-tab="categories"]').click();
  await expect(page.locator('#add-categories-input')).toHaveAttribute('placeholder', 'New category name');
  expectNoBrowserErrors(page);
});

test('a category can be renamed and recolored, and its models and the sidebar follow', async ({ page }) => {
  page.on('dialog', d => d.accept());
  await page.goto('/#/dashboard');
  expect((await api(page, 'POST', '/api/categories', { name: 'E2E Rename Cat', color: '#22c55e' })).status).toBe(201);
  const catId = await idOf(page, 'categories', 'E2E Rename Cat');
  const modelId = await createModel(page, { name: 'E2E Category Rename Model', files: ['cube.stl'], variant: 'catrename' });
  expect((await api(page, 'PUT', `/api/models/${modelId}`, { category_id: catId })).status).toBeLessThan(300);

  await page.goto('/#/settings?tab=categories');
  const r = row(page, 'categories', 'E2E Rename Cat');
  await expect(r.locator('.taxonomy-uses')).toHaveText('1 model');
  await r.getByRole('button', { name: 'Edit' }).click();
  const dialog = modal(page);
  await expect(dialog.locator('#modal-title')).toHaveText('Edit category');
  await expect(dialog.locator('#taxonomy-name')).toHaveValue('E2E Rename Cat');
  await expect(dialog.locator('#taxonomy-color')).toHaveValue('#22c55e');
  await dialog.locator('#taxonomy-name').fill('AAA E2E Renamed Cat');
  await dialog.locator('#taxonomy-color').fill('#ef4444');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(toasts(page)).toContainText('Category saved');
  await expect(page.locator('#modal-overlay.active')).toHaveCount(0);
  await expect(row(page, 'categories', 'AAA E2E Renamed Cat')).toBeVisible();
  await expect(row(page, 'categories', 'E2E Rename Cat')).toHaveCount(0);
  // The sidebar shows the new name without a reload.
  await expect(page.locator('#sidebar-categories-list')).toContainText('AAA E2E Renamed Cat');

  const { body } = await api(page, 'GET', `/api/models/${modelId}`);
  expect(body.category_name).toBe('AAA E2E Renamed Cat');
  expect(body.category_color).toBe('#ef4444');

  // Deleting says how many models it touches; the model stays, with no category.
  let message = '';
  page.removeAllListeners('dialog');
  page.on('dialog', d => { message = d.message(); d.accept(); });
  await row(page, 'categories', 'AAA E2E Renamed Cat').getByRole('button', { name: 'Delete' }).click();
  await expect(toasts(page)).toContainText('Category "AAA E2E Renamed Cat" deleted');
  expect(message).toContain('Delete the category "AAA E2E Renamed Cat"?');
  expect(message).toContain('1 model loses this category');
  const after = await api(page, 'GET', `/api/models/${modelId}`);
  expect(after.status).toBe(200);
  expect(after.body.category_id).toBeNull();
  expectNoBrowserErrors(page);
});

test('a tag can be renamed, its models keep it, and a name already taken is refused', async ({ page }) => {
  page.on('dialog', d => d.accept());
  const modelId = await createModel(page, { name: 'E2E Tag Rename Model', files: ['cube.stl'], variant: 'tagrename', newTags: ['e2e-old-tag'] });
  expect((await api(page, 'POST', '/api/tags', { name: 'e2e-taken-tag' })).status).toBe(201);

  await page.goto('/#/settings?tab=tags');
  const r = row(page, 'tags', 'e2e-old-tag');
  await expect(r.locator('.taxonomy-uses')).toHaveText('1 model');
  await r.getByRole('button', { name: 'Edit' }).click();
  const dialog = modal(page);
  await expect(dialog.locator('#modal-title')).toHaveText('Edit tag');
  await expect(dialog.locator('#taxonomy-color')).toHaveCount(0);

  // A name another tag has: the pop-up stays open with the error.
  await dialog.locator('#taxonomy-name').fill('E2E-Taken-Tag');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(toasts(page)).toContainText('A tag with that name already exists');
  await expect(dialog.locator('#taxonomy-name')).toBeVisible();
  // The browser logs the refused save; that is the answer this test asked for.
  page.browserErrors.splice(0, page.browserErrors.length, ...page.browserErrors.filter(e => !/status of 409 .*\/api\/tags\/\d+/.test(e)));

  await dialog.locator('#taxonomy-name').fill('e2e-new-tag');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(toasts(page)).toContainText('Tag saved');
  await expect(row(page, 'tags', 'e2e-new-tag').locator('.taxonomy-uses')).toHaveText('1 model');
  await expect(row(page, 'tags', 'e2e-old-tag')).toHaveCount(0);

  const { body } = await api(page, 'GET', `/api/models/${modelId}`);
  expect(body.tags.map(t => t.name)).toEqual(['e2e-new-tag']);
  expectNoBrowserErrors(page);
});

test('materials that come with LayerLoft stay as they are; added ones can be renamed and deleted', async ({ page }) => {
  page.on('dialog', d => d.accept());
  await page.goto('/#/settings?tab=materials');
  const mats = panel(page, 'materials');
  await expect(mats.locator('#default-material-select')).toBeVisible();

  // PLA comes with LayerLoft: marked Built in, with no Edit or Delete, and the server refuses a rename.
  const pla = row(page, 'materials', 'PLA');
  await expect(pla.locator('.printer-chip')).toHaveText('Built in');
  await expect(pla.getByRole('button')).toHaveCount(0);
  const plaId = await idOf(page, 'materials', 'PLA');
  expect((await api(page, 'PUT', `/api/materials/${plaId}`, { name: 'Not PLA' })).status).toBe(403);
  page.browserErrors.splice(0, page.browserErrors.length, ...page.browserErrors.filter(e => !/status of 403 .*\/api\/materials\/\d+/.test(e)));

  await page.locator('#add-materials-input').fill('E2E-RENAME-MAT');
  await mats.getByRole('button', { name: 'Add' }).click();
  await expect(toasts(page)).toContainText('Material "E2E-RENAME-MAT" added');
  // The default material list has the new one too.
  await expect(mats.locator('#default-material-select option', { hasText: 'E2E-RENAME-MAT' })).toHaveCount(1);

  await row(page, 'materials', 'E2E-RENAME-MAT').getByRole('button', { name: 'Edit' }).click();
  await expect(modal(page).locator('#modal-title')).toHaveText('Edit material');
  await modal(page).locator('#taxonomy-name').fill('E2E-RENAMED-MAT');
  await modal(page).getByRole('button', { name: 'Save' }).click();
  await expect(toasts(page)).toContainText('Material saved');
  await expect(row(page, 'materials', 'E2E-RENAMED-MAT')).toBeVisible();
  await expect(mats.locator('#default-material-select option', { hasText: 'E2E-RENAMED-MAT' })).toHaveCount(1);

  await row(page, 'materials', 'E2E-RENAMED-MAT').getByRole('button', { name: 'Delete' }).click();
  await expect(toasts(page)).toContainText('Material "E2E-RENAMED-MAT" deleted');
  await expect(row(page, 'materials', 'E2E-RENAMED-MAT')).toHaveCount(0);
  expectNoBrowserErrors(page);
});

test('a long tag list gets a Find box', async ({ page }) => {
  await page.goto('/#/dashboard');
  for (let i = 1; i <= 9; i++) {
    const res = await api(page, 'POST', '/api/tags', { name: `e2e-find-${i}` });
    expect([201, 409]).toContain(res.status);
  }
  await page.goto('/#/settings?tab=tags');
  const find = page.locator('#filter-tags-input');
  await expect(find).toBeVisible();
  await find.fill('E2E-FIND-7');
  await expect(row(page, 'tags', 'e2e-find-7')).toBeVisible();
  await expect(row(page, 'tags', 'e2e-find-3')).toBeHidden();
  await find.fill('nothing-has-this-name');
  await expect(panel(page, 'tags').locator('[data-filter-empty]')).toBeVisible();
  await find.fill('');
  await expect(row(page, 'tags', 'e2e-find-3')).toBeVisible();
  expectNoBrowserErrors(page);
});
