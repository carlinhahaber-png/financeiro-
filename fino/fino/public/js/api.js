export class ApiError extends Error {
  constructor(status, code, message, details) { super(message); this.status = status; this.code = code; this.details = details ?? []; }
}

async function request(method, path, body) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method, credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fino' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'network', 'Sem conexão com o servidor. Verifique sua internet e tente de novo.');
  }
  if (res.status === 204) return null;
  let data = null;
  try { data = await res.json(); } catch { /* resposta sem corpo JSON */ }
  if (!res.ok) {
    const e = data?.error;
    if (res.status === 401 && !path.startsWith('/auth/')) { location.href = '/?login=1'; }
    throw new ApiError(res.status, e?.code ?? 'unknown', e?.message ?? 'Não foi possível concluir a ação.', e?.details);
  }
  return data;
}

export const api = {
  get: (p) => request('GET', p), post: (p, b = {}) => request('POST', p, b),
  put: (p, b) => request('PUT', p, b), patch: (p, b) => request('PATCH', p, b), del: (p) => request('DELETE', p),
};
