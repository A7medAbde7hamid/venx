// Venx — library: importing, storing, resolving files and querying.
// Files stay where they are. We keep a handle to the folder (File System
// Access API) or the Android media id, never a copy of the audio.
import { db, getSettings, setSettings, getMeta, setMeta } from './db.js';
import { parseTags, shrinkArt, isAudioName, extOf } from './tags.js';
import { bus, hash, toast } from './ui.js';
import { native } from './native.js';
import { t } from './i18n.js';

export const lib = {
  tracks: [],
  byId: new Map(),
  sources: [],
  loaded: false,
  needsReconnect: false,
};

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
const sessionFiles = new Map();      // trackId -> File (this session only)
const dirHandles = new Map();        // "sourceId:path" -> dir handle
let fileHandles = new Map();         // relPath -> FileSystemFileHandle for 'files' sources
const fpIndex = new Map();           // fingerprint -> track id

// ---------- load ----------
// ---------- naming an untagged folder ----------
// Files called "1", "2", "3" with no album tag still live in folders, and the
// folder name is the only real information they carry. Group by it, and let the
// user name the group once.
export function folderName(t) {
  const parts = String(t.folder || '').split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : '';
}

export function albumKeyOf(t) {
  if (t.album) return `${t.albumArtist || t.artist || ''}||${t.album}`.toLowerCase();
  const dir = folderName(t);
  return dir ? `dir||${dir.toLowerCase()}` : `single||${t.id}`;
}

export function albumTitleOf(t) {
  if (t.album) return t.album;
  return folderName(t) || 'Singles';
}

// A file called "3.mp3" with no tags is named "3" by the filename fallback, and
// "3" tells a person nothing. The folder it lives in does. This rewrites those
// titles once to "Folder · 3", keeps the original in titleRaw, and never touches
// a title a person typed or a tag supplied.
const NUMERIC_TITLE = /^\d{1,3}$/;
export async function fixUntaggedTitles() {
  const done = await getMeta('untaggedTitles', false);
  if (done) return 0;
  const tracks = await db.getAll('tracks');
  const changed = [];
  for (const t of tracks) {
    const dir = folderName(t);
    if (!dir || !NUMERIC_TITLE.test(String(t.title || '').trim())) continue;
    t.titleRaw = t.title;
    t.title = `${dir} · ${String(t.title).trim()}`;
    changed.push(t);
  }
  if (changed.length) await db.bulkPut('tracks', changed);
  await setMeta('untaggedTitles', true);
  return changed.length;
}

// A phone's media database treats call recordings as music. They are not: they
// are named "1", "2", "Call", they live in a Call folder, and they sit between
// songs. They stay in the database, they just do not come into the library
// unless the switch in Settings brings them back.
// A phone's media database treats call recordings and voice memos as music.
// They are not: they sit in folders called Call, Recordings or Voice Recorder,
// they are named "1", "2" or "New Recording 3", and they have no artist. They
// stay in the database and out of the library unless the switch brings them back.
const RECORDING_FOLDER = /(^|[\\/])\s*(call(s)?( recordings?)?|recordings?|call ?recorder|voice ?recorder|voice ?memos?|recorder)\s*([\\/]|$)/i;
const RECORDING_TITLE = /^(call|call recording|recording|record|voice ?note|voice ?memo|new recording( \d+)?|rec(ording)? ?\d+)$/i;
export function isCallRecording(t) {
  const path = `${t.relPath || ''} ${t.folder || ''}`.trim();
  const title = String(t.title || '').trim();
  const name = String(t.name || '');
  if (RECORDING_TITLE.test(title)) return true;
  if (RECORDING_FOLDER.test(path)) return true;
  // "New Recording 3.m4a", "rec_20240101.m4a" and similar file names
  if (/^(new recording|voice ?\d*|rec(ording)?[_ -]?\d|call[_ -]?\d)/i.test(name)) return true;
  // a bare number with no artist and no album living in a recording folder
  if (/^\d{1,3}$/.test(title) && !t.album && (!t.artist || /^<unknown>$/i.test(t.artist)) && /call|record|voice/i.test(path)) return true;
  return false;
}

export async function loadLibrary() {
  try { await fixUntaggedTitles(); } catch { /* a naming pass must never block the library */ }
  const [tracks, sources] = await Promise.all([db.getAll('tracks'), db.getAll('sources')]);
  const settings = await getSettings();
  lib.tracks = settings.hideCalls === false ? tracks : tracks.filter((t) => !isCallRecording(t));
  lib.hiddenCalls = tracks.length - lib.tracks.length;
  // Keep what was hidden, with its folder, so the app can say exactly which
  // folders it treated as recordings instead of leaving it a mystery.
  lib.hiddenFolders = settings.hideCalls === false ? [] : (() => {
    const by = new Map();
    for (const t of tracks) {
      if (!isCallRecording(t)) continue;
      const f = (t.relPath || t.folder || '').split('/').slice(-2).join('/') || '(root)';
      by.set(f, (by.get(f) || 0) + 1);
    }
    return [...by.entries()].map(([folder, n]) => ({ folder, n })).sort((a, b) => b.n - a.n);
  })();
  lib.sources = sources;
  const pendingHay = [];
  lib.byId = new Map(tracks.map((t) => [t.id, t]));
  fpIndex.clear();
  for (const t of tracks) fpIndex.set(t.fp, t.id);
  // keys are derived, so recompute them: tracks imported before the folder
  // grouping existed would otherwise all collapse into one unknown album
  for (const t of tracks) {
    const key = albumKeyOf(t);
    if (t.albumKey !== key) t.albumKey = key;
    // the search index is derived too, and it changed when Arabic normalisation
    // arrived: an older library carries a stale index, so rebuild it once
    if (t.hayV !== 2) {
      t.hay = normaliseArabic(`${t.title} ${t.artist} ${t.album} ${t.folder || ''}`);
      t.hayV = 2;
      pendingHay.push(t);
    }
  }
  if (pendingHay.length) saveTracks(pendingHay.splice(0)).catch(() => {});
  lib.loaded = true;
  bus.emit('library', lib);
  return lib;
}

function saveTracks(list) {
  return db.bulkPut('tracks', list);
}

// ---------- fingerprint / ids ----------
function fingerprint(file, relPath) {
  return `${relPath}|${file.size}`;
}

// ---------- reading tag bytes ----------
async function readTagBuffers(file) {
  const headSize = Math.min(file.size, 160 * 1024);
  const head = await file.slice(0, headSize).arrayBuffer();
  let tail = null;
  const ext = extOf(file.name);
  if (['m4a', 'm4b', 'mp4', 'aac', 'alac'].includes(ext) && file.size > headSize) {
    const tSize = Math.min(file.size, 320 * 1024);
    tail = await file.slice(file.size - tSize).arrayBuffer();
  }
  return { head, tail };
}

