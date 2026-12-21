// Settings > 3D Printers: a printer can be added with only a bed size (from a
// preset), edited with the same pop-up form, and its sidebar status widget
// reconnects after its address changes (issues #57 and #58). The tab has the
// printers' on/off switch and a Test connection button. The printers' Moonraker
// websockets are answered by the test itself, so nothing real is contacted.
const { test, expect, expectNoBrowserErrors, toasts, api, ADMIN } = require('./support/test');

// The pop-up with the Add or Edit printer form.
const printerForm = page => page.locator('#modal-overlay.active #printer-form');
const addButton = page => page.locator('#settings-content .panel-header').getByRole('button', { name: 'Add printer' });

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
  await api(page, 'POST', '/api/settings/system', { enable_printers: 'true' });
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
  const form = printerForm(page);
  // The form opens in a pop-up from the Add printer button, not on the page.
  await expect(addButton(page)).toBeVisible();
  await expect(content.locator('#printer-form')).toHaveCount(0);
  await addButton(page).click();
  await expect(page.locator('#modal-title')).toHaveText('Add printer');
  await expect(form).toBeVisible();
  await expect(form.locator('input[name="name"]')).toBeFocused();
  await expect(form.locator('input[name="url"]')).not.toHaveAttribute('required', /.*/);
  // The temperature, API key and Test fields only show with an address.
  await expect(form.locator('.printer-connection-fields')).toBeHidden();

  // The presets are grouped by maker. Picking one fills the bed size and the empty name in.
  const preset = form.locator('select[name="preset"]');
  await expect(preset.locator('optgroup[label="Flashforge"] option')).toContainText(['Flashforge Adventurer 5M (220 × 220 × 220 mm)']);
  await preset.selectOption({ label: 'Flashforge Adventurer 5M (220 × 220 × 220 mm)' });
  await expect(form.locator('input[name="name"]')).toHaveValue('Flashforge Adventurer 5M');
  await expect(form.locator('input[name="bed_depth"]')).toHaveValue('220');
  await form.locator('input[name="name"]').fill('');
  // No URL: a bed-check-only printer.
  await preset.selectOption({ label: 'Snapmaker U1 (270 × 270 × 270 mm)' });
  await expect(form.locator('input[name="name"]')).toHaveValue('Snapmaker U1');
  await expect(form.locator('input[name="bed_width"]')).toHaveValue('270');
  await expect(form.locator('input[name="bed_height"]')).toHaveValue('270');
  await form.locator('input[name="name"]').fill('E2E Bed Only');
  await form.getByRole('button', { name: 'Add printer' }).click();
  await expect(toasts(page)).toContainText('Printer added');
  await expect(form).toHaveCount(0);
  const row = content.locator('.printer-item', { hasText: 'E2E Bed Only' });
  await expect(row).toContainText('No network connection');
  await expect(row).toContainText('270 × 270 × 270 mm');
  await expect(row.locator('.printer-status-dot')).toHaveAttribute('data-state', 'none');
  // No address, so no sidebar widget and no connection.
  await expect(page.locator('#nav-printers-widget')).not.toContainText('E2E Bed Only');

  // Saving only redraws the list, so the page keeps the tab and its box.
  await expect(content.locator('#printers-list-box')).toBeVisible();

  // Only part of a bed size is refused, and the form stays open to fix it.
  await addButton(page).click();
  await form.locator('input[name="name"]').fill('E2E Half Bed');
  await form.locator('input[name="bed_width"]').fill('200');
  await form.getByRole('button', { name: 'Add printer' }).click();
  await expect(toasts(page)).toContainText('Fill in the bed width, depth and max height');
  await expect(form).toBeVisible();
  await expect(content.locator('.printer-item', { hasText: 'E2E Half Bed' })).toHaveCount(0);
  await form.getByRole('button', { name: 'Cancel' }).click();
  await expect(form).toHaveCount(0);

  // Edit: the same form, filled in. Give it an address and an API key.
  await row.getByRole('button', { name: 'Edit' }).click();
  await expect(page.locator('#modal-title')).toHaveText('Edit E2E Bed Only');
  await expect(form.locator('input[name="name"]')).toHaveValue('E2E Bed Only');
  await expect(form.locator('input[name="bed_depth"]')).toHaveValue('270');
  await form.locator('input[name="url"]').fill('http://127.0.0.1:9');
  await expect(form.locator('.printer-connection-fields')).toBeVisible();
  await form.locator('input[name="api_key"]').fill('e2e-key');
  await form.getByRole('button', { name: 'Save printer' }).click();
  await expect(toasts(page)).toContainText('Printer saved');
  await expect(content.locator('.printer-item', { hasText: 'E2E Bed Only' })).toContainText('127.0.0.1:9');
  const before = (await savedPrinters(page)).find(p => p.name === 'E2E Bed Only');
  // The page only learns that a key is saved, not the key.
  expect(before).toMatchObject({ url: 'http://127.0.0.1:9', has_api_key: true, bed_width: 270, bed_depth: 270, bed_height: 270 });
  expect(before.api_key).toBeUndefined();

  // The sidebar widget connects and shows the temperatures.
  const widget = page.locator(`#printer-widget-${before.id}`);
  await expect(widget).toContainText('E2E Bed Only');
  await expect(widget.locator('.nozzle-temp')).toHaveText('N: 210°C');
  expect(connections).toContain('ws://127.0.0.1:9/websocket');
  // Its row in the list shows it as connected too.
  await expect(content.locator('.printer-item', { hasText: 'E2E Bed Only' }).locator('.printer-status-dot')).toHaveAttribute('data-state', 'online');

  // Edit again: a new name and address, the key field left empty, a smaller bed.
  const editedRow = content.locator('.printer-item', { hasText: 'E2E Bed Only' });
  await editedRow.getByRole('button', { name: 'Edit' }).click();
  await expect(form.locator('input[name="api_key"]')).toHaveValue('');
  await expect(form.locator('input[name="api_key"]')).toHaveAttribute('placeholder', 'Leave empty to keep the saved key');
  // The Owner can show the saved key, after typing their password.
  await form.getByRole('button', { name: 'Show key' }).click();
  await form.getByLabel('Your password, to show the saved key').fill(ADMIN.password);
  await form.getByRole('button', { name: 'Show', exact: true }).click();
  await expect(form.locator('.secret-reveal-value')).toHaveValue('e2e-key');
  await form.getByRole('button', { name: 'Hide' }).click();
  await expect(form.locator('.secret-reveal-value')).toHaveCount(0);
  await form.locator('input[name="name"]').fill('E2E Edited');
  await form.locator('input[name="url"]').fill('http://127.0.0.2:9/');
  await form.locator('input[name="bed_width"]').fill('220');
  await form.locator('input[name="bed_depth"]').fill('220');
  await form.locator('input[name="bed_height"]').fill('250');
  await form.getByRole('button', { name: 'Save printer' }).click();
  // The first save's toast can still be showing, so wait for the list to change.
  await expect(content.locator('.printer-item', { hasText: 'E2E Edited' })).toContainText('220 × 220 × 250 mm');
  const after = (await savedPrinters(page)).find(p => p.id === before.id);
  // Same id, the key kept, the address without its last slash.
  expect(after).toMatchObject({ name: 'E2E Edited', url: 'http://127.0.0.2:9', has_api_key: true, bed_width: 220, bed_depth: 220, bed_height: 250 });
  const kept = await api(page, 'POST', '/api/system/secrets/reveal', { secret: `printer:${before.id}`, password: ADMIN.password });
  expect(kept.body.value).toBe('e2e-key');

  // The widget reconnects to the new address.
  await expect(widget).toContainText('E2E Edited');
  await expect.poll(() => connections).toContain('ws://127.0.0.2:9/websocket');
  await expect(widget.locator('.nozzle-temp')).toHaveText('N: 210°C');

  // Cancel leaves an edit without saving (after asking about the change).
  await content.locator('.printer-item', { hasText: 'E2E Edited' }).getByRole('button', { name: 'Edit' }).click();
  await form.locator('input[name="name"]').fill('E2E Not Saved');
  await form.getByRole('button', { name: 'Cancel' }).click();
  await expect(form).toHaveCount(0);
  await expect(content.locator('.printer-item', { hasText: 'E2E Not Saved' })).toHaveCount(0);
  expect((await savedPrinters(page)).find(p => p.id === before.id).name).toBe('E2E Edited');

  // Removing it takes its widget away too.
  await content.locator('.printer-item', { hasText: 'E2E Edited' }).getByRole('button', { name: 'Delete' }).click();
  await expect(toasts(page)).toContainText('Printer removed');
  await expect(page.locator(`#printer-widget-${before.id}`)).toHaveCount(0);
  expect((await savedPrinters(page)).some(p => p.id === before.id)).toBe(false);
  expectNoBrowserErrors(page);
});

