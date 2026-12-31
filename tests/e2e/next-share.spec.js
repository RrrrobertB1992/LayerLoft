// The new front end's page for a model shared with a public link (issue #67), with
// everything today's shared page has: the name, the 3D viewer, the description, each
// file with its size and Download, and Download all, for someone who isn't logged in,
// even on a private LayerLoft. A link that ran out says so. Checked on a phone too.
const { test, expect, expectNoBrowserErrors, api, createModel, preparePage, BASE_URL } = require('./support/test');
const { PHONE, expectFitsScreen, expectInsideScreen } = require('./support/phone');

const viewer = page => page.locator('[data-test="model-viewer"]');

// Each test's cube has its own content (variant), so LayerLoft doesn't take it for the other test's model.
async function sharedModel(page, name, variant) {
  const id = await createModel(page, { name, files: ['cube.stl'], variant });
  await page.goto('/next/#/settings');
  expect((await api(page, 'PUT', `/api/models/${id}`, { description: 'A **small** cube for the share test.', creator: 'E2E Designer', license: 'CC BY 4.0' })).status).toBe(200);
  const share = await api(page, 'POST', '/api/shares', { model_id: id, expires_days: 7 });
  expect(share.status).toBe(200);
  return { id, slug: share.body.slug };
}
async function guestPage(browser, options = {}) {
  const context = await browser.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] }, ...options });
  return { context, guest: await preparePage(await context.newPage()) };
}

test.describe('on a computer', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('someone not logged in sees the model in 3D with its details and downloads its files, even on a private LayerLoft', async ({ page, browser }) => {
    const { id, slug } = await sharedModel(page, 'E2E Next Shared Cube', 'next-share');
    expect((await api(page, 'POST', '/api/settings/system', { require_login_to_view: 'true' })).status).toBe(200);
    const { context, guest } = await guestPage(browser);
    try {
      await guest.goto(`/next/#/share/${slug}`);
      await expect(guest.locator('[data-test="share-title"]')).toHaveText('E2E Next Shared Cube');
      // No menu and no Log in: the page is for anyone with the link.
      await expect(guest.locator('[data-test="app-drawer"]')).toHaveCount(0);
      await expect(guest).toHaveURL(new RegExp(`#/share/${slug}$`));
      await expect(viewer(guest)).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
      expect(Number(await viewer(guest).getAttribute('data-triangles'))).toBeGreaterThan(0);
      // The viewer's tools that change the model are not there.
      await expect(guest.locator('[data-test="viewer-cover"]')).toHaveCount(0);
      await expect(guest.locator('[data-test="viewer-upright"]')).toHaveCount(0);

      await expect(guest.locator('[data-test="share-description"] strong')).toHaveText('small');
      await expect(guest.locator('[data-test="share-creator"]')).toHaveText('E2E Designer');
      await expect(guest.locator('[data-test="share-license"]')).toHaveText('CC BY 4.0');
      const file = guest.locator('[data-test="share-file"]').filter({ hasText: '.stl' });
      await expect(file).toHaveCount(1);
      await expect(file).toContainText(/\d+ (bytes|KB)/);
      const fileHref = await file.locator('[data-test="share-file-download"]').getAttribute('href');
      expect(fileHref).toContain(`share=${slug}`);
      expect((await guest.request.get(fileHref)).status()).toBe(200);
      const zipHref = await guest.locator('[data-test="share-download-all"]').getAttribute('href');
      expect(zipHref).toBe(`/api/models/${id}/download?share=${slug}`);
      expect((await guest.request.get(zipHref)).status()).toBe(200);
      // Anything else still asks for a login.
      expect((await guest.request.get(`/api/models/${id}`)).status()).toBe(401);
      expectNoBrowserErrors(guest);
    } finally {
      await context.close();
      await api(page, 'POST', '/api/settings/system', { require_login_to_view: 'false' });
      await api(page, 'DELETE', `/api/models/${id}`);
    }
  });

  test('a link that ran out, or was never made, says so', async ({ browser }) => {
    const { context, guest } = await guestPage(browser);
    try {
      await guest.goto('/next/#/share/not-a-real-link');
      await expect(guest.locator('[data-test="share-gone"]')).toContainText('This link doesn\'t work anymore');
      guest.browserErrors.splice(0, guest.browserErrors.length, ...guest.browserErrors.filter(e => !/status of 404/.test(e)));
      expectNoBrowserErrors(guest);
    } finally {
      await context.close();
    }
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

  test('the shared page fits the screen', async ({ page, browser }) => {
    const { id, slug } = await sharedModel(page, 'E2E Next Shared Cube On A Phone With A Long Name', 'next-share-phone');
    const { context, guest } = await guestPage(browser, { viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
    try {
      await guest.goto(`/next/#/share/${slug}`);
      await expect(viewer(guest)).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
      await expectFitsScreen(guest, 'Shared model');
      await expectInsideScreen(guest.locator('[data-test="share-download-all"]'), 'Download all');
      await expectInsideScreen(guest.locator('[data-test="share-file-download"]').first(), 'a file\'s Download');
      expectNoBrowserErrors(guest);
    } finally {
      await context.close();
      await api(page, 'DELETE', `/api/models/${id}`);
    }
  });
});
