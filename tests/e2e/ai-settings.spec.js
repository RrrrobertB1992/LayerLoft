// Settings > AI (issue #61): an API key is saved and shown only masked, the
// providers are put in order by dragging and with the arrows, and the Test buttons
// ask a stand-in for Ollama started here. No provider on the internet is called:
// online providers are only tried without a key, which fails before any call.
const http = require('http');
const { test, expect, expectNoBrowserErrors, toasts, api } = require('./support/test');

const ANSWER = { tags: ['e2e-settings-tag'], category: 'E2E Settings Category' };
const FAKE_KEY = 'gsk_e2e_FAKE_KEY_not_real_0000wxyz';
const requests = [];
let mock;
let mockUrl;

test.beforeAll(async () => {
  mock = http.createServer((req, res) => {
    let raw = '';
    req.on('data', d => { raw += d; });
    req.on('end', () => {
      let body = null;
      try { body = JSON.parse(raw); } catch (e) { /* not JSON */ }
      requests.push({ url: req.url, body });
      if (req.method === 'POST' && req.url === '/api/chat') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ model: 'llava', done: true, message: { role: 'assistant', content: JSON.stringify(ANSWER) } }));
        return;
      }
      if (req.method === 'GET' && req.url === '/api/tags') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ models: [{ name: 'llava:latest' }, { name: 'gemma3:4b' }] }));
        return;
      }
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end('{"error":"not found"}');
    });
  });
  await new Promise(r => mock.listen(0, '127.0.0.1', r));
  mockUrl = `http://127.0.0.1:${mock.address().port}`;
});

test.afterAll(async () => {
  await new Promise(r => mock.close(() => r()));
});

/** A port on this computer where nothing listens. */
async function closedPort() {
  const s = http.createServer();
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  const port = s.address().port;
  await new Promise(r => s.close(() => r()));
  return port;
}

// A provider's row is closed until it is opened. Opening it also loads its model lists.
const openRow = (page, id) => page.locator(`#ai-${id}-toggle`).click();

// Only Ollama (the stand-in here) answers the model lists; no online provider is called.
test.beforeEach(async ({ page }) => {
  await page.route('**/api/ai/provider-models', async route => {
    const body = route.request().postDataJSON() || {};
    if (body.provider === 'ollama' || (body.provider === 'gemini' && !body.api_key)) return route.fallback();
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, reason: 'stubbed in the test' }) });
  });
});

async function rowOrder(page) {
  return page.locator('#ai-provider-list .ai-provider-row').evaluateAll(rows => rows.map(r => r.dataset.provider));
}

