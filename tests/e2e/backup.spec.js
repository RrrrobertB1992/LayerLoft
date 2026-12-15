// Settings > Backup & Data Protection (#54, #55, #56): saving backups on a schedule
// or now, the saved backups list, and the organizing info export and import.
const fs = require('fs');
const { test, expect, expectNoBrowserErrors, toasts, api, createModel } = require('./support/test');

test('the schedule is saved, Back Up Now lists a backup, and Delete removes it', async ({ page }) => {
  await page.goto('/#/settings?tab=backup');
  const content = page.locator('#settings-content');
  const form = content.locator('#backup-schedule-form');
  await expect(form).toBeVisible();
  // Off until turned on, every 24 hours, keeping 7.
  await expect(form.locator('input[name="enabled"]')).not.toBeChecked();
  await expect(form.locator('select[name="hours"]')).toHaveValue('24');
  await expect(form.locator('input[name="keep"]')).toHaveValue('7');

  // A folder that is not a full path is refused with a message.
  await form.locator('input[name="folder"]').fill('backups-here');
  await form.getByRole('button', { name: 'Save Schedule' }).click();
  await expect(toasts(page)).toContainText('full path');
  // The browser logs that refused save (400) as an error; it is the answer this step expects.
  page.browserErrors.splice(0, page.browserErrors.length, ...page.browserErrors.filter(e => !/status of 400 .*\/api\/system\/backups\/settings/.test(e)));

  await form.locator('input[name="folder"]').fill('');
  await form.locator('select[name="hours"]').selectOption('168');
  await form.locator('input[name="keep"]').fill('3');
  await form.getByRole('button', { name: 'Save Schedule' }).click();
  await expect(toasts(page)).toContainText('Backup schedule saved');
  const saved = await api(page, 'GET', '/api/system/backups');
  expect(saved.body.settings).toMatchObject({ enabled: false, hours: 168, keep: 3, folder: '' });

  await content.getByRole('button', { name: 'Back Up Now' }).click();
  await expect(toasts(page)).toContainText('Backup saved as layerloft-backup-');
  const rows = content.locator('#saved-backups-table tbody tr');
  await expect(rows.first()).toBeVisible();
  const name = await rows.first().getAttribute('data-backup');
  expect(name).toMatch(/^layerloft-backup-.*\.zip$/);
  await expect(content.locator('#backup-schedule-status')).toContainText(name);

  // The ZIP and its info file download from the list.
  const row = content.locator(`#saved-backups-table tr[data-backup="${name}"]`);
  const downloadPromise = page.waitForEvent('download');
  await row.getByRole('link', { name: 'Download' }).click();
  expect((await downloadPromise).suggestedFilename()).toBe(name);
  const infoPromise = page.waitForEvent('download');
  await row.getByRole('link', { name: 'Info' }).click();
  const info = JSON.parse(fs.readFileSync(await (await infoPromise).path(), 'utf8'));
  expect(info.format).toBe('layerloft-info');

  page.once('dialog', d => d.accept());
  await row.getByRole('button', { name: 'Delete' }).click();
  await expect(toasts(page)).toContainText('Backup deleted');
  await expect(content.locator(`#saved-backups-table tr[data-backup="${name}"]`)).toHaveCount(0);
  expectNoBrowserErrors(page);
});

test('the info export downloads, and an import shows what it would change before it changes it', async ({ page }) => {
  const modelId = await createModel(page, { name: 'E2E Info Export Model', newTags: ['e2e-info-tag'] });
  await page.goto('/#/settings?tab=backup');
  const content = page.locator('#settings-content');

  const downloadPromise = page.waitForEvent('download');
  await content.locator('#info-export-link').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^layerloft-info-\d{4}-\d{2}-\d{2}\.json$/);
  const exportedPath = await download.path();
  const exported = JSON.parse(fs.readFileSync(exportedPath, 'utf8'));
  const entry = exported.models.find(m => m.name === 'E2E Info Export Model');
  expect(entry.tags).toContain('e2e-info-tag');

  // Take the tag off, then import the export again with merge.
  const changed = await api(page, 'PUT', `/api/models/${modelId}`, { tags: [] });
  expect(changed.status).toBe(200);
  await content.locator('#info-import-file').setInputFiles(exportedPath);
  const summary = content.locator('#info-import-summary');
  await expect(summary).toContainText('This import would change');
  // Nothing has changed yet.
  let model = await api(page, 'GET', `/api/models/${modelId}`);
  expect(model.body.tags).toHaveLength(0);

  // Switching to replace asks again for the new preview.
  await content.locator('input[name="info-import-mode"][value="replace"]').check();
  await expect(summary).toContainText('(replace)');
  await content.locator('input[name="info-import-mode"][value="merge"]').check();
  await expect(summary).toContainText('(merge)');

  await summary.getByRole('button', { name: 'Import' }).click();
  await expect(content.locator('#info-import-summary')).toContainText('Imported (merge)');
  await expect(content.locator('#info-import-summary')).toContainText('layerloft-before-import-');
  await expect(toasts(page)).toContainText('matched');
  model = await api(page, 'GET', `/api/models/${modelId}`);
  expect(model.body.tags.map(t => t.name)).toContain('e2e-info-tag');
  // The backup saved before the import is in the list.
  await expect(content.locator('#saved-backups-table tr[data-backup^="layerloft-before-import-"]').first()).toBeVisible();
  expectNoBrowserErrors(page);
});
