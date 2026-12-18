// Venx — the player. One audio element, a queue, and the small extras that
import { t } from './i18n.js';
// make a phone player feel finished: speed, volume, sleep timer, media keys.
import { bus, clamp, fmtTime, toast, ensureArt } from './ui.js';
import { getMeta, setMeta, getSettings, setSettings } from './db.js';
import { native } from './native.js';

const audio = () => document.getElementById('audio');
const isNative = () => native.available();

// The Android build never touches an <audio> element: WebView audio dies when
// the app goes to the background. Position and duration come from ExoPlayer.
// The session always carries a second line. An untagged file used to leave it
// empty, which reads as an unfinished card on the launcher.
function sessionArtist(t) {
  const clean = (v) => (v && !/^<unknown>$/i.test(String(v).trim()) ? String(v).trim() : '');
  return clean(t?.artist) || clean(t?.album) || 'Venx';
}

export function position() {
  if (isNative()) return player._pos || 0;
  const a = audio();
  return a && isFinite(a.currentTime) ? a.currentTime : 0;
}
export function duration() {
  if (isNative()) return player._dur || player.current?.duration || 0;
  const a = audio();
  return a && isFinite(a.duration) && a.duration > 0 ? a.duration : (player.current?.duration || 0);
}

export const player = {
  queue: [],          // array of track objects
  index: -1,
  playing: false,
  shuffle: false,
  repeat: 'off',      // off | all | one
  rate: 1,
  volume: 1,
  muted: false,
  sleep: null,        // { mode:'time', endsAt } | { mode:'track' }
  context: 'Library',
  current: null,
  _order: [],         // shuffle order (indices into queue)
  _orderPos: 0,
  _resolve: null,     // fn(track) -> Promise<url>
  _persistTimer: null,
  _sleepTimer: null,
};

export function initPlayer({ resolve }) {
  player._resolve = resolve;
  const a = audio();
  a.volume = player.volume;
  a.playbackRate = player.rate;

  a.addEventListener('timeupdate', () => {
    bus.emit('time', { t: a.currentTime, d: isFinite(a.duration) ? a.duration : player.current?.duration || 0 });
    schedulePersist();
  });
  a.addEventListener('loadedmetadata', () => {
    bus.emit('time', { t: a.currentTime, d: a.duration });
    if (player.current && (!player.current.duration || Math.abs(player.current.duration - a.duration) > 2)) {
      player.current.duration = Math.round(a.duration);
      bus.emit('track-meta', player.current);
    }
    applyRate();
  });
  a.addEventListener('play', () => { player.playing = true; syncPlayState(); });
  a.addEventListener('pause', () => { player.playing = false; syncPlayState(); });
  a.addEventListener('ended', onEnded);
  a.addEventListener('error', () => {
    if (!player.current) return;
    console.warn('audio error', a.error);
    toast(`Can't play "${player.current.title}". The file may have moved.`);
    player.playing = false;
    syncPlayState();
  });

  if (isNative()) {
    native.onProgress((d) => {
      player._pos = d.position || 0;
      player._dur = d.duration || player.current?.duration || 0;
      if (d.playing !== player.playing) { player.playing = !!d.playing; syncPlayState(); }
      if (player.crossfade) applyGain(player.current);
      bus.emit('time', { t: player._pos, d: player._dur });
      schedulePersist();
    });
    native.onEnded(() => onEnded());
    native.onItemChanged?.((d) => {
      if (!player._nativeQueue) return;
      const i = Number(d?.index);
      if (!Number.isFinite(i) || i === player.index || !player.queue[i]) return;
      player.index = i;
      player._orderPos = Math.max(0, player._order.indexOf(i));
      player.current = player.queue[i];
      player._trackStartAt = performance.now();
      player._dur = player.current.duration || 0;
      bus.emit('track', player.current);
      setMediaSession(player.current);
      syncPlayState();
    });
    native.onError((msg) => {
      player.lastError = msg;
      import('./diag.js').then((d) => d.log('playback-error', { where: 'native', message: msg })).catch(() => {});
      player.playing = false;
      syncPlayState();
      bus.emit('playback-error', msg);
      toast(`Playback error: ${msg}`, 5000);
    });
  }

  if ('mediaSession' in navigator) {
    navigator.mediaSession.setActionHandler('play', () => play());
    navigator.mediaSession.setActionHandler('pause', () => pause());
    navigator.mediaSession.setActionHandler('nexttrack', () => player.next());
    navigator.mediaSession.setActionHandler('previoustrack', () => player.prev());
    navigator.mediaSession.setActionHandler('seekbackward', () => player.seekBy(-10));
    navigator.mediaSession.setActionHandler('seekforward', () => player.seekBy(10));
    navigator.mediaSession.setActionHandler('seekto', (e) => { if (e.seekTime != null) player.seekTo(e.seekTime); });
  }

  restore();
}

