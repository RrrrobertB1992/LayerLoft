// The bed check (issue #59): the model page measures a model's 3D files with the
// viewer's loaders and says which printers they fit on, the Models page's "Fits on"
// filter lists the models that fit a printer, "Measure now" measures the files that
// aren't measured yet, and a smart collection can use "Fits on printer".
const { test, expect, expectNoBrowserErrors, toasts, modal, api, createModel } = require('./support/test');

const BIG = { id: 'e2e-bed-big', name: 'E2E Big Bed', bed_width: 100, bed_depth: 100, bed_height: 100 };
const TINY = { id: 'e2e-bed-tiny', name: 'E2E Tiny Bed', bed_width: 10, bed_depth: 10, bed_height: 10 };

test('the model page, the "Fits on" filter and the smart rule say which printers a model fits on', async ({ page }) => {
  await page.goto('/#/dashboard');
  const { body: settings } = await api(page, 'GET', '/api/settings/system');
  const before = (settings && settings.printers) || '[]';
  const saved = await api(page, 'POST', '/api/settings/system', { printers: JSON.stringify([...JSON.parse(before), BIG, TINY]) });
  expect(saved.status).toBe(200);

  try {
    // The page reads the printers when it starts.
    await page.reload();

    // A 20 mm cube as an STL and as a 3MF: both are measured on the model page.
    const id = await createModel(page, { name: 'E2E Bed Cube', files: ['cube.stl', 'cube.3mf'], variant: 'bedcheck' });
    const panel = page.locator('#bed-check-panel');
    await expect(panel).toBeVisible();
    await expect(panel.locator('.panel-title')).toHaveText('Printer Fit');
    const files = panel.locator('.bed-check-file');
    await expect(files).toHaveCount(2);
    for (const file of await files.all()) {
      await expect(file.locator('.bed-check-size')).toHaveText('20.0 × 20.0 × 20.0 mm', { timeout: 30000 });
      await expect(file.locator(`.bed-fit[data-printer-id="${BIG.id}"]`)).toHaveText(`✓ Fits on ${BIG.name}`);
      await expect(file.locator(`.bed-fit[data-printer-id="${TINY.id}"]`)).toHaveText(`✕ Doesn't fit on ${TINY.name}: too big for the bed`);
    }

    // The sizes are saved, so the filter finds the model.
    await expect.poll(async () => {
      const { body } = await api(page, 'GET', `/api/models/${id}`);
      return body.files.filter(f => f.size && f.size.x === 20).length;
    }).toBe(2);
    expectNoBrowserErrors(page);

    await page.goto('/#/models');
    const fits = page.locator('#filter-fits');
    await expect(fits.locator('option')).toContainText(['Any Printer', `Fits on ${BIG.name}`, `Fits on ${TINY.name}`]);
    await fits.selectOption(BIG.id);
    await expect(page).toHaveURL(new RegExp(`fits=${BIG.id}`));
    const card = page.locator(`#models-grid .model-card[data-model-id="${id}"]`);
    await expect(card).toBeVisible();
    await expect(page.locator('#fits-note')).not.toBeEmpty();

    // "Save search as smart collection" keeps the printer as a rule.
    await page.locator('#save-smart-search-btn').click();
    const dialog = modal(page);
    await expect(dialog.locator('#modal-title')).toHaveText('New Collection');
    await expect(dialog.locator('select[name="smart_field"]')).toHaveValue('fitsOn');
    await expect(dialog.locator('select[name="smart_value"]')).toHaveValue(BIG.id);
    await expect(dialog.locator('#smart-rules-count')).toContainText('match');
    await dialog.locator('input[name="name"]').fill('E2E Fits Big');
    await dialog.getByRole('button', { name: 'Create' }).click();
    await expect(toasts(page)).toContainText('Collection created');
    await page.locator('#sidebar-collections-list a').filter({ hasText: 'E2E Fits Big' }).click();
    await expect(page.locator('.smart-rules-summary')).toContainText(`Fits on printer is ${BIG.name}`);
    await expect(page.locator(`#collection-models-grid .model-card[data-model-id="${id}"]`)).toBeVisible();

    await page.goto('/#/models');
    await page.locator('#filter-fits').selectOption(TINY.id);
    await expect(page).toHaveURL(new RegExp(`fits=${TINY.id}`));
    await expect(page.locator('#models-grid')).not.toContainText('E2E Bed Cube');

    // Turned upright the other way, the STL is measured again: until then the model
    // isn't listed, and "Measure now" measures it from the Models page.
    const { body: model } = await api(page, 'GET', `/api/models/${id}`);
    const stl = model.files.find(f => f.file_type === 'stl');
    expect((await api(page, 'PUT', `/api/files/${stl.id}/up-axis`, { up_axis: 'y' })).status).toBe(200);
    await page.goto(`/#/models?fits=${BIG.id}`);
    const note = page.locator('#fits-note');
    await expect(note).toContainText('been measured yet');
    await expect(page.locator(`#models-grid .model-card[data-model-id="${id}"]`)).toHaveCount(0);
    await note.getByRole('button', { name: 'Measure now' }).click();
    await expect(toasts(page)).toContainText('Measured', { timeout: 60000 });
    await expect(page.locator(`#models-grid .model-card[data-model-id="${id}"]`)).toBeVisible();
    const { body: after } = await api(page, 'GET', `/api/models/${id}`);
    expect(after.files.find(f => f.id === stl.id).size).toEqual({ x: 20, y: 20, z: 20 });
  } finally {
    await api(page, 'POST', '/api/settings/system', { printers: before });
  }
});

test('AMF, glTF and PLY files are measured for the bed check too', async ({ page }) => {
  await page.goto('/#/dashboard');
  const { body: settings } = await api(page, 'GET', '/api/settings/system');
  const before = (settings && settings.printers) || '[]';
  expect((await api(page, 'POST', '/api/settings/system', { printers: JSON.stringify([...JSON.parse(before), BIG, TINY]) })).status).toBe(200);

  try {
    await page.reload();
    // The same 20 mm cube as AMF, GLB, glTF (with its .bin) and PLY.
    const id = await createModel(page, { name: 'E2E Bed Formats', files: ['cube.amf', 'cube.glb', 'cube.gltf', 'cube.bin', 'cube.ply'], variant: 'bedformats' });
    const panel = page.locator('#bed-check-panel');
    await expect(panel).toBeVisible();
    const files = panel.locator('.bed-check-file');
    await expect(files).toHaveCount(4);
    for (const file of await files.all()) {
      await expect(file.locator('.bed-check-size')).toHaveText('20.0 × 20.0 × 20.0 mm', { timeout: 30000 });
      await expect(file.locator(`.bed-fit[data-printer-id="${BIG.id}"]`)).toHaveText(`✓ Fits on ${BIG.name}`);
      await expect(file.locator(`.bed-fit[data-printer-id="${TINY.id}"]`)).toHaveText(`✕ Doesn't fit on ${TINY.name}: too big for the bed`);
    }
    await expect.poll(async () => {
      const { body } = await api(page, 'GET', `/api/models/${id}`);
      return body.files.filter(f => f.size && Math.abs(f.size.x - 20) < 0.01 && Math.abs(f.size.y - 20) < 0.01 && Math.abs(f.size.z - 20) < 0.01).length;
    }).toBe(4);
    expectNoBrowserErrors(page);
  } finally {
    await api(page, 'POST', '/api/settings/system', { printers: before });
  }
});
