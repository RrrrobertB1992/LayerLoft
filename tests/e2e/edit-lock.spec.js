// The edit lock (issue #48): only the account that added a model can change it, and admins
// can change any model. An uploader can't change the category of a model another account
// added, from its model page or with the Folders view's Category button, and can still
// change their own. Admins hand a model to another account with Change Owner, and a model
// whose account was deleted has no owner, so only admins can change it.
const { test, expect, expectNoBrowserErrors, preparePage, toasts, modal, api, createModel, BASE_URL } = require('./support/test');

const UPLOADER = { username: 'e2e-lock-uploader', email: 'lock-uploader@example.test', password: 'LockPass789' };

/** The Folders view's path of a model's folder, read from its card in the model's category folder. */
async function modelFolderPath(page, categoryName, modelName) {
  await page.goto('/#/models');
  await page.locator('#view-mode-folders').click();
  await page.locator('#browse-content .model-card[data-path]').filter({ has: page.locator('.model-card-name', { hasText: categoryName }) }).first().click();
  const folder = page.locator('#browse-content .model-card[data-path]').filter({ has: page.locator('.model-card-name', { hasText: modelName }) });
  await expect(folder).toHaveCount(1);
  const folderPath = await folder.getAttribute('data-path');
  await page.locator('#view-mode-grid').click();
  return folderPath;
}

