/**
 * Central API client for Nautilus Web Interface
 * Handles JWT Bearer auth, automatic retry with exponential backoff,
 * and structured error objects.
 */
import { API_CONFIG } from '../config';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly detail?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

function getAuthHeaders(): Record<string, string> {
  const token = localStorage.getItem('nautilus_token');
  if (token) {
    return { Authorization: `Bearer ${token}` };
  }
  return {};
}

/** Clear session and dispatch event so App can transition to LoginPage without hard reload */
function handleUnauthorized(): void {
  localStorage.removeItem('nautilus_token');
  localStorage.removeItem('nautilus_role');
  // Dispatch a custom event — App.tsx listens for this to trigger re-render
  window.dispatchEvent(new CustomEvent('nautilus:unauthorized'));
}

function isAbortError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  if (err && typeof err === 'object' && 'name' in err && (err as { name: string }).name === 'AbortError') {
    return true;
  }
  return false;
}

/** Browser fetch() network failures (often literally "Failed to fetch"). */
function isLikelyFetchNetworkError(err: unknown): boolean {
  if (!(err instanceof TypeError)) return false;
  const m = String(err.message || '').toLowerCase();
  return m.includes('fetch') || m.includes('network') || m.includes('load failed');
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  retries = 2,
  timeoutMs = API_CONFIG.TIMEOUT,
): Promise<T> {
  const url = `${API_CONFIG.NAUTILUS_API_URL}${path}`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...getAuthHeaders(),
  };

  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      if (!response.ok) {
        // Token expired or invalid — redirect to login immediately
        if (response.status === 401) {
          handleUnauthorized();
          throw new ApiError(401, 'Session expired. Please log in again.');
        }

        const text = await response.text();
        let detail: string | undefined;
        try {
          detail = JSON.parse(text)?.detail;
        } catch {
          detail = text;
        }
        // 4xx errors are not retried — they indicate client errors
        if (response.status < 500) {
          throw new ApiError(response.status, `HTTP ${response.status}`, detail);
        }
        lastError = new ApiError(response.status, `HTTP ${response.status}`, detail);
      } else {
        return response.json() as Promise<T>;
      }
    } catch (err) {
      if (err instanceof ApiError && err.status < 500) throw err;
      if (isAbortError(err)) {
        throw new ApiError(
          408,
          'Request timed out (client limit exceeded).',
          'The request was aborted because it exceeded the browser timeout — common for long backtests. Retry with Demo mode, fewer bars / shorter date range, or use a longer timeout for this endpoint.',
        );
      }
      if (isLikelyFetchNetworkError(err)) {
        lastError = new ApiError(
          502,
          'Network fetch failed',
          'The browser could not complete the HTTP request (backend unreachable, CORS, TLS, or the dev proxy closed a long connection). If you use npm run dev, restart it after changing Vite proxy timeouts; confirm http://127.0.0.1:8000/docs loads.',
        );
      } else {
        lastError = err;
      }
    } finally {
      clearTimeout(timer);
    }

    // Exponential backoff before retry (skip after last attempt)
    if (attempt < retries) {
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    }
  }

  throw lastError ?? new Error('Request failed');
}

export type ApiRequestOptions = {
  /** Override default 30s client timeout (use for long-running backtests, etc.) */
  timeoutMs?: number;
};

const api = {
  get: <T>(path: string, options?: ApiRequestOptions) =>
    request<T>('GET', path, undefined, 2, options?.timeoutMs ?? API_CONFIG.TIMEOUT),
  post: <T>(path: string, body?: unknown, options?: ApiRequestOptions) =>
    request<T>('POST', path, body, 2, options?.timeoutMs ?? API_CONFIG.TIMEOUT),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body),
  delete: <T>(path: string) => request<T>('DELETE', path),
  /** Fire-and-forget: returns null on failure instead of throwing */
  safeGet: async <T>(path: string, fallback: T): Promise<T> => {
    try {
      return await request<T>('GET', path);
    } catch {
      return fallback;
    }
  },
};

export default api;
