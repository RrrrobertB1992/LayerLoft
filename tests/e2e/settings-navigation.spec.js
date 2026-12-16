// Moving around Settings: a tab opens at its top (#137), the address names the open
// tab (#138), only the tab picked last fills the page (#139), and on a phone the
// menu scrolls away and a tapped tab comes into view (#140).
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

test('the System tab buttons and the menu open a tab at its top, and a reload or Back keeps it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/#/settings?tab=system');
  await loaded(page, 'System & Storage');

  // Configure MCP & View Guides sits low on the System tab (#137).
  const mcpButton = page.getByRole('button', { name: /Configure MCP & View Guides/ });
  await mcpButton.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(200);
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
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(200);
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
  await page.evaluate(() => window.scrollTo(0, 600));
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

test('on a phone the Settings menu scrolls away, and a tapped tab comes into view', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/settings?tab=system');
  await loaded(page, 'System & Storage');

  // Scrolled down, the menu's last button is not covered by the tab (#140).
  const about = page.locator('.settings-nav-btn[data-tab="about"]');
  await page.evaluate(() => window.scrollTo(0, 1500));
  await about.scrollIntoViewIfNeeded();
  const coveredBy = await about.evaluate(btn => {
    const r = btn.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return btn.contains(hit) ? null : (hit && (hit.closest('[id]') || hit).id || hit && hit.className);
  });
  expect(coveredBy, 'what covers the About LayerLoft button').toBeNull();

  // From the top of the page, tapping a tab brings its top into view, under the top bar.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator('.settings-nav-btn[data-tab="mcp"]').click();
  await loaded(page, 'Model Context Protocol (MCP) Server');
  // The page scrolls there smoothly, so wait for it to arrive.
  const bar = await topBarBottom(page);
  await expect.poll(() => tabTop(page)).toBeLessThan(bar + 40);
  expect(await tabTop(page)).toBeGreaterThanOrEqual(bar);
  await expect(page.locator('#settings-content .panel-title').first()).toBeInViewport();
  expectNoBrowserErrors(page);
});
