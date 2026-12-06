import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import { runMigrations } from './store/migrations';
import { requestPersistentStorage } from './lib/persist';

// Bring stored data up to the current format before anything reads it, and ask the browser
// not to evict the register under storage pressure.
runMigrations();
requestPersistentStorage();

const container = document.getElementById('root');
if (!container) throw new Error('Root element #root is missing from index.html');

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
