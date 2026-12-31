// The new front end's Settings, Connections (issue #67): the site's parts of today's
// 3D Printers, AI and Model Sites tabs (the switches, the AI's limit and question),
// MCP server and Email (SMTP), with everything today's tabs have. Each person's own
// printers, providers and token are in My settings (next-settings.spec.js). Checked
// on a computer and on a phone (360 x 780).
const { test, expect, expectNoBrowserErrors, api } = require('./support/test');
const { PHONE, expectFitsScreen } = require('./support/phone');

const notice = page => page.locator('[data-test="notice"]');
const server = page => page.locator('[data-test="settings-server"]');
const dialog = page => page.locator('.v-overlay--active .v-card');

test.describe('on a computer', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('3D printers and Model sites turn on and off for everyone, and point to My settings', async ({ page }) => {
    await page.goto('/next/#/settings');
    const config = (await api(page, 'GET', '/api/settings/system')).body;
    const printersOn = !(config.enable_printers === 'false');
    const sites = (await api(page, 'GET', '/api/model-sites/settings')).body;
    try {
      await server(page).getByRole('link', { name: '3D printers', exact: true }).click();
      await expect(page).toHaveURL(/#\/settings\/site-printers$/);
      const sw = page.locator('[data-test="site-printers-enabled"] input');
      if (!printersOn) { await sw.check(); await expect(notice(page)).toContainText('Printers turned on'); }
      await sw.uncheck();
      await expect(notice(page)).toContainText('Printers turned off');
      await expect(page.locator('[data-test="site-printers-off"]')).toBeVisible();
      expect((await api(page, 'GET', '/api/settings/system')).body.enable_printers).toBe('false');
      await sw.check();
      await expect(notice(page)).toContainText('Printers turned on');
      await expect(page.locator('[data-test="site-printers-off"]')).toHaveCount(0);
      expect((await api(page, 'GET', '/api/settings/system')).body.enable_printers).toBe('true');
      await expect(page.locator('[data-test="site-printers-mine"]')).toHaveAttribute('href', '#/settings/printers');

      await server(page).getByRole('link', { name: 'Model sites', exact: true }).click();
      await expect(page).toHaveURL(/#\/settings\/site-model-sites$/);
      const tv = page.locator('[data-test="site-sites-enabled"] input');
      if (sites.thingiverse_enabled) { await tv.uncheck(); await expect(notice(page)).toContainText('Add from link turned off'); }
      await tv.check();
      await expect(notice(page)).toContainText('Add from link turned on');
      expect((await api(page, 'GET', '/api/model-sites/settings')).body.thingiverse_enabled).toBe(true);
      if (!sites.thingiverse_token_set) await expect(page.locator('[data-test="site-sites-no-token"]')).toBeVisible();
      await tv.uncheck();
      await expect(notice(page)).toContainText('Add from link turned off');
      expect((await api(page, 'GET', '/api/model-sites/settings')).body.thingiverse_enabled).toBe(false);
      await expect(page.locator('[data-test="site-sites-mine"]')).toHaveAttribute('href', '#/settings/model-sites');
      expectNoBrowserErrors(page);
    } finally {
      await api(page, 'POST', '/api/settings/system', { enable_printers: printersOn ? 'true' : 'false' });
      await api(page, 'POST', '/api/model-sites/settings', { thingiverse_enabled: Boolean(sites.thingiverse_enabled) });
    }
  });

  test('AI: suggestions for new uploads, the limit, and what the AI is asked, with Reset and the full question', async ({ page }) => {
    await page.goto('/next/#/settings/site-ai');
    await expect(page.getByRole('heading', { name: 'AI', exact: true })).toBeVisible();
    const before = (await api(page, 'GET', '/api/ai/settings')).body;
    try {
      await expect(page.locator('[data-test="site-ai-training-note"]')).toContainText('may use what is sent to them to train');
      const sw = page.locator('[data-test="site-ai-new-uploads"] input');
      if (before.suggest_new_uploads) { await sw.uncheck(); await expect(notice(page)).toContainText('turned off'); }
      await sw.check();
      await expect(notice(page)).toContainText('Suggest tags for new uploads turned on');
      expect((await api(page, 'GET', '/api/ai/settings')).body.suggest_new_uploads).toBe(true);

      // A limit out of range is refused with the reason, and nothing is saved.
      const rate = page.locator('[data-test="site-ai-rate"] input');
      await rate.fill('0');
      await page.locator('[data-test="save-button"]').click();
      await expect(page.locator('[data-test="site-ai-save-error"]')).toContainText('whole number');
      page.browserErrors.splice(0, page.browserErrors.length, ...page.browserErrors.filter(e => !/status of 400 .*\/api\/ai\/settings/.test(e)));

      // A part of the question, the limit, Reset to default and the full question.
      await rate.fill('42');
      const extra = page.locator('[data-test="site-ai-prompt-extra"] textarea').first();
      await extra.fill('Write in Swedish.');
      const tags = page.locator('[data-test="site-ai-prompt-tags"] textarea').first();
      const tagsDefault = await tags.inputValue();
      await tags.fill('Only use one word per tag.');
      await page.locator('[data-test="site-ai-reset-tags"]').click();
      await expect(tags).toHaveValue(tagsDefault);
      await page.locator('[data-test="site-ai-preview"]').click();
      await expect(page.locator('[data-test="site-ai-preview-text"]')).toContainText('Write in Swedish.');
      await page.locator('[data-test="save-button"]').click();
      await expect(notice(page)).toContainText('AI settings saved');
      const after = (await api(page, 'GET', '/api/ai/settings')).body;
      expect(Number(after.rate_limit)).toBe(42);
      expect(after.prompts.extra.value).toBe('Write in Swedish.');
      expect(after.prompts.tags.value).toBe('');
      expectNoBrowserErrors(page);
    } finally {
      await api(page, 'PUT', '/api/ai/settings', { suggest_new_uploads: Boolean(before.suggest_new_uploads), rate_limit: null, prompts: Object.fromEntries(Object.entries(before.prompts).map(([k, v]) => [k, v.value || null])) });
    }
  });

  test('MCP server: Test connection, the endpoints and client settings to copy, and the tools', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/next/#/settings/mcp');
    await expect(page.getByRole('heading', { name: 'MCP server', exact: true })).toBeVisible();
    await expect(page.locator('[data-test="mcp-key-note"]')).toContainText('An API key is needed.');
    await expect(page.locator('[data-test="mcp-sse-url"] input')).toHaveValue(/\/api\/mcp\/sse$/);
    await expect(page.locator('[data-test="mcp-http-url"] input')).toHaveValue(/\/api\/mcp$/);
    await expect(page.locator('[data-test="mcp-json-stdio"]')).toContainText('mcp-server.js');
    await expect(page.locator('[data-test="mcp-json-sse"]')).toContainText('Bearer YOUR_LAYERLOFT_API_KEY');
    await page.locator('[data-test="mcp-copy-sse"]').click();
    await expect(notice(page)).toContainText('SSE address copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/api\/mcp\/sse$/);
    await page.locator('[data-test="mcp-test"]').click();
    await expect(page.locator('[data-test="mcp-test-result"]')).toContainText('The MCP server answered');
    await expect(page.locator('[data-test="mcp-tool"]').filter({ hasText: 'search_models' })).toBeVisible();
    expectNoBrowserErrors(page);
  });

  test('Email (SMTP) saves the mail server, keeps the saved password, refuses a bad web address, and tests from what is on the form', async ({ page }) => {
    await page.goto('/next/#/settings');
    const before = (await api(page, 'GET', '/api/settings/smtp')).body;
    try {
      await server(page).getByRole('link', { name: 'Email (SMTP)', exact: true }).click();
      await expect(page).toHaveURL(/#\/settings\/email$/);
      await page.locator('[data-test="smtp-host"] input').fill('127.0.0.1');
      await page.locator('[data-test="smtp-port"] input').fill('9');
      await page.locator('[data-test="smtp-user"] input').fill('e2e-user');
      await page.locator('[data-test="smtp-pass"] input').fill('e2e-smtp-secret');
      await page.locator('[data-test="smtp-from"] input').fill('LayerLoft <noreply@example.test>');
      await page.locator('[data-test="smtp-instance-url"] input').fill('ftp://nope');
      await page.locator('[data-test="save-button"]').click();
      await expect(page.locator('[data-test="smtp-save-error"]')).toContainText('must start with http:// or https://');
      page.browserErrors.splice(0, page.browserErrors.length, ...page.browserErrors.filter(e => !/status of 400 .*\/api\/settings\/smtp/.test(e)));
      await page.locator('[data-test="smtp-instance-url"] input').fill('https://layerloft.example.test');
      await page.locator('[data-test="save-button"]').click();
      await expect(notice(page)).toContainText('Email settings saved');
      await expect(page.locator('[data-test="smtp-pass-saved"]')).toBeVisible();
      await expect(page.locator('[data-test="smtp-pass"] input')).toHaveValue('');
      const saved = (await api(page, 'GET', '/api/settings/smtp')).body;
      expect(saved).toMatchObject({ smtp_host: '127.0.0.1', smtp_port: '9', smtp_user: 'e2e-user', smtp_has_pass: true, instance_url: 'https://layerloft.example.test', smtp_from: 'LayerLoft <noreply@example.test>' });
      expect(await page.content()).not.toContain('e2e-smtp-secret');

      // Send test email saves what is on the form first; the mail server isn't there, so it says why.
      await page.locator('[data-test="smtp-from"] input').fill('LayerLoft Test <noreply@example.test>');
      await page.locator('[data-test="smtp-test"]').click();
      await expect(dialog(page).locator('[data-test="smtp-test-to"]')).toBeVisible();
      expect((await api(page, 'GET', '/api/settings/smtp')).body.smtp_from).toBe('LayerLoft Test <noreply@example.test>');
      await dialog(page).locator('[data-test="smtp-test-to"] input').fill('someone@example.test');
      await dialog(page).locator('[data-test="smtp-test-send"]').click();
      await expect(dialog(page).locator('[data-test="smtp-test-error"]')).toBeVisible({ timeout: 30000 });
      page.browserErrors.splice(0, page.browserErrors.length, ...page.browserErrors.filter(e => !/status of 500 .*\/api\/settings\/smtp\/test/.test(e)));
      expectNoBrowserErrors(page);
    } finally {
      const back = Object.fromEntries(['smtp_host', 'smtp_port', 'smtp_secure', 'smtp_user', 'instance_url', 'smtp_from'].map(k => [k, before[k] == null ? '' : String(before[k])]));
      await api(page, 'POST', '/api/settings/smtp', back);
    }
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

  test('each Connections part fits the screen', async ({ page }) => {
    for (const [hash, heading] of [['site-printers', '3D printers'], ['site-ai', 'AI'], ['site-model-sites', 'Model sites'], ['mcp', 'MCP server'], ['email', 'Email (SMTP)']]) {
      await page.goto(`/next/#/settings/${hash}`);
      await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
      await expect(page.locator('[data-test="page-loading"]')).toHaveCount(0);
      await expectFitsScreen(page, heading);
    }
    expectNoBrowserErrors(page);
  });
});
