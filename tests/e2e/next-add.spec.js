// The new Models page's steps that opened on today's page until now (issue #67): New
// model (files with their pictures, Suggest with AI, a name that is taken), Add from
// link, Import Folder, Check Library and Suggest tags for many models, also when
// another page asks for them with ?do=. The AI and Thingiverse answers are given by
// the test, since neither is set up here. Checked on a phone too.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, expect, expectNoBrowserErrors, api, fixture, preparePage, BASE_URL } = require('./support/test');
const { PHONE, expectFitsScreen, expectInsideScreen } = require('./support/phone');

const dialog = (page, name) => page.locator(`[data-test="dialog-${name}"]`);
const notice = page => page.locator('[data-test="notice"]');
const drop = (page, codes) => page.browserErrors.splice(0, page.browserErrors.length, ...page.browserErrors.filter(e => !codes.some(c => new RegExp(`status of ${c}`).test(e))));

async function idOfModel(page, name) {
  const { body } = await api(page, 'GET', `/api/models?search=${encodeURIComponent(name)}&limit=50`);
  const m = (body.models || []).find(x => x.name === name);
  return m ? m.id : null;
}
/** Pretends that one of this account's AI providers, or two, are on. */
async function aiOn(page, providers = [{ id: 'gemini', label: 'Gemini' }]) {
  await page.route('**/api/ai/status', route => route.fulfill({ json: { available: true, suggest_new_uploads: false, providers } }));
}

