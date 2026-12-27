// Today's viewer keeps Wire and X-Ray on when the colors change, the file's own colors
// included (before, Original Colors drew the model solid again).
const { test, expect, preparePage, createModel, expectNoBrowserErrors, expectViewerLoaded, api } = require('./support/test');

test('Wire and X-Ray stay on when Original Colors or another color is picked', async ({ page }) => {
  await preparePage(page);
  const id = await createModel(page, { name: 'Viewer shading stays', files: ['cube-colors.3mf'], variant: 'viewer-shading' });
  try {
    await expectViewerLoaded(page, id);
    const viewer = page.locator(`#stl-viewer-${id}`);
    const dock = viewer.locator('.viewer-bottom-dock');
    await expect(dock.locator('[data-color="original"]')).toBeVisible();
    for (const mode of ['xray', 'wireframe']) {
      await dock.locator(`[data-shading="${mode}"]`).click();
      await expect(viewer).toHaveAttribute('data-drawn-shading', mode);
      await dock.locator('[data-color="#f97316"]').click();
      await expect(viewer).toHaveAttribute('data-drawn-shading', mode);
      await dock.locator('[data-color="original"]').click();
      await expect(viewer).toHaveAttribute('data-drawn-shading', mode);
    }
    await dock.locator('[data-shading="solid"]').click();
    await expect(viewer).toHaveAttribute('data-drawn-shading', 'solid');
    expectNoBrowserErrors(page);
  } finally {
    await api(page, 'DELETE', `/api/models/${id}`);
  }
});
