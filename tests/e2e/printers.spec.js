// Settings > 3D Printers: a printer can be added with only a bed size (from a
// preset), edited with the same form, and its sidebar status widget reconnects
// after its address changes (issues #57 and #58). The printers' Moonraker
// websockets are answered by the test itself, so nothing real is contacted.
const { test, expect, expectNoBrowserErrors, toasts, api } = require('./support/test');

async function savedPrinters(page) {
  const { body } = await api(page, 'GET', '/api/settings/system');
  return JSON.parse((body && body.printers) || '[]');
}

// If the test fails halfway, take its printers away again, so the next
// tests don't try to reach them.
test.afterEach(async ({ page }) => {
  const left = await savedPrinters(page);
  const kept = left.filter(p => !/^E2E /.test(p.name || ''));
  if (kept.length !== left.length) await api(page, 'POST', '/api/settings/system', { printers: JSON.stringify(kept) });
});

test('a printer can be added with a bed size only, then edited', async ({ page }) => {
  // Fake Moonraker printers: every connection is recorded and gets a temperature.
  const connections = [];
  await page.routeWebSocket(/\/websocket$/, ws => {
    connections.push(ws.url());
    ws.onMessage(message => {
      const msg = JSON.parse(String(message));
      if (msg.method === 'printer.objects.subscribe') {
        ws.send(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { status: { extruder: { temperature: 210 }, heater_bed: { temperature: 60 } } } }));
      }
    });
  });
  page.on('dialog', d => d.accept());

  await page.goto('/#/settings?tab=printers');
  const content = page.locator('#settings-content');
  const form = content.locator('#printer-form');
  await expect(form).toBeVisible();
  await expect(form.locator('input[name="url"]')).not.toHaveAttribute('required', /.*/);

  // A preset fills the bed size and the empty name in. No URL: a bed-check-only printer.
  await form.locator('select[name="preset"]').selectOption({ label: 'Snapmaker U1 (270 × 270 × 270 mm)' });
  await expect(form.locator('input[name="name"]')).toHaveValue('Snapmaker U1');
  await expect(form.locator('input[name="bed_width"]')).toHaveValue('270');
  await expect(form.locator('input[name="bed_height"]')).toHaveValue('270');
  await form.locator('input[name="name"]').fill('E2E Bed Only');
  await form.getByRole('button', { name: 'Add Printer' }).click();
  await expect(toasts(page)).toContainText('Printer added');
  const row = content.locator('.printer-item', { hasText: 'E2E Bed Only' });
  await expect(row).toContainText('No network connection');
  await expect(row).toContainText('270 × 270 × 270 mm');
  // No address, so no sidebar widget and no connection.
  await expect(page.locator('#nav-printers-widget')).not.toContainText('E2E Bed Only');

  // Only part of a bed size is refused.
  await form.locator('input[name="name"]').fill('E2E Half Bed');
  await form.locator('input[name="bed_width"]').fill('200');
  await form.getByRole('button', { name: 'Add Printer' }).click();
  await expect(toasts(page)).toContainText('Fill in the bed width, depth and max height');
  await expect(content.locator('.printer-item', { hasText: 'E2E Half Bed' })).toHaveCount(0);

  // Edit: the same form, filled in. Give it an address and an API key.
  await row.getByRole('button', { name: 'Edit' }).click();
  await expect(content.locator('#printer-form-box h4')).toHaveText('Edit E2E Bed Only');
  await expect(form.locator('input[name="name"]')).toHaveValue('E2E Bed Only');
  await expect(form.locator('input[name="bed_depth"]')).toHaveValue('270');
  await form.locator('input[name="url"]').fill('http://127.0.0.1:9');
  await form.locator('input[name="api_key"]').fill('e2e-key');
  await form.getByRole('button', { name: 'Save Printer' }).click();
  await expect(toasts(page)).toContainText('Printer saved');
  await expect(content.locator('.printer-item', { hasText: 'E2E Bed Only' })).toContainText('127.0.0.1:9');
  const before = (await savedPrinters(page)).find(p => p.name === 'E2E Bed Only');
  expect(before).toMatchObject({ url: 'http://127.0.0.1:9', api_key: 'e2e-key', bed_width: 270, bed_depth: 270, bed_height: 270 });

  // The sidebar widget connects and shows the temperatures.
  const widget = page.locator(`#printer-widget-${before.id}`);
  await expect(widget).toContainText('E2E Bed Only');
  await expect(widget.locator('.nozzle-temp')).toHaveText('N: 210°C');
  expect(connections).toContain('ws://127.0.0.1:9/websocket');

  // Edit again: a new name and address, the key field left empty, a smaller bed.
  const editedRow = content.locator('.printer-item', { hasText: 'E2E Bed Only' });
  await editedRow.getByRole('button', { name: 'Edit' }).click();
  await expect(form.locator('input[name="api_key"]')).toHaveValue('');
  await expect(form.locator('input[name="api_key"]')).toHaveAttribute('placeholder', 'Leave empty to keep the saved key');
  await form.locator('input[name="name"]').fill('E2E Edited');
  await form.locator('input[name="url"]').fill('http://127.0.0.2:9/');
  await form.locator('input[name="bed_width"]').fill('220');
  await form.locator('input[name="bed_depth"]').fill('220');
  await form.locator('input[name="bed_height"]').fill('250');
  await form.getByRole('button', { name: 'Save Printer' }).click();
  // The first save's toast can still be showing, so wait for the list to change.
  await expect(content.locator('.printer-item', { hasText: 'E2E Edited' })).toContainText('220 × 220 × 250 mm');
  const after = (await savedPrinters(page)).find(p => p.id === before.id);
  // Same id, the key kept, the address without its last slash.
  expect(after).toMatchObject({ name: 'E2E Edited', url: 'http://127.0.0.2:9', api_key: 'e2e-key', bed_width: 220, bed_depth: 220, bed_height: 250 });

  // The widget reconnects to the new address.
  await expect(widget).toContainText('E2E Edited');
  await expect.poll(() => connections).toContain('ws://127.0.0.2:9/websocket');
  await expect(widget.locator('.nozzle-temp')).toHaveText('N: 210°C');

  // Cancel leaves an edit without saving.
  await content.locator('.printer-item', { hasText: 'E2E Edited' }).getByRole('button', { name: 'Edit' }).click();
  await form.locator('input[name="name"]').fill('E2E Not Saved');
  await content.getByRole('button', { name: 'Cancel' }).click();
  await expect(content.locator('#printer-form-box h4')).toHaveText('Add a Printer');
  await expect(content.locator('.printer-item', { hasText: 'E2E Not Saved' })).toHaveCount(0);

  // Removing it takes its widget away too.
  await content.locator('.printer-item', { hasText: 'E2E Edited' }).getByRole('button', { name: 'Delete' }).click();
  await expect(toasts(page)).toContainText('Printer removed');
  await expect(page.locator(`#printer-widget-${before.id}`)).toHaveCount(0);
  expect((await savedPrinters(page)).some(p => p.id === before.id)).toBe(false);
  expectNoBrowserErrors(page);
});
