import type { Plugin } from 'vite';

/**
 * Offline shell (SF-33). After the first visit the app opens with no connection: a hosted build
 * used to show a blank page when reloaded offline. Generated at build time so it lists the exact
 * hashed files of this build. Nothing from /api is ever cached: registers live in localStorage and
 * on the school server, not in the HTTP cache.
 */
export function serviceWorkerSource(files: string[], version: string): string {
  return `/* ShikshaFlow service worker, build ${version} */
const CACHE = 'shikshaflow-${version}';
const SHELL = ${JSON.stringify(['/', ...files.map((f) => '/' + f)])};

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // Keep the previous build's files too: a page opened before this update may still ask for them.
    const names = (await caches.keys()).filter((n) => n.startsWith('shikshaflow-') && n !== CACHE).sort();
    await Promise.all(names.slice(0, -1).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/sarvam-api/')) return;

  if (req.mode === 'navigate') {
    // The page itself: newest from the network when there is one, otherwise the saved copy.
    event.respondWith((async () => {
      try {
        const fresh = await fetch(req);
        if (fresh.ok) (await caches.open(CACHE)).put('/', fresh.clone());
        return fresh;
      } catch {
        return (await caches.match('/', { ignoreVary: true })) || Response.error();
      }
    })());
    return;
  }

  // Build files have content hashes in their names, so a saved copy is always the right one.
  event.respondWith((async () => {
    // ignoreVary: module scripts are requested with an Origin header that the precache request lacked.
    const hit = await caches.match(req, { ignoreVary: true });
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok && url.pathname.startsWith('/assets/')) (await caches.open(CACHE)).put(req, res.clone());
    return res;
  })());
});
`;
}

export function serviceWorkerPlugin(): Plugin {
  return {
    name: 'shikshaflow-service-worker',
    apply: 'build',
    generateBundle(_options, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map') && f !== 'sw.js');
      const version = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: serviceWorkerSource(files, version) });
    },
  };
}
