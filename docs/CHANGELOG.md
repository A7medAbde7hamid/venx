# Changelog

## 0.2.30
- Device check no longer touches the player off the main thread: the service
  publishes plain state fields and the screen reads those. The crash on opening
  Device check is fixed at the source, not wrapped.
- Gapless is measured: the service records the gap between one track ending and
  the next starting, and Device check prints it in milliseconds.

## 0.2.29 - 0.2.26
- Equaliser reports the session, whether it is native, and the levels the phone
  actually holds; presets made audible on phone speakers.
- Media service started as well as bound, so it survives the screen locking.
- Media button receiver declared; notification permission reported.
- Open catalog: Internet Archive search and full-track download.
- Direct link download into the library.

## 0.2.98
- Lyric translation into Arabic, on the lyrics screen: one button beside the
  timing controls, the Arabic under each line, remembered per track so it is
  read offline afterwards. Google's endpoint first, MyMemory as the fallback
  with a guessed source language, one line in and one line out.
- A toast never sits over an open sheet.
- Counts next to nouns read properly in the singular ("1 track has..."), in the
  lookup sheet and the library rows.

## 0.2.97
- Look up missing info: title, artist, album and year for tracks that are
  missing them, from the same iTunes source the covers use. Only blank fields
  are written, a filename-looking title counts as blank, the folder a file sits
  in decides between covers of the same song, and one Undo restores every value.
- Smart playlist cards show the whole name and the rules read "Played at least 3"
  rather than "Played at least >= 3".

## 0.2.96
- Smart playlists: rules instead of a list of ids (genre, year from and to,
  minimum plays, added in the last N days, favourites only). The list is worked
  out from the library every time it is read, so a track that starts qualifying
  appears and one that stops leaves, without the playlist being edited.
- Listening stats show time as minutes under an hour and hours and minutes above
  it, never a raw decimal.

## 0.2.95
- Listening stats as a screen of its own, in Library: plays, tracks played and
  hours at the top, then Most played and Top artists, both ranked from the play
  counts the app already kept. An empty history says so instead of showing zeroes.

## 0.2.94
- Fade between tracks, with a length he sets (off, 2, 4, 6, 8 seconds) in
  Settings under Playback. The outgoing track eases down over the last N seconds
  and the incoming one eases up over the first N, on top of the loudness gain,
  in the one place that sets the player's volume. The tracks still join without
  a hole: this changes loudness at the join, not timing. It is not an overlap.

## 0.2.93
- The action toast is wide enough for its whole sentence: "Added to the queue"
  reads in full next to "Add to playlist", nothing truncated.

## 0.2.92
- Device check now reports how long the library took to load on the phone, with
  the size it loaded, so "does it feel slow" has a number instead of an opinion.
- The empty-playlist card wraps its sentence inside the card instead of running
  off the edge of the screen.
- A toast with an action stays on one line.

## 0.2.91
- The A-Z rail is legible: its own translucent ground, larger and heavier
  letters, so it reads over artwork instead of being a grey smudge at the edge.
- One tap into the queue: a Queue button next to Play on album, artist, folder,
  genre and playlist screens, and a plus on every track row. The row's plus
  adds one track and its toast offers the playlist, so neither needs a menu.
- A control inside a track row no longer counts as a tap on the song.

## 0.2.90
- The A-Z rail now appears on every alphabetically sorted list: tracks, albums
  and artists, and folders once there are enough of them. One shared function,
  so a grid jumps to the card itself and the virtual list jumps by row height.
- Settings: the section strip docks under the title bar instead of sliding under
  it, and This device now comes before About so the strip and the page agree.

## 0.2.89
- Settings has sections you can jump between: a sticky strip of chips at the top
  (Appearance, Library, Playback, This device, About) and the device rows in a
  group of their own instead of buried at the end of About.
- Every row on the tab was clicked end to end: each one opens a sheet, says what
  happened, or flips a switch that is saved. No dead rows found.

