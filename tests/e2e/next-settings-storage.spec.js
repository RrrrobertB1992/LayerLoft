// The new front end's Settings, Storage and data (issue #67): System and storage (the
// store, the library check, Import Folder's grouping and ZIP listing), Backups (the
// download, Restore with its choices, scheduled backups and the saved ones, the info
// export and import, and the Owner's Reset to stock) and Maintenance and logs, with
// everything today's tabs have. Nothing here restores a backup or resets LayerLoft;
// restore.spec.js and reset.spec.js do that, last. Checked on a computer and a phone.
const path = require('path');
const fs = require('fs');
const os = require('os');
const { test, expect, expectNoBrowserErrors, api } = require('./support/test');
const { PHONE, expectFitsScreen } = require('./support/phone');

const notice = page => page.locator('[data-test="notice"]');
const dialog = page => page.locator('.v-overlay--active .v-card');

async function pick(page, select, item) {
  await select.click();
  await page.locator('.v-overlay--active .v-list-item').filter({ hasText: item }).first().click();
}

test.describe('on a computer', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('System and storage shows the store, runs the library check and saves the import choices', async ({ page }) => {
    await page.goto('/next/#/settings');
    const before = (await api(page, 'GET', '/api/settings/system')).body;
    try {
      await page.locator('[data-test="settings-server"]').getByRole('link', { name: 'System and storage', exact: true }).click();
      await expect(page).toHaveURL(/#\/settings\/system$/);
      await expect(page.locator('[data-test="storage-info"]')).toContainText('Store folder');
      await expect(page.locator('[data-test="storage-info"]')).toContainText('Data folder');

      await page.locator('[data-test="library-check-now"]').click();
      await expect(page.locator('[data-test="library-check-result"]')).toContainText('Last check', { timeout: 30000 });

      // A wrong interval is refused before anything is sent.
      await page.locator('[data-test="sys-interval"] input').fill('500');
      await expect(page.locator('[data-test="sys-interval"]')).toContainText('from 0 to 168');
      await page.locator('[data-test="save-button"]').click();
      await expect(page.locator('[data-test="sys-save-error"]')).toBeVisible();
      await page.locator('[data-test="sys-interval"] input').fill('12');
      await page.locator('[data-test="sys-grouping-file"]').click();
      await page.locator('[data-test="sys-zip"] input').uncheck();
      await page.locator('[data-test="save-button"]').click();
      await expect(notice(page)).toContainText('System and storage settings saved');
      expect((await api(page, 'GET', '/api/settings/system')).body).toMatchObject({ store_check_interval: '12', scan_grouping_mode: 'file', scan_zip_archives: 'false' });
      await expect(page.locator('[data-test="save-status"]')).toHaveText('No unsaved changes');
      expectNoBrowserErrors(page);
    } finally {
      await api(page, 'POST', '/api/settings/system', {
        store_check_interval: before.store_check_interval == null ? '24' : String(before.store_check_interval),
        scan_grouping_mode: before.scan_grouping_mode || 'folder',
        scan_zip_archives: before.scan_zip_archives == null ? 'true' : String(before.scan_zip_archives)
      });
    }
  });

  test('Backups: the download, Restore asks first, Back up now with the saved list, the info import shown before it changes anything, and Reset asks for RESET', async ({ page }) => {
    await page.goto('/next/#/settings/backups');
    await expect(page.getByRole('heading', { name: 'Backups', exact: true })).toBeVisible();
    await expect(page.locator('[data-test="backup-download"]')).toHaveAttribute('href', '/api/system/backup');
    await expect(page.locator('[data-test="backup-info-export"]')).toHaveAttribute('href', '/api/system/info-export');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'll-next-backups-'));
    let made = null;
    try {
      // Restore from a file asks first, with what the choice does; Cancel changes nothing.
      const zip = path.join(tmp, 'not-really-a-backup.zip');
      fs.writeFileSync(zip, 'PK');
      await page.locator('[data-test="backup-mode-store"]').click();
      await page.locator('[data-test="backup-restore-file"]').setInputFiles(zip);
      await expect(dialog(page)).toContainText('Restore not-really-a-backup.zip?');
      await expect(dialog(page)).toContainText('.restored-away');
      await dialog(page).getByRole('button', { name: 'Cancel' }).click();

      // Back up now saves one, which shows in the list with its actions.
      const names = ((await api(page, 'GET', '/api/system/backups')).body.backups || []).map(b => b.name);
      const count = names.length;
      await page.locator('[data-test="backup-now"]').click();
      await expect(notice(page)).toBeVisible();
      await expect(page.locator('[data-test="backup-list"] [data-backup]')).toHaveCount(count + 1);
      const list = (await api(page, 'GET', '/api/system/backups')).body.backups;
      made = list.map(b => b.name).find(n => !names.includes(n));
      expect(made).toBeTruthy();
      const row = page.locator(`[data-backup="${made}"]`);
      await expect(row.getByRole('link', { name: 'Download' })).toHaveAttribute('href', `/api/system/backups/${encodeURIComponent(made)}`);
      await row.locator('[data-test="backup-item-restore"]').click();
      await expect(dialog(page)).toContainText(`Restore ${made}?`);
      await dialog(page).getByRole('button', { name: 'Cancel' }).click();
      await row.locator('[data-test="backup-item-delete"]').click();
      await expect(dialog(page)).toContainText('Its info file is deleted with it.');
      await dialog(page).locator('[data-test="backup-delete-confirm"]').click();
      await expect(notice(page)).toContainText('Backup deleted');
      made = null;
      await expect(page.locator('[data-test="backup-list"] [data-backup], [data-test="backup-none"]')).toHaveCount(count || 1);

      // The info import shows what it would change; Cancel imports nothing.
      const exported = await page.request.get('/api/system/info-export');
      const info = path.join(tmp, 'info.json');
      fs.writeFileSync(info, await exported.body());
      await page.locator('[data-test="backup-info-file"]').setInputFiles(info);
      await expect(page.locator('[data-test="backup-info-summary"]')).toContainText('This import would change');
      await expect(page.locator('[data-test="backup-info-summary"]')).toContainText('(merge)');
      await page.locator('[data-test="backup-info-replace"]').click();
      await expect(page.locator('[data-test="backup-info-summary"]')).toContainText('(replace)');
      await page.locator('[data-test="backup-info-summary"]').getByRole('button', { name: 'Cancel' }).click();
      await expect(page.locator('[data-test="backup-info-summary"]')).toHaveCount(0);

      // Reset to stock is the Owner's, and asks for RESET and the password first.
      await page.locator('[data-test="backup-reset-open"]').click();
      await dialog(page).locator('[data-test="reset-word"] input').fill('reset');
      await dialog(page).locator('[data-test="reset-confirm"]').click();
      await expect(dialog(page).locator('[data-test="reset-error"]')).toContainText('Type RESET to confirm');
      await dialog(page).locator('[data-test="reset-word"] input').fill('RESET');
      await dialog(page).locator('[data-test="reset-confirm"]').click();
      await expect(dialog(page).locator('[data-test="reset-error"]')).toContainText('Enter your password');
      await dialog(page).getByRole('button', { name: 'Cancel' }).click();
      expectNoBrowserErrors(page);
    } finally {
      if (made) await api(page, 'DELETE', `/api/system/backups/${encodeURIComponent(made)}`);
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('Backups saves the schedule', async ({ page }) => {
    await page.goto('/next/#/settings/backups');
    const before = (await api(page, 'GET', '/api/system/backups')).body.settings;
    try {
      await page.locator('[data-test="backup-keep"] input').fill('3');
      await pick(page, page.locator('[data-test="backup-hours"]'), 'Every week');
      await page.locator('[data-test="backup-schedule-save"]').click();
      await expect(notice(page)).toContainText('Backup schedule saved');
      expect((await api(page, 'GET', '/api/system/backups')).body.settings).toMatchObject({ keep: 3, hours: 168 });
      expectNoBrowserErrors(page);
    } finally {
      await api(page, 'PUT', '/api/system/backups/settings', { enabled: before.enabled, hours: before.hours, keep: before.keep, folder: before.folder || '' });
    }
  });

  test('Maintenance and logs finds duplicate files and shows and clears the logs', async ({ page }) => {
    await page.goto('/next/#/settings');
    await page.locator('[data-test="settings-server"]').getByRole('link', { name: 'Maintenance and logs', exact: true }).click();
    await expect(page).toHaveURL(/#\/settings\/maintenance$/);
    await page.locator('[data-test="mt-duplicates"]').click();
    await expect(page.locator('[data-test="mt-duplicates-result"]')).toContainText(/No duplicate 3D files|identical files/, { timeout: 30000 });
    await page.locator('[data-test="mt-thumbnails"]').click();
    await expect(notice(page)).toContainText(/cover picture/);
    // The logs show, and Clear logs asks first.
    await expect(page.locator('[data-test="mt-log-list"], [data-test="mt-no-logs"]')).toHaveCount(1);
    if (await page.locator('[data-test="mt-log"]').count()) {
      await page.locator('[data-test="mt-clear-logs"]').click();
      await dialog(page).locator('[data-test="mt-clear-confirm"]').click();
      await expect(notice(page)).toContainText('Logs cleared');
      await expect(page.locator('[data-test="mt-clear-logs"]')).toBeVisible();
    }
    expectNoBrowserErrors(page);
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

  test('each Storage and data part fits the screen', async ({ page }) => {
    for (const [hash, heading] of [['system', 'System and storage'], ['backups', 'Backups'], ['maintenance', 'Maintenance and logs']]) {
      await page.goto(`/next/#/settings/${hash}`);
      await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
      await expect(page.locator('[data-test="page-loading"]')).toHaveCount(0);
      await expectFitsScreen(page, heading);
    }
    expectNoBrowserErrors(page);
  });
});
