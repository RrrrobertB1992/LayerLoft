// Color themes: every page takes its colors from the theme in style.css, so the
// library, a model's page and Settings follow Glass, Industrial and Light. A
// screenshot of each page in each theme goes to test-results/theme-screenshots/.
const path = require('path');
const { test, expect, expectNoBrowserErrors, createModel, expectViewerLoaded } = require('./support/test');

const THEMES = [
  // --tint lightens dark themes and darkens the light one. A blue badge's text is
  // pale blue on a dark page and dark blue on the light page.
  { name: 'glass', tint: '#ffffff', blueText: 'rgb(147, 197, 253)' },
  { name: 'industrial', tint: '#ffffff', blueText: 'rgb(147, 197, 253)' },
  { name: 'light', tint: '#0f172a', blueText: 'rgb(29, 78, 216)' }
];

// A color typed into an inline style, which would stay the same in every theme.
const TYPED_COLOR = /(?<![\w(&/])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![\w-])|\brgba?\(/;
// Elements that show a fixed color on purpose: accent and model color choices,
// the logo's glow, color pickers (the browser's and the category color picker), file-type placeholder art, and the colors
// people give their categories and tags.
const FIXED = '.accent-color-btn, .viewer-swatch, img[src*="logo-icon"], input[type="color"], .color-swatch, .color-picker-preview, .taxonomy-color-dot, .model-card-placeholder, ' +
  '.badge-category, .color-dot, .activity-dot, .sidebar-sub-item .dot';

/** Inline styles on the page that type a color instead of using the theme's. */
function typedColors(page) {
  return page.evaluate(({ re, fixed }) => {
    const pattern = new RegExp(re);
    return [...document.querySelectorAll('[style]')]
      .filter(el => !el.matches(fixed) && !el.closest('.viewer-swatch'))
      .map(el => el.getAttribute('style'))
      .filter(style => pattern.test(style));
  }, { re: TYPED_COLOR.source, fixed: FIXED });
}

/** The theme's own colors, as the page sees them. */
function themeColors(page) {
  return page.evaluate(() => {
    const badge = document.createElement('span');
    badge.className = 'badge badge-stl';
    badge.textContent = 'STL';
    document.body.appendChild(badge);
    const result = {
      theme: document.documentElement.dataset.theme,
      tint: getComputedStyle(document.documentElement).getPropertyValue('--tint').trim(),
      blueText: getComputedStyle(badge).color
    };
    badge.remove();
    return result;
  });
}

async function screenshot(page, theme, screen) {
  await page.screenshot({ path: path.join('test-results', 'theme-screenshots', `${theme}-${screen}.png`) });
}

for (const theme of THEMES) {
  test(`the ${theme.name} theme colors the library, a model's page and Settings`, async ({ page }) => {
    await page.addInitScript(name => localStorage.setItem('gv_theme', name), theme.name);

    await page.goto('/#/dashboard');
    const id = await createModel(page, { name: `Theme check ${theme.name}`, files: ['cube.stl'], variant: `theme-${theme.name}` });
    await expectViewerLoaded(page, id);
    expect(await themeColors(page)).toEqual({ theme: theme.name, tint: theme.tint, blueText: theme.blueText });
    expect(await typedColors(page), 'typed colors on the model page').toEqual([]);
    await screenshot(page, theme.name, 'model');

    await page.goto('/#/models');
    await expect(page.locator(`#models-grid .model-card[data-model-id="${id}"]`)).toBeVisible();
    expect(await typedColors(page), 'typed colors in the library').toEqual([]);
    await screenshot(page, theme.name, 'library');

    await page.goto('/#/settings?tab=ui');
    const content = page.locator('#settings-content');
    await expect(content.locator('.skeleton')).toHaveCount(0, { timeout: 15000 });
    await expect(content.locator('.accent-color-btn').first()).toBeVisible();
    expect(await typedColors(page), 'typed colors in Settings').toEqual([]);
    await screenshot(page, theme.name, 'settings');

    await page.goto('/#/settings?tab=about');
    await expect(content.locator('.skeleton')).toHaveCount(0, { timeout: 15000 });
    expect(await typedColors(page), 'typed colors on the About tab').toEqual([]);

    expectNoBrowserErrors(page);
  });
}
