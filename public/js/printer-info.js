/**
 * What today's pages and the new pages (client/) both know about printers: the preset
 * list for the printer form (issue #58), how a printer's temperatures show in the
 * sidebar, its nozzle heaters, and what it is printing. In a browser it puts itself on
 * globalThis.PrinterInfo; in Node it is a module too. Only reads what it is given.
 */
(function (root, nodeExports) {
  'use strict';

  // Common printers and their build volume (width x depth x max height, in mm),
  // for the preset list on the printer form. Rectangular beds only. Sizes from each
  // maker's own spec page. Older models stay in the list because people still own
  // them. The list shows one group per maker, in this order (makers A to Z, then
  // each maker's models).
  const PRESETS = [
  { maker: 'Anycubic', name: 'Anycubic Kobra S1', bed_width: 250, bed_depth: 250, bed_height: 250 },
  { maker: 'Bambu Lab', name: 'Bambu Lab A1', bed_width: 256, bed_depth: 256, bed_height: 256 },
  { maker: 'Bambu Lab', name: 'Bambu Lab A1 mini', bed_width: 180, bed_depth: 180, bed_height: 180 },
  { maker: 'Bambu Lab', name: 'Bambu Lab P1S', bed_width: 256, bed_depth: 256, bed_height: 256 },
  { maker: 'Bambu Lab', name: 'Bambu Lab P2S', bed_width: 256, bed_depth: 256, bed_height: 256 },
  { maker: 'Bambu Lab', name: 'Bambu Lab X1C', bed_width: 256, bed_depth: 256, bed_height: 256 },
  { maker: 'Bambu Lab', name: 'Bambu Lab H2D', bed_width: 325, bed_depth: 320, bed_height: 325 },
  { maker: 'Bambu Lab', name: 'Bambu Lab H2S', bed_width: 340, bed_depth: 320, bed_height: 340 },
  { maker: 'Creality', name: 'Creality Ender 3', bed_width: 220, bed_depth: 220, bed_height: 250 },
  { maker: 'Creality', name: 'Creality Ender-3 V3 SE', bed_width: 220, bed_depth: 220, bed_height: 250 },
  { maker: 'Creality', name: 'Creality K2 Plus', bed_width: 350, bed_depth: 350, bed_height: 350 },
  { maker: 'Elegoo', name: 'Elegoo Centauri Carbon', bed_width: 256, bed_depth: 256, bed_height: 256 },
  { maker: 'Flashforge', name: 'Flashforge Adventurer 5M', bed_width: 220, bed_depth: 220, bed_height: 220 },
  { maker: 'Flashforge', name: 'Flashforge Adventurer 5M Pro', bed_width: 220, bed_depth: 220, bed_height: 220 },
  { maker: 'Flashforge', name: 'Flashforge AD5X', bed_width: 220, bed_depth: 220, bed_height: 220 },
  { maker: 'Flashforge', name: 'Flashforge Creator 5', bed_width: 256, bed_depth: 256, bed_height: 256 },
  { maker: 'Flashforge', name: 'Flashforge Creator 5 Pro', bed_width: 256, bed_depth: 256, bed_height: 256 },
  { maker: 'Prusa', name: 'Prusa MK4', bed_width: 250, bed_depth: 210, bed_height: 220 },
  { maker: 'Prusa', name: 'Prusa MK4S', bed_width: 250, bed_depth: 210, bed_height: 220 },
  { maker: 'Prusa', name: 'Prusa Core One', bed_width: 250, bed_depth: 220, bed_height: 270 },
  { maker: 'Prusa', name: 'Prusa Core One L', bed_width: 300, bed_depth: 300, bed_height: 330 },
  { maker: 'Prusa', name: 'Prusa XL', bed_width: 360, bed_depth: 360, bed_height: 360 },
  { maker: 'Snapmaker', name: 'Snapmaker U1', bed_width: 270, bed_depth: 270, bed_height: 270 },
  { maker: 'Voron', name: 'Voron 2.4 (250)', bed_width: 250, bed_depth: 250, bed_height: 250 },
  { maker: 'Voron', name: 'Voron 2.4 (300)', bed_width: 300, bed_depth: 300, bed_height: 300 },
  { maker: 'Voron', name: 'Voron 2.4 (350)', bed_width: 350, bed_depth: 350, bed_height: 350 }
  ];

  /** A printer's bed size as "270 × 270 × 270 mm", or '' when it has none. */
  function bedText(p) {
    if (!p || !(p.bed_width > 0 && p.bed_depth > 0 && p.bed_height > 0)) return '';
    const n = v => String(Math.round(Number(v) * 10) / 10);
    return `${n(p.bed_width)} × ${n(p.bed_depth)} × ${n(p.bed_height)} mm`;
  }

  /**
   * How a printer's temperatures show in the sidebar: 'first' (the first nozzle and
   * the bed, the default), 'all' (every nozzle, then the bed) or 'hidden'. Printers
   * saved by 4.4.2 had two checkboxes instead; hidden wins if both were ticked.
   * The server turns those into this one choice too (server/utils/printers.js).
   */
  function tempsMode(p) {
    if (!p || typeof p !== 'object') return 'first';
    if (['first', 'all', 'hidden'].includes(p.sidebar_temps)) return p.sidebar_temps;
    if (p.hide_temps === true || p.hide_temps === 'true') return 'hidden';
    if (p.show_all_nozzles === true || p.show_all_nozzles === 'true') return 'all';
    return 'first';
  }

  /**
   * The nozzle heaters in a Moonraker object list, in toolhead order:
   * extruder, extruder1, extruder2... Klipper names every toolhead's heater this way.
   */
  function extruders(objects) {
    const names = (Array.isArray(objects) ? objects : []).filter(n => typeof n === 'string' && /^extruder\d*$/.test(n));
    const num = n => (n === 'extruder' ? 0 : Number(n.slice(8)));
    return [...new Set(names)].sort((a, b) => num(a) - num(b));
  }

  /**
   * A printer's temperatures for the sidebar, the nozzles then the bed: [{ heater,
   * label, title, text }]. One nozzle reads "N: 26°C"; with several, each is numbered
   * by its toolhead (extruder is N1, extruder1 is N2...).
   */
  function temps(values = {}, heaters = ['extruder']) {
    const t = v => (typeof v === 'number' && Number.isFinite(v) ? `${Math.round(v)}°C` : '--°C');
    const list = heaters && heaters.length ? heaters : ['extruder'];
    const many = list.length > 1;
    const nozzles = list.map(name => {
      const n = name === 'extruder' ? 1 : Number(name.slice(8)) + 1;
      return { heater: name, label: many ? `N${n}` : 'N', title: many ? `Nozzle ${n}` : 'Nozzle', text: t(values[name]) };
    });
    return [...nozzles, { heater: 'heater_bed', label: 'B', title: 'Bed', text: t(values.heater_bed) }];
  }

  /**
   * How long is left, as "45 min left" or "1 h 12 min left", from how long the print has run
   * and how far along it is (0 to 1). Empty until there is enough progress to guess from.
   */
  function timeLeft(durationSeconds, progress) {
    if (!(durationSeconds > 0) || !(progress >= 0.01) || progress >= 1) return '';
    const minutes = Math.max(1, Math.round((durationSeconds * (1 - progress) / progress) / 60));
    if (minutes < 60) return `${minutes} min left`;
    const h = Math.floor(minutes / 60);
    if (h >= 100) return `${h} h left`;
    return `${h} h ${minutes % 60} min left`;
  }

  /**
   * What a printer is printing, from what its connection knows ({ state, filename,
   * duration, sdcardProgress, displayProgress }): { name, file, percent, left }, or null
   * for a printer that is neither printing nor paused. percent is null when unknown.
   */
  function job(j) {
    if (!j || (j.state !== 'printing' && j.state !== 'paused')) return null;
    const raw = typeof j.sdcardProgress === 'number' ? j.sdcardProgress : j.displayProgress;
    const progress = typeof raw === 'number' && Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : null;
    const name = String(j.filename || '').split('/').pop().replace(/\.(gcode|bgcode|g|gco)$/i, '') || 'Print';
    return {
      name,
      file: String(j.filename || ''),
      percent: progress === null ? null : Math.floor(progress * 100),
      left: j.state === 'paused' ? 'Paused' : timeLeft(j.duration, progress),
      paused: j.state === 'paused'
    };
  }

  const PrinterInfo = { PRESETS, bedText, tempsMode, extruders, temps, timeLeft, job };
  root.PrinterInfo = PrinterInfo;
  // In Node (no window) the top-level `this` is module.exports.
  if (nodeExports && nodeExports !== root) Object.assign(nodeExports, PrinterInfo);
})(globalThis, typeof window === 'undefined' ? this : null);
