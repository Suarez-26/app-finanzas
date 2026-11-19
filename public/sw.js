// Service worker mínimo: permite instalar la app y abrir la interfaz sin conexión.
// Los datos (/api) siempre van a la red.
const CACHE = 'finanzas-v6';
const SHELL = ['/', '/styles.css', '/app.js', '/plan-periods.js', '/widget.html', '/manifest.webmanifest', '/bolsillo-logo-192.png', '/bolsillo-logo-512.png', '/fonts/inter.woff2', '/fonts/space-grotesk.woff2'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => /^finanzas-v\d+$/.test(key) && key !== CACHE).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !SHELL.includes(url.pathname)) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok && res.headers.get('content-type')?.includes('text/html') === (url.pathname === '/' || url.pathname === '/widget.html')) {
          const copy = res.clone();
          e.waitUntil(caches.open(CACHE).then((cache) => cache.put(url.pathname, copy)));
        }
        return res;
      })
      .catch(async (error) => {
        const cache = await caches.open(CACHE);
        const cached = await cache.match(url.pathname);
        if (cached) return cached;
        throw error;
      })
  );
});
