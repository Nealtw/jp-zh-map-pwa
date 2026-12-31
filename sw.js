const CACHE_NAME = 'jp-zh-map-pwa-v5';

const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './style.css?v=3',
  './app.js?v=4',
  './manifest.json',
  './data/places.json',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Never cache Worker API, vector tiles, or third-party geocoding APIs
  if (
    url.pathname.startsWith('/api/') ||
    url.hostname === 'tiles.openfreemap.org' ||
    url.hostname === 'photon.komoot.io' ||
    url.hostname === 'nominatim.openstreetmap.org'
  ) {
    return;
  }

  // Network-first for all same-origin files so deployments show up immediately when online,
  // while still falling back to cache offline.
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          if (cached) return cached;
          if (request.mode === 'navigate') {
            return caches.match('./index.html');
          }
          return Response.error();
        })
    );
    return;
  }

  // Cache-first for immutable CDN library assets (unpkg MapLibre GL JS)
  if (url.hostname === 'unpkg.com') {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response && (response.ok || response.type === 'opaque')) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        });
      })
    );
  }
});
