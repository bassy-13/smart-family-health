// Thin wrapper around fetch(): adds the login token and turns error responses into exceptions.
let token = null;
try { token = sessionStorage.getItem('sfh_token'); } catch { /* storage may be blocked */ }

export const setToken = (t) => {
  token = t;
  try { t ? sessionStorage.setItem('sfh_token', t) : sessionStorage.removeItem('sfh_token'); } catch { /* ignore */ }
};
export const hasToken = () => !!token;

export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export async function api(method, path, body) {
  const res = await fetch('/api' + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    if (res.status === 401 && token) window.dispatchEvent(new Event('sfh:logout'));
    throw new ApiError(data?.error || `Request failed (${res.status})`, res.status);
  }
  return data;
}
export const get = (p) => api('GET', p);
export const post = (p, b = {}) => api('POST', p, b);
export const put = (p, b = {}) => api('PUT', p, b);
export const del = (p) => api('DELETE', p);
// GET that returns null instead of throwing (used for dashboard widgets the user may not be allowed to see)
export const tryGet = (p) => get(p).catch(() => null);

export async function download(path, filename) {
  const res = await fetch('/api' + path, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new ApiError((await res.json().catch(() => ({}))).error || 'Download failed', res.status);
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}
