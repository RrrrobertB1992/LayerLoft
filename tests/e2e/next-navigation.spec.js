// The new front end's menu (issue #67): the full sidebar on a computer, a rail of
// icons on a tablet that opens to the full menu, and a tab bar on a phone (a Galaxy
// S26, 360 x 780) whose More button opens the menu.
const { test, expect, expectNoBrowserErrors, api } = require('./support/test');
const { PHONE, expectFitsScreen } = require('./support/phone');

const drawer = page => page.locator('[data-test="app-drawer"]');

test.describe('on a computer', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('the full sidebar lists the pages, categories and the account, and its links work', async ({ page }) => {
    await page.goto('/#/dashboard');
    const category = await api(page, 'POST', '/api/categories', { name: 'E2E Nav Category', color: '#22c55e' });
    expect(category.status).toBe(201);

    await page.goto('/next/#/dashboard');
    const menu = drawer(page);
    await expect(menu).toBeVisible();
    await expect(menu).not.toHaveClass(/v-navigation-drawer--rail/);
    await expect(menu.getByRole('link', { name: 'Models' })).toBeVisible();
    await expect(menu.getByText('E2E Nav Category')).toBeVisible();
    await expect(menu.locator('[data-test="nav-user"]')).toContainText('admin');
    await expect(page.locator('.v-bottom-navigation')).toHaveCount(0);

    await menu.getByRole('link', { name: 'Models' }).click();
    await expect(page).toHaveURL(/#\/models$/);
    await expect(page.getByRole('heading', { name: 'Models' })).toBeVisible();
    await expect(page.getByRole('link', { name: "Open today's Models" })).toHaveAttribute('href', '/#/models');

    await menu.getByText('E2E Nav Category').click();
    await expect(page).toHaveURL(new RegExp(`#/models\\?category=${category.body.id}$`));
    // Only the category picked is highlighted, not every one, and not Models.
    const other = await api(page, 'POST', '/api/categories', { name: 'E2E Nav Other', color: '#f97316' });
    try {
      await page.reload();
      await expect(menu.locator(`[data-test="nav-category-${category.body.id}"]`)).toHaveClass(/v-list-item--active/);
      await expect(menu.locator(`[data-test="nav-category-${other.body.id}"]`)).not.toHaveClass(/v-list-item--active/);
      await expect(menu.locator('[data-test="nav-link-Models"]')).not.toHaveClass(/v-list-item--active/);
      await menu.locator(`[data-test="nav-category-${other.body.id}"]`).click();
      await expect(menu.locator(`[data-test="nav-category-${other.body.id}"]`)).toHaveClass(/v-list-item--active/);
      await expect(menu.locator(`[data-test="nav-category-${category.body.id}"]`)).not.toHaveClass(/v-list-item--active/);
      // All models: Models is highlighted, and no category.
      await menu.locator('[data-test="nav-link-Models"]').click();
      await expect(page).toHaveURL(/#\/models$/);
      await expect(menu.locator('[data-test="nav-link-Models"]')).toHaveClass(/v-list-item--active/);
      await expect(menu.locator('.app-nav__category.v-list-item--active')).toHaveCount(0);
    } finally {
      await api(page, 'DELETE', `/api/categories/${other.body.id}`);
    }

    await menu.getByRole('link', { name: 'Settings' }).click();
    await expect(page).toHaveURL(/#\/settings$/);
    await expect(page).toHaveTitle('Settings · LayerLoft');
    expectNoBrowserErrors(page);
  });
});

test.describe('on a computer, like the mockup', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('no top bar: the account sits at the bottom of the menu with the theme switch and Settings', async ({ page }) => {
    await page.goto('/next/#/dashboard');
    const menu = drawer(page);
    await expect(page.locator('.v-app-bar')).toHaveCount(0);
    const account = menu.locator('[data-test="nav-account"]');
    await expect(account).toContainText('admin');
    await expect(account.locator('[data-test="nav-user"]')).toHaveAttribute('href', '/#/profile');
    // The account is the last thing in the menu but its small print.
    const accountBox = await account.boundingBox();
    const models = await menu.getByRole('link', { name: 'Models' }).boundingBox();
    expect(accountBox.y).toBeGreaterThan(models.y + 200);
    await expect(menu.locator('[data-test="nav-new-collection"]')).toHaveAttribute('href', '/#/collections?new=1');
    await expect(menu.locator('[data-test="nav-foot"]')).toContainText('LayerLoft test');
    await expect(menu.getByRole('link', { name: "Today's LayerLoft" })).toHaveAttribute('href', '/');

    // What's new opens the release notes.
    await menu.locator('[data-test="nav-whats-new"]').click();
    await expect(page.locator('[data-test="dialog-whats-new"]')).toBeVisible();
    await page.locator('[data-test="dialog-whats-new"]').getByRole('button', { name: 'Close' }).click();
    await expect(page.locator('[data-test="dialog-whats-new"]')).toHaveCount(0);

    // The theme switch saves your look, and the page is drawn with it at once.
    try {
      await account.locator('[data-test="nav-theme"]').click();
      await expect.poll(() => page.evaluate(() => window.LayerLoftTheme.current())).toBe('layerloftLight');
      await expect.poll(async () => (await api(page, 'GET', '/api/me/look')).body.own.theme).toBe('light');
      await account.locator('[data-test="nav-theme"]').click();
      await expect.poll(() => page.evaluate(() => window.LayerLoftTheme.current())).toBe('layerloftDark');
      // Back from Light it goes to the dark theme you had, Industrial too.
      await api(page, 'PUT', '/api/me/look', { look: { theme: 'industrial' } });
      await page.reload();
      await expect.poll(() => page.evaluate(() => window.LayerLoftTheme.current())).toBe('layerloftIndustrial');
      await account.locator('[data-test="nav-theme"]').click();
      await expect.poll(() => page.evaluate(() => window.LayerLoftTheme.current())).toBe('layerloftLight');
      await account.locator('[data-test="nav-theme"]').click();
      await expect.poll(() => page.evaluate(() => window.LayerLoftTheme.current())).toBe('layerloftIndustrial');
      await expect.poll(async () => (await api(page, 'GET', '/api/me/look')).body.own.theme).toBe('industrial');
    } finally {
      await api(page, 'PUT', '/api/me/look', { look: { theme: null } });
    }

    // The arrow, and Ctrl+B as on today's pages, shrink the menu to a rail and back.
    await menu.locator('[data-test="nav-fold"]').click();
    await expect(menu).toHaveClass(/v-navigation-drawer--rail/);
    await page.keyboard.press('Control+b');
    await expect(menu).not.toHaveClass(/v-navigation-drawer--rail/);
    expectNoBrowserErrors(page);
  });

  test('your printers show in the menu with what they are doing', async ({ page }) => {
    await page.goto('/#/dashboard');
    // One printer of yours, answered for this page only and saved nowhere, and a fake
    // Moonraker that is printing a file halfway.
    await page.route('**/api/me/printers', route => route.fulfill({ json: { canAdd: true, printers: [{ id: 'e2e-nav-printer', name: 'E2E Nav Printer', url: 'http://127.0.0.7:9', sidebar_temps: 'first' }] } }));
    await page.route(/\/next\/$/, async route => {
      if (route.request().method() !== 'HEAD') return route.fallback();
      await route.fulfill({ status: 200, headers: { 'content-security-policy': "default-src 'self'; connect-src 'self' ws://127.0.0.7:9" }, body: '' });
    });
    await page.routeWebSocket('ws://127.0.0.7:9/websocket', ws => {
      ws.onMessage(message => {
        const msg = JSON.parse(String(message));
        if (msg.method !== 'printer.objects.subscribe') return;
        ws.send(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { status: {
          extruder: { temperature: 215.2 }, heater_bed: { temperature: 60 },
          print_stats: { state: 'printing', filename: 'benchy.gcode', print_duration: 600 }, virtual_sdcard: { progress: 0.5 }
        } } }));
      });
    });
    await page.goto('/next/#/dashboard');
    const card = drawer(page).locator('[data-test="nav-printers"]');
    await expect(card).toContainText('MY PRINTERS');
    await expect(card).toContainText('1 printing');
    const row = card.locator('[data-test="nav-printer-e2e-nav-printer"]');
    await expect(row).toHaveAttribute('data-state', 'online');
    await expect(row.locator('[data-test="nav-printer-state"]')).toHaveText('50%');
    await expect(row).toContainText('benchy');
    await expect(row).toContainText('10 min left');
    await expect(row.locator('[data-test="nav-printer-temps"]')).toContainText('N: 215°C');
    await expect(row.locator('[data-test="nav-printer-temps"]')).toContainText('B: 60°C');
    expectNoBrowserErrors(page);
  });

  test('a printer that is off is tried again, and shows up once it answers', async ({ page }) => {
    await page.clock.install();
    await page.goto('/#/dashboard');
    await page.route('**/api/me/printers', route => route.fulfill({ json: { canAdd: true, printers: [{ id: 'e2e-retry-printer', name: 'E2E Retry Printer', url: 'http://127.0.0.7:9', sidebar_temps: 'first' }] } }));
    await page.route(/\/next\/$/, async route => {
      if (route.request().method() !== 'HEAD') return route.fallback();
      await route.fulfill({ status: 200, headers: { 'content-security-policy': "default-src 'self'; connect-src 'self' ws://127.0.0.7:9" }, body: '' });
    });
    // The first try finds the printer off; the next one finds it on.
    let tries = 0;
    await page.routeWebSocket('ws://127.0.0.7:9/websocket', ws => {
      tries += 1;
      if (tries === 1) { ws.close(); return; }
      ws.onMessage(message => {
        const msg = JSON.parse(String(message));
        if (msg.method === 'printer.objects.subscribe') ws.send(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { status: { extruder: { temperature: 25 }, heater_bed: { temperature: 24 } } } }));
      });
    });
    await page.goto('/next/#/dashboard');
    const row = drawer(page).locator('[data-test="nav-printer-e2e-retry-printer"]');
    await expect(row).toHaveAttribute('data-state', 'offline');
    await page.clock.fastForward('00:31');
    await expect(row).toHaveAttribute('data-state', 'online');
    await expect(row.locator('[data-test="nav-printer-state"]')).toHaveText('Idle');
    expect(tries).toBe(2);
    expectNoBrowserErrors(page);
  });
});

