// The new front end's Profile (issue #67), in Settings, with everything today's My
// Profile page has: the user name, email, a new password that needs the current one,
// the slicer, Save; an API key with when it runs out; Log out and Sign out everywhere.
// The changes are made on an account of its own, in a browser of its own, so the
// admin's login every other test shares stays as it is. Checked on a phone too.
const { request } = require('@playwright/test');
const { test, expect, expectNoBrowserErrors, api, preparePage, BASE_URL } = require('./support/test');
const { PHONE, expectFitsScreen, expectInsideScreen } = require('./support/phone');

const notice = page => page.locator('[data-test="notice"]');
const dialog = page => page.locator('.v-overlay--active .v-card');
const dropStatus = (page, code) => page.browserErrors.splice(0, page.browserErrors.length, ...page.browserErrors.filter(e => !new RegExp(`status of ${code}`).test(e)));

/** Makes an account, and a browser of its own logged in as it, on the new Profile. */
/** What /api/auth/me answers to an API key alone, with no login cookie. */
async function byKey(key) {
  const alone = await request.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { Authorization: `Bearer ${key}` } });
  try {
    return (await alone.get('/api/auth/me')).status();
  } finally {
    await alone.dispose();
  }
}
async function ownAccount(page, browser, account) {
  await page.goto('/next/#/settings');
  const invite = await api(page, 'POST', '/api/auth/invite', { email: account.email });
  expect(invite.status).toBe(200);
  const registered = await api(page, 'POST', '/api/auth/register', { ...account, invite_token: invite.body.token });
  expect(registered.status).toBe(201);
  const context = await browser.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] } });
  const own = await preparePage(await context.newPage());
  await logIn(own, account.username, account.password);
  return { context, own, id: registered.body.id };
}
async function logIn(own, username, password) {
  await own.goto('/next/#/settings/profile');
  const status = await own.evaluate(async ({ username, password }) => {
    const res = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
    if (res.ok) localStorage.setItem('pv_csrf_token', (await res.json()).csrfToken);
    return res.status;
  }, { username, password });
  if (status === 200) await own.reload();
  return status;
}

