// The sidebar printer card shows what a printer is printing and how far along it is,
// only while it prints or is paused, and not when the printer's temperatures are hidden.
const { test, expect, expectNoBrowserErrors, api } = require('./support/test');

test('the sidebar card shows the file, percent and time left while printing', async ({ page }) => {
  await page.goto('/#/dashboard');
  const before = ((await api(page, 'GET', '/api/settings/system')).body || {}).printers || '[]';
  try {
    await api(page, 'POST', '/api/settings/system', {
      enable_printers: 'true',
      printers: JSON.stringify([
        { id: 'e2e-job', name: 'Job Printer', url: 'http://127.0.0.1:9' },
        { id: 'e2e-quiet', name: 'Quiet Printer', url: 'http://127.0.0.2:9', sidebar_temps: 'hidden' }
      ])
    });
    // A fake Moonraker per connection. The first starts idle, then prints, pauses, finishes.
    const sockets = {};
    await page.routeWebSocket(/\/websocket$/, ws => {
      sockets[new URL(ws.url()).hostname] = ws;
      ws.onMessage(message => {
        const msg = JSON.parse(String(message));
        if (msg.method === 'printer.objects.subscribe') {
          ws.send(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { status: { extruder: { temperature: 200 }, heater_bed: { temperature: 60 }, print_stats: { state: 'standby', filename: '', print_duration: 0 }, virtual_sdcard: { progress: 0 } } } }));
        }
      });
    });
    await page.reload();
    // The page that was open when the printers were saved may try their WebSockets before the
    // reload, under the old page rules (the allowed addresses are made from the saved
    // printers). Its blocked tries are not what this test checks, so they are left out.
    page.browserErrors.length = 0;
    const card = page.locator('#printer-widget-e2e-job');
    await expect(card.locator('.nozzle-temp')).toHaveText('N: 200°C');
    // Idle: no job line.
    await expect(card.locator('.sidebar-printer-job')).toBeHidden();

    const update = status => sockets['127.0.0.1'].send(JSON.stringify({ jsonrpc: '2.0', method: 'notify_status_update', params: [status, 1] }));
    update({ print_stats: { state: 'printing', filename: 'models/Cupcake Dragon.gcode', print_duration: 1800 }, virtual_sdcard: { progress: 0.25 } });
    const job = card.locator('.sidebar-printer-job');
    await expect(job).toBeVisible();
    await expect(job.locator('.printer-job-name')).toHaveText('Cupcake Dragon');
    await expect(job.locator('.printer-job-percent')).toHaveText('25%');
    await expect(job.locator('.printer-job-left')).toHaveText('1 h 30 min left');
    await expect(job.locator('.printer-job-bar')).toHaveAttribute('aria-valuenow', '25');

    update({ virtual_sdcard: { progress: 0.5 }, print_stats: { print_duration: 2700 } });
    await expect(job.locator('.printer-job-percent')).toHaveText('50%');
    await expect(job.locator('.printer-job-left')).toHaveText('45 min left');

    update({ print_stats: { state: 'paused' } });
    await expect(job.locator('.printer-job-left')).toHaveText('Paused');

    update({ print_stats: { state: 'complete' } });
    await expect(job).toBeHidden();

    // Temperatures hidden for a printer: nothing extra for it either.
    await expect(page.locator('#printer-widget-e2e-quiet')).toBeVisible();
    await expect(page.locator('#printer-widget-e2e-quiet .sidebar-printer-job')).toHaveCount(0);
    expectNoBrowserErrors(page);
  } finally {
    await api(page, 'POST', '/api/settings/system', { printers: before });
  }
});
