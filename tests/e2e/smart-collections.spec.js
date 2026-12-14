// Smart collections (#53): making one with the rule builder and its live count,
// opening it and seeing the models its rules find, a new matching model showing up
// by itself, no add or remove buttons for it, and "Save search as smart collection"
// on the Models page. The sidebar and the collection cards mark smart collections.
const { test, expect, expectNoBrowserErrors, toasts, modal, api } = require('./support/test');

/** Makes a model with the API (no files), with tags, and returns its id. */
async function makeModel(page, name, tags) {
  const res = await api(page, 'POST', '/api/models', { name, tags: tags.map(t => `NEW:${t}`) });
  expect(res.status, `creating ${name}: ${JSON.stringify(res.body)}`).toBe(201);
  return res.body.id;
}

test('make a smart collection with the rule builder, see its live count, and it fills itself', async ({ page }) => {
  await page.goto('/#/dashboard');
  const one = await makeModel(page, 'E2E Smart One', ['e2esmart']);
  const two = await makeModel(page, 'E2E Smart Two', ['e2esmart']);
  const other = await makeModel(page, 'E2E Not Smart', ['e2eplain']);
  // Load the page again so the rule builder lists the new tags.
  await page.goto('/#/collections');
  await page.reload();

  await page.getByRole('button', { name: '+ New Collection' }).click();
  const dialog = modal(page);
  await expect(dialog.locator('#modal-title')).toHaveText('New Collection');
  await dialog.locator('input[name="name"]').fill('E2E Smart Collection');
  await expect(dialog.locator('#smart-rules-section')).toBeHidden();
  await dialog.locator('input[name="kind"][value="smart"]').check();
  await expect(dialog.locator('#smart-rules-section')).toBeVisible();

  // Rule: Tag name contains "e2esmart". The count under the rules follows the typing.
  const row = dialog.locator('.smart-rule-row').first();
  await expect(row.locator('select[name="smart_field"]')).toHaveValue('tag');
  await row.locator('select[name="smart_op"]').selectOption('contains');
  await row.locator('input[name="smart_value"]').fill('e2esmart');
  await expect(dialog.locator('#smart-rules-count')).toHaveText('2 models match');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(toasts(page)).toContainText('Collection created');

  // The card and the sidebar mark it as a smart collection, with the count its rules find.
  const card = page.locator('#collections-grid .collection-card').filter({ hasText: 'E2E Smart Collection' });
  await expect(card.locator('.smart-collection-icon')).toBeVisible();
  await expect(card.locator('.model-card-meta')).toHaveText('2 models');
  const id = Number(await card.getAttribute('data-collection-id'));
  await expect(page.locator(`#sidebar-collections-list a[href="#/projects/${id}"] .smart-collection-icon`)).toBeVisible();

  // Opened, it holds the two tagged models, says what its rules are, and has no buttons
  // for adding or removing models.
  await card.locator('.collection-card-title').click();
  await expect(page).toHaveURL(new RegExp(`#/projects/${id}$`));
  const grid = page.locator('#collection-models-grid');
  await expect(grid.locator('.model-card')).toHaveCount(2);
  await expect(grid.locator(`.model-card[data-model-id="${one}"]`)).toBeVisible();
  await expect(grid.locator(`.model-card[data-model-id="${two}"]`)).toBeVisible();
  await expect(grid.locator(`.model-card[data-model-id="${other}"]`)).toHaveCount(0);
  await expect(page.locator('.smart-rules-summary')).toContainText('Tag name contains e2esmart');
  await expect(page.getByRole('button', { name: '+ Add Models' })).toHaveCount(0);
  await expect(grid.locator('.btn-collection-action')).toHaveCount(0);
  await expect(grid.locator('button[aria-label="Remove from this collection"]')).toHaveCount(0);

  // A new model with the tag is in it the next time it is opened.
  const three = await makeModel(page, 'E2E Smart Three', ['e2esmart']);
  await page.reload();
  await expect(grid.locator('.model-card')).toHaveCount(3);
  await expect(grid.locator(`.model-card[data-model-id="${three}"]`)).toBeVisible();

  // Edit shows its rules in the builder, with the count.
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(dialog.locator('#modal-title')).toHaveText('Edit Collection');
  await expect(dialog.locator('input[name="smart_value"]')).toHaveValue('e2esmart');
  await expect(dialog.locator('#smart-rules-count')).toHaveText('3 models match');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // The "Add to collection" list of a model does not offer the smart collection.
  await page.goto(`/#/models?search=${encodeURIComponent('E2E Not Smart')}`);
  const otherCard = page.locator(`#models-grid .model-card[data-model-id="${other}"]`);
  await otherCard.hover();
  await otherCard.locator('button[title="Add to collection"]').click();
  await expect(dialog.locator('#modal-title')).toHaveText('Manage Collections');
  await expect(dialog.locator(`input[name="project_ids"][value="${id}"]`)).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expectNoBrowserErrors(page);
});

test('save a Models page search as a smart collection', async ({ page }) => {
  await page.goto('/#/dashboard');
  await makeModel(page, 'E2E Saved A', ['e2esaved']);
  await makeModel(page, 'E2E Saved B', ['e2esaved']);

  await page.goto('/#/models?search=e2esaved');
  await expect(page.locator('#models-grid .model-card')).toHaveCount(2);
  await page.locator('#save-smart-search-btn').click();
  const dialog = modal(page);
  await expect(dialog.locator('#modal-title')).toHaveText('New Collection');
  await expect(dialog.locator('input[name="kind"][value="smart"]')).toBeChecked();
  await expect(dialog.locator('input[name="name"]')).toHaveValue('e2esaved');
  await expect(dialog.locator('select[name="smart_field"]').first()).toHaveValue('search');
  await expect(dialog.locator('#smart-rules-count')).toHaveText('2 models match');
  await dialog.locator('input[name="name"]').fill('E2E Saved Search');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(toasts(page)).toContainText('Collection created');

  // The sidebar lists it with the smart icon, and it opens with the same models.
  const link = page.locator('#sidebar-collections-list a').filter({ hasText: 'E2E Saved Search' });
  await expect(link.locator('.smart-collection-icon')).toBeVisible();
  await link.click();
  await expect(page.locator('#collection-models-grid .model-card')).toHaveCount(2);
  await expect(page.locator('#collection-models-grid')).toContainText('E2E Saved A');
  await expect(page.locator('#collection-models-grid')).toContainText('E2E Saved B');
  expectNoBrowserErrors(page);
});
