// The new front end's Log in, Register, Forgot password and Choose a new password
// pages (issue #67), with everything today's windows have: single sign-on when it is
// on, Register when anyone may (or by invite), Forgot password, and a private
// LayerLoft that shows a guest only Log in. Each runs in a browser of its own with
// nobody logged in, so the admin login every other test shares stays as it is. The
// server's reset emails can't be read here, so those answers are given by the test;
// a real invite is used for Register. Checked on a phone too.
const { test, expect, expectNoBrowserErrors, api, preparePage, ADMIN, BASE_URL } = require('./support/test');
const { PHONE, expectFitsScreen, expectInsideScreen } = require('./support/phone');

const dropStatus = (page, code) => page.browserErrors.splice(0, page.browserErrors.length, ...page.browserErrors.filter(e => !new RegExp(`status of ${code}`).test(e)));
async function guestPage(browser, options = {}) {
  const context = await browser.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] }, ...options });
  return { context, guest: await preparePage(await context.newPage()) };
}
/** The query of the page the new front end shows (after its #). */
// Everything after the first ? of the hash: a next page can have its own ?.
const hashQuery = page => {
  const hash = new URL(page.url()).hash;
  const at = hash.indexOf('?');
  return Object.fromEntries(new URLSearchParams(at < 0 ? '' : hash.slice(at + 1)));
};
async function setSystem(page, values) {
  await page.goto('/next/#/settings');
  expect((await api(page, 'POST', '/api/settings/system', values)).status).toBe(200);
}

