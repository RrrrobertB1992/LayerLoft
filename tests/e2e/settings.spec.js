// Settings: every tab opens without errors, tags can be added, and the
// Database Backup download is a ZIP with the database in it.
const AdmZip = require('adm-zip');
const fs = require('fs');
const { test, expect, expectNoBrowserErrors, toasts } = require('./support/test');

test('every Settings tab opens and shows its content', async ({ page }) => {
  await page.goto('/#/settings');
  const tabs = page.locator('.settings-nav-btn[data-tab]');
  await expect(tabs.first()).toBeVisible();
  const names = await tabs.evaluateAll(els => els.map(el => el.dataset.tab));
  expect(names).toEqual(expect.arrayContaining(['categories', 'tags', 'materials', 'ui', 'system', 'printers', 'security', 'users', 'maintenance', 'about']));

  const content = page.locator('#settings-content');
  for (const name of names) {
    await page.locator(`.settings-nav-btn[data-tab="${name}"]`).click();
    await expect(page.locator(`.settings-nav-btn[data-tab="${name}"]`)).toHaveClass(/active/);
    await expect(content.locator('.skeleton')).toHaveCount(0, { timeout: 15000 });
    await expect(content.locator('.glass-panel, .settings-grid').first(), `the ${name} tab`).toBeVisible();
  }
  expectNoBrowserErrors(page);
});

test('add a tag in Settings', async ({ page }) => {
  await page.goto('/#/settings?tab=tags');
  await expect(page.locator('#add-tags-input')).toBeVisible();
  await page.locator('#add-tags-input').fill('e2e-settings-tag');
  await page.locator('.add-inline').getByRole('button', { name: 'Add' }).click();
  await expect(toasts(page)).toContainText('tag added');
  await page.locator('.settings-nav-btn[data-tab="tags"]').click();
  await expect(page.locator('#settings-content .settings-item-name', { hasText: 'e2e-settings-tag' })).toBeVisible();
  expectNoBrowserErrors(page);
});

test('Database Backup downloads a ZIP with the database', async ({ page }) => {
  await page.goto('/#/settings?tab=system');
  const link = page.locator('a[href="/api/system/backup"]');
  await expect(link).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await link.click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^layerloft-backup-\d{4}-\d{2}-\d{2}\.zip$/);
  const names = new AdmZip(fs.readFileSync(await download.path())).getEntries().map(e => e.entryName);
  expect(names).toContain('layerloft.db');

  // Both restore choices are offered, database only picked by default.
  await expect(page.locator('input[name="restore-mode"][value="databaseOnly"]')).toBeChecked();
  await expect(page.locator('input[name="restore-mode"][value="databaseAndStore"]')).not.toBeChecked();
  expectNoBrowserErrors(page);
});