## 0.2.88
- Undo for removing tracks from the library and for deleting a playlist. The
  library removal keeps the whole record - tags, cover reference, play counts -
  so undo writes the same objects back rather than re-importing from the phone.
- The lock screen card and the widget open the player itself, cold start or
  running app, instead of the tab that was open last.

## 0.2.87
- Queue edits now go through one path and land on the phone's own player.
  "Play next" and the album menu used to change only the app's list, so the
  track that played next was not the one the app had just promised. The phone
  moves, inserts and removes single items rather than being re-sent the whole
  queue, so a queue edit no longer restarts the current track.

## 0.2.86
- Selecting tracks: press and hold a track to start, tap to add or remove, and
  the count is on the bar. The same bar works on albums, artists and folders,
  where one tap takes the whole thing.
- Bulk actions on the bar: add to the queue, add to a playlist, fill missing
  tags (scoped to the selection), edit details, and remove from the library
  after a confirm that says the files stay on the phone.

## 0.2.85
- Order inside a playlist: a reorder sheet with one row per track and two
  arrows, saved as one list. Arrows rather than a drag because the list is long
  and an arrow lands first time on a phone.
- Playlists appear in the folders grid, next to the folders, with a New playlist
  card.
- Deleting a playlist asks first and says the tracks stay in the library.

## 0.2.84
- Playlists are made in the app: a name field of their own replaces the browser
  prompt, which the Android web view ignores, so naming a playlist on the phone
  did nothing at all before.
- The library home carries a Playlists shelf: each playlist as a card with its
  count, and a New playlist card when there are none. Creating one opens it.

## 0.2.83
- Device check speaks the app's language: every line moved into the same
  translation table as the rest of the interface, in English and Arabic, and the
  screen title comes from there too. The key audit now covers this sheet, not
  only the main screens.

## 0.2.82
- Interruptions are recorded by the phone: the service counts each time the
  system took audio away (a call, another app) and each time playback picked
  itself back up, and Device check prints both numbers. The player pauses on
  interruption and resumes only when it was the one playing.

## 0.2.81
- The queue is editable: a grab handle on each row moves a track, a sideways
  swipe removes it, and both re-send the whole queue to the native player with
  the current track's new index, so the list and the player never disagree.
- Lyrics timing offset per track: -0.2 / 0.0 / +0.2 under the lyrics, saved for
  that one track.

## 0.2.80
- Gapless handover: the player never pauses at a media boundary, so MP3 and AAC
  join sample-accurately and other formats hand over without a restart.
- The sleep timer lives in the playback service, so it survives the screen going
  off and a deadline that passed while the app was closed.
- A "Just added" shelf on the library home, ordered by when a file entered the
  library rather than by the file's own date.

## 0.2.79
- Fill missing tags from folder and file names: blanks only, a preview with the
  count before anything changes, and one-tap undo that restores the exact values.

## 0.2.78
- The catalog lives on the search screen: starting points when nothing is typed,
  and a labelled catalog section under the library results when something is.
- A widget tap always answers: it checks the service first, and opens the app if
  it cannot act, then refreshes the card from the controller's own state.

## 0.2.77
- No raw translation key can reach a screen: a missing entry becomes readable
  words, and the forty-two missing English entries are written.
- The loudness pass measures real files: it hands the phone a media-store URI
  instead of a relative path, which is why every track used to fail silently.
- The Wi-Fi sheet is built around three states, with the address, code and QR
  only while the server is up.

## 0.2.76
- Tabs keep their own place, and a second tap on the active tab returns to that
  tab's home; the Library tab owns folders, artists, albums, genres and playlists.

## 0.2.75
- Settings renders again: the English cover-job strings had been lost, and a
  translation that is not a function no longer throws during render.
- A screen sets its own title before it draws, so a failed screen cannot show the
  previous screen's name.

## 0.2.74
- The system back gesture steps back through the app and only closes it at the
  library home.

## 0.2.73
- English is the app's base language: it is the default and the fallback, and the
  Arabic table stays available behind the switch.
