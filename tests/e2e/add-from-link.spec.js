// Add from link (#65): with the feature turned on and a token saved, a Thingiverse
// link in the New Model dialog adds the model with its details, tags, pictures and
// 3D file. LayerLoft talks to a stand-in for Thingiverse's API
// (support/thingiverse-mock.js), never to the real site.
const { test, expect, api, modal, expectNoBrowserErrors, expectViewerLoaded, PORT } = require('./support/test');
const { startThingiverseMock } = require('./support/thingiverse-mock');

let mock;
test.beforeAll(async () => {
  // support/server.js points LayerLoft at this port.
  mock = await startThingiverseMock({ port: PORT + 1 });
});
test.afterAll(async () => {
  if (mock) await mock.close();
});

test('Add from link adds a Thingiverse thing with its creator, license, source, tags and 3D file', async ({ page }) => {
  await page.goto('/#/dashboard');
  await expect(page.locator('.topbar-actions').getByRole('button', { name: 'New Model' })).toBeVisible();
  // Let the dashboard finish loading first: it fills the page when its numbers
  // arrive, and would cover the Settings page if that opened first.
  await expect(page.locator('.dashboard-panels')).toBeVisible();

  // Turned on with a token, as an admin does in Settings, Model Sites.
  const saved = await api(page, 'POST', '/api/model-sites/settings', { thingiverse_enabled: true, thingiverse_token: mock.token });
  expect(saved.status).toBe(200);
  expect(saved.body).toEqual({ thingiverse_enabled: true, thingiverse_token_set: true });

  // The settings page says a token is saved, and never shows it.
  await page.goto('/#/settings?tab=modelSites');
  await expect(page.locator('#thingiverse-token-state')).toContainText('A token is saved');
  await expect(page.locator('#thingiverse-enabled')).toBeChecked();
  await expect(page.locator('#thingiverse-token')).toHaveValue('');
  expect(await page.locator('#settings-content').innerHTML()).not.toContain(mock.token);

  await page.goto('/#/dashboard');
  await expect(page.locator('.dashboard-panels')).toBeVisible();
  await page.locator('.topbar-actions').getByRole('button', { name: 'New Model' }).click();
  const dialog = modal(page);
  await expect(dialog.locator('#modal-title')).toHaveText('New Model');
  const input = dialog.locator('#add-from-link-input');
  await expect(input).toBeVisible();

  // A private thing: the dialog stays open and says why.
  await input.fill('https://www.thingiverse.com/thing:5050');
  await dialog.locator('#add-from-link-btn').click();
  await expect(dialog.locator('#add-from-link-message')).toContainText('private on Thingiverse');
  await expect(dialog.locator('#add-from-link-btn')).toBeEnabled();

  // The real one, with Enter.
  await input.fill('thingiverse.com/thing:4242/files');
  await input.press('Enter');
  await expect(page.locator('#modal-overlay')).not.toHaveClass(/active/, { timeout: 30000 });
  await expect(page.locator('.detail-title')).toHaveText('Cable Clip', { timeout: 30000 });
  await expect(page).toHaveURL(/#\/models\/\d+$/);
  const modelId = Number(page.url().match(/#\/models\/(\d+)$/)[1]);

  await expect(page.locator('.badge', { hasText: 'Creator: maker_jo' })).toBeVisible();
  await expect(page.locator('.badge', { hasText: 'License: Creative Commons - Attribution' })).toBeVisible();
  await expect(page.locator('a[href="https://www.thingiverse.com/thing:4242"]')).toBeVisible();
  await expect(page.locator('.badge-tag', { hasText: 'cable' })).toBeVisible();
  await expect(page.locator('.badge-tag', { hasText: 'organizer' })).toBeVisible();
  await expect(page.locator('.detail-description')).toContainText('A clip for cables & wires.');
  // The print tips are shown as formatted text: the Post-Processing heading, bold and the picture, not the Markdown marks.
  const tips = page.locator('.detail-tips');
  await expect(tips).toContainText('Print with 0.2 mm layers.');
  await expect(tips.locator('h2', { hasText: 'Post-Processing' })).toBeVisible();
  await expect(tips.locator('strong', { hasText: 'edges' })).toBeVisible();
  await expect(tips.locator('img[src="https://example.com/after.png"]')).toHaveCount(1);
  await expect(tips).not.toContainText('##');
  await expect(page.locator('#tab-content-files .file-name', { hasText: 'cable_clip.stl' })).toBeVisible();
  await expectViewerLoaded(page, modelId);
  expectNoBrowserErrors(page);

  // Off again, so the other tests see LayerLoft as it starts.
  const off = await api(page, 'POST', '/api/model-sites/settings', { thingiverse_enabled: false, remove_thingiverse_token: true });
  expect(off.body).toEqual({ thingiverse_enabled: false, thingiverse_token_set: false });
});
