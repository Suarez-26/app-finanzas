// Service worker mínimo: permite instalar la app y abrir la interfaz sin conexión.
// Los datos (/api) siempre van a la red.
const CACHE = 'finanzas-v11';
const HTML_TIMEOUT_MS = 4500;
// Las librerías del rediseño viven en /vendor (ver scripts/vendor.mjs) para que la app abra sin conexión y sin CDN.
const VENDOR = ['/vendor/open-props.css', '/vendor/motion.js', '/vendor/chart.js', '/vendor/auto-animate.js', '/vendor/icons.js',
  '/vendor/esm-env.js', '/vendor/number-flow/index.mjs', '/vendor/number-flow/lite.mjs', '/vendor/number-flow/csp.mjs',
  '/vendor/number-flow/plugins.mjs', '/vendor/number-flow/group.mjs', '/vendor/number-flow/ssr-DvIINv8w.mjs'];
const SHELL = ['/', '/theme-init.js', '/styles.css', '/format.js', '/lists-math.js', '/preview.js', '/charts.js', '/app.js',
  '/texts.js', '/feedback.js', '/plan-periods.js', '/widget.html', '/widget.js',
  '/manifest.webmanifest', '/bolsillo-logo-192.png', '/bolsillo-logo-512.png', '/fonts/inter.woff2', '/fonts/space-grotesk.woff2', ...VENDOR];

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

async function networkFirstHtml(event, cacheKey) {
  const cache = await caches.open(CACHE);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HTML_TIMEOUT_MS);
  try {
    const res = await fetch(event.request, { signal: controller.signal });
    clearTimeout(timer);
    if (res.status >= 500) {
      const cached = await cache.match(cacheKey);
      if (cached) return cached;
      return res;
    }
    if (res.ok && res.headers.get('content-type')?.includes('text/html')) {
      event.waitUntil(cache.put(cacheKey, res.clone()));
    }
    return res;
  } catch (error) {
    clearTimeout(timer);
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
    throw error;
  }
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !SHELL.includes(url.pathname)) return;
  const isHtml = e.request.mode === 'navigate' || url.pathname === '/' || url.pathname === '/widget.html';
  if (isHtml) {
    e.respondWith(networkFirstHtml(e, url.pathname));
    return;
  }
  e.respondWith(
    fetch(e.request)
      .then(async (res) => {
        if (res.status >= 500) {
          const cached = await caches.open(CACHE).then((cache) => cache.match(url.pathname));
          if (cached) return cached;
        }
        if (res.ok && !res.headers.get('content-type')?.includes('text/html')) {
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