- The player is centred between the header and the bottom edge, measured at 85
  and 89 pixels on a 390 by 844 screen.

## 0.2.72
- The stuck hover highlight is gone on touch screens, so no control keeps a
  pressed look after a tap.
- Every static string that survived in the Arabic interface is translated now,
  and the lyrics glyph reads as words rather than a list.

## 0.2.71
- The widget is laid out like the system media card: cover on the leading edge,
  title and artist beside it, five controls in one row, and resizable so the
  small and large versions are the same design.

## 0.2.70
- Arabic-aware search: alef forms, alef maqsura, taa marbuta, diacritics and
  tatweel are normalised on both the index and the query, and the index is
  rebuilt once for libraries imported before it existed.
- Refresh library adds only files that are new, never overwrites or deletes, and
  reports files that are no longer in place.

## 0.2.69
- A catalog preview stops when the library takes the speaker and when he leaves
  the screen.

## 0.2.68
- Bluetooth resume asks for its permission when he turns the switch on, says why
  before the prompt, and explains the limit if he refuses.

## 0.2.67
- Auto-play on connect lives in the playback service, so wired headphones resume
  with the app closed.

## 0.2.66
- Wi-Fi transfer shows a QR and a four-digit code, uploads without the code are
  refused, and received files are imported with their tags.

## 0.2.65
- Folder tiles are built from the covers inside them: four different covers in a
  mosaic, two or three filling every cell, one filling the tile, none keeping the
  neutral placeholder.
- The media session always carries artwork, falling back to the app's stored
  cover at 512px when the file has none, and always carries an artist line.

## 0.2.64
- Lyric motion is one ease-out with an exact stop: no overshoot, no bounce, and
  a new line bends the move in flight instead of queueing a second one.
- A stray border that crossed the lyrics text is gone.

## 0.2.63
- Lyric scrolling driven per frame instead of by a CSS transition, so it cannot
  restart from zero when the target moves.

## 0.2.62
- A native bridge that is missing or throws reads as "not available" instead of
  taking the screen down with it.

## 0.2.61
- Settings paints its frame before it waits for anything, and each of its reads
  is caught on its own, so a slow or failing read cannot look like a dead tab.
- Any uncaught error is recorded and shown in Device check with its message and
  where it came from.

## 0.2.60
- The player screen rebuilt to the standard of a phone's own player: large
  centred cover, title and artist beneath it, one seek bar with elapsed and
  remaining, one transport row in reading-independent order with standard
  glyphs, and queue and lyrics as one centred group with labels.

## 0.2.59
- Tile names and counts are centred under their picture in every grid.
- The installed app no longer registers the offline service worker, so a new
  APK can never run the previous build's cached files; the web build's cache
  version is bumped, and the rule is written down in ARCHITECTURE.md.
- English strings that had leaked into the Arabic dictionary are Arabic again.

## 0.2.58
- The lyrics page glides between lines instead of jumping: an eased 380-620 ms
  move, the sung line pinned to the centre, neighbours stepping down in size,
  opacity and focus, a gradient mask at both edges, a four-second hold when the
  reader scrolls by hand, and a close X instead of a chevron.

## 0.2.57
- The cover job looks up untagged files by their folder name, since that is
  usually the artist, and skips generic folders like Download or Telegram.

## 0.2.56
- Cover fill is a background job over the whole library: progress, resume after
  the app closes, a pause while music plays, and a battery guard.

## 0.2.55
- A name longer than its column is cut with an ellipsis in the shared card, so
  artists and folders behave identically.

## 0.2.54
- Folders use the artist card: picture on top, name and count underneath, no
  scrim, same grid and spacing as Artists.

## 0.2.53
- One entry per credited artist: the credit is split on the separators files
  actually use, a track belongs to each name it credits, and a manual merge
  fixes the cases parsing cannot ("AFROTO" vs "Afroto ").
- Room above the tab bar so the last row is reachable.

## 0.2.52
- Home-screen widget: cover, title, artist, previous, play/pause, next; tapping
  the cover opens the app.
