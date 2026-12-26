// The new front end's model page (issue #67): the 3D viewer, drawn with three.js
// from npm, the model's details and its files. Checked on a computer and on a phone
// (a Galaxy S26, 360 x 780).
const { test, expect, expectNoBrowserErrors, api, createModel } = require('./support/test');
const { PHONE, expectFitsScreen } = require('./support/phone');

const viewer = page => page.locator('[data-test="model-viewer"]');

async function expectDrawn(page) {
  await expect(viewer(page)).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
  expect(Number(await viewer(page).getAttribute('data-triangles'))).toBeGreaterThan(0);
  const canvas = await viewer(page).locator('canvas').boundingBox();
  expect(canvas.width).toBeGreaterThan(100);
  expect(canvas.height).toBeGreaterThan(100);
}

test.describe('on a computer', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('a model page shows the model in 3D, its details and its files, and another file can be shown', async ({ page }) => {
    const id = await createModel(page, { name: 'E2E Next Model Page', files: ['cube.stl', 'cube.glb'], variant: 'next-page', newTags: ['e2e-next-tag'] });
    try {
      // From the Models page, a card opens the new model page.
      await page.goto('/next/#/models?search=E2E%20Next%20Model%20Page');
      await page.locator(`[data-test="model-card-${id}"]`).click();
      await expect(page).toHaveURL(new RegExp(`#/models/${id}$`));
      await expect(page.locator('[data-test="model-title"]')).toHaveText('E2E Next Model Page');
      await expect(page).toHaveTitle('E2E Next Model Page · LayerLoft');
      await expect(page.locator('[data-test="model-tags"]')).toContainText('e2e-next-tag');
      await expectDrawn(page);

      const files = page.locator('[data-test="model-files"] .v-list-item');
      await expect(files).toHaveCount(2);
      const glb = files.filter({ hasText: 'cube-next-page.glb' });
      await expect(glb.getByRole('link', { name: 'Download cube-next-page.glb' })).toHaveAttribute('href', /\/api\/files\/\d+\/download$/);
      await glb.getByRole('button', { name: 'Show' }).click();
      await expectDrawn(page);
      await page.locator('[data-test="viewer-fit"]').click();
      await expect(page.getByRole('link', { name: "Edit on today's page" })).toHaveAttribute('href', `/#/models/${id}`);
      expectNoBrowserErrors(page);
    } finally {
      await api(page, 'DELETE', `/api/models/${id}`);
    }
  });

  test('a model that isn\'t there says so', async ({ page }) => {
    await page.goto('/next/#/models/99999999');
    await expect(page.locator('[data-test="model-error"]')).toContainText("isn't here");
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

  test('the model page fits the screen, with the viewer on top', async ({ page }) => {
    const id = await createModel(page, { name: 'E2E Next Phone Model', files: ['cube.stl'], variant: 'next-phone' });
    try {
      await page.goto(`/next/#/models/${id}`);
      await expectDrawn(page);
      const box = await viewer(page).boundingBox();
      expect(box.width).toBeGreaterThan(300);
      const title = await page.locator('[data-test="model-title"]').boundingBox();
      expect(title.y).toBeGreaterThan(box.y + box.height - 1);
      await expectFitsScreen(page, 'Model page');
      expectNoBrowserErrors(page);
    } finally {
      await api(page, 'DELETE', `/api/models/${id}`);
    }
  });
});
