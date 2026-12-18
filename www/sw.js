// Venx service worker. App shell cache-first, so the player opens offline.
// Nothing from the user's library is ever cached here: audio is read from disk
// through file handles, and lyrics live in IndexedDB.
const VERSION = 'venx-v5';
const SHELL = [
  './', './index.html', './manifest.webmanifest',
  './css/app.css', './css/themes.css', './css/lyrics.css', './css/familiar.css',
  './js/main.js', './js/db.js', './js/ui.js', './js/tags.js', './js/library.js',
  './js/player.js', './js/views.js', './js/native.js', './js/playlists-import.js', './js/lyrics.js', './js/lyrics-ui.js', './js/seek.js', './js/coverjob.js', './js/lyrics-page.js', './js/loudjob.js', './js/catalog.js', './js/story.js', './js/diag.js',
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
  if (url.origin !== location.origin) return;

  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    try {
      const res = await fetch(req);
      if (res && res.ok && (req.mode === 'navigate' || url.pathname.match(/\.(css|js|woff2|png|svg|json|webmanifest)$/))) {
        cache.put(req, res.clone());
      }
      return res;
    } catch {
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      if (req.mode === 'navigate') {
        const shell = await cache.match('./index.html');
        if (shell) return shell;
      }
      return new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } });
    }
  })());
});
