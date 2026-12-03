const CACHE_NAME = /*__CACHE_VERSION__*/ 'quietsuite-pwa-dev';
const PRECACHE_URLS = /*__PRECACHE_URLS__*/ [
  './',
  './index.html',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './icons/icon-192.svg',
  './icons/icon-512.svg'
];

const SCOPE_URL = new URL(self.registration.scope);
const INDEX_URL = new URL('./index.html', SCOPE_URL).href;
const MANIFEST_URL = new URL('./manifest.json', SCOPE_URL).href;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          PRECACHE_URLS.map(async (rel) => {
            const fullUrl = new URL(rel, SCOPE_URL).href;
            const res = await fetch(new Request(fullUrl, { cache: 'reload' }));
            if (res && res.ok) {
              await cache.put(fullUrl, res);
            }
          })
        )
      )
      .catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== SCOPE_URL.origin) return;

  const relPath = url.pathname.startsWith(SCOPE_URL.pathname)
    ? url.pathname.slice(SCOPE_URL.pathname.length)
    : url.pathname.replace(/^\/+/, '');

  if (relPath.startsWith('api/') || relPath === 'sw.js') {
    return;
  }

  // Always prefer fresh manifest online; fallback to cached manifest offline
  if (relPath === 'manifest.json') {
    event.respondWith(
      fetch(new Request(request, { cache: 'no-store' })).catch(() =>
        caches.match(MANIFEST_URL, { ignoreSearch: true })
      )
    );
    return;
  }

  // Navigation requests: network-first when online, cached index.html when offline
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(new Request(request, { cache: 'no-store' }))
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(INDEX_URL, copy));
          }
          return res;
        })
        .catch(async () => (await caches.match(INDEX_URL)) || (await caches.match(SCOPE_URL.href)))
    );
    return;
  }

  // Hashed Vite assets under assets/ are cache-first for instant offline launch
  if (relPath.startsWith('assets/')) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((res) => {
            if (res && res.status === 200) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((c) => c.put(request, copy));
            }
            return res;
          })
      )
    );
    return;
  }

  // Same-origin static resources (icons, etc.): cache-first or network + update
  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((cached) => {
      const networkFetch = fetch(request)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(request, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});