// ---------- import: File System Access directory ----------
export async function importDirectory(handle) {
  const sourceId = `src_${hash(handle.name + Date.now())}`;
  const source = { id: sourceId, kind: 'dir', name: handle.name, handle, added: Date.now() };
  await db.put('sources', source);
  lib.sources.push(source);
  const found = [];
  await walkDirectory(handle, '', found, 0);
  await ingestEntries(found, { source, kind: 'dir' });
  return found.length;
}

async function walkDirectory(dir, prefix, out, depth) {
  if (depth > 9) return;
  const entries = [];
  for await (const entry of dir.values()) entries.push(entry);
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    if (entry.kind === 'directory') {
      if (/^(android|\.|lost\+found|dcim|whatsapp)/i.test(entry.name) && depth === 0) continue;
      await walkDirectory(entry, `${prefix}${entry.name}/`, out, depth + 1);
    } else if (isAudioName(entry.name)) {
      out.push({ entry, relPath: `${prefix}${entry.name}` });
    }
  }
  bus.emit('import', { phase: 'scan', found: out.length });
}

// ---------- import: plain file picker / drag-drop ----------
export async function importFiles(fileList, { label = 'Selected files' } = {}) {
  const files = Array.from(fileList).filter((f) => isAudioName(f.name));
  if (!files.length) { toast(t('tNoAudioSelection')); return 0; }
  const sourceId = `src_${hash(label + Date.now())}`;
  const source = { id: sourceId, kind: 'input', name: label, added: Date.now() };
  await db.put('sources', source);
  lib.sources.push(source);
  const entries = files.map((f) => ({ file: f, relPath: f.webkitRelativePath || f.name }));
  await ingestEntries(entries, { source, kind: 'input' });
  return files.length;
}

// A direct link to an audio file is another way in. It downloads to a temporary
// file, checks it is audio, and only then becomes a track: a failed or
// interrupted download leaves nothing behind in the library.
// Google Drive share links do not serve the file: they redirect through a
// confirmation page. The phone follows the redirect and reports plainly when a
// link is not shared publicly, which is the failure people actually hit.
export function driveFileId(url) {
  const u = String(url || '');
  const patterns = [/\/file\/d\/([\w-]{10,})/, /[?&]id=([\w-]{10,})/, /\/d\/([\w-]{10,})/];
  for (const re of patterns) {
    const m = u.match(re);
    if (m) return m[1];
  }
  return null;
}

export function driveDirectUrl(url) {
  const id = driveFileId(url);
  if (!id) return null;
  return `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`;
}

export async function addFromDriveLink(url) {
  const direct = driveDirectUrl(url);
  if (!direct) return { ok: false, reason: 'not-drive' };
  const name = `drive-${driveFileId(url)}.mp3`;
  const res = await native.downloadUrl(direct, name);
  if (!res?.ok) return { ok: false, reason: res?.reason || 'network' };
  try {
    const src = window.Capacitor?.convertFileSrc ? window.Capacitor.convertFileSrc(res.path) : res.path;
    const blob = await (await fetch(src)).blob();
    const file = new File([blob], name, { type: blob.type || 'audio/mpeg' });
    const added = await importFiles([file], { label: 'Drive' });
    return { ok: added > 0, added };
  } catch (e) {
    return { ok: false, reason: 'import', error: String(e?.message || e) };
  }
}

export async function addFromUrl(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'link' };
  let blob;
  try {
    const res = await fetch(url);
    if (!res.ok) return { ok: false, error: `http ${res.status}` };
    const type = res.headers.get('content-type') || '';
    blob = await res.blob();
    if (!blob || blob.size < 1024) return { ok: false, error: 'empty' };
    if (!/audio|octet-stream/i.test(type) && !isAudioName(url)) return { ok: false, error: 'not audio' };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
  const name = decodeURIComponent(url.split('?')[0].split('/').pop() || 'download.mp3');
  const safe = isAudioName(name) ? name : `${name.replace(/\.[^.]+$/, '')}.mp3`;
  const file = new File([blob], safe, { type: blob.type || 'audio/mpeg' });
  const added = await importFiles([file], { label: 'Link' });
  return { ok: added > 0, added };
}

// ---------- shared ingest ----------
async function ingestEntries(entries, { source, kind }) {
  const total = entries.length;
  let done = 0;
  let added = 0;
  let updated = 0;
  const batch = [];

  for (const item of entries) {
    done++;
    if (done % 3 === 0 || done === total) bus.emit('import', { phase: 'read', done, total, name: item.relPath });
    try {
      const file = item.file || (await item.entry.getFile());
      const fp = fingerprint(file, item.relPath);
      const existingId = fpIndex.get(fp);
      if (existingId) {
        const t = lib.byId.get(existingId);
        if (t && (t.sourceId !== source.id || t.relPath !== item.relPath)) {
          t.sourceId = source.id; t.relPath = item.relPath; t.src = kind;
          batch.push(t); updated++;
        }
        if (kind === 'input') sessionFiles.set(existingId, file);
        continue;
      }
      const { head, tail } = await readTagBuffers(file);
      const tags = parseTags(head, tail, file.name);
      const id = `t_${hash(fp + (tags.title || ''))}`;
      const addedAt = Date.now();
      let artId = null;
      const pic = tags.pictures?.find((p) => p.type === 3) || tags.pictures?.[0];
      if (pic) {
        artId = `art_${hash(fp)}`;
        const blob = await shrinkArt(pic);
        await db.put('art', { id: artId, blob });
      }
      const folder = item.relPath.includes('/') ? item.relPath.slice(0, item.relPath.lastIndexOf('/')) : '';
      const track = {
        id, fp, name: file.name, relPath: item.relPath, folder,
        title: tags.title, artist: tags.artist, album: tags.album,
        albumArtist: tags.albumArtist || tags.artist,
        genre: tags.genre, composer: tags.composer,
        trackNo: tags.track, discNo: tags.disc, year: tags.year,
        duration: 0, size: file.size, mtime: file.lastModified,
        artId, sourceId: source.id, src: kind,
        added: Date.now(), playedAt: 0, playCount: 0, fav: false,
        hay: `${tags.title} ${tags.artist} ${tags.album} ${folder} ${tags.genre}`.toLowerCase(),
      };
      track.albumKey = `${track.albumArtist || track.artist}||${track.album || ''}`.toLowerCase();
      track.artistKey = (track.artist || '').toLowerCase();
      fpIndex.set(fp, id);
      lib.byId.set(id, track);
      lib.tracks.push(track);
      if (kind === 'input') sessionFiles.set(id, file);
      batch.push(track);
      added++;
      if (batch.length >= 40) { await saveTracks(batch.splice(0, batch.length)); }
    } catch (err) {
      console.warn('import failed for', item.relPath, err);
    }
  }
  if (batch.length) await saveTracks(batch);
  bus.emit('import', { phase: 'done', added, updated, total });
  bus.emit('library', lib);
  if (added || updated) toast(added ? t('addedTracks')(added) : t('refreshed')(updated), 2600);
  queueDurations();
}

