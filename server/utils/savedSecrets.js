// The saved API keys, tokens and passwords that Settings shows only as dots, and
// how the master admin reads one back (POST /api/system/secrets/reveal). Nothing
// here sends a secret anywhere: the route checks the master admin and their
// password first, and only then asks for the one secret named.
//
// A secret is named by a short id:
//   ai:<provider>   an AI provider's API key (Settings > AI)
//   thingiverse     the Thingiverse App Token (Settings > Model Sites)
//   printer:<id>    a printer's Moonraker API key (Settings > 3D Printers)
//   smtp            the SMTP password (Settings > SMTP & Mail)
//   oidc            the single sign-on client secret (Settings > Security)
const { get } = require('../database');

/** One system setting's value, or ''. */
function setting(key) {
  const row = get('SELECT value FROM system_settings WHERE key = ?', [key]);
  return row && row.value != null ? String(row.value) : '';
}

/** The saved printers, as a list ([] when there are none or the setting isn't a list). */
function savedPrinters() {
  try {
    const list = JSON.parse(setting('printers') || '[]');
    return Array.isArray(list) ? list : [];
  } catch (e) {
    return [];
  }
}

/**
 * The saved secret with this id: { label, value }, or null when the id is unknown
 * or nothing is saved under it. Server-side only: the value goes to the browser
 * only from the reveal route, after its checks.
 */
function readSecret(id) {
  const name = String(id || '');
  let m;
  if ((m = /^ai:([a-z0-9_-]{1,40})$/.exec(name))) {
    const ai = require('./ai');
    const info = ai.providerInfo(m[1]);
    if (!info || !info.needsKey) return null;
    const value = setting(`ai_${info.id}_api_key`);
    return value ? { label: `${info.label} API key`, value } : null;
  }
  if (name === 'thingiverse') {
    const value = require('./modelSites').readSettings().thingiverse.token;
    return value ? { label: 'Thingiverse App Token', value } : null;
  }
  if ((m = /^printer:(.{1,100})$/.exec(name))) {
    const printer = savedPrinters().find(p => p && p.id != null && String(p.id) === m[1]);
    const value = printer && typeof printer.api_key === 'string' ? printer.api_key : '';
    return value ? { label: `API key of the printer "${printer.name || printer.id}"`, value } : null;
  }
  if (name === 'smtp') {
    const value = setting('smtp_pass');
    return value ? { label: 'SMTP password', value } : null;
  }
  if (name === 'oidc') {
    const value = setting('oidc_client_secret');
    return value ? { label: 'single sign-on client secret', value } : null;
  }
  return null;
}

module.exports = { readSecret };
