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
  await expect(dialog.getByRole('radio', { name: 'Green' })).toHaveAttribute('aria-checked', 'true');
  await dialog.locator('#taxonomy-name').fill('AAA E2E Renamed Cat');
  await dialog.getByRole('radio', { name: 'Red' }).click();
  await expect(dialog.locator('#taxonomy-color')).toHaveValue('#ef4444');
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

test('the category color picker: presets with a clear check, Custom color in their place, a hex box and the keyboard', async ({ page }) => {
  page.on('dialog', d => d.accept());
  await page.goto('/#/dashboard');
  expect((await api(page, 'POST', '/api/categories', { name: 'E2E Picker Cat', color: '#eab308' })).status).toBe(201);

  await page.goto('/#/settings?tab=categories');
  await row(page, 'categories', 'E2E Picker Cat').getByRole('button', { name: 'Edit' }).click();
  const dialog = modal(page);
  const picker = dialog.locator('.color-picker');
  await expect(picker.locator('.color-picker-name')).toHaveText('Yellow');
  await expect(picker.locator('.color-picker-hex')).toHaveText('#EAB308');
  await expect(picker.getByRole('radio')).toHaveCount(18);
  // The chosen preset has a ring and a dark check mark (the light one would blend into yellow).
  const yellow = picker.getByRole('radio', { name: 'Yellow' });
  await expect(yellow).toHaveAttribute('aria-checked', 'true');
  await expect(yellow.locator('.color-swatch-check')).toHaveCSS('opacity', '1');
  await expect(yellow.locator('.color-swatch-check')).toHaveCSS('color', 'rgb(11, 15, 25)');
  expect(await yellow.evaluate(el => getComputedStyle(el).boxShadow)).toMatch(/0px 0px 0px 5px/);
  // A dark preset gets a light check mark.
  await picker.getByRole('radio', { name: 'Slate' }).click();
  await expect(picker.getByRole('radio', { name: 'Slate' }).locator('.color-swatch-check')).toHaveCSS('color', 'rgb(255, 255, 255)');
  await expect(yellow).toHaveAttribute('aria-checked', 'false');
  await expect(yellow.locator('.color-swatch-check')).toHaveCSS('opacity', '0');

  // Arrow keys move along the presets and choose, and only the chosen one is in the Tab order.
  await picker.getByRole('radio', { name: 'Slate' }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(picker.getByRole('radio', { name: 'Stone' })).toBeFocused();
  await expect(dialog.locator('#taxonomy-color')).toHaveValue('#78716c');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(picker.getByRole('radio', { name: 'Red' })).toBeFocused();
  await expect(picker.locator('.color-swatch[tabindex="0"]')).toHaveCount(1);

  // Custom color is a clearly named button above the presets. It shows the sliders and
  // the hex box in place of the presets, set to the chosen color (Red here).
  const customBtn = picker.locator('.color-picker-custom-btn');
  await expect(customBtn).toHaveText('Custom color');
  expect(await picker.evaluate(el => el.querySelector('.color-picker-custom-btn').compareDocumentPosition(el.querySelector('.color-picker-swatches')) & Node.DOCUMENT_POSITION_FOLLOWING)).toBeTruthy();
  await expect(customBtn).toHaveAttribute('aria-expanded', 'false');
  await expect(picker.getByLabel('Hex code')).toBeHidden();
  await customBtn.click();
  await expect(customBtn).toHaveAttribute('aria-expanded', 'true');
  await expect(customBtn).toHaveText('Preset colors');
  await expect(picker.locator('.color-picker-swatches')).toBeHidden();
  await expect(picker.getByLabel('Hue')).toBeFocused();
  await expect(picker.getByLabel('Hue')).toHaveValue('0');
  await expect(picker.getByLabel('Saturation')).toHaveValue('84');
  await expect(picker.getByLabel('Lightness')).toHaveValue('60');
  const hexBox = picker.getByLabel('Hex code');
  await expect(hexBox).toHaveValue('#ef4444');
  await hexBox.fill('#123abc');
  await expect(dialog.locator('#taxonomy-color')).toHaveValue('#123abc');
  await expect(picker.locator('.color-picker-name')).toHaveText('Custom color');
  await expect(picker.locator('.color-picker-hex')).toHaveText('#123ABC');
  await expect(picker.locator('.color-swatch[aria-checked="true"]')).toHaveCount(0);
  await expect(picker.locator('.color-picker-preview')).toHaveCSS('background-color', 'rgb(18, 58, 188)');
  // A wrong code is marked and doesn't change the color; leaving the box puts the color back.
  await hexBox.fill('#12');
  await expect(hexBox).toHaveClass(/invalid/);
  await expect(dialog.locator('#taxonomy-color')).toHaveValue('#123abc');
  await hexBox.blur();
  await expect(hexBox).toHaveValue('#123abc');
  // The Lightness slider changes the color and the hex box follows.
  const light = picker.getByLabel('Lightness');
  await light.focus();
  await page.keyboard.press('End');
  await expect(dialog.locator('#taxonomy-color')).toHaveValue('#ffffff');
  await expect(hexBox).toHaveValue('#ffffff');
  await hexBox.fill('3b82f6');
  await expect(picker.locator('.color-picker-name')).toHaveText('Blue');
  // Preset colors brings the presets back, with the matching one checked and focused.
  await customBtn.click();
  await expect(customBtn).toHaveText('Custom color');
  await expect(hexBox).toBeHidden();
  await expect(picker.getByRole('radio', { name: 'Blue' })).toHaveAttribute('aria-checked', 'true');
  await expect(picker.getByRole('radio', { name: 'Blue' })).toBeFocused();

  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(toasts(page)).toContainText('Category saved');
  const catId = await idOf(page, 'categories', 'E2E Picker Cat');
  const { body } = await api(page, 'GET', '/api/categories');
  expect(body.find(c => c.id === catId).color).toBe('#3b82f6');

  // Opened again with a color that isn't a preset, Custom color starts open.
  expect((await api(page, 'PUT', `/api/categories/${catId}`, { color: '#a1b2c3' })).status).toBe(200);
  await page.goto('/#/settings?tab=categories');
  await row(page, 'categories', 'E2E Picker Cat').getByRole('button', { name: 'Edit' }).click();
  await expect(modal(page).locator('.color-picker-custom-btn')).toHaveAttribute('aria-expanded', 'true');
  await expect(modal(page).locator('.color-picker-custom-btn')).toHaveText('Preset colors');
  await expect(modal(page).locator('.color-picker-swatches')).toBeHidden();
  await expect(modal(page).getByLabel('Hex code')).toHaveValue('#a1b2c3');
  await modal(page).getByRole('button', { name: 'Cancel' }).click();
  expect((await api(page, 'DELETE', `/api/categories/${catId}`)).status).toBeLessThan(300);
  expectNoBrowserErrors(page);
});

test('a new category gets its color from the picker under the Add box, on a phone too', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/settings?tab=categories');
  const cats = panel(page, 'categories');
  const colorBtn = cats.getByRole('button', { name: 'Color for the new category' });
  await expect(colorBtn).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#add-categories-color-panel')).toBeHidden();
  await colorBtn.click();
  await expect(colorBtn).toHaveAttribute('aria-expanded', 'true');
  const pickerPanel = page.locator('#add-categories-color-panel');
  await expect(pickerPanel).toBeVisible();
  // The picker fits the phone's screen.
  const box = await pickerPanel.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await expect(pickerPanel.getByRole('radio', { name: 'Violet' })).toBeFocused();
  await pickerPanel.getByRole('radio', { name: 'Teal' }).click();
  // The button's dot shows the chosen color.
  await expect(colorBtn.locator('.taxonomy-color-dot')).toHaveCSS('background-color', 'rgb(20, 184, 166)');

  await page.locator('#add-categories-input').fill('E2E Teal Cat');
  await cats.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(toasts(page)).toContainText('Category "E2E Teal Cat" added');
  await expect(pickerPanel).toBeHidden();
  await expect(colorBtn).toHaveAttribute('aria-expanded', 'false');
  const { body } = await api(page, 'GET', '/api/categories');
  const made = body.find(c => c.name === 'E2E Teal Cat');
  expect(made.color).toBe('#14b8a6');
  await expect(row(page, 'categories', 'E2E Teal Cat').locator('.color-dot')).toHaveCSS('background-color', 'rgb(20, 184, 166)');
  expect((await api(page, 'DELETE', `/api/categories/${made.id}`)).status).toBeLessThan(300);
  expectNoBrowserErrors(page);
});
