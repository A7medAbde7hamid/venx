// Venx — self-checks.
// The things that decide whether a build is safe on a real phone cannot all be
// watched from here: an in-place upgrade keeping the library, pause and resume
// surviving a locked screen, the equaliser being accepted by the audio session.
// So the app measures them itself and keeps the result, and one look at Device
// check settles all three.

const KEY = 'venx.diag';
const MAX = 160;

function read() {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; }
}

function write(list) {
  try { localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX))); } catch { /* storage full */ }
}

export function log(kind, data = {}) {
  const list = read();
  list.push({ t: Date.now(), kind, ...data });
  write(list);
}

export function entries(kind) {
  const list = read();
  return kind ? list.filter((e) => e.kind === kind) : list;
}

export function clear() {
  write([]);
}

// ---------- upgrade integrity ----------
// Counts before and after the same install is upgraded. Anything that drops is
// data the upgrade lost, and the report says so in plain words.
export async function snapshot() {
  const { db, getSettings } = await import('./db.js');
  const [tracks, art, lyrics, playlists, sources, settings] = await Promise.all([
    db.getAll('tracks'), db.getAll('art'), db.getAll('lyrics'),
    db.getAll('playlists'), db.getAll('sources'), getSettings(),
  ]);
  return {
    tracks: tracks.length,
    withCover: tracks.filter((t) => t.artId).length,
    tagged: tracks.filter((t) => t.album && t.artist && t.artist !== 'Unknown artist').length,
    covers: art.length,
    lyrics: lyrics.length,
    timedLyrics: lyrics.filter((l) => l.state === 'synced').length,
    playlists: playlists.length,
    sources: sources.length,
    settingsKeys: Object.keys(settings || {}).length,
  };
}

const SNAP = 'venx.diag.snap';

function readSnap() {
  try { return JSON.parse(localStorage.getItem(SNAP) || 'null'); } catch { return null; }
}

function writeSnap(value) {
  try { localStorage.setItem(SNAP, JSON.stringify(value)); } catch { /* ignore */ }
}

export async function checkUpgrade() {
  const now = await snapshot();
  const previous = readSnap();
  const dropped = [];
  if (previous) {
    for (const k of ['tracks', 'withCover', 'covers', 'lyrics', 'timedLyrics', 'playlists', 'sources']) {
      if (typeof previous[k] === 'number' && now[k] < previous[k]) {
        dropped.push(`${k} ${previous[k]} → ${now[k]}`);
      }
    }
  }
  writeSnap(now);
  log('upgrade', { before: previous, after: now, dropped, verdict: !previous ? 'first' : dropped.length ? 'lost' : 'kept' });
  return { now, previous, dropped };
}

// ---------- playback ----------
export function playback(action, info = {}) {
  log('playback', { action, ...info });
}

export function playbackSummary() {
  const list = entries('playback');
  const pauses = list.filter((e) => e.action === 'pause');
  const resumes = list.filter((e) => e.action === 'resume');
  const hidden = list.filter((e) => e.action === 'hidden');
  const drifts = resumes.map((r) => Math.abs((r.pos || 0) - (r.expect || 0))).filter((n) => Number.isFinite(n));
  return {
    pauses: pauses.length,
    resumes: resumes.length,
    backgrounds: hidden.length,
    worstDrift: drifts.length ? Math.max(...drifts) : null,
    last: list.slice(-1)[0] || null,
  };
}

// ---------- self check ----------
// Facts the phone can confirm on its own: is the media session real, is our
// notification actually posted, is sound live. Recorded on launch and every
// time the app comes back to the foreground, so "did playback survive" is
// answered by the app rather than by a person taking a screenshot.
export function selfCheck(reason, facts = {}) {
  log('selfcheck', { reason, ...facts });
}

export function selfCheckSummary() {
  const list = entries('selfcheck');
  const launch = list.find((e) => e.reason === 'launch') || null;
  const resume = list.filter((e) => e.reason === 'resume').slice(-1)[0] || null;
  const bad = list.filter((e) => e.session === 'no service' || e.notification === false);
  return { count: list.length, launch, resume, last: list.slice(-1)[0] || null, problems: bad.length };
}

// ---------- equaliser ----------
export function equalizer(result) {
  log('eq', {
    ok: !!result?.ok, error: result?.error || null, session: result?.session ?? null,
    native: result?.native ?? null, enabled: result?.enabled ?? null, levels: result?.levels ?? null,
  });
}

export function eqSummary() {
  const list = entries('eq');
  const ok = list.filter((e) => e.ok).length;
  const failed = list.filter((e) => !e.ok).length;
  return { applied: ok, refused: failed, last: list.slice(-1)[0] || null };
}

// ---------- the panel ----------
export function summary() {
  const upgrade = entries('upgrade').slice(-1)[0] || null;
  const play = playbackSummary();
  const eq = eqSummary();
  const self = selfCheckSummary();
  const errors = entries('playback-error');
  const jsErrors = entries('error');
  const load = entries('library-load').slice(-1)[0] || null;
  return { upgrade, play, eq, self, load, errors: errors.length, lastError: errors.slice(-1)[0] || null, jsErrors: jsErrors.length, lastJsError: jsErrors.slice(-1)[0] || null, total: read().length };
}
