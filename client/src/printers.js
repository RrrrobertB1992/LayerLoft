// Your own printers' live status for the menu (issue #67), as today's sidebar shows it:
// each printer with a Moonraker address is connected to over its websocket, and its
// state, temperatures and print progress are kept here. Only your own printers
// (/api/me/printers) are connected to; nothing is sent to them but the questions
// Moonraker answers (which heaters it has, and its temperatures and print state).
import { reactive } from 'vue';
import { api } from './api.js';
import { PrinterInfo } from './printerInfo.js';

export const printers = reactive({ list: [] });

const sockets = new Map();
// A printer that goes offline (turned off, or Klipper restarting) is tried again every
// 30 seconds while it is in the list, so it comes back by itself.
const RETRY_MS = 30000;
const retries = new Map();
function stopRetry(id) {
  clearTimeout(retries.get(id));
  retries.delete(id);
}

// The page may only open websockets to the printer addresses its security policy
// lists, which the server writes when the page loads. A printer added since then is
// connected to after a reload, instead of the browser refusing it with an error.
let allowed = null;
async function allowedOrigins() {
  if (allowed) return allowed;
  try {
    const res = await fetch(window.location.pathname, { method: 'HEAD', credentials: 'same-origin', cache: 'no-store' });
    const csp = res.headers.get('content-security-policy') || '';
    const rule = csp.split(';').map(r => r.trim()).find(r => r.startsWith('connect-src')) || '';
    allowed = new Set(rule.split(/\s+/).slice(1));
  } catch (e) {
    allowed = new Set();
  }
  return allowed;
}
const wsOrigin = url => {
  try {
    const u = new URL(url);
    return `${u.protocol === 'https:' ? 'wss:' : 'ws:'}//${u.host}`;
  } catch (e) {
    return '';
  }
};

function close(id) {
  stopRetry(id);
  const ws = sockets.get(id);
  if (!ws) return;
  ws.onclose = null;
  ws.onmessage = null;
  ws.onopen = null;
  try { ws.close(); } catch (e) { /* already closed */ }
  sockets.delete(id);
}

function entryFor(p) {
  return {
    id: String(p.id),
    name: p.name || 'Printer',
    mode: PrinterInfo.tempsMode(p),
    state: 'connecting',
    heaters: ['extruder'],
    values: {},
    raw: {},
    temps: PrinterInfo.temps({}, ['extruder']),
    job: null
  };
}

function connect(p, entry) {
  let ws;
  try {
    const url = new URL('/websocket', p.url);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(url.toString());
  } catch (e) {
    entry.state = 'offline';
    return;
  }
  sockets.set(entry.id, ws);
  const draw = () => {
    entry.temps = PrinterInfo.temps(entry.values, entry.heaters);
    entry.job = PrinterInfo.job(entry.raw);
  };
  const subscribe = heaters => {
    entry.heaters = heaters;
    const objects = { heater_bed: ['temperature', 'target'] };
    heaters.forEach(name => { objects[name] = ['temperature', 'target']; });
    // What it is printing and how far along (Klipper skips an object a printer lacks).
    objects.print_stats = ['state', 'filename', 'print_duration'];
    objects.virtual_sdcard = ['progress'];
    objects.display_status = ['progress'];
    ws.send(JSON.stringify({ jsonrpc: '2.0', method: 'printer.objects.subscribe', params: { objects }, id: 1 }));
    draw();
  };
  ws.onopen = () => {
    entry.state = 'online';
    if (entry.mode === 'all') ws.send(JSON.stringify({ jsonrpc: '2.0', method: 'printer.objects.list', id: 2 }));
    else subscribe(['extruder']);
  };
  ws.onmessage = event => {
    let msg;
    try { msg = JSON.parse(event.data); } catch (e) { return; }
    if (msg.id === 2) {
      const found = PrinterInfo.extruders(msg.result && msg.result.objects);
      subscribe(found.length ? found : ['extruder']);
      return;
    }
    let status = null;
    if (msg.method === 'notify_status_update' && msg.params && msg.params[0]) status = msg.params[0];
    else if (msg.id === 1 && msg.result && msg.result.status) status = msg.result.status;
    if (!status) return;
    // Updates only carry what changed, so the rest is kept.
    for (const [name, v] of Object.entries(status)) {
      if (v && typeof v.temperature === 'number') entry.values[name] = v.temperature;
    }
    const raw = entry.raw;
    if (status.print_stats) {
      if (typeof status.print_stats.state === 'string') raw.state = status.print_stats.state;
      if (typeof status.print_stats.filename === 'string') raw.filename = status.print_stats.filename;
      if (typeof status.print_stats.print_duration === 'number') raw.duration = status.print_stats.print_duration;
    }
    if (status.virtual_sdcard && typeof status.virtual_sdcard.progress === 'number') raw.sdcardProgress = status.virtual_sdcard.progress;
    if (status.display_status && typeof status.display_status.progress === 'number') raw.displayProgress = status.display_status.progress;
    draw();
  };
  ws.onclose = () => {
    if (sockets.get(entry.id) !== ws) return;
    sockets.delete(entry.id);
    entry.state = 'offline';
    entry.job = null;
    stopRetry(entry.id);
    retries.set(entry.id, setTimeout(() => {
      retries.delete(entry.id);
      if (!printers.list.includes(entry) || sockets.has(entry.id)) return;
      entry.state = 'connecting';
      connect(p, entry);
    }, RETRY_MS));
  };
}

/**
 * Reads your printers again and connects to the ones with a Moonraker address. A printer
 * whose address and sidebar choice didn't change keeps its connection.
 */
export async function loadPrinters() {
  let list = [];
  try {
    const r = await api('/api/me/printers');
    list = ((r && r.printers) || []).filter(p => p && p.url);
  } catch (e) {
    list = [];
  }
  const origins = await allowedOrigins();
  const keep = new Map(printers.list.map(e => [e.id, e]));
  const next = [];
  for (const p of list) {
    const id = String(p.id);
    const old = keep.get(id);
    const key = `${p.url}|${PrinterInfo.tempsMode(p)}`;
    if (old && old.key === key && (sockets.has(id) || retries.has(id))) {
      old.name = p.name || old.name;
      next.push(old);
      continue;
    }
    close(id);
    const entry = reactive({ ...entryFor(p), key });
    next.push(entry);
    if (origins.has(wsOrigin(p.url))) connect(p, entry);
    else entry.state = 'reload';
  }
  for (const id of [...sockets.keys(), ...retries.keys()]) if (!next.some(e => e.id === id)) close(id);
  printers.list = next;
}

/**
 * Whether this page may open a websocket to a printer address: only to the addresses
 * of printers saved when the page loaded (its security policy). Anything else needs
 * the printer saved and the page reloaded first.
 */
export async function canReach(url) {
  return (await allowedOrigins()).has(wsOrigin(url));
}

/** Closes every printer connection, for when nobody is logged in. */
export function dropPrinters() {
  for (const id of [...sockets.keys(), ...retries.keys()]) close(id);
  printers.list = [];
}
