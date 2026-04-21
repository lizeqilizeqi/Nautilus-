// API Configuration
// In dev, empty VITE_* uses Vite proxy (vite.config.ts) → same port as the UI, no CORS issues.

function inferApiBase(): string {
  const v = import.meta.env.VITE_NAUTILUS_API_URL as string | undefined;
  if (v !== undefined && v !== "") return v;
  return import.meta.env.DEV ? "" : "http://127.0.0.1:8000";
}

function inferWsUrl(): string {
  const v = import.meta.env.VITE_WS_URL as string | undefined;
  if (v !== undefined && v !== "") return v;
  if (import.meta.env.DEV && typeof window !== "undefined") {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${window.location.host}`;
  }
  return "ws://127.0.0.1:8000";
}

export const API_CONFIG = {
  NAUTILUS_API_URL: inferApiBase(),
  ADMIN_DB_API_URL:
    (import.meta.env.VITE_ADMIN_DB_API_URL as string | undefined) || "http://127.0.0.1:8001",
  WS_URL: inferWsUrl(),
  TIMEOUT: 30000,
};

/** Browser login uses raw fetch — keep a sane upper bound so the UI cannot hang indefinitely. */
export const LOGIN_FETCH_TIMEOUT_MS = 20_000;

/** Full URL for API calls (dev: empty base → same-origin `/api/...` behind Vite proxy). */
export function resolveNautilusApiPath(path: string): string {
  const base = API_CONFIG.NAUTILUS_API_URL.replace(/\/$/, "");
  const normalized = path.startsWith("/") ? path : `/${path}`;
  if (!base) return normalized;
  return `${base}${normalized}`;
}

/** Human-readable target for the login footer (dev base is empty and looked confusing). */
export function getNautilusApiDisplayLabel(): string {
  if (API_CONFIG.NAUTILUS_API_URL) return API_CONFIG.NAUTILUS_API_URL;
  if (typeof window !== "undefined") {
    return `${window.location.origin}/api → http://127.0.0.1:8000`;
  }
  return "/api → http://127.0.0.1:8000";
}

export async function loadApiConfig(): Promise<void> {
  // no-op: config is resolved from environment variables at build time
}

export default API_CONFIG;
