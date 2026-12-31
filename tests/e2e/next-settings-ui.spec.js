// The new front end's Settings, User interface (issue #67): the site's look (the
// default for guests and for each choice a person hasn't made), the feature switches
// and the support link, with everything today's User Interface tab has: the save bar
// with Discard, a support link that isn't a web address refused, and leaving with
// unsaved changes asking first. Checked on a computer and on a phone (360 x 780).
const { test, expect, expectNoBrowserErrors, api } = require('./support/test');
const { PHONE, expectFitsScreen, expectInsideScreen } = require('./support/phone');

const KEYS = ['default_theme', 'default_accent', 'default_landing_page', 'library_view_mode', 'default_grid_density', 'support_url', 'show_card_file_count', 'enable_favorites'];
const notice = page => page.locator('[data-test="notice"]');

async function pick(page, select, item) {
  await select.click();
  await page.locator('.v-overlay--active .v-list-item').filter({ hasText: item }).first().click();
}

/** What the test changes, as it was, to put back afterwards. */
async function remember(page) {
  const config = (await api(page, 'GET', '/api/settings/system')).body;
  return Object.fromEntries(KEYS.map(k => [k, config[k] == null ? '' : String(config[k])]));
}

test.describe('on a computer', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('User interface saves the site\'s look, a feature switch and the support link, with Discard and a check on leaving', async ({ page }) => {
    await page.goto('/next/#/settings');
    const before = await remember(page);
    try {
      await page.locator('[data-test="settings-server"]').getByRole('link', { name: 'User interface', exact: true }).click();
      await expect(page).toHaveURL(/#\/settings\/user-interface$/);
      await expect(page.getByRole('heading', { name: 'User interface', exact: true })).toBeVisible();
      const status = page.locator('[data-test="save-status"]');
      await expect(status).toHaveText('No unsaved changes');
      await expect(page.locator('[data-test="save-button"]')).toBeDisabled();

      // Discard puts back what is saved.
      await pick(page, page.locator('[data-test="ui-theme"]'), 'Industrial');
      await expect(status).toHaveText('You have unsaved changes');
      await page.locator('[data-test="save-discard"]').click();
      await expect(status).toHaveText('No unsaved changes');

      // Leaving with unsaved changes asks; Stay keeps them, Leave goes.
      await page.locator('[data-test="ui-accent-emerald"]').click();
      await page.locator('[data-test="settings-server"]').getByRole('link', { name: 'Tags', exact: true }).click();
      await expect(page.getByText('You have unsaved changes on User interface. Leave without saving them?')).toBeVisible();
      await page.locator('[data-test="leave-stay"]').click();
      await expect(page).toHaveURL(/#\/settings\/user-interface$/);
      await expect(status).toHaveText('You have unsaved changes');

      // A support link that isn't a web address is refused, and the changes stay.
      await page.locator('[data-test="ui-support-url"] input').fill('not a link');
      await page.locator('[data-test="save-button"]').click();
      await expect(page.locator('[data-test="ui-save-error"]')).toContainText('must be a web address');
      await expect(status).toHaveText('You have unsaved changes');
      page.browserErrors.splice(0, page.browserErrors.length, ...page.browserErrors.filter(e => !/status of 400 .*\/api\/settings\/system/.test(e)));

      await pick(page, page.locator('[data-test="ui-theme"]'), 'Light');
      await pick(page, page.locator('[data-test="ui-start-page"]'), 'Collections');
      await page.locator('[data-test="ui-view-folder"]').click();
      await page.locator('[data-test="ui-grid-large"]').click();
      await page.locator('[data-test="ui-show_card_file_count"] input').uncheck();
      await page.locator('[data-test="ui-enable_favorites"] input').uncheck();
      await page.locator('[data-test="ui-support-url"] input').fill('https://example.test/support');
      await page.locator('[data-test="save-button"]').click();
      await expect(notice(page)).toContainText('User interface settings saved');
      await expect(status).toHaveText('No unsaved changes');

      const config = (await api(page, 'GET', '/api/settings/system')).body;
      expect(config).toMatchObject({ default_theme: 'light', default_accent: 'emerald', default_landing_page: 'collections', library_view_mode: 'folder', default_grid_density: 'large', show_card_file_count: 'false', enable_favorites: 'false', support_url: 'https://example.test/support' });
      // The site's look is the default each person's Look starts from.
      const look = (await api(page, 'GET', '/api/me/look')).body.defaults;
      expect(look).toMatchObject({ theme: 'light', accent: 'emerald', start_page: 'collections', library_view: 'folder', grid_size: 'large', card_file_count: false });
      // Saved, the page can be left without a question.
      await page.locator('[data-test="settings-server"]').getByRole('link', { name: 'Tags', exact: true }).click();
      await expect(page).toHaveURL(/#\/settings\/tags$/);
      expectNoBrowserErrors(page);
    } finally {
      await api(page, 'POST', '/api/settings/system', before);
    }
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

  test('User interface fits the screen, with its save bar on it', async ({ page }) => {
    await page.goto('/next/#/settings/user-interface');
    await expect(page.getByRole('heading', { name: 'User interface', exact: true })).toBeVisible();
    await expect(page.locator('[data-test="page-loading"]')).toHaveCount(0);
    await expectFitsScreen(page, 'User interface');
    await expectInsideScreen(page.locator('[data-test="save-bar"]'), 'The save bar');
    // The save bar sits above the tab bar.
    const bar = await page.locator('[data-test="save-bar"]').boundingBox();
    const tabs = await page.locator('.tab-bar').boundingBox();
    expect(bar.y + bar.height).toBeLessThanOrEqual(tabs.y + 1);
    expectNoBrowserErrors(page);
  });
});
