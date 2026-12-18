// Settings > Users & Roles: the accounts in the printer tab's row style, the Owner
// (the first account) first with no role dropdown or Delete, no Delete on your own account, and
// Invite in a pop-up that shows the invite link when no email can go out (the tests
// run without SMTP).
const { test, expect, expectNoBrowserErrors, toasts, modal, api, preparePage, ADMIN, BASE_URL } = require('./support/test');

const userRow = (page, name) => page.locator('#settings-content .user-item').filter({ has: page.locator('.user-name', { hasText: new RegExp(`^${name}$`) }) });

test('the Owner and your own account have no Delete, and every account has a row', async ({ page }) => {
  await page.goto('/#/settings?tab=users');
  const rows = page.locator('#settings-content .user-item');
  await expect(rows.first()).toBeVisible();
  const { body: users } = await api(page, 'GET', '/api/users');
  await expect(rows).toHaveCount(users.length);
  await expect(page.locator('.users-panel .users-count')).toHaveText(String(users.length));

  // The first account comes first, marked Owner and You, with a fixed role.
  const owner = rows.first();
  await expect(owner.locator('.user-name')).toHaveText(ADMIN.username);
  await expect(owner.locator('.user-chip-owner')).toHaveText('Owner');
  await expect(owner.locator('.user-chip-me')).toHaveText('You');
  await expect(owner.locator('select')).toHaveCount(0);
  await expect(owner.getByRole('button', { name: 'Delete' })).toHaveCount(0);
  await expect(owner.locator('.user-role-fixed')).toHaveText('Owner');
  // Nobody else can be made the Owner: the other rows' dropdowns don't offer it.
  await expect(page.locator('#settings-content .user-role-select option[value="owner"]')).toHaveCount(0);
  expect(users.filter(u => u.role === 'owner').map(u => u.username)).toEqual([ADMIN.username]);
  // A short guide says what each role may do.
  await expect(page.locator('.users-roles-guide')).toContainText('Owner:');
  await expect(page.locator('.users-roles-guide')).toContainText('Viewer:');
  expectNoBrowserErrors(page);
});

test('Invite opens a pop-up, and without email set up it gives the link to send', async ({ page, browser }) => {
  const person = { username: 'e2e-invited-user', email: 'invited-user@example.test', password: 'InvitedPass789' };
  await page.goto('/#/settings?tab=users');
  await page.locator('.users-panel .panel-header').getByRole('button', { name: 'Invite' }).click();
  const dialog = modal(page);
  await expect(dialog.locator('#modal-title')).toHaveText('Invite someone');
  await expect(dialog.locator('#invite-email')).toBeFocused();

  // Nothing typed, or not an email address: it says what to do and sends nothing.
  await dialog.getByRole('button', { name: 'Send invite' }).click();
  await expect(toasts(page)).toContainText('Type the email address of the person to invite.');
  await dialog.locator('#invite-email').fill('not an email');
  await dialog.getByRole('button', { name: 'Send invite' }).click();
  await expect(dialog.locator('#invite-email')).toBeVisible();
  await expect(dialog.locator('.invite-result')).toHaveCount(0);

  await dialog.locator('#invite-email').fill(person.email);
  await dialog.getByRole('button', { name: 'Send invite' }).click();
  await expect(dialog.locator('.invite-result-text')).toContainText("Email isn't set up");
  await expect(dialog.locator('.invite-result-text')).toContainText(person.email);
  const link = await dialog.locator('#invite-link').inputValue();
  expect(link).toMatch(/#\/register\?token=[a-f0-9]+$/);
  await dialog.getByRole('button', { name: 'Copy' }).click();
  await expect(toasts(page)).toContainText(/Invite link copied|copy the selected link/);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('#modal-overlay.active')).toHaveCount(0);

  // The link works: the person opens it in a browser of their own and signs up.
  const guestContext = await browser.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] } });
  const guest = await preparePage(await guestContext.newPage());
  await guest.goto(link);
  const guestDialog = modal(guest);
  await expect(guestDialog.locator('#modal-title')).toHaveText('Register');
  await guestDialog.locator('input[name="username"]').fill(person.username);
  await guestDialog.locator('input[name="email"]').fill(person.email);
  await guestDialog.locator('input[name="password"]').fill(person.password);
  await guestDialog.getByRole('button', { name: 'Register' }).click();
  await expect(toasts(guest)).toContainText('Registration successful');
  await guestContext.close();

  // Their account shows up as an Uploader, with a Delete button.
  await page.reload();
  const row = userRow(page, person.username);
  await expect(row.locator('.user-role-select')).toHaveValue('uploader');
  await expect(row.locator('.user-item-email')).toHaveText(person.email);
  await expect(row.getByRole('button', { name: 'Delete' })).toBeVisible();

  // Inviting the same address again, in other capitals, says there is already an account.
  await page.locator('.users-panel .panel-header').getByRole('button', { name: 'Invite' }).click();
  await dialog.locator('#invite-email').fill(person.email.toUpperCase());
  await dialog.getByRole('button', { name: 'Send invite' }).click();
  await expect(toasts(page)).toContainText(`There is already an account with ${person.email.toUpperCase()}.`);
  page.browserErrors.splice(0, page.browserErrors.length, ...page.browserErrors.filter(e => !/status of 400 .*\/api\/auth\/invite/.test(e)));
  expectNoBrowserErrors(page);
});
