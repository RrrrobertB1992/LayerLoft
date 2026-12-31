// The new front end's Settings, Library (issue #67): the site's Categories, Tags and
// Materials, with everything today's tabs have (taxonomy.spec.js checks those): the
// count, the Add box and Enter, a category's color picker, Edit and Delete with what
// they do, a name already taken, the built-in materials, the Find box, the default
// material for new prints, and what someone who may not change them sees. Checked on
// a computer and on a phone (a Galaxy S26, 360 x 780).
const { test, expect, expectNoBrowserErrors, api } = require('./support/test');
const { PHONE, expectFitsScreen, expectInsideScreen } = require('./support/phone');

const notice = page => page.locator('[data-test="notice"]');
const rowOf = (page, name) => page.locator(`[data-test="taxonomy-list"] [data-name="${name}"]`);
const dialog = page => page.locator('.v-overlay--active .v-card');
/** A refused request (a name that is taken) is logged by the browser; the test checks the message instead. */
const dropConflicts = page => page.browserErrors.splice(0, page.browserErrors.length, ...page.browserErrors.filter(e => !/status of 409/.test(e)));

async function idOf(page, kind, name) {
  const { body } = await api(page, 'GET', `/api/${kind}`);
  const item = body.find(i => i.name === name);
  return item ? item.id : null;
}

