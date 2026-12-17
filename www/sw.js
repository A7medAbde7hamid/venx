// Venx service worker. App shell cache-first, so the player opens offline.
// Nothing from the user's library is ever cached here: audio is read from disk
// through file handles, and lyrics live in IndexedDB.
const VERSION = 'venx-v2';
const SHELL = [
  './', './index.html', './manifest.webmanifest',
  './css/app.css', './css/themes.css', './css/lyrics.css',
  './js/main.js', './js/db.js', './js/ui.js', './js/tags.js', './js/library.js',
  './js/player.js', './js/views.js', './js/native.js', './js/playlists-import.js', './js/lyrics.js', './js/lyrics-ui.js', './js/seek.js',
  './fonts/inter-tight.woff2', './fonts/instrument-serif.woff2', './fonts/instrument-serif-italic.woff2',
  './icons/icon-192.png', './icons/icon-512.png', './icons/favicon.svg',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) =>
    Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))
  ).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // lyrics API etc: straight to network

  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) {
      // refresh in the background so the next launch has the new build
      fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); }).catch(() => {});
      return hit;
    }
    try {
      const res = await fetch(req);
      if (res.ok && (req.destination === 'document' || url.pathname.match(/\.(css|js|woff2|png|svg|json)$/))) {
        cache.put(req, res.clone());
      }
      return res;
    } catch {
      if (req.mode === 'navigate') return cache.match('./index.html');
      throw new Error('offline');
    }
  })());
});
