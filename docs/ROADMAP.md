# Roadmap

Ordered by what a person would notice first, not by what is easy.

## Now

- Playback that survives a locked screen, with a real media notification and
  lock-screen controls. Verified by the app itself, not by hope.
- A launch self-check that records playback, session and notification state.

## Next

- Untagged titles named from their folder.
- One language rule across the app.
- The motion-while-playing branch merged into a coherent build.
- The browser harness moved into the repo.

## Later

- Gapless playback, after the device checks in `docs/gapless.md`.
- Import from other players' exports, end to end.
- Equaliser verification on a device.

## Never

- Pulling tracks out of Spotify, Anghami or YouTube Music.
- Ads, accounts, analytics, or anything leaving the phone except the lyrics
  lookup.

## Where the list stands (0.2.43)

Done and verified in the browser: Arabic pass, call recordings hidden, covers
for tracks that have none, catalog search with previews, link download, open
catalog, folders, library audit, bulk metadata and cover editing, backup and
restore through the share sheet, duplicates, .lrc import, mixes, story image,
speed at 600 tracks, coverless placeholder, measured loudness job.

Proven on the device: background playback and the lock-screen card (0.2.26,
confirmed by Ahmed with a screenshot of the shade).

Not started, and cannot be finished without him: Google Drive import (needs his
authorisation), transfer from a computer over Wi-Fi, auto-play on headphone or
Bluetooth connect (both need a device pass).
