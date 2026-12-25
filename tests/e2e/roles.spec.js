// Accounts and roles: an invited account registers as an uploader, the admin makes it a viewer
// in Settings > Users & Roles, and the viewer can look but not change anything.
const { test, expect, expectNoBrowserErrors, preparePage, toasts, modal, api, createModel, BASE_URL } = require('./support/test');

const VIEWER = { username: 'e2e-viewer', email: 'viewer@example.test', password: 'ViewerPass456' };

test('an invited account made a viewer can look at models but not change them', async ({ page, browser, playwright }) => {
  // The admin adds a model and a collection, and invites the new account.
  await page.goto('/#/dashboard');
  const modelId = await createModel(page, { name: 'E2E Viewer Can See', files: ['cube.stl'], variant: 'viewer' });
  const collection = await api(page, 'POST', '/api/projects', { name: 'E2E Viewer Collection', description: '', visibility: 'public' });
  expect(collection.status).toBeLessThan(300);
  const invite = await api(page, 'POST', '/api/auth/invite', { email: VIEWER.email });
  expect(invite.status).toBe(200);
  expect(invite.body.token).toBeTruthy();

  // The invited person registers with the invite link, in a browser of their own. A new
  // context gets the admin's login from the config unless it's given an empty one (#115).
  const guestContext = await browser.newContext({ baseURL: BASE_URL, acceptDownloads: true, storageState: { cookies: [], origins: [] } });
  const guest = await preparePage(await guestContext.newPage());
  // Nobody is logged in there yet.
  expect((await api(guest, 'GET', '/api/auth/me')).status).toBe(401);
  await guest.goto(`/#/register?token=${invite.body.token}`);
  const dialog = modal(guest);
  await expect(dialog.locator('#modal-title')).toHaveText('Register');
  await dialog.locator('input[name="username"]').fill(VIEWER.username);
  await dialog.locator('input[name="email"]').fill(VIEWER.email);
  await dialog.locator('input[name="password"]').fill(VIEWER.password);
  await dialog.getByRole('button', { name: 'Register' }).click();
  await expect(toasts(guest)).toContainText('Registration successful');

  // The admin makes the new account a viewer.
  await page.goto('/#/settings?tab=users');
  const row = page.locator('#settings-content .user-item').filter({ has: page.locator('.user-name', { hasText: new RegExp(`^${VIEWER.username}$`) }) });
  await expect(row).toHaveCount(1);
  // A new account starts as an Uploader, not shown as an Admin (issue #70).
  await expect(row.locator('select')).toHaveValue('uploader');
  const users = await api(page, 'GET', '/api/users');
  expect(users.body.find(u => u.username === VIEWER.username).role).toBe('uploader');
  await row.locator('select').selectOption('viewer');
  await expect(toasts(page)).toContainText(`${VIEWER.username} is now a Viewer`);

  // The viewer logs in.
  await expect(dialog.locator('#modal-title')).toHaveText('Login');
  await dialog.locator('input[name="username"]').fill(VIEWER.username);
  await dialog.locator('input[name="password"]').fill(VIEWER.password);
  await dialog.getByRole('button', { name: 'Login' }).click();
  await expect(toasts(guest)).toContainText(`Welcome back, ${VIEWER.username}`);
  // Logging in on the invite link goes to the dashboard, not back to Register (issue #88).
  await expect(guest.locator('#modal-overlay')).not.toHaveClass(/active/);
  await expect(guest).toHaveURL(/#\/$/);
  await expect(guest.locator('#sidebar-user-role')).toHaveText('Viewer');
  await expect(guest.locator('#nav-settings')).toBeHidden();

  // Models: the card is there, without the select box or the collection button.
  await guest.goto('/#/models');
  const card = guest.locator(`#models-grid .model-card[data-model-id="${modelId}"]`);
  await expect(card).toBeVisible();
  await expect(card.locator('.model-card-checkbox')).toHaveCount(0);
  await expect(card.locator('button[title="Add to collection"]')).toHaveCount(0);

  // The model page opens, with the 3D viewer, and no Edit or Delete buttons.
  await guest.goto(`/#/models/${modelId}`);
  await expect(guest.locator('.detail-title')).toHaveText('E2E Viewer Can See');
  await expect(guest.locator(`#stl-viewer-${modelId} canvas`)).toBeVisible({ timeout: 20000 });
  await expect(guest.locator('.detail-actions').getByRole('button', { name: 'Edit' })).toHaveCount(0);
  await expect(guest.locator('.detail-actions').getByRole('button', { name: 'Delete' })).toHaveCount(0);

  // Collections: can see them, can't make one.
  await guest.goto('/#/collections');
  await expect(guest.locator('#collections-grid .collection-card', { hasText: 'E2E Viewer Collection' })).toBeVisible();
  await expect(guest.getByRole('button', { name: '+ New Collection' })).toHaveCount(0);

  // Folders view: no New Category, select boxes or dragging, which only admins can use (issue #81).
  await guest.goto('/#/models');
  await guest.locator('#view-mode-folders').click();
  await expect(guest.locator('#browse-content .model-card[data-path]').first()).toBeVisible();
  await expect(guest.locator('#browse-header').getByRole('button', { name: '+ New Category' })).toHaveCount(0);
  await expect(guest.locator('#browse-content .model-card-checkbox')).toHaveCount(0);
  await expect(guest.locator('#browse-content [draggable="true"]')).toHaveCount(0);
  await guest.locator('#view-mode-grid').click();

  // The page knows what each account may do: a viewer may only add its own printers, the admin may do everything.
  expect(await guest.evaluate(() => App.currentUser.permissions)).toEqual(['addOwnPrinters']);
  expect(await guest.evaluate(() => UI.can('upload'))).toBe(false);
  expect(await page.evaluate(() => ['upload', 'manageSettings', 'manageUsers', 'deleteAnyModel'].every(p => UI.can(p)))).toBe(true);

  // Settings is for admins only.
  await guest.goto('/#/settings');
  await expect(toasts(guest)).toContainText('Admin access required');

  // A viewer can make an API key for the MCP server (#114); it only reads.
  await guest.goto('/#/profile');
  await guest.locator('.tab-btn[data-tab="api"]').click();
  await guest.getByRole('button', { name: 'Generate New API Key' }).click();
  await expect(toasts(guest)).toContainText('API Key generated successfully');
  const viewerKey = (await guest.locator('#api-key-result').textContent()).trim();
  expect(viewerKey.length).toBeGreaterThan(20);
  const keyOnly = await playwright.request.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { Authorization: `Bearer ${viewerKey}` } });
  try {
    expect((await keyOnly.get('/api/auth/me')).status()).toBe(200);
    expect((await keyOnly.post('/api/models', { data: { name: 'Viewer key model' } })).status()).toBe(403);
  } finally {
    await keyOnly.dispose();
  }

  // And the server turns away changes, whatever the page shows.
  expect((await api(guest, 'POST', '/api/projects', { name: 'Not allowed' })).status).toBe(403);
  expect((await api(guest, 'PUT', `/api/models/${modelId}`, { name: 'Renamed' })).status).toBe(403);
  expect((await api(guest, 'DELETE', `/api/models/${modelId}`)).status).toBe(403);
  expect((await api(page, 'GET', `/api/models/${modelId}`)).body.name).toBe('E2E Viewer Can See');

  expectNoBrowserErrors(page);
  expectNoBrowserErrors(guest);
  await guestContext.close();
});

