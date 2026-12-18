# Native playback: state and next steps

Branch: `feat/native-playback`. Main stays on 0.2.13, which is what Ahmed has.

## What Ahmed reports

No media notification for Venx. No lock screen controls. Playback stops when the
screen locks and when the app goes to the background. His notification shade
shows a card for another player, so the phone is capable of it.

## What exists in the code

- `MediaPlaybackService` (MediaSessionService) owns one ExoPlayer, built with
  music audio attributes, audio focus handling and `setHandleAudioBecomingNoisy`.
- The manifest declares the service with `mediaPlayback`, the media session
  intent filter, POST_NOTIFICATIONS and the foreground service permissions.
- `VenxMediaPlugin` starts the service, waits for the player, and drives it:
  `load` (one item, with artwork decoded to bytes), `setPlaylist` (whole queue),
  `skipToIndex`, `seek`, `setVolume`, `equalizer*`, `appendCrash`.
- `js/player.js` uses the native path when the plugin is available and falls
  back to an `<audio>` element when a native call throws. The fallback shows a
  toast and a playback-error event.

## The failing link, most likely first

1. The notification provider had no small icon of its own and no channel of its
   own, so it depended on a default resource. A resource failure inside
   `onCreate` kills the session before it exists, and the player then falls back
   to the WebView, which dies with the screen. Fixed on this branch: explicit
   channel id and name, explicit notification id, explicit `ic_stat_venx`.
2. The service may be started by a race (`startService` then wait for the
   player) instead of by a media controller connection.
3. Playback may be running one media item at a time through `load`, so the
   session has no queue and next/previous in the notification have nothing to
   drive.

## How to settle it without guessing

`Device check` now carries a `session` row from `MediaPlaybackService.describe()`:
playWhenReady, playback state, item count, current index, and whether the
session object exists. That row answers which of the three it is:

- "no service" or a `serviceError`: the service is dying, read the error.
- session present and playing, still no card: the notification is the problem.
- session present, items = 1: the queue never reached ExoPlayer.

## Next steps, in order

1. Drive playback through a `MediaController` bound to the session, so the
   service starts because something connected to it.
2. Hand the whole queue to ExoPlayer once per queue change, with artwork on the
   current item, and sync `itemChanged` back into the web player's index.
3. Audio focus: duck and pause for a call, resume after. Noisy: pause when the
   headphones go.
4. Persist queue, index and position so a relaunch resumes.
5. Device path to check before any build goes out: lock the screen mid-song,
   leave the app, swipe it out of recents, unplug headphones, take a call.

## Not to be confused with

The WebView fallback is deliberate and must stay: it is what keeps sound working
while the native path is broken, and it is how the browser preview plays at all.

## Manifest audit of the built APK (0.2.26)

Read from the artifact with `aapt2 dump xmltree --file AndroidManifest.xml`, not
from the source manifest.

1. **POST_NOTIFICATIONS** — declared, and requested at runtime together with the
   audio permission on Android 13+. If it is declined the app still plays but no
   card appears, and Device check now says so in plain Arabic.
2. **Foreground service type** — `foregroundServiceType=0x00000002`
   (mediaPlayback), with `FOREGROUND_SERVICE` and
   `FOREGROUND_SERVICE_MEDIA_PLAYBACK` both present in the merged manifest.
3. **Service and receiver** — `MediaPlaybackService` declared, exported, with the
   `androidx.media3.session.MediaSessionService` intent filter. The
   `MediaButtonReceiver` was **missing** and is now declared with the
   `MEDIA_BUTTON` filter, so headset and Bluetooth buttons reach the session.
4. **Foreground timing** — the real gap. A `MediaController` only binds the
   service; a bound service can be torn down as soon as its last client goes
   away, which is what happens when the screen locks and the WebView lets go.
   The plugin now also calls `startService` after the controller connects, so
   the service is a started service and Media3 promotes it to foreground when
   playback begins.
