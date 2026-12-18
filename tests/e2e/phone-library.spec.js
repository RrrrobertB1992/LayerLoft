// The top bar, the Models page and the buttons you tap, on a phone (issue #175).
const { test, expect, expectNoBrowserErrors, api, createModel, modal } = require('./support/test');
const { PHONE, expectFitsScreen } = require('./support/phone');

test.use({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

test('the top bar, the Models filters and the footer fit a phone', async ({ page }) => {
  await page.goto('/#/dashboard');
  await createModel(page, { name: 'E2E Phone Library Model', files: ['cube.stl'], variant: 'phone-library' });

  await page.goto('/#/models');
  await expect(page.locator('#models-grid .model-card').first()).toBeVisible();
  await expectFitsScreen(page, 'Models');

  // Top bar: no Ctrl K on a phone, a usable search box and New Model on one line.
  await expect(page.locator('.search-shortcut')).toBeHidden();
  const search = await page.locator('.topbar-search-wrapper').boundingBox();
  expect(search.width, 'the search box gets the room that is left').toBeGreaterThan(150);
  const newModel = await page.locator('.topbar-actions').getByRole('button', { name: 'New Model' }).boundingBox();
  expect(newModel.height, 'New Model is on one line').toBeLessThan(40);

  // The filters are two to a row, and the first model shows on the first screen.
  const category = await page.locator('#filter-category').boundingBox();
  const tag = await page.locator('#filter-tag').boundingBox();
  expect(Math.round(tag.y), 'Tags is beside Categories').toBe(Math.round(category.y));
  expect(tag.x, 'Tags is to the right of Categories').toBeGreaterThan(category.x + category.width - 1);
  const firstCard = await page.locator('#models-grid .model-card').first().boundingBox();
  expect(firstCard.y, 'the first model starts on the first screen').toBeLessThan(PHONE.height);

  // The footer links are big enough to tap.
  const whatsNew = await page.locator('.app-footer .footer-link').first().boundingBox();
  expect(whatsNew.height, "What's New is big enough to tap").toBeGreaterThanOrEqual(32);

  expectNoBrowserErrors(page);
});

test('on a touch screen the card tick box shows and ticks without opening the model', async ({ page }) => {
  await page.goto('/#/models');
  const card = page.locator('#models-grid .model-card').first();
  await expect(card).toBeVisible();
  const box = card.locator('.model-card-checkbox');
  // No mouse to rest on the card: the tick box shows anyway, big enough to tap.
  await expect(box).toHaveCSS('opacity', '1');
  const size = await box.boundingBox();
  expect(size.width).toBeGreaterThanOrEqual(28);
  await expect(card.locator('.model-card-hover-actions')).toHaveCSS('opacity', '1');
  await box.tap();
  await expect(card).toHaveClass(/selected/);
  await expect(page).toHaveURL(/#\/models$/);
  await expect(page.locator('#bulk-action-bar-container .bulk-action-bar.active')).toBeVisible();
  // A second tap unticks it.
  await box.tap();
  await expect(card).not.toHaveClass(/selected/);
  await expect(page.locator('#bulk-action-bar-container .bulk-action-bar.active')).toHaveCount(0);
  expectNoBrowserErrors(page);
});

test('Add Models to Collection shows whole names, and small buttons are big enough to tap', async ({ page }) => {
  await page.goto('/#/dashboard');
  const collection = await api(page, 'POST', '/api/projects', { name: 'E2E Phone Picker', description: '', visibility: 'private' });
  expect(collection.status).toBeLessThan(300);

  // The sidebar's + New Collection button.
  await page.locator('.mobile-menu-btn').click();
  const newCollection = await page.locator('#sidebar-collections-group button[title="New Collection"]').boundingBox();
  expect(newCollection.height, '+ New Collection is big enough to tap').toBeGreaterThanOrEqual(28);
  await page.evaluate(() => App.toggleMobileSidebar(false));

  await page.goto(`/#/projects/${collection.body.id}`);
  await page.getByRole('button', { name: '+ Add Models' }).click();
  const dialog = modal(page);
  await expect(dialog.locator('#modal-title')).toHaveText('Add Models to Collection');
  const name = dialog.locator('.collection-model-picker-item span').first();
  await expect(name).toBeVisible();
  const nameBox = await name.boundingBox();
  expect(nameBox.width, 'a model name gets most of the row').toBeGreaterThan(150);
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // Write and Preview in the New Model dialog.
  await page.locator('.topbar-actions').getByRole('button', { name: 'New Model' }).click();
  await expect(dialog.locator('#modal-title')).toHaveText('New Model');
  for (const id of ['#desc-tab-write', '#desc-tab-preview']) {
    const button = await dialog.locator(id).boundingBox();
    expect(button.height, `${id} is big enough to tap`).toBeGreaterThanOrEqual(28);
  }
  await page.evaluate(() => App.closeModal());

  await api(page, 'DELETE', `/api/projects/${collection.body.id}`);
  expectNoBrowserErrors(page);
});
