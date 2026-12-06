import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import { runMigrations } from './store/migrations';
import { requestPersistentStorage } from './lib/persist';
import { detectServer } from './lib/schoolServer';
import { preloadXlsx } from './lib/xlsxLoader';

// Bring stored data up to the current format before anything reads it, and ask the browser
// not to evict the register under storage pressure.
runMigrations();
requestPersistentStorage();

const container = document.getElementById('root');
if (!container) throw new Error('Root element #root is missing from index.html');

// Is there a school server behind this deployment? Decided once, before the first render, so the
// whole session runs in one mode. A static host (or the pen-drive build) answers in milliseconds.
void detectServer().finally(() => {
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  preloadXlsx();
});

// Offline shell for the hosted app (not the single-file pen-drive build, which is already one file).
if (import.meta.env.PROD && import.meta.env.MODE !== 'single' && 'serviceWorker' in navigator && /^https?:$/.test(window.location.protocol)) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}
