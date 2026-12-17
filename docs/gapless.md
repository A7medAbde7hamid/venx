# Gapless playback — implementation note

Written before the work, so it is done deliberately rather than blind.

## Why it is not a small change

Playback today is one staged file at a time: JS picks the next track, the native
side copies it into app cache, calls `load()`, and ExoPlayer plays a single
`MediaItem`. When the item ends, ExoPlayer fires an event and JS decides what
comes next. Every gap the user hears is that round trip.

ExoPlayer only plays seamlessly when it owns a queue of items. So gapless means
handing the queue to the native player and letting it advance by itself. That
moves the source of truth for "what is playing" from JS to Java, which is why it
touches shuffle, repeat, queue reordering and the now-playing UI at once.

## Shape of the change

1. Native: `setPlaylist(items, startIndex)` builds `MediaItem`s from the
   content URIs already stored on each track, calls `player.setMediaItems(...)`
   then `prepare()`. Add `playIndex`, `next`, `prev` that map to
   `seekToNextMediaItem` / `seekToPreviousMediaItem`.
2. Native: register a `Player.Listener` for `onMediaItemTransition` and
   `notifyListeners("itemChanged", { index })`.
3. JS: when gapless is on, `setQueue` calls `setPlaylist` and skips staging.
   `next`/`prev` call the native methods. On `itemChanged`, JS updates
   `player.index`, records the play, and emits `track` so the UI follows.
4. Shuffle and repeat stay in JS: rebuild the playlist and call `setPlaylist`
   again whenever the order changes. Do not try to map them onto ExoPlayer's
   own shuffle and repeat modes, or the two will disagree.
5. Gate it: a `gapless` setting, default off, surfaced in Settings as
   experimental. If `setPlaylist` throws or the service is missing, fall back to
   the staged path for the rest of the session and tell the user once.

## Status

Native half is in place and compiles: `setPlaylist`, `skipToIndex`, an
`itemChanged` event from `onMediaItemTransition`, plus JS wrappers in
`js/native.js`. Nothing calls them yet, so playback is exactly as it was.
Remaining work is the JS side: gate on a `gapless` setting (default off), route
`setQueue`, `next` and `prev` through the native queue when it is on, sync
`player.index` from `itemChanged`, rebuild the playlist when shuffle or repeat
changes the order, and fall back to the staged path if `setPlaylist` fails.

## What must be verified on a device before it ships to him

- A gap-free transition on two consecutive MP3s from his own library.
- Next, previous and seek still land on the right track and the UI agrees.
- Shuffle on, then skip three times: the order shown equals the order played.
- A track that fails to decode does not stop the whole queue.
- Headset and lock-screen controls still work after the transition.

## Replay gain

Separate, smaller job, and it needs a tag reader rather than a player change:
MediaStore does not expose `REPLAYGAIN_TRACK_GAIN`, so the native scan has to
read the tags itself (ID3v2 TXXX / Vorbis comment) and return a gain value per
track. Apply it as a volume multiplier on the player, with a per-album option,
and leave it off by default until it is measured on his files.