// ---------- durations (lazy, background) ----------
let durationRunning = false;
async function queueDurations() {
  if (durationRunning) return;
  durationRunning = true;
  const missing = lib.tracks.filter((t) => !t.duration);
  const probe = new Audio();
  probe.preload = 'metadata';
  for (const t of missing.slice(0, 4000)) {
    if (!document.hasFocus() && missing.length > 400) { await new Promise((r) => setTimeout(r, 120)); }
    try {
      const url = await resolveUrl(t, { forProbe: true });
      if (!url) continue;
      const d = await new Promise((res) => {
        const timer = setTimeout(() => res(0), 4000);
        probe.onloadedmetadata = () => { clearTimeout(timer); res(probe.duration || 0); };
        probe.onerror = () => { clearTimeout(timer); res(0); };
        probe.src = url;
      });
      if (d && isFinite(d)) {
        t.duration = Math.round(d);
        await db.put('tracks', t);
        bus.emit('track-meta', t);
      }
    } catch { /* skip */ }
    await new Promise((r) => setTimeout(r, 8));
  }
  durationRunning = false;
  bus.emit('library', lib);
}

// ---------- resolving a playable url ----------
export async function resolveUrl(track, { forProbe = false } = {}) {
  if (!track) return null;
  if (sessionFiles.has(track.id)) return URL.createObjectURL(sessionFiles.get(track.id));
  if (track.src === 'native') {
    return native.prepareTrack(track, { forProbe });
  }
  const source = lib.sources.find((s) => s.id === track.sourceId);
  if (!source) return null;
  if (source.kind === 'dir' && source.handle) {
    const file = await fileFromDir(source.handle, track.relPath);
    return file ? URL.createObjectURL(file) : null;
  }
  if (source.kind === 'files') {
    const h = fileHandles.get(track.relPath);
    if (h) {
      const perm = await h.queryPermission?.({ mode: 'read' });
      if (perm === 'granted' || !h.queryPermission) {
        const f = await h.getFile();
        return URL.createObjectURL(f);
      }
    }
  }
  return null;
}

async function fileFromDir(root, relPath) {
  const parts = relPath.split('/');
  const name = parts.pop();
  let dir = root;
  let key = `${root.name}`;
  for (const part of parts) {
    key += `/${part}`;
    let cached = dirHandles.get(key);
    if (!cached) {
      cached = await dir.getDirectoryHandle(part);
      dirHandles.set(key, cached);
    }
    dir = cached;
  }
  try {
    const fh = await dir.getFileHandle(name);
    return await fh.getFile();
  } catch {
    return null;
  }
}

// ---------- permissions ----------
export async function permissionState() {
  const dirs = lib.sources.filter((s) => s.kind === 'dir' && s.handle);
  if (!dirs.length) return 'none';
  let state = 'granted';
  for (const s of dirs) {
    try {
      const p = await s.handle.queryPermission({ mode: 'read' });
      if (p === 'prompt') state = 'prompt';
      else if (p === 'denied') state = 'denied';
    } catch { state = 'prompt'; }
  }
  return state;
}

export async function requestAccess() {
  let granted = false;
  for (const s of lib.sources.filter((x) => x.kind === 'dir' && x.handle)) {
    try {
      const p = await s.handle.requestPermission({ mode: 'read' });
      if (p === 'granted') granted = true;
    } catch { /* ignore */ }
  }
  if (granted) {
    lib.needsReconnect = false;
    bus.emit('permission', 'granted');
    queueDurations();
    return true;
  }
  return false;
}

// ---------- queries ----------
export function sortedTracks(list = lib.tracks, sort = 'title', dir = 'asc') {
  const arr = list.slice();
  const mul = dir === 'desc' ? -1 : 1;
  const key = {
    title: (t) => t.title || '',
    artist: (t) => `${t.artist || ''} ${t.album || ''}`,
    album: (t) => `${t.album || ''} ${String(t.trackNo).padStart(3, '0')}`,
    added: (t) => t.added || 0,
    duration: (t) => t.duration || 0,
    played: (t) => t.playedAt || 0,
  }[sort] || ((t) => t.title || '');
  arr.sort((a, b) => {
    const va = key(a), vb = key(b);
    if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * mul;
    return collator.compare(String(va), String(vb)) * mul;
  });
  return arr;
}

export function albums() {
  const map = new Map();
  for (const t of lib.tracks) {
    const key = t.albumKey || albumKeyOf(t);
    if (!map.has(key)) {
      map.set(key, {
        key, album: albumTitleOf(t), artist: t.albumArtist || t.artist,
        artId: t.artId, tracks: [], year: t.year, duration: 0,
      });
    }
    const a = map.get(key);
    a.tracks.push(t);
    if (!a.artId && t.artId) a.artId = t.artId;
    a.duration += t.duration || 0;
  }
  const out = Array.from(map.values());
  out.forEach((a) => a.tracks.sort((x, y) => (x.discNo - y.discNo) || (x.trackNo - y.trackNo) || collator.compare(x.title, y.title)));
  out.sort((a, b) => collator.compare(a.album, b.album));
  return out;
}

// ---------- mixes ----------
// Built only from what the phone already knows: how often something was played,
// when it was added, when it was last heard. No metadata, no network.
// Mixes are built from what he actually does, and each one says what it is.
// Play counts are the only real signal this app has, so the most-played mix is
// weighted by them and nothing pretends to be a taste model.
let currentTrackId = null;
export function setMixContext(trackId) { currentTrackId = trackId || null; }

