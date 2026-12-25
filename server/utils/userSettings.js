// Settings that belong to one account (issue #67, from #168): the user_settings
// table, one row per account and key. Each person's printers are kept here under
// 'printers', as the same JSON list the old 'printers' system setting held, so
// nobody else can see or use them, admins included.
const { get, all, run } = require('../database');

/** One account's setting, as text, or null when it has none. */
function getUserSetting(userId, key) {
  if (!userId) return null;
  const row = get('SELECT value FROM user_settings WHERE user_id = ? AND key = ?', [Number(userId), String(key)]);
  return row && row.value != null ? String(row.value) : null;
}

function setUserSetting(userId, key, value) {
  run("INSERT OR REPLACE INTO user_settings (user_id, key, value, updated_at) VALUES (?, ?, ?, datetime('now'))", [Number(userId), String(key), String(value)]);
}

function deleteUserSetting(userId, key) {
  run('DELETE FROM user_settings WHERE user_id = ? AND key = ?', [Number(userId), String(key)]);
}

/** The text of one account's printers: their saved JSON, or '[]'. */
function userPrintersText(userId) {
  return getUserSetting(userId, 'printers') || '[]';
}

/** One account's printers as a list ([] for a guest, for none, or for text that isn't a list). */
function userPrinters(userId) {
  try {
    const list = JSON.parse(userPrintersText(userId));
    return Array.isArray(list) ? list.filter(p => p && typeof p === 'object') : [];
  } catch (e) {
    return [];
  }
}

function saveUserPrintersText(userId, text) {
  setUserSetting(userId, 'printers', text);
}

/** Every account's printers, for what isn't about one person (the page's connection rules). */
function everyonesPrinters() {
  const out = [];
  for (const row of all("SELECT user_id, value FROM user_settings WHERE key = 'printers'")) {
    try {
      const list = JSON.parse(row.value || '[]');
      if (Array.isArray(list)) list.filter(p => p && typeof p === 'object').forEach(p => out.push(p));
    } catch (e) { /* not a list */ }
  }
  return out;
}

module.exports = { getUserSetting, setUserSetting, deleteUserSetting, userPrintersText, userPrinters, saveUserPrintersText, everyonesPrinters };
