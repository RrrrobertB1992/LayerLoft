// Checks for LayerLoft on a phone (issue #175), at the size of a Samsung Galaxy S26:
// 360 x 780 CSS pixels at 3 device pixels per CSS pixel. A test file uses them with
// test.use({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }).
const { expect } = require('@playwright/test');

const PHONE = { width: 360, height: 780 };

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

module.exports = { PHONE, expectFitsScreen, expectInsideScreen };