export function mixes() {
  const now = Date.now();
  const day = Math.floor(now / 86400000);
  const week = 7 * 86400000;
  const out = [];

  const played = lib.tracks
    .filter((t) => (t.playCount || 0) >= 2)
    .sort((a, b) => (b.playCount - a.playCount) || ((b.playedAt || 0) - (a.playedAt || 0)));
  if (played.length >= 3) {
    out.push({ id: 'repeat', title: t('mixRepeat'), sub: t('mixRepeatSub'), tracks: played.slice(0, 40), artId: played[0].artId });
  }

  const fresh = lib.tracks
    .filter((t) => t.added && now - t.added < week)
    .sort((a, b) => (b.added || 0) - (a.added || 0));
  if (fresh.length >= 3) {
    out.push({ id: 'new', title: t('mixNewWeek'), sub: t('mixNewWeekSub'), tracks: fresh.slice(0, 40), artId: fresh[0].artId });
  }

  const forgotten = lib.tracks
    .filter((t) => t.playedAt && now - t.playedAt > 21 * 86400000)
    .sort((a, b) => a.playedAt - b.playedAt);
  if (forgotten.length >= 5) {
    out.push({ id: 'forgotten', title: t('mixForgotten'), sub: t('mixForgottenSub'), tracks: forgotten.slice(0, 40), artId: forgotten[0].artId });
  }

  // Similar to whatever is playing: same artist, then same album, never the
  // track itself and never the same list twice.
  const cur = currentTrackId ? lib.byId.get(currentTrackId) : null;
  if (cur) {
    const same = lib.tracks.filter((x) => x.id !== cur.id && (
      (cur.artistKey && x.artistKey === cur.artistKey) || (cur.albumKey && x.albumKey === cur.albumKey)
    ));
    if (same.length >= 3) {
      out.push({ id: 'similar', title: t('mixSimilar'), sub: t('mixSimilarSub')(cur.artist || cur.album || ''), tracks: same.slice(0, 40), artId: same[0].artId });
    }
  }

  if (lib.tracks.length >= 12) {
    const shuffled = lib.tracks
      .map((x) => ({ t: x, r: hash(`${x.id}:${day}`) }))
      .sort((a, b) => a.r - b.r)
      .map((x) => x.t);
    out.push({ id: 'daily', title: t('mixShuffle'), sub: t('mixShuffleSub'), tracks: shuffled.slice(0, 50), artId: shuffled[0].artId });
  }
  return out;
}


// Files credit several people in one string: "Afroto/El Waili", "A & B",
// "A feat. B". A person should find their artist once, so the credit is split
// into names and the track belongs to each of them.
const ARTIST_SPLIT = /\s*(?:\/|,|&|×|\+)\s*|\s+(?:feat\.?|ft\.?|featuring|with|x)\s+/i;
export function splitArtists(credit) {
  const raw = String(credit || '').trim();
  if (!raw || /^<unknown>$/i.test(raw)) return [];
  return [...new Set(raw.split(ARTIST_SPLIT).map((x) => x.trim()).filter(Boolean))];
}

// Merging is the manual counterpart to parsing: "Afroto", "AFROTO" and
// "Afroto " are the same person, and no rule can be sure of that.
export async function mergeArtists(fromName, intoName) {
  const from = String(fromName || '').trim();
  const into = String(intoName || '').trim();
  if (!from || !into || from.toLowerCase() === into.toLowerCase()) return 0;
  const touched = [];
  for (const t of lib.tracks) {
    const names = splitArtists(t.artist);
    if (!names.some((n) => n.toLowerCase() === from.toLowerCase())) continue;
    const next = [...new Set(names.map((n) => (n.toLowerCase() === from.toLowerCase() ? into : n)))];
    t.artist = next.join(', ');
    t.artistKey = t.artist.toLowerCase();
    touched.push(t);
  }
  if (touched.length) await saveTracks(touched);
  bus.emit('library', lib);
  return touched.length;
}

export function artists() {
  const map = new Map();
  for (const t of lib.tracks) {
    const names = splitArtists(t.artist);
    const list = names.length ? names : ['Unknown artist'];
    for (const name of list) {
      const key = name.toLowerCase();
      if (!map.has(key)) map.set(key, { key, artist: name, artId: t.artId, tracks: [], albums: new Set() });
      const a = map.get(key);
      if (!a.tracks.includes(t)) a.tracks.push(t);
      if (!a.artId && t.artId) a.artId = t.artId;
      a.albums.add(t.albumKey);
    }
  }
  const out = Array.from(map.values());
  out.forEach((a) => { a.albumCount = a.albums.size; delete a.albums; });
  out.sort((a, b) => collator.compare(a.artist, b.artist));
  return out;
}

// A folder is shown by its own name, the way a person says it. When two
// folders share a name the parent line tells them apart; a full path never
// appears on screen.
export function folders() {
  const map = new Map();
  for (const t of lib.tracks) {
    const f = t.folder || '(root)';
    if (!map.has(f)) map.set(f, { key: f, folder: f, name: folderName({ folder: f }) || f, tracks: [] });
    map.get(f).tracks.push(t);
  }
  const list = Array.from(map.values());
  const counts = new Map();
  for (const f of list) counts.set(f.name, (counts.get(f.name) || 0) + 1);
  for (const f of list) {
    const parts = String(f.folder).split(/[\\/]/).filter(Boolean);
    const parent = parts.slice(0, -1).pop() || '';
    f.parent = counts.get(f.name) > 1 ? parent : '';
    // four different pictures, never the same cover four times
    const seen = new Set();
    const covers = [];
    for (const t of f.tracks) {
      if (!t.artId || seen.has(t.artId)) continue;
      seen.add(t.artId);
      covers.push(t.artId);
      if (covers.length === 4) break;
    }
    f.covers = covers;
  }
  return list.sort((a, b) => collator.compare(a.name, b.name) || collator.compare(a.parent, b.parent));
}

// The same song twice is the most common mess in a library assembled from
// folders, SD cards and other players. Two files count as the same song when the
// title and artist match and the lengths agree within a second.
export function duplicateGroups() {
  const by = new Map();
  for (const t of lib.tracks) {
    const key = `${String(t.title || '').toLowerCase().trim()}|${String(t.artist || '').toLowerCase().trim()}|${Math.round((t.duration || 0) / 1)}`;
    if (!by.has(key)) by.set(key, []);
    by.get(key).push(t);
  }
  return [...by.values()].filter((g) => g.length > 1).sort((a, b) => b.length - a.length);
}

// Keep the copy that carries the most work (a cover, plays, a favourite) and
// drop the rest from the library. The files themselves are never touched.
export async function keepOneOf(group) {
  const score = (t) => (t.artId ? 4 : 0) + (t.fav ? 3 : 0) + Math.min(3, (t.playCount || 0)) + (t.title && !/^\d+$/.test(t.title) ? 2 : 0);
  const sorted = [...group].sort((a, b) => score(b) - score(a));
  const keep = sorted[0];
  let removed = 0;
  for (const t of sorted.slice(1)) { await removeTrack(t.id); removed++; }
  return { keep, removed };
}

export function favourites() {
  return lib.tracks.filter((t) => t.fav);
}

