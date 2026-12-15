// Restoring a backup, with both choices: database only, and database plus the
// store's model info. Runs after every other test, because it rolls the database back.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, expect, expectNoBrowserErrors, toasts, api, createModel } = require('./support/test');

async function restore(page, backupPath, mode) {
  await page.goto('/#/settings?tab=backup');
  await page.locator(`input[name="restore-mode"][value="${mode}"]`).check();
  page.once('dialog', d => d.accept());
  const responsePromise = page.waitForResponse(r => r.url().endsWith('/api/system/restore') && r.request().method() === 'POST');
  await page.locator('#backup-restore-file').setInputFiles(backupPath);
  const response = await responsePromise;
  expect(response.status()).toBe(200);
  const body = await response.json();
  expect(body.success).toBe(true);
  expect(body.mode).toBe(mode);
  await expect(toasts(page)).toContainText('restored successfully');
  // The page reloads itself after a restore.
  await page.waitForEvent('load', { timeout: 15000 });
  return body;
}

test('restore a backup: database only, then database and store', async ({ page }) => {
  // Take a backup.
  await page.goto('/#/settings?tab=backup');
  const downloadPromise = page.waitForEvent('download');
  await page.locator('a[href="/api/system/backup"]').click();
  const backupPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-e2e-backup-')), 'backup.zip');
  await (await downloadPromise).saveAs(backupPath);

  // Add a collection and a model after it.
  const collection = await api(page, 'POST', '/api/projects', { name: 'E2E After Backup', description: '', visibility: 'public' });
  expect(collection.status).toBeLessThan(300);
  const collectionId = collection.body.id;
  const modelId = await createModel(page, { name: 'E2E After Backup Model', files: ['cube.stl'], variant: 'after-backup' });
  // Leave the model page with a full page load, so its viewer doesn't save a card
  // picture after the restore below has removed the model (issue #86).
  await page.goto('/#/dashboard');
  await page.reload();

  // Database only: both are gone from LayerLoft (the model's files stay in the store).
  const dbOnly = await restore(page, backupPath, 'databaseOnly');
  expect(dbOnly.store).toBeUndefined();
  expect((await api(page, 'GET', `/api/projects/${collectionId}`)).status).toBe(404);
  expect((await api(page, 'GET', `/api/models/${modelId}`)).status).toBe(404);
  await page.goto('/#/models');
  await expect(page.locator('#models-grid .model-card').first()).toBeVisible();
  await expect(page.locator('#models-grid .model-card-name', { hasText: 'E2E After Backup Model' })).toHaveCount(0);

  // Database and store: the model's folder, which the backup doesn't know, is set aside.
  const withStore = await restore(page, backupPath, 'databaseAndStore');
  expect(withStore.store).toBeTruthy();
  expect(withStore.store.failed).toBe(0);
  expect(withStore.store.movedAway).toBeGreaterThanOrEqual(1);
  expect(withStore.message).toContain('not in the backup set aside');

  // Still logged in, and the models from before the backup are all there.
  await page.goto('/#/models');
  await expect(page.locator('#models-grid .model-card').first()).toBeVisible();
  await expect(page.locator('#sidebar-user-role')).toHaveText(/admin/i);
  expectNoBrowserErrors(page);
});
