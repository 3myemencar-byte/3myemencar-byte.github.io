/* 3M Yemen Car Care — offline-first service worker */
const CACHE_NAME = '3m-car-care-v20';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './privacy.html',
  './fonts/cairo.css',
  './fonts/cairo/cairo-arabic.woff2',
  './fonts/cairo/cairo-latin.woff2',
  './fonts/cairo/cairo-latin-ext.woff2',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './icons/watermark-logo.png',
  './icons/brand-wordmark.png',
  './js/main.js',
  './js/config.js',
  './js/core/utils.js',
  './js/core/db.js',
  './js/core/storage.js',
  './js/core/auth.js',
  './js/core/sync.js',
  './js/core/messaging.js',
  './js/ui/layout.js',
  './js/ui/login.js',
  './js/ui/exports.js',
  './js/ui/printing.js',
  './js/ui/responsive.js',
  './js/ui/payment-form.js',
  './js/pages/dashboard.js',
  './js/pages/invoices.js',
  './js/pages/deferred.js',
  './js/pages/customers.js',
  './js/pages/suppliers.js',
  './js/pages/expenses.js',
  './js/pages/workers.js',
  './js/pages/reports.js',
  './js/pages/migration.js',
  './js/pages/users.js',
  './js/pages/settings.js',
  './js/vendor/xlsx.full.min.js',
  './js/vendor/html2canvas.min.js',
  './js/vendor/jspdf.umd.min.js',
  './js/vendor/supabase.js',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      // addAll rejects the whole install if any single file 404s. Add
      // individually so a missing optional asset never breaks offline mode.
      .then(cache => Promise.all(APP_SHELL.map(file =>
        cache.add(file).catch(() => null)
      )))
  );
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(key => key.startsWith('3m-') && key !== CACHE_NAME).map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // never cache Supabase/Google APIs

  // App navigation: network-first with cached shell fallback.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then(response => {
          if (response.ok) caches.open(CACHE_NAME).then(cache => cache.put('./index.html', response.clone()));
          return response;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  // Static assets: cache-first, then network, updating the cache in the background.
  event.respondWith(
    caches.match(request).then(cached => {
      if (cached) {
        fetch(request).then(response => {
          if (response.ok) caches.open(CACHE_NAME).then(cache => cache.put(request, response.clone()));
        }).catch(() => {});
        return cached;
      }
      return fetch(request).then(response => {
        if (response.ok) caches.open(CACHE_NAME).then(cache => cache.put(request, response.clone()));
        return response;
      });
    })
  );
});