function syncPlayState() {
  document.body.dataset.playing = String(player.playing);
  bus.emit('state', player);
  if ('mediaSession' in navigator) {
    try { navigator.mediaSession.playbackState = player.playing ? 'playing' : 'paused'; } catch { /* noop */ }
  }
}

async function restore() {
  const s = await getSettings();
  player.volume = typeof s.volume === 'number' ? s.volume : 1;
  player.rate = s.rate || 1;
  player.crossfade = Number(s.crossfade) || 0;
  const a = audio();
  a.volume = player.volume;
  a.playbackRate = player.rate;
  bus.emit('volume', player.volume);
  bus.emit('rate', player.rate);
}

// ---------- queue ----------
export async function setQueue(tracks, startIndex = 0, context = 'Library', { autoplay = true } = {}) {
  player.queue = tracks.slice();
  player.context = context;
  player.index = clamp(startIndex, 0, tracks.length - 1);
  buildShuffleOrder();
  // On the phone the queue belongs to ExoPlayer: that is what makes next and
  // previous in the notification work, and what keeps playing across tracks
  // with the screen off. One item at a time stays as the fallback.
  player._nativeQueue = false;
  if (isNative() && player.queue.length > 1) {
    const ok = await handQueueToNative();
    if (ok) return;
  }
  await loadCurrent({ autoplay });
}

async function handQueueToNative() {
  const start = player.index;
  const track = player.queue[start];
  if (!track) return false;
  // The card in the shade offers previous, play/pause and next. Next only exists
  // when the player actually has a next item, so a one-track queue is widened to
  // the library order that contains it - otherwise the button silently vanishes.
  if (player.queue.length === 1) {
    try {
      const { lib, sortedTracks } = await import('./library.js');
      const order = sortedTracks();
      const at = order.findIndex((x) => x.id === track.id);
      if (at >= 0 && order.length > 1) {
        player.queue = order;
        player.index = at;
      }
    } catch { /* a short queue still plays */ }
  }
  try {
    const artUrl = await native.artDataUrl(track);
    const items = player.queue.map((t, i) => ({
      uri: t.uri || `content://media/external/audio/media/${t.nativeId}`,
      title: t.title || '', artist: sessionArtist(t), album: t.album || '',
      artUrl: i === start ? (artUrl || '') : '',
    }));
    const res = await native.setPlaylist(items, start, 0);
    if (!res?.ok) return false;
    player._nativeQueue = true;
    player.current = track;
    player._trackStartAt = performance.now();
    player._pos = 0;
    player._dur = track.duration || 0;
    player.playing = true;
    bus.emit('track', track);
    setMediaSession(track);
    syncPlayState();
    schedulePersist();
    return true;
  } catch { return false; }
}

function buildShuffleOrder() {
  const n = player.queue.length;
  const idx = Array.from({ length: n }, (_, i) => i);
  if (player.shuffle && n > 1) {
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [idx[i], idx[j]] = [idx[j], idx[i]];
    }
    const cur = idx.indexOf(player.index);
    if (cur > 0) { [idx[0], idx[cur]] = [idx[cur], idx[0]]; }
  }
  player._order = idx;
  player._orderPos = Math.max(0, idx.indexOf(player.index));
}

