// One save style on User Interface, System & Storage and Security (step 4 of the
// Settings redesign): every switch and field there waits for Save, the save bar says
// when something is unsaved, Discard changes puts back what is saved, and leaving the
// tab or Settings with unsaved changes asks first.
const { test, expect, expectNoBrowserErrors, toasts, api } = require('./support/test');

/** The open tab's form, once the tab has loaded. */
async function openForm(page, tab) {
  await page.goto(`/#/settings?tab=${tab}`);
  const form = page.locator('#settings-content form[data-settings-form]');
  await expect(form).toBeVisible();
  await expect(form.locator('[data-save-status]')).toHaveText('No unsaved changes');
  return form;
}

const savedSettings = async page => (await api(page, 'GET', '/api/settings/system')).body;

test('a switch on User Interface waits for Save, and Save keeps it', async ({ page }) => {
  const form = await openForm(page, 'ui');
  const status = form.locator('[data-save-status]');
  const save = form.getByRole('button', { name: 'Save User Interface Settings' });
  const discard = form.getByRole('button', { name: 'Discard changes' });
  await expect(save).toBeDisabled();
  await expect(discard).toBeDisabled();

  const box = form.locator('input[name="show_card_file_count"]');
  const before = await box.isChecked();
  await box.locator('xpath=ancestor::label[contains(@class,"toggle-card")][1]').click();

  // Flipping it saves nothing yet; the bar says so and offers Save and Discard.
  await expect(status).toHaveText('You have unsaved changes');
  await expect(save).toBeEnabled();
  await expect(discard).toBeEnabled();
  expect((await savedSettings(page)).show_card_file_count !== 'false').toBe(before);

  // Flipping it back means nothing is unsaved again.
  await box.locator('xpath=ancestor::label[contains(@class,"toggle-card")][1]').click();
  await expect(status).toHaveText('No unsaved changes');

  // Save keeps it, and says which tab it saved.
  await box.locator('xpath=ancestor::label[contains(@class,"toggle-card")][1]').click();
  await save.click();
  await expect(toasts(page)).toContainText('User Interface settings saved');
  await expect(status).toHaveText('No unsaved changes');
  await expect(save).toBeDisabled();
  expect((await savedSettings(page)).show_card_file_count).toBe(before ? 'false' : 'true');

  // The bar stays at the bottom of the window while the long tab scrolls.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(form.locator('[data-save-bar]')).toBeInViewport();

  // Put it back for the other tests.
  await api(page, 'POST', '/api/settings/system', { show_card_file_count: before ? 'true' : 'false' });
  expectNoBrowserErrors(page);
});

test('the theme on User Interface shows at once, and Discard changes puts it back', async ({ page }) => {
  const form = await openForm(page, 'ui');
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
  const stored = () => page.evaluate(() => localStorage.getItem('gv_theme'));
  const startTheme = await theme();
  const startStored = await stored();
  const other = startTheme === 'light' ? 'industrial' : 'light';

  // Picking a theme shows it, but keeps nothing until Save.
  await form.locator('select[name="default_theme"]').selectOption(other);
  await expect.poll(theme).toBe(other);
  expect(await stored()).toBe(startStored);
  await expect(form.locator('[data-save-status]')).toHaveText('You have unsaved changes');

  // A grid size and a view card count as changes too.
  await form.locator('.density-btn', { hasText: 'Large' }).click();
  await form.locator('.view-mode-card[data-mode="folder"]').click();

  // Discard changes draws the tab again from what is saved, with the old theme back.
  await form.getByRole('button', { name: 'Discard changes' }).click();
  await expect.poll(theme).toBe(startTheme);
  const fresh = page.locator('#settings-content form[data-settings-form]');
  await expect(fresh.locator('[data-save-status]')).toHaveText('No unsaved changes');
  await expect(fresh.locator('select[name="default_theme"]')).toHaveValue(startTheme);
  expect(await stored()).toBe(startStored);
  expectNoBrowserErrors(page);
});

