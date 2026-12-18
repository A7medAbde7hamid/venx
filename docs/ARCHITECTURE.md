# Architecture

## Layers

- `index.html` + `css/*` + `js/*` — the whole UI, no framework.
- `js/main.js` — router, action dispatch, player wiring, theme application.
- `js/views.js` — every screen's markup (library, album, artist, search,
  settings, sheets). A virtual list (`VList`) draws only the visible rows.
- `js/library.js` — the library model: import, folders, albums, mixes, edits.
- `js/player.js` — queue, shuffle/repeat, sleep timer, speed, volume. Uses the
  native bridge on Android, an `<audio>` element elsewhere.
- `js/native.js` — the Capacitor bridge (`VenxMedia`).
- `js/lyrics.js` / `js/lyrics-ui.js` / `js/lyrics-page.js` — lyrics lookup,
  cache, the full-screen page and the timing tools.
- `js/diag.js` — snapshots, upgrade checks, crash log, summaries.

## Android side

- `MainActivity` registers `VenxMediaPlugin`.
- `MediaPlaybackService` (Media3 `MediaSessionService`) owns one ExoPlayer, the
  `MediaSession`, the notification channel and the foreground service.
- `VenxMediaPlugin` bridges JS to the session through a `MediaController`
  (service started by the connection, not by a race), and also does media-db
  scanning, artwork sampling, equaliser, crash log.

## Data

IndexedDB `venx`: `tracks`, `art`, `lyrics`, `sources`, `playlists`, `meta`,
`settings`. Schema version 1, unchanged since the first build.

## Verification

`js/diag.js` records what the app can prove about itself; Settings → Device
check renders it. Browser harness scripts live in the development sandbox, not
in this repo.


## The service worker, and why it must never serve a new build from an old cache

`sw.js` caches the app shell so the player opens offline. That cache is keyed by
`VERSION`. Two rules follow, and both have already caused a false report once:

1. **The installed app does not use the service worker at all.** `boot()` checks
   `window.Capacitor.isNativePlatform()` and skips registration there. The APK
   already ships its files locally; a second cache on top of them only means a
   new APK can run last week's code.
2. **Any change to a cached file must bump `VERSION`.** If the version does not
   change, the browser keeps the old bytes and the change appears not to exist,
   which reads exactly like a bug that was never fixed.

When a screen looks unchanged after a build, check this before debugging the
screen: open the page in a fresh profile, or bump `VERSION` and reload.
