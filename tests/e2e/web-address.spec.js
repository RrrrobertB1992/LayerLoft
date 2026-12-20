// Settings > SMTP & Mail: the LayerLoft web address that links in password reset and
// invitation emails start with. It is saved without its ending slash, and a wrong
// address is refused with a message.
const { test, expect, expectNoBrowserErrors, toasts, api } = require('./support/test');

test('the web address is saved tidied, and a wrong one is refused', async ({ page }) => {
  await page.goto('/#/settings?tab=smtp');
  const input = page.locator('#instance-url-input');
  await expect(input).toBeVisible();

  await input.fill('https://models.example.org/');
  await page.getByRole('button', { name: 'Save SMTP Settings' }).click();
  await expect(toasts(page)).toContainText('SMTP settings saved');
  expect((await api(page, 'GET', '/api/settings/smtp')).body.instance_url).toBe('https://models.example.org');

  await input.fill('ftp://models.example.org');
  await page.getByRole('button', { name: 'Save SMTP Settings' }).click();
  await expect(toasts(page)).toContainText('must start with http');
  // The browser logs the refused request itself; it is the answer this test expects.
  page.browserErrors.length = 0;
  expect((await api(page, 'GET', '/api/settings/smtp')).body.instance_url).toBe('https://models.example.org');

  // Put it back, so the other tests start from the same settings.
  await input.fill('');
  await page.getByRole('button', { name: 'Save SMTP Settings' }).click();
  await expect(toasts(page)).toContainText('SMTP settings saved');
  expect((await api(page, 'GET', '/api/settings/smtp')).body.instance_url).toBe('');
  expectNoBrowserErrors(page);
});
