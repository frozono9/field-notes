/* Offline app shell. Cache-first for same-origin GETs; nothing cross-origin
 * is ever fetched or cached. Bump CACHE_VERSION on every deploy. */
const CACHE_VERSION = 'field-notes-v18';
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './src/styles.css',
  './src/app.js',
  './src/notes-store.js',
  './src/capture-store.js',
  './src/armed-engine.js',
  './src/gibberish.js',
  './src/fallback.js',
  './src/keyboard.js',
  './src/text.js',
  './src/words.js',
  './src/plain-editor.js',
  './src/sample-notes.js',
  './src/stamp.js',
  './icons/icon.svg',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then(cache => cache.addAll(ASSETS.map(url => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('field-notes-') && k !== CACHE_VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      caches.open(CACHE_VERSION).then(cache =>
        cache.match('./index.html').then(hit => hit || fetch(req)).catch(() => cache.match('./index.html'))
      )
    );
    return;
  }

  event.respondWith(
    caches.open(CACHE_VERSION).then(cache =>
      cache.match(req, { ignoreSearch: true }).then(hit => {
        if (hit) return hit;
        return fetch(req).then(res => {
          if (res && res.ok && res.type === 'basic') cache.put(req, res.clone());
          return res;
        });
      })
    )
  );
});