// When a file entered the library, which is not the file's own date: he moves
// audio in from the laptop and the file's date is whatever that file says.
export function recentlyAdded(limit = 12) {
  const when = (t) => (typeof t.added === 'number' ? t.added : (typeof t.addedAt === 'number' ? t.addedAt : 0));
  return lib.tracks.filter((t) => when(t) > 0).sort((a, b) => when(b) - when(a)).slice(0, limit);
}

export function recentlyPlayed(limit = 12) {
  return lib.tracks.filter((t) => t.playedAt).sort((a, b) => b.playedAt - a.playedAt).slice(0, limit);
}

// One normaliser, used on both sides. Arabic is written several ways: the same
// name with a hamza or without, with a yaa or an alef maqsura, with a taa
// marbuta or a haa, with or without diacritics and tatweel. A person types the
// name they say, not the spelling the file happens to carry.
export function normaliseArabic(input) {
  return String(input || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, '')   // diacritics
    .replace(/\u0640/g, '')                                    // tatweel
    .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627')      // alef forms -> alef
    .replace(/\u0649/g, '\u064A')                             // alef maqsura -> yaa
    .replace(/\u0629/g, '\u0647')                             // taa marbuta -> haa
    .replace(/[\u0624]/g, '\u0648')                           // waw with hamza -> waw
    .replace(/[\u0626]/g, '\u064A');                          // yaa with hamza -> yaa
}

export function search(query, limit = 60) {
  const q = normaliseArabic(query).trim();
  if (!q) return [];
  const tokens = q.split(/\s+/).filter(Boolean);
  const scored = [];
  for (const t of lib.tracks) {
    const hay = t.hay || normaliseArabic(`${t.title} ${t.artist} ${t.album}`);
    let score = 0;
    let ok = true;
    for (const tok of tokens) {
      const at = hay.indexOf(tok);
      if (at < 0) { ok = false; break; }
      score += at === 0 ? 6 : 2;
    }
    if (!ok) continue;
    if (normaliseArabic(t.title).startsWith(q)) score += 8;
    if (normaliseArabic(t.artist).startsWith(q)) score += 4;
    score += Math.min(3, (t.playCount || 0) / 4);
    scored.push([score, t]);
  }
  scored.sort((a, b) => b[0] - a[0]);
  return scored.slice(0, limit).map((x) => x[1]);
}

// ---------- mutations ----------
export async function toggleFavourite(trackId) {
  const t = lib.byId.get(trackId);
  if (!t) return false;
  t.fav = !t.fav;
  await db.put('tracks', t);
  bus.emit('library', lib);
  return t.fav;
}

export async function recordPlay(track) {
  if (!track) return;
  track.playedAt = Date.now();
  track.playCount = (track.playCount || 0) + 1;
  await db.put('tracks', track);
  // a play is not a change to the library: nothing on screen needs rebuilding,
  // and rebuilding it under the person's thumb is what threw the list to the top
  bus.emit('library', lib, { reason: 'play' });
}

export async function removeTrack(trackId) {
  const t = lib.byId.get(trackId);
  if (!t) return;
  await db.del('tracks', trackId);
  lib.tracks = lib.tracks.filter((x) => x.id !== trackId);
  lib.byId.delete(trackId);
  fpIndex.delete(t.fp);
  bus.emit('library', lib);
}

// Removal keeps the entire track record, so putting it back is a write of the
// same object: tags, cover reference, play counts, everything the rescan would
// have lost.
export async function removeTracks(ids) {
  const removed = (ids || []).map((id) => lib.byId.get(id)).filter(Boolean);
  if (!removed.length) return [];
  const gone = new Set(removed.map((t) => t.id));
  for (const t of removed) {
    await db.del('tracks', t.id);
    lib.byId.delete(t.id);
    if (t.fp) fpIndex.delete(t.fp);
  }
  lib.tracks = lib.tracks.filter((x) => !gone.has(x.id));
  bus.emit('library', lib);
  return removed;
}

export async function restoreTracks(tracks) {
  const back = (tracks || []).filter(Boolean);
  if (!back.length) return 0;
  await db.bulkPut('tracks', back);
  for (const t of back) {
    lib.byId.set(t.id, t);
    if (t.fp) fpIndex.set(t.fp, t.id);
  }
  const have = new Set(lib.tracks.map((x) => x.id));
  lib.tracks = lib.tracks.concat(back.filter((t) => !have.has(t.id)));
  bus.emit('library', lib);
  return back.length;
}

export async function forgetSource(sourceId) {
  const ids = lib.tracks.filter((t) => t.sourceId === sourceId).map((t) => t.id);
  for (const id of ids) await db.del('tracks', id);
  lib.tracks = lib.tracks.filter((t) => t.sourceId !== sourceId);
  lib.byId = new Map(lib.tracks.map((t) => [t.id, t]));
  await db.del('sources', sourceId);
  lib.sources = lib.sources.filter((s) => s.id !== sourceId);
  bus.emit('library', lib);
}

export async function clearLibrary() {
  await db.clear('tracks');
  await db.clear('art');
  await db.clear('sources');
  lib.tracks = []; lib.byId.clear(); lib.sources = []; fpIndex.clear();
  bus.emit('library', lib);
}

// What the play counts already know, put in one place.
export function listeningStats() {
  const played = lib.tracks.filter((t) => (t.playCount || 0) > 0);
  const totalPlays = played.reduce((n, t) => n + (t.playCount || 0), 0);
  const topTracks = played.slice()
    .sort((a, b) => (b.playCount - a.playCount) || ((b.playedAt || 0) - (a.playedAt || 0)))
    .slice(0, 10);
  const byArtist = new Map();
  for (const t of played) {
    const names = splitArtists(t.artist);
    for (const name of (names.length ? names : ['Unknown artist'])) {
      const e = byArtist.get(name) || { name, plays: 0, tracks: 0 };
      e.plays += t.playCount || 0;
      e.tracks += 1;
      byArtist.set(name, e);
    }
  }
  const topArtists = [...byArtist.values()].sort((a, b) => b.plays - a.plays).slice(0, 10);
  const hours = lib.tracks.reduce((n, t) => n + (t.duration || 0), 0) / 3600;
  const lastPlayed = played.reduce((max, t) => Math.max(max, t.playedAt || 0), 0);
  return { played: played.length, totalPlays, hours, topTracks, topArtists, lastPlayed };
}

export function stats() {
  const total = lib.tracks.reduce((n, t) => n + (t.duration || 0), 0);
  const albumsCount = new Set(lib.tracks.map((t) => t.albumKey)).size;
  return { tracks: lib.tracks.length, albums: albumsCount, seconds: total, art: lib.tracks.filter((t) => t.artId).length };
}