test.describe('on a tablet', () => {
  test.use({ viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });

  test('the menu is a rail of icons that opens to the full menu', async ({ page }) => {
    await page.goto('/next/#/dashboard');
    const menu = drawer(page);
    await expect(menu).toHaveClass(/v-navigation-drawer--rail/);
    expect((await menu.boundingBox()).width).toBeLessThanOrEqual(80);
    // Each icon still says what it is.
    await expect(menu.getByRole('link', { name: 'Collections' })).toBeVisible();
    await expect(page.locator('.v-bottom-navigation')).toHaveCount(0);

    await page.locator('[data-test="nav-fold"]').click();
    await expect(menu).not.toHaveClass(/v-navigation-drawer--rail/);
    await expect(menu.getByText('LayerLoft', { exact: true })).toBeVisible();

    // Opening a page closes the menu back to the rail.
    await menu.getByRole('link', { name: 'Collections' }).click();
    await expect(page).toHaveURL(/#\/collections$/);
    await expect(menu).toHaveClass(/v-navigation-drawer--rail/);
    expectNoBrowserErrors(page);
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

  test('a tab bar along the bottom, and More opens the rest of the menu', async ({ page }) => {
    await page.goto('/next/#/dashboard');
    const tabs = page.locator('.v-bottom-navigation');
    await expect(tabs).toBeVisible();
    for (const name of ['Dashboard', 'Models', 'Collections', 'More']) {
      await expect(tabs.getByRole(name === 'More' ? 'button' : 'link', { name })).toBeVisible();
    }
    // The tab bar sits at the bottom of the screen, and the sidebar is hidden.
    const bar = await tabs.boundingBox();
    expect(Math.round(bar.y + bar.height)).toBe(PHONE.height);
    await expect(drawer(page)).not.toBeInViewport();
    await expectFitsScreen(page, 'Dashboard');

    await tabs.getByRole('link', { name: 'Models' }).tap();
    await expect(page).toHaveURL(/#\/models$/);
    await expect(page.getByRole('heading', { name: 'Models' })).toBeVisible();
    await expect(tabs.locator('[data-test="tab-Models"]')).toHaveClass(/v-btn--active/);
    await expect(tabs.locator('[data-test="tab-Dashboard"]')).not.toHaveClass(/v-btn--active/);
    await expectFitsScreen(page, 'Models');

    await tabs.locator('[data-test="tab-more"]').tap();
    await expect(drawer(page)).toBeInViewport();
    await drawer(page).getByRole('link', { name: 'Settings' }).tap();
    await expect(page).toHaveURL(/#\/settings$/);
    await expect(drawer(page)).not.toBeInViewport();
    await expectFitsScreen(page, 'Settings');
    expectNoBrowserErrors(page);

    // A model's page is part of Models, and a collection's of Collections. (Neither
    // exists here, so their pages say so; only the tab bar is looked at.)
    await page.goto('/next/#/models/999999');
    await expect(tabs.locator('[data-test="tab-Models"]')).toHaveClass(/v-btn--active/);
    await page.goto('/next/#/collections/999999');
    await expect(tabs.locator('[data-test="tab-Collections"]')).toHaveClass(/v-btn--active/);
    await expect(tabs.locator('[data-test="tab-Models"]')).not.toHaveClass(/v-btn--active/);
  });
});
