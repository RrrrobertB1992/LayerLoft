// Moving around Settings: a tab opens at its top (#137), the address names the open
// tab (#138), only the tab picked last fills the page (#139), and the menu is grouped,
// with one dropdown in its place on a phone (#140 put the phone menu right first).
const { test, expect, expectNoBrowserErrors } = require('./support/test');

/** Waits until the open tab has loaded. */
async function loaded(page, title) {
  const content = page.locator('#settings-content');
  await expect(content.locator('.skeleton')).toHaveCount(0);
  if (title) await expect(content.locator('.panel-title').first()).toContainText(title);
}

/** Where the top of the open tab is on the screen, in pixels from the top. */
const tabTop = page => page.evaluate(() => Math.round(document.getElementById('settings-content').getBoundingClientRect().top));
const topBarBottom = page => page.evaluate(() => Math.round(document.querySelector('.app-topbar').getBoundingClientRect().bottom));

/**
 * Scrolls the page at once. LayerLoft scrolls smoothly (scroll-behavior: smooth on the
 * page), so a plain window.scrollTo only starts moving the page, and reading
 * window.scrollY right after it could still give the old place (issue #156).
 */
const scrollPage = (page, where) => page.evaluate(top => {
  const y = top === 'bottom' ? document.documentElement.scrollHeight
    : top === 'middle' ? Math.max(0, document.documentElement.scrollHeight - window.innerHeight) / 2
    : top;
  window.scrollTo({ top: y, behavior: 'instant' });
}, where);

test('the System tab buttons and the menu open a tab at its top, and a reload or Back keeps it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/#/settings?tab=system');
  await loaded(page, 'System & Storage');

  // Open MCP Server sits low on the System tab (#137).
  const mcpButton = page.getByRole('button', { name: 'Open MCP Server' });
  await mcpButton.scrollIntoViewIfNeeded();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(200);
  await mcpButton.click();
  await loaded(page, 'Model Context Protocol (MCP) Server');
  await expect(page.locator('.settings-nav-btn[data-tab="mcp"]')).toHaveClass(/active/);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.locator('#settings-content .panel-title').first()).toBeInViewport();

  // The address names the tab, so a reload opens it again (#138).
  await expect(page).toHaveURL(/#\/settings\?tab=mcp$/);
  await page.reload();
  await loaded(page, 'Model Context Protocol (MCP) Server');
  await expect(page.locator('.settings-nav-btn[data-tab="mcp"]')).toHaveClass(/active/);

  // Open Backup & Data Protection, from the bottom of System, opens at its top too.
  await page.locator('.settings-nav-btn[data-tab="system"]').click();
  await loaded(page, 'System & Storage');
  const backupButton = page.getByRole('button', { name: 'Open Backup & Data Protection' });
  await backupButton.scrollIntoViewIfNeeded();
  await backupButton.click();
  await loaded(page, 'Backup & Data Protection');
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page).toHaveURL(/#\/settings\?tab=backup$/);

  // Picking a tab from the menu at the bottom of a long tab opens it at its top.
  // (The tab's storage numbers may still be loading, so scroll again until the page is long enough.)
  await expect.poll(async () => {
    await scrollPage(page, 'bottom');
    return page.evaluate(() => window.scrollY);
  }).toBeGreaterThan(200);
  await page.locator('.settings-nav-btn[data-tab="about"]').click();
  await loaded(page, 'About LayerLoft');
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);

  // Another page, then Back, comes back to the same tab.
  await page.goto('/#/dashboard');
  await page.goBack();
  await loaded(page, 'About LayerLoft');
  await expect(page.locator('.settings-nav-btn[data-tab="about"]')).toHaveClass(/active/);

  // Drawing the open tab again, after a change on it, keeps the page where it was.
  await page.locator('.settings-nav-btn[data-tab="ui"]').click();
  await loaded(page, 'User Interface');
  await scrollPage(page, 600);
  expect(await page.evaluate(() => window.scrollY)).toBe(600);
  await page.evaluate(() => App.switchSettingsTab('ui'));
  await loaded(page, 'User Interface');
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(600);
  expectNoBrowserErrors(page);
});

