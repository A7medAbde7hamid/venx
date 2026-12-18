// Venx — the catalog. Search a public music catalog and play its 30-second
// preview. A preview is never added to the library: it is a listen-before-you-
// decide, and the source of every result is labelled so it is obvious why one
// result can be played in full and another cannot.
import { native } from './native.js';

const ENDPOINT = 'https://itunes.apple.com/search';

async function getJson(url) {
  let text = '';
  try {
    if (native.available()) {
      const res = await native.httpGet(url);
      if (res?.ok) text = res.data;
    }
    if (!text) {
      const r = await fetch(url);
      if (r.ok) text = await r.text();
    }
  } catch { return null; }
  try { return JSON.parse(text); } catch { return null; }
}

export async function searchCatalog(query, { limit = 20 } = {}) {
  const q = String(query || '').trim();
  if (!q) return [];
  const url = `${ENDPOINT}?term=${encodeURIComponent(q)}&entity=song&limit=${limit}`;
  const json = await getJson(url);
  if (!json?.results) return [];
  return json.results
    .map((r) => ({
      id: String(r.trackId || r.collectionId || ''),
      title: r.trackName || '',
      artist: r.artistName || '',
      album: r.collectionName || '',
      art: String(r.artworkUrl100 || '').replace('100x100bb', '600x600bb'),
      seconds: Math.round((r.trackTimeMillis || 0) / 1000),
      preview: r.previewUrl || '',
      source: 'catalog',
    }))
    .filter((r) => r.title);
}

// One preview at a time, through its own element so the library queue is never
// disturbed by something that is not in the library.
let el = null;
let playingId = null;

export function stopPreview() {
  if (el) { try { el.pause(); } catch { /* noop */ } }
  playingId = null;
}

export function previewing() { return playingId; }

// The preview is a 30-second clip; it should never outlive the screen or fight
// the library for the speaker.
export function previewSecondsLeft() {
  if (!el || !playingId) return 0;
  const dur = isFinite(el.duration) && el.duration > 0 ? el.duration : 30;
  return Math.max(0, Math.round(dur - el.currentTime));
}

export async function playPreview(item) {
  stopPreview();
  if (!item?.preview) return { ok: false, error: 'no preview' };
  try {
    el = el || new Audio();
    el.crossOrigin = 'anonymous';
    el.src = item.preview;
    el.currentTime = 0;
    await el.play();
    playingId = item.id;
    el.onended = () => { playingId = null; document.dispatchEvent(new CustomEvent('venx:preview-ended')); };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}


// ---------- open catalog: Internet Archive ----------
// Free, lawful collections where a full track can be fetched directly. Results
// are labelled with their source so it is obvious why this one downloads and a
// streaming-catalog result does not.
export async function searchArchive(query, { rows = 10 } = {}) {
  const q = String(query || '').trim();
  if (!q) return [];
  const url = 'https://archive.org/advancedsearch.php'
    + `?q=${encodeURIComponent(`(${q}) AND mediatype:(audio)`)}`
    + '&fl%5B%5D=identifier&fl%5B%5D=title&fl%5B%5D=creator'
    + `&rows=${rows}&page=1&output=json`;
  const json = await getJson(url);
  const docs = json?.response?.docs || [];
  return docs.map((d) => ({
    id: String(d.identifier || ''),
    title: String(Array.isArray(d.title) ? d.title[0] : d.title || d.identifier || ''),
    artist: String(Array.isArray(d.creator) ? d.creator[0] : d.creator || ''),
    album: '',
    art: `https://archive.org/services/img/${encodeURIComponent(d.identifier)}`,
    seconds: 0,
    preview: '',
    source: 'archive',
  })).filter((r) => r.id);
}

// The first audio file inside an item, ready to download.
export async function archiveFileUrl(identifier) {
  const json = await getJson(`https://archive.org/metadata/${encodeURIComponent(identifier)}`);
  const files = json?.files || [];
  const audio = files.find((f) => /\.(mp3|ogg|m4a|flac)$/i.test(f.name || '') && f.source !== 'metadata');
  if (!audio) return null;
  return `https://archive.org/download/${encodeURIComponent(identifier)}/${encodeURIComponent(audio.name)}`;
}
