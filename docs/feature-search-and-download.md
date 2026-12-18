# Search and download: what we build, what we do not

## The line

No full copyrighted tracks from YouTube, Spotify, Anghami or any streaming
service. No ripper, no YouTube download library, no paywall bypass. Those break
the services' terms and would make the app's core fragile.

## What we build, in order

### 1. Search and preview
- A search screen querying a legitimate catalog (iTunes Search first: no key,
  returns artwork, artist, duration and a 30-second preview URL).
- Results show cover, title, artist, length, and a clear source badge.
- Preview plays through the same player, marked as a preview, and is never
  added to the library.

### 2. His own sources
- Pick an audio file from Google Drive and download it into the library.
- Paste a direct link to an audio file; the app downloads it.
- Both write through the same path as an import, so the track lands in the
  library like any local file and plays offline.

### 3. Open catalogs
- Internet Archive (and similar lawful, free collections) where full tracks can
  be fetched directly. Results carry their source so it is obvious why one is
  downloadable and another is preview-only.

## Rules that apply to every download

- Write to a temporary file, verify it decodes, then move it into the library.
  A failed or interrupted download leaves nothing half-written.
- Record the source URL and the licence/source label on the track.
- Never overwrite a file that already exists; deduplicate on fingerprint.
- Downloads are visible in the library like any other track, and deletable.

## Not now

- Background download queue with retries: after the three steps above work.
- Torrent, stream-ripping, or anything requiring an account on a streaming
  service.