test('a printer shows its first nozzle, every nozzle, or no temperatures in the sidebar', async ({ page }) => {
  // A fake four-toolhead Klipper printer (like the Snapmaker U1): it lists its
  // objects and answers a subscription with the temperatures asked for.
  const subscribed = [];
  const listed = [];
  const temps = { extruder: 26, extruder1: 25, extruder2: 210.4, extruder3: 24, heater_bed: 60 };
  await page.routeWebSocket(/\/websocket$/, ws => {
    ws.onMessage(message => {
      const msg = JSON.parse(String(message));
      if (msg.method === 'printer.objects.list') {
        listed.push(ws.url());
        ws.send(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { objects: ['webhooks', 'heater_bed', 'extruder', 'extruder1', 'extruder2', 'extruder3', 'extruder_stepper e1', 'toolhead'] } }));
      }
      if (msg.method === 'printer.objects.subscribe') {
        const names = Object.keys(msg.params.objects).sort();
        subscribed.push({ url: ws.url(), names });
        const status = {};
        names.filter(n => n in temps).forEach(n => { status[n] = { temperature: temps[n], target: 0 }; });
        ws.send(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { status } }));
        // A later update carries only what changed; the rest stays shown.
        setTimeout(() => ws.send(JSON.stringify({ jsonrpc: '2.0', method: 'notify_status_update', params: [{ heater_bed: { temperature: 61 } }, 0] })), 200);
      }
    });
  });
  page.on('dialog', d => d.accept());
  // Only this test's printer counts, in case another printer is saved.
  const URL = 'ws://127.0.0.3:9/websocket';
  const mine = () => subscribed.filter(s => s.url === URL);

  await page.goto('/#/settings?tab=printers');
  const content = page.locator('#settings-content');
  const form = printerForm(page);
  const choice = form.locator('select[name="sidebar_temps"]');
  await addButton(page).click();
  await expect(form).toBeVisible();
  await form.locator('input[name="url"]').fill('http://127.0.0.3:9');

  // One choice, not two checkboxes that could both be ticked. New printers start
  // with the first nozzle and the bed, as before.
  await expect(form.locator('input[name="show_all_nozzles"], input[name="hide_temps"]')).toHaveCount(0);
  await expect(choice).toHaveValue('first');
  await expect(choice.locator('option')).toHaveText(['First nozzle and the bed (N, B)', 'Every nozzle and the bed (N1, N2…, B)', 'Hidden (only whether it is connected)']);
  await expect(form.getByLabel('Temperatures in the sidebar')).toBeVisible();
  await form.locator('input[name="name"]').fill('E2E Four Heads');
  await form.getByRole('button', { name: 'Add printer' }).click();
  await expect(toasts(page)).toContainText('Printer added');
  const saved = (await savedPrinters(page)).find(p => p.name === 'E2E Four Heads');
  expect(saved.sidebar_temps).toBe('first');
  const widget = page.locator(`#printer-widget-${saved.id}`);
  const tempsLine = widget.locator('.sidebar-printer-temps');
  await expect(tempsLine).toHaveText(/^N: 26°C\s*B: 61°C$/);
  expect(listed).toHaveLength(0);
  expect(mine()[mine().length - 1].names).toEqual(['display_status', 'extruder', 'heater_bed', 'print_stats', 'virtual_sdcard']);

  // Every nozzle: the printer is asked which nozzles it has, and all four show.
  const row = () => content.locator('.printer-item', { hasText: 'E2E Four Heads' });
  await row().getByRole('button', { name: 'Edit' }).click();
  await choice.selectOption('all');
  await form.getByRole('button', { name: 'Save printer' }).click();
  await expect(row()).toContainText('All nozzles shown');
  expect((await savedPrinters(page)).find(p => p.id === saved.id).sidebar_temps).toBe('all');
  await expect(widget.locator('.nozzle-temp')).toHaveText(['N1: 26°C', 'N2: 25°C', 'N3: 210°C', 'N4: 24°C']);
  await expect(widget.locator('.bed-temp')).toHaveText('B: 61°C');
  expect(listed).toContain(URL);
  expect(mine()[mine().length - 1].names).toEqual(['display_status', 'extruder', 'extruder1', 'extruder2', 'extruder3', 'heater_bed', 'print_stats', 'virtual_sdcard']);

  // The line fits in the sidebar, and the edit form shows the saved choice.
  const box = await widget.boundingBox();
  const lineBox = await tempsLine.boundingBox();
  expect(lineBox.x + lineBox.width).toBeLessThanOrEqual(box.x + box.width + 1);
  await row().getByRole('button', { name: 'Edit' }).click();
  await expect(choice).toHaveValue('all');

  // Hidden: no temperatures, no subscription, but still shown as connected.
  const subscriptionsBefore = mine().length;
  await choice.selectOption('hidden');
  await form.getByRole('button', { name: 'Save printer' }).click();
  await expect(row()).toContainText('Temperatures hidden');
  await expect(row()).not.toContainText('All nozzles shown');
  await expect(widget).toContainText('E2E Four Heads');
  await expect(widget.locator('.sidebar-printer-temps')).toHaveCount(0);
  await expect(widget.locator('.status-dot')).toHaveAttribute('style', /var\(--success\)/);
  await page.waitForTimeout(500);
  expect(mine().length).toBe(subscriptionsBefore);

  // Back to the first nozzle: the old line returns.
  await row().getByRole('button', { name: 'Edit' }).click();
  await choice.selectOption('first');
  await form.getByRole('button', { name: 'Save printer' }).click();
  await expect(row()).not.toContainText('Temperatures hidden');
  await expect(tempsLine).toHaveText(/^N: 26°C\s*B: 61°C$/);

  await row().getByRole('button', { name: 'Delete' }).click();
  await expect(toasts(page)).toContainText('Printer removed');
  expectNoBrowserErrors(page);
});

