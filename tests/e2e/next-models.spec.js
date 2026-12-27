// The new front end's Models page (issue #67): a grid of cards with search, category,
// tag and order, the card size and card details from each person's look, and Show
// more. Checked on a computer and on a phone (a Galaxy S26, 360 x 780).
const { test, expect, expectNoBrowserErrors, api } = require('./support/test');
const { PHONE, expectFitsScreen } = require('./support/phone');

const RESET_LOOK = { grid_size: null, card_file_count: null, card_format_badges: null, card_print_status: null };

async function makeModels(page) {
  await page.goto('/#/dashboard');
  const category = (await api(page, 'POST', '/api/categories', { name: 'E2E Grid Category', color: '#f97316' })).body;
  const alpha = (await api(page, 'POST', '/api/models', { name: 'E2E Grid Alpha', description: 'first', category_id: category.id })).body;
  const beta = (await api(page, 'POST', '/api/models', { name: 'E2E Grid Beta', description: 'second' })).body;
  return { category, alpha, beta };
}

async function removeModels(page, made) {
  await api(page, 'DELETE', `/api/models/${made.alpha.id}`);
  await api(page, 'DELETE', `/api/models/${made.beta.id}`);
  await api(page, 'DELETE', `/api/categories/${made.category.id}`);
}

const pick = async (page, select, item) => {
  await select.click();
  await page.locator('.v-overlay--active .v-list-item').filter({ hasText: item }).first().click();
};

test.describe('on a computer', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('the grid finds models by search and category, orders them, and opens a model', async ({ page }) => {
    const made = await makeModels(page);
    try {
      await page.goto('/next/#/models?search=E2E%20Grid');
      const grid = page.locator('[data-test="models-grid"]');
      await expect(grid.locator(`[data-test="model-card-${made.alpha.id}"]`)).toBeVisible();
      await expect(grid.locator(`[data-test="model-card-${made.beta.id}"]`)).toBeVisible();
      await expect(page.locator('[data-test="models-count"]')).toHaveText('2 models');
      await expect(grid.locator(`[data-test="model-card-${made.alpha.id}"]`)).toContainText('E2E Grid Category');
      await expect(grid.locator(`[data-test="model-card-${made.alpha.id}"]`)).toHaveAttribute('href', `/#/models/${made.alpha.id}`);

      // Ordered by name, Alpha comes first.
      await pick(page, page.locator('[data-test="models-sort"]'), 'Name');
      await expect(page).toHaveURL(/sort=name/);
      await expect(grid.locator('[data-test^="model-card-"]').first()).toContainText('E2E Grid Alpha');

      // Search narrows the list, and the address keeps it.
      await page.locator('[data-test="models-search"] input').fill('E2E Grid Beta');
      await expect(page).toHaveURL(/search=E2E(\+|%20)Grid(\+|%20)Beta/);
      await expect(page.locator('[data-test="models-count"]')).toHaveText('1 model');
      await expect(grid.locator(`[data-test="model-card-${made.alpha.id}"]`)).toHaveCount(0);
      // The page stays while the search changes: the box keeps what is typed and the
      // cursor, and the cards aren't emptied and read again from nothing.
      await expect(page.locator('[data-test="models-search"] input')).toBeFocused();
      await page.locator('[data-test="models-search"] input').pressSequentially(' x');
      await expect(page).toHaveURL(/search=E2E(\+|%20)Grid(\+|%20)Beta(\+|%20)x/);
      await expect(page.locator('[data-test="models-search"] input')).toBeFocused();
      await expect(page.locator('[data-test="models-search"] input')).toHaveValue('E2E Grid Beta x');
      await page.locator('[data-test="models-search"] input').fill('E2E Grid Beta');
      await expect(page.locator('[data-test="models-count"]')).toHaveText('1 model');

      // A category in the menu shows its models: the search box empties with it.
      await page.locator('.app-nav__category').filter({ hasText: 'E2E Grid Category' }).click();
      await expect(page).toHaveURL(new RegExp(`category=${made.category.id}$`));
      await expect(page.locator('[data-test="models-search"] input')).toHaveValue('');
      await expect(grid.locator(`[data-test="model-card-${made.alpha.id}"]`)).toBeVisible();

      // Back from another page shows the same cards at once, before they are read again.
      await page.goto('/next/#/settings');
      await page.route('**/api/models?*', async route => { await new Promise(r => setTimeout(r, 1500)); await route.fallback(); });
      await page.goBack();
      await expect(grid.locator(`[data-test="model-card-${made.alpha.id}"]`)).toBeVisible({ timeout: 1000 });
      await expect(page.locator('[data-test="page-loading"]')).toHaveCount(0);
      await page.unroute('**/api/models?*');

      // A category from the menu's link opens with its name as the title.
      await page.goto(`/next/#/models?category=${made.category.id}`);
      await expect(page.getByRole('heading', { name: 'E2E Grid Category' })).toBeVisible();
      await expect(grid.locator(`[data-test="model-card-${made.alpha.id}"]`)).toBeVisible();
      await expect(grid.locator(`[data-test="model-card-${made.beta.id}"]`)).toHaveCount(0);
      expectNoBrowserErrors(page);
    } finally {
      await removeModels(page, made);
    }
  });

  test('each person\'s look decides the card size and what the cards show', async ({ page }) => {
    const made = await makeModels(page);
    try {
      await api(page, 'PUT', '/api/me/look', { look: { grid_size: 'large', card_file_count: false } });
      await page.goto('/next/#/models?search=E2E%20Grid');
      const card = page.locator(`[data-test="model-card-${made.alpha.id}"]`);
      await expect(card).toBeVisible();
      await expect(card.locator('[data-test="card-file-count"]')).toHaveCount(0);
      expect((await card.boundingBox()).width).toBeGreaterThanOrEqual(270);

      await api(page, 'PUT', '/api/me/look', { look: { grid_size: 'compact', card_file_count: true } });
      await page.reload();
      await expect(card.locator('[data-test="card-file-count"]')).toBeVisible();
      expect((await card.boundingBox()).width).toBeLessThan(270);
      expectNoBrowserErrors(page);
    } finally {
      await api(page, 'PUT', '/api/me/look', { look: RESET_LOOK });
      await removeModels(page, made);
    }
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

  test('the Models page fits the screen with two cards in a row', async ({ page }) => {
    const made = await makeModels(page);
    try {
      await page.goto('/next/#/models?search=E2E%20Grid');
      const a = page.locator(`[data-test="model-card-${made.alpha.id}"]`);
      const b = page.locator(`[data-test="model-card-${made.beta.id}"]`);
      await expect(a).toBeVisible();
      await expect(b).toBeVisible();
      const boxA = await a.boundingBox();
      const boxB = await b.boundingBox();
      expect(Math.round(boxA.y)).toBe(Math.round(boxB.y));
      await expectFitsScreen(page, 'Models');
      expectNoBrowserErrors(page);
    } finally {
      await removeModels(page, made);
    }
  });
});
