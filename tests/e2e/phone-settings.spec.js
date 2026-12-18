// Settings on a phone (issue #175): every tab fits the screen, titles wrap instead of
// being cut off, and the save bar is slim.
const { test, expect, expectNoBrowserErrors, api } = require('./support/test');
const { PHONE, expectFitsScreen, expectInsideScreen } = require('./support/phone');

test.use({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

const TABS = ['categories', 'tags', 'materials', 'ui', 'printers', 'ai', 'modelSites', 'mcp', 'smtp', 'system', 'backup', 'maintenance', 'users', 'security', 'about'];

async function openTab(page, tab) {
  await page.goto(`/#/settings?tab=${tab}`);
  await expect(page.locator('#settings-content .skeleton')).toHaveCount(0);
  await expect(page.locator('#settings-content .panel-title').first()).toBeVisible();
}

/** The titles in the open tab that are cut off with "...". */
const cutTitles = (page, selector) => page.evaluate(sel => [...document.querySelectorAll(sel)]
  .filter(el => el.offsetParent && el.scrollWidth > el.clientWidth + 1)
  .map(el => el.textContent.trim()), selector);

test('every Settings tab fits a phone screen', async ({ page }) => {
  for (const tab of TABS) {
    await openTab(page, tab);
    await expectFitsScreen(page, `Settings > ${tab}`);
  }
  expectNoBrowserErrors(page);
});

test('on a phone the save bar is slim and titles wrap instead of being cut off', async ({ page }) => {
  await page.goto('/#/dashboard');
  // A long category name, to see it whole.
  const long = await api(page, 'POST', '/api/categories', { name: 'E2E Phone Calibration & Test Prints', color: '#22c55e' });
  expect(long.status).toBe(201);
  try {
    await openTab(page, 'categories');
    expect(await cutTitles(page, '.taxonomy-item .settings-item-name > span:not(.color-dot):not(.printer-chip)'), 'category names cut off').toEqual([]);
  } finally {
    await api(page, 'DELETE', `/api/categories/${long.body.id}`);
  }

  // A printer with a long name, to see it whole.
  const system = (await api(page, 'GET', '/api/settings/system')).body;
  const printers = system.printers || '[]';
  const longPrinter = { id: 'e2e-phone-long', name: 'E2E Snapmaker U1 Phone Printer', bed_width: 270, bed_depth: 270, bed_height: 270 };
  await api(page, 'POST', '/api/settings/system', { enable_printers: 'true', printers: JSON.stringify([...JSON.parse(printers), longPrinter]) });
  try {
    await openTab(page, 'printers');
    await expect(page.locator('.printer-item-name').filter({ hasText: longPrinter.name })).toBeVisible();
    expect(await cutTitles(page, '.printer-item-name > span:last-child'), 'printer names cut off').toEqual([]);
  } finally {
    await api(page, 'POST', '/api/settings/system', { printers, enable_printers: String(system.enable_printers ?? 'false') });
  }

  await openTab(page, 'ui');
  const form = page.locator('form[data-tab="ui"]');
  const bar = form.locator('.settings-save-bar');
  const barBox = await bar.boundingBox();
  expect(barBox.height, 'the save bar is one slim row').toBeLessThan(70);
  // Short words on the phone, the same names for screen readers.
  for (const [name, short] of [['Save User Interface Settings', 'Save'], ['Discard changes', 'Discard']]) {
    const button = form.getByRole('button', { name, exact: true });
    await expect(button.locator('.label-short')).toBeVisible();
    await expect(button.locator('.label-short')).toHaveText(short);
    await expect(button.locator('.label-long')).toBeHidden();
  }
  // The theme dropdown stays inside its box.
  const theme = await page.locator('#ui-theme-selector').boundingBox();
  const themeBox = await page.locator('#ui-theme-selector').evaluate(el => el.closest('[style*="grid-template-columns"]').getBoundingClientRect().right);
  expect(theme.x + theme.width, 'the theme dropdown stays inside its box').toBeLessThanOrEqual(themeBox);
  expect(await cutTitles(page, '.toggle-card-title'), 'switch titles cut off on User Interface').toEqual([]);

  await openTab(page, 'system');
  expect(await cutTitles(page, '.toggle-card-title'), 'switch titles cut off on System & Storage').toEqual([]);

  await openTab(page, 'security');
  expect(await cutTitles(page, '.toggle-card-title'), 'switch titles cut off on Security').toEqual([]);
  const issuer = page.locator('input[name="oidc_issuer_url"]');
  await issuer.scrollIntoViewIfNeeded();
  expect((await issuer.boundingBox()).width, 'the Issuer Discovery URL box has room').toBeGreaterThan(200);
  await expectInsideScreen(page.getByRole('button', { name: 'Test Discovery' }), 'Test Discovery');

  // AI: each provider's arrows and On box stay on the line with its name.
  await openTab(page, 'ai');
  const rows = page.locator('.ai-provider-row');
  const count = await rows.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    const name = await rows.nth(i).locator('.ai-provider-name').boundingBox();
    const on = await rows.nth(i).locator('.ai-provider-enabled').boundingBox();
    expect(Math.abs((on.y + on.height / 2) - (name.y + name.height / 2)), 'the On box is on the line with the name').toBeLessThan(14);
  }
  expectNoBrowserErrors(page);
});