test('an uploader can only change the models their account added, and admins can change owners', async ({ page, browser }) => {
  // The admin adds a model and a second category, and invites an uploader.
  await page.goto('/#/dashboard');
  const adminModel = await createModel(page, { name: 'E2E Lock Admin Model', files: ['cube.stl'], variant: 'lockadmin' });
  const adminCategory = (await api(page, 'GET', `/api/models/${adminModel}`)).body.category_name;
  expect(adminCategory, 'the model was sorted into a category').toBeTruthy();
  const otherCategory = await api(page, 'POST', '/api/categories', { name: 'E2E Lock Category', color: '#22c55e' });
  expect(otherCategory.status).toBe(201);
  const otherCategoryId = otherCategory.body.id;
  const invite = await api(page, 'POST', '/api/auth/invite', { email: UPLOADER.email });
  expect(invite.status).toBe(200);
  const registered = await page.request.post('/api/auth/register', {
    data: { ...UPLOADER, invite_token: invite.body.token }
  });
  expect(registered.status()).toBe(201);
  const uploaderId = (await registered.json()).id;

  // The uploader logs in, in a browser of their own (one login: LayerLoft allows 5 per 15 minutes).
  const uploaderContext = await browser.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] } });
  const uploader = await preparePage(await uploaderContext.newPage());
  await uploader.goto('/');
  await uploader.locator('#nav-login-wrapper button[title="Login"]').click();
  const loginDialog = modal(uploader);
  await expect(loginDialog.locator('#modal-title')).toHaveText('Login');
  await loginDialog.locator('input[name="username"]').fill(UPLOADER.username);
  await loginDialog.locator('input[name="password"]').fill(UPLOADER.password);
  await loginDialog.getByRole('button', { name: 'Login' }).click();
  await expect(toasts(uploader)).toContainText(`Welcome back, ${UPLOADER.username}`);
  await expect(uploader.locator('#modal-overlay')).not.toHaveClass(/active/);

  // The uploader adds a model of their own.
  const ownModel = await createModel(uploader, { name: 'E2E Lock Uploader Model', files: ['cube.stl'], variant: 'lockuploader' });
  const own = (await api(uploader, 'GET', `/api/models/${ownModel}`)).body;
  expect(own.user_id).toBe(uploaderId);
  const ownCategory = own.category_name;
  expect(ownCategory, 'the model was sorted into a category').toBeTruthy();

  // The admin's model page: no Edit, Delete, New Version, Upload or Change Owner for the uploader.
  await uploader.goto(`/#/models/${adminModel}`);
  await expect(uploader.locator('.detail-title')).toHaveText('E2E Lock Admin Model');
  const actions = uploader.locator('.detail-actions');
  await expect(actions.getByRole('button', { name: 'Edit' })).toHaveCount(0);
  await expect(actions.getByRole('button', { name: 'Delete' })).toHaveCount(0);
  await expect(actions.getByRole('button', { name: 'New Version' })).toHaveCount(0);
  await expect(actions.getByRole('button', { name: 'Change Owner' })).toHaveCount(0);
  await expect(uploader.getByRole('button', { name: 'Upload', exact: true })).toHaveCount(0);

  // Their own model page has Edit, and changing its category there works.
  await uploader.goto(`/#/models/${ownModel}`);
  await expect(uploader.locator('.detail-title')).toHaveText('E2E Lock Uploader Model');
  await expect(uploader.locator('.detail-actions').getByRole('button', { name: 'Change Owner' })).toHaveCount(0);
  await uploader.locator('.detail-actions').getByRole('button', { name: 'Edit' }).click();
  const editDialog = modal(uploader);
  await expect(editDialog.locator('#modal-title')).toHaveText('Edit Model');
  await editDialog.locator('select[name="category_id"]').selectOption(String(otherCategoryId));
  await editDialog.locator('#model-submit-btn').click();
  await expect(toasts(uploader)).toContainText('Model updated');
  expect((await api(uploader, 'GET', `/api/models/${ownModel}`)).body.category_id).toBe(otherCategoryId);

  // The Folders view's Category button: refused for the admin's model, and nothing changes...
  const adminPath = await modelFolderPath(uploader, adminCategory, 'E2E Lock Admin Model');
  const refused = await api(uploader, 'POST', '/api/browse/bulk-category', { paths: [adminPath], category_id: otherCategoryId });
  expect(refused.status).toBe(403);
  // ...also when one of the selected models is the uploader's own: the whole request is refused.
  const ownPath = await modelFolderPath(uploader, 'E2E Lock Category', 'E2E Lock Uploader Model');
  const mixed = await api(uploader, 'POST', '/api/browse/bulk-category', { paths: [ownPath, adminPath], category_id: null });
  expect(mixed.status).toBe(403);
  expect((await api(page, 'GET', `/api/models/${adminModel}`)).body.category_name).toBe(adminCategory);
  expect((await api(page, 'GET', `/api/models/${ownModel}`)).body.category_id).toBe(otherCategoryId);
  // Their own model alone is fine.
  const allowed = await api(uploader, 'POST', '/api/browse/bulk-category', { paths: [ownPath], category_id: null });
  expect(allowed.status).toBe(200);
  expect((await api(uploader, 'GET', `/api/models/${ownModel}`)).body.category_id).toBeNull();

  // The other ways to change the admin's model are refused too.
  const adminFiles = (await api(page, 'GET', `/api/models/${adminModel}`)).body.files;
  expect(adminFiles.length).toBeGreaterThan(0);
  expect((await api(uploader, 'PUT', `/api/models/${adminModel}`, { category_id: otherCategoryId })).status).toBe(403);
  expect((await api(uploader, 'POST', `/api/models/${adminModel}/versions`, { name: 'Not mine v2' })).status).toBe(403);
  expect((await api(uploader, 'PUT', `/api/files/${adminFiles[0].id}/up-axis`, { up_axis: 'y' })).status).toBe(403);
  expect((await api(uploader, 'DELETE', `/api/files/${adminFiles[0].id}`)).status).toBe(403);
  expect((await api(uploader, 'POST', `/api/models/${adminModel}/prints`, { notes: 'not mine' })).status).toBe(403);
  expect((await api(uploader, 'PUT', `/api/models/${adminModel}/owner`, { user_id: uploaderId })).status).toBe(403);
  expect((await api(uploader, 'DELETE', `/api/models/${adminModel}`)).status).toBe(403);
  expect((await api(page, 'GET', `/api/models/${adminModel}`)).status).toBe(200);

  // The admin gives the admin's model to the uploader with Change Owner.
  await page.goto(`/#/models/${adminModel}`);
  await page.locator('.detail-actions').getByRole('button', { name: 'Change Owner' }).click();
  const ownerDialog = modal(page);
  await expect(ownerDialog.locator('#modal-title')).toHaveText('Change Owner');
  await ownerDialog.locator('select[name="user_id"]').selectOption(String(uploaderId));
  await ownerDialog.getByRole('button', { name: 'Change Owner' }).click();
  await expect(toasts(page)).toContainText(`${UPLOADER.username} owns this model now`);
  expect((await api(page, 'GET', `/api/models/${adminModel}`)).body.user_id).toBe(uploaderId);

  // Now the uploader can change it.
  await uploader.goto(`/#/models/${adminModel}`);
  await expect(uploader.locator('.detail-title')).toHaveText('E2E Lock Admin Model');
  await expect(uploader.locator('.detail-actions').getByRole('button', { name: 'Edit' })).toBeVisible();
  expect((await api(uploader, 'POST', '/api/browse/bulk-category', { paths: [adminPath], category_id: otherCategoryId })).status).toBe(200);

  // Saved keys are each account's own (#67). The Owner saves an AI key and makes the
  // uploader an admin; that admin sees no saved key of their own in Settings > AI, and
  // the server shows them nothing, even with their own right password.
  const sharedKey = 'AIza_e2e_FAKE_other_admin_key_0000';
  expect((await api(page, 'PUT', '/api/ai/settings', { providers: { gemini: { api_key: sharedKey } } })).status).toBe(200);
  try {
    expect((await api(page, 'PUT', `/api/users/${uploaderId}/role`, { role: 'admin' })).status).toBe(200);
    // A reload reads the new role from the server, then Settings opens as an admin.
    await uploader.reload();
    await expect(uploader.locator('.detail-title')).toHaveText('E2E Lock Admin Model');
    await uploader.goto('/#/settings?tab=ai');
    await uploader.locator('#ai-gemini-toggle').click();
    const geminiState = uploader.locator('#ai-provider-list .ai-provider-row[data-provider="gemini"]');
    await expect(geminiState).toBeVisible();
    await expect(geminiState).not.toContainText('Saved key:');
    await expect(geminiState.getByRole('button', { name: 'Remove key' })).toHaveCount(0);
    // Asked outside the page, so the expected 404 isn't an error in its console.
    const csrf = await uploader.evaluate(() => localStorage.getItem('pv_csrf_token'));
    const refused = await uploader.request.post('/api/system/secrets/reveal', { headers: csrf ? { 'X-CSRF-Token': csrf } : {}, data: { secret: 'ai:gemini', password: UPLOADER.password } });
    expect(refused.status()).toBe(404);
    expect(await refused.text()).not.toContain(sharedKey);
    expect(await uploader.content()).not.toContain(sharedKey);
  } finally {
    await api(page, 'PUT', `/api/users/${uploaderId}/role`, { role: 'uploader' });
    await api(page, 'PUT', '/api/ai/settings', { providers: { gemini: { remove_key: true } } });
  }

  expectNoBrowserErrors(uploader);
  await uploaderContext.close();

  // The admin deletes the uploader's account: its models have no owner, so only admins can
  // change them, and Change Owner says so and can give them an owner again.
  page.once('dialog', d => d.accept());
  await page.goto('/#/settings?tab=users');
  const row = page.locator('#settings-content .user-item').filter({ has: page.locator('.user-name', { hasText: new RegExp(`^${UPLOADER.username}$`) }) });
  await row.getByRole('button', { name: 'Delete' }).click();
  await expect(toasts(page)).toContainText(`Account "${UPLOADER.username}" deleted`);
  expect((await api(page, 'GET', `/api/models/${ownModel}`)).body.user_id).toBeNull();

  await page.goto(`/#/models/${ownModel}`);
  await expect(page.locator('.detail-title')).toHaveText('E2E Lock Uploader Model');
  await expect(page.locator('.detail-actions').getByRole('button', { name: 'Edit' })).toBeVisible();
  await page.locator('.detail-actions').getByRole('button', { name: 'Change Owner' }).click();
  await expect(ownerDialog).toContainText('It has no owner now, so only admins can change it.');
  const me = (await api(page, 'GET', '/api/auth/me')).body;
  const adminId = (me.user || me).id;
  await ownerDialog.locator('select[name="user_id"]').selectOption(String(adminId));
  await ownerDialog.getByRole('button', { name: 'Change Owner' }).click();
  await expect(toasts(page)).toContainText('owns this model now');
  expect((await api(page, 'GET', `/api/models/${ownModel}`)).body.user_id).toBe(adminId);

  expectNoBrowserErrors(page);
});
