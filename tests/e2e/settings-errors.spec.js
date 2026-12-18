// Settings when the server answers with an error: a tab that can't load says so and
// offers Try again (#158), and a switch whose save fails doesn't show a setting that isn't saved (#159).
const { test, expect, toasts, api } = require('./support/test');

const failure = { status: 500, json: { error: 'The database is busy' } };

test('a tab that cannot load shows the error and Try again loads it', async ({ page }) => {
  await page.goto('/#/settings?tab=categories');
  await expect(page.locator('#settings-content .panel-title').first()).toContainText('Categories');

  await page.route('**/api/tags', route => route.fulfill(failure));
  await page.locator('.settings-nav-btn[data-tab="tags"]').click();
  const error = page.locator('#settings-content .settings-tab-error');
  await expect(error).toBeVisible();
  await expect(error).toContainText("Couldn't load this tab");
  await expect(error).toContainText('The database is busy');
  await expect(page.locator('#settings-content .skeleton')).toHaveCount(0);

  // Once the server answers again, Try again draws the tab.
  await page.unroute('**/api/tags');
  await error.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('#settings-content .panel-title').first()).toContainText('Tags');
  await expect(page.locator('#settings-content .settings-tab-error')).toHaveCount(0);
  await expect(page.locator('.settings-nav-btn.active')).toHaveAttribute('data-tab', 'tags');
});

test('when Save fails on User Interface, the changes stay on the form, still unsaved', async ({ page }) => {
  // The switches there wait for Save now (step 4 of the Settings redesign), so a failed
  // save keeps what you picked and says it isn't saved, instead of a switch that lies (#159).
  await page.goto('/#/settings?tab=ui');
  const form = page.locator('#settings-content form[data-settings-form]');
  const box = form.locator('input[type="checkbox"][name="enable_favorites"]');
  await expect(box).toBeAttached();
  const before = await box.isChecked();

  await page.route('**/api/settings/system', route =>
    route.request().method() === 'POST' ? route.fulfill(failure) : route.continue());
  await box.locator('xpath=ancestor::label[contains(@class,"toggle-card")][1]').click();
  await form.getByRole('button', { name: 'Save User Interface Settings' }).click();
  await expect(toasts(page).locator('.toast.error')).toContainText('The database is busy');
  expect(await box.isChecked()).toBe(!before);
  await expect(form.locator('[data-save-status]')).toHaveText('You have unsaved changes');
  await page.unroute('**/api/settings/system');

  // Nothing changed on the server either, and Discard changes shows what is saved.
  const saved = await api(page, 'GET', '/api/settings/system');
  expect(saved.body.enable_favorites === 'false').toBe(!before);
  await form.getByRole('button', { name: 'Discard changes' }).click();
  await expect(page.locator('#settings-content input[name="enable_favorites"]')).toBeChecked({ checked: before });
  await expect(page.locator('#settings-content [data-save-status]')).toHaveText('No unsaved changes');
});

test('the AI switch for new uploads goes back when its save fails', async ({ page }) => {
  await page.goto('/#/settings?tab=ai');
  const box = page.locator('#ai-suggest-new-uploads');
  await expect(box).toBeAttached();
  const before = await box.isChecked();

  await page.route('**/api/ai/settings', route =>
    route.request().method() === 'PUT' ? route.fulfill(failure) : route.continue());
  await page.locator('label.toggle-card', { has: box }).click();
  await expect(toasts(page).locator('.toast.error')).toContainText('The database is busy');
  expect(await box.isChecked()).toBe(before);
  await page.unroute('**/api/ai/settings');
});