async function loadCurrent({ autoplay = true, seek = 0 } = {}) {
  const track = player.queue[player.index];
  if (!track) return;
  player.current = track;
  player._trackStartAt = performance.now();
  // The artwork must not run ahead of the sound: the row highlights and the
  // player screen switch when the track is actually ready to play, not when it
  // is tapped.
  setMediaSession(track);
  // Loudness: apply the measured gain on top of the volume he set, without
  // changing the volume he set.
  applyGain(track);
  // A track can remember its own speed.
  if (typeof track.rate === 'number' && track.rate > 0 && track.rate !== player.rate) {
    player.rate = track.rate;
    applyRate();
    bus.emit('rate', player.rate);
  }
  if (isNative()) {
    try {
      const artUrl = await native.artDataUrl(track);
      const res = await native.load({
        uri: track.uri || `content://media/external/audio/media/${track.nativeId}`,
        title: track.title, artist: sessionArtist(track), album: track.album || '',
        artUrl, position: seek || 0,
      });
      if (!res?.ok) throw new Error(res?.message || 'native load failed');
      bus.emit('track', track);
      player._pos = seek || 0;
      player._dur = track.duration || 0;
      player.playing = autoplay;
      syncPlayState();
      bus.emit('state', player);
      schedulePersist();
      return;
    } catch (err) {
      console.warn('native playback failed', err);
      player.lastError = String(err?.message || err);
      import('./diag.js').then((d) => d.log('playback-error', { where: 'load', message: player.lastError, track: track?.title || null })).catch(() => {});
      // Last resort: stage the one track in cache and let the web view play it.
      // It keeps sound working while the app is on screen, and the error stays
      // visible so the native path can be fixed rather than hidden.
      try {
        const path = await native.stageFile(track.uri || `content://media/external/audio/media/${track.nativeId}`);
        if (path) {
          const a = audio();
          a.src = window.Capacitor.convertFileSrc(path);
          a.playbackRate = player.rate;
          a.volume = player.volume;
          await a.play();
          player.playing = true;
          syncPlayState();
          bus.emit('playback-error', `${player.lastError} (playing through the fallback)`);
          toast(t('fallbackPlaying'), 3500);
          return;
        }
      } catch { /* fall through */ }
      player.playing = false;
      syncPlayState();
      bus.emit('playback-error', player.lastError);
      toast(`Playback failed: ${player.lastError}`, 6000);
      return;
    }
  }
  const a = audio();
  try {
    const url = await player._resolve(track);
    if (!url) throw new Error('no source');
    a.src = url;
    a.load();
    applyRate();
    a.currentTime = seek || 0;
    if (autoplay) await a.play().catch(() => { player.playing = false; syncPlayState(); });
  } catch (err) {
    console.warn('resolve failed', err);
    toast(`Couldn't open "${track.title}". Try reconnecting the library.`);
    player.playing = false;
    syncPlayState();
    return;
  }
  bus.emit('state', player);
  schedulePersist();
}

async function setMediaSession(track) {
  if (!('mediaSession' in navigator) || !window.MediaMetadata) return;
  try {
    let artwork = [];
    if (track.artId) {
      const url = await ensureArt(track.artId);
      if (url) artwork = [{ src: url, sizes: '512x512', type: 'image/jpeg' }];
    }
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: sessionArtist(track),
      album: track.album || '',
      artwork,
    });
  } catch { /* noop */ }
}

export function playIndex(i, { autoplay = true } = {}) {
  if (i < 0 || i >= player.queue.length) return;
  player.index = i;
  player._orderPos = Math.max(0, player._order.indexOf(i));
  if (player._nativeQueue && isNative()) {
    const track = player.queue[i];
    player.current = track;
    player._trackStartAt = performance.now();
    player._pos = 0;
    player._dur = track.duration || 0;
    player.playing = autoplay;
    bus.emit('track', track);
    setMediaSession(track);
    syncPlayState();
    native.skipToIndex(i).then((r) => {
      if (r?.ok) return;
      player._nativeQueue = false;
      loadCurrent({ autoplay });
    }).catch(() => { player._nativeQueue = false; loadCurrent({ autoplay }); });
    return;
  }
  loadCurrent({ autoplay });
}

export async function playTracks(tracks, track, context) {
  const i = tracks.findIndex((t) => t.id === track.id);
  await setQueue(tracks, i < 0 ? 0 : i, context);
}

// The equaliser lives on the native audio session, so it has to be re-applied
// whenever the session is recreated by a new track.
export async function applyEqualizer() {
  const { getSettings } = await import('./db.js');
  const st = await getSettings();
  const eq = st.eq;
  if (!eq) return;
  const { native } = await import('./native.js');
  if (!native.available()) return;
  const res = await native.setEqualizer(!!eq.enabled, eq.bands || [0, 0, 0, 0, 0]);
  import('./diag.js').then((d) => d.equalizer(res)).catch(() => {});
}

export function toggle() { if (player.playing) pause(); else play(); }
export function play() {
  const expect = player._pausedAt ?? 0;
  import('./diag.js').then((d) => {
    d.playback('resume', { pos: Math.round(position() * 10) / 10, expect, native: isNative(), track: player.current?.title || '' });
  }).catch(() => {});
  if (isNative()) { native.play(); player.playing = true; syncPlayState(); return; }
  audio().play().catch(() => {});
}
export function pause() {
  player._pausedAt = Math.round(position() * 10) / 10;
  import('./diag.js').then((d) => {
    d.playback('pause', { pos: player._pausedAt, native: isNative(), track: player.current?.title || '' });
  }).catch(() => {});
  if (isNative()) { native.pause(); player.playing = false; syncPlayState(); return; }
  audio().pause();
}

