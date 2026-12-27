// The new front end's Settings (issue #67): a list of its parts, each a page of its
// own, where each person picks their own look and adds their own printers, AI
// providers and Thingiverse token. Checked on a computer and on a phone (a Galaxy
// S26, 360 x 780).
const { test, expect, expectNoBrowserErrors, api, ADMIN } = require('./support/test');
const { PHONE, expectFitsScreen } = require('./support/phone');

const RESET_LOOK = { theme: null, accent: null, start_page: null, library_view: null, grid_size: null, card_format_badges: null, card_file_count: null, card_print_status: null };

/** Picks an item in a Vuetify select. */
async function pick(page, select, item) {
  await select.click();
  await page.locator('.v-overlay--active .v-list-item').filter({ hasText: item }).first().click();
}

test.describe('on a computer', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('Settings lists its parts, and Look saves a theme, an accent and the page that opens first', async ({ page }) => {
    await page.goto('/next/#/settings');
    const parts = page.locator('[data-test="settings-parts"]');
    for (const name of ['Profile', 'Look', 'My printers', 'My AI providers', 'My model site token']) await expect(parts.getByText(name, { exact: true })).toBeVisible();
    // The site's settings, still on today's Settings page, are listed under them.
    await expect(page.locator('[data-test="settings-server"]').getByRole('link', { name: 'Users and roles' })).toHaveAttribute('href', '/#/settings?tab=users');
    // A part opens beside the list, which stays.
    await parts.getByText('My printers', { exact: true }).click();
    await expect(page).toHaveURL(/#\/settings\/printers$/);
    await expect(page.getByRole('heading', { name: 'My printers' })).toBeVisible();
    const list = await parts.boundingBox();
    const part = await page.getByRole('heading', { name: 'My printers' }).boundingBox();
    expect(part.x).toBeGreaterThan(list.x + list.width - 1);
    await page.goto('/next/#/settings');
    await expect(page.getByRole('link', { name: "Open today's Settings" })).toHaveAttribute('href', '/#/settings');

    try {
      await parts.getByText('Look', { exact: true }).click();
      await expect(page).toHaveURL(/#\/settings\/look$/);
      await expect(page).toHaveTitle('Look · LayerLoft');
      await pick(page, page.locator('[data-test="look-theme"]'), 'Light');
      // The page shows the look while choosing.
      await expect.poll(() => page.evaluate(() => window.LayerLoftTheme.current())).toBe('layerloftLight');
      await page.locator('[data-test="look-accent-emerald"]').click();
      await expect.poll(() => page.evaluate(() => window.LayerLoftTheme.primary())).toBe('#10b981');
      await pick(page, page.locator('[data-test="look-start-page"]'), 'Collections');
      await page.locator('[data-test="look-save"]').click();
      await expect(page.locator('[data-test="look-saved"]')).toBeVisible();
      const saved = await api(page, 'GET', '/api/me/look');
      expect(saved.body.own).toEqual({ theme: 'light', accent: 'emerald', start_page: 'collections' });

      // The look is the account's: it is drawn when LayerLoft opens, and the start page opens first.
      await page.goto('/next/#/');
      await expect(page).toHaveURL(/#\/collections$/);
      await expect.poll(() => page.evaluate(() => window.LayerLoftTheme.current())).toBe('layerloftLight');
      await expect.poll(() => page.evaluate(() => window.LayerLoftTheme.primary())).toBe('#10b981');

      // The menu's theme switch, beside the open Look part, shows in the form too.
      await page.goto('/next/#/settings/look');
      await expect(page.locator('[data-test="look-theme"]')).toContainText('Light');
      await page.locator('[data-test="nav-theme"]').click();
      await expect(page.locator('[data-test="look-theme"]')).toContainText('Dark');
      await expect.poll(async () => (await api(page, 'GET', '/api/me/look')).body.own.theme).toBe('glass');

      // Back to the site's choices.
      await pick(page, page.locator('[data-test="look-theme"]'), 'As the site');
      await page.locator('[data-test="look-accent-site"]').click();
      await pick(page, page.locator('[data-test="look-start-page"]'), 'As the site');
      await page.locator('[data-test="look-save"]').click();
      await expect(page.locator('[data-test="look-saved"]')).toBeVisible();
      expect((await api(page, 'GET', '/api/me/look')).body.own).toEqual({});
      expectNoBrowserErrors(page);
    } finally {
      await api(page, 'PUT', '/api/me/look', { look: RESET_LOOK });
    }
  });

  test('My printers adds, shows the key of, changes and removes a printer of the account\'s own', async ({ page }) => {
    // A fake Moonraker with two nozzles, for Test connection.
    await page.routeWebSocket('ws://127.0.0.1:9/websocket', ws => {
      ws.onMessage(message => {
        const msg = JSON.parse(String(message));
        if (msg.method === 'printer.objects.list') ws.send(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { objects: ['heater_bed', 'extruder', 'extruder1', 'toolhead'] } }));
      });
    });
    // The page may reach 127.0.0.1:9, as if a printer there had been saved when it loaded.
    await page.route(/\/next\/$/, async route => {
      if (route.request().method() !== 'HEAD') return route.fallback();
      await route.fulfill({ status: 200, headers: { 'content-security-policy': "default-src 'self'; connect-src 'self' ws://127.0.0.1:9" }, body: '' });
    });
    await page.goto('/next/#/settings/printers');
    const before = (await api(page, 'GET', '/api/me/printers')).body.printers;
    try {
      await page.locator('[data-test="printer-add"]').click();
      // A preset fills in the name and the bed size, as on today's page.
      await page.locator('[data-test="printer-preset"] input').fill('Snapmaker');
      await page.locator('.v-overlay--active .v-list-item').filter({ hasText: 'Snapmaker U1' }).first().click();
      await expect(page.locator('[data-test="printer-name"] input')).toHaveValue('Snapmaker U1');
      await expect(page.locator('[data-test="printer-bed-width"] input')).toHaveValue('270');
      await page.locator('[data-test="printer-name"] input').fill('E2E Own Printer');
      // An address the page can't reach yet says what to do, instead of failing as if the printer were off.
      await page.locator('[data-test="printer-url"] input').fill('http://127.0.0.2:9');
      await page.locator('[data-test="printer-test"]').click();
      await expect(page.locator('[data-test="printer-test-result"]')).toContainText('Save the printer, reload the page, then test it.');
      await page.locator('[data-test="printer-url"] input').fill('http://127.0.0.1:9');
      // Test connection asks the printer for its nozzles, and saves nothing.
      await page.locator('[data-test="printer-test"]').click();
      await expect(page.locator('[data-test="printer-test-result"]')).toHaveText('Connected. Klipper reports 2 nozzles.');
      await pick(page, page.locator('[data-test="printer-temps"]'), 'Every nozzle and the bed');
      await page.locator('[data-test="printer-key"] input').fill('e2e-own-printer-key-1');
      await page.locator('[data-test="printer-bed-width"] input').fill('220');
      await page.locator('[data-test="printer-bed-depth"] input').fill('220');
      await page.locator('[data-test="printer-bed-height"] input').fill('250');
      await page.locator('[data-test="printer-save"]').click();
      await expect(page.locator('[data-test="printers-saved"]')).toContainText('E2E Own Printer is added');
      const row = page.locator('[data-test="printers-list"] .v-list-item').filter({ hasText: 'E2E Own Printer' });
      await expect(row).toContainText('220 × 220 × 250 mm');
      const mine = (await api(page, 'GET', '/api/me/printers')).body.printers.find(p => p.name === 'E2E Own Printer');
      expect(mine).toMatchObject({ url: 'http://127.0.0.1:9', bed_width: 220, has_api_key: true, sidebar_temps: 'all' });
      expect(JSON.stringify(mine)).not.toContain('e2e-own-printer-key-1');
      expect(await page.content()).not.toContain('e2e-own-printer-key-1');

      // The key is shown only after the account's own password.
      await row.locator('[data-test="saved-key-show"]').click();
      await page.locator('[data-test="saved-key-password"] input').fill(ADMIN.password);
      await page.locator('[data-test="saved-key-confirm"]').click();
      await expect(page.locator('[data-test="saved-key-value"] input')).toHaveValue('e2e-own-printer-key-1');
      await page.getByRole('button', { name: 'Close' }).click();

      // A change keeps the saved key.
      await row.getByRole('button', { name: 'Edit E2E Own Printer' }).click();
      await page.locator('[data-test="printer-name"] input').fill('E2E Renamed Printer');
      await page.locator('[data-test="printer-save"]').click();
      await expect(page.locator('[data-test="printers-saved"]')).toContainText('E2E Renamed Printer is saved');
      const renamed = (await api(page, 'GET', '/api/me/printers')).body.printers.find(p => p.id === mine.id);
      expect(renamed).toMatchObject({ name: 'E2E Renamed Printer', has_api_key: true, bed_height: 250 });

      page.once('dialog', d => d.accept());
      await page.getByRole('button', { name: 'Remove E2E Renamed Printer' }).click();
      await expect(page.locator('[data-test="printers-saved"]')).toContainText('is removed');
      expect((await api(page, 'GET', '/api/me/printers')).body.printers.some(p => p.id === mine.id)).toBe(false);
      expectNoBrowserErrors(page);
    } finally {
      const now = (await api(page, 'GET', '/api/me/printers')).body.printers;
      if (now.length !== before.length) await api(page, 'PUT', '/api/me/printers', { printers: now.filter(p => before.some(b => b.id === p.id)).map(({ has_api_key, ...p }) => p) });
    }
  });

  test('My AI providers saves the account\'s own provider, and Try it uses what is in the form', async ({ page }) => {
    await page.goto('/next/#/settings/ai');
    const before = (await api(page, 'GET', '/api/ai/settings')).body;
    const ollamaBefore = before.providers.find(p => p.id === 'ollama');
    try {
      const card = page.locator('[data-test="ai-provider-ollama"]');
      if (!ollamaBefore.enabled) await card.locator('[data-test="ai-enabled-ollama"] input').check();
      await card.locator('[data-test="ai-url-ollama"] input').fill('http://127.0.0.1:9');
      await card.locator('[data-test="ai-test-ollama"]').click();
      await expect(card.locator('[data-test="ai-test-result-ollama"]')).toContainText('not running at 127.0.0.1:9');
      await page.locator('[data-test="ai-save"]').click();
      await expect(page.locator('[data-test="ai-saved"]')).toBeVisible();
      const after = (await api(page, 'GET', '/api/ai/settings')).body.providers.find(p => p.id === 'ollama');
      expect(after).toMatchObject({ enabled: true, url: 'http://127.0.0.1:9' });
      expectNoBrowserErrors(page);
    } finally {
      await api(page, 'PUT', '/api/ai/settings', { providers: { ollama: { enabled: ollamaBefore.enabled, url: ollamaBefore.url === 'http://localhost:11434' ? '' : ollamaBefore.url } } });
    }
  });

  test('My model site token saves and removes the account\'s own Thingiverse token', async ({ page }) => {
    await page.goto('/next/#/settings/model-sites');
    const before = (await api(page, 'GET', '/api/model-sites/settings')).body;
    test.skip(before.thingiverse_token_set, 'This account already has a token, which the test would remove');
    await page.locator('[data-test="sites-token"] input').fill('e2e-own-thingiverse-token');
    await page.locator('[data-test="sites-save"]').click();
    await expect(page.locator('[data-test="sites-saved"]')).toContainText('is saved');
    await expect(page.locator('[data-test="sites-token-saved"]')).toBeVisible();
    expect((await api(page, 'GET', '/api/model-sites/settings')).body.thingiverse_token_set).toBe(true);
    expect(await page.content()).not.toContain('e2e-own-thingiverse-token');
    await page.locator('[data-test="sites-remove"]').click();
    await expect(page.locator('[data-test="sites-saved"]')).toContainText('is removed');
    expect((await api(page, 'GET', '/api/model-sites/settings')).body.thingiverse_token_set).toBe(false);
    expectNoBrowserErrors(page);
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

  test('Settings and each of its parts fit the screen', async ({ page }) => {
    for (const [hash, heading] of [['settings', 'Settings'], ['settings/look', 'Look'], ['settings/printers', 'My printers'], ['settings/ai', 'My AI providers'], ['settings/model-sites', 'My model site token']]) {
      await page.goto(`/next/#/${hash}`);
      await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
      await expect(page.locator('[data-test="page-loading"]')).toHaveCount(0);
      await expectFitsScreen(page, heading);
    }
    // On a phone the list is its own page, and a part opens on its own with a way back.
    await page.goto('/next/#/settings');
    await page.locator('[data-test="settings-parts"]').getByText('Look', { exact: true }).tap();
    await expect(page.locator('[data-test="settings-parts"]')).toHaveCount(0);
    await page.getByRole('link', { name: 'All settings' }).tap();
    await expect(page.locator('[data-test="settings-parts"]')).toBeVisible();
    // The Add printer form fits too, its bed sizes one under another.
    await page.goto('/next/#/settings/printers');
    await page.locator('[data-test="printer-add"]').click();
    await expect(page.locator('[data-test="printer-bed-height"]')).toBeVisible();
    const width = await page.locator('[data-test="printer-bed-width"]').boundingBox();
    const height = await page.locator('[data-test="printer-bed-height"]').boundingBox();
    expect(height.y).toBeGreaterThan(width.y);
    await expectFitsScreen(page, 'Add printer');
    expectNoBrowserErrors(page);
  });
});
