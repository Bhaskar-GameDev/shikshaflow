/// <reference types="vitest" />
import { readFileSync } from 'node:fs';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { configDefaults } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { serviceWorkerPlugin } from './build/serviceWorker';

// `npm run build`        -> standard multi-file production build in dist/
// `npm run build:single` -> one self-contained dist-single/index.html that runs offline from a pen drive

/**
 * Mounts the school server (server/app.ts) at /api in `npm run dev` and `npm run preview`, the
 * same code Vercel runs from api/router.ts. It is only mounted when a database is configured
 * (DATABASE_URL) or SHIKSHAFLOW_DEV_MEMORY=1; otherwise the app runs in phone-only mode.
 */
function schoolServer(mode: string): Plugin {
  const env = { ...process.env, ...loadEnv(mode, process.cwd(), '') };
  const enabled = !!env.DATABASE_URL || env.SHIKSHAFLOW_DEV_MEMORY === '1';
  const mount = async (use: (fn: never) => void): Promise<void> => {
    if (!enabled) return;
    const [{ serverFromEnv }, { nodeMiddleware }] = await Promise.all([import('./server/config'), import('./server/node')]);
    use(nodeMiddleware(serverFromEnv(env)) as never);
  };
  return {
    name: 'shikshaflow-school-server',
    configureServer: (server) => mount((fn) => server.middlewares.use(fn)),
    configurePreviewServer: (server) => mount((fn) => server.middlewares.use(fn)),
  };
}

/** `npm run preview` sends the same security headers as production (vercel.json), so CSP problems show up locally. */
function productionHeaders(): Record<string, string> {
  const v = JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf8')) as { headers: { source: string; headers: { key: string; value: string }[] }[] };
  const all = v.headers.find((h) => h.source === '/(.*)');
  return Object.fromEntries((all?.headers ?? []).filter((h) => h.key !== 'Strict-Transport-Security').map((h) => [h.key, h.value]));
}

export default defineConfig(({ mode }) => ({
  plugins: mode === 'single' ? [react(), viteSingleFile()] : [react(), schoolServer(mode), serviceWorkerPlugin()],
  // Dev and preview servers forward /sarvam-api to Sarvam, so the browser never makes a cross-site
  // call that Sarvam might block (CORS). The key still travels in the request header only.
  server: { proxy: { '/sarvam-api': { target: 'https://api.sarvam.ai', changeOrigin: true, rewrite: (p) => p.replace(/^\/sarvam-api/, '') } } },
  preview: { headers: productionHeaders(), proxy: { '/sarvam-api': { target: 'https://api.sarvam.ai', changeOrigin: true, rewrite: (p) => p.replace(/^\/sarvam-api/, '') } } },
  // The assessment evidence under docs/ holds one-off audit scripts, not part of the test suite.
  test: { exclude: [...configDefaults.exclude, 'docs/**'] },
  build: {
    outDir: mode === 'single' ? 'dist-single' : 'dist',
    chunkSizeWarningLimit: 1200,
  },
}));
