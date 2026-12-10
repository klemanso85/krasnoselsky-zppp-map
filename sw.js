'use strict';

const APP_CACHE = 'zppp-map-app-v2';
const DATA_CACHE = 'zppp-map-data-v2';
const TILE_CACHE = 'zppp-map-tiles-v2';
const MAX_TILE_ENTRIES = 250;

const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './editor.js',
  './manifest.webmanifest',
  './assets/favicon.svg',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './vendor/leaflet/leaflet.css',
  './vendor/leaflet/leaflet.js',
  './vendor/leaflet/images/marker-icon.png',
  './vendor/leaflet/images/marker-icon-2x.png',
  './vendor/leaflet/images/marker-shadow.png',
  './vendor/markercluster/MarkerCluster.css',
  './vendor/markercluster/MarkerCluster.Default.css',
  './vendor/markercluster/leaflet.markercluster.js',
  './vendor/qrcode/qrcode.js',
];

const DATA_ASSETS = [
  './data/shelters.json',
  './data/addresses.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    Promise.all([
      caches.open(APP_CACHE).then((cache) => cache.addAll(APP_SHELL_ASSETS)),
      caches.open(DATA_CACHE).then((cache) => cache.addAll(DATA_ASSETS)),
    ]).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  const keep = new Set([APP_CACHE, DATA_CACHE, TILE_CACHE]);
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function trimTileCache() {
  const cache = await caches.open(TILE_CACHE);
  const keys = await cache.keys();
  if (keys.length > MAX_TILE_ENTRIES) {
    const removeCount = keys.length - MAX_TILE_ENTRIES;
    await Promise.all(keys.slice(0, removeCount).map((req) => cache.delete(req)));
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Skip external routing / geocoding / GitHub API calls from SW caching
  if (
    url.hostname === 'nominatim.openstreetmap.org' ||
    url.hostname === 'routing.openstreetmap.de' ||
    url.hostname === 'router.project-osrm.org' ||
    url.hostname === 'api.github.com'
  ) {
    return;
  }

  // Bounded cache-first for OSM map tiles
  if (url.hostname.endsWith('tile.openstreetmap.org')) {
    event.respondWith(
      caches.open(TILE_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        try {
          const resp = await fetch(request);
          if (resp && resp.ok) {
            await cache.put(request, resp.clone());
            trimTileCache();
          }
          return resp;
        } catch (err) {
          return cached || Response.error();
        }
      })
    );
    return;
  }

  // Only handle same-origin requests beyond this point
  if (url.origin !== self.location.origin) return;

  // Network-first with cache fallback for shelter & address JSON datasets
  if (url.pathname.includes('/data/') && url.pathname.endsWith('.json')) {
    event.respondWith(
      caches.open(DATA_CACHE).then(async (cache) => {
        try {
          const resp = await fetch(request);
          if (resp && resp.ok) {
            await cache.put(request, resp.clone());
          }
          return resp;
        } catch (_) {
          const cached = await cache.match(request);
          return cached || Response.error();
        }
      })
    );
    return;
  }

  // Stale-while-revalidate for app shell assets
  event.respondWith(
    caches.open(APP_CACHE).then(async (cache) => {
      const cached = await cache.match(request, { ignoreSearch: true });
      const fetchPromise = fetch(request)
        .then((resp) => {
          if (resp && resp.ok) {
            cache.put(request, resp.clone());
          }
          return resp;
        })
        .catch(() => null);
      return cached || (await fetchPromise) || caches.match('./index.html');
    })
  );
});
