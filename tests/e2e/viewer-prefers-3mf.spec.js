// A model with a 3MF (a project saved from a slicer, with its parts placed and colored) opens
// the 3D viewer on the 3MF, even when an STL was uploaded first and is the preview file.
const { test, expect, preparePage, createModel, expectNoBrowserErrors, expectViewerLoaded } = require('./support/test');

test('The viewer opens on the 3MF of a model, not on an STL uploaded before it', async ({ page }) => {
  await preparePage(page);
  const id = await createModel(page, { name: 'Viewer prefers 3MF', files: ['cube.stl', 'cube.3mf'], variant: 'prefers-3mf' });
  await expectViewerLoaded(page, id);
  const select = page.locator(`#stl-viewer-${id}-part-select`);
  await expect(select.locator('option:checked')).toHaveText(/\.3mf/);
  expectNoBrowserErrors(page);
});
