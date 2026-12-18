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
