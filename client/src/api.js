// Calls to LayerLoft's server for the new pages. Uses the same login as today's
// pages (the pv_token cookie and the CSRF token they keep in localStorage).
export async function api(url, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  const csrf = localStorage.getItem('pv_csrf_token');
  if (csrf) headers['X-CSRF-Token'] = csrf;
  const res = await fetch(url, { credentials: 'same-origin', ...options, headers });
  if (res.status === 401 && url === '/api/auth/me') return null;
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const error = new Error((body && body.error) || `Request failed (${res.status})`);
    error.status = res.status;
    // The whole answer, for what else it says (like names to use instead of a taken one).
    error.body = body;
    throw error;
  }
  return body;
}
