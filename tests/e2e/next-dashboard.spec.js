// The new Dashboard (issue #67): the totals, the newest models, the latest prints and
// material usage, as today's Dashboard has them, on a computer and on a phone.
const { test, expect, expectNoBrowserErrors, api } = require('./support/test');
const { PHONE, expectFitsScreen } = require('./support/phone');

async function makeModel(page, name) {
  await page.goto('/#/dashboard');
  const res = await api(page, 'POST', '/api/models', { name, description: 'for a dashboard test' });
  expect(res.body && res.body.id, `${name} not made: ${JSON.stringify(res.body)}`).toBeTruthy();
  return res.body;
}

test.describe('on a computer', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('the totals, recent models, recent prints and material usage', async ({ page }) => {
    const model = await makeModel(page, 'E2E Dashboard Model');
    try {
      const materials = (await api(page, 'GET', '/api/materials')).body || [];
      const material = materials[0];
      await api(page, 'POST', `/api/models/${model.id}/prints`, { material_id: material ? material.id : null, successful: false, notes: 'e2e' });

      // Other tests add models side by side, so the totals are checked by shape.
      await page.goto('/next/#/dashboard');
      await expect(page.locator('[data-test="dashboard-stat-models"]')).toHaveText(/^\s*[1-9]\d*\s*Models\s*$/);
      await expect(page.locator('[data-test="dashboard-stat-models"]')).toHaveAttribute('href', '#/models');
      await expect(page.locator('[data-test="dashboard-stat-printed"]')).toHaveText(/[1-9]\d*\s*Printed models/);
      await expect(page.locator('[data-test="dashboard-stat-printed"]')).toHaveAttribute('href', '#/models?printed=true');
      await expect(page.locator('[data-test="dashboard-stat-success"]')).toHaveText(/\d+%\s*Prints that worked \(\d+ prints? of [1-9]\d*\)/);
      await expect(page.locator('[data-test="dashboard-stat-files"]')).toHaveText(/\d+\s*Files \(/);

      // Joey: the four totals fill the whole width, in one row, as on today's Dashboard.
      const row = await page.locator('[data-test="dashboard-stats"]').boundingBox();
      const boxes = [];
      for (const key of ['models', 'printed', 'success', 'files']) boxes.push(await page.locator(`[data-test="dashboard-stat-${key}"]`).boundingBox());
      for (const b of boxes) expect(Math.round(b.y)).toBe(Math.round(boxes[0].y));
      expect(Math.abs(boxes[0].x - row.x)).toBeLessThan(2);
      expect(Math.abs(boxes[3].x + boxes[3].width - (row.x + row.width))).toBeLessThan(2);
      // and the row reaches near the window's right edge, past the old 1600 px cap.
      await page.setViewportSize({ width: 2400, height: 900 });
      await expect.poll(async () => {
        const r = await page.locator('[data-test="dashboard-stats"]').boundingBox();
        return Math.round(2400 - (r.x + r.width));
      }).toBeLessThan(80);
      await page.setViewportSize({ width: 1440, height: 900 });

      // The newest models and the latest prints open the model's page.
      const recent = page.locator('[data-test="dashboard-recent-models"]');
      await expect(recent.locator(`[data-test="dashboard-model-${model.id}"]`)).toContainText('E2E Dashboard Model');
      // Joey asked for Recent models without the category.
      await expect(recent.locator('.category-dot')).toHaveCount(0);
      await expect(recent.locator(`[data-test="dashboard-model-${model.id}"] span`)).toHaveCount(2);
      const print = page.locator('[data-test="dashboard-recent-prints"]').locator('a', { hasText: 'E2E Dashboard Model' }).first();
      await expect(print).toBeVisible();
      await expect(print.locator('[aria-label="Failed"]')).toBeVisible();
      if (material) await expect(page.locator('[data-test="dashboard-materials"]')).toContainText(material.name);
      await recent.locator(`[data-test="dashboard-model-${model.id}"]`).click();
      await expect(page).toHaveURL(new RegExp(`#/models/${model.id}$`));
      expectNoBrowserErrors(page);
    } finally {
      await api(page, 'DELETE', `/api/models/${model.id}`);
    }
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

  test('the Dashboard fits the screen, with two totals in a row', async ({ page }) => {
    const model = await makeModel(page, 'E2E Dashboard Phone Model');
    try {
      await page.goto('/next/#/dashboard');
      const a = page.locator('[data-test="dashboard-stat-models"]');
      const b = page.locator('[data-test="dashboard-stat-printed"]');
      await expect(page.locator(`[data-test="dashboard-model-${model.id}"]`)).toBeVisible();
      expect(Math.round((await a.boundingBox()).y)).toBe(Math.round((await b.boundingBox()).y));
      // The two in a row fill the width between them.
      const row = await page.locator('[data-test="dashboard-stats"]').boundingBox();
      const right = await b.boundingBox();
      expect(Math.abs(right.x + right.width - (row.x + row.width))).toBeLessThan(2);
      await expectFitsScreen(page, 'Dashboard');
      expectNoBrowserErrors(page);
    } finally {
      await api(page, 'DELETE', `/api/models/${model.id}`);
    }
  });
});
