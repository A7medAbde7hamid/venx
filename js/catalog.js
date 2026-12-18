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
