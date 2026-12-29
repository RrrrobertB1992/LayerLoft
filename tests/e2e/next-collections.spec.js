// The new Collections pages (issue #67): the list, New and Edit collection with smart
// rules, a collection's page with Add models, taking models out, Download ZIP and
// Delete, picking collections to make them private or delete them, Save search from
// the Models page, and both pages on a phone.
const { test, expect, expectNoBrowserErrors, api } = require('./support/test');
const { PHONE, expectFitsScreen } = require('./support/phone');

// Each test has its own models (tests run side by side), named with its own word.
async function makeModels(page, word) {
  await page.goto('/#/dashboard');
  const make = async name => {
    const res = await api(page, 'POST', '/api/models', { name, description: 'for a collections test' });
    expect(res.body && res.body.id, `${name} not made: ${JSON.stringify(res.body)}`).toBeTruthy();
    return res.body;
  };
  return { alpha: await make(`E2E ${word} Alpha`), beta: await make(`E2E ${word} Beta`) };
}

async function cleanUp(page, made, names) {
  const list = (await api(page, 'GET', '/api/projects')).body || [];
  for (const p of list) if (names.includes(p.name)) await api(page, 'DELETE', `/api/projects/${p.id}`);
  for (const m of [made.alpha, made.beta]) if (m && m.id) await api(page, 'DELETE', `/api/models/${m.id}`);
}

// A field is picked by typing its name in the box, which leaves only that choice.
const pick = async (page, box, item) => {
  const input = box.locator('input[type="text"]');
  await input.click();
  await input.fill(item);
  await page.locator('.v-overlay--active .v-list-item').filter({ hasText: item }).first().click();
};

