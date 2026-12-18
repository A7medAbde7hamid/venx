# Status: implemented / tested / verified

Three different claims. Nothing moves to "verified" without being seen working
on a phone.

| Area | Implemented | Tested in browser | Verified on device |
| --- | --- | --- | --- |
| Library list, virtual scrolling at 611 rows | yes | yes (row 470 tap holds position) | no |
| Library filters and chip counts | yes | yes (611 tracks, ~400ms switch) | no |
| Album, artist, folder, genre, playlist screens | yes | yes | no |
| Search | yes | yes (query returns rows) | no |
| Favourites, recently played | yes | yes (favourite a track, it appears in Favourites) | no |
| Sorting | yes | yes (sheet opens, artist sort reorders) | no |
| Playlists | yes (create, name, add, reorder, delete, in the folders grid) | yes (create, add, reorder persisted, delete confirm) | no |
| Catalog search + 30s preview | yes | yes (live search, 20 results) | no |
| Download a direct link | yes | yes (real public file added, 404 leaves library untouched) | no |
| Folders (name, parent, mosaic, no paths) | yes | yes | no |
| Now-playing screen (Samsung structure) | yes | yes (measured layout) | no |
| Circular cover + progress ring | yes | yes (ring 344px inside 390) | no |
| Seek styles (7) + settings preview | yes | yes | no |
| Lyrics page (full screen, centred, bidi) | yes | yes | no |
| Lyrics lookup + cache + negative cache | yes | yes (browser, network) | no |
| Background tint from artwork | yes | yes (measured, contrast 17:1) | no |
| Motion while playing | built, on a branch | yes (animation on/off, pause freezes) | no |
| Native playback + media session | yes (started, not only bound, since 0.2.26) | not applicable | **no — the open question** |
| Media notification / lock screen card | yes (code) | not applicable | **no** |
| Equaliser | yes, reports session + levels read back | not applicable | no |
| Catalog search + preview | yes | yes | no |
| Download: direct link, Internet Archive | yes | yes (real file added) | no |
| Pause/resume integrity | yes | not applicable | no |
| Queue editing (move, remove, reaches the player) | yes | yes (model + sheet, order re-sent to native) | no |
| Lyrics timing offset per track | yes | yes (control renders, saves per track) | no |
| Audio interruptions (calls, other apps) | yes (counts focus loss and resume) | yes (line renders) | **no — needs a real call** |
| Multi-select + bulk actions | yes (press and hold, containers, queue/playlist/tags/edit/delete) | yes (3 selected, queue added 3, album took 3) | no |
| Queue edits reach the player (play next, reorder, remove) | yes | yes (order re-sent / single-item moves) | no |
| Undo for library removal and playlist delete | yes (whole record kept) | yes (11 to 8 to 11, records identical) | no |
| Card and widget open the player | yes (intent extra + boot pull) | partial (JS side yes; a real card tap not run) | no |
| Settings sections with a jump strip | yes | yes (strip docked under the title at all five sections) | no |
| A-Z rail on tracks, albums, artists, folders | yes | yes (letters visible, jump 9 to 4072px) | no |
| One-tap queue from list screens and track rows | yes | yes (album 11 to 14; row plus 0 to 1) | no |
| Performance at 557 tracks (browser) | measured: FCP 104ms, first row 225ms, load 7ms warm, search 0.3ms, scroll p95 22ms | yes | no - phone number now reported by Device check |
| Crash log write + read | yes | partial (write path) | no |
| Import from media database | yes | no | no |
| Gapless | not wired | - | - |

| Backup and restore | yes | yes (export, change, restore round trip) | no |
| Duplicate detection | yes | yes (group found, keep-one removed the extra) | no |
| Loudness measurement (job) | yes | not applicable (needs a phone decoder) | no |