export function next(auto = false) {
  if (!player.queue.length) return;
  if (auto && player.repeat === 'one') { seekTo(0); play(); return; }
  if (player.shuffle) {
    if (player._orderPos < player._order.length - 1) { player._orderPos++; playIndex(player._order[player._orderPos]); }
    else if (player.repeat === 'all') { buildShuffleOrder(); player._orderPos = 0; playIndex(player._order[0]); }
    else { pause(); seekTo(0); }
    return;
  }
  if (player.index < player.queue.length - 1) playIndex(player.index + 1);
  else if (player.repeat === 'all') playIndex(0);
  else { pause(); seekTo(0); }
}

export function prev() {
  if (!player.queue.length) return;
  if (position() > 3.5) { seekTo(0); return; }
  if (player.shuffle) {
    if (player._orderPos > 0) { player._orderPos--; playIndex(player._order[player._orderPos]); }
    else { seekTo(0); }
    return;
  }
  if (player.index > 0) playIndex(player.index - 1);
  else seekTo(0);
}

function onEnded() {
  if (player.sleep?.mode === 'track') { stopSleep(); pause(); seekTo(0); return; }
  next(true);
}

export function seekTo(sec) {
  if (isNative()) {
    const d = duration();
    const t = clamp(sec, 0, d || sec);
    native.seek(t);
    player._pos = t;
    bus.emit('time', { t, d: d || 0 });
    return;
  }
  const a = audio();
  if (!isFinite(a.duration)) return;
  a.currentTime = clamp(sec, 0, a.duration);
  bus.emit('time', { t: a.currentTime, d: a.duration });
}
export function seekFraction(f) {
  const d = duration();
  if (!d) return;
  seekTo(f * d);
}
export function seekBy(delta) {
  seekTo(position() + delta);
}

// Loudness normalisation: the measured level of the current track becomes a
// gain, clamped so nothing is boosted into clipping. A track that has not been
// measured plays at its natural level, which is the honest default.
// A fade at the join: the outgoing track eases down over the last N seconds and
// the incoming one eases up over the first N. The decoder still joins tracks
// without a hole, so this changes loudness, not timing. It is not an overlap -
// that needs two decoders playing at once and a mixer between them.
function fadeFactor() {
  const ms = (Number(player.crossfade) || 0) * 1000;
  if (!ms) return 1;
  let f = 1;
  // position and duration are seconds here; the window is milliseconds
  const remainMs = Math.max(0, ((player._dur || 0) - (player._pos || 0)) * 1000);
  if (remainMs > 0 && remainMs < ms) f = Math.min(f, remainMs / ms);
  const since = player._trackStartAt ? performance.now() - player._trackStartAt : Infinity;
  if (since < ms) f = Math.min(f, since / ms);
  return Math.max(0, Math.min(1, f));
}

// what the fade is doing right now, 1 = full volume: used by the tests and by
// anything that wants to show the fade working
export function fadeNow() { return fadeFactor(); }

export function setCrossfade(sec) {
  player.crossfade = Math.max(0, Math.min(12, Number(sec) || 0));
  applyGain(player.current);
}

function applyGain(track) {
  let settings = null;
  try { settings = player._settings || null; } catch { settings = null; }
  const g = gainFor(track, settings || { normalise: player.normalise !== false });
  const effective = clamp(player.volume * g, 0, 1);
  const withFade = effective * fadeFactor();
  if (isNative()) native.setVolume(withFade); else { try { audio().volume = withFade; } catch { /* noop */ } }
}

export function gainFor(track, settings) {
  if (!track || settings?.normalise === false) return 1;
  const db = typeof track.loudDb === 'number' ? track.loudDb : null;
  if (db === null) return 1;
  const target = -16;
  const delta = Math.max(-10, Math.min(10, target - db));
  return Math.pow(10, delta / 20);
}

export function setVolume(v, { persist = true } = {}) {
  player.volume = clamp(v, 0, 1);
  player.muted = player.volume === 0;
  if (isNative()) native.setVolume(player.volume); else audio().volume = player.volume;
  bus.emit('volume', player.volume);
  if (persist) setSettings({ volume: player.volume });
}
export function toggleMute() {
  if (player.volume > 0) { player._lastVol = player.volume; setVolume(0); }
  else setVolume(player._lastVol || 0.7);
}

