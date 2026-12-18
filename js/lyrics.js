// Venx — lyrics engine.
// Order per track: embedded tag -> .lrc next to the file -> LRCLIB -> Arabic
// lyric sites (by title and artist) -> manual paste. Every result is cached,
// including "not found", so a track is never re-searched on every play.
import { db } from './db.js';
import { native } from './native.js';
import { lib } from './library.js';

const UA = 'Venx/0.1 (+https://github.com/A7medAbde7hamid/venx)';
const AR_SITES = ['ghanniha.com', 'araablyrics.com', 'wneen.com', 'lyricsat.com', 'fnanen.com'];

// ---------- normalisation ----------
const AR_MAP = { 'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ٱ': 'ا', 'ى': 'ي', 'ة': 'ه', 'ؤ': 'و', 'ئ': 'ي' };
export function norm(s = '') {
  return String(s).toLowerCase()
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآٱىةؤئ]/g, (c) => AR_MAP[c] || c)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function cleanQuery(s = '') {
  return String(s)
    .replace(/\((?:feat\.?|ft\.?|with)[^)]*\)/gi, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\s*[-–]\s*(?:remaster(?:ed)?|official\s*\w*|lyrics?|audio|video|clip).*$/gi, '')
    .replace(/\s*\(\s*(?:remaster(?:ed)?|deluxe|bonus)[^)]*\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------- LRC parsing ----------
const TIME_RE = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
export function parseLrc(text) {
  if (!text) return null;
  const lines = [];
  let hasWordTags = false;
  for (const raw of text.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(TIME_RE)];
    if (!stamps.length) continue;
    const body = raw.replace(TIME_RE, '').trim();
    if (!body) continue;
    if (/<\d{1,3}:\d{2}[.:]\d{1,3}>/.test(body)) hasWordTags = true;
    for (const m of stamps) {
      const min = Number(m[1]);
      const sec = Number(m[2]);
      const frac = m[3] ? Number(`0.${m[3].padEnd(3, '0')}`) : 0;
      lines.push({ t: min * 60 + sec + frac, text: body.replace(/<\d{1,3}:\d{2}[.:]\d{1,3}>/g, '').trim() });
    }
  }
  if (!lines.length) return null;
  lines.sort((a, b) => a.t - b.t);
  // drop duplicate timestamps
  const out = [];
  for (const l of lines) if (!out.length || Math.abs(out[out.length - 1].t - l.t) > 0.01) out.push(l);
  return { lines: out, wordLevel: hasWordTags };
}

export function toLrc(lines) {
  return lines.map((l) => {
    const m = Math.floor(l.t / 60);
    const s = (l.t % 60).toFixed(2).padStart(5, '0');
    return `[${String(m).padStart(2, '0')}:${s}]${l.text}`;
  }).join('\n');
}

function plainToLines(text) {
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
}

// ---------- cache ----------
export async function getCached(trackId) {
  return db.get('lyrics', trackId);
}

export async function put(record) {
  record.updatedAt = Date.now();
  await db.put('lyrics', record);
  return record;
}

const inflight = new Map();

