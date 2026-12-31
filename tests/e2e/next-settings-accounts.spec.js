// The new front end's Settings, Accounts and security, and About (issue #67), with
// everything today's Users & Roles, Security and About tabs have: the accounts with
// the Owner first, a role to change and Delete, Invite with the link when no mail
// goes out, the Owner's roles (add, edit with a box per permission, put back, delete),
// open registration and private mode, single sign-on with Test discovery and a saved
// secret, blocked addresses, and About's version and what's new. Checked on a
// computer and on a phone (360 x 780).
const { test, expect, expectNoBrowserErrors, api, ADMIN } = require('./support/test');
const { PHONE, expectFitsScreen } = require('./support/phone');

const notice = page => page.locator('[data-test="notice"]');
const dialog = page => page.locator('.v-overlay--active .v-card');
const userRow = (page, name) => page.locator(`[data-test="users-list"] [data-user="${name}"]`);

async function pick(page, select, item) {
  await select.click();
  await page.locator('.v-overlay--active .v-list-item').filter({ hasText: item }).first().click();
}

test.describe('on a computer', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('Users and roles: the Owner first, Invite with the link, a role added, given, changed and deleted, and an account deleted', async ({ page }) => {
    const person = 'e2e-next-role-person';
    const NAME = 'E2E Next Crew';
    await page.goto('/next/#/settings');
    const invite = await api(page, 'POST', '/api/auth/invite', { email: `${person}@example.test` });
    expect(invite.status).toBe(200);
    const reg = await api(page, 'POST', '/api/auth/register', { username: person, email: `${person}@example.test`, password: 'NextRolePerson123', invite_token: invite.body.token });
    expect(reg.status).toBeLessThan(300);
    let roleId = null;
    try {
      await page.locator('[data-test="settings-server"]').getByRole('link', { name: 'Users and roles', exact: true }).click();
      await expect(page).toHaveURL(/#\/settings\/users$/);
      const { body: users } = await api(page, 'GET', '/api/users');
      await expect(page.locator('[data-test="users-list"] [data-user]')).toHaveCount(users.length);
      await expect(page.locator('[data-test="users-count"]')).toHaveText(String(users.length));
      // The Owner is first, marked Owner and You, with a fixed role and no Delete.
      const owner = page.locator('[data-test="users-list"] [data-user]').first();
      await expect(owner).toHaveAttribute('data-user', ADMIN.username);
      await expect(owner).toContainText('Owner');
      await expect(owner).toContainText('You');
      await expect(owner.locator('[data-test="users-role-fixed"]')).toHaveText('Owner');
      await expect(owner.locator('[data-test="users-delete"]')).toHaveCount(0);
      await expect(page.locator('[data-test="users-guide"]')).toContainText('Viewer:');

      // Invite: nothing typed is refused; with no mail server it gives the link to send.
      await page.locator('[data-test="users-invite"]').click();
      await dialog(page).locator('[data-test="invite-send"]').click();
      await expect(dialog(page).locator('[data-test="invite-error"]')).toContainText('Type the email address');
      await dialog(page).locator('[data-test="invite-email"] input').fill('e2e-next-invite@example.test');
      await dialog(page).locator('[data-test="invite-send"]').click();
      await expect(dialog(page).locator('[data-test="invite-why"]')).toContainText('e2e-next-invite@example.test');
      await expect(dialog(page).locator('[data-test="invite-link"] input')).toHaveValue(/#\/register\?token=[a-f0-9]+$/);
      await dialog(page).getByRole('button', { name: 'Done' }).click();
      // An address that has an account already says so.
      await page.locator('[data-test="users-invite"]').click();
      await dialog(page).locator('[data-test="invite-email"] input').fill(`${person}@example.test`.toUpperCase());
      await dialog(page).locator('[data-test="invite-send"]').click();
      await expect(dialog(page).locator('[data-test="invite-error"]')).toContainText('There is already an account with');
      await dialog(page).getByRole('button', { name: 'Cancel' }).click();
      page.browserErrors.splice(0, page.browserErrors.length, ...page.browserErrors.filter(e => !/status of 400 .*\/api\/auth\/invite/.test(e)));

      // The Owner adds a role with the permission boxes.
      const roles = page.locator('[data-test="roles-panel"]');
      await expect(roles.locator('[data-role="owner"] [data-test="roles-edit"]')).toHaveCount(0);
      await expect(roles.locator('[data-role="viewer"] [data-test="roles-delete"]')).toHaveCount(0);
      await page.locator('[data-test="roles-add"]').click();
      await dialog(page).locator('[data-test="role-name"] input').fill(NAME);
      await dialog(page).locator('[data-test="role-perm-sendToPrinter"] input').check();
      await dialog(page).locator('[data-test="role-perm-viewLogs"] input').check();
      await dialog(page).locator('[data-test="role-save"]').click();
      await expect(notice(page)).toContainText(`Role ${NAME} added`);
      const total = (await api(page, 'GET', '/api/roles')).body.permissions.length;
      const roleRow = roles.locator('[data-role]').filter({ hasText: NAME });
      await expect(roleRow).toContainText(`2 of ${total} permissions`);
      roleId = (await api(page, 'GET', '/api/roles')).body.roles.find(r => r.name === NAME).id;

      // Given to the account from its row.
      await pick(page, userRow(page, person).locator('[data-test="users-role"]'), NAME);
      await expect(notice(page)).toContainText(`${person} is now an ${NAME}`);
      expect((await api(page, 'GET', '/api/users')).body.find(u => u.username === person).role).toBe(roleId);
      await expect(roleRow).toContainText('1 account');

      // Edit takes one permission away; a built-in role can be put back as it came.
      await roleRow.locator('[data-test="roles-edit"]').click();
      await dialog(page).locator('[data-test="role-perm-viewLogs"] input').uncheck();
      await dialog(page).locator('[data-test="role-save"]').click();
      await expect(notice(page)).toContainText(`${NAME} saved`);
      await expect(roleRow).toContainText(`1 of ${total} permissions`);
      await roles.locator('[data-role="viewer"] [data-test="roles-edit"]').click();
      await expect(dialog(page).locator('[data-test="role-name"] input')).toHaveAttribute('readonly', '');
      await dialog(page).locator('[data-test="role-reset"]').click();
      await page.locator('[data-test="role-reset-confirm"]').click();
      await expect(notice(page)).toContainText('Viewer is back as it came');

      // Deleting the role says its account becomes a Viewer.
      await roleRow.locator('[data-test="roles-delete"]').click();
      await expect(dialog(page)).toContainText('1 account has this role and will become a Viewer');
      await dialog(page).locator('[data-test="roles-delete-confirm"]').click();
      await expect(notice(page)).toContainText(`Role "${NAME}" deleted. 1 account is now a Viewer.`);
      roleId = null;
      expect((await api(page, 'GET', '/api/users')).body.find(u => u.username === person).role).toBe('viewer');

      // Delete the account.
      await userRow(page, person).locator('[data-test="users-delete"]').click();
      await expect(dialog(page)).toContainText('The models this account added stay');
      await dialog(page).locator('[data-test="users-delete-confirm"]').click();
      await expect(notice(page)).toContainText(`Account "${person}" deleted`);
      await expect(userRow(page, person)).toHaveCount(0);
      expectNoBrowserErrors(page);
    } finally {
      if (roleId) await api(page, 'DELETE', `/api/roles/${encodeURIComponent(roleId)}`);
      const left = ((await api(page, 'GET', '/api/users')).body || []).find(u => u.username === person);
      if (left) await api(page, 'DELETE', `/api/users/${left.id}`);
    }
  });

  test('Security saves the access switches and single sign-on, keeps the saved secret, tests discovery and lists blocked addresses', async ({ page }) => {
    await page.goto('/next/#/settings/security');
    await expect(page.getByRole('heading', { name: 'Security', exact: true })).toBeVisible();
    const before = (await api(page, 'GET', '/api/settings/system')).body;
    try {
      await page.locator('[data-test="sec-open-registration"] input').check();
      await page.locator('[data-test="sec-issuer"] input').fill('http://127.0.0.1:9/not-there/');
      await page.locator('[data-test="sec-test"]').click();
      await expect(page.locator('[data-test="sec-test-result"]')).toBeVisible({ timeout: 30000 });
      page.browserErrors.splice(0, page.browserErrors.length, ...page.browserErrors.filter(e => !/status of (400|500|502) .*\/api\/settings\/oidc\/test/.test(e)));
      await page.locator('[data-test="sec-client-id"] input').fill('e2e-next-client');
      await page.locator('[data-test="sec-client-secret"] input').fill('e2e-next-oidc-secret');
      await page.locator('[data-test="sec-button-label"] input').fill('Log in with E2E');
      await page.locator('[data-test="save-button"]').click();
      await expect(notice(page)).toContainText('Security settings saved');
      await expect(page.locator('[data-test="sec-secret-saved"]')).toBeVisible();
      await expect(page.locator('[data-test="sec-client-secret"] input')).toHaveValue('');
      const saved = (await api(page, 'GET', '/api/settings/system')).body;
      expect(saved).toMatchObject({ open_registration: 'true', oidc_issuer_url: 'http://127.0.0.1:9/not-there/', oidc_client_id: 'e2e-next-client', oidc_button_label: 'Log in with E2E', oidc_has_secret: true });
      expect(await page.content()).not.toContain('e2e-next-oidc-secret');
      await expect(page.locator('[data-test="sec-blocked-none"], [data-test="sec-unblock"]').first()).toBeVisible();
      expectNoBrowserErrors(page);
    } finally {
      await api(page, 'POST', '/api/settings/system', {
        open_registration: String(before.open_registration || 'false'),
        oidc_issuer_url: before.oidc_issuer_url || '',
        oidc_client_id: before.oidc_client_id || '',
        oidc_button_label: before.oidc_button_label || 'Single Sign-On'
      });
    }
  });

  test('About shows the version, whether it is the latest, and what\'s new', async ({ page }) => {
    await page.goto('/next/#/settings');
    await page.locator('[data-test="settings-server"]').getByRole('link', { name: 'About LayerLoft', exact: true }).click();
    await expect(page).toHaveURL(/#\/settings\/about$/);
    await expect(page.locator('[data-test="about-github"]')).toHaveAttribute('href', 'https://github.com/RrrrobertB1992/LayerLoft');
    // The tests answer the update check with version "test" and no update.
    await expect(page.locator('[data-test="about-version-number"]')).toHaveText('vtest');
    await expect(page.locator('[data-test="about-latest"]')).toBeVisible();
    await expect(page.locator('[data-test="about-changelog"]')).toContainText('No release notes available.');
    // Every part of the site's settings now opens here, so nothing says it is on today's page.
    await expect(page.locator('[data-test="settings-server"] a[href^="/#/settings"]')).toHaveCount(0);
    expectNoBrowserErrors(page);
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

  test('Users and roles, Security and About fit the screen', async ({ page }) => {
    for (const [hash, heading] of [['users', 'Users and roles'], ['security', 'Security'], ['about', 'About LayerLoft']]) {
      await page.goto(`/next/#/settings/${hash}`);
      await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
      await expect(page.locator('[data-test="page-loading"]')).toHaveCount(0);
      await expectFitsScreen(page, heading);
    }
    expectNoBrowserErrors(page);
  });
});
