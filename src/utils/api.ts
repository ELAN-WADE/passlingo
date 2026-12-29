const RAW_API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim() ?? '';
const RAW_WS_BASE = (import.meta.env.VITE_WS_BASE_URL as string | undefined)?.trim() ?? '';

export function buildApiUrl(path: string): string {
  if (!RAW_API_BASE || /^https?:\/\//i.test(path)) return path;
  const base = RAW_API_BASE.replace(/\/+$/, '');
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${base}${normalizedPath}`;
}

export function buildLiveTranslateWsUrl(): string {
  if (RAW_WS_BASE) {
    const base = RAW_WS_BASE.replace(/\/+$/, '');
    return base.endsWith('/live-translate') ? base : `${base}/live-translate`;
  }
  if (RAW_API_BASE) {
    const wsBase = RAW_API_BASE.replace(/\/+$/, '')
      .replace(/^https:\/\//i, 'wss://')
      .replace(/^http:\/\//i, 'ws://');
    return `${wsBase}/live-translate`;
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/live-translate`;
}

// Session bearer token held strictly in JS memory (never localStorage/sessionStorage).
let authToken: string | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export class ApiError extends Error {
  readonly code?: string;
  readonly status: number;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }
  let response: Response;
  try {
    response = await fetch(buildApiUrl(path), { ...options, headers });
  } catch {
    throw new ApiError(
      'Unable to reach the Passlingo API server. Make sure your backend is running and VITE_API_BASE_URL is configured.',
      0,
      'API_UNAVAILABLE',
    );
  }

  const contentType = response.headers.get('content-type') ?? '';
  const isJson = contentType.toLowerCase().includes('application/json');

  if (!isJson) {
    if (!response.ok) {
      throw new ApiError(
        'Backend API endpoint not found. Deploy the Node server and set VITE_API_BASE_URL in your hosting settings.',
        response.status,
        'API_UNAVAILABLE',
      );
    }
    throw new ApiError(
      'Received an invalid non-JSON response from the API. Check VITE_API_BASE_URL and backend routing.',
      response.status,
      'API_UNAVAILABLE',
    );
  }

  const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok) {
    throw new ApiError(
      typeof data?.error === 'string' ? data.error : `Request failed (${response.status})`,
      response.status,
      typeof data?.code === 'string' ? data.code : undefined,
    );
  }
  if (!data || typeof data !== 'object') {
    throw new ApiError('Received an empty response from the API.', response.status, 'API_UNAVAILABLE');
  }
  return data as T;
}
