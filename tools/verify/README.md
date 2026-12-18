# Verification scripts

Browser checks at phone size (390x844, DPR 3) against a running copy of the app.
They are how the numbers in `docs/STATUS.md` were produced. They do not replace
a device; they catch the things a device would catch in the UI.

Run them with a static server on the app root and a Chrome available to
puppeteer-core:

    python3 -m http.server 8129 &
    node tools/verify/smoke.mjs "http://localhost:8129/?demo=1"

- `smoke.mjs` — routes, play/pause/next/resume, queue sheet, console errors.
- `audit.mjs` — every route, album and artist pages, search.
- `scroll590.mjs` — seeds 600 tracks, taps a row deep in the list, checks the
  row does not move.
- `untagged.mjs` — numeric titles take the folder name, real titles untouched.
- `devcheck.mjs` — Device check renders its lines.
- `lyrpage.mjs` — the lyrics page opens from the artwork, the sung line is at
  the vertical middle.
- `motion2.mjs` — the drift runs while playing, stops on pause, and the switch
  turns it off.

Every script prints JSON. A non-empty `errs` array is a failure.
