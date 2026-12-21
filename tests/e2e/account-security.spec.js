// Profile: a new password needs the current one, and an API key says when it runs out.
// (Signing out everywhere and logging out are checked in tests/release-check.js: doing
// them here would end the login every other browser test shares.)
const { test, expect, expectNoBrowserErrors, toasts } = require('./support/test');

test('a new password needs the current one; an API key shows when it runs out', async ({ page }) => {
  await page.goto('/#/profile');
  await page.locator('input[name="password"]').fill('Brandnew123');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(toasts(page)).toContainText('current password');
  // The browser logs the refused request itself; it is the answer this test expects.
  page.browserErrors.length = 0;
  await expect(page.getByRole('button', { name: 'Sign out everywhere' })).toBeVisible();

  await page.getByText('API & Integrations').first().click();
  await page.locator('#api-key-days').selectOption('30');
  await page.getByRole('button', { name: 'Generate New API Key' }).click();
  await expect(page.locator('#api-key-expiry')).toContainText('Runs out on');
  await page.locator('#api-key-days').selectOption('0');
  await page.getByRole('button', { name: 'Generate New API Key' }).click();
  await expect(page.locator('#api-key-expiry')).toContainText('Never runs out');
  expectNoBrowserErrors(page);
});
