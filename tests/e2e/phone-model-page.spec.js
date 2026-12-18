// The model page and its 3D viewer on a phone (issue #175), and the full-screen
// viewer on top of everything.
const { test, expect, expectNoBrowserErrors, createModel, expectViewerLoaded } = require('./support/test');
const { PHONE, expectFitsScreen, expectInsideScreen } = require('./support/phone');

let modelId = null;

/** Opens the model page with a loaded viewer, making the model the first time. */
async function openModel(page) {
  if (!modelId) {
    await page.goto('/#/dashboard');
    modelId = await createModel(page, { name: 'E2E Phone Model Page With A Fairly Long Name For Testing', files: ['cube.stl'], variant: 'phone-model' });
  } else {
    await page.goto(`/#/models/${modelId}`);
  }
  await expect(page.locator('.detail-title')).toBeVisible();
  await expectViewerLoaded(page, modelId);
  return page.locator(`#stl-viewer-${modelId}`);
}

/** Checks that what is drawn at the top of the screen is the viewer, not the top bar. */
async function expectViewerOnTop(page, viewerId) {
  const onTop = await page.evaluate(id => {
    const viewer = document.getElementById(id);
    return [[20, 30], [window.innerWidth / 2, 20], [window.innerWidth - 20, window.innerHeight - 20]]
      .map(([x, y]) => viewer.contains(document.elementFromPoint(x, y)));
  }, viewerId);
  expect(onTop, 'the full-screen viewer covers the top bar and the sidebar').toEqual([true, true, true]);
}

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });

  test('the model page and its 3D viewer fit a phone screen', async ({ page }) => {
    const viewer = await openModel(page);
    await expectFitsScreen(page, 'the model page');

    // The path at the top keeps each part on one line.
    const category = page.locator('.breadcrumbs a').nth(1);
    expect((await category.boundingBox()).height, 'the category in the path is on one line').toBeLessThan(24);

    // No empty space between the badges and the buttons under the title.
    const meta = await page.locator('.detail-header .detail-meta').last().boundingBox();
    const actions = await page.locator('.detail-actions').boundingBox();
    expect(actions.y - (meta.y + meta.height), 'the buttons follow the badges').toBeLessThan(40);

    // The size on one line, and every viewer button and color inside the viewer.
    const dims = page.locator(`#stl-viewer-${modelId}-dims`);
    await expect(dims).toBeVisible();
    expect((await dims.boundingBox()).height, 'the size label is on one line').toBeLessThan(36);
    const area = await viewer.boundingBox();
    const controls = viewer.locator('.viewer-overlay-top .viewer-tool-btn:visible, .viewer-bottom-dock .viewer-tool-btn:visible, .viewer-bottom-dock .viewer-swatch:visible');
    const n = await controls.count();
    expect(n).toBeGreaterThan(8);
    for (let i = 0; i < n; i++) {
      const box = await controls.nth(i).boundingBox();
      const what = (await controls.nth(i).getAttribute('title')) || `viewer control ${i + 1}`;
      expect(box.x, `${what} starts inside the viewer`).toBeGreaterThanOrEqual(area.x);
      expect(box.x + box.width, `${what} ends inside the viewer`).toBeLessThanOrEqual(area.x + area.width + 0.5);
    }
    await expectInsideScreen(viewer.locator('.viewer-bottom-dock'), 'the view buttons under the model');

    // Full screen covers the top bar; the button turns it off again.
    await page.locator(`#stl-viewer-${modelId}-btn-fullscreen`).tap();
    await expect(viewer).toHaveClass(/viewer-fullscreen-active/);
    await expectViewerOnTop(page, `stl-viewer-${modelId}`);
    await page.locator(`#stl-viewer-${modelId}-btn-fullscreen`).tap();
    await expect(viewer).not.toHaveClass(/viewer-fullscreen-active/);
    expectNoBrowserErrors(page);
  });
});

test('on a computer the full-screen viewer covers the top bar and the sidebar while the pointer is on it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const viewer = await openModel(page);
  const button = page.locator(`#stl-viewer-${modelId}-btn-fullscreen`);
  await button.click();
  await expect(viewer).toHaveClass(/viewer-fullscreen-active/);
  // The pointer stays on the viewer, as after the click.
  await viewer.hover({ position: { x: 200, y: 200 } });
  await expectViewerOnTop(page, `stl-viewer-${modelId}`);
  await page.keyboard.press('Escape');
  await expect(viewer).not.toHaveClass(/viewer-fullscreen-active/);
  expectNoBrowserErrors(page);
});
