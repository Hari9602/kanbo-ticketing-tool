// Thin fetch wrapper. Throws { status, message } on failure.
// Sends the CSRF double-submit token on state-changing requests.
function csrfToken() {
  const m = document.cookie.match(/(?:^|;\s*)csrf_u=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : '';
}

export async function api(path, opts = {}) {
  const method = opts.method || 'GET';
  const headers = { 'Content-Type': 'application/json' };
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) headers['X-CSRF-Token'] = csrfToken();
  const res = await fetch('/api' + path, {
    method,
    headers,
    credentials: 'same-origin',
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 204) return null;
  let data = null;
  try { data = await res.json(); } catch { /* no body */ }
  if (!res.ok) {
    const err = new Error((data && data.error) || res.statusText || 'Request failed');
    err.status = res.status;
    throw err;
  }
  return data;
}
