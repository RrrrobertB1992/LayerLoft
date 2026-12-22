// AI tag suggestions (issue #60): the Suggest tags button on a model's page, its
// chips (accept or ignore), Settings > AI with "Suggest tags for new uploads", and
// Suggest tags for several selected models. LayerLoft talks to a stand-in for
// Ollama started here, so nothing leaves the computer.
const http = require('http');
const { test, expect, expectNoBrowserErrors, selectCard, toasts, modal, api, createModel } = require('./support/test');

const ANSWER = { tags: ['e2e-ai-accepted', 'e2e-ai-ignored'], category: 'E2E AI Category', description: 'A small e2e test cube. Useful for checking suggestions.' };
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

/** Turns the stand-in Ollama on (or everything off again) through the API. */
async function setAi(page, { on, newUploads = false }) {
  const res = await api(page, 'PUT', '/api/ai/settings', {
    suggest_new_uploads: newUploads,
    providers: { ollama: { enabled: on, url: mockUrl, model: 'llava' } }
  });
  expect(res.status).toBe(200);
}

/** The model's tag names, from the API. */
async function modelTags(page, id) {
  const res = await api(page, 'GET', `/api/models/${id}`);
  return res.body.tags.map(t => t.name);
}

test('Suggest tags on a model page: accepting a chip adds the tag, ignoring one adds nothing', async ({ page }) => {
  await page.goto('/#/dashboard');
  await setAi(page, { on: true });
  try {
    const id = await createModel(page, { name: 'E2E AI Cube', files: ['cube.stl'], variant: 'ai-page' });
    const panel = page.locator('#ai-suggest-panel');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('Nothing is saved until you accept a suggestion');

    requests.length = 0;
    await panel.locator('#ai-suggest-btn').click();
    const accepted = panel.locator('.ai-chip[data-ai-name="e2e-ai-accepted"]');
    const ignored = panel.locator('.ai-chip[data-ai-name="e2e-ai-ignored"]');
    await expect(accepted).toBeVisible();
    await expect(ignored).toBeVisible();
    await expect(panel.locator('.ai-chip[data-ai-kind="category"]')).toContainText('Category: E2E AI Category');
    await expect(panel).toContainText('Suggested by Ollama');
    // A model with no description is also offered one; it is only used when accepted.
    await expect(panel.locator('.ai-description-text')).toHaveText('A small e2e test cube. Useful for checking suggestions.');
    expect((await api(page, 'GET', `/api/models/${id}`)).body.description || '').toBe('');
    // The question went to the stand-in with the model's name; nothing is saved yet.
    const sent = requests.find(r => r.url === '/api/chat');
    expect(sent && sent.body.messages[0].content).toContain('E2E AI Cube');
    expect(await modelTags(page, id)).not.toContain('e2e-ai-accepted');

    await panel.locator('.ai-description-accept').click();
    await expect(toasts(page)).toContainText('Description added');
    await expect(page.locator('.detail-description')).toContainText('A small e2e test cube.');
    await expect(page.locator('#ai-suggest-panel .ai-description')).toHaveCount(0);
    expect((await api(page, 'GET', `/api/models/${id}`)).body.description).toBe('A small e2e test cube. Useful for checking suggestions.');

    await page.locator('#ai-suggest-panel .ai-chip[data-ai-name="e2e-ai-accepted"] .ai-chip-accept').click();
    await expect(toasts(page)).toContainText('Tag added: e2e-ai-accepted');
    await expect(page.locator('.badge-tag', { hasText: 'e2e-ai-accepted' })).toBeVisible();
    // The page is drawn again: the accepted chip is gone, the other one is still there.
    await expect(page.locator('#ai-suggest-panel .ai-chip[data-ai-name="e2e-ai-accepted"]')).toHaveCount(0);
    await page.locator('#ai-suggest-panel .ai-chip[data-ai-name="e2e-ai-ignored"] .ai-chip-ignore').click();
    await expect(page.locator('#ai-suggest-panel .ai-chip[data-ai-name="e2e-ai-ignored"]')).toHaveCount(0);

    const tags = await modelTags(page, id);
    expect(tags).toContain('e2e-ai-accepted');
    expect(tags).not.toContain('e2e-ai-ignored');
    const allTags = (await api(page, 'GET', '/api/tags')).body.map(t => t.name);
    expect(allTags).not.toContain('e2e-ai-ignored');
    const model = (await api(page, 'GET', `/api/models/${id}`)).body;
    expect(model.category_name).not.toBe('E2E AI Category');
    expectNoBrowserErrors(page);
  } finally {
    await setAi(page, { on: false });
  }
});