test('Settings > AI: a key is saved and shown masked, providers are reordered, and Test asks the provider', async ({ page }) => {
  test.setTimeout(90000);
  const dead = await closedPort();
  // Straight to Settings: opening the dashboard first lets its late answer draw over the page.
  await page.goto('/#/settings?tab=ai');
  try {
    const list = page.locator('#ai-provider-list');
    await expect(list.locator('.ai-provider-row')).toHaveCount(5);
    // Free and Paid are separate groups; Claude is the paid one, and a free provider cannot be dragged into it.
    await expect(list.locator('.ai-provider-group[data-group="free"] .ai-provider-row')).toHaveCount(4);
    await expect(list.locator('.ai-provider-group[data-group="paid"] .ai-provider-row')).toHaveText(/Claude/);
    await expect(list.locator('.ai-provider-group[data-group="paid"]')).toContainText('Charged to your account');
    await expect(list.locator('.ai-provider-row[data-provider="claude"] .ai-provider-note')).toHaveText('online, paid');
    expect(await rowOrder(page)).toEqual(['ollama', 'gemini', 'groq', 'openrouter', 'claude']);
    await expect(page.locator('#ai-training-note')).toContainText('may use what is sent to them to train');
    await expect(page.locator('#ai-training-note')).toContainText('Ollama runs on your own computer');

    // Groq dragged to the top, then OpenRouter moved up past Gemini with its arrow.
    await list.locator('.ai-provider-row[data-provider="groq"] .ai-drag-handle')
      .dragTo(list.locator('.ai-provider-row[data-provider="ollama"]'), { targetPosition: { x: 40, y: 4 } });
    expect(await rowOrder(page)).toEqual(['groq', 'ollama', 'gemini', 'openrouter', 'claude']);
    await list.locator('.ai-provider-row[data-provider="openrouter"] .ai-move-up').click();
    expect(await rowOrder(page)).toEqual(['groq', 'ollama', 'openrouter', 'gemini', 'claude']);
    await expect(list.locator('.ai-provider-row[data-provider="openrouter"] .ai-provider-pos')).toHaveText('3.');

    // A key for Groq (left off, so it is never called), and Ollama pointed at the stand-in.
    await openRow(page, 'groq');
    await openRow(page, 'ollama');
    await page.locator('#ai-groq-key').fill(FAKE_KEY);
    await page.locator('#ai-ollama-url').fill(mockUrl);
    await page.locator('#ai-ollama-enabled').check();

    await page.locator('#ai-save-btn').click();
    await expect(toasts(page)).toContainText('AI settings saved');
    // The form is drawn again from the saved settings: the key only as its hint.
    await expect(page.locator('#ai-groq-key-state')).toContainText('••••••••wxyz');
    await expect(page.locator('#ai-groq-key')).toHaveValue('');
    expect(await page.content()).not.toContain(FAKE_KEY);
    expect(await rowOrder(page)).toEqual(['groq', 'ollama', 'openrouter', 'gemini', 'claude']);
    await expect(page.locator('#ai-provider-summary')).toContainText('Ollama');
    const saved = await api(page, 'GET', '/api/ai/settings');
    expect(saved.body.order).toEqual(['groq', 'ollama', 'openrouter', 'gemini', 'claude']);
    expect(JSON.stringify(saved.body)).not.toContain(FAKE_KEY);
    const groq = saved.body.providers.find(p => p.id === 'groq');
    expect(groq.has_key).toBe(true);
    expect(groq.enabled).toBe(false);
    expect(saved.body.providers.find(p => p.id === 'ollama').url).toBe(mockUrl);

    // Test Ollama: it answers. The saved form is drawn closed again.
    await openRow(page, 'ollama');
    requests.length = 0;
    await page.locator('#ai-test-ollama').click();
    await expect(page.locator('#ai-test-ollama-result .ai-test-ok')).toContainText('e2e-settings-tag');
    const sent = requests.find(r => r.url === '/api/chat');
    expect(sent, 'the test reached the stand-in Ollama').toBeTruthy();
    expect(sent.body.messages[0].content).toContain('Test cube');
    expect(sent.body.messages[0].images.length).toBe(1);
    expect(sent.body.model).toBe('llava');

    // The text model is used for a test with no picture, and no picture is sent to it.
    await expect(page.locator('#ai-test-ollama-text')).toBeHidden();
    await page.locator('#ai-ollama-split').check();
    await page.locator('#ai-ollama-text-model').fill('text-llama');
    requests.length = 0;
    await page.locator('#ai-test-ollama-text').click();
    await expect(page.locator('#ai-test-ollama-result .ai-test-ok')).toContainText('e2e-settings-tag');
    const textSent = requests.find(r => r.url === '/api/chat');
    expect(textSent.body.model).toBe('text-llama');
    expect(textSent.body.messages[0].images).toBeUndefined();
    await page.locator('#ai-ollama-split').uncheck();
    await expect(page.locator('#ai-test-ollama-text')).toBeHidden();

    // An address where nothing runs, typed but not saved: the test says why it failed.
    await page.locator('#ai-ollama-url').fill(`http://127.0.0.1:${dead}`);
    await page.locator('#ai-test-ollama').click();
    await expect(page.locator('#ai-test-ollama-result .ai-test-failed')).toHaveText(`Did not work: not running at 127.0.0.1:${dead}.`);

    // Try them in order: Ollama, then Gemini (turned on in the form, no key), give one message.
    await page.locator('#ai-gemini-enabled').check();
    await page.locator('#ai-test-all-btn').click();
    await expect(page.locator('#ai-test-all-result .ai-test-failed'))
      .toHaveText(`No AI provider could suggest tags. Ollama: not running at 127.0.0.1:${dead}. Gemini: no API key.`);
    // Nothing typed since the save was saved by the tests.
    const after = await api(page, 'GET', '/api/ai/settings');
    expect(after.body.providers.find(p => p.id === 'ollama').url).toBe(mockUrl);
    expect(after.body.providers.find(p => p.id === 'gemini').enabled).toBe(false);

    // Remove the key.
    await openRow(page, 'groq');
    await page.locator('#ai-groq-key-state .ai-remove-key').click();
    await expect(toasts(page)).toContainText('Groq key removed');
    await expect(page.locator('#ai-groq-key-state')).toContainText('No key saved.');
    expect((await api(page, 'GET', '/api/ai/settings')).body.providers.find(p => p.id === 'groq').has_key).toBe(false);
    expectNoBrowserErrors(page);
  } finally {
    await api(page, 'PUT', '/api/ai/settings', {
      order: ['ollama', 'gemini', 'groq', 'openrouter', 'claude'],
      providers: {
        ollama: { enabled: false, url: '' },
        gemini: { enabled: false },
        groq: { enabled: false, remove_key: true },
        openrouter: { enabled: false }
      }
    });
  }
});