// ---------- playlists ----------
export async function listPlaylists() {
  const { evaluate } = await import('./smart.js');
  const rows = await db.getAll('playlists');
  // a smart playlist has rules instead of ids: fill its list here, so every
  // screen that reads a playlist sees the current answer
  for (const p of rows) {
    if (p.smart) p.trackIds = evaluate(lib.tracks, p.smart).map((t) => t.id);
  }
  return rows.sort((a, b) => (b.updated || 0) - (a.updated || 0));
}
export async function createPlaylist(name) {
  const p = { id: `pl_${hash(name + Date.now())}`, name, trackIds: [], created: Date.now(), updated: Date.now() };
  await db.put('playlists', p);
  return p;
}
export async function updatePlaylist(p) {
  p.updated = Date.now();
  await db.put('playlists', p);
  return p;
}
export async function deletePlaylist(id) { await db.del('playlists', id); }

export async function addToPlaylist(playlistId, trackIds) {
  const p = (await db.getAll('playlists')).find((x) => x.id === playlistId);
  if (!p) return null;
  for (const id of trackIds) if (!p.trackIds.includes(id)) p.trackIds.push(id);
  return updatePlaylist(p);
}

// ---------- native (Android) import ----------
// Walk what he already granted and add only what is new. Nothing is removed and
// nothing he edited is touched: a file that has moved is reported, not deleted,
// because the library is his and a refresh is not a cleanup.
export async function refreshLibrary() {
  const before = lib.tracks.length;
  const missing = [];
  for (const src of lib.sources.slice()) {
    try {
      if (src.kind === 'native') { await importNativeLibrary(); continue; }
      if (src.kind !== 'dir' || !src.handle) continue;
      const found = [];
      await walkDirectory(src.handle, '', found, 0);
      await ingestEntries(found, { source: src, kind: 'dir' });
      const here = new Set(found.map((f) => f.relPath));
      for (const t of lib.tracks) {
        if (t.sourceId === src.id && t.relPath && !here.has(t.relPath)) missing.push(t.relPath);
      }
    } catch { /* a folder that is no longer readable is skipped, not fatal */ }
  }
  await loadLibrary();
  bus.emit('library', lib);
  return { added: Math.max(0, lib.tracks.length - before), missing };
}

export async function importNativeLibrary() {
  const info = await native.requestPermission();
  if (!info.ok) {
    toast(info.message || 'Permission needed to read your music');
    return 0;
  }
  let found = await native.scan();
  if (found && !Array.isArray(found) && found.needsPermission) {
    const again = await native.requestPermission();
    if (!again.ok) { toast(t('tNoAccess')); return 0; }
    found = await native.scan();
  }
  if (!Array.isArray(found)) found = [];
  if (!found.length) {
    toast(t('tNoAudioPhone'), 3200);
    return 0;
  }
  const sourceId = 'src_native';
  let source = lib.sources.find((s) => s.id === sourceId);
  if (!source) {
    source = { id: sourceId, kind: 'native', name: 'This device', added: Date.now() };
    await db.put('sources', source);
    lib.sources.push(source);
  }
  const batch = [];
  let added = 0;
  const artCacheKeys = new Set();
  for (const row of found) {
    const fp = `native:${row.id}|${row.size || 0}`;
    if (fpIndex.has(fp)) continue;
    const id = `t_${hash(fp)}`;
    // Embedded cover art lives in the audio file, so the lookup needs the
    // track id; the legacy albumart provider returns nothing on modern Android.
    let artId = null;
    if (row.albumId && !artCacheKeys.has(row.albumId)) {
      artCacheKeys.add(row.albumId);
      try {
        const dataUrl = await native.getArtwork(row.albumId, row.id);
        if (dataUrl) {
          const blob = await (await fetch(dataUrl)).blob();
          artId = `art_a${row.albumId}`;
          await db.put('art', { id: artId, blob });
        }
      } catch { /* no art */ }
    }
    if (!artId && row.albumId && artCacheKeys.has(row.albumId)) {
      const known = lib.tracks.find((t) => t.albumId === row.albumId && t.artId);
      if (known) artId = known.artId;
    }
    const track = {
      id, fp, name: row.title, relPath: row.path || row.title, folder: row.folder || '',
      title: row.title, artist: row.artist || 'Unknown artist', album: row.album || '',
      albumArtist: row.albumArtist || row.artist || 'Unknown artist',
      genre: row.genre || '', composer: '', trackNo: row.track || 0, discNo: row.disc || 0, year: row.year || '',
      duration: row.duration ? Math.round(row.duration / 1000) : 0,
      size: row.size || 0, mtime: row.mtime || 0, artId,
      sourceId, src: 'native', nativeId: row.id, uri: row.uri, albumId: row.albumId,
      added: Date.now(), playedAt: 0, playCount: 0, fav: false,
      hay: `${row.title} ${row.artist} ${row.album} ${row.folder || ''}`.toLowerCase(),
    };
    track.albumKey = `${track.albumArtist}||${track.album}`.toLowerCase();
    track.artistKey = (track.artist || '').toLowerCase();
    fpIndex.set(fp, id);
    lib.byId.set(id, track);
    lib.tracks.push(track);
    batch.push(track);
    added++;
    if (batch.length >= 50) { await saveTracks(batch.splice(0)); bus.emit('import', { phase: 'read', done: added, total: found.length }); }
  }
  if (batch.length) await saveTracks(batch);
  bus.emit('library', lib);
  toast(added ? t('addedDevice')(added) : t('libraryUpToDate'));
  return added;
}

export async function checkNativePermission() {
  if (!native.available()) return 'unavailable';
  return native.hasPermission();
}


// ---------- file access for tag + lyric readers ----------
export async function fileForTrack(track) {
  if (!track) return null;
  if (sessionFiles.has(track.id)) return sessionFiles.get(track.id);
  if (track.src === 'native') return null;
  const source = lib.sources.find((s) => s.id === track.sourceId);
  if (!source) return null;
  if (source.kind === 'dir' && source.handle) return fileFromDir(source.handle, track.relPath);
  if (source.kind === 'files') {
    const h = fileHandles.get(track.relPath);
    if (h) return h.getFile();
  }
  return null;
}

// A .lrc sitting next to the audio file wins over any lookup.
export async function lrcForTrack(track) {
  const source = lib.sources.find((s) => s.id === track.sourceId);
  if (!source || source.kind !== 'dir' || !source.handle) return null;
  const rel = track.relPath.replace(/\.[^.]+$/, '.lrc');
  try {
    const f = await fileFromDir(source.handle, rel);
    if (!f) return null;
    const text = await f.text();
    return text?.trim() ? text : null;
  } catch { return null; }
}