test.describe('on a computer', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('the menu\'s account opens Profile, today\'s address leads there, and leaving with changes asks first', async ({ page }) => {
    await page.goto('/next/#/dashboard');
    await page.locator('[data-test="nav-user"]').click();
    await expect(page).toHaveURL(/#\/settings\/profile$/);
    await expect(page.getByRole('heading', { name: 'Profile', exact: true })).toBeVisible();
    await expect(page.locator('[data-test="profile-username"] input')).toHaveValue('admin');
    await expect(page.locator('[data-test="profile-role"]')).toHaveText(/Owner|Admin/);
    await expect(page.locator('[data-test="settings-part-Profile"]')).toHaveAttribute('href', '#/settings/profile');
    await page.goto('/next/#/profile');
    await expect(page).toHaveURL(/#\/settings\/profile$/);

    // The current password box shows once a new password is typed.
    await expect(page.locator('[data-test="profile-current-password"]')).toHaveCount(0);
    await page.locator('[data-test="profile-password"] input').fill('Something123');
    await expect(page.locator('[data-test="profile-current-password"]')).toBeVisible();
    await expect(page.locator('[data-test="save-status"]')).toHaveText('You have unsaved changes');
    await page.locator('[data-test="profile-look"]').click();
    await expect(dialog(page)).toContainText('You have unsaved changes on Profile');
    await page.locator('[data-test="leave-stay"]').click();
    await expect(page).toHaveURL(/#\/settings\/profile$/);
    await page.locator('[data-test="save-discard"]').click();
    await expect(page.locator('[data-test="profile-password"] input')).toHaveValue('');
    await page.locator('[data-test="profile-look"]').click();
    await expect(page).toHaveURL(/#\/settings\/look$/);
    expectNoBrowserErrors(page);
  });

  test('an account changes its email, slicer and password, makes API keys, logs out and signs out everywhere', async ({ page, browser }) => {
    const account = { username: 'e2e-next-profile', email: 'next-profile@example.test', password: 'ProfileOld123' };
    const { context, own, id } = await ownAccount(page, browser, account);
    try {
      await expect(own.locator('[data-test="profile-username"] input')).toHaveValue(account.username);
      await expect(own.locator('[data-test="profile-email"] input')).toHaveValue(account.email);

      // Email and slicer.
      await own.locator('[data-test="profile-email"] input').fill('next-profile-2@example.test');
      await own.locator('[data-test="profile-slicer"]').click();
      await own.locator('.v-overlay--active .v-list-item').filter({ hasText: 'OrcaSlicer' }).click();
      await own.locator('[data-test="save-button"]').click();
      await expect(notice(own)).toContainText('Profile saved');
      await expect(own.locator('[data-test="save-status"]')).toHaveText('No unsaved changes');
      const me = (await api(own, 'GET', '/api/auth/me')).body;
      expect(me.email).toBe('next-profile-2@example.test');
      expect(me.preferred_slicer).toBe('orcaslicer');

      // A bad email and a simple password are refused before anything is sent.
      await own.locator('[data-test="profile-email"] input').fill('not an email');
      await own.locator('[data-test="save-button"]').click();
      await expect(own.locator('[data-test="profile-save-error"]')).toContainText('Enter an email address');
      await own.locator('[data-test="save-discard"]').click();
      await own.locator('[data-test="profile-password"] input').fill('short');
      await own.locator('[data-test="save-button"]').click();
      await expect(own.locator('[data-test="profile-save-error"]')).toContainText('too simple');

      // A key made before the password changes stops working after.
      await own.locator('[data-test="profile-api-make"]').click();
      await expect(own.locator('[data-test="profile-api-expiry"]')).toContainText('Runs out on');
      const oldKey = await own.locator('[data-test="profile-api-key"]').innerText();

      // A new password needs the current one.
      await own.locator('[data-test="profile-password"] input').fill('ProfileNew456');
      await own.locator('[data-test="profile-current-password"] input').fill('WrongOne999');
      await own.locator('[data-test="save-button"]').click();
      await expect(own.locator('[data-test="profile-save-error"]')).toContainText('Enter your current password to set a new one.');
      dropStatus(own, 403);
      await own.locator('[data-test="profile-current-password"] input').fill(account.password);
      await own.locator('[data-test="save-button"]').click();
      await expect(notice(own)).toContainText('Your other logins and API keys stopped working');
      // This browser stays logged in; the old key and the old password don't work.
      expect((await api(own, 'GET', '/api/auth/me')).status).toBe(200);
      expect(await byKey(oldKey)).toBe(401);

      // Keys that run out after 30 days, and never.
      await own.locator('[data-test="profile-api-days"]').click();
      await own.locator('.v-overlay--active .v-list-item').filter({ hasText: '30 days' }).click();
      await own.locator('[data-test="profile-api-make"]').click();
      await expect(own.locator('[data-test="profile-api-expiry"]')).toContainText('Runs out on');
      await own.locator('[data-test="profile-api-days"]').click();
      await own.locator('.v-overlay--active .v-list-item').filter({ hasText: 'Never' }).click();
      await own.locator('[data-test="profile-api-make"]').click();
      await expect(own.locator('[data-test="profile-api-expiry"]')).toContainText('Never runs out');
      const key = await own.locator('[data-test="profile-api-key"]').innerText();
      expect(await byKey(key)).toBe(200);

<<<<<<< HEAD
      // Log out: this browser is logged out, and Log in opens.
      await own.locator('[data-test="profile-logout"]').click();
      await expect(own).toHaveURL(/\/next\/#\/login\?why=signedout$/);
=======
      // Log out: this browser is logged out, and today's page opens.
      await own.locator('[data-test="profile-logout"]').click();
      await expect(own).toHaveURL(new RegExp(`^${BASE_URL}/(#.*)?$`));
>>>>>>> origin/release/5.0
      expect((await api(own, 'GET', '/api/auth/me')).status).toBe(401);

      // Sign out everywhere ends the key too.
      expect(await logIn(own, account.username, 'ProfileNew456')).toBe(200);
      await own.locator('[data-test="profile-signout-all"]').click();
      await expect(dialog(own)).toContainText('Every login and API key of this account stops working');
      await own.locator('[data-test="profile-signout-confirm"]').click();
<<<<<<< HEAD
      await expect(own).toHaveURL(/\/next\/#\/login\?why=signedout$/);
=======
      await expect(own).toHaveURL(new RegExp(`^${BASE_URL}/(#.*)?$`));
>>>>>>> origin/release/5.0
      expect((await api(own, 'GET', '/api/auth/me')).status).toBe(401);
      expect(await byKey(key)).toBe(401);
      dropStatus(own, 401);
      expectNoBrowserErrors(own);
      expectNoBrowserErrors(page);
    } finally {
      await context.close();
      await api(page, 'DELETE', `/api/users/${id}`);
    }
  });

  test('a guest is asked to log in', async ({ browser }) => {
    const context = await browser.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] } });
    const guest = await preparePage(await context.newPage());
    await guest.goto('/next/#/settings/profile');
    await expect(guest.locator('[data-test="profile-guest"]')).toBeVisible();
    await expect(guest.locator('[data-test="profile-account"]')).toHaveCount(0);
    expectNoBrowserErrors(guest);
    await context.close();
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

  test('Profile fits the screen, with a key shown', async ({ page }) => {
    await page.goto('/next/#/settings/profile');
    await expect(page.locator('[data-test="profile-account"]')).toBeVisible();
    await expectFitsScreen(page, 'Profile');
    await page.locator('[data-test="profile-api-make"]').click();
    await expect(page.locator('[data-test="profile-api-key"]')).toBeVisible();
    await expectFitsScreen(page, 'Profile with a key');
    await expectInsideScreen(page.locator('[data-test="profile-signout-all"]'), 'Sign out everywhere');
    await expectInsideScreen(page.locator('[data-test="save-button"]'), 'Save');
    expectNoBrowserErrors(page);
  });
});
