// LayerLoft on a phone (issue #175), at the size of a Samsung Galaxy S26: 384 x 832
// CSS pixels, with touch and the phone's zoom rules. When anything on a page is
// wider than the screen, Chrome on a phone shrinks the whole page to fit it and all
// the text gets small, so these tests check that each page fits the screen.
const { test, expect, expectNoBrowserErrors, createModel } = require('./support/test');

const PHONE = { width: 384, height: 832 };
test.use({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });

/** Checks the page is drawn at full size, with nothing sticking out past the right edge. */
async function expectFitsScreen(page, where) {
  // Let the page settle: skeletons replaced, pictures and fonts in place.
  await expect(page.locator('.main-content .skeleton')).toHaveCount(0);
  const size = await page.evaluate(width => {
    // What sticks out past the right edge, outermost first, to say what to fix.
    const wide = [];
    for (const el of document.querySelectorAll('body *')) {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.right <= width + 1 || r.right <= 0) continue;
      if (getComputedStyle(el).position === 'fixed' && r.left < 0) continue;
      let inScroller = false;
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const ox = getComputedStyle(p).overflowX;
        if (ox === 'auto' || ox === 'scroll' || ox === 'hidden') { inScroller = true; break; }
      }
      if (inScroller || wide.some(w => w.el.contains(el))) continue;
      wide.push({ el, text: `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.classList.length ? '.' + [...el.classList].join('.') : ''} to ${Math.round(r.right)}px` });
    }
    return {
      layout: window.innerWidth,
      content: document.documentElement.scrollWidth,
      zoom: window.visualViewport ? window.visualViewport.scale : 1,
      wide: wide.slice(0, 5).map(w => w.text).join(', ')
    };
  }, PHONE.width);
  expect(size.content, `${where}: the page is no wider than the phone (wider: ${size.wide || 'none found'})`).toBeLessThanOrEqual(PHONE.width);
  expect(size.layout, `${where}: Chrome draws the page at full size (wider: ${size.wide || 'none found'})`).toBe(PHONE.width);
  expect(size.zoom, `${where}: the page isn't shrunk`).toBeGreaterThanOrEqual(1);
}

/** Checks an element sits fully inside the screen, left to right. */
async function expectInsideScreen(locator, what) {
  const box = await locator.boundingBox();
  expect(box, `${what} is shown`).not.toBeNull();
  expect(box.x, `${what} starts on the screen`).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, `${what} ends on the screen`).toBeLessThanOrEqual(PHONE.width);
}

test('the Dashboard, Folders view and My Profile fit a phone screen', async ({ page }) => {
  // Something to show on the Dashboard and in the Folders view, added on the phone.
  await page.goto('/#/dashboard');
  await createModel(page, { name: 'E2E Phone Fit Model With A Long Name', files: ['cube.stl'], variant: 'phone-fit' });

  await page.goto('/#/dashboard');
  await expect(page.locator('.dashboard-panels')).toBeVisible();
  await expectFitsScreen(page, 'Dashboard');
  // The panels are one under another, not side by side.
  const panels = page.locator('.dashboard-panels > .glass-panel');
  const first = await panels.nth(0).boundingBox();
  const second = await panels.nth(1).boundingBox();
  expect(second.y, 'Recent Prints is under Recent Models').toBeGreaterThan(first.y + first.height - 1);
  await expectInsideScreen(panels.nth(1), 'the Recent Prints panel');

  // Folders view: the top level, and inside a category.
  await page.goto('/#/models');
  await expect(page.locator('#view-mode-folders')).toBeVisible();
  await expectFitsScreen(page, 'Models');
  await page.locator('#view-mode-folders').click();
  await expect(page.locator('#browse-counter')).toBeVisible();
  await expectFitsScreen(page, 'Folders view');
  await expectInsideScreen(page.locator('#browse-search'), 'the Filter this folder box');
  // The folders are under the folder tree, at full width, not squeezed beside it.
  const tree = await page.locator('#browse-tree').boundingBox();
  const content = await page.locator('#browse-content').boundingBox();
  expect(content.y, 'the folders are under the tree').toBeGreaterThan(tree.y + tree.height - 1);
  expect(content.width, 'the folders use the width of the screen').toBeGreaterThan(PHONE.width - 60);
  await page.locator('#browse-content .model-card[data-path]').first().click();
  await expect(page).toHaveURL(/#\/models\?path=/);
  await expect(page.locator('#browse-counter')).toBeVisible();
  await expectFitsScreen(page, 'a folder in the Folders view');
  await page.locator('#view-mode-grid').click();
  await expect(page.locator('#models-grid')).toBeVisible();

  await page.goto('/#/profile');
  await expect(page.locator('.tab-btn[data-tab="api"]')).toBeVisible();
  await expectFitsScreen(page, 'My Profile');
  await expectInsideScreen(page.locator('.tab-btn[data-tab="api"]'), 'the API & Integrations tab');

  expectNoBrowserErrors(page);
});

test('a message and the selection bar stay on a phone screen', async ({ page }) => {
  await page.goto('/#/dashboard');
  await expect(page.locator('.dashboard-panels')).toBeVisible();
  await page.evaluate(() => App.toast('A longer message that says something happened, to see that it wraps', 'success'));
  const message = page.locator('#toast-container .toast').last();
  await expect(message).toBeVisible();
  await expectInsideScreen(message, 'the message');
  await expectFitsScreen(page, 'Dashboard with a message');

  // Ticking a model shows the selection bar with every button on the screen.
  await page.goto('/#/models');
  const card = page.locator('#models-grid .model-card').first();
  await expect(card).toBeVisible();
  // By now the other tests have added more models than fit on a page, so the page
  // buttons under the grid show too.
  await expectFitsScreen(page, 'Models');
  await card.locator('.model-card-checkbox').click({ force: true });
  const bar = page.locator('#bulk-action-bar-container .bulk-action-bar.active');
  await expect(bar).toBeVisible();
  await expect(bar.locator('.bulk-count')).toHaveText('1 item selected');
  await expectInsideScreen(bar, 'the selection bar');
  for (const name of ['Tag', 'Delete', 'Clear']) {
    const button = bar.getByRole('button', { name });
    await expect(button).toBeInViewport({ ratio: 1 });
    await expectInsideScreen(button, `the ${name} button`);
  }
  await expectFitsScreen(page, 'Models with the selection bar');
  await bar.getByRole('button', { name: 'Clear' }).click();
  await expect(page.locator('#bulk-action-bar-container .bulk-action-bar.active')).toHaveCount(0);

  expectNoBrowserErrors(page);
});
