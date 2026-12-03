export function getApiBase(): string {
  if (typeof window !== 'undefined') {
    if (window.location.pathname.startsWith('/wifi')) {
      return '/wifi/api';
    }
    if (window.location.pathname.startsWith('/karyawan')) {
      return '/karyawan/api';
    }
  }
  return '/api';
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(`${getApiBase()}${path}`, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Permintaan gagal (${res.status})`);
  }
  return data as T;
}