test('Settings > AI: the model lists fill themselves when a row opens, one for pictures and one for no picture', async ({ page }) => {
  const dead = await closedPort();
  await page.goto('/#/settings?tab=ai');
  const row = page.locator('.ai-provider-row[data-provider="ollama"]');
  await expect(row).toBeVisible();
  // Closed: only the status and a one-line summary show.
  await expect(row.locator('.ai-row-status')).toHaveText('Off');
  await expect(row.locator('.ai-row-summary')).toContainText('Model:');
  await expect(page.locator('#ai-ollama-body')).toBeHidden();
  await page.locator('#ai-ollama-enabled').check();
  await expect(row.locator('.ai-row-status')).toHaveText('Ready');

  await openRow(page, 'ollama');
  await expect(page.locator('#ai-ollama-body')).toBeVisible();
  await page.locator('#ai-ollama-url').fill(mockUrl);
  // No button was pressed: the lists loaded.
  await expect(page.locator('#ai-ollama-models-result')).toContainText('2 models found');
  for (const list of ['#ai-ollama-models', '#ai-ollama-text-models']) {
    expect(await page.locator(`${list} option`).evaluateAll(o => o.map(x => x.value))).toEqual(['', 'gemma3:4b', 'llava:latest']);
  }
  await page.locator('#ai-ollama-models').selectOption('llava:latest');
  await expect(page.locator('#ai-ollama-model')).toHaveValue('llava:latest');
  await expect(page.locator('#ai-ollama-text-wrap')).toBeHidden();
  await page.locator('#ai-ollama-split').check();
  await expect(page.locator('#ai-ollama-text-wrap')).toBeVisible();
  await page.locator('#ai-ollama-text-models').selectOption('gemma3:4b');
  await expect(page.locator('#ai-ollama-text-model')).toHaveValue('gemma3:4b');
  await expect(row.locator('.ai-row-summary')).toHaveText('With a picture: llava:latest. With no picture: gemma3:4b.');
  // Typing another name still works.
  await page.locator('#ai-ollama-model').fill('my-own-model');
  await expect(row.locator('.ai-row-summary')).toContainText('my-own-model');

  // A provider with no key says so instead of listing.
  await openRow(page, 'gemini');
  await expect(page.locator('#ai-gemini-models-result')).toContainText('no API key');
  await expect(page.locator('.ai-provider-row[data-provider="gemini"] .ai-row-status')).toHaveText('Off');

  // Ollama not running: typing the address loads the lists again by itself.
  await page.locator('#ai-ollama-url').fill(`http://127.0.0.1:${dead}`);
  await expect(page.locator('#ai-ollama-models-result')).toContainText('not running');
  expectNoBrowserErrors(page);
});