// A cover.jpg / folder.jpg beside the files, used when a tag has no art.
export async function folderArtFor(track) {
  const source = lib.sources.find((s) => s.id === track.sourceId);
  if (!source || source.kind !== 'dir' || !source.handle) return null;
  const dir = track.folder ? `${track.folder}/` : '';
  for (const name of ['cover.jpg', 'folder.jpg', 'Cover.jpg', 'front.jpg', 'cover.png']) {
    try {
      const f = await fileFromDir(source.handle, dir + name);
      if (f) return f;
    } catch { /* next */ }
  }
  return null;
}


// Covers found after import: try each album once, in the background, so a
// library imported before the artwork lookup worked fills itself in.
let backfillRunning = false;
export async function backfillArt() {
  if (backfillRunning || !native.available()) return 0;
  backfillRunning = true;
  let fixed = 0;
  try {
    const pending = new Map();
    for (const t of lib.tracks) {
      if (t.src !== 'native' || t.artId || !t.albumId) continue;
      if (!pending.has(t.albumId)) pending.set(t.albumId, []);
      pending.get(t.albumId).push(t);
    }
    for (const [albumId, group] of pending) {
      const dataUrl = await native.getArtwork(albumId, group[0].nativeId);
      if (!dataUrl) continue;
      const artId = `art_a${albumId}`;
      try {
        const blob = await (await fetch(dataUrl)).blob();
        await db.put('art', { id: artId, blob });
      } catch { continue; }
      const touched = [];
      for (const t of group) { t.artId = artId; touched.push(t); }
      await saveTracks(touched);
      fixed += touched.length;
      if (fixed % 40 === 0) bus.emit('library', lib);
    }
    if (fixed) bus.emit('library', lib);
  } catch { /* keep whatever we found */ }
  backfillRunning = false;
  return fixed;
}


// ---------- filling blanks from folder and file names ----------
// Most of this library is untagged, and the names on disk already say what the
// tags would: "Artist/Album/03 - Title.mp3". This proposes values for fields that
// are EMPTY and nothing else - a tag that is there is never touched, because the
// person's own tags are the truth and this is only a guess about blanks.
const GENERIC_DIR = /^(music|musics|download|downloads|telegram|whatsapp|audio|songs|song|recordings?|voice|dcim|storage|emulated|0|sdcard|android|media|movies|podcasts|untagged|unknown|misc|other|new folder|tracks|albums?)$/i;

function blank(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s || /^<unknown>$/i.test(s) || s === '0') return true;
  return /^\d{1,3}$/.test(s);          // a title that is only a track number
}

function cleanName(name) {
  return String(name || '')
    .replace(/\.[a-z0-9]{2,4}$/i, '')
    .replace(/_+/g, ' ')
    .replace(/^\s*\d{1,3}\s*[-.·)]\s*/, '')
    .replace(/^\s*\d{1,3}\s+/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function proposeTagFills() {
  const out = [];
  for (const t of lib.tracks) {
    const parts = String(t.relPath || t.folder || '').split('/').filter(Boolean);
    const fileName = parts.length ? parts[parts.length - 1] : (t.name || '');
    const dirs = parts.slice(0, -1).filter((d) => !GENERIC_DIR.test(d));
    const parent = dirs[dirs.length - 1] || '';
    const grand = dirs[dirs.length - 2] || '';
    const patch = {};
    if (blank(t.title)) {
      const guess = cleanName(fileName);
      if (guess && !/^\d{1,3}$/.test(guess)) patch.title = guess;
    }
    // Two meaningful folders means Artist/Album; one means the folder is the
    // artist and there is no album to name.
    if (blank(t.artist)) {
      if (grand) patch.artist = grand;
      else if (parent) patch.artist = parent;
    }
    if (blank(t.album) && parent) patch.album = parent;
    if (Object.keys(patch).length) out.push({ id: t.id, patch });
  }
  return out;
}

export async function applyTagFills(proposals) {
  const undo = [];
  const touched = [];
  for (const p of proposals || []) {
    const t = lib.byId.get(p.id);
    if (!t) continue;
    const before = {};
    let changed = false;
    for (const [k, v] of Object.entries(p.patch || {})) {
      if (!blank(t[k])) continue;            // never overwrite something real
      before[k] = t[k] === undefined ? null : t[k];
      t[k] = v;
      changed = true;
    }
    if (!changed) continue;
    if (t.artist) t.artistKey = String(t.artist).toLowerCase();
    t.albumKey = albumKeyOf(t);
    t.hay = normaliseArabic(`${t.title} ${t.artist} ${t.album} ${t.folder || ''}`);
    t.hayV = 2;
    undo.push({ id: t.id, before });
    touched.push(t);
  }
  if (touched.length) {
    await saveTracks(touched);
    await setMeta('tagUndo', { at: Date.now(), items: undo });
  }
  bus.emit('library', lib);
  return touched.length;
}

export async function tagUndoState() {
  const u = await getMeta('tagUndo');
  return u && u.items?.length ? u : null;
}

export async function undoTags() {
  const u = await getMeta('tagUndo');
  if (!u || !u.items?.length) return 0;
  const touched = [];
  for (const item of u.items) {
    const t = lib.byId.get(item.id);
    if (!t) continue;
    for (const [k, v] of Object.entries(item.before || {})) t[k] = v === null ? '' : v;
    t.artistKey = String(t.artist || '').toLowerCase();
    t.albumKey = albumKeyOf(t);
    t.hay = normaliseArabic(`${t.title} ${t.artist} ${t.album} ${t.folder || ''}`);
    t.hayV = 2;
    touched.push(t);
  }
  if (touched.length) await saveTracks(touched);
  await setMeta('tagUndo', null);
  bus.emit('library', lib);
  return touched.length;
}

// ---------- editing what a file says about itself ----------
// Nothing here touches the file on disk: Venx keeps its own names, so an edit
// survives a rescan and works for files that have no tags at all.
export async function updateTrackInfo(trackIds, patch, { wholeAlbum = false } = {}) {
  const seeds = trackIds.map((id) => lib.byId.get(id)).filter(Boolean);
  if (!seeds.length) return 0;
  const targets = new Map();
  for (const seed of seeds) {
    targets.set(seed.id, seed);
    if (!wholeAlbum) continue;
    const key = seed.albumKey || albumKeyOf(seed);
    for (const t of lib.tracks) if ((t.albumKey || albumKeyOf(t)) === key) targets.set(t.id, t);
  }
  const touched = [];
  for (const t of targets.values()) {
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) continue;
      if (k === 'album' && wholeAlbum && t.id !== seeds[0].id && patch.album !== undefined) t.album = patch.album;
      else t[k] = v;
    }
    t.albumArtist = t.albumArtist && t.album ? t.albumArtist : (t.artist || 'Unknown artist');
    t.artistKey = (t.artist || '').toLowerCase();
    t.albumKey = albumKeyOf(t);
    t.hay = normaliseArabic(`${t.title} ${t.artist} ${t.album} ${t.folder || ''}`);
    t.hayV = 2;
    touched.push(t);
  }
  await saveTracks(touched);
  bus.emit('library', lib);
  return touched.length;
}