test('a printer saved by 4.4.2 with both temperature checkboxes ticked becomes hidden', async ({ page }) => {
  const subscribed = [];
  await page.routeWebSocket(/\/websocket$/, ws => {
    ws.onMessage(message => {
      const msg = JSON.parse(String(message));
      if (msg.method === 'printer.objects.subscribe') subscribed.push(ws.url());
    });
  });
  // What 4.4.2 saved: two checkboxes. LayerLoft keeps one choice, and hidden wins.
  await page.goto('/#/settings?tab=printers');
  const others = await savedPrinters(page);
  const old = { id: 'e2e-old-both', name: 'E2E Old Both', url: 'http://127.0.0.4:9', show_all_nozzles: true, hide_temps: true };
  expect((await api(page, 'POST', '/api/settings/system', { printers: JSON.stringify([...others, old]) })).status).toBe(200);
  const stored = (await savedPrinters(page)).find(p => p.id === old.id);
  expect(stored).toEqual({ id: old.id, name: old.name, url: old.url, sidebar_temps: 'hidden' });

  // Load the page again, so the sidebar and the form read the saved printer.
  await page.reload();
  const content = page.locator('#settings-content');
  const row = content.locator('.printer-item', { hasText: 'E2E Old Both' });
  await expect(row).toContainText('Temperatures hidden');
  const widget = page.locator(`#printer-widget-${old.id}`);
  await expect(widget.locator('.status-dot')).toHaveAttribute('style', /var\(--success\)/);
  await expect(widget.locator('.sidebar-printer-temps')).toHaveCount(0);
  await row.getByRole('button', { name: 'Edit' }).click();
  await expect(printerForm(page).locator('select[name="sidebar_temps"]')).toHaveValue('hidden');
  expect(subscribed).not.toContain('ws://127.0.0.4:9/websocket');
  expectNoBrowserErrors(page);
});

