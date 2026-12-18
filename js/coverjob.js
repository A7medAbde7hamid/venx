// Venx — the cover job. Most of this library has no artwork, and every grid in
// the app is built from covers, so fetching them is a job over the whole
// library, not a button that does a few and stops.
import { db, getMeta, setMeta } from './db.js';
import { lib, searchCovers, coverBlobFromUrl } from './library.js';
import { player } from './player.js';
import { bus } from './ui.js';

const KEY = 'coverJob';
let running = false;
let paused = false;

export async function coverJobState() { return (await getMeta(KEY)) || null; }
export function coverJobRunning() { return running; }
export function pauseCoverJob() { paused = true; bus.emit('coverjob', null); }

async function save(state) { await setMeta(KEY, state); bus.emit('coverjob', state); }

async function batteryLow() {
  try {
    if (!navigator.getBattery) return false;
    const b = await navigator.getBattery();
    return b.level <= 0.15 && !b.charging;
  } catch { return false; }
}

// What to look up. A file called "1" with no tags still lives in a folder that
// is usually named after the artist, so the folder is the next best signal -
// without it, most of an untagged library would never match anything.
function query(t) {
  const clean = (v) => (v && !/^<unknown>$/i.test(v) ? String(v).trim() : '');
  const artist = clean(t.artist) ? clean(t.artist).split(/[,/&]/)[0].trim() : '';
  const album = clean(t.album);
  const title = t.title && !/^\d+$/.test(String(t.title).trim()) ? clean(t.title) : '';
  const folder = String(t.folder || '').split('/').filter(Boolean).pop() || '';
  const folderLooksLikeName = folder && !/^(music|download|downloads|telegram|whatsapp|audio|songs|recordings?)$/i.test(folder);
  const who = artist || (folderLooksLikeName ? folder : '');
  const what = album || title;
  return [who, what].filter(Boolean).join(' ').trim();
}

export async function startCoverJob({ batch = Infinity } = {}) {
  if (running) return { ok: false, error: 'already running' };
  const pending = lib.tracks.filter((t) => !t.artId);
  if (!pending.length) return { ok: true, finished: true, state: await coverJobState() };
  running = true;
  paused = false;
  const state = (await coverJobState()) || { startedAt: Date.now(), found: 0, failed: 0, total: 0 };
  state.total = state.found + state.failed + pending.length;
  await save(state);

  let processed = 0;
  for (const t of pending) {
    if (paused || processed >= batch) break;
    while (player.playing && !paused) await new Promise((r) => setTimeout(r, 1500));
    if (paused) break;
    if (await batteryLow()) { state.stoppedFor = 'battery'; await save(state); break; }
    try {
      const q = query(t);
      if (!q) { state.failed += 1; }
      else {
        const hits = await searchCovers(q);
        const blob = hits[0]?.url ? await coverBlobFromUrl(hits[0].url) : null;
        if (!blob) state.failed += 1;
        else {
          const artId = `art_l${Math.abs(hashKey(`${t.id}|${hits[0].url}`))}`;
          await db.put('art', { id: artId, blob });
          t.artId = artId;
          t.artSource = 'lookup';
          await db.put('tracks', t);
          state.found += 1;
        }
      }
    } catch { state.failed += 1; }
    processed += 1;
    if (processed % 3 === 0) { await save(state); bus.emit('library', lib); }
    await new Promise((r) => setTimeout(r, 60));
  }
  state.updatedAt = Date.now();
  state.finished = lib.tracks.every((t) => !!t.artId);
  await save(state);
  bus.emit('library', lib);
  running = false;
  return { ok: true, finished: !!state.finished, state };
}

function hashKey(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
  return h;
}

export async function resumeCoverJob() {
  const state = await coverJobState();
  if (!state || state.finished) return null;
  if (state.stoppedFor === 'battery') return state;
  startCoverJob().catch(() => {});
  return state;
}
