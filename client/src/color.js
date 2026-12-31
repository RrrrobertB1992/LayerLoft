// Colors for the color picker (a category's color): the preset colors, hex codes and
// the hue, saturation and lightness sliders. The same presets and math as today's
// picker (ColorPicker in public/js/components.js), so a color reads the same in both.

/** The preset colors, as [hex, name]. */
export const COLOR_PRESETS = [
  ['#ef4444', 'Red'], ['#f97316', 'Orange'], ['#f59e0b', 'Amber'], ['#eab308', 'Yellow'],
  ['#84cc16', 'Lime'], ['#22c55e', 'Green'], ['#10b981', 'Emerald'], ['#14b8a6', 'Teal'],
  ['#06b6d4', 'Cyan'], ['#0ea5e9', 'Sky'], ['#3b82f6', 'Blue'], ['#6366f1', 'Indigo'],
  ['#8b5cf6', 'Violet'], ['#a855f7', 'Purple'], ['#ec4899', 'Pink'], ['#f43f5e', 'Rose'],
  ['#78716c', 'Stone'], ['#64748b', 'Slate']
];

export const DEFAULT_COLOR = '#8b5cf6';

// The check mark on a chosen color is dark or light by that color, not by the theme.
const INK_DARK = '#0b0f19';
const INK_LIGHT = '#ffffff';

/** A hex code in any usual form (with or without the #, three or six digits) as '#rrggbb', or null. */
export function normalizeHex(value) {
  let v = String(value ?? '').trim().toLowerCase();
  if (v.startsWith('#')) v = v.slice(1);
  if (/^[0-9a-f]{3}$/.test(v)) v = v.split('').map(c => c + c).join('');
  return /^[0-9a-f]{6}$/.test(v) ? `#${v}` : null;
}

/** The preset's name for a color, or '' when it isn't a preset. */
export function presetName(hex) {
  const p = COLOR_PRESETS.find(([h]) => h === normalizeHex(hex));
  return p ? p[1] : '';
}

function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
}

/** The dark or light ink, whichever stands out more on the color (for the check mark). */
export function inkFor(hex) {
  const l = luminance(normalizeHex(hex) || DEFAULT_COLOR);
  const dark = (l + 0.05) / (luminance(INK_DARK) + 0.05);
  const light = (luminance(INK_LIGHT) + 0.05) / (l + 0.05);
  return dark >= light ? INK_DARK : INK_LIGHT;
}

export function hexToHsl(hex) {
  const n = parseInt((normalizeHex(hex) || DEFAULT_COLOR).slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const l = (max + min) / 2;
  let h = 0, s = 0;
  if (d) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
}

export function hslToHex(h, s, l) {
  s /= 100; l /= 100;
  const k = n => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return '#' + [f(0), f(8), f(4)].map(x => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
}
