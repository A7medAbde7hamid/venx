# Bugs and gaps

Open, worst first. Fixed items move to the changelog.

## P1 — Playback may die with the screen off (fix in 0.2.26, unverified)

The cause found by inspecting the built APK's manifest and the service start
path: a `MediaController` only binds the service, and a bound service is torn
down when its last client (the WebView) goes away. The plugin now also starts
the service, declares `MediaButtonReceiver`, and reports notification
permission. Still unverified on a device.

Ahmed: no Venx card in the shade or on the lock screen, playback stops when the
phone locks or the app is backgrounded. The native path exists but the app falls
back to WebView audio whenever a native call fails, and WebView audio dies with
the view. 0.2.16 starts the service through a `MediaController`, gives the
notification its own channel and icon, and hands the queue to ExoPlayer.
**Unverified on a device.** Device check has a `session` row that says whether
the session exists and is playing.

## P1 — The app cannot prove its own state (open)

Verification today depends on a person opening Device check. Needs a self-check
that runs on launch and records: service started, session active, notification
posted, audio focus held, playback survived background, crash log readable.

## P1 — Device check crashed on open (fixed in 0.2.30, unverified)

`diagnostics()` read the ExoPlayer instance from the Capacitor plugin thread,
which throws `IllegalStateException: Player is accessed on the wrong thread`.
The service now keeps the facts in plain fields written on the main thread, and
the plugin never touches the player from anywhere else. Audited all fifteen
player call sites in the plugin.

## P2 — Volume normalisation (not started)

Needs a measured loudness per file. A tag-based approach would do nothing for a
largely untagged library, so it waits for a native decode pass that writes the
measured level onto each track.

## P2 — Untagged files read as "1", "2", "3" (fixed in code, unverified on a device)

A one-off pass rewrites a title that is only a number to "Folder · number"
(`Z8Q · 1`), keeping the original in `titleRaw`. Verified in the browser against
seeded files; runs on the next launch on a phone.

## P2 — Mixed English and Arabic (fixed in code, unverified on a device)

One dictionary now carries every word the app says, Arabic by default, English
switchable, and the layout follows the language. Verified in the browser.


Screens mix both languages with no rule. Settings is the most visible.

## P2 — No automated checks in the repo (open)

The browser harness lives outside the repository, so nothing re-runs on change.

## P3 — Gapless not wired (open)

`docs/gapless.md` describes the device checks that must come first.

## P3 — Favourites and recents have no content in the demo (by design)

Not a bug; noted so it is not mistaken for one.
