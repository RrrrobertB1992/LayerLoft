// Send to printer: the dialog has a "Start printing right away" box, off by default, and
// the choice goes to the server. (The server side is checked in tests/release-check.js
// against a fake Moonraker; here the request is caught before it leaves the browser.)
const { test, expect, expectNoBrowserErrors, toasts, modal, api, createModel } = require('./support/test');

test('Send to printer asks whether to start the print, off unless ticked', async ({ page }) => {
  await page.goto('/#/dashboard');
  const before = ((await api(page, 'GET', '/api/settings/system')).body || {}).printers || '[]';
  try {
    await api(page, 'POST', '/api/settings/system', { enable_printers: 'true', printers: JSON.stringify([{ id: 'e2e-start', name: 'Start Test Printer', url: 'http://127.0.0.1:9' }]) });
    // The sidebar connects to the printer, so its address must be in the page's security
    // policy: reload, and answer that connection with a fake Moonraker.
    await page.routeWebSocket(/\/websocket$/, ws => ws.onMessage(() => {}));
    await page.reload();
    const id = await createModel(page, { name: 'Start print model', files: ['cube.stl'] });
    const fileId = (await api(page, 'GET', `/api/models/${id}`)).body.files[0].id;

    const sent = [];
    await page.route(`**/api/files/${fileId}/send-to-printer`, async route => {
      sent.push(route.request().postDataJSON());
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, started: sent.length === 2 }) });
    });

    // One printer: its name is shown and there is no list to pick from, but the box is there.
    await page.evaluate(fid => App.sendToPrinter(fid), fileId);
    const dialog = modal(page);
    await expect(dialog.locator('#modal-title')).toHaveText('Send to Moonraker');
    await expect(dialog).toContainText('Start Test Printer');
    await expect(dialog.locator('select')).toHaveCount(0);
    const box = dialog.locator('input[name="start_print"]');
    await expect(box).not.toBeChecked();
    await expect(dialog).toContainText('printer starts moving');
    await dialog.getByRole('button', { name: 'Send to Printer' }).click();
    await expect(toasts(page)).toContainText('sent successfully to Start Test Printer');
    expect(sent[0]).toEqual({ printer_id: 'e2e-start', start_print: false });

    await page.evaluate(fid => App.sendToPrinter(fid), fileId);
    await modal(page).locator('input[name="start_print"]').check();
    await modal(page).getByRole('button', { name: 'Send to Printer' }).click();
    await expect(toasts(page)).toContainText('print started');
    expect(sent[1]).toEqual({ printer_id: 'e2e-start', start_print: true });
    expectNoBrowserErrors(page);
  } finally {
    await api(page, 'POST', '/api/settings/system', { printers: before });
  }
});
