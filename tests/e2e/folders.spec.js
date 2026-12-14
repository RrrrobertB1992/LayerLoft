// The Folders view: one folder per category, one per model, and back to the grid.
const { test, expect, expectNoBrowserErrors, api, createModel } = require('./support/test');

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
