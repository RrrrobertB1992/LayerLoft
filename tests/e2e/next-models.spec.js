// The new front end's Models page (issue #67): a grid of cards with search, category,
// tag and order, the card size and card details from each person's look, and Show
// more. Checked on a computer and on a phone (a Galaxy S26, 360 x 780).
const { test, expect, expectNoBrowserErrors, api, createModel } = require('./support/test');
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
      await expect(grid.locator(`[data-test="model-card-${made.alpha.id}"]`)).toHaveAttribute('href', `#/models/${made.alpha.id}`);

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

  test('like the mockup, with every part of today\'s Models page: filters, file types, List, picking models and the actions on them', async ({ page }) => {
    const made = await makeModels(page);
    try {
      await page.goto('/next/#/models?search=E2E%20Grid');
      const grid = page.locator('[data-test="models-grid"]');
      const alpha = grid.locator(`[data-test="model-card-${made.alpha.id}"]`);
      const beta = grid.locator(`[data-test="model-card-${made.beta.id}"]`);
      await expect(alpha).toBeVisible();

      // Ctrl+K goes to the search box.
      await page.locator('body').click({ position: { x: 5, y: 5 } });
      await page.keyboard.press('Control+k');
      await expect(page.locator('[data-test="models-search"] input')).toBeFocused();

      // New model, Add from link, Import Folder and Check Library open on today's page.
      await expect(page.locator('[data-test="models-new"]')).toHaveAttribute('href', '/#/models?do=new');
      await expect(page.locator('[data-test="models-add-link"]')).toHaveAttribute('href', '/#/models?do=link');
      await page.locator('[data-test="models-more-actions"]').click();
      await expect(page.locator('[data-test="models-import"]')).toHaveAttribute('href', /\/#\/models\?search=E2E\+Grid&do=import$/);
      await expect(page.locator('[data-test="models-check"]')).toBeVisible();
      await page.keyboard.press('Escape');

      // The filter chips: no category shows Beta only; Printed shows neither.
      await page.locator('[data-test="models-category"]').click();
      await page.locator('[data-test="models-category-list"] .v-list-item').filter({ hasText: 'No category' }).click();
      await expect(page).toHaveURL(/category=uncategorized/);
      await expect(alpha).toHaveCount(0);
      await expect(beta).toBeVisible();
      await expect(page.locator('[data-test="models-category"]')).toContainText('Category: No category');
      // Save search makes a smart collection from these filters, on the new Collections page.
      await expect(page.locator('[data-test="models-save-search"]')).toHaveAttribute('href', /^#\/collections\?save=1.*category=uncategorized/);
      await page.locator('[data-test="models-printed"]').click();
      await page.locator('[data-test="models-printed-list"] .v-list-item').filter({ hasText: /^Printed$/ }).click();
      await expect(page.locator('[data-test="models-empty"]')).toBeVisible();
      await page.locator('[data-test="models-clear"]').click();
      await expect(page).not.toHaveURL(/printed|category|search/);
      await page.locator('[data-test="models-search"] input').fill('E2E Grid');
      await expect(page.locator('[data-test="models-count"]')).toHaveText('2 models');

      // A file type shows only models with such a file (these have none).
      await page.locator('[data-test="models-format-stl"]').click();
      await expect(page).toHaveURL(/format=stl/);
      await expect(page.locator('[data-test="models-empty"]')).toBeVisible();
      await page.locator('[data-test="models-format-stl"]').click();
      await expect(page).not.toHaveURL(/format=/);
      await expect(alpha).toBeVisible();

      // A card's category shows that category.
      await alpha.locator('[data-test="card-category"]').click();
      await expect(page).toHaveURL(new RegExp(`category=${made.category.id}`));
      await page.goto('/next/#/models?search=E2E%20Grid');
      await expect(alpha).toBeVisible();

      // List view shows rows, and is remembered.
      await page.locator('[data-test="models-view-list"]').click();
      await expect(grid).toHaveClass(/models__grid--list/);
      await expect(alpha).toHaveClass(/card--list/);
      await page.reload();
      await expect(grid).toHaveClass(/models__grid--list/);
      await page.locator('[data-test="models-view-grid"]').click();
      await expect(grid).not.toHaveClass(/models__grid--list/);

      // The card's menu: Quick 3D preview (no 3D file here), Add to collection and Download.
      await alpha.locator('[data-test="card-more"]').click();
      await expect(page.locator('[data-test="card-download"]')).toHaveAttribute('href', `/api/models/${made.alpha.id}/download`);
      await page.locator('[data-test="card-preview"]').click();
      await expect(page.locator('[data-test="quick-preview"]')).toContainText('no 3D file');
      await page.keyboard.press('Escape');

      // Picking models: Select, then a click picks instead of opening; Select all picks both.
      await page.locator('[data-test="models-select"]').click();
      await alpha.click();
      await expect(alpha).toHaveAttribute('data-selected', 'true');
      await expect(page).toHaveURL(/#\/models\?/);
      await expect(page.locator('[data-test="models-bulk"]')).toContainText('1 model');
      await page.locator('[data-test="models-select-all"]').click();
      await expect(page.locator('[data-test="models-bulk"]')).toContainText('2 models');

      // Tag both, then set their category, from the bar.
      await page.locator('[data-test="bulk-tag"]').click();
      await page.locator('[data-test="bulk-tags"] input').fill('e2e-bulk-tag');
      await page.locator('[data-test="bulk-tags"] input').press('Enter');
      await page.locator('[data-test="bulk-apply"]').click();
      await expect(page.locator('[data-test="notice"]')).toContainText('Updated the tags of 2 models');
      expect((await api(page, 'GET', `/api/models/${made.beta.id}`)).body.tags.map(t => t.name)).toContain('e2e-bulk-tag');
      await expect(page.locator('[data-test="models-bulk"]')).toHaveCount(0);

      await page.locator('[data-test="models-select"]').click();
      await page.locator('[data-test="models-select-all"]').click();
      await page.locator('[data-test="bulk-category"]').click();
      await pick(page, page.locator('[data-test="bulk-category-pick"]'), 'E2E Grid Category');
      await page.locator('[data-test="bulk-apply"]').click();
      await expect(page.locator('[data-test="notice"]')).toContainText('Updated the category of 2 models');
      expect((await api(page, 'GET', `/api/models/${made.beta.id}`)).body.category_id).toBe(made.category.id);

      // Delete asks first, and says the originals are never deleted.
      await page.locator('[data-test="models-select"]').click();
      await beta.click();
      await page.locator('[data-test="bulk-delete"]').click();
      await expect(page.locator('[data-test="dialog-delete-models"]')).toContainText('never deleted');
      await page.getByRole('button', { name: 'Cancel' }).click();
      await page.locator('[data-test="bulk-clear"]').click();
      await expect(page.locator('[data-test="models-bulk"]')).toHaveCount(0);
      expectNoBrowserErrors(page);
    } finally {
      const tag = ((await api(page, 'GET', '/api/tags')).body || []).find(t => t.name === 'e2e-bulk-tag');
      await removeModels(page, made);
      if (tag) await api(page, 'DELETE', `/api/tags/${tag.id}`);
    }
  });

  test('the Folders view has today\'s folders, tree, files and actions, and cards with no picture get one drawn', async ({ page }) => {
    const id = await createModel(page, { name: 'E2E Folders Cube', files: ['cube.stl'], variant: 'next-folders' });
    try {
      // A card with no picture gets one drawn from its 3D file (the picture the model
      // has already is left out of the list here, so the card has none).
      await page.route('**/api/models?*', async route => {
        const res = await route.fetch();
        const body = await res.json();
        for (const m of body.models || []) if (m.id === id) m.thumbnail = null;
        await route.fulfill({ response: res, json: body });
      });
      await page.goto('/next/#/models?search=E2E%20Folders%20Cube');
      const card = page.locator(`[data-test="model-card-${id}"]`);
      await expect(card.locator('[data-test="card-drawn"]')).toBeVisible({ timeout: 30000 });
      await page.unroute('**/api/models?*');

      // Folders, beside Grid and List: the library's folders with the tree beside them.
      await page.goto('/next/#/models');
      await page.locator('[data-test="models-view-folders"]').click();
      const view = page.locator('[data-test="folders-view"]');
      await expect(view).toBeVisible();
      await expect(page.locator('[data-test="folders-tree"]')).toBeVisible();
      await expect(page.locator('[data-test="folders-crumbs"]')).toContainText('LayerLoft Library');
      await expect(page.locator('[data-test="folders-new"]')).toBeVisible();
      // The filter finds the model's folder across the library (it may be sorted into a category).
      // A file's picture that won't load (its file is gone) counts as none, so the file is drawn.
      await page.route('**/uploads/e2e-missing-picture.png', route => route.fulfill({ status: 200, contentType: 'image/png', body: 'not a picture' }));
      await page.route('**/api/browse?path=*', async route => {
        const res = await route.fetch();
        const body = await res.json();
        for (const f of body.files || []) f.thumbnailUrl = '/uploads/e2e-missing-picture.png';
        await route.fulfill({ response: res, json: body });
      });
      await page.locator('[data-test="folders-filter"] input').fill('E2E Folders Cube');
      await view.locator('[data-test="folder-E2E Folders Cube"]').click();
      await expect(page).toHaveURL(/path=/);
      await expect(page.locator('[data-test="folders-crumbs"]')).toContainText('E2E Folders Cube');
      await expect(page.locator('[data-test="folders-crumbs"]')).not.toContainText('#');
      await expect(page.locator('[data-test="folders-model"]')).toHaveAttribute('href', `#/models/${id}`);
      await expect(page.locator('[data-test="folders-count"]')).toContainText('1 file');

      // A file opens in a window with its preview and Download; a 3D file whose picture won't load gets one drawn.
      const fileCard = view.locator('[data-test^="file-"]').first();
      await expect(fileCard.locator('[data-test="file-drawn"]')).toBeVisible({ timeout: 30000 });
      await fileCard.click();
      await expect(page.locator('[data-test="file-viewer"]')).toBeVisible();
      await expect(page.locator('[data-test="file-download"]')).toHaveAttribute('href', /^\/api\/files\/\d+\/download$/);
      await page.keyboard.press('Escape');

      // Picking items, and Move lists the library's folders to move them to.
      await page.locator('[data-test="folders-select"]').click();
      await fileCard.click();
      await expect(fileCard).toHaveAttribute('data-picked', 'true');
      await expect(page.locator('[data-test="folders-bulk"]')).toContainText('1 item');
      await page.locator('[data-test="folders-bulk-move"]').click();
      await page.locator('[data-test="folder-move-target"]').click();
      await expect(page.locator('.v-overlay--active .v-list-item').filter({ hasText: 'LayerLoft Library' }).first()).toBeVisible();
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Cancel' }).click();

      // The way back up, and Grid leaves the Folders view.
      await page.locator('[data-test="folders-crumbs"]').getByRole('button', { name: 'Home' }).click();
      await expect(page).not.toHaveURL(/path=/);
      await page.locator('[data-test="models-view-grid"]').click();
      await expect(view).toHaveCount(0);
      expectNoBrowserErrors(page);
    } finally {
      await page.evaluate(() => localStorage.removeItem('layerloft_next_models_view'));
      await api(page, 'DELETE', `/api/models/${id}`);
    }
  });

  test('the steps that open on today\'s page open there: New Model and Save search', async ({ page }) => {
    await page.goto('/#/models?do=new');
    await expect(page.locator('#modal-title')).toHaveText('New Model');
    await expect(page).toHaveURL(/#\/models$/);
    await page.goto('/#/dashboard');
    await page.goto('/#/models?search=E2E%20Nothing&do=save');
    await expect(page.locator('#modal-title')).toHaveText('New Collection');
    await expect(page.locator('#modal-body input[name="name"]')).toHaveValue('E2E Nothing');
    await expect(page).toHaveURL(/#\/models\?search=E2E(\+|%20)Nothing$/);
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
      // Picking models works by tapping, and the bar of actions fits the screen above the tab bar.
      await page.locator('[data-test="models-select"]').tap();
      await a.tap();
      await expect(a).toHaveAttribute('data-selected', 'true');
      const bar = await page.locator('[data-test="models-bulk"]').boundingBox();
      expect(bar.x).toBeGreaterThanOrEqual(0);
      expect(bar.x + bar.width).toBeLessThanOrEqual(PHONE.width);
      const tabs = await page.locator('.v-bottom-navigation').boundingBox();
      expect(bar.y + bar.height).toBeLessThanOrEqual(tabs.y + 1);
      await expectFitsScreen(page, 'Models while picking');
      // The Folders view fits too, without the tree (a search shows models, so it goes without one).
      await page.locator('[data-test="models-select-done"]').tap();
      await page.goto('/next/#/models');
      await page.locator('[data-test="models-view-folders"]').tap();
      await expect(page.locator('[data-test="folders-view"]')).toBeVisible();
      await expect(page.locator('[data-test="folders-tree"]')).toHaveCount(0);
      await expectFitsScreen(page, 'Folders');
      await page.evaluate(() => localStorage.removeItem('layerloft_next_models_view'));
      expectNoBrowserErrors(page);
    } finally {
      await removeModels(page, made);
    }
  });
});