export function setRate(r, { rememberForTrack = true } = {}) {
  player.rate = r;
  applyRate();
  setSettings({ rate: r });
  // remembered per track, because a podcast at 1.5x is not the same wish as a
  // song at 1.5x
  const t = player.current;
  if (rememberForTrack && t && r !== 1) {
    t.rate = r;
    import('./library.js').then((m) => m.updateTrackInfo([t.id], { rate: r })).catch(() => {});
  }
  bus.emit('rate', r);
}
function applyRate() {
  if (isNative()) { native.setRate(player.rate); return; }
  const a = audio();
  if (a) a.playbackRate = player.rate;
  a?.preservesPitch !== undefined && (a.preservesPitch = true);
}

export function toggleShuffle() {
  player.shuffle = !player.shuffle;
  buildShuffleOrder();
  bus.emit('state', player);
  toast(player.shuffle ? 'Shuffle on' : 'Shuffle off', 1200);
}
export function cycleRepeat() {
  player.repeat = player.repeat === 'off' ? 'all' : player.repeat === 'all' ? 'one' : 'off';
  bus.emit('state', player);
  toast(player.repeat === 'off' ? 'Repeat off' : player.repeat === 'all' ? 'Repeat queue' : 'Repeat one', 1200);
}

// ---------- the queue as something he can change ----------
// Reordering the list without telling the player would leave two orders that
// disagree, so the player is re-sent the whole queue with the current track's
// new index and the position it is already at.
function nativeItem(t) {
  return {
    uri: t.uri || `content://media/external/audio/media/${t.nativeId}`,
    title: t.title || '', artist: sessionArtist(t), album: t.album || '', artUrl: '',
  };
}

// The one place a queue edit becomes real. Every screen goes through these, so
// the list on screen and the queue on the phone cannot drift apart.
export async function insertNext(tracks) {
  const add = (tracks || []).filter(Boolean);
  if (!add.length) return 0;
  const at = player.index + 1;
  player.queue.splice(at, 0, ...add);
  if (native.available()) {
    const res = await native.insertQueueItems(at, add.map(nativeItem));
    if (!res?.ok) await pushQueueToPlayer();
  }
  bus.emit('queue', player.queue);
  return add.length;
}

export async function addToQueue(tracks) {
  const add = (tracks || []).filter(Boolean);
  if (!add.length) return 0;
  const at = player.queue.length;
  player.queue = player.queue.concat(add);
  if (native.available()) {
    const res = await native.insertQueueItems(at, add.map(nativeItem));
    if (!res?.ok) await pushQueueToPlayer();
  }
  bus.emit('queue', player.queue);
  return add.length;
}

export async function reorderQueue(from, to) {
  if (from === to || from < 0 || to < 0) return false;
  const q = player.queue.slice();
  if (from >= q.length || to >= q.length) return false;
  const current = q[player.index];
  const [moved] = q.splice(from, 1);
  q.splice(to, 0, moved);
  player.queue = q;
  const at = current ? q.indexOf(current) : 0;
  player.index = at < 0 ? 0 : at;
  if (native.available()) {
    const res = await native.moveQueueItem(from, to);
    if (!res?.ok) await pushQueueToPlayer();
  }
  bus.emit('queue', player.queue);
  return true;
}

export async function removeFromQueue(i) {
  if (i < 0 || i >= player.queue.length) return false;
  const wasCurrent = i === player.index;
  const q = player.queue.slice();
  q.splice(i, 1);
  if (!q.length) { player.queue = []; player.index = 0; return true; }
  player.queue = q;
  if (wasCurrent) { player.index = Math.min(i, q.length - 1); }
  else if (i < player.index) player.index -= 1;
  if (native.available()) {
    const res = await native.removeQueueItem(i);
    if (!res?.ok) await pushQueueToPlayer();
  }
  bus.emit('queue', player.queue);
  return true;
}

async function pushQueueToPlayer() {
  try {
    if (!native.available()) return;
    const pos = player._pos || 0;
    await native.setPlaylist(player.queue.map(nativeItem), player.index, Math.round(pos * 1000));
  } catch { /* the list stays right even if the phone refuses */ }
}

