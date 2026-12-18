// Runs first: makes the admin account on the empty LayerLoft and logs in once.
// The other tests reuse this login, which is quicker than logging in for each
// test. (Only refused logins count toward the 5-try limit, see issue #173.)
const fs = require('fs');
const path = require('path');
const { test, expect, expectNoBrowserErrors, toasts, modal, ADMIN, ADMIN_STATE } = require('./support/test');

test('register the first account, which becomes admin, and log in', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#sidebar-username')).toHaveText('Guest User');

  // Log in > Register (offered while there are no accounts yet).
  await page.locator('#nav-login-wrapper button[title="Login"]').click();
  const dialog = modal(page);
  await expect(dialog.locator('#modal-title')).toHaveText('Login');
  await dialog.getByText('No account? Register').click();
  await expect(dialog.locator('#modal-title')).toHaveText('Register');
  await dialog.locator('input[name="username"]').fill(ADMIN.username);
  await dialog.locator('input[name="email"]').fill(ADMIN.email);
  await dialog.locator('input[name="password"]').fill(ADMIN.password);
  await dialog.getByRole('button', { name: 'Register' }).click();
  await expect(toasts(page)).toContainText('Registration successful');
  await expect(dialog.locator('#modal-title')).toHaveText('Login');

  // A wrong password is turned away.
  await dialog.locator('input[name="username"]').fill(ADMIN.username);
  await dialog.locator('input[name="password"]').fill('WrongPass999');
  await dialog.getByRole('button', { name: 'Login' }).click();
  await expect(toasts(page).locator('.toast.error')).toBeVisible();
  await expect(page.locator('#sidebar-user-role')).not.toHaveText('Owner');

  // The right one logs in, as the Owner (the first account).
  await dialog.locator('input[name="password"]').fill(ADMIN.password);
  await dialog.getByRole('button', { name: 'Login' }).click();
  await expect(toasts(page)).toContainText(`Welcome back, ${ADMIN.username}`);
  await expect(page.locator('#sidebar-username')).toHaveText(ADMIN.username);
  await expect(page.locator('#sidebar-user-role')).toHaveText('Owner');
  await expect(page.locator('#nav-settings')).toBeVisible();

  expectNoBrowserErrors(page);

  fs.mkdirSync(path.dirname(ADMIN_STATE), { recursive: true });
  await page.context().storageState({ path: ADMIN_STATE });
});
