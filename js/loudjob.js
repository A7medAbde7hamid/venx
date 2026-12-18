// Venx — the loudness job. Measuring a library of hundreds of files is work, not
// a button press, so it behaves like a job: it keeps its own progress, survives
// the app closing, resumes where it stopped, pauses when the battery is low and
// stands aside while something is playing.
import { db, getMeta, setMeta, getSettings } from './db.js';
import { lib } from './library.js';
import { player } from './player.js';
import { native } from './native.js';
import { bus } from './ui.js';

const KEY = 'loudJob';
let running = false;
let paused = false;

export async function jobState() {
  return (await getMeta(KEY)) || null;
}

async function saveState(state) {
  await setMeta(KEY, state);
  bus.emit('loudjob', state);
}

async function batteryLow() {
  try {
    if (!navigator.getBattery) return false;
    const b = await navigator.getBattery();
    return b.level <= 0.15 && !b.charging;
  } catch { return false; }
}

export function pauseJob() { paused = true; bus.emit('loudjob', null); }
export function isRunning() { return running; }

export async function startJob({ batch = Infinity } = {}) {
  if (running) return { ok: false, error: 'already running' };
  const settings = await getSettings();
  if (settings.normalise === false && settings.analyseAnyway !== true) {
    // measuring with the feature off is still allowed; it just does not change playback
  }
  const pending = lib.tracks.filter((t) => typeof t.loudDb !== 'number');
  if (!pending.length) {
    const done = await jobState();
    return { ok: true, finished: true, state: done };
  }
  running = true;
  paused = false;
  const state = (await jobState()) || { startedAt: Date.now(), done: 0, failed: 0, total: 0 };
  state.total = state.done + state.failed + pending.length;
  await saveState(state);

  let processed = 0;
  for (const t of pending) {
    if (paused) break;
    if (processed >= batch) break;
    // stand aside while something is playing: measuring must not stutter music
    while (player.playing && !paused) await new Promise((r) => setTimeout(r, 1500));
    if (paused) break;
    if (await batteryLow()) {
      state.stoppedFor = 'battery';
      await saveState(state);
      break;
    }
    // The measurement needs something the phone can open: a media-store URI for
    // a file in the device library, the path for a picked file. Passing a
    // relative path was why every track failed and the count never moved.
    const uri = t.nativeId
      ? `content://media/external/audio/media/${t.nativeId}`
      : (t.uri || t.relPath || t.name);
    const res = await native.analyseLoudness(uri);
    if (res?.ok && typeof res.db === 'number') {
      t.loudDb = res.db;
      t.loudSource = 'measured';
      await db.put('tracks', t);
      state.done += 1;
    } else {
      state.failed += 1;
      state.lastError = res?.error || 'unknown';
      if (state.failed <= 3) import('./diag.js').then((d) => d.log('loud-fail', { uri, error: state.lastError })).catch(() => {});
    }
    processed += 1;
    if (processed % 5 === 0) await saveState(state);
    await new Promise((r) => setTimeout(r, 40));
  }
  state.updatedAt = Date.now();
  state.finished = lib.tracks.every((t) => typeof t.loudDb === 'number');
  await saveState(state);
  running = false;
  return { ok: true, finished: !!state.finished, state };
}

// On launch: if a job was left unfinished, pick it up without asking. That is
// what "keeps going" has to mean for a library this size.
export async function resumeIfUnfinished() {
  const state = await jobState();
  if (!state || state.finished) return null;
  if (state.stoppedFor === 'battery') return state;
  if (!native.available()) return state;
  startJob().catch(() => {});
  return state;
}
