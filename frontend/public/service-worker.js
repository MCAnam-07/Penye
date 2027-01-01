/* eslint-disable no-restricted-globals */
/**
 * Penye Progressive Web App Service Worker
 *
 * Security & Resilience Invariants:
 * 1. Cache First for versioned static app assets (HTML, JS, CSS, fonts, icons).
 * 2. Network First with offline.html fallback for uncached navigation requests.
 * 3. NEVER caches OAuth endpoints, Google Apps Script API responses, or any request
 *    containing an Authorization header or credentials.
 * 4. NEVER clears IndexedDB or offline transaction queues during cache upgrades.
 */

const STATIC_CACHE_NAME = '__PENYE_CACHE_NAME__';
const PRECACHE_ASSETS = [
  /*__PENYE_PRECACHE_ASSETS__*/ './',
  './index.html',
  './offline.html',
  './manifest.webmanifest',
];

const NEVER_CACHE_HOSTS = [
  'script.googleapis.com',
  'accounts.google.com',
  'oauth2.googleapis.com',
  'www.googleapis.com',
];

function isSensitiveOrApiRequest(request) {
  if (request.method !== 'GET') return true;
  if (request.headers && request.headers.has('Authorization')) return true;
  try {
    const url = new URL(request.url);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;
    if (NEVER_CACHE_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith('.' + host))) {
      return true;
    }
    if (url.searchParams.has('access_token') || url.hash.includes('access_token')) {
      return true;
    }
  } catch {
    return true;
  }
  return false;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE_NAME)
      .then((cache) => {
        const list = Array.isArray(PRECACHE_ASSETS)
          ? PRECACHE_ASSETS
          : ['./', './index.html', './offline.html', './manifest.webmanifest'];
        return Promise.allSettled(
          list.map((assetUrl) =>
            cache.add(new Request(assetUrl, { cache: 'reload' })).catch(() => undefined)
          )
        );
      })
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
            .filter((key) => key.startsWith('penye-static-') && key !== STATIC_CACHE_NAME)
            .map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Strictly bypass cache for API calls, OAuth, non-GET, or authenticated requests
  if (isSensitiveOrApiRequest(request)) {
    return;
  }

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return;
  }

  // Navigation requests: Network First with cached app shell / offline.html fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok) {
            const copy = networkResponse.clone();
            caches.open(STATIC_CACHE_NAME).then((cache) => cache.put('./index.html', copy));
          }
          return networkResponse;
        })
        .catch(async () => {
          const cachedIndex = await caches.match('./index.html');
          if (cachedIndex) return cachedIndex;
          const cachedRoot = await caches.match('/');
          if (cachedRoot) return cachedRoot;
          const fallback = await caches.match('./offline.html');
          return (
            fallback ||
            new Response('Aplikasi sedang offline dan cache belum tersedia.', {
              status: 503,
              headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            })
          );
        })
    );
    return;
  }

  // Static app assets: Cache First with background cache population
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) {
        return cached;
      }
      return fetch(request)
        .then((networkResponse) => {
          if (
            networkResponse &&
            networkResponse.ok &&
            networkResponse.type === 'basic'
          ) {
            const copy = networkResponse.clone();
            caches.open(STATIC_CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return networkResponse;
        })
        .catch(() => caches.match('./offline.html'));
    })
  );
});