// ---------- network ----------
async function fetchText(url, { json = false } = {}) {
  if (native.available() && native.httpGet) {
    const res = await native.httpGet(url);
    if (!res?.ok) throw new Error(`HTTP ${res?.status}`);
    return json ? JSON.parse(res.data) : res.data;
  }
  const res = await fetch(url, { headers: { Accept: json ? 'application/json' : 'text/html' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return json ? res.json() : res.text();
}

// ---------- LRCLIB ----------
async function lrclib(track, override = null) {
  const artist = cleanQuery(override?.artist ?? track.artist);
  const title = cleanQuery(override?.title ?? track.title);
  const album = cleanQuery(track.album || '');
  const dur = Math.round(track.duration || 0);
  const qs = new URLSearchParams({ artist_name: artist, track_name: title });
  if (album) qs.set('album_name', album);
  if (dur) qs.set('duration', String(dur));
  try {
    const rec = await fetchText(`https://lrclib.net/api/get?${qs}`, { json: true });
    if (rec && (rec.syncedLyrics || rec.plainLyrics)) return fromLrclib(rec, 'exact');
  } catch { /* fall through to search */ }

  const q = new URLSearchParams({ track_name: title, artist_name: artist });
  try {
    const list = await fetchText(`https://lrclib.net/api/search?${q}`, { json: true });
    if (Array.isArray(list) && list.length) {
      const scored = list
        .filter((r) => r.syncedLyrics || r.plainLyrics)
        .map((r) => ({ r, d: Math.abs((r.duration || 0) - dur) }))
        .filter((x) => !dur || x.d <= 5)
        .sort((a, b) => a.d - b.d);
      if (scored.length) return fromLrclib(scored[0].r, 'search');
    }
  } catch { /* offline or blocked */ }
  return null;
}

function fromLrclib(rec, how) {
  if (rec.instrumental) return { state: 'instrumental', source: 'lrclib', how };
  const synced = rec.syncedLyrics ? parseLrc(rec.syncedLyrics) : null;
  if (synced) return { state: 'synced', lines: synced.lines, wordLevel: synced.wordLevel, source: 'lrclib', how, plain: rec.plainLyrics || null };
  if (rec.plainLyrics) return { state: 'plain', plain: rec.plainLyrics, source: 'lrclib', how };
  return null;
}

// ---------- Arabic sites ----------
// These pages are server-rendered HTML with no CORS headers, so on the web
// build the browser cannot read them; in the Android wrapper the request goes
// through the native HTTP bridge and works. Either way the result is cached.
async function arabicSites(track, override = null) {
  if (!native.available()) return null;
  const title = cleanQuery(override?.title ?? track.title);
  const artist = cleanQuery(override?.artist ?? track.artist);
  for (const site of AR_SITES) {
    try {
      const searchUrl = `https://${site}/?s=${encodeURIComponent(`${title} ${artist}`)}`;
      const html = await fetchText(searchUrl);
      const link = pickLyricLink(html, site, title);
      if (!link) continue;
      const page = await fetchText(link);
      const text = extractLyricBlock(page);
      if (text && text.split('\n').length >= 4) {
        return { state: 'plain', plain: text, source: site };
      }
    } catch { /* try the next site */ }
  }
  return null;
}

function pickLyricLink(html, site, title) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const want = norm(title);
  let best = null, bestScore = 0;
  for (const a of doc.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href');
    if (!href || href.startsWith('#')) continue;
    const abs = href.startsWith('http') ? href : `https://${site}${href.startsWith('/') ? '' : '/'}${href}`;
    if (!abs.includes(site)) continue;
    const label = norm(a.textContent || '');
    if (!label) continue;
    let score = 0;
    if (want && label.includes(want)) score = 2;
    else if (want && want.split(' ').every((w) => label.includes(w))) score = 1.2;
    if (score > bestScore) { bestScore = score; best = abs; }
  }
  return bestScore >= 1 ? best : null;
}

function extractLyricBlock(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script,style,nav,header,footer,aside,form,iframe').forEach((n) => n.remove());
  let best = null, bestScore = 0;
  for (const el of doc.querySelectorAll('div,article,section,pre,p')) {
    const breaks = el.querySelectorAll('br').length;
    const text = el.textContent.trim();
    if (text.length < 60) continue;
    const score = breaks * 3 + text.length / 120;
    if (score > bestScore) { bestScore = score; best = el; }
  }
  if (!best) return null;
  const clone = best.cloneNode(true);
  clone.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
  clone.querySelectorAll('p,div').forEach((d) => d.append('\n'));
  return clone.textContent
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l && l.length < 160)
    .join('\n');
}

// ---------- embedded / sidecar ----------
async function embedded(track) {
  try {
    const { fileForTrack } = await import('./library.js');
    const file = await fileForTrack(track);
    if (!file) return null;
    const { parseUslt } = await import('./tags.js');
    const head = await file.slice(0, Math.min(file.size, 512 * 1024)).arrayBuffer();
    const text = parseUslt(head);
    if (!text) return null;
    const synced = parseLrc(text);
    return synced ? { state: 'synced', lines: synced.lines, source: 'embedded' } : { state: 'plain', plain: text, source: 'embedded' };
  } catch { return null; }
}

async function sidecar(track) {
  try {
    const { lrcForTrack } = await import('./library.js');
    const text = await lrcForTrack(track);
    if (!text) return null;
    const synced = parseLrc(text);
    return synced ? { state: 'synced', lines: synced.lines, source: 'sidecar' } : { state: 'plain', plain: text, source: 'sidecar' };
  } catch { return null; }
}

// A file the person hands over themselves beats anything we could look up. It is
// parsed the same way as a sidecar .lrc and cached for good.
export async function importLrcFile(track, text) {
  if (!track || !text) return null;
  const synced = parseLrc(text);
  const record = synced
    ? { id: track.id, state: 'synced', lines: synced.lines, source: 'file', fetchedAt: Date.now() }
    : { id: track.id, state: 'plain', plain: String(text), source: 'file', fetchedAt: Date.now() };
  await put(record);
  return record;
}

// ---------- public ----------
export async function ensureLyrics(track, { force = false, query = null } = {}) {
  if (!track) return null;
  if (inflight.has(track.id)) return inflight.get(track.id);
  const run = (async () => {
    const cached = await getCached(track.id);
    if (cached && !force) {
      if (cached.state !== 'notfound') return cached;
      const age = Date.now() - (cached.updatedAt || 0);
      if (age < 30 * 864e5) return cached;      // negative cache: 30 days
    }
    await put({ id: track.id, state: 'searching', startedAt: Date.now() });
    // A file called "1" with artist "<unknown>" cannot be found by its own
    // tags, so the user can hand over the name to search for instead.
    const found = query
      ? ((await lrclib(track, query)) || (await arabicSites(track, query)))
      : ((await embedded(track)) ||
         (await sidecar(track)) ||
         (await lrclib(track)) ||
         (await arabicSites(track)));
    const record = found
      ? { id: track.id, offset: cached?.offset || 0, fetchedAt: Date.now(), ...found }
      : { id: track.id, state: 'notfound', source: null, fetchedAt: Date.now() };
    return put(record);
  })();
  inflight.set(track.id, run);
  try { return await run; } finally { inflight.delete(track.id); }
}

export async function saveManual(track, text, { synced = null } = {}) {
  const base = { id: track.id, source: 'manual', offset: 0, fetchedAt: Date.now() };
  if (synced) return put({ ...base, state: 'synced', lines: synced });
  const parsed = parseLrc(text);
  if (parsed) return put({ ...base, state: 'synced', lines: parsed.lines });
  return put({ ...base, state: 'plain', plain: text });
}

export async function saveTiming(track, lines) {
  const rec = (await getCached(track.id)) || { id: track.id };
  return put({ ...rec, id: track.id, state: 'synced', lines, source: rec.source || 'manual', timedByHand: true, offset: rec.offset || 0, fetchedAt: rec.fetchedAt || Date.now() });
}

export async function setOffset(track, offset) {
  const rec = (await getCached(track.id)) || { id: track.id, state: 'notfound' };
  return put({ ...rec, offset });
}

export function linesAt(record, time) {
  if (!record?.lines?.length) return { index: -1, line: null };
  const t = time - (record.offset || 0);
  let idx = -1;
  for (let i = 0; i < record.lines.length; i++) {
    if (record.lines[i].t <= t + 0.15) idx = i; else break;
  }
  return { index: idx, line: record.lines[idx] || null };
}

export { plainToLines, AR_SITES };