export async function setCoverFor(trackIds, blob, { wholeAlbum = false } = {}) {
  const seeds = trackIds.map((id) => lib.byId.get(id)).filter(Boolean);
  if (!seeds.length || !blob) return 0;
  const key = wholeAlbum ? (seeds[0].albumKey || albumKeyOf(seeds[0])) : seeds[0].id;
  const artId = `art_u${Math.abs(hash(`${key}|${Date.now()}`))}`;
  await db.put('art', { id: artId, blob });
  const targets = wholeAlbum
    ? lib.tracks.filter((t) => (t.albumKey || albumKeyOf(t)) === key)
    : seeds;
  for (const t of targets) t.artId = artId;
  await saveTracks(targets);
  bus.emit('library', lib);
  return targets.length;
}

// Album covers from the public iTunes catalogue. Only used when the user asks
// for it, for a name they typed, so nothing about the library leaves the phone.
export async function searchCovers(query) {
  const q = String(query || '').trim();
  if (!q) return [];
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=album&limit=12`;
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
  } catch { return []; }
  try {
    const json = JSON.parse(text);
    return (json.results || [])
      .map((r) => ({
        url: String(r.artworkUrl100 || '').replace('100x100bb', '600x600bb'),
        album: r.collectionName || '',
        artist: r.artistName || '',
      }))
      .filter((r) => r.url);
  } catch { return []; }
}

// Fill covers only where there is nothing. A cover the person set is never
// touched, and every fetched cover carries its source so it can be undone.
export async function fillMissingCovers({ limit = 25, onProgress = null } = {}) {
  const missing = lib.tracks.filter((t) => !t.artId).slice(0, limit);
  let filled = 0; let missed = 0;
  for (const t of missing) {
    try {
      const artist = t.artist && !/^<unknown>$/i.test(t.artist) ? t.artist : '';
      const query = [artist, t.album || t.title].filter(Boolean).join(' ').trim();
      if (!query) { missed++; continue; }
      const hits = await searchCovers(query);
      const hit = hits[0];
      if (!hit?.url) { missed++; continue; }
      const blob = await coverBlobFromUrl(hit.url);
      if (!blob) { missed++; continue; }
      const artId = `art_l${Math.abs(hash(`${t.id}|${hit.url}`))}`;
      await db.put('art', { id: artId, blob });
      t.artId = artId;
      t.artSource = 'lookup';
      await saveTracks([t]);
      filled++;
      bus.emit('library', lib);
    } catch { missed++; }
    if (onProgress) onProgress({ filled, missed, done: filled + missed, total: missing.length });
  }
  return { filled, missed, remaining: lib.tracks.filter((t) => !t.artId).length };
}

// Undo: forget every cover that came from a lookup, leave the rest alone.
// Measure the loudness of tracks that have not been measured yet. The number is
// written onto the track so it is paid for once, not on every play.
// A backup is the part that cannot be rebuilt from his files: tags he set,
// favourites, play counts, measured loudness, playlists and settings. The audio
// stays where it is.
export async function exportLibrary() {
  const settings = await getSettings();
  const playlists = await db.getAll('playlists');
  return {
    app: 'venx',
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: {
      theme: settings.theme, accent: settings.accent, layout: settings.layout,
      lang: settings.lang, seek: settings.seek, normalise: settings.normalise,
      hideCalls: settings.hideCalls, sort: settings.sort,
    },
    tracks: lib.tracks.map((t) => ({
      key: t.relPath || t.name,
      title: t.title, artist: t.artist, album: t.album, albumArtist: t.albumArtist,
      trackNo: t.trackNo, genre: t.genre, fav: !!t.fav, playCount: t.playCount || 0,
      loudDb: typeof t.loudDb === 'number' ? t.loudDb : null,
    })),
    playlists: (playlists || []).map((p) => ({
      name: p.name, trackKeys: (p.trackIds || []).map((id) => lib.byId.get(id)?.relPath || lib.byId.get(id)?.name).filter(Boolean),
    })),
  };
}

export async function restoreLibrary(data) {
  if (!data || data.app !== 'venx' || !Array.isArray(data.tracks)) return { ok: false, error: 'not a Venx backup' };
  const byKey = new Map();
  for (const t of lib.tracks) byKey.set(t.relPath || t.name, t);
  const touched = [];
  for (const row of data.tracks) {
    const t = byKey.get(row.key);
    if (!t) continue;
    for (const k of ['title', 'artist', 'album', 'albumArtist', 'trackNo', 'genre', 'loudDb']) {
      if (row[k] !== undefined && row[k] !== null) t[k] = row[k];
    }
    if (typeof row.fav === 'boolean') t.fav = row.fav;
    if (typeof row.playCount === 'number') t.playCount = row.playCount;
    touched.push(t);
  }
  if (touched.length) await saveTracks(touched);
  if (data.settings) await setSettings(data.settings);
  bus.emit('library', lib);
  return { ok: true, applied: touched.length, missing: data.tracks.length - touched.length };
}

export async function analyseLoudness({ limit = 20, onProgress = null } = {}) {
  const todo = lib.tracks.filter((t) => typeof t.loudDb !== 'number').slice(0, limit);
  let done = 0; let failed = 0;
  for (const t of todo) {
    const res = await native.analyseLoudness(t.uri || t.relPath || t.name);
    if (res?.ok && typeof res.db === 'number') {
      t.loudDb = res.db;
      t.loudSource = 'measured';
      await saveTracks([t]);
      done++;
    } else { failed++; }
    if (onProgress) onProgress({ done, failed, total: todo.length });
  }
  const remaining = lib.tracks.filter((t) => typeof t.loudDb !== 'number').length;
  bus.emit('library', lib);
  return { done, failed, remaining };
}

export async function clearLookupCovers() {
  const targets = lib.tracks.filter((t) => t.artSource === 'lookup');
  for (const t of targets) { t.artId = null; delete t.artSource; }
  if (targets.length) await saveTracks(targets);
  bus.emit('library', lib);
  return targets.length;
}

export async function coverBlobFromUrl(url) {
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    return await r.blob();
  } catch { return null; }
}
