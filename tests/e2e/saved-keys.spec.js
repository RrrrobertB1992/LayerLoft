// Saved API keys and tokens: Settings shows them only as dots, and the Owner
// can show one with the Show button beside it after typing their password. A wrong
// password shows nothing. The printer's key is tested in printers.spec.js, and that
// another admin gets no Show button in edit-lock.spec.js (one login fewer).
const { test, expect, expectNoBrowserErrors, toasts, api, ADMIN } = require('./support/test');

const GEMINI_KEY = 'AIza_e2e_FAKE_saved_key_0000abcd';
const TV_TOKEN = 'e2e-fake-thingiverse-token-123';

test('the Owner shows a saved AI key with their password, and a wrong password shows nothing', async ({ page }) => {
  // The API helper calls from the page, so a LayerLoft page has to be open first.
  await page.goto('/#/dashboard');
  expect((await api(page, 'PUT', '/api/ai/settings', { providers: { gemini: { api_key: GEMINI_KEY } } })).status).toBe(200);
  try {
    // The AI settings answer has only the hint, never the key.
    const settings = await api(page, 'GET', '/api/ai/settings');
    expect(JSON.stringify(settings.body)).not.toContain(GEMINI_KEY);

    await page.goto('/#/settings?tab=ai');
    const row = page.locator('#ai-provider-list .ai-provider-row[data-provider="gemini"]');
    await page.locator('#ai-gemini-toggle').click();
    const state = row.locator('.ai-key-state');
    await expect(state).toContainText('Saved key:');
    // Providers without a saved key have no Show button.
    await expect(page.locator('#ai-provider-list .ai-provider-row[data-provider="groq"] .secret-reveal-btn')).toHaveCount(0);
    await state.getByRole('button', { name: 'Show key' }).click();
    const password = state.getByLabel('Your password, to show the saved key');
    await expect(password).toBeFocused();

    // A wrong password is turned away by the server, and the key isn't shown.
    await password.fill('NotThePassword1');
    await state.getByRole('button', { name: 'Show', exact: true }).click();
    await expect(toasts(page)).toContainText('That password is not right');
    await expect(state.locator('.secret-reveal-value')).toHaveCount(0);
    await expect(password).toHaveValue('');
    expect(await page.content()).not.toContain(GEMINI_KEY);

    // The right password shows it (Enter works too), with Copy and Hide.
    await password.fill(ADMIN.password);
    await password.press('Enter');
    await expect(state.locator('.secret-reveal-value')).toHaveValue(GEMINI_KEY);
    await expect(state.getByRole('button', { name: 'Copy' })).toBeVisible();
    await state.getByRole('button', { name: 'Hide' }).click();
    await expect(state.locator('.secret-reveal-value')).toHaveCount(0);
    await expect(state.getByRole('button', { name: 'Show key' })).toBeVisible();

    // Cancel puts the button back without asking the server.
    await state.getByRole('button', { name: 'Show key' }).click();
    await state.getByRole('button', { name: 'Cancel' }).click();
    await expect(state.getByRole('button', { name: 'Show key' })).toBeVisible();
    expectNoBrowserErrors(page);
  } finally {
    await api(page, 'PUT', '/api/ai/settings', { providers: { gemini: { remove_key: true } } });
  }
});

test('the Owner shows the saved Thingiverse token, and Enter in the password box does not save the form', async ({ page }) => {
  await page.goto('/#/dashboard');
  // Keep whatever another test saved, and put it back afterwards.
  const before = (await api(page, 'GET', '/api/model-sites/settings')).body;
  const old = before.thingiverse_token_set
    ? (await api(page, 'POST', '/api/system/secrets/reveal', { secret: 'thingiverse', password: ADMIN.password })).body.value
    : null;
  expect((await api(page, 'POST', '/api/model-sites/settings', { thingiverse_token: TV_TOKEN })).status).toBe(200);
  try {
    expect(JSON.stringify((await api(page, 'GET', '/api/model-sites/settings')).body)).not.toContain(TV_TOKEN);
    await page.goto('/#/settings?tab=modelSites');
    const form = page.locator('#model-sites-form');
    const state = form.locator('#thingiverse-token-state');
    await expect(state).toContainText('A token is saved');
    await state.getByRole('button', { name: 'Show token' }).click();
    const password = state.getByLabel('Your password, to show the saved token');
    // Enter with an empty box asks for the password instead of saving the settings.
    await password.press('Enter');
    await expect(toasts(page)).toContainText('Enter your password to show the saved token');
    await expect(toasts(page)).not.toContainText('Model site settings saved');
    await password.fill(ADMIN.password);
    await password.press('Enter');
    await expect(state.locator('.secret-reveal-value')).toHaveValue(TV_TOKEN);
    await expect(toasts(page)).not.toContainText('Model site settings saved');
    expectNoBrowserErrors(page);
  } finally {
    await api(page, 'POST', '/api/model-sites/settings', old
      ? { thingiverse_enabled: before.thingiverse_enabled, thingiverse_token: old }
      : { thingiverse_enabled: before.thingiverse_enabled, remove_thingiverse_token: true });
  }
});
