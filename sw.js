/* 크랙 라이브러리 — 오프라인 실행 지원 Service Worker */
const CACHE_NAME = 'crack-library-shell-v1';
const ASSETS = [
  './',
  './index.html',
  './mac.css',
  './app.css',
  './app.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './assets/sample_bookstore.jpg',
  './lib/parser.js',
  './lib/storage.js',
  './lib/stickers.js',
  './lib/standalone.js',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE_NAME).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then(res => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then(c => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request))
  );
});
