// Logging in and out for the new pages (#67), with the same login as today's pages:
// the pv_token cookie the server sets, and the CSRF token kept in localStorage.
import { nextTick, ref, watch } from 'vue';
import { api } from './api.js';
import { loadSession } from './session.js';

/** The password rule the server checks (server/routes/auth.js). */
export const PASSWORD_RULE = 'At least 8 characters, with letters and numbers.';
export const passwordOk = p => typeof p === 'string' && p.length >= 8 && /[a-zA-Z]/.test(p) && /[0-9]/.test(p);

/** Where to go after logging in: only a page of the new front end, never another site. */
export function safeNext(next) {
  const path = typeof next === 'string' ? next : '';
  return /^\/(?!\/)/.test(path) && !/^\/(login|register|forgot-password|reset-password)\b/.test(path) ? path : '/';
}

export async function logIn(username, password) {
  const res = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) });
  if (!res || !res.csrfToken) throw new Error('Invalid username or password');
  localStorage.setItem('pv_csrf_token', res.csrfToken);
  localStorage.setItem('pv_user', JSON.stringify(res.user));
  await loadSession();
  return res.user;
}

/** Ends the login here (everywhere: every login and API key of the account). */
export async function logOut(everywhere = false) {
  if (everywhere) await api('/api/auth/logout-all', { method: 'POST' });
  else await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
  localStorage.removeItem('pv_csrf_token');
  localStorage.removeItem('pv_user');
  await loadSession();
}

/**
 * Puts the cursor in a page's first box once it shows, unless the person (or their
 * password manager) is already typing in another box, so a late focus never moves
 * what they type into the wrong box.
 */
export function focusIfIdle(field) {
  nextTick(() => {
    const active = document.activeElement;
    if (field.value && (!active || active === document.body)) field.value.focus();
  });
}

/** A first box for a page: it takes the cursor when it shows, as focusIfIdle says. */
export function useFirstBox() {
  const box = ref(null);
  watch(box, el => { if (el) focusIfIdle(box); }, { flush: 'post' });
  return box;
}
