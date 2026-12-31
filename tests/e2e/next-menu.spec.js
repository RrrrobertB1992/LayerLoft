// The menu's defaults (#226): each person picks which pages the menu and the phone tab
// bar show, and their order, in Look, and the page that opens first can be Tags; the
// Owner picks the default for guests and everyone else in Settings, User interface; a
// page whose feature is turned off isn't shown or picked. Checked on a phone too.
const { test, expect, expectNoBrowserErrors, api, preparePage, BASE_URL } = require('./support/test');
const { PHONE, expectFitsScreen } = require('./support/phone');

const MINE = { menu: null, tabs: null, start_page: null };
const menuTitles = page => page.locator('[data-test="app-drawer"] [data-test^="nav-link-"]').allInnerTexts();
const rowOf = (page, test, id) => page.locator(`[data-test="${test}-row"][data-page="${id}"]`);

test.describe('on a computer', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('Look: your own menu, in your order, without Collections; Tags opens first; back to the site\'s', async ({ page }) => {
    await page.goto('/next/#/settings/look');
    try {
      await expect.poll(() => menuTitles(page)).toEqual(['Dashboard', 'Models', 'Collections', 'Tags']);
      const box = page.locator('[data-test="look-menu"]');
      await expect(box.locator('[data-test="look-menu-site"] input')).toBeChecked();
      await expect(box).toContainText('As the site (Dashboard, Models, Collections, Tags)');
      await box.locator('[data-test="look-menu-site"] input').uncheck();
      await rowOf(page, 'look-menu-pick', 'collections').locator('[data-test="look-menu-pick-show"] input').uncheck();
      await rowOf(page, 'look-menu-pick', 'tags').locator('[data-test="look-menu-pick-up"]').click();
      await rowOf(page, 'look-menu-pick', 'tags').locator('[data-test="look-menu-pick-up"]').click();
      await expect(page.locator('[data-test="look-menu-pick-row"]').first()).toHaveAttribute('data-page', 'tags');
      await page.locator('[data-test="look-start-page"]').click();
      await page.locator('.v-overlay--active .v-list-item').filter({ hasText: /^Tags$/ }).click();
      await page.locator('[data-test="look-save"]').click();
      await expect(page.locator('[data-test="look-saved"]')).toBeVisible();
      expect((await api(page, 'GET', '/api/me/look')).body.own).toMatchObject({ menu: 'tags,dashboard,models', start_page: 'tags' });
      await expect.poll(() => menuTitles(page)).toEqual(['Tags', 'Dashboard', 'Models']);
      // The collections under the pages go with Collections.
      await expect(page.locator('[data-test="nav-collections"]')).toHaveCount(0);
      await page.goto('/next/#/');
      await expect(page).toHaveURL(/#\/tags$/);

      await page.goto('/next/#/settings/look');
      await page.locator('[data-test="look-menu-site"] input').check();
      await page.locator('[data-test="look-save"]').click();
      await expect(page.locator('[data-test="look-saved"]')).toBeVisible();
      await expect.poll(() => menuTitles(page)).toEqual(['Dashboard', 'Models', 'Collections', 'Tags']);
      await expect(page.locator('[data-test="nav-collections"]')).toBeVisible();
      expectNoBrowserErrors(page);
    } finally {
      await api(page, 'PUT', '/api/me/look', { look: MINE });
    }
  });

  test('Settings, User interface: the site\'s menu is a guest\'s, and a feature turned off leaves its page out', async ({ page, browser }) => {
    await page.goto('/next/#/settings/user-interface');
    const context = await browser.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] } });
    const guest = await preparePage(await context.newPage());
    try {
      const menus = page.locator('[data-test="ui-menus"]');
      await expect(menus).toBeVisible();
      await rowOf(page, 'ui-menu', 'dashboard').locator('[data-test="ui-menu-show"] input').uncheck();
      await rowOf(page, 'ui-menu', 'models').locator('[data-test="ui-menu-down"]').click();
      await page.locator('[data-test="save-button"]').click();
      await expect(page.locator('[data-test="notice"]')).toContainText('User interface settings saved');
      expect((await api(page, 'GET', '/api/settings/system')).body.default_menu).toBe('collections,models,tags');
      await guest.goto('/next/#/dashboard');
      await expect.poll(() => menuTitles(guest)).toEqual(['Collections', 'Models', 'Tags']);

      // Tags turned off: not in the menu, and it can't be picked.
      await page.locator('[data-test="ui-enable_tags"] input').uncheck();
      await expect(rowOf(page, 'ui-menu', 'tags')).toContainText('turned off in Features');
      await page.locator('[data-test="save-button"]').click();
      await expect(page.locator('[data-test="notice"]')).toContainText('User interface settings saved');
      await guest.reload();
      await expect.poll(() => menuTitles(guest)).toEqual(['Collections', 'Models']);
      expectNoBrowserErrors(page);
      expectNoBrowserErrors(guest);
    } finally {
      await context.close();
      await api(page, 'POST', '/api/settings/system', { default_menu: 'dashboard,models,collections,tags', default_tabs: 'dashboard,models,collections', enable_tags: 'true' });
    }
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

  test('Look: the tab bar takes up to four pages, in your order, with More last', async ({ page }) => {
    await page.goto('/next/#/settings/look');
    try {
      const tabs = page.locator('.tab-bar [data-test^="tab-"]');
      await expect.poll(() => tabs.evaluateAll(els => els.map(e => e.dataset.test))).toEqual(['tab-Dashboard', 'tab-Models', 'tab-Collections', 'tab-more']);
      await page.locator('[data-test="look-tabs-site"] input').uncheck();
      await rowOf(page, 'look-tabs-pick', 'tags').locator('[data-test="look-tabs-pick-show"] input').check();
      await rowOf(page, 'look-tabs-pick', 'tags').locator('[data-test="look-tabs-pick-up"]').click();
      await expectFitsScreen(page, 'Look with the tab bar picker');
      await page.locator('[data-test="look-save"]').click();
      await expect(page.locator('[data-test="look-saved"]')).toBeVisible();
      await expect.poll(() => tabs.evaluateAll(els => els.map(e => e.dataset.test))).toEqual(['tab-Dashboard', 'tab-Models', 'tab-Tags', 'tab-Collections', 'tab-more']);
      expectNoBrowserErrors(page);
    } finally {
      await api(page, 'PUT', '/api/me/look', { look: MINE });
    }
  });
});
