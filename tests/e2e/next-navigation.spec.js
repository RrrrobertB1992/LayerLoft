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

    await menu.getByRole('link', { name: 'Settings' }).click();
    await expect(page).toHaveURL(/#\/settings$/);
    await expect(page).toHaveTitle('Settings · LayerLoft');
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

    await page.locator('[data-test="rail-toggle"]').click();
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
    await expectFitsScreen(page, 'Models');

    await tabs.locator('[data-test="tab-more"]').tap();
    await expect(drawer(page)).toBeInViewport();
    await drawer(page).getByRole('link', { name: 'Settings' }).tap();
    await expect(page).toHaveURL(/#\/settings$/);
    await expect(drawer(page)).not.toBeInViewport();
    await expectFitsScreen(page, 'Settings');
    expectNoBrowserErrors(page);
  });
});