// ---------- sleep timer ----------
export function setSleep(minutes) {
  clearInterval(player._sleepTimer);
  if (!minutes) {
    player.sleep = null;
    import('./native.js').then(({ native }) => native.setSleepTimer(0)).catch(() => {});
    bus.emit('sleep', null);
    return;
  }
  if (minutes === 'track') {
    player.sleep = { mode: 'track' };
  } else {
    player.sleep = { mode: 'time', endsAt: Date.now() + minutes * 60000 };
    setMeta('sleepEndsAt', player.sleep.endsAt).catch(() => {});
    // the phone keeps the deadline too, so it still fires with the screen off
    import('./native.js').then(({ native }) => native.setSleepTimer(player.sleep.endsAt)).catch(() => {});
    player._sleepTimer = setInterval(() => {
      if (!player.sleep || player.sleep.mode !== 'time') return;
      const left = player.sleep.endsAt - Date.now();
      if (left <= 0) {
        setVolume(1, { persist: false });
        pause();
        stopSleep();
        toast(t('sleepEnded'), 3000);
      } else {
        // fade over the last five seconds instead of cutting the music off
        if (left <= 5000) setVolume(Math.max(0.02, left / 5000), { persist: false });
        bus.emit('sleep', player.sleep);
      }
    }, 500);
  }
  bus.emit('sleep', player.sleep);
  toast(minutes === 'track' ? 'Stopping after this track' : `Sleep timer: ${minutes} min`, 1800);
}
// A sleep timer has to survive the app going to the background, where timers are
// throttled. On the way back in, the stored deadline decides: if it has passed,
// the music stops rather than resuming into the night.
export async function resumeSleepAfterBackground() {
  const endsAt = await getMeta('sleepEndsAt', 0);
  if (!endsAt) return;
  if (Date.now() >= endsAt) {
    pause();
    stopSleep();
    return;
  }
  setSleepMinutesFromDeadline(endsAt);
}

function setSleepMinutesFromDeadline(endsAt) {
  player.sleep = { mode: 'time', endsAt };
  clearInterval(player._sleepTimer);
  player._sleepTimer = setInterval(() => {
    if (!player.sleep || player.sleep.mode !== 'time') return;
    const left = player.sleep.endsAt - Date.now();
    if (left <= 0) { setVolume(1, { persist: false }); pause(); stopSleep(); toast(t('sleepEnded'), 3000); return; }
    if (left <= 5000) setVolume(Math.max(0.02, left / 5000), { persist: false });
    bus.emit('sleep', player.sleep);
  }, 500);
  bus.emit('sleep', player.sleep);
}

export function stopSleep() {
  clearInterval(player._sleepTimer);
  setMeta('sleepEndsAt', 0).catch(() => {});
  player.sleep = null;
  bus.emit('sleep', null);
}
export function sleepLabel() {
  if (!player.sleep) return null;
  if (player.sleep.mode === 'track') return 'End of track';
  const left = Math.max(0, Math.round((player.sleep.endsAt - Date.now()) / 1000));
  return fmtTime(left);
}

// ---------- persistence ----------
function schedulePersist() {
  clearTimeout(player._persistTimer);
  player._persistTimer = setTimeout(persist, 2500);
}
function persist() {
  if (!player.current) return;
  setMeta('lastPlayback', {
    ids: player.queue.map((t) => t.id),
    index: player.index,
    position: position(),
    context: player.context,
    at: Date.now(),
  });
}
export async function restoreQueue(tracksById) {
  const last = await getMeta('lastPlayback');
  if (!last || !last.ids?.length) return false;
  const tracks = last.ids.map((id) => tracksById.get(id)).filter(Boolean);
  if (!tracks.length) return false;
  player.queue = tracks;
  player.index = clamp(last.index || 0, 0, tracks.length - 1);
  player.context = last.context || 'Library';
  player.current = tracks[player.index];
  bus.emit('track', player.current);
  bus.emit('state', player);
  // do not autoplay on boot; just show it in the bar, ready to resume
  if (isNative()) {
    // Do not start the playback service at boot: Android restricts foreground
    // service starts outside a user gesture. We only restore the position and
    // let the service come up when he actually presses play.
    player._pos = last.position || 0;
    player._dur = player.current.duration || 0;
    player.playing = false;
    syncPlayState();
    bus.emit('time', { t: player._pos, d: player._dur });
    return true;
  }
  const a = audio();
  try {
    const url = await player._resolve(player.current);
    if (url) { a.src = url; a.load(); a.currentTime = last.position || 0; }
  } catch { /* noop */ }
  return true;
}
