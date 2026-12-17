// Venx — playlist import. Reads the formats other players export (.m3u,
// .m3u8, .pls, .xspf) and pasted "Artist - Title" lists. Matching happens
// against the local index only; nothing is fetched.
import { lib, createPlaylist, updatePlaylist } from './library.js';

function stripMarks(s = '') {
  return s
    .replace(/\((?:feat\.?|ft\.?|with)[^)]*\)/gi, '')
    .replace(/\[(?:official|lyrics?|audio|video|remaster(?:ed)?|hd|hq)[^\]]*\]/gi, '')
    .replace(/\s*[-–]\s*(?:remaster(?:ed)?|official.*|lyrics?|audio)$/gi, '')
    .replace(/\s*\(\d{4}\)\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const AR_MAP = { 'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ٱ': 'ا', 'ى': 'ي', 'ة': 'ه', 'ؤ': 'و', 'ئ': 'ي' };

export function normalize(s = '') {
  let t = s.toLowerCase();
  t = t.replace(/[\u064B-\u0652\u0670\u0640]/g, '');       // diacritics + tatweel
  t = t.replace(/[أإآٱىةؤئ]/g, (c) => AR_MAP[c] || c);
  t = t.replace(/[^\p{L}\p{N}]+/gu, ' ');
  return t.trim();
}

function score(a, b) {
  const A = normalize(a), B = normalize(b);
  if (!A || !B) return 0;
  if (A === B) return 1;
  if (A.includes(B) || B.includes(A)) return 0.86;
  // token overlap
  const ta = new Set(A.split(' ')), tb = new Set(B.split(' '));
  let hit = 0;
  tb.forEach((x) => { if (ta.has(x)) hit++; });
  return hit / Math.max(ta.size, tb.size);
}

function parseText(text, filename = '') {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.pls') || /^\[playlist\]/im.test(text)) {
    return text.split(/\r?\n/).filter((l) => /^File\d+=/i.test(l)).map((l) => l.replace(/^File\d+=/i, '').trim());
  }
  if (lower.endsWith('.xspf') || /<playlist/i.test(text)) {
    const out = [];
    const re = /<location>([^<]+)<\/location>|<title>([^<]+)<\/title>\s*<creator>([^<]+)<\/creator>/g;
    let m;
    while ((m = re.exec(text))) out.push(m[1] ? decodeURIComponent(m[1]) : `${m[3]} - ${m[2]}`);
    return out;
  }
  return text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
}

function labelFromEntry(entry) {
  let s = entry.replace(/\\/g, '/');
  s = s.split('/').pop() || s;
  s = s.replace(/\.[a-z0-9]{2,5}$/i, '');
  return stripMarks(s);
}

export async function importPlaylistText(text, filename) {
  const entries = parseText(text, filename);
  const items = [];
  let exact = 0, fuzzy = 0;
  for (const entry of entries) {
    const label = labelFromEntry(entry);
    const byPath = lib.tracks.find((t) => t.relPath === entry || t.relPath.endsWith(entry) || entry.endsWith(t.relPath));
    let match = byPath;
    let how = byPath ? 'path' : '';
    if (!match) {
      const [maybeArtist, ...rest] = label.split(/\s+-\s+/);
      const title = rest.length ? rest.join(' - ') : label;
      const artist = rest.length ? maybeArtist : '';
      let best = null, bestScore = 0;
      for (const t of lib.tracks) {
        const s = artist
          ? score(`${t.artist} ${t.title}`, `${artist} ${title}`)
          : score(t.title, title);
        if (s > bestScore) { bestScore = s; best = t; }
      }
      if (best && bestScore >= 0.92) { match = best; how = 'exact'; exact++; }
      else if (best && bestScore >= 0.72) { match = best; how = `fuzzy ${Math.round(bestScore * 100)}%`; fuzzy++; }
    } else exact++;
    items.push({ label, track: match || null, how: match ? how : 'missing' });
  }
  const matchedTracks = items.filter((i) => i.track).map((i) => i.track.id);
  const name = (filename || 'Imported playlist').replace(/\.[a-z0-9]+$/i, '').slice(0, 60);
  let playlistId = null;
  if (matchedTracks.length) {
    const p = await createPlaylist(name);
    p.trackIds = matchedTracks;
    await updatePlaylist(p);
    playlistId = p.id;
  }
  return {
    total: entries.length, matched: matchedTracks.length, exact, fuzzy,
    unmatched: entries.length - matchedTracks.length, items, playlistId, name,
  };
}
