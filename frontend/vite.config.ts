import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { defineConfig } from "vite";

/**
 * Dev / preview proxy must stay open for long requests (real-data backtests).
 * Keep in sync with `BACKTEST_CLIENT_TIMEOUT_MS` in `src/pages/BacktestingPage.tsx`
 * (browser fetch timeout). A short proxy timeout causes the connection to drop and the
 * UI shows "Failed to fetch" even while uvicorn is still working.
 */
const API_PROXY_TIMEOUT_MS = 660_000;

const apiProxy = {
  target: "http://127.0.0.1:8000",
  changeOrigin: true,
  timeout: API_PROXY_TIMEOUT_MS,
  proxyTimeout: API_PROXY_TIMEOUT_MS,
};

const wsProxy = {
  target: "ws://127.0.0.1:8000",
  ws: true,
  changeOrigin: true,
};

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // Same-origin /api and /ws → avoids CORS when the UI is opened on the Vite port only.
    proxy: {
      "/api": apiProxy,
      "/ws": wsProxy,
    },
  },
  preview: {
    // `vite preview` does not reuse `server.proxy` — duplicate so production builds can be tested locally.
    proxy: {
      "/api": apiProxy,
      "/ws": wsProxy,
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
