// The new front end's Tags page (#227): every tag with how many models have it and a
// few of their names, sorting, the filters for tags on one model or on none, the
// Cloud view, opening a tag's models, and renaming, merging and deleting tags, one at
// a time or picked together. Checked on a computer and on a phone (a Galaxy S26,
// 360 x 780), and for an account that may not change tags.
const { test, expect, expectNoBrowserErrors, api } = require('./support/test');
const { PHONE, expectFitsScreen, expectInsideScreen } = require('./support/phone');

const rowOf = (page, name) => page.locator(`[data-test="tags-list"] [data-test="tags-row"][data-tag="${name}"]`);
const dialog = page => page.locator('.v-overlay--active .v-card');
const notice = page => page.locator('[data-test="notice"]');
const dropConflicts = page => page.browserErrors.splice(0, page.browserErrors.length, ...page.browserErrors.filter(e => !/status of 409/.test(e)));

/** Makes models with these tags (new ones made as needed) and returns their ids. */
async function modelsWith(page, list) {
  const ids = [];
  for (const { name, tags } of list) {
    const res = await api(page, 'POST', '/api/models', { name, tags: tags.map(t => `NEW:${t}`) });
    expect(res.status, `made ${name}`).toBeLessThan(300);
    ids.push(res.body.id);
  }
  return ids;
}
async function tagNamed(page, name) {
  const { body } = await api(page, 'GET', '/api/tags');
  return body.find(t => t.name === name) || null;
}
async function cleanUp(page, modelIds, prefix) {
  for (const id of modelIds) await api(page, 'DELETE', `/api/models/${id}`);
  const { body } = await api(page, 'GET', '/api/tags');
  for (const t of body.filter(t => t.name.startsWith(prefix))) await api(page, 'DELETE', `/api/tags/${t.id}`);
}

