import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

// `npm run build`        -> standard multi-file production build in dist/
// `npm run build:single` -> one self-contained dist-single/index.html that runs offline from a pen drive
export default defineConfig(({ mode }) => ({
  plugins: mode === 'single' ? [react(), viteSingleFile()] : [react()],
  // Dev and preview servers forward /sarvam-api to Sarvam, so the browser never makes a cross-site
  // call that Sarvam might block (CORS). The key still travels in the request header only.
  server: { proxy: { '/sarvam-api': { target: 'https://api.sarvam.ai', changeOrigin: true, rewrite: (p) => p.replace(/^\/sarvam-api/, '') } } },
  preview: { proxy: { '/sarvam-api': { target: 'https://api.sarvam.ai', changeOrigin: true, rewrite: (p) => p.replace(/^\/sarvam-api/, '') } } },
  build: {
    outDir: mode === 'single' ? 'dist-single' : 'dist',
    chunkSizeWarningLimit: 1200,
  },
}));
