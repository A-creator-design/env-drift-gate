const BASE = (import.meta.env.VITE_API_URL || 'http://localhost:5000/api').replace(/\/$/, '');

/** Returns { status, data }. Throws on non-2xx unless the status is listed in `allow` (e.g. 422 for the gate). */
export async function api(path, { method = 'GET', body, allow = [] } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && !allow.includes(res.status)) throw new Error(data.error || `Request failed (${res.status})`);
  return { status: res.status, data };
}

export const templateUrl = (id, env) => `${BASE}/projects/${id}/template?environment=${env}`;
