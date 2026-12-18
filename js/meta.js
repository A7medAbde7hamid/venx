// Looking up the info a file did not carry. Same source the covers already come
// from, so there is one network dependency in the app, not two.
const ENDPOINT = 'https://itunes.apple.com/search';

const FILENAME = /^(\d+[\s._-]|[a-z0-9]{1,4}[._-])|\.(mp3|m4a|flac|wav|ogg|opus)$/i;
const blank = (v) => v == null || String(v).trim() === '' || /^unknown artist$/i.test(String(v).trim());

// A track needs help when a field is empty, or when the title is really a file
// name. Anything he typed is not touched: a field he filled is not blank, and
// the write only ever goes into a blank one.
export function needsInfo(t) {
  if (!t) return false;
  const weakTitle = !t.title || FILENAME.test(String(t.title)) || /^\d+$/.test(String(t.title).trim());
  return weakTitle || blank(t.artist) || blank(t.album) || !t.year;
}

function norm(s) {
  return String(s || '').toLowerCase()
    .replace(/[._\-–—]+/g, ' ')
    .replace(/\((official|lyrics|audio|video|clip)[^)]*\)/g, ' ')
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function similarity(a, b) {
  const A = new Set(norm(a).split(' ').filter(Boolean));
  const B = new Set(norm(b).split(' ').filter(Boolean));
  if (!A.size || !B.size) return 0;
  let hit = 0;
  for (const w of A) if (B.has(w)) hit += 1;
  return hit / Math.max(A.size, B.size);
}

// The search itself. A candidate only wins if its title really is this track's
// title; a wrong artist on a right song is worse than an empty field.
export async function lookup(t) {
  const title = norm(t.title);
  const artist = norm(t.artist);
  const term = [artist && !/^unknown artist$/.test(artist) ? t.artist : '', t.title].filter(Boolean).join(' ').trim();
  if (!term) return null;
  const url = `${ENDPOINT}?term=${encodeURIComponent(term)}&entity=song&limit=6`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`lookup ${res.status}`);
  const data = await res.json();
  const rows = Array.isArray(data?.results) ? data.results : [];
  const folder = norm(t.folder);
  let best = null;
  let bestScore = 0;
  for (const r of rows) {
    const titleScore = similarity(title, r.trackName);
    if (titleScore < 0.6) continue;                 // a different song
    let score = titleScore * 2;
    if (norm(r.trackName) === title) score += 1;    // the same song, not a cover
    if (artist && !/^unknown artist$/.test(artist)) {
      // with an artist on the file, the artist decides between covers
      score += similarity(artist, r.artistName) * 2;
    } else if (folder) {
      // with no artist on the file, the folder he keeps it in is the next best
      // hint: his library is laid out by artist and album
      score += similarity(folder, r.artistName) * 2;
      score += similarity(folder, r.collectionName);
    }
    if (score > bestScore) { bestScore = score; best = r; }
  }
  if (!best) return null;
  const year = best.releaseDate ? Number(String(best.releaseDate).slice(0, 4)) : null;
  return {
    title: best.trackName || null,
    artist: best.artistName || null,
    album: best.collectionName || null,
    year: Number.isFinite(year) && year > 1800 ? year : null,
    score: Math.round(bestScore * 100) / 100,
  };
}

// Build the patch for one track: only the fields that are blank, and only when
// the lookup actually found something for them.
export function patchFor(t, found) {
  if (!found) return null;
  const patch = {};
  const weakTitle = !t.title || FILENAME.test(String(t.title)) || /^\d+$/.test(String(t.title).trim());
  if (weakTitle && found.title) patch.title = found.title;
  if (blank(t.artist) && found.artist) patch.artist = found.artist;
  if (blank(t.album) && found.album) patch.album = found.album;
  if (!t.year && found.year) patch.year = found.year;
  return Object.keys(patch).length ? patch : null;
}