test.describe('on a computer', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('Categories: add with a color, Enter, a taken name, rename and recolor, and delete, with the menu following', async ({ page }) => {
    await page.goto('/next/#/settings');
    // Library is the first group of the site's settings, and opens beside the list.
    const server = page.locator('[data-test="settings-server"]');
    for (const name of ['Categories', 'Tags', 'Materials']) await expect(server.getByRole('link', { name, exact: true })).toHaveAttribute('href', `#/settings/${name.toLowerCase()}`);
    await server.getByRole('link', { name: 'Categories', exact: true }).click();
    await expect(page).toHaveURL(/#\/settings\/categories$/);
    await expect(page).toHaveTitle('Categories · LayerLoft');
    await expect(page.getByRole('heading', { name: 'Categories', exact: true })).toBeVisible();

    const made = [];
    try {
      const count = Number(await page.locator('[data-test="taxonomy-count"]').innerText());
      // The color button opens the picker under the Add box.
      const colorBtn = page.locator('[data-test="taxonomy-add-color"]');
      await expect(colorBtn).toHaveAttribute('aria-expanded', 'false');
      await colorBtn.click();
      const panel = page.locator('[data-test="taxonomy-add-color-panel"]');
      await expect(panel).toBeVisible();
      await panel.getByRole('radio', { name: 'Teal' }).click();
      await expect(colorBtn.locator('.category-dot')).toHaveCSS('background-color', 'rgb(20, 184, 166)');
      // Enter adds, keeps the color, closes the picker and keeps the cursor in the box.
      const name = page.locator('[data-test="taxonomy-add-name"] input');
      await name.fill('E2E Next Teal Cat');
      await name.press('Enter');
      await expect(notice(page)).toContainText('Category "E2E Next Teal Cat" added');
      await expect(panel).toBeHidden();
      await expect(name).toHaveValue('');
      await expect(name).toBeFocused();
      await expect(page.locator('[data-test="taxonomy-count"]')).toHaveText(String(count + 1));
      const id = await idOf(page, 'categories', 'E2E Next Teal Cat');
      made.push(id);
      expect((await api(page, 'GET', '/api/categories')).body.find(c => c.id === id).color).toBe('#14b8a6');
      await expect(rowOf(page, 'E2E Next Teal Cat').locator('[data-test="taxonomy-dot"]')).toHaveCSS('background-color', 'rgb(20, 184, 166)');
      await expect(rowOf(page, 'E2E Next Teal Cat')).toContainText('No models');
      // The menu lists it at once.
      await expect(page.locator(`[data-test="nav-category-${id}"]`)).toContainText('E2E Next Teal Cat');

      // An empty name and a name that is taken (in other capitals) are refused, with a reason.
      await page.locator('[data-test="taxonomy-add"]').click();
      await expect(page.locator('[data-test="taxonomy-add-name"]')).toContainText('Type a name for the new category.');
      await name.fill('e2e next teal cat');
      await page.locator('[data-test="taxonomy-add"]').click();
      await expect(page.locator('[data-test="taxonomy-add-name"]')).toContainText('There is already a category called "e2e next teal cat".');
      await name.fill('');

      // Edit renames and recolors; the note says the models keep it.
      const model = await api(page, 'POST', '/api/models', { name: 'E2E Next Cat Model', category_id: id });
      expect(model.status).toBe(201);
      try {
        await page.reload();
        await expect(rowOf(page, 'E2E Next Teal Cat')).toContainText('1 model');
        await rowOf(page, 'E2E Next Teal Cat').locator('[data-test="taxonomy-edit"]').click();
        const edit = dialog(page);
        await expect(edit).toContainText('The 1 model with this category keep it, under the new name.');
        await expect(edit.locator('[data-test="color-name"]')).toHaveText('Teal');
        await edit.locator('[data-test="taxonomy-edit-name"] input').fill('E2E Next Renamed Cat');
        await edit.getByRole('radio', { name: 'Pink' }).click();
        await edit.locator('[data-test="taxonomy-save"]').click();
        await expect(notice(page)).toContainText('Category saved');
        await expect(rowOf(page, 'E2E Next Renamed Cat')).toBeVisible();
        const after = (await api(page, 'GET', '/api/categories')).body.find(c => c.id === id);
        expect(after).toMatchObject({ name: 'E2E Next Renamed Cat', color: '#ec4899' });
        await expect(page.locator(`[data-test="nav-category-${id}"]`)).toContainText('E2E Next Renamed Cat');
        expect((await api(page, 'GET', `/api/models/${model.body.id}`)).body.category_id).toBe(id);

        // Delete says what happens to the model, which stays.
        await rowOf(page, 'E2E Next Renamed Cat').locator('[data-test="taxonomy-delete"]').click();
        await expect(dialog(page)).toContainText('1 model loses this category and goes back to no category. The models stay.');
        await dialog(page).locator('[data-test="taxonomy-delete-confirm"]').click();
        await expect(notice(page)).toContainText('Category "E2E Next Renamed Cat" deleted');
        await expect(rowOf(page, 'E2E Next Renamed Cat')).toHaveCount(0);
        await expect(page.locator(`[data-test="nav-category-${id}"]`)).toHaveCount(0);
        made.pop();
        const kept = await api(page, 'GET', `/api/models/${model.body.id}`);
        expect(kept.status).toBe(200);
        expect(kept.body.category_id).toBeNull();
      } finally {
        await api(page, 'DELETE', `/api/models/${model.body.id}?deleteDisk=true`);
      }
      dropConflicts(page);
      expectNoBrowserErrors(page);
    } finally {
      for (const id of made) await api(page, 'DELETE', `/api/categories/${id}`);
    }
  });

  test('the color picker: presets with a check, the keyboard, Custom color with the sliders and a hex box', async ({ page }) => {
    await page.goto('/next/#/settings');
    await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
    const made = await api(page, 'POST', '/api/categories', { name: 'E2E Next Picker Cat', color: '#eab308' });
    expect(made.status).toBe(201);
    try {
      await page.goto('/next/#/settings/categories');
      await expect(page).toHaveTitle('Categories · LayerLoft');
      await rowOf(page, 'E2E Next Picker Cat').locator('[data-test="taxonomy-edit"]').click();
      const picker = dialog(page).locator('[data-test="color-picker"]');
      await expect(picker.locator('[data-test="color-name"]')).toHaveText('Yellow');
      await expect(picker.locator('[data-test="color-hex"]')).toHaveText('#EAB308');
      await expect(picker.getByRole('radio')).toHaveCount(18);
      const yellow = picker.getByRole('radio', { name: 'Yellow' });
      await expect(yellow).toHaveAttribute('aria-checked', 'true');
      // The check is dark on a light color and light on a dark one.
      await expect(yellow).toHaveCSS('color', 'rgb(11, 15, 25)');
      await picker.getByRole('radio', { name: 'Slate' }).click();
      await expect(picker.getByRole('radio', { name: 'Slate' })).toHaveCSS('color', 'rgb(255, 255, 255)');
      await expect(yellow).toHaveAttribute('aria-checked', 'false');

      // Arrow keys move along the presets and choose; only the chosen one is in the Tab order.
      await picker.getByRole('radio', { name: 'Slate' }).focus();
      await page.keyboard.press('ArrowLeft');
      await expect(picker.getByRole('radio', { name: 'Stone' })).toBeFocused();
      await expect(picker.locator('[data-test="color-hex"]')).toHaveText('#78716C');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowRight');
      await expect(picker.getByRole('radio', { name: 'Red' })).toBeFocused();
      await expect(picker.locator('[role="radio"][tabindex="0"]')).toHaveCount(1);

      // Custom color shows the sliders and the hex box in place of the presets.
      const custom = picker.locator('[data-test="color-custom"]');
      await expect(custom).toHaveText('Custom color');
      await expect(custom).toHaveAttribute('aria-expanded', 'false');
      await custom.click();
      await expect(custom).toHaveText('Preset colors');
      await expect(picker.locator('[data-test="color-swatches"]')).toBeHidden();
      await expect(picker.getByLabel('Hue')).toBeFocused();
      await expect(picker.getByLabel('Hue')).toHaveValue('0');
      await expect(picker.getByLabel('Saturation')).toHaveValue('84');
      await expect(picker.getByLabel('Lightness')).toHaveValue('60');
      const hex = picker.locator('[data-test="color-hex-input"] input');
      await expect(hex).toHaveValue('#ef4444');
      await hex.fill('#123abc');
      await expect(picker.locator('[data-test="color-name"]')).toHaveText('Custom color');
      await expect(picker.locator('[data-test="color-hex"]')).toHaveText('#123ABC');
      await expect(picker.locator('[data-test="color-preview"]')).toHaveCSS('background-color', 'rgb(18, 58, 188)');
      await expect(picker.locator('[role="radio"][aria-checked="true"]')).toHaveCount(0);
      // A wrong code is marked and changes nothing; leaving the box puts the color back.
      await hex.fill('#12');
      await expect(picker.locator('[data-test="color-hex-input"]')).toContainText('Type a code like #8b5cf6');
      await expect(picker.locator('[data-test="color-hex"]')).toHaveText('#123ABC');
      await hex.blur();
      await expect(hex).toHaveValue('#123abc');
      // The Lightness slider changes the color, and the hex box follows.
      await picker.getByLabel('Lightness').focus();
      await page.keyboard.press('End');
      await expect(picker.locator('[data-test="color-hex"]')).toHaveText('#FFFFFF');
      await expect(hex).toHaveValue('#ffffff');
      await hex.fill('3b82f6');
      await expect(picker.locator('[data-test="color-name"]')).toHaveText('Blue');
      // Preset colors brings the presets back, the matching one checked and focused.
      await custom.click();
      await expect(picker.getByRole('radio', { name: 'Blue' })).toHaveAttribute('aria-checked', 'true');
      await expect(picker.getByRole('radio', { name: 'Blue' })).toBeFocused();
      await dialog(page).locator('[data-test="taxonomy-save"]').click();
      await expect(notice(page)).toContainText('Category saved');
      expect((await api(page, 'GET', '/api/categories')).body.find(c => c.id === made.body.id).color).toBe('#3b82f6');

      // A color that isn't a preset opens with Custom color shown.
      expect((await api(page, 'PUT', `/api/categories/${made.body.id}`, { color: '#a1b2c3' })).status).toBe(200);
      await page.reload();
      await rowOf(page, 'E2E Next Picker Cat').locator('[data-test="taxonomy-edit"]').click();
      await expect(dialog(page).locator('[data-test="color-custom"]')).toHaveAttribute('aria-expanded', 'true');
      await expect(dialog(page).locator('[data-test="color-swatches"]')).toBeHidden();
      await expect(dialog(page).locator('[data-test="color-hex-input"] input')).toHaveValue('#a1b2c3');
      expectNoBrowserErrors(page);
    } finally {
      await api(page, 'DELETE', `/api/categories/${made.body.id}`);
    }
  });

  test('Tags: add, rename, a taken name refused, delete, and a Find box on a long list', async ({ page }) => {
    const names = Array.from({ length: 9 }, (_, i) => `e2e-next-findtag-${i}`);
    const ids = [];
    await page.goto('/next/#/settings');
    try {
      for (const name of names) ids.push((await api(page, 'POST', '/api/tags', { name })).body.id);
      await page.goto('/next/#/settings/tags');
      await expect(page.getByRole('heading', { name: 'Tags', exact: true })).toBeVisible();
      const name = page.locator('[data-test="taxonomy-add-name"] input');
      await name.fill('e2e-next-newtag');
      await name.press('Enter');
      await expect(notice(page)).toContainText('Tag "e2e-next-newtag" added');
      ids.push(await idOf(page, 'tags', 'e2e-next-newtag'));

      // The Find box narrows the long list.
      const find = page.locator('[data-test="taxonomy-find"] input');
      await find.fill('findtag-3');
      await expect(page.locator('[data-test="taxonomy-list"] [data-name]')).toHaveCount(1);
      await find.fill('no such tag at all');
      await expect(page.getByText('No match.')).toBeVisible();
      await find.fill('e2e-next-newtag');

      // Rename, and a name that is taken is refused.
      await rowOf(page, 'e2e-next-newtag').locator('[data-test="taxonomy-edit"]').click();
      await expect(dialog(page)).toContainText('Automatic sorting rules that name the old name keep using it');
      await dialog(page).locator('[data-test="taxonomy-edit-name"] input').fill('e2e-next-findtag-1');
      await dialog(page).locator('[data-test="taxonomy-save"]').click();
      await expect(dialog(page).locator('[data-test="taxonomy-edit-error"]')).toContainText('There is already a tag called "e2e-next-findtag-1".');
      await dialog(page).locator('[data-test="taxonomy-edit-name"] input').fill('e2e-next-renamedtag');
      await dialog(page).locator('[data-test="taxonomy-save"]').click();
      await expect(notice(page)).toContainText('Tag saved');
      await find.fill('e2e-next-renamedtag');
      await expect(rowOf(page, 'e2e-next-renamedtag')).toBeVisible();

      await rowOf(page, 'e2e-next-renamedtag').locator('[data-test="taxonomy-delete"]').click();
      await expect(dialog(page)).toContainText('No model uses it.');
      await dialog(page).locator('[data-test="taxonomy-delete-confirm"]').click();
      await expect(notice(page)).toContainText('Tag "e2e-next-renamedtag" deleted');
      expect(await idOf(page, 'tags', 'e2e-next-renamedtag')).toBeNull();
      dropConflicts(page);
      expectNoBrowserErrors(page);
    } finally {
      for (const id of ids) if (id) await api(page, 'DELETE', `/api/tags/${id}`);
    }
  });

  test('Materials: the built-in ones stay as they are, added ones change, and the default material for new prints', async ({ page }) => {
    await page.goto('/next/#/settings/materials');
    await expect(page.getByRole('heading', { name: 'Materials', exact: true })).toBeVisible();
    // The ones that come with LayerLoft have no Edit or Delete.
    const pla = rowOf(page, 'PLA');
    await expect(pla).toContainText('Built in');
    await expect(pla.locator('[data-test="taxonomy-edit"]')).toHaveCount(0);
    let id = null;
    try {
      const name = page.locator('[data-test="taxonomy-add-name"] input');
      await name.fill('E2E Next Material');
      await page.locator('[data-test="taxonomy-add"]').click();
      await expect(notice(page)).toContainText('Material "E2E Next Material" added');
      id = await idOf(page, 'materials', 'E2E Next Material');
      await expect(rowOf(page, 'E2E Next Material')).toContainText('Not used yet');

      // The default material for new prints is kept in this browser, as today's.
      const select = page.locator('[data-test="taxonomy-default-material"]');
      await expect(select).toContainText('PLA');
      await select.click();
      await page.locator('.v-overlay--active .v-list-item').filter({ hasText: 'E2E Next Material' }).first().click();
      await expect(notice(page)).toContainText('New prints start with E2E Next Material');
      expect(await page.evaluate(() => localStorage.getItem('gv_default_material'))).toBe(String(id));

      await rowOf(page, 'E2E Next Material').locator('[data-test="taxonomy-edit"]').click();
      await dialog(page).locator('[data-test="taxonomy-edit-name"] input').fill('E2E Next Material 2');
      await dialog(page).locator('[data-test="taxonomy-save"]').click();
      await expect(notice(page)).toContainText('Material saved');
      await rowOf(page, 'E2E Next Material 2').locator('[data-test="taxonomy-delete"]').click();
      await expect(dialog(page)).toContainText('No logged print uses it.');
      await dialog(page).locator('[data-test="taxonomy-delete-confirm"]').click();
      await expect(notice(page)).toContainText('Material "E2E Next Material 2" deleted');
      id = null;
      expectNoBrowserErrors(page);
    } finally {
      await page.evaluate(() => localStorage.removeItem('gv_default_material'));
      if (id) await api(page, 'DELETE', `/api/materials/${id}`);
    }
  });

  test('someone who may not change them sees the lists without Add, Edit or Delete', async ({ page }) => {
    // The account looks like one whose role can't manage categories, tags and materials.
    await page.route('**/api/auth/me', async route => {
      const res = await route.fetch();
      const me = await res.json();
      await route.fulfill({ response: res, json: { ...me, role: 'viewer', permissions: (me.permissions || []).filter(p => p !== 'manageTaxonomy') } });
    });
    await page.goto('/next/#/settings/tags');
    await expect(page.locator('[data-test="taxonomy-tags"]')).toBeVisible();
    await expect(page.locator('[data-test="taxonomy-add-name"]')).toHaveCount(0);
    await expect(page.locator('[data-test="taxonomy-edit"]')).toHaveCount(0);
    await expect(page.locator('[data-test="taxonomy-delete"]')).toHaveCount(0);
    expectNoBrowserErrors(page);
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

  test('Categories, Tags and Materials fit the screen, and so does the color picker', async ({ page }) => {
    await page.goto('/next/#/settings');
    const made = await api(page, 'POST', '/api/categories', { name: 'E2E Next Phone Category With A Long Name', color: '#3b82f6' });
    try {
      for (const [hash, heading] of [['categories', 'Categories'], ['tags', 'Tags'], ['materials', 'Materials']]) {
        await page.goto(`/next/#/settings/${hash}`);
        await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
        await expect(page.locator('[data-test="page-loading"]')).toHaveCount(0);
        await expectFitsScreen(page, heading);
      }
      await page.goto('/next/#/settings/categories');
      await page.locator('[data-test="taxonomy-add-color"]').tap();
      const panel = page.locator('[data-test="taxonomy-add-color-panel"]');
      await expect(panel).toBeVisible();
      await expectInsideScreen(panel, 'The color picker');
      await expectFitsScreen(page, 'The color picker');
      // Edit and Delete are on each row and on the screen.
      const row = rowOf(page, 'E2E Next Phone Category With A Long Name');
      await expectInsideScreen(row.locator('[data-test="taxonomy-delete"]'), 'Delete');
      await row.locator('[data-test="taxonomy-edit"]').tap();
      await expect(dialog(page).locator('[data-test="color-picker"]')).toBeVisible();
      await expectFitsScreen(page, 'Edit category');
      expectNoBrowserErrors(page);
    } finally {
      await api(page, 'DELETE', `/api/categories/${made.body.id}`);
    }
  });
});
