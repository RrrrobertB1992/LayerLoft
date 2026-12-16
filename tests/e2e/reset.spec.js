// Reset LayerLoft to stock: the master admin's button in Settings > Backup & Data
// Protection takes LayerLoft back to a new install, keeping only the master admin.
// Runs after every other test (even the restore test), because it removes everything.
const { test, expect, expectNoBrowserErrors, toasts, modal, api, createModel, ADMIN } = require('./support/test');

test('the master admin resets LayerLoft to stock and logs in again', async ({ page }) => {
  await page.goto('/#/dashboard');
  await createModel(page, { name: 'E2E Before Reset', files: ['cube.stl'], variant: 'before-reset' });
  const before = await api(page, 'GET', '/api/models?limit=5');
  expect(before.body.totalItems).toBeGreaterThan(0);

  // The button is at the bottom of the Backup & Data Protection tab.
  await page.goto('/#/settings?tab=backup');
  const button = page.locator('#reset-to-stock-btn');
  await expect(button).toBeVisible();
  await button.click();
  const dialog = modal(page);
  await expect(dialog.locator('#modal-title')).toHaveText('Reset LayerLoft to Stock');
  await expect(dialog.locator('#reset-delete-backups')).not.toBeChecked();

  // Without the word RESET nothing happens.
  await dialog.locator('#reset-confirm-word').fill('reset');
  await dialog.locator('#reset-password').fill(ADMIN.password);
  await dialog.locator('#reset-to-stock-submit').click();
  await expect(toasts(page)).toContainText('Type RESET to confirm');

  // A wrong password is turned away by LayerLoft, and the library stays.
  await dialog.locator('#reset-confirm-word').fill('RESET');
  await dialog.locator('#reset-password').fill('NotThePassword1');
  await dialog.locator('#reset-to-stock-submit').click();
  await expect(toasts(page)).toContainText('That password is not right');
  await expect(dialog.locator('#reset-to-stock-submit')).toBeEnabled();
  expect((await api(page, 'GET', '/api/models?limit=5')).body.totalItems).toBe(before.body.totalItems);

  // The right password resets LayerLoft, logs out and asks to log in again.
  await dialog.locator('#reset-password').fill(ADMIN.password);
  // The page reloads as soon as the answer comes, so only its status is read here.
  const responsePromise = page.waitForResponse(r => r.url().endsWith('/api/system/reset-to-stock') && r.request().method() === 'POST');
  const reloaded = page.waitForEvent('load', { timeout: 15000 });
  await dialog.locator('#reset-to-stock-submit').click();
  expect((await responsePromise).status()).toBe(200);
  await reloaded;
  await expect(dialog.locator('#modal-title')).toHaveText('Login');
  await expect(dialog.locator('.login-notice')).toContainText(/LayerLoft was reset to stock: [1-9]\d* models? removed/);
  await expect(page.locator('#sidebar-username')).toHaveText('Guest User');

  // The master admin's username and password still work.
  await dialog.locator('input[name="username"]').fill(ADMIN.username);
  await dialog.locator('input[name="password"]').fill(ADMIN.password);
  await dialog.getByRole('button', { name: 'Login' }).click();
  await expect(page.locator('#sidebar-user-role')).toHaveText(/admin/i);

  // Nothing is left but the master admin.
  const users = await api(page, 'GET', '/api/users');
  expect(users.body.map(u => u.username)).toEqual([ADMIN.username]);
  expect((await api(page, 'GET', '/api/models?limit=5')).body.totalItems).toBe(0);
  await page.goto('/#/settings?tab=backup');
  await expect(page.locator('#reset-to-stock-btn')).toBeVisible();
  expectNoBrowserErrors(page);
});