test('a tab that loads slowly does not cover the tab picked after it', async ({ page }) => {
  await page.goto('/#/settings?tab=categories');
  await loaded(page, 'Categories');
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/api/tags', async route => { await held; await route.continue(); });

  await page.locator('.settings-nav-btn[data-tab="tags"]').click();
  await page.locator('.settings-nav-btn[data-tab="materials"]').click();
  await loaded(page, 'Materials');
  // Tags answers only now, after Materials is shown (#139).
  const tagsAnswered = page.waitForResponse('**/api/tags');
  release();
  await tagsAnswered;
  await page.evaluate(() => new Promise(r => setTimeout(r, 300)));
  await expect(page.locator('#settings-content .panel-title')).toHaveText(['Materials']);
  await expect(page.locator('.settings-nav-btn.active')).toHaveAttribute('data-tab', 'materials');
  await expect(page).toHaveURL(/#\/settings\?tab=materials$/);
  expectNoBrowserErrors(page);
});

test('the Settings menu is grouped, and on a phone it is one dropdown that follows the open tab', async ({ page }) => {
  // On a computer: the side menu shows its groups in order, with no dropdown.
  await page.goto('/#/settings?tab=tags');
  await loaded(page, 'Tags');
  await expect(page.locator('.settings-nav-group-title')).toHaveText(['Library', 'Appearance', 'Connections', 'Storage & Data', 'Accounts & Security', 'About']);
  await expect(page.locator('.settings-nav-group').filter({ hasText: 'Connections' }).locator('.settings-nav-btn'))
    .toHaveText([/3D Printers/, /^\s*AI\s*$/, /Model Sites/, /MCP Server/, /SMTP/]);
  await expect(page.locator('#settings-nav-select')).toBeHidden();

  // On a phone the long side menu is gone and the dropdown takes its place,
  // with the same groups and the open tab picked.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/settings?tab=system');
  await loaded(page, 'System & Storage');
  await expect(page.locator('.settings-nav-sidebar')).toBeHidden();
  const select = page.locator('#settings-nav-select');
  await expect(select).toBeVisible();
  await expect(select).toHaveValue('system');
  await expect(select.locator('optgroup')).toHaveCount(6);
  expect(await select.locator('optgroup').evaluateAll(groups => groups.map(g => g.label)))
    .toEqual(['Library', 'Appearance', 'Connections', 'Storage & Data', 'Accounts & Security', 'About']);

  // The tab's top shows right under the dropdown, without scrolling.
  const bar = await topBarBottom(page);
  expect(await tabTop(page)).toBeGreaterThanOrEqual(bar);
  await expect(page.locator('#settings-content .panel-title').first()).toBeInViewport();

  // Picking another tab opens it, names it in the address, and its top is in view.
  await select.selectOption('mcp');
  await loaded(page, 'Model Context Protocol (MCP) Server');
  await expect(page).toHaveURL(/#\/settings\?tab=mcp$/);
  await expect.poll(() => tabTop(page)).toBeGreaterThanOrEqual(bar);
  await expect(page.locator('#settings-content .panel-title').first()).toBeInViewport();

  // A reload keeps that tab, and the dropdown still shows it.
  await page.reload();
  await loaded(page, 'Model Context Protocol (MCP) Server');
  await expect(select).toHaveValue('mcp');
  expectNoBrowserErrors(page);
});

test('on a computer the Settings menu stays in view and every tab can be reached while a long tab is open', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/#/settings?tab=ui');
  await loaded(page, 'User Interface & Display');
  const sidebar = page.locator('.settings-nav-sidebar');
  const inWindow = () => sidebar.evaluate(el => {
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= window.innerHeight;
  });

  // At the top of the page and halfway down a long tab, the whole menu is in the window.
  expect(await inWindow(), 'the menu fits in the window at the top').toBe(true);
  await scrollPage(page, 'middle');
  expect(await inWindow(), 'the menu stays in the window while the tab scrolls').toBe(true);

  // When the menu is taller than the window it scrolls on its own, without moving the page.
  const security = page.locator('.settings-nav-btn[data-tab="security"]');
  const pageScroll = await page.evaluate(() => window.scrollY);
  const menuScrolls = await sidebar.evaluate(el => el.scrollHeight > el.clientHeight);
  if (menuScrolls) {
    const box = await sidebar.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 2000);
    await expect.poll(() => sidebar.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.scrollY)).toBe(pageScroll);
  }
  await expect(security).toBeInViewport();
  await security.click();
  await loaded(page, 'Security & Access Control');
  await expect(security).toHaveClass(/active/);

  // Opening a tab near the end of the menu shows its button in the menu.
  await page.goto('/#/settings?tab=about');
  await page.reload();
  await scrollPage(page, 0);
  await loaded(page);
  await expect(page.locator('.settings-nav-btn[data-tab="about"]')).toBeInViewport();
  expect(await inWindow(), 'the menu fits in the window').toBe(true);
  expectNoBrowserErrors(page);
});
