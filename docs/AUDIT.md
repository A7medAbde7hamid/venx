# Project audit

Audited 18 Dec, against the app as it behaves, not as the docs describe it.
Everything below was either seen in the browser build at phone size, read from
the code, or is explicitly marked unverified.

## What works, and works well

- The library at real size. 611 tracks, virtual list drawing ~30 rows, filters
  switching in about 400ms, chip counts correct. Tapping row 470 leaves the row
  under the finger, with and without the mini player showing.
- The screens: album, artist, folder, genre, playlist, search, favourites,
  recently played. All render, all route, no console errors.
- The now-playing screen: Samsung structure, circular cover, ring in its own
  band inside the screen, title/artist left with the heart right, transport with
  a loud accent play button, everything else in the overflow sheet.
- The lyrics page: full screen, sung line pinned to the vertical middle, lines
  fading with distance, per-line bidi, manual scroll pauses the follow.
- The background tint: whole app takes a dark tone from the current cover,
  crossfaded, contrast 17:1 on body text.
- Lyrics lookup and caching, including the rule that a failed lookup never
  overwrites lyrics already stored.

## What is broken or unproven

1. **Playback survival.** The one that matters. Native playback, the media
   session and the notification all exist, but none of it is verified on a
   phone, and the failure mode when it breaks is silent: the app falls back to
   WebView audio, which stops the moment the screen locks. This is P1.
2. **The app cannot prove its own state.** Every device question currently ends
   in asking a person to open a screen. That is backwards, and it is why the
   playback question has stayed open for hours. P1.
3. **Untagged library.** Titles like "1" and "2" with "<unknown>" artists. The
   folder name is the only real information, and it is used for albums but not
   for titles.
4. **Language.** English and Arabic are mixed screen by screen with no rule.
5. **No checks in the repo.** The harness that produced every number above lives
   in a sandbox directory, so nothing runs on the next change.

## What looks homemade

- The ring earlier: it hugged a square cover and put a handle on the artwork.
  Fixed by making the cover a circle and moving the ring into its own band.
- The seek bar earlier: it collapsed to zero width, leaving a stray dot. Fixed.
- The settings preview earlier: a floating control in empty space with a
  sentence underneath explaining it. Replaced with a phone frame.
- Instruction text on the player ("DRAG THE RING TO SCRUB"). Removed.

## Prioritized next work

1. A launch self-check that records playback facts the app can prove: service
   started, session active, notification posted, audio focus held, playback
   still running after the activity is backgrounded. Written to a log the app
   shows in Device check, and readable without anyone pressing anything.
2. Whatever that self-check says about playback, fix, then verify the same way.
3. Untagged titles: use the folder name when the title is only digits.
4. Move the browser harness into the repo so it runs on every change.
5. One language rule for the whole app.
6. Gapless, only after the device checks in `docs/gapless.md`.

## How this was checked

Browser build at 390x844, device pixel ratio 3, against the demo library and a
seeded 611-track library. Measurements are read from computed layout and DOM
state, not from screenshots alone. No claim in this audit comes from running the
APK, because it cannot be run here.
