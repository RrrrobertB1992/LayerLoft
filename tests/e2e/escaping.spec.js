// Names people type are shown as plain text, never run as part of the page (issue #90).
// Each name below holds an HTML picture whose onerror would set window.__xss if a page
// put the name into its HTML as it is.
const { test, expect, expectNoBrowserErrors, api, createModel } = require('./support/test');

const payload = label => `E2E ${label} <img src=x onerror="window.__xss='${label}'">`;
const USER = { username: payload('user'), email: 'escape-user@example.test', password: 'EscapePass789' };
const CATEGORY = payload('category');
const TAG = payload('tag');
const MODEL = payload('model');

async function expectNothingRan(page) {
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
  await expect(page.locator('img[src="x"]')).toHaveCount(0);
}

test('names with HTML in them show as plain text and run nothing', async ({ page }) => {
  await page.goto('/#/dashboard');

  // An invited account registers with a username that holds HTML.
  const invite = await api(page, 'POST', '/api/auth/invite', { email: USER.email });
  expect(invite.status).toBe(200);
  const reg = await page.request.post('/api/auth/register', {
    data: { username: USER.username, email: USER.email, password: USER.password, invite_token: invite.body.token }
  });
  expect(reg.status()).toBeLessThan(300);

  // A category and a tag with HTML in their names.
  expect((await api(page, 'POST', '/api/categories', { name: CATEGORY, color: '#22c55e' })).status).toBe(201);
  expect((await api(page, 'POST', '/api/tags', { name: TAG })).status).toBe(201);
  // Load the page again so the sidebar lists the new category.
  await page.reload();

  // A model with HTML in its name and a new tag: its page shows both as text.
  const modelId = await createModel(page, { name: MODEL, files: ['cube.stl'], variant: 'escape', newTags: [payload('newtag')] });
  await expect(page.locator('.detail-title')).toHaveText(MODEL);
  await expect(page.locator('body')).toContainText(payload('newtag'));
  await expectNothingRan(page);

  // Models: the card shows the name as text, and the sidebar shows the category.
  await page.goto('/#/models');
  const card = page.locator(`#models-grid .model-card[data-model-id="${modelId}"]`);
  await expect(card).toContainText(MODEL);
  await expect(page.locator('#sidebar-categories-list')).toContainText(CATEGORY);
  await expectNothingRan(page);

  // Dashboard: recent models.
  await page.goto('/#/dashboard');
  await expect(page.locator('body')).toContainText(MODEL);
  await expectNothingRan(page);

  // Settings > Users & Roles: the username shows as text.
  await page.goto('/#/settings?tab=users');
  await expect(page.locator('#settings-content .user-name', { hasText: USER.username }).first()).toHaveText(USER.username);
  await expectNothingRan(page);

  // Settings > Categories and Tags list both names as text.
  await page.goto('/#/settings?tab=categories');
  await expect(page.locator('#settings-content .settings-item-name', { hasText: CATEGORY })).toHaveCount(1);
  await expectNothingRan(page);
  await page.goto('/#/settings?tab=tags');
  await expect(page.locator('#settings-content .settings-item-name', { hasText: TAG })).toHaveCount(1);
  await expectNothingRan(page);

  expectNoBrowserErrors(page);
});