test.describe('on a computer', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('lists tags with their counts and models, sorts, filters, shows a cloud and opens a tag', async ({ page }) => {
    await page.goto('/next/#/dashboard');
    const P = 'e2e-tagpage-list';
    const models = await modelsWith(page, [
      { name: 'E2E Tags Page Alpha', tags: [`${P}-big`, `${P}-mid`] },
      { name: 'E2E Tags Page Beta', tags: [`${P}-big`, `${P}-mid`] },
      { name: 'E2E Tags Page Gamma', tags: [`${P}-big`, `${P}-solo`] }
    ]);
    await api(page, 'POST', '/api/tags', { name: `${P}-empty` });
    try {
      // The sidebar has Tags, which opens the page.
      await page.locator('[data-test="nav-link-Tags"]').click();
      await expect(page).toHaveURL(/#\/tags$/);
      await expect(page.getByRole('heading', { name: 'Tags', exact: true })).toBeVisible();
      await expect(page.locator('[data-test="tags-subtitle"]')).toContainText(/\d+ tags? on \d+ models?\. Open a tag to see its models\./);

      await page.locator('[data-test="tags-search"] input').fill(P);
      await expect(page).toHaveURL(new RegExp(`q=${P}`));
      const rows = page.locator('[data-test="tags-list"] [data-test="tags-row"]');
      // Most used first, then A to Z.
      await expect(rows).toHaveCount(4);
      await expect(rows.nth(0)).toHaveAttribute('data-tag', `${P}-big`);
      await expect(rows.nth(1)).toHaveAttribute('data-tag', `${P}-mid`);
      await expect(rowOf(page, `${P}-big`).locator('[data-test="tags-count"]')).toHaveText('3');
      await expect(rowOf(page, `${P}-mid`)).toContainText('E2E Tags Page Beta, E2E Tags Page Alpha');
      await expect(rowOf(page, `${P}-empty`)).toContainText('No models');

      await page.locator('[data-test="tags-sort-name"]').click();
      await expect(page).toHaveURL(/sort=name/);
      await expect(rows.nth(0)).toHaveAttribute('data-tag', `${P}-big`);
      await expect(rows.nth(1)).toHaveAttribute('data-tag', `${P}-empty`);
      await expect(rows.nth(3)).toHaveAttribute('data-tag', `${P}-solo`);

      await page.locator('[data-test="tags-filter-one"]').click();
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toHaveAttribute('data-tag', `${P}-solo`);
      await page.locator('[data-test="tags-filter-none"]').click();
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toHaveAttribute('data-tag', `${P}-empty`);
      // A reload keeps what was picked.
      await page.reload();
      await expect(rows).toHaveCount(1);
      await expect(page.locator('[data-test="tags-search"] input')).toHaveValue(P);
      await page.locator('[data-test="tags-filter-all"]').click();
      await expect(rows).toHaveCount(4);

      await page.locator('[data-test="tags-search"] input').fill(`${P}-nothing-like-this`);
      await expect(page.locator('[data-test="tags-no-match"]')).toBeVisible();
      await page.locator('[data-test="tags-search"] input').fill(P);

      // The cloud: the most used tag is the biggest.
      await page.locator('[data-test="tags-view-cloud"]').click();
      await expect(page).toHaveURL(/view=cloud/);
      const words = page.locator('[data-test="tags-cloud"] [data-test="tags-cloud-word"]');
      await expect(words).toHaveCount(4);
      const sizeOf = name => page.locator(`[data-test="tags-cloud"] [data-tag="${name}"]`).evaluate(el => parseFloat(getComputedStyle(el).fontSize));
      expect(await sizeOf(`${P}-big`)).toBeGreaterThan(await sizeOf(`${P}-solo`));
      expect(await sizeOf(`${P}-solo`)).toBeGreaterThan(await sizeOf(`${P}-empty`));

      // A tag opens its models.
      const big = await tagNamed(page, `${P}-big`);
      await page.locator(`[data-test="tags-cloud"] [data-tag="${P}-big"]`).click();
      await expect(page).toHaveURL(new RegExp(`#/models\\?tag=${big.id}$`));
      await expect(page.locator('[data-test^="model-card-"]').filter({ hasText: 'E2E Tags Page' })).toHaveCount(3);
      await page.goBack();
      await page.locator('[data-test="tags-view-list"]').click();
      await rowOf(page, `${P}-solo`).locator('[data-test="tags-open"]').click();
      await expect(page.locator('[data-test^="model-card-"]').filter({ hasText: 'E2E Tags Page' })).toHaveCount(1);
      expectNoBrowserErrors(page);
    } finally {
      await cleanUp(page, models, P);
    }
  });

  test('renames a tag, merges one into another and picked ones into one, and deletes', async ({ page }) => {
    await page.goto('/next/#/tags');
    const P = 'e2e-tagpage-edit';
    const models = await modelsWith(page, [
      { name: 'E2E Tags Edit One', tags: [`${P}-a`, `${P}-b`] },
      { name: 'E2E Tags Edit Two', tags: [`${P}-b`, `${P}-c`] },
      { name: 'E2E Tags Edit Three', tags: [`${P}-d`] }
    ]);
    await api(page, 'POST', '/api/tags', { name: `${P}-gone-1` });
    await api(page, 'POST', '/api/tags', { name: `${P}-gone-2` });
    try {
      await page.reload();
      await page.locator('[data-test="tags-search"] input').fill(P);
      await expect(rowOf(page, `${P}-a`)).toBeVisible();

      // Rename, and a name that is taken.
      await rowOf(page, `${P}-a`).locator('[data-test="tags-rename"]').click();
      await dialog(page).locator('[data-test="tags-rename-name"] input').fill(`${P}-b`);
      await dialog(page).locator('[data-test="tags-rename-save"]').click();
      await expect(dialog(page).locator('[data-test="tags-rename-error"]')).toContainText(`There is already a tag called "${P}-b".`);
      dropConflicts(page);
      await dialog(page).locator('[data-test="tags-rename-name"] input').fill(`${P}-a2`);
      await dialog(page).locator('[data-test="tags-rename-save"]').click();
      await expect(notice(page)).toContainText('Tag renamed');
      await expect(rowOf(page, `${P}-a2`)).toBeVisible();
      await expect(rowOf(page, `${P}-a`)).toHaveCount(0);

      // Merge one tag into another: d's model gets c, and d is gone.
      await rowOf(page, `${P}-d`).locator('[data-test="tags-merge"]').click();
      await expect(dialog(page)).toContainText('Merge into another tag');
      await dialog(page).locator('[data-test="tags-merge-into"] input').fill(`${P}-c`);
      await page.locator('.v-overlay--active .v-list-item').filter({ hasText: `${P}-c (1)` }).click();
      await dialog(page).locator('[data-test="tags-merge-confirm"]').click();
      await expect(notice(page)).toContainText(`Merged 1 tag into "${P}-c"`);
      await expect(rowOf(page, `${P}-d`)).toHaveCount(0);
      await expect(rowOf(page, `${P}-c`).locator('[data-test="tags-count"]')).toHaveText('2');

      // Pick a2 and b: the bar says how many models have either, then merge into one, renamed.
      await rowOf(page, `${P}-a2`).locator('[data-test="tags-pick"] input').check();
      await rowOf(page, `${P}-b`).locator('[data-test="tags-pick"] input').check();
      await expect(page.locator('[data-test="tags-picked"]')).toContainText('2 tags picked');
      await expect(page.locator('[data-test="tags-together"]')).toHaveText(new RegExp(`are on 2 models together`));
      await page.locator('[data-test="tags-merge-picked"]').click();
      await expect(dialog(page)).toContainText('Merge tags into one');
      await dialog(page).locator('[data-test="tags-merge-name"] input').fill(`${P}-merged`);
      await dialog(page).locator('[data-test="tags-merge-confirm"]').click();
      await expect(notice(page)).toContainText(`Merged 1 tag into "${P}-merged"`);
      await expect(rowOf(page, `${P}-merged`).locator('[data-test="tags-count"]')).toHaveText('2');
      await expect(rowOf(page, `${P}-a2`)).toHaveCount(0);
      await expect(rowOf(page, `${P}-b`)).toHaveCount(0);
      await expect(page.locator('[data-test="tags-picked"]')).toHaveCount(0);
      const { body: one } = await api(page, 'GET', `/api/models/${models[0]}`);
      expect(one.tags.map(t => t.name).sort()).toEqual([`${P}-merged`]);
      const { body: two } = await api(page, 'GET', `/api/models/${models[1]}`);
      expect(two.tags.map(t => t.name).sort()).toEqual([`${P}-c`, `${P}-merged`]);

      // Delete two picked tags, then one on its own.
      await rowOf(page, `${P}-gone-1`).locator('[data-test="tags-pick"] input').check();
      await rowOf(page, `${P}-gone-2`).locator('[data-test="tags-pick"] input').check();
      await page.locator('[data-test="tags-delete-picked"]').click();
      await dialog(page).locator('[data-test="tags-delete-confirm"]').click();
      await expect(notice(page)).toContainText('2 tags deleted');
      await expect(rowOf(page, `${P}-gone-1`)).toHaveCount(0);
      await rowOf(page, `${P}-c`).locator('[data-test="tags-delete"]').click();
      await expect(dialog(page)).toContainText('It is taken off 2 models. The models stay.');
      await dialog(page).locator('[data-test="tags-delete-confirm"]').click();
      await expect(notice(page)).toContainText(`Tag "${P}-c" deleted`);
      await expect(rowOf(page, `${P}-c`)).toHaveCount(0);
      expect((await api(page, 'GET', `/api/models/${models[1]}`)).status).toBe(200);
      expectNoBrowserErrors(page);
    } finally {
      await cleanUp(page, models, P);
    }
  });

  test('the server refuses a merge from an account that may not change tags, and someone who may not sees no buttons', async ({ page }) => {
    await page.goto('/next/#/tags');
    const P = 'e2e-tagpage-view';
    const models = await modelsWith(page, [{ name: 'E2E Tags View One', tags: [`${P}-x`, `${P}-y`] }]);
    try {
      await page.route('**/api/auth/me', async route => {
        const res = await route.fetch();
        const me = await res.json();
        await route.fulfill({ response: res, json: { ...me, role: 'viewer', permissions: (me.permissions || []).filter(p => p !== 'manageTaxonomy') } });
      });
      await page.reload();
      await page.locator('[data-test="tags-search"] input').fill(P);
      await expect(rowOf(page, `${P}-x`)).toBeVisible();
      for (const part of ['tags-pick', 'tags-rename', 'tags-merge', 'tags-delete', 'tags-menu', 'tags-pick-all']) await expect(page.locator(`[data-test="${part}"]`)).toHaveCount(0);
      await page.unroute('**/api/auth/me');

      const x = await tagNamed(page, `${P}-x`);
      const y = await tagNamed(page, `${P}-y`);
      const { body: together } = await api(page, 'GET', `/api/tags/together?ids=${x.id},${y.id}`);
      expect(together.models).toBe(1);
      const none = await api(page, 'POST', '/api/tags/merge', { ids: [x.id], into: x.id });
      expect(none.status).toBe(400);
      page.browserErrors.splice(0, page.browserErrors.length, ...page.browserErrors.filter(e => !/status of 400/.test(e)));
      expectNoBrowserErrors(page);
    } finally {
      await cleanUp(page, models, P);
    }
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

  test('the Tags page fits the screen, is under More, and each tag has a menu', async ({ page }) => {
    await page.goto('/next/#/dashboard');
    const P = 'e2e-tagpage-phone';
    const models = await modelsWith(page, [{ name: 'E2E Tags Phone Model With A Rather Long Name', tags: [`${P}-a-tag-with-quite-a-long-name-for-a-phone`, `${P}-b`] }]);
    try {
      // The tab bar keeps its three pages; Tags is in the menu under More.
      await expect(page.locator('[data-test="tab-Tags"]')).toHaveCount(0);
      await page.goto('/next/#/tags');
      await page.locator('[data-test="tags-search"] input').fill(P);
      const row = rowOf(page, `${P}-a-tag-with-quite-a-long-name-for-a-phone`);
      await expect(row).toBeVisible();
      await expectFitsScreen(page, 'Tags list');
      await expectInsideScreen(row.locator('[data-test="tags-menu"]'), 'a tag\'s menu button');
      await row.locator('[data-test="tags-menu"]').click();
      await page.locator('.v-overlay--active [data-test="tags-rename"]').click();
      await expect(dialog(page)).toContainText('Rename a tag');
      await expectInsideScreen(dialog(page), 'the rename dialog');
      await dialog(page).getByRole('button', { name: 'Cancel' }).click();
      await row.locator('[data-test="tags-pick"] input').check();
      await expect(page.locator('[data-test="tags-picked"]')).toBeVisible();
      await expectFitsScreen(page, 'Tags with one picked');
      await page.locator('[data-test="tags-view-cloud"]').click();
      await expect(page.locator('[data-test="tags-cloud"]')).toBeVisible();
      await expectFitsScreen(page, 'Tags cloud');
      expectNoBrowserErrors(page);
    } finally {
      await cleanUp(page, models, P);
    }
  });
});