test('Settings > AI: with "Suggest tags for new uploads" on, a new model gets suggestions on its page, not applied', async ({ page }) => {
  // Making the model, waiting for its picture and then for the AI takes longer than most tests.
  test.setTimeout(120000);
  // Straight to Settings, then a reload once AI is on: opening the dashboard first
  // lets its late answer draw over the Settings page.
  await page.goto('/#/settings?tab=ai');
  await setAi(page, { on: true });
  try {
    await page.reload();
    const content = page.locator('#settings-content');
    await expect(content.locator('#ai-provider-summary')).toContainText('Ollama');
    const toggle = content.locator('#ai-suggest-new-uploads');
    await expect(toggle).not.toBeChecked();
    await content.locator('label.toggle-card:has(#ai-suggest-new-uploads)').click();
    await expect(toasts(page)).toContainText('Suggest tags for new uploads turned on');
    expect((await api(page, 'GET', '/api/ai/settings')).body.suggest_new_uploads).toBe(true);

    requests.length = 0;
    const id = await createModel(page, { name: 'E2E AI Auto', files: ['cube.stl'], variant: 'ai-auto' });
    // The suggestions come once the page has saved the model's picture.
    const chip = page.locator('#ai-suggest-panel .ai-chip[data-ai-name="e2e-ai-accepted"]');
    await expect(chip).toBeVisible({ timeout: 45000 });
    const sent = requests.find(r => r.url === '/api/chat' && r.body.messages[0].content.includes('E2E AI Auto'));
    expect(sent, 'the new model was sent to the AI').toBeTruthy();
    expect(Array.isArray(sent.body.messages[0].images) && sent.body.messages[0].images.length).toBe(1);
    expect(await modelTags(page, id)).not.toContain('e2e-ai-accepted');
    await expect(page.locator('.badge-tag', { hasText: 'e2e-ai-accepted' })).toHaveCount(0);
    expectNoBrowserErrors(page);
  } finally {
    await setAi(page, { on: false, newUploads: false });
  }
});

test('Suggest tags for several selected models shows each model\'s chips', async ({ page }) => {
  await page.goto('/#/dashboard');
  await setAi(page, { on: true });
  try {
    const a = await createModel(page, { name: 'E2E AI Bulk A', files: ['cube.stl'], variant: 'ai-bulk-a' });
    const b = await createModel(page, { name: 'E2E AI Bulk B', files: ['cube.3mf'], variant: 'ai-bulk-b' });
    // The Suggest tags button shows once the app knows a provider is on.
    await page.goto('/#/models');
    await page.reload();
    await selectCard(page.locator(`#models-grid .model-card[data-model-id="${a}"]`));
    await selectCard(page.locator(`#models-grid .model-card[data-model-id="${b}"]`));
    await page.locator('#bulk-ai-suggest-btn').click();
    const dialog = modal(page);
    await expect(dialog.locator('#modal-title')).toHaveText('Suggest Tags for 2 Models');
    for (const id of [a, b]) {
      await expect(dialog.locator(`#ai-bulk-row-${id} .ai-chip[data-ai-name="e2e-ai-accepted"]`)).toBeVisible();
    }
    await dialog.locator(`#ai-bulk-row-${b} .ai-chip[data-ai-name="e2e-ai-accepted"] .ai-chip-accept`).click();
    await expect(toasts(page)).toContainText('Tag added: e2e-ai-accepted');
    await expect(dialog.locator(`#ai-bulk-row-${b} .ai-chip[data-ai-name="e2e-ai-accepted"]`)).toHaveCount(0);
    expect(await modelTags(page, b)).toContain('e2e-ai-accepted');
    expect(await modelTags(page, a)).not.toContain('e2e-ai-accepted');
    expectNoBrowserErrors(page);
  } finally {
    await setAi(page, { on: false });
  }
});

test('With two providers ready, each has its own button on a model page and in the window for selected models', async ({ page }) => {
  await page.goto('/#/dashboard');
  // Groq is on with a made-up key and is never asked: only the buttons for Ollama are used.
  const on = await api(page, 'PUT', '/api/ai/settings', {
    order: ['groq', 'ollama', 'gemini', 'openrouter', 'claude'],
    providers: { ollama: { enabled: true, url: mockUrl, model: 'llava' }, groq: { enabled: true, api_key: 'gsk_e2e_FAKE_KEY_not_real_0000wxyz' } }
  });
  expect(on.status).toBe(200);
  await page.reload();
  try {
    const a = await createModel(page, { name: 'E2E AI Two Providers A', files: ['cube.stl'], variant: 'ai-two-a' });
    const b = await createModel(page, { name: 'E2E AI Two Providers B', files: ['cube.3mf'], variant: 'ai-two-b' });
    const panel = page.locator('#ai-suggest-panel');
    await expect(panel.locator('.ai-ask-btn')).toHaveText(['Groq', 'Ollama']);
    requests.length = 0;
    await panel.locator('.ai-ask-btn[data-provider="ollama"]').click();
    await expect(panel).toContainText('Suggested by Ollama');
    expect(requests.filter(r => r.url === '/api/chat').length).toBe(1);

    await page.goto('/#/models');
    await page.reload();
    await selectCard(page.locator(`#models-grid .model-card[data-model-id="${a}"]`));
    await selectCard(page.locator(`#models-grid .model-card[data-model-id="${b}"]`));
    await page.locator('#bulk-ai-suggest-btn').click();
    const dialog = modal(page);
    await expect(dialog.locator('#ai-bulk-providers .ai-ask-btn')).toHaveText(['Groq', 'Ollama']);
    await expect(dialog.locator('#ai-bulk-providers .ai-ask-btn[data-provider="ollama"]')).toBeEnabled({ timeout: 30000 });
    // The window asked Groq first and fell back to Ollama; asking Ollama alone skips Groq.
    requests.length = 0;
    await dialog.locator('#ai-bulk-providers .ai-ask-btn[data-provider="ollama"]').click();
    await expect(dialog.locator('#ai-bulk-providers .ai-ask-btn[data-provider="ollama"]')).toBeEnabled({ timeout: 30000 });
    for (const id of [a, b]) await expect(dialog.locator(`#ai-bulk-row-${id}`)).toContainText('Ollama');
    expect(requests.filter(r => r.url === '/api/chat').length).toBe(2);
    expectNoBrowserErrors(page);
  } finally {
    await api(page, 'PUT', '/api/ai/settings', { providers: { ollama: { enabled: false }, groq: { enabled: false, remove_key: true } } });
  }
});