test('Settings > AI: Gemini models are grouped by how much free use they usually give, and text-only models stay out of the picture list', async ({ page }) => {
  await page.route('**/api/ai/provider-models', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    ok: true,
    models: [
      { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite', group: 'Flash-Lite: lightest, the most free use', note: '1M tokens in', rank: 1 },
      { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', group: 'Pro: strongest, the least free use (some keys get none)', note: '', rank: 3 },
      { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash Preview', group: 'Flash: balanced, a good default', note: 'preview: limits can be tighter and it may go away', rank: 2.5 },
      { id: 'gemma-text-only', label: 'Gemma Text', group: 'Gemma: open models, usually generous free use', note: '', vision: false, rank: 4 }
    ],
    help_url: 'https://ai.google.dev/gemini-api/docs/rate-limits',
    help: 'Google does not list free limits in the model list.'
  }) }));
  await page.goto('/#/settings?tab=ai');
  await openRow(page, 'gemini');
  const picker = page.locator('#ai-gemini-models');
  await expect(picker).toBeEnabled();
  await expect(picker.locator('optgroup')).toHaveCount(3);
  await expect(picker.locator('optgroup').first()).toHaveAttribute('label', /most free use/);
  await expect(picker.locator('option', { hasText: 'Gemini 2.5 Flash-Lite (gemini-2.5-flash-lite)' })).toHaveCount(1);
  await expect(picker.locator('option', { hasText: 'preview: limits can be tighter' })).toHaveCount(1);
  // The model the provider says cannot read pictures is only in the no-picture list.
  await expect(picker.locator('option[value="gemma-text-only"]')).toHaveCount(0);
  await expect(page.locator('#ai-gemini-text-models option[value="gemma-text-only"]')).toHaveCount(1);
  await expect(page.locator('#ai-gemini-models-result a')).toHaveAttribute('href', 'https://ai.google.dev/gemini-api/docs/rate-limits');
  await picker.selectOption('gemini-2.5-pro');
  await expect(page.locator('#ai-gemini-model')).toHaveValue('gemini-2.5-pro');
  await expect(page.locator('#ai-openrouter-body .ai-provider-help')).toContainText('Gemini or Groq work better for free use');
  await page.locator('#ai-gemini-split').check();
  await page.locator('#ai-gemini-text-models').selectOption('gemma-text-only');
  await expect(page.locator('#ai-gemini-text-model')).toHaveValue('gemma-text-only');
  expectNoBrowserErrors(page);
});

test('Settings > AI: the question can be edited, previewed, saved and reset', async ({ page }) => {
  await page.goto('/#/settings?tab=ai');
  try {
    await page.locator('#ai-prompt-settings summary').click();
    const tags = page.locator('#ai-prompt-tags');
    await expect(tags).toHaveValue(/Start with the subject/);
    await tags.fill('Only pick MYSHAPE tags.');
    await page.locator('#ai-prompt-extra').fill('Write in Swedish.');
    await page.locator('#ai-prompt-preview-btn').click();
    await expect(page.locator('#ai-prompt-preview')).toContainText('Only pick MYSHAPE tags.');
    await expect(page.locator('#ai-prompt-preview')).toContainText('Write in Swedish.');
    await page.locator('#ai-save-btn').click();
    await expect(toasts(page)).toContainText('AI settings saved');
    let saved = await api(page, 'GET', '/api/ai/settings');
    expect(saved.body.prompts.tags.value).toBe('Only pick MYSHAPE tags.');
    await page.locator('#ai-prompt-settings summary').click();
    await expect(page.locator('#ai-prompt-tags')).toHaveValue('Only pick MYSHAPE tags.');
    await page.locator('#ai-prompt-tags-reset').click();
    await page.locator('#ai-prompt-extra-reset').click();
    await expect(page.locator('#ai-prompt-tags')).toHaveValue(/Start with the subject/);
    await page.locator('#ai-save-btn').click();
    await expect(toasts(page)).toContainText('AI settings saved');
    saved = await api(page, 'GET', '/api/ai/settings');
    expect(saved.body.prompts.tags.value).toBe('');
    expect(saved.body.prompts.extra.value).toBe('');
  } finally {
    await api(page, 'PUT', '/api/ai/settings', { prompts: { tags: '', extra: '' } });
  }
  expectNoBrowserErrors(page);
});
