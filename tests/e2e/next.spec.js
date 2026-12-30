// The new front end at /next/ (issue #67): it loads, each page is its own file, a
// page that can't load shows an error in its place while the rest keeps working,
// and themes are data that can be switched while it runs.
const { test, expect, expectNoBrowserErrors } = require('./support/test');

async function openNext(page, hash = '#/') {
  await page.goto(`/next/${hash}`);
  await expect(page.locator('[data-test="app-drawer"]')).toContainText('LayerLoft');
}

test('the new front end opens at /next/ with its first page', async ({ page }) => {
  await openNext(page);
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/#\/dashboard$/);
  await expect(page).toHaveTitle('Dashboard · LayerLoft');
  // The link back to today's LayerLoft.
  await expect(page.getByRole('link', { name: "Today's LayerLoft" })).toHaveAttribute('href', '/');
  expectNoBrowserErrors(page);
});

test('an address with no page shows "Page not found" in the frame', async ({ page }) => {
  await openNext(page, '#/no-such-page');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to the start' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
  expectNoBrowserErrors(page);
});

test("a page whose file can't load shows an error box, and the frame keeps working", async ({ page }) => {
  await openNext(page);
  // The "Page not found" page's own file fails to download.
  await page.route(/\/next\/assets\/NotFoundPage-[^/]+\.js$/, route => route.abort());
  await page.evaluate(() => { location.hash = '#/broken'; });
  const box = page.locator('[data-test="page-error"]');
  await expect(box).toBeVisible();
  await expect(box).toContainText("This page couldn't be shown");
  // Everything around the page is still there and still works.
  await expect(page.locator('[data-test="app-drawer"]')).toContainText('LayerLoft');
  await page.unroute(/\/next\/assets\/NotFoundPage-[^/]+\.js$/);
  await page.evaluate(() => { location.hash = '#/'; });
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
  await expect(box).toHaveCount(0);
});

test('themes are data: switching to Light and to a theme made on the spot', async ({ page }) => {
  await openNext(page);
  const app = page.locator('.v-application');
  await expect(app).toHaveClass(/v-theme--layerloftDark/);
  await expect.poll(() => app.evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(18, 18, 18)');

  await page.evaluate(() => window.LayerLoftTheme.apply(window.LayerLoftTheme.builtIn.find(t => t.name === 'layerloftLight')));
  await expect(app).toHaveClass(/v-theme--layerloftLight/);
  await expect.poll(() => app.evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(248, 250, 252)');

  // A theme that isn't built in, the way a person's own theme will be loaded.
  await page.evaluate(() => window.LayerLoftTheme.apply({
    name: 'myOwnTheme',
    dark: true,
    colors: { background: '#202040', surface: '#2a2a50', primary: '#ff7a00' },
    rounded: 'pill',
    density: 'compact',
    font: { body: 'Georgia, serif' }
  }));
  await expect(app).toHaveClass(/v-theme--myOwnTheme/);
  await expect.poll(() => app.evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(32, 32, 64)');
  const button = page.locator('[data-test="dashboard-all-models"]');
  await expect(button).toHaveClass(/rounded-pill/);
  await expect(button).toHaveClass(/v-btn--density-compact/);
  await expect.poll(() => page.locator('.dash__sub').evaluate(el => getComputedStyle(el).fontFamily)).toContain('Georgia');
  expectNoBrowserErrors(page);
});