test.describe('on a computer', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('a new collection gets models added, searched, taken out, renamed and deleted', async ({ page }) => {
    const made = await makeModels(page, 'Handpick');
    try {
      await page.goto('/next/#/collections');
      await page.locator('[data-test="collections-new"]').click();
      await page.locator('[data-test="collection-name"] input').fill('E2E Hand Collection');
      await page.locator('[data-test="collection-description"] textarea').fill('Picked by hand');
      await page.locator('[data-test="collection-save"]').click();
      await expect(page).toHaveURL(/#\/collections\/\d+$/);
      const id = Number(page.url().match(/collections\/(\d+)$/)[1]);
      await expect(page.locator('[data-test="collection-title"]')).toHaveText('E2E Hand Collection');
      await expect(page.locator('[data-test="collection-empty"]')).toContainText('No models in this collection yet');
      await expect(page.locator('[data-test="collection-download"]')).toHaveCount(0);

      // Add models ticks the ones that go in.
      await page.locator('[data-test="collection-add"]').click();
      // It finds models as the Models page does, a page at a time, and keeps ticks between searches.
      await page.locator('[data-test="pick-search"] input').fill('E2E Handpick Alpha');
      await expect(page.locator('[data-test="pick-count"]')).toHaveText('1 model found');
      await page.locator(`[data-test="pick-${made.alpha.id}"]`).click();
      await expect(page.locator(`[data-test="pick-${made.alpha.id}"]`)).toHaveAttribute('aria-pressed', 'true');
      await page.locator('[data-test="pick-search"] input').fill('E2E Handpick');
      await expect(page.locator('[data-test="pick-count"]')).toHaveText('2 models found');
      await expect(page.locator(`[data-test="pick-${made.alpha.id}"]`)).toHaveAttribute('aria-pressed', 'true');
      await page.locator(`[data-test="pick-${made.beta.id}"]`).click();
      await expect(page.locator('[data-test="pick-changes"]')).toHaveText('2 to add');
      await page.locator('[data-test="pick-save"]').click();
      const grid = page.locator('[data-test="collection-grid"]');
      await expect(grid.locator(`[data-test="model-card-${made.alpha.id}"]`)).toBeVisible();
      await expect(grid.locator(`[data-test="model-card-${made.beta.id}"]`)).toBeVisible();
      await expect(page.locator('[data-test="collection-stats"]')).toContainText('2 models');
      await expect(page.locator('[data-test="collection-download"]')).toHaveAttribute('href', `/api/projects/${id}/download`);

      // In this collection shows what it holds; unticking one there takes it out on Save.
      await page.locator('[data-test="collection-add"]').click();
      await page.locator('[data-test="pick-show-in"]').click();
      await expect(page.locator('[data-test="pick-count"]')).toHaveText('2 models');
      await page.getByRole('button', { name: 'Cancel' }).click();

      // The search finds models in the collection.
      await page.locator('[data-test="collection-search"] input').fill('Handpick Alpha');
      await expect(grid.locator(`[data-test="model-card-${made.beta.id}"]`)).toHaveCount(0);
      await page.locator('[data-test="collection-search"] input').fill('');

      // A card's menu takes its model out; the model stays in the library.
      await grid.locator(`[data-test="model-card-${made.beta.id}"] [data-test="card-more"]`).click();
      await page.locator('[data-test="card-remove"]').click();
      await page.locator('[data-test="collection-remove-yes"]').click();
      await expect(grid.locator(`[data-test="model-card-${made.beta.id}"]`)).toHaveCount(0);
      await expect(page.locator('[data-test="collection-stats"]')).toContainText('1 model');
      expect((await api(page, 'GET', `/api/models/${made.beta.id}`)).status).toBe(200);

      // Picking models shows what can be done with them.
      await page.locator('[data-test="collection-select"]').click();
      await grid.locator(`[data-test="model-card-${made.alpha.id}"]`).click();
      await expect(page.locator('[data-test="collection-bulk"]')).toContainText('1 model');
      await expect(page.locator('[data-test="collection-copy"]')).toBeVisible();
      await page.locator('[data-test="collection-clear"]').click();

      // Edit renames it, and the sidebar lists it.
      await page.locator('[data-test="collection-edit"]').click();
      await page.locator('[data-test="collection-name"] input').fill('E2E Hand Collection Renamed');
      await page.locator('[data-test="collection-save"]').click();
      await expect(page.locator('[data-test="collection-title"]')).toHaveText('E2E Hand Collection Renamed');
      await expect(page.locator('[data-test="nav-collections"]')).toContainText('E2E Hand Collection Renamed');

      // Delete goes back to Collections; the model stays.
      await page.locator('[data-test="collection-delete"]').click();
      await page.locator('[data-test="collection-delete-yes"]').click();
      await expect(page).toHaveURL(/#\/collections$/);
      await expect(page.locator(`[data-test="collection-card-${id}"]`)).toHaveCount(0);
      expect((await api(page, 'GET', `/api/models/${made.alpha.id}`)).status).toBe(200);
      expectNoBrowserErrors(page);
    } finally {
      await cleanUp(page, made, ['E2E Hand Collection', 'E2E Hand Collection Renamed']);
    }
  });

  test('a smart collection fills itself from its rules; the list finds, picks and makes collections private', async ({ page }) => {
    const made = await makeModels(page, 'Smartrule');
    try {
      await page.goto('/next/#/collections');
      await page.locator('[data-test="collections-new"]').click();
      await page.locator('[data-test="collection-name"] input').fill('E2E Smart Collection');
      await page.locator('[data-test="collection-kind-smart"] input').check();
      const rule = page.locator('[data-test="smart-rule-0"]');
      await pick(page, rule.locator('[data-test="smart-field"]'), 'Search text');
      await rule.locator('[data-test="smart-value"] input').fill('E2E Smartrule');
      await expect(page.locator('[data-test="smart-count"]')).toHaveText('2 models match');
      // Add rule and its remove button.
      await page.locator('[data-test="smart-add"]').click();
      await expect(page.locator('[data-test="smart-rule-1"]')).toBeVisible();
      await page.locator('[data-test="smart-rule-1"] [data-test="smart-remove"]').click();
      await expect(page.locator('[data-test="smart-rule-1"]')).toHaveCount(0);
      await page.locator('[data-test="collection-save"]').click();
      await expect(page).toHaveURL(/#\/collections\/\d+$/);
      const id = Number(page.url().match(/collections\/(\d+)$/)[1]);
      await expect(page.locator('[data-test="collection-rules"]')).toHaveText(/All of: Search text finds the model E2E Smartrule/);
      await expect(page.locator('[data-test="collection-add"]')).toHaveCount(0);
      await expect(page.locator(`[data-test="collection-grid"] [data-test="model-card-${made.alpha.id}"]`)).toBeVisible();
      await expect(page.locator('[data-test="collection-select"]')).toHaveCount(0);

      // On the list: the smart mark, the search, picking and Make private.
      await page.locator('[data-test="collection-back"]').click();
      const card = page.locator(`[data-test="collection-card-${id}"]`);
      await expect(card.locator('[data-test="collection-smart"]')).toBeVisible();
      await expect(card).toContainText('2 models');
      await page.locator('[data-test="collections-search"] input').fill('E2E Smart');
      await expect(page.locator('[data-test="collections-grid"] .v-card')).toHaveCount(1);
      await page.locator('[data-test="collections-select"]').click();
      await card.click();
      await expect(card).toHaveAttribute('data-picked', 'true');
      await expect(page).toHaveURL(/#\/collections$/);
      await page.locator('[data-test="collections-private"]').click();
      await expect(card.locator('[data-test="collection-private"]')).toBeVisible();

      // Delete from the list.
      await page.locator('[data-test="collections-select"]').click();
      await card.click();
      await page.locator('[data-test="collections-delete"]').click();
      await page.locator('[data-test="collections-delete-yes"]').click();
      await expect(card).toHaveCount(0);
      expectNoBrowserErrors(page);
    } finally {
      await cleanUp(page, made, ['E2E Smart Collection']);
    }
  });

  test('Save search on the Models page opens New collection on a smart collection with those filters', async ({ page }) => {
    await page.goto('/next/#/models?search=E2E%20Nothing%20Here');
    await page.locator('[data-test="models-save-search"]').click();
    await expect(page.locator('[data-test="collection-name"] input')).toHaveValue('E2E Nothing Here');
    await expect(page.locator('[data-test="collection-kind-smart"] input')).toBeChecked();
    await expect(page.locator('[data-test="smart-rule-0"] [data-test="smart-value"] input')).toHaveValue('E2E Nothing Here');
    await expect(page.locator('[data-test="smart-count"]')).toHaveText('0 models match');
    await expect(page).toHaveURL(/#\/collections$/);
    await page.getByRole('button', { name: 'Cancel' }).click();
    expectNoBrowserErrors(page);
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

  test('Collections and a collection\'s page fit the screen', async ({ page }) => {
    const made = await makeModels(page, 'Phonecoll');
    try {
      const made1 = (await api(page, 'POST', '/api/projects', { name: 'E2E Phone Collection', description: 'For the phone', visibility: 'public' })).body;
      await api(page, 'POST', `/api/projects/${made1.id}/models/bulk`, { model_ids: [made.alpha.id, made.beta.id] });
      await page.goto('/next/#/collections');
      await expect(page.locator(`[data-test="collection-card-${made1.id}"]`)).toBeVisible();
      await expectFitsScreen(page, 'Collections');
      await page.locator(`[data-test="collection-card-${made1.id}"]`).tap();
      await expect(page.locator('[data-test="collection-title"]')).toHaveText('E2E Phone Collection');
      const a = page.locator(`[data-test="model-card-${made.alpha.id}"]`);
      const b = page.locator(`[data-test="model-card-${made.beta.id}"]`);
      await expect(a).toBeVisible();
      await expect(b).toBeVisible();
      expect(Math.round((await a.boundingBox()).y)).toBe(Math.round((await b.boundingBox()).y));
      await expectFitsScreen(page, 'A collection');
      // Add models fills the screen and fits it.
      await page.locator('[data-test="collection-add"]').tap();
      await expect(page.locator('[data-test="pick-list"]')).toBeVisible();
      await expect(page.locator('[data-test="pick-count"]')).toHaveText(/models? found/);
      await expectFitsScreen(page, 'Add models');
      await page.getByRole('button', { name: 'Cancel' }).tap();
      // Picking on a phone, with the bar above the tab bar.
      await page.locator('[data-test="collection-select"]').tap();
      await a.tap();
      const bar = await page.locator('[data-test="collection-bulk"]').boundingBox();
      expect(bar.x).toBeGreaterThanOrEqual(0);
      expect(bar.x + bar.width).toBeLessThanOrEqual(PHONE.width);
      await expectFitsScreen(page, 'A collection while picking');
      expectNoBrowserErrors(page);
    } finally {
      await cleanUp(page, made, ['E2E Phone Collection']);
    }
  });
});
