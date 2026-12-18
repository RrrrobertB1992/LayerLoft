// LayerLoft on a phone (issue #175), at the size of a Samsung Galaxy S26: 360 x 780
// CSS pixels at 3 device pixels each, with touch and the phone's zoom rules. When anything on a page is
// wider than the screen, Chrome on a phone shrinks the whole page to fit it and all
// the text gets small, so these tests check that each page fits the screen.
const { test, expect, expectNoBrowserErrors, createModel } = require('./support/test');
const { PHONE, expectFitsScreen, expectInsideScreen } = require('./support/phone');
test.use({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

test('the Dashboard, Folders view and My Profile fit a phone screen', async ({ page }) => {
  // Something to show on the Dashboard and in the Folders view, added on the phone.
  await page.goto('/#/dashboard');
  await createModel(page, { name: 'E2E Phone Fit Model With A Long Name', files: ['cube.stl'], variant: 'phone-fit' });

  await page.goto('/#/dashboard');
  await expect(page.locator('.dashboard-panels')).toBeVisible();
  await expectFitsScreen(page, 'Dashboard');
  // The panels are one under another, not side by side.
  const panels = page.locator('.dashboard-panels > .glass-panel');
  const first = await panels.nth(0).boundingBox();
  const second = await panels.nth(1).boundingBox();
  expect(second.y, 'Recent Prints is under Recent Models').toBeGreaterThan(first.y + first.height - 1);
  await expectInsideScreen(panels.nth(1), 'the Recent Prints panel');

  // Folders view: the top level, and inside a category.
  await page.goto('/#/models');
  await expect(page.locator('#view-mode-folders')).toBeVisible();
  await expectFitsScreen(page, 'Models');
  await page.locator('#view-mode-folders').click();
  await expect(page.locator('#browse-counter')).toBeVisible();
  await expectFitsScreen(page, 'Folders view');
  await expectInsideScreen(page.locator('#browse-search'), 'the Filter this folder box');
  // The folders are under the folder tree, at full width, not squeezed beside it.
  const tree = await page.locator('#browse-tree').boundingBox();
  const content = await page.locator('#browse-content').boundingBox();
  expect(content.y, 'the folders are under the tree').toBeGreaterThan(tree.y + tree.height - 1);
  expect(content.width, 'the folders use the width of the screen').toBeGreaterThan(PHONE.width - 60);
  await page.locator('#browse-content .model-card[data-path]').first().click();
  await expect(page).toHaveURL(/#\/models\?path=/);
  await expect(page.locator('#browse-counter')).toBeVisible();
  await expectFitsScreen(page, 'a folder in the Folders view');
  await page.locator('#view-mode-grid').click();
  await expect(page.locator('#models-grid')).toBeVisible();

  await page.goto('/#/profile');
  await expect(page.locator('.tab-btn[data-tab="api"]')).toBeVisible();
  await expectFitsScreen(page, 'My Profile');
  await expectInsideScreen(page.locator('.tab-btn[data-tab="api"]'), 'the API & Integrations tab');

  expectNoBrowserErrors(page);
});

test('a message and the selection bar stay on a phone screen', async ({ page }) => {
  await page.goto('/#/dashboard');
  await expect(page.locator('.dashboard-panels')).toBeVisible();
  await page.evaluate(() => App.toast('A longer message that says something happened, to see that it wraps', 'success'));
  const message = page.locator('#toast-container .toast').last();
  await expect(message).toBeVisible();
  await expectInsideScreen(message, 'the message');
  await expectFitsScreen(page, 'Dashboard with a message');

  // Ticking a model shows the selection bar with every button on the screen.
  await page.goto('/#/models');
  const card = page.locator('#models-grid .model-card').first();
  await expect(card).toBeVisible();
  // By now the other tests have added more models than fit on a page, so the page
  // buttons under the grid show too.
  await expectFitsScreen(page, 'Models');
  await card.locator('.model-card-checkbox').click({ force: true });
  const bar = page.locator('#bulk-action-bar-container .bulk-action-bar.active');
  await expect(bar).toBeVisible();
  await expect(bar.locator('.bulk-count')).toHaveText('1 item selected');
  await expectInsideScreen(bar, 'the selection bar');
  for (const name of ['Tag', 'Delete', 'Clear']) {
    const button = bar.getByRole('button', { name });
    await expect(button).toBeInViewport({ ratio: 1 });
    await expectInsideScreen(button, `the ${name} button`);
  }
  await expectFitsScreen(page, 'Models with the selection bar');
  await bar.getByRole('button', { name: 'Clear' }).click();
  await expect(page.locator('#bulk-action-bar-container .bulk-action-bar.active')).toHaveCount(0);

  expectNoBrowserErrors(page);
});
