// Settings: every tab opens without errors, tags, materials and printers can be
// added and deleted without leaving their tab, and the
// Database Backup download is a ZIP with the database in it, and Clear Logs
// stays on its tab.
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

// Adding or deleting stays on the same tab, so the change shows at once (issue #71).
test('adding and deleting tags, materials and printers stays on their tab', async ({ page }) => {
  const content = page.locator('#settings-content');
  const activeTab = page.locator('.settings-nav-btn.active');
  page.on('dialog', d => d.accept());

  // A tag, added with Enter, then deleted.
  await page.goto('/#/settings?tab=tags');
  await expect(page.locator('#add-tags-input')).toBeVisible();
  await page.locator('#add-tags-input').fill('e2e-settings-tag');
  await page.locator('#add-tags-input').press('Enter');
  await expect(toasts(page)).toContainText('Tag "e2e-settings-tag" added');
  await expect(activeTab).toHaveAttribute('data-tab', 'tags');
  const tagRow = content.locator('.settings-item', { hasText: 'e2e-settings-tag' });
  await expect(tagRow).toBeVisible();
  await tagRow.getByRole('button', { name: 'Delete' }).click();
  await expect(toasts(page)).toContainText('Tag "e2e-settings-tag" deleted');
  await expect(activeTab).toHaveAttribute('data-tab', 'tags');
  await expect(content.locator('#add-tags-input')).toBeVisible();
  await expect(tagRow).toHaveCount(0);

  // A material, added with the Add button.
  await page.locator('.settings-nav-btn[data-tab="materials"]').click();
  await expect(page.locator('#add-materials-input')).toBeVisible();
  await page.locator('#add-materials-input').fill('E2E-MAT');
  await content.locator('.add-inline').getByRole('button', { name: 'Add' }).click();
  await expect(toasts(page)).toContainText('Material "E2E-MAT" added');
  await expect(activeTab).toHaveAttribute('data-tab', 'materials');
  await expect(content.locator('.settings-item-name', { hasText: 'E2E-MAT' })).toBeVisible();

  // A printer, added and removed. Its sidebar widget connects at once; the test answers
  // that connection, so no real printer is contacted.
  await page.routeWebSocket(/\/websocket$/, () => {});
  await page.locator('.settings-nav-btn[data-tab="printers"]').click();
  await content.locator('.panel-header').getByRole('button', { name: 'Add printer' }).click();
  const form = page.locator('#printer-form');
  await expect(form).toBeVisible();
  await form.locator('input[name="name"]').fill('E2E Printer');
  await form.locator('input[name="url"]').fill('http://127.0.0.1:9');
  await form.getByRole('button', { name: 'Add printer' }).click();
  await expect(toasts(page)).toContainText('Printer added');
  await expect(activeTab).toHaveAttribute('data-tab', 'printers');
  const printerRow = content.locator('.settings-item', { hasText: 'E2E Printer' });
  await expect(printerRow).toBeVisible();
  await printerRow.getByRole('button', { name: 'Delete' }).click();
  await expect(toasts(page)).toContainText('Printer removed');
  await expect(activeTab).toHaveAttribute('data-tab', 'printers');
  await expect(printerRow).toHaveCount(0);
  expectNoBrowserErrors(page);
});

test('Database Backup downloads a ZIP with the database', async ({ page }) => {
  // System & Storage points to the Backup & Data Protection tab (#55), where the backup now is.
  await page.goto('/#/settings?tab=system');
  await page.locator('#settings-content').getByRole('button', { name: 'Open Backup & Data Protection' }).click();
  await expect(page.locator('.settings-nav-btn.active')).toHaveAttribute('data-tab', 'backup');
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

// Clear Logs stays on Maintenance & Logs and shows the emptied list (issue #76).
test('Clear Logs stays on the Maintenance & Logs tab', async ({ page }) => {
  await page.goto('/#/settings?tab=maintenance');
  const content = page.locator('#settings-content');
  await expect(content.locator('#system-logs-list')).toBeVisible();
  page.once('dialog', d => d.accept());
  await content.getByRole('button', { name: 'Clear Logs' }).click();
  await expect(toasts(page)).toContainText('Logs cleared');
  await expect(page.locator('.settings-nav-btn.active')).toHaveAttribute('data-tab', 'maintenance');
  await expect(content.locator('#system-logs-list')).toContainText('No logs available');
  expectNoBrowserErrors(page);
});

// The MCP server needs an account (#103): the MCP tab says how to add an API key,
// Test Connection works with the page's own login, and a call without one is refused.
test('the MCP tab asks for an API key, and only a logged-in caller gets an answer', async ({ page, playwright }) => {
  await page.goto('/#/settings?tab=mcp');
  const content = page.locator('#settings-content');
  await expect(content.locator('#mcp-api-key-note')).toContainText('An API key is needed');
  await expect(content.locator('#mcp-api-key-note').getByRole('link', { name: 'Profile > API & Integrations' })).toHaveAttribute('href', '#/profile');
  await expect(content.locator('#mcp-json-sse')).toContainText('Bearer YOUR_LAYERLOFT_API_KEY');

  await content.getByRole('button', { name: 'Test Connection (Ping)' }).click();
  await expect(content.locator('#mcp-test-status')).toContainText('MCP Server Connection Successful');

  // Without a login or an API key, the MCP server answers nothing and changes nothing.
  // A new context gets the admin's login from the config unless it's given an empty one.
  const anonymous = await playwright.request.newContext({ baseURL: page.url().split('#')[0], storageState: { cookies: [], origins: [] } });
  try {
    const res = await anonymous.post('/api/mcp', { data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_collections', arguments: {} } } });
    expect(res.status()).toBe(401);
  } finally {
    await anonymous.dispose();
  }
  expectNoBrowserErrors(page);
});