- The artwork waits for the sound instead of jumping ahead, and Device check
  reports how long the sound took to start.

## 0.2.49
- Google Drive share links download into the library: the phone follows the
  redirect, handles the virus-scan confirmation, and says plainly when a link is
  not shared publicly.

## 0.2.48
- Transfer from a computer over the local network: the phone serves a small
  upload page, files land in the library as they arrive, and the server stops
  when the sheet is left or stopped.
- Start on connect: off by default, with separate switches for wired headphones
  and Bluetooth. It resumes only when something is queued.

## 0.2.46
- Folders are a two-column grid of picture tiles: cover or mosaic filling the
  tile, name and count over a scrim, parent kept for same-named folders.
- The recordings filter also recognises Voice Recorder and Voice Memos folders
  and "New Recording N" file names, without touching a song called "Call Me".
- Device check states the language, how many recordings are hidden, and names
  the folders it treated as recordings.

## 0.2.43
- A peeking card in a sideways row shows its cover and no words, recomputed on
  render and scroll; rails clip at the page gutter.
- The last English toasts in the player and lyrics screens now speak Arabic.

## Unreleased
- Mixes built from real plays: most played (two plays or more), new this week
  (seven days, hidden when thin), forgotten, more like what is playing, and the
  daily shuffle.
- A track as a story image, drawn on a canvas and handed to the share sheet.
- One rail rule for every sideways row, with the fade on the side that has more
  in the current reading direction.

- Backup and restore: the tags, favourites, covers, playlists and settings, as a
  file. The audio is never touched.
- Duplicate detection: same title, artist and length; keep the copy that carries
  the most work, drop the rest from the library without touching the files.
- The loudness pass runs as a background job with progress, resume, a battery
  pause and a stand-aside while music plays.

- Catalog search with 30-second previews, labelled preview-only.
- Download a direct link, and download full tracks from Internet Archive.
- Folders show their own name, a cover mosaic and no paths; disclosure chevrons
  follow the reading direction.
- Equaliser reports the session, whether it is native, and the levels the phone
  actually holds; presets made audible on phone speakers.
- Media service is started as well as bound, so it survives the screen locking;
  media button receiver added; notification permission reported in Device check.

- Covers for tracks that have none, fetched from a public catalog, written only
  where nothing exists, marked with their source and removable in one action.
- Call recordings stay out of the library and the mixes, with a switch.

- Device check reports the media session, whether the notification is posted and
  whether sound is live; a self check records the same facts at launch and on
  every return to the app.
- Untagged files named "1", "2", "3" take their folder name: "Z8Q · 1".
- Motion while playing is built on a branch and waits for a coherent build.

## 0.2.16
- The whole app takes a dark tint from the current cover; the anti-flash line in
  index.html no longer overrides it. Browser-verified.
- Settings wording for the artwork switch now matches the behaviour.

## 0.2.15
- The ring sits inside the screen with air around it; the cover gives up the
  width the ring band needs.
- The seek bar fills its row: visible track, accent fill, handle only while
  dragging.

## 0.2.14
- Playback starts the service through a `MediaController` instead of a race.
- The media notification has its own channel, id and small icon.
- The queue is handed to ExoPlayer; item changes are reported back to the UI.
- Swiping the app out of recents no longer stops playback.
- Circular cover with the progress ring; square cover with the bar stays as an
  option, and switching moves nothing.
- Instruction text removed from the player; the seek sheet shows a phone frame.
- Crash log is readable from Device check (was written but never read).

## 0.2.13
- Tapping a track no longer throws the library back to the top.
- Filter chips scroll with an edge fade.
- Per-line bidi for titles and artist lines.
- Header scrim so rows pass under it cleanly.
- The lyrics page: full screen, centred, sung line held in the middle.

## 0.2.12 and earlier
- Crash capture, filter counts, letter rail, mixes, album and artist pages,
  equaliser, self-checks, folder albums, editing info and covers, motion pass,
  the rebuilt now-playing screen.
