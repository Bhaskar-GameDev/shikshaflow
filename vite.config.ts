/// <reference types="vitest" />
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { configDefaults } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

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

export default defineConfig(({ mode }) => ({
  plugins: mode === 'single' ? [react(), viteSingleFile()] : [react(), schoolServer(mode)],
  // Dev and preview servers forward /sarvam-api to Sarvam, so the browser never makes a cross-site
  // call that Sarvam might block (CORS). The key still travels in the request header only.
  server: { proxy: { '/sarvam-api': { target: 'https://api.sarvam.ai', changeOrigin: true, rewrite: (p) => p.replace(/^\/sarvam-api/, '') } } },
  preview: { proxy: { '/sarvam-api': { target: 'https://api.sarvam.ai', changeOrigin: true, rewrite: (p) => p.replace(/^\/sarvam-api/, '') } } },
  // The assessment evidence under docs/ holds one-off audit scripts, not part of the test suite.
  test: { exclude: [...configDefaults.exclude, 'docs/**'] },
  build: {
    outDir: mode === 'single' ? 'dist-single' : 'dist',
    chunkSizeWarningLimit: 1200,
  },
}));
