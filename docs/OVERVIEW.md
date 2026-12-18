# Venx

A local-first music player for one person's phone (Ahmed). No account, no ads,
no analytics. The only network call is the lyrics lookup.

- Android app: Capacitor shell around a web UI, package `com.venx.music`,
  distributed as a debug APK for now.
- Web preview: https://a7medabde7hamid.github.io/venx/ (`?demo=1` loads a demo
  library, `&seek=`, `&theme=`, `&layout=` deep links exist).
- Library: reads Android's media database directly (no copies), plus folder
  import in the browser for the preview.
- Playback: ExoPlayer inside a MediaSessionService on the phone; an `<audio>`
  element in the browser and as a fallback on the phone.
- Storage: IndexedDB for tracks, artwork, lyrics, sources, playlists, settings.

Design rules that come from Ahmed directly: Samsung Music is the reference for
the player screen; no instruction text on the player; artwork leads; Arabic
lines get their own direction; nothing that reads as "developer made this".