test.describe('on a computer', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('Log in: a wrong password, the password shown, then the page asked for; logged in already shows Continue', async ({ browser }) => {
    const { context, guest } = await guestPage(browser);
    try {
      await guest.goto('/next/#/dashboard');
      // The menu's account says Log in and opens it, back to this page afterwards.
      await guest.locator('[data-test="nav-user"]').click();
      await expect(guest).toHaveURL(/#\/login\?/);
      expect(hashQuery(guest)).toEqual({ next: '/dashboard' });
      await expect(guest.getByRole('heading', { name: 'Log in', exact: true })).toBeVisible();
      await expect(guest.locator('[data-test="app-drawer"]')).toHaveCount(0);
      await expect(guest.locator('[data-test="login-register"]')).toHaveCount(0);
      await expect(guest.locator('[data-test="login-sso"]')).toHaveCount(0);

      await guest.locator('[data-test="login-submit"]').click();
      await expect(guest.locator('[data-test="login-error"]')).toContainText('Enter your user name or email and your password.');
      await guest.locator('[data-test="login-username"] input').fill(ADMIN.username);
      await guest.locator('[data-test="login-password"] input').fill('NotThePassword1');
      await expect(guest.locator('[data-test="login-password"] input')).toHaveAttribute('type', 'password');
      await guest.locator('[data-test="login-show"]').click();
      await expect(guest.locator('[data-test="login-password"] input')).toHaveAttribute('type', 'text');
      await guest.locator('[data-test="login-submit"]').click();
      await expect(guest.locator('[data-test="login-error"]')).toContainText('That user name or password isn\'t right.');
      dropStatus(guest, 401);

      // The email works as well as the user name.
      await guest.locator('[data-test="login-username"] input').fill(ADMIN.email);
      await guest.locator('[data-test="login-password"] input').fill(ADMIN.password);
      await guest.locator('[data-test="login-password"] input').press('Enter');
      await expect(guest).toHaveURL(/#\/dashboard$/);
      await expect(guest.locator('[data-test="notice"]')).toContainText(`Welcome back, ${ADMIN.username}`);
      await expect(guest.locator('[data-test="nav-user"]')).toContainText(ADMIN.username);

      await guest.goto('/next/#/login?next=/models');
      await expect(guest.locator('[data-test="login-already"]')).toContainText(ADMIN.username);
      await guest.locator('[data-test="login-continue"]').click();
      await expect(guest).toHaveURL(/#\/models$/);

      // ?next= opens only a page of LayerLoft.
      await guest.goto('/next/#/login?next=//example.com/');
      await guest.locator('[data-test="login-continue"]').click();
      await expect(guest).toHaveURL(new RegExp(`^${BASE_URL}/next/#/`));
      expectNoBrowserErrors(guest);
    } finally {
      await context.close();
    }
  });

  test('Register by invite, then log in with the new account; without an invite it says how to get one', async ({ page, browser }) => {
    const account = { username: 'e2e-next-register', email: 'next-register@example.test', password: 'Register123' };
    await page.goto('/next/#/settings');
    const invite = await api(page, 'POST', '/api/auth/invite', { email: account.email });
    expect(invite.status).toBe(200);
    const { context, guest } = await guestPage(browser);
    let id = null;
    try {
      await guest.goto('/next/#/register');
      await expect(guest.locator('[data-test="register-closed"]')).toContainText('Accounts here are made by invite');

      await guest.goto(`/next/#/register?token=${invite.body.token}`);
      await expect(guest.locator('[data-test="auth-card"]')).toContainText('You were invited');
      // The user name box takes the focus as the form opens; wait for it so typing lands where it should.
      await expect(guest.locator('[data-test="register-username"] input')).toBeFocused();
      await guest.locator('[data-test="register-username"] input').fill(account.username);
      await guest.locator('[data-test="register-email"] input').fill('not an email');
      await guest.locator('[data-test="register-submit"]').click();
      await expect(guest.locator('[data-test="register-error"]')).toContainText('Enter an email address');
      await guest.locator('[data-test="register-email"] input').fill(account.email);
      await guest.locator('[data-test="register-password"] input').fill('simple');
      await guest.locator('[data-test="register-submit"]').click();
      await expect(guest.locator('[data-test="register-error"]')).toContainText('too simple');
      await guest.locator('[data-test="register-password"] input').fill(account.password);
      await guest.locator('[data-test="register-submit"]').click();

      // Log in opens with the name filled in.
      await expect(guest).toHaveURL(/#\/login\?/);
      await expect(guest.locator('[data-test="auth-card"]')).toContainText('Your account is ready. Log in to start.');
      await expect(guest.locator('[data-test="login-username"] input')).toHaveValue(account.username);
      await guest.locator('[data-test="login-password"] input').fill(account.password);
      await guest.locator('[data-test="login-submit"]').click();
      await expect(guest.locator('[data-test="nav-user"]')).toContainText(account.username);
      id = (await api(guest, 'GET', '/api/auth/me')).body.id;
      expectNoBrowserErrors(guest);
    } finally {
      await context.close();
      if (id) await api(page, 'DELETE', `/api/users/${id}`);
    }
  });

  test('anyone may register: Log in links to Register, which needs no invite', async ({ page, browser }) => {
    await setSystem(page, { open_registration: 'true' });
    const { context, guest } = await guestPage(browser);
    try {
      await guest.goto('/next/#/login');
      await guest.locator('[data-test="login-register"]').click();
      await expect(guest).toHaveURL(/#\/register$/);
      await expect(guest.locator('[data-test="register-form"]')).toBeVisible();
      await expect(guest.locator('[data-test="register-closed"]')).toHaveCount(0);
      await guest.locator('[data-test="register-login"]').click();
      await expect(guest).toHaveURL(/#\/login$/);
      expectNoBrowserErrors(guest);
    } finally {
      await context.close();
      await setSystem(page, { open_registration: 'false' });
    }
  });

  test('single sign-on shows its button when it is on', async ({ browser }) => {
    const { context, guest } = await guestPage(browser);
    try {
      await guest.route('**/api/system/public-config', async route => {
        const res = await route.fetch();
        await route.fulfill({ response: res, json: { ...(await res.json()), oidc_enabled: true, oidc_button_label: 'Sign in with Authentik' } });
      });
      await guest.goto('/next/#/login');
      const sso = guest.locator('[data-test="login-sso"]');
      await expect(sso).toHaveText('Sign in with Authentik');
      await expect(sso).toHaveAttribute('href', '/api/auth/oidc/login');
      expectNoBrowserErrors(guest);
    } finally {
      await context.close();
    }
  });

  test('Forgot password sends the link, and Choose a new password changes it, then Log in says so', async ({ browser }) => {
    const { context, guest } = await guestPage(browser);
    try {
      await guest.route('**/api/auth/forgot-password', route => route.fulfill({ json: { message: 'If that email exists, we sent a reset link' } }));
      let resetAnswer = { status: 400, json: { error: 'Token invalid or expired' } };
      let sent = null;
      await guest.route('**/api/auth/reset-password', route => { sent = route.request().postDataJSON(); return route.fulfill(resetAnswer); });

      await guest.goto('/next/#/login');
      await guest.locator('[data-test="login-username"] input').fill('someone@example.test');
      await guest.locator('[data-test="login-forgot"]').click();
      await expect(guest).toHaveURL(/#\/forgot-password\?/);
      expect(hashQuery(guest)).toEqual({ email: 'someone@example.test' });
      await expect(guest.locator('[data-test="forgot-email"] input')).toHaveValue('someone@example.test');
      await guest.locator('[data-test="forgot-submit"]').click();
      await expect(guest.locator('[data-test="forgot-sent"]')).toContainText('If that email exists, we sent a reset link');

      await guest.goto('/next/#/reset-password');
      await expect(guest.locator('[data-test="reset-no-token"]')).toBeVisible();
      await guest.goto('/next/#/reset-password?token=abc123');
      await guest.locator('[data-test="reset-password"] input').fill('NewPass123');
      await guest.locator('[data-test="reset-confirm"] input').fill('NewPass124');
      await guest.locator('[data-test="reset-submit"]').click();
      await expect(guest.locator('[data-test="reset-error"]')).toContainText('The two passwords are different.');
      await guest.locator('[data-test="reset-confirm"] input').fill('NewPass123');
      await guest.locator('[data-test="reset-submit"]').click();
      await expect(guest.locator('[data-test="reset-error"]')).toContainText('This link is used or too old');
      dropStatus(guest, 400);
      resetAnswer = { status: 200, json: { message: 'Password reset successful' } };
      await guest.locator('[data-test="reset-submit"]').click();
      await expect(guest).toHaveURL(/#\/login\?why=reset$/);
      await expect(guest.locator('[data-test="auth-card"]')).toContainText('Your password was changed. Log in with the new one.');
      expect(sent).toEqual({ token: 'abc123', password: 'NewPass123' });
      expectNoBrowserErrors(guest);
    } finally {
      await context.close();
    }
  });

  test('a private LayerLoft shows a guest only Log in, then the page asked for', async ({ page, browser }) => {
    await setSystem(page, { require_login_to_view: 'true' });
    const { context, guest } = await guestPage(browser);
    try {
      await guest.goto('/next/#/models?sort=name');
      await expect(guest).toHaveURL(/#\/login\?/);
      expect(hashQuery(guest)).toEqual({ next: '/models?sort=name', why: 'private' });
      await expect(guest.locator('[data-test="auth-card"]')).toContainText('This LayerLoft is private. Log in to see it.');
      // The cursor starts in the user name box, and later typing stays where it is typed.
      await expect(guest.locator('[data-test="login-username"] input')).toBeFocused();
      await guest.locator('[data-test="login-username"] input').fill(ADMIN.username);
      await guest.locator('[data-test="login-password"] input').fill(ADMIN.password);
      await expect(guest.locator('[data-test="login-username"] input')).toHaveValue(ADMIN.username);
      await guest.locator('[data-test="login-submit"]').click();
      await expect(guest).toHaveURL(/#\/models\?sort=name$/);
      dropStatus(guest, 401);
      expectNoBrowserErrors(guest);
    } finally {
      await context.close();
      await setSystem(page, { require_login_to_view: 'false' });
    }
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

  test('Log in and Register fit the screen', async ({ browser }) => {
    const { context, guest } = await guestPage(browser, { viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
    try {
      await guest.goto('/next/#/login');
      await expect(guest.locator('[data-test="login-form"]')).toBeVisible();
      await expect(guest.locator('[data-test="tab-Models"]')).toHaveCount(0);
      await expectFitsScreen(guest, 'Log in');
      await expectInsideScreen(guest.locator('[data-test="login-submit"]'), 'Log in');
      await guest.goto('/next/#/forgot-password');
      await expectFitsScreen(guest, 'Forgot password');
      await guest.goto('/next/#/register?token=abc');
      await expect(guest.locator('[data-test="register-form"]')).toBeVisible();
      await expectFitsScreen(guest, 'Register');
      expectNoBrowserErrors(guest);
    } finally {
      await context.close();
    }
  });
});
