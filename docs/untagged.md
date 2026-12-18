# Untagged files: what the app does today, and what is left

Most of Ahmed's library carries no tags: no title, no artist, often no album.
This is what happens now, read from the code, and the decisions still open.

## What happens today

- Tags win when they exist (`js/tags.js`, `parseTags`).
- When they do not, `fromFilename` names the track from the file name: the
  extension goes, underscores become spaces, a leading `01 -` / `2.` / `3)`
  is stripped, and `Artist - Title` is split into artist and title.
- A bare number survives as the title. `1.mp3` becomes the track "1", because
  the track-number stripper needs a separator after the digits. This is where
  the "1, 2, 3" rows in the library come from.
- With no album tag, the track is grouped by its folder (`albumKeyOf`), and the
  album title is the folder's own name (`albumTitleOf`). A folder the person
  renamed shows the new name everywhere, because the group is derived, not
  stored.
- With no artist, the artist key is `unknown`, so every untagged track shares
  one artist page.
- The person can rename a folder group once through Edit info & cover; that
  writes the album (and artist) onto the tracks in it.

## What is still weak

1. A file called `1.mp3` in a folder called `Z8Q` reads as "1", not as anything
   a person recognises. The folder name is the only real information there is.
2. Nothing offers to name a whole folder in one action from the folder itself;
   the person has to open a track and use Edit info.
3. The unknown-artist page collects every untagged track from every folder into
   one list, which is not useful at 600 tracks.

## Options, for when the now-playing work is settled

- When the title is only digits, show the folder name with the number instead
  of the bare number. Reversible, display-only, no data written.
- Offer "Name this folder" on the folder group's header, one field that writes
  the album name to every track in it. The per-track edit already exists, so
  this is the same write, applied in a loop.
- Split the unknown artist page by folder, so an untagged folder reads as one
  group rather than 600 loose rows.

None of these are started. They change what the library looks like, so they
wait for a word from Ahmed rather than being slipped in during a freeze.