test('the 3D Printers tab has the on/off switch and tests a connection before saving', async ({ page }) => {
  // Two fake addresses: a two-toolhead Klipper printer, and one that refuses.
  await page.routeWebSocket(/\/websocket$/, ws => {
    if (ws.url().startsWith('ws://127.0.0.6:')) return ws.close();
    ws.onMessage(message => {
      const msg = JSON.parse(String(message));
      if (msg.method === 'printer.objects.list') {
        ws.send(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { objects: ['heater_bed', 'extruder', 'extruder1', 'toolhead'] } }));
      }
    });
  });
  page.on('dialog', d => d.accept());

  // The switch lives on this tab now, not under User Interface, and names only Moonraker.
  await page.goto('/#/settings?tab=ui');
  await expect(page.locator('#settings-content input[name="enable_categories"]')).toHaveCount(1);
  await expect(page.locator('#settings-content input[name="enable_printers"]')).toHaveCount(0);
  await page.locator('.settings-nav-btn[data-tab="printers"]').click();
  const content = page.locator('#settings-content');
  const toggle = content.locator('.printers-toggle');
  await expect(toggle).toContainText('Use 3D printers');
  await expect(toggle).toContainText('Moonraker');
  await expect(toggle).not.toContainText('OctoPrint');
  await expect(toggle.locator('input')).toBeChecked();
  await expect(content.locator('.printers-off-note')).toBeHidden();

  // Off: the note shows, the sidebar hides the printers and the bed list is empty.
  await toggle.click();
  await expect(toasts(page)).toContainText('Printers disabled');
  await expect(content.locator('.printers-off-note')).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-enable-printers', 'false');
  expect((await api(page, 'GET', '/api/printers')).body).toEqual([]);
  // It stays off after a reload, and turns back on.
  await page.reload();
  await expect(content.locator('.printers-toggle input')).not.toBeChecked();
  await content.locator('.printers-toggle').click();
  await expect(toasts(page)).toContainText('Printers enabled');
  await expect(content.locator('.printers-off-note')).toBeHidden();
  await expect(page.locator('body')).toHaveAttribute('data-enable-printers', 'true');

  // Test connection, before anything is saved.
  await addButton(page).click();
  const form = printerForm(page);
  const result = form.locator('.printer-test-result');
  await form.locator('input[name="url"]').fill('http://127.0.0.5:9');
  await form.getByRole('button', { name: 'Test connection' }).click();
  await expect(result).toHaveText('Connected. Klipper reports 2 nozzles.');
  await expect(result).toHaveAttribute('data-state', 'ok');
  await form.locator('input[name="url"]').fill('http://127.0.0.6:9');
  await expect(result).toHaveText('');
  await form.getByRole('button', { name: 'Test connection' }).click();
  await expect(result).toHaveText(/Couldn't connect/);
  await expect(result).toHaveAttribute('data-state', 'error');
  // Testing saves nothing.
  await form.getByRole('button', { name: 'Cancel' }).click();
  expect((await savedPrinters(page)).some(p => p.url === 'http://127.0.0.6:9')).toBe(false);
  expectNoBrowserErrors(page);
});
