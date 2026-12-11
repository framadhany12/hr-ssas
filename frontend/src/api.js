const TOKEN_KEY = 'hr.token';

export const tokenStore = {
  get: () => { try { return sessionStorage.getItem(TOKEN_KEY); } catch { return null; } },
  set: (t) => { try { sessionStorage.setItem(TOKEN_KEY, t); } catch { /* penyimpanan diblokir */ } },
  clear: () => { try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* abaikan */ } },
};

export class ApiError extends Error {
  constructor(status, message, details) { super(message); this.status = status; this.details = details; }
}

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

export async function api(path, { method = 'GET', body, headers = {}, query } = {}) {
  const qs = query ? '?' + new URLSearchParams(Object.entries(query).filter(([, v]) => v !== '' && v != null)).toString() : '';
  let res;
  try {
    res = await fetch(`/api${path}${qs}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(tokenStore.get() ? { Authorization: `Bearer ${tokenStore.get()}` } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'Tidak bisa terhubung ke server. Periksa koneksi atau pastikan API berjalan.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && path !== '/auth/login') onUnauthorized();
    const detail = data.details?.map?.((d) => d.message || d).join(', ');
    throw new ApiError(res.status, [data.error || 'Permintaan gagal', detail].filter(Boolean).join(': '), data.details);
  }
  return data;
}

export const fieldErrors = (err) => {
  const out = {};
  if (Array.isArray(err?.details)) for (const d of err.details) if (d.field) out[d.field] = d.message;
  return out;
};
