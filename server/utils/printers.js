/**
 * The saved printers (the 'printers' system setting, a JSON list).
 *
 * How a printer's temperatures show in the sidebar is one choice, `sidebar_temps`:
 *   first  - the first nozzle and the bed (the default, also when it is missing)
 *   all    - every nozzle the printer has, then the bed
 *   hidden - no temperatures, only the connection dot
 * LayerLoft 4.4.2 saved it as two checkboxes instead, `show_all_nozzles` and
 * `hide_temps`, which could both be ticked. normalizePrinters turns those into the
 * one choice (hidden wins when both were ticked) and drops them. The browser
 * reads the same choice with UI.printerTempsMode in public/js/components.js.
 */

const TEMP_MODES = ['first', 'all', 'hidden'];

/** A printer's sidebar temperature choice: 'first', 'all' or 'hidden'. */
function printerTempsMode(p) {
  if (!p || typeof p !== 'object') return 'first';
  if (TEMP_MODES.includes(p.sidebar_temps)) return p.sidebar_temps;
  if (p.hide_temps === true || p.hide_temps === 'true') return 'hidden';
  if (p.show_all_nozzles === true || p.show_all_nozzles === 'true') return 'all';
  return 'first';
}

/**
 * Brings saved printers to the one sidebar choice. Returns { printers, changed };
 * printers that already use it (or never had a choice) are left exactly as they are.
 */
function normalizePrinters(list) {
  if (!Array.isArray(list)) return { printers: list, changed: false };
  let changed = false;
  const printers = list.map(p => {
    if (!p || typeof p !== 'object') return p;
    const old = 'show_all_nozzles' in p || 'hide_temps' in p;
    const badChoice = 'sidebar_temps' in p && !TEMP_MODES.includes(p.sidebar_temps);
    if (!old && !badChoice) return p;
    changed = true;
    const next = { ...p, sidebar_temps: printerTempsMode(p) };
    delete next.show_all_nozzles;
    delete next.hide_temps;
    return next;
  });
  return { printers, changed };
}

/**
 * The same for the setting's JSON text. Returns the new text, or null when there
 * is nothing to change (or the text isn't a JSON list, which is left alone).
 */
function normalizePrintersSetting(text) {
  let list;
  try { list = JSON.parse(text); } catch (e) { return null; }
  const { printers, changed } = normalizePrinters(list);
  return changed ? JSON.stringify(printers) : null;
}

module.exports = { TEMP_MODES, printerTempsMode, normalizePrinters, normalizePrintersSetting };