test('leaving a tab with unsaved changes asks first', async ({ page }) => {
  const form = await openForm(page, 'ui');
  const box = form.locator('input[name="show_card_print_status"]');
  const before = await box.isChecked();
  await box.locator('xpath=ancestor::label[contains(@class,"toggle-card")][1]').click();
  await expect(form.locator('[data-save-status]')).toHaveText('You have unsaved changes');

  // Cancel: the tab, the change and the menu stay as they were.
  let asked = '';
  page.once('dialog', d => { asked = d.message(); d.dismiss(); });
  await page.locator('.settings-nav-btn[data-tab="security"]').click();
  await expect.poll(() => asked).toContain('unsaved changes on User Interface');
  await expect(page.locator('.settings-nav-btn.active')).toHaveAttribute('data-tab', 'ui');
  expect(await box.isChecked()).toBe(!before);

  // Leaving another page of LayerLoft asks too, and Cancel stays on Settings.
  asked = '';
  page.once('dialog', d => { asked = d.message(); d.dismiss(); });
  await page.evaluate(() => { location.hash = '#/dashboard'; });
  await expect.poll(() => asked).toContain('unsaved changes');
  await expect(page).toHaveURL(/#\/settings\?tab=ui$/);
  await expect(box).toBeAttached();
  expect(await box.isChecked()).toBe(!before);

  // OK leaves without saving.
  page.once('dialog', d => d.accept());
  await page.locator('.settings-nav-btn[data-tab="security"]').click();
  await expect(page.locator('#settings-content form[data-settings-form="Security"]')).toBeVisible();
  expect((await savedSettings(page)).show_card_print_status !== 'false').toBe(before);
  expectNoBrowserErrors(page);
});

test('System & Storage and Security save the same way, each with its own message', async ({ page }) => {
  const start = await savedSettings(page);

  // System & Storage: a field and a row of cards, then Save.
  let form = await openForm(page, 'system');
  await form.locator('input[name="store_check_interval"]').fill('12');
  await expect(form.locator('[data-save-status]')).toHaveText('You have unsaved changes');
  await form.getByRole('button', { name: 'Save System Settings' }).click();
  await expect(toasts(page)).toContainText('System & Storage settings saved');
  await expect(form.locator('[data-save-status]')).toHaveText('No unsaved changes');
  expect((await savedSettings(page)).store_check_interval).toBe('12');
  // It no longer claims the MCP server is running with a fixed number of tools.
  await expect(form).not.toContainText('MCP Protocol Server Active');

  // Security: a switch no longer saves when flipped; its Save says Security.
  form = await openForm(page, 'security');
  const box = form.locator('input[name="oidc_enabled"]');
  await box.locator('xpath=ancestor::label[contains(@class,"toggle-card")][1]').click();
  await form.locator('input[name="oidc_button_label"]').fill('Sign in with the test provider');
  expect((await savedSettings(page)).oidc_enabled === 'true').toBe(start.oidc_enabled === 'true');
  await form.getByRole('button', { name: 'Save Security Settings' }).click();
  await expect(toasts(page)).toContainText('Security settings saved');
  await expect(toasts(page)).not.toContainText('System settings saved');
  const after = await savedSettings(page);
  expect(after.oidc_button_label).toBe('Sign in with the test provider');
  expect(after.oidc_enabled).toBe(start.oidc_enabled === 'true' ? 'false' : 'true');

  // Put them back for the other tests.
  await api(page, 'POST', '/api/settings/system', {
    store_check_interval: start.store_check_interval ?? '24',
    oidc_enabled: start.oidc_enabled === 'true' ? 'true' : 'false',
    oidc_button_label: start.oidc_button_label ?? 'Single Sign-On'
  });
  expectNoBrowserErrors(page);
});

test('opening User Interface, System & Storage or Security shows nothing unsaved', async ({ page }) => {
  // Open each tab from the menu, as you would, and give the page a moment to settle.
  await page.goto('/#/settings?tab=ui');
  for (const tab of ['ui', 'system', 'security', 'ui', 'security']) {
    await page.locator(`.settings-nav-btn[data-tab="${tab}"]`).click();
    const form = page.locator('#settings-content form[data-settings-form]');
    await expect(page.locator('.settings-nav-btn.active')).toHaveAttribute('data-tab', tab);
    await expect(form.locator('[data-save-status]')).toHaveText('No unsaved changes');
    await page.waitForTimeout(1000);
    await form.locator('[data-save-status]').click(); // a click reveals what a browser filled in
    await expect(form.locator('[data-save-status]')).toHaveText('No unsaved changes');
    await expect(form.getByRole('button', { name: /^Save / })).toBeDisabled();
  }

  // A browser's password manager isn't offered Security's sign-on fields as a login,
  // so it can't fill your LayerLoft password into Client Secret.
  const form = page.locator('#settings-content form[data-settings-form="Security"]');
  await expect(form.locator('input[name="oidc_client_id"]')).toHaveAttribute('autocomplete', 'off');
  await expect(form.locator('input[name="oidc_client_secret"]')).toHaveAttribute('autocomplete', 'new-password');
  expectNoBrowserErrors(page);
});
