export interface ApiError extends Error {
  status?: number;
  details?: unknown;
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, {
    ...init,
    headers,
    credentials: 'include',
  });

  const text = await res.text();
  const data = text ? JSON.parse(text) : null;

  if (!res.ok) {
    const err: ApiError = new Error(data?.error || data?.message || `Request failed (${res.status})`);
    err.status = res.status;
    err.details = data?.details;
    throw err;
  }

  return data as T;
}

export function getWebSocketUrl(): string {
  if (typeof window === 'undefined') return '';
  const apiEnv = process.env.NEXT_PUBLIC_API_URL;
  if (apiEnv) {
    return `${apiEnv.replace(/^http/, 'ws').replace(/\/$/, '')}/ws`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  // Behind Traefik on standard ports (80/443), /ws is routed on the same host
  if (!window.location.port || window.location.port === '80' || window.location.port === '443') {
    return `${proto}//${window.location.host}/ws`;
  }
  return `${proto}//${window.location.hostname}:4000/ws`;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(val >= 10 || idx === 0 ? 0 : 1)} ${units[idx]}`;
}