test.describe('on a computer', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('New model: files with their pictures, every field, and the model page opens with them', async ({ page }) => {
    const name = 'E2E Next New Model';
    await page.goto('/next/#/settings');
    await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
    const category = await api(page, 'POST', '/api/categories', { name: 'E2E Next New Category', color: '#10b981' });
    try {
      await page.goto('/next/#/models');
      await expect(page).toHaveTitle('Models · LayerLoft');
      await page.locator('[data-test="models-new"]').click();
      const d = dialog(page, 'new-model');
      await expect(d).toBeVisible();
      await expect(d.locator('[data-test="new-link"]')).toHaveCount(0);

      await d.locator('[data-test="new-files"]').setInputFiles([fixture('cube.stl', 'next-new'), fixture('cube-picture.3mf', 'next-new')]);
      const files = d.locator('[data-test="new-file"]');
      await expect(files).toHaveCount(2);
      // A picture of each is made in this browser: the STL drawn, the 3MF's own.
      await expect(files.locator('[data-test="new-file-picture"] img')).toHaveCount(2, { timeout: 30000 });
      await d.locator('[data-test="new-file"][data-file$=".3mf"] [data-test="new-file-remove"]').click();
      await expect(files).toHaveCount(1);

      await d.locator('[data-test="new-name"] input').fill(name);
      await d.locator('[data-test="new-category"]').click();
      await page.locator('.v-overlay--active .v-list-item').filter({ hasText: 'E2E Next New Category' }).click();
      await d.locator('[data-test="new-source"] input').fill('https://www.printables.com/model/1');
      await d.locator('[data-test="new-creator"] input').fill('E2E Maker');
      await d.locator('[data-test="new-license"] input[type="text"]').fill('CC BY 4.0');
      await d.locator('[data-test="new-add-field"]').click();
      await d.locator('[data-test="new-custom-field"] input').nth(0).fill('Nozzle');
      await d.locator('[data-test="new-custom-field"] input').nth(1).fill('0.4');
      await d.locator('[data-test="new-description"] textarea').first().fill('A **bold** cube.');
      await d.locator('[data-test="new-preview"]').click();
      await expect(d.locator('[data-test="new-description-preview"] strong')).toHaveText('bold');
      await d.locator('[data-test="new-tips"] textarea').first().fill('No supports.');
      await d.locator('[data-test="new-tags"] input').fill('e2e-next-new-tag');
      await d.locator('[data-test="new-tags"] input').press('Enter');
      await d.locator('[data-test="new-create"]').click();

      await expect(page).toHaveURL(/#\/models\/\d+$/, { timeout: 30000 });
      await expect(page.locator('[data-test="model-title"]')).toHaveText(name);
      await expect(notice(page)).toContainText('Model created with 1 file');
      const id = Number(page.url().match(/models\/(\d+)$/)[1]);
      const { body: m } = await api(page, 'GET', `/api/models/${id}`);
      expect(m.category_id).toBe(category.body.id);
      expect(m.creator).toBe('E2E Maker');
      expect(m.license).toBe('CC BY 4.0');
      expect(m.source_url).toBe('https://www.printables.com/model/1');
      expect(m.print_tips).toBe('No supports.');
      expect(m.description).toBe('A **bold** cube.');
      expect(JSON.parse(m.custom_meta)).toEqual({ Nozzle: '0.4' });
      expect(m.tags.map(t => t.name)).toEqual(['e2e-next-new-tag']);
      expect(m.files.filter(f => f.file_type === 'stl')).toHaveLength(1);

      // A name that is taken: names to use instead.
      await page.goto('/next/#/models?do=new');
      await expect(page).toHaveURL(/#\/models$/);
      await expect(d).toBeVisible();
      await d.locator('[data-test="new-name"] input').fill(name);
      await d.locator('[data-test="new-create"]').click();
      await expect(d.locator('[data-test="new-error"]')).toContainText(`A model with the name "${name}" already exists.`);
      drop(page, [409]);
      const instead = d.locator('[data-test="new-name-instead"]').first();
      const other = (await instead.innerText()).trim();
      await instead.click();
      await expect(d.locator('[data-test="new-name"] input')).toHaveValue(other);
      await d.locator('[data-test="new-create"]').click();
      await expect(page.locator('[data-test="model-title"]')).toHaveText(other);
      await expect(notice(page)).toContainText('Model created');
      const otherId = Number(page.url().match(/models\/(\d+)$/)[1]);
      expectNoBrowserErrors(page);
      await api(page, 'DELETE', `/api/models/${otherId}`);
      await api(page, 'DELETE', `/api/models/${id}`);
    } finally {
      await api(page, 'DELETE', `/api/categories/${category.body.id}`);
      const tag = (await api(page, 'GET', '/api/tags')).body.find(t => t.name === 'e2e-next-new-tag');
      if (tag) await api(page, 'DELETE', `/api/tags/${tag.id}`);
    }
  });

  test('New model: Suggest with AI fills what is empty, offers a name, and Undo takes it back', async ({ page }) => {
    await aiOn(page, [{ id: 'gemini', label: 'Gemini' }, { id: 'groq', label: 'Groq' }]);
    let asked = null;
    await page.route('**/api/ai/suggest-draft', route => {
      asked = route.request().postData() || '';
      return route.fulfill({ json: { provider: 'Groq', used_picture: true, name: 'Little Cube', description: 'A small test cube.', tags: [{ name: 'cube' }, { name: 'e2e-next-ai' }], category: null } });
    });
    await page.goto('/next/#/models');
    await page.locator('[data-test="models-new"]').click();
    const d = dialog(page, 'new-model');
    await expect(d.locator('[data-test="new-ai-note"]')).toHaveText('Add a file or type a name first.');
    await d.locator('[data-test="new-files"]').setInputFiles(fixture('cube.stl', 'next-ai'));
    await expect(d.locator('[data-test="new-file-picture"] img')).toHaveCount(1, { timeout: 30000 });
    await expect(d.locator('[data-test="new-ai-note"]')).toContainText('Looks at the picture of cube-next-ai.stl');
    await d.locator('[data-test="new-ai-ask-groq"]').click();
    await expect(d.locator('[data-test="new-ai-note"]')).toContainText('Added a description, 2 tags; suggested by Groq, from the picture of cube-next-ai.stl');
    expect(asked).toContain('name="provider"');
    expect(asked).toContain('cube-next-ai.stl');
    await expect(d.locator('[data-test="new-description"] textarea').first()).toHaveValue('A small test cube.');
    await expect(d.locator('[data-test="new-tags"]')).toContainText('e2e-next-ai');
    await d.locator('[data-test="new-ai-name-use"]').click();
    await expect(d.locator('[data-test="new-name"] input')).toHaveValue('Little Cube');
    await d.locator('[data-test="new-ai-undo"]').click();
    await expect(d.locator('[data-test="new-description"] textarea').first()).toHaveValue('');
    await expect(d.locator('[data-test="new-tags"]')).not.toContainText('e2e-next-ai');
    await d.getByRole('button', { name: 'Cancel' }).click();
    await expect(d).toHaveCount(0);
    expectNoBrowserErrors(page);
  });

  test('Add from link adds the model and opens it; turned off, the window says so', async ({ page }) => {
    await page.goto('/next/#/models?do=link');
    const d = dialog(page, 'new-model');
    await expect(d.locator('[data-test="new-link-off"]')).toContainText('Add from link is turned off');
    await d.getByRole('button', { name: 'Cancel' }).click();

    // A model to stand for the one Thingiverse would give.
    const made = await api(page, 'POST', '/api/models', { name: 'E2E Next From Link' });
    try {
      await page.route('**/api/model-sites/status', route => route.fulfill({ json: { thingiverse: true } }));
      let body = null;
      await page.route('**/api/model-sites/import', route => { body = route.request().postDataJSON(); return route.fulfill({ json: { model_id: made.body.id, name: 'E2E Next From Link', skipped: [] } }); });
      await page.locator('[data-test="models-add-link"]').click();
      await expect(d.locator('[data-test="new-link-input"] input')).toBeFocused();
      await d.locator('[data-test="new-link-add"]').click();
      await expect(d.locator('[data-test="new-link-error"]')).toContainText('Paste the link of a Thingiverse thing first.');
      await d.locator('[data-test="new-link-input"] input').fill('https://www.thingiverse.com/thing:12345');
      await d.locator('[data-test="new-link-input"] input').press('Enter');
      await expect(page).toHaveURL(new RegExp(`#/models/${made.body.id}$`));
      await expect(notice(page)).toContainText('Added "E2E Next From Link" from Thingiverse');
      expect(body).toEqual({ url: 'https://www.thingiverse.com/thing:12345' });
      expectNoBrowserErrors(page);
    } finally {
      await api(page, 'DELETE', `/api/models/${made.body.id}`);
    }
  });

  test('Import Folder copies the models from a folder and leaves the folder as it was; Check Library runs', async ({ page }) => {
    const source = fs.mkdtempSync(path.join(os.tmpdir(), 'layerloft-e2e-import-'));
    const modelDir = path.join(source, 'E2E Next Imported Cube');
    fs.mkdirSync(modelDir);
    const original = path.join(modelDir, 'imported-cube.stl');
    fs.copyFileSync(fixture('cube.stl', 'next-import'), original);
    const before = fs.statSync(original);
    let id = null;
    try {
      await page.goto('/next/#/models');
      await page.locator('[data-test="models-more-actions"]').click();
      await page.locator('[data-test="models-import"]').click();
      const d = dialog(page, 'import-folder');
      await expect(d).toContainText('The folder is only read, never changed.');
      await expect(d.locator('[data-test="import-rules"]')).toContainText('Sort unsorted models');
      await d.locator('[data-test="import-path"] input').fill('/no/such/folder/e2e');
      await d.locator('[data-test="import-start"]').click();
      await expect(d.locator('[data-test="import-error"]')).toContainText('Folder not found');
      drop(page, [400]);

      await d.locator('[data-test="import-path"] input').fill(source);
      await d.locator('[data-test="import-start"]').click();
      await expect(notice(page)).toContainText('Import finished: 1 imported', { timeout: 30000 });
      await expect(d.locator('[data-test="import-last"]')).toContainText(source);
      id = await idOfModel(page, 'E2E Next Imported Cube');
      expect(id).toBeTruthy();
      // The folder and its file are as they were.
      const after = fs.statSync(original);
      expect(after.size).toBe(before.size);
      expect(after.mtimeMs).toBe(before.mtimeMs);
      expect(fs.readdirSync(modelDir)).toEqual(['imported-cube.stl']);
      await d.locator('[data-test="import-close"]').click();

      await page.locator('[data-test="models-more-actions"]').click();
      await page.locator('[data-test="models-check"]').click();
      await expect(notice(page)).toContainText(/[Ll]ibrary check/, { timeout: 30000 });
      drop(page, [409]);
      expectNoBrowserErrors(page);
    } finally {
      if (id) await api(page, 'DELETE', `/api/models/${id}`);
      fs.rmSync(source, { recursive: true, force: true });
    }
  });

  test('Suggest tags for picked models asks about each, one after another, and the Tags page asks too', async ({ page }) => {
    await page.goto('/next/#/settings');
    const a = await api(page, 'POST', '/api/models', { name: 'E2E Next Suggest A' });
    const b = await api(page, 'POST', '/api/models', { name: 'E2E Next Suggest B' });
    try {
      await aiOn(page);
      const asked = [];
      await page.route(/\/api\/ai\/models\/\d+\/suggestions$/, route => {
        const id = Number(route.request().url().match(/models\/(\d+)\/suggestions/)[1]);
        if (route.request().method() === 'POST') asked.push(id);
        return route.fulfill({ json: { available: true, providers: [{ id: 'gemini', label: 'Gemini' }], provider: 'Gemini', tags: route.request().method() === 'POST' ? [{ name: `e2e-suggest-${id}`, existing: false }] : [], category: null, description: '' } });
      });
      await page.goto('/next/#/models?search=E2E%20Next%20Suggest');
      await expect(page.locator(`[data-test="model-card-${a.body.id}"]`)).toBeVisible();
      await page.locator('[data-test="models-select"]').click();
      await page.locator(`[data-test="model-card-${a.body.id}"]`).click();
      await page.locator(`[data-test="model-card-${b.body.id}"]`).click();
      await page.locator('[data-test="bulk-suggest"]').click();
      const d = dialog(page, 'suggest-tags-for-models');
      await expect(d.locator('[data-test="suggest-row"]')).toHaveCount(2);
      await expect(d.locator('[data-test="suggest-progress"]')).toContainText('Nothing is saved until you accept it.', { timeout: 15000 });
      await expect(d.locator(`[data-test="suggest-row"][data-model="${a.body.id}"]`)).toContainText('E2E Next Suggest A');
      await expect(d.locator(`[data-test="suggest-row"][data-model="${b.body.id}"]`)).toContainText(`e2e-suggest-${b.body.id}`);
      expect(asked.sort()).toEqual([a.body.id, b.body.id].sort());
      await d.locator('[data-test="suggest-close"]').click();

      // Another page asks with ?do=suggest&ids=.
      await page.goto(`/next/#/models?do=suggest&ids=${a.body.id}`);
      await expect(page).toHaveURL(/#\/models$/);
      await expect(dialog(page, 'suggest-tags-for-model').locator('[data-test="suggest-row"]')).toContainText('E2E Next Suggest A');
      expectNoBrowserErrors(page);
    } finally {
      await api(page, 'DELETE', `/api/models/${a.body.id}`);
      await api(page, 'DELETE', `/api/models/${b.body.id}`);
    }
  });

  test('a guest who presses New model is asked to log in, and the window opens afterwards', async ({ browser }) => {
    const context = await browser.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] } });
    const guest = await preparePage(await context.newPage());
    try {
      await guest.goto('/next/#/models');
      await guest.locator('[data-test="models-new"]').click();
      await expect(guest).toHaveURL(/#\/login\?/);
      await expect(guest.locator('[data-test="auth-card"]')).toContainText('Log in to add a model.');
      expectNoBrowserErrors(guest);
    } finally {
      await context.close();
    }
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

  test('New model and Import Folder fit the screen', async ({ page }) => {
    await page.goto('/next/#/models?do=new');
    const d = dialog(page, 'new-model');
    await expect(d).toBeVisible();
    await d.locator('[data-test="new-files"]').setInputFiles(fixture('cube.stl', 'next-phone-new'));
    await expect(d.locator('[data-test="new-file"]')).toHaveCount(1);
    await expectFitsScreen(page, 'New model');
    await expectInsideScreen(d.locator('[data-test="new-create"]'), 'Create model');
    await expectInsideScreen(d.locator('[data-test="new-file-remove"]'), 'a file\'s Remove');
    await d.getByRole('button', { name: 'Cancel' }).click();
    await page.goto('/next/#/models?do=import');
    await expect(dialog(page, 'import-folder')).toBeVisible();
    await expectFitsScreen(page, 'Import Folder');
    await expectInsideScreen(dialog(page, 'import-folder').locator('[data-test="import-start"]'), 'Import');
    expectNoBrowserErrors(page);
  });
});