// Users & Roles shows each change at once (issue #74): a deleted account leaves the
// list, and a role change the server turns down puts the dropdown back.
test('deleting a user or a refused role change updates the Users & Roles list', async ({ page }) => {
  const account = { username: 'e2e-delete-me', email: 'delete-me@example.test', password: 'DeleteMe789' };
  await page.goto('/#/dashboard');
  const invite = await api(page, 'POST', '/api/auth/invite', { email: account.email });
  expect(invite.status).toBe(200);
  const registered = await api(page, 'POST', '/api/auth/register', { ...account, invite_token: invite.body.token });
  expect(registered.status).toBe(201);

  await page.goto('/#/settings?tab=users');
  const row = page.locator('#settings-content .user-item').filter({ has: page.locator('.user-name', { hasText: new RegExp(`^${account.username}$`) }) });
  await expect(row).toHaveCount(1);
  await expect(row.locator('select')).toHaveValue('uploader');

  // The server refuses the change: the dropdown shows the role the account still has.
  await page.route(`**/api/users/${registered.body.id}/role`, route => route.fulfill({ status: 403, json: { error: 'Role change refused' } }));
  await row.locator('select').selectOption('viewer');
  await expect(toasts(page)).toContainText('Role change refused');
  await expect(row.locator('select')).toHaveValue('uploader');
  await page.unroute(`**/api/users/${registered.body.id}/role`);

  // Deleting the account takes its row away, and Settings stays on this tab.
  page.once('dialog', d => d.accept());
  await row.getByRole('button', { name: 'Delete' }).click();
  await expect(toasts(page)).toContainText(`Account "${account.username}" deleted`);
  await expect(row).toHaveCount(0);
  await expect(page.locator('.settings-nav-btn.active')).toHaveAttribute('data-tab', 'users');
  const users = await api(page, 'GET', '/api/users');
  expect(users.body.some(u => u.username === account.username)).toBe(false);
  expectNoBrowserErrors(page);
});
