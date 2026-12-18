// Venx — the lyrics surface: a three-line preview under the artwork, a full
import { t } from './i18n.js';
// sheet with tap-to-seek, and the tap-to-sync screen that turns a plain text
// lyric into a timed one by hand.
import { player, seekTo, toggle, play, position } from './player.js';
import { ensureLyrics, put, getCached, linesAt, saveManual, saveTiming, setOffset, plainToLines } from './lyrics.js';
import { $, $$, escapeHtml as esc, openSheet, closeSheet, toast, fmtTime, isSheetOpen } from './ui.js';

let current = null;      // the lyrics record on screen
let currentTrack = null;
let lastIndex = -2;

export async function refreshLyrics(track) {
  currentTrack = track;
  const host = $('#npLyrics');
  if (!host || !track) return;
  const cached = await getCached(track.id);
  if (!cached) {
    host.innerHTML = `<div class="lyr-state"><span class="lyr-dot"></span>Looking for lyrics…</div>`;
  }
  const record = cached || await ensureLyrics(track);
  if (currentTrack?.id !== track.id) return;   // a newer track took over
  current = record;
  lastIndex = -2;
  renderPreview();
}

export function renderPreview() {
  const host = $('#npLyrics');
  if (!host) return;
  const t = player.current ? position() : 0;
  if (!current || current.state === 'searching') {
    host.innerHTML = `<div class="lyr-state"><span class="lyr-dot"></span>Looking for lyrics…</div>`;
    return;
  }
  if (current.state === 'notfound') {
    host.innerHTML = `<div class="lyr-state lyr-empty">
      <span>No lyrics found for this track.</span>
      <button class="lyr-link" data-lyr="open">Add lyrics</button></div>`;
    return;
  }
  if (current.state === 'instrumental') {
    host.innerHTML = `<div class="lyr-state">Instrumental</div>`;
    return;
  }
  if (current.state === 'plain') {
    const lines = plainToLines(current.plain || '').slice(0, 3);
    host.innerHTML = `<div class="lyr-plain" data-lyr="open">${lines.map((l) => `<p dir="auto">${esc(l)}</p>`).join('')}
      <span class="lyr-badge">Plain text · tap to open</span></div>`;
    return;
  }
  // synced: previous / current / next
  const { index } = linesAt(current, t);
  const lines = current.lines || [];
  const around = [];
  for (let i = Math.max(0, index - 1); i <= Math.min(lines.length - 1, index + 2); i++) {
    if (i < 0) continue;
    around.push({ i, ...lines[i] });
  }
  host.innerHTML = `<div class="lyr-preview" data-lyr="open">
    ${around.map((l) => `<p class="lyr-line ${l.i === index ? 'is-now' : ''}" dir="auto">${esc(l.text)}</p>`).join('')}
    ${current.timedByHand ? `<span class="lyr-badge">Timed by you</span>` : ''}
  </div>`;
}

export function onTime(t) {
  if (!current?.lines?.length) return;
  const { index } = linesAt(current, t);
  if (index === lastIndex) return;
  lastIndex = index;
  const host = $('#npLyrics');
  if (!host || !host.querySelector('.lyr-preview')) return;
  const lines = current.lines;
  const around = [];
  for (let i = Math.max(0, index - 1); i <= Math.min(lines.length - 1, index + 2); i++) {
    if (i < 0) continue;
    around.push({ i, ...lines[i] });
  }
  host.innerHTML = `<div class="lyr-preview" data-lyr="open">
    ${around.map((l) => `<p class="lyr-line ${l.i === index ? 'is-now' : ''}" dir="auto">${esc(l.text)}</p>`).join('')}
    ${current.timedByHand ? `<span class="lyr-badge">Timed by you</span>` : ''}
  </div>`;
}

// ---------- full lyrics sheet ----------
export async function openLyricsSheet() {
  const track = player.current;
  if (!track) return;
  const record = current?.id === track.id ? current : await ensureLyrics(track);
  current = record;
  const body = lyricsBody(record);
  openSheet({
    title: 'Lyrics',
    body,
    onMount: (host) => {
      wireLyricsSheet(host, track);
      scrollActiveIntoView(host);
    },
  });
}

function lyricsBody(record) {
  if (record.state === 'synced') {
    return `<div class="lyr-sheet" id="lyrSheet">
      ${record.lines.map((l, i) => `<button class="lyr-row" data-i="${i}" data-t="${l.t}">
        <span class="lyr-time">${fmtTime(l.t)}</span>
        <span class="lyr-text" dir="auto">${esc(l.text)}</span>
      </button>`).join('')}
    </div>
    ${lyrTools(record)}`;
  }
  if (record.state === 'plain') {
    return `<div class="lyr-sheet is-plain" id="lyrSheet">
      ${plainToLines(record.plain || '').map((l) => `<p class="lyr-text" dir="auto">${esc(l)}</p>`).join('')}
    </div>
    ${lyrTools(record)}`;
  }
  if (record.state === 'instrumental') return `<div class="empty"><p>This track is instrumental.</p></div>${lyrTools(record)}`;
  return `<div class="empty"><p>No lyrics found for this track yet.</p></div>${lyrTools(record)}`;
}

function lyrTools(record) {
  const canSync = record.state === 'plain' || record.state === 'synced' || record.state === 'notfound';
  return `<div class="lyr-tools">
    ${canSync ? `<button class="btn btn-primary" data-lyr="sync"><svg class="ico"><use href="#i-clock"/></svg>${record.state === 'synced' ? 'Adjust timing' : 'Set timing by tapping'}</button>` : ''}
    <div class="lyr-tool-row">
      <button class="chip-btn" data-lyr="paste"><svg class="ico"><use href="#i-plus"/></svg>Paste lyrics</button>
      ${record.state === 'synced' ? `<button class="chip-btn" data-lyr="minus"><svg class="ico"><use href="#i-prev"/></svg>0.1s</button>
      <button class="chip-btn" data-lyr="plus"><svg class="ico"><use href="#i-next"/></svg>0.1s</button>` : ''}
      <button class="chip-btn" data-lyr="retry"><svg class="ico"><use href="#i-refresh"/></svg>Search again</button>
      <button class="chip-btn" data-lyr="lrcfile"><svg class="ico"><use href="#i-folder-plus"/></svg>${esc(t('loadLrc'))}</button>
      <button class="chip-btn" data-lyr="byname"><svg class="ico"><use href="#i-search"/></svg>Search by name</button>
    </div>
    ${record.source ? `<div class="lyr-src">${record.timedByHand ? 'Timing set by you' : `Source: ${esc(record.source)}`}${record.offset ? ` · offset ${record.offset > 0 ? '+' : ''}${record.offset.toFixed(1)}s` : ''}</div>` : ''}
  </div>`;
}

function scrollActiveIntoView(host) {
  const active = host.querySelector('.lyr-row.is-now');
  if (active) active.scrollIntoView({ block: 'center' });
}

function wireLyricsSheet(host, track) {
  host.addEventListener('click', async (e) => {
    const row = e.target.closest('.lyr-row');
    if (row) { seekTo(Number(row.dataset.t)); return; }
    const act = e.target.closest('[data-lyr]');
    if (!act) return;
    const what = act.dataset.lyr;
    if (what === 'sync') { closeSheet(); openSyncScreen(track); }
    if (what === 'paste') { closeSheet(); openPasteSheet(track); }
    if (what === 'minus' || what === 'plus') {
      const delta = (what === 'plus' ? 0.1 : -0.1);
      current = await setOffset(track, Math.round(((current.offset || 0) + delta) * 10) / 10);
      openLyricsSheet();
      toast(`Offset ${current.offset > 0 ? '+' : ''}${current.offset.toFixed(1)}s`, 1200);
    }
    if (what === 'retry') {
      closeSheet();
      current = await ensureLyrics(track, { force: true });
      renderPreview();
      openLyricsSheet();
    }
    if (what === 'lrcfile') {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.lrc,text/plain';
      input.addEventListener('change', async () => {
        const file = input.files?.[0];
        if (!file) return;
        const text = await file.text();
        const { importLrcFile } = await import('./lyrics.js');
        const rec = await importLrcFile(track, text);
        if (!rec) { toast(t('lrcBad'), 3000); return; }
        current = rec;
        toast(t('lrcLoaded'), 2500);
        openLyricsSheet();
      });
      input.click();
      return;
    }
    if (what === 'byname') {
      // a file called "1" has nothing to search for, so ask what to look up
      const tools = host.querySelector('.lyr-tools');
      if (!tools) return;
      tools.innerHTML = `<div class="lyr-byname">
        <label>Artist<input id="lyrArtist" class="ef-in" value="${esc(track.artist === 'Unknown artist' ? '' : track.artist || '')}" dir="auto"></label>
        <label>Title<input id="lyrTitle" class="ef-in" value="${esc(track.title || '')}" dir="auto"></label>
        <button class="btn btn-primary" data-lyrgo="1">Search lyrics</button>
      </div>`;
      return;
    }
  });
  host.addEventListener('click', async (e) => {
    if (!e.target.closest('[data-lyrgo]')) return;
    const artist = host.querySelector('#lyrArtist')?.value.trim() || '';
    const title = host.querySelector('#lyrTitle')?.value.trim() || '';
    if (!title) return;
    const btn = host.querySelector('[data-lyrgo]');
    if (btn) { btn.textContent = 'Searching…'; btn.disabled = true; }
    const before = current;
    const found = await ensureLyrics(track, { force: true, query: { artist, title } });
    // a search by the wrong name must not throw away lyrics that already work
    if (found.state === 'notfound' && before && before.state && before.state !== 'notfound') {
      current = await put(before);
      renderPreview();
      openLyricsSheet();
      toast('Nothing found for that name, kept the lyrics you had', 2200);
      return;
    }
    current = found;
    renderPreview();
    openLyricsSheet();
    if (current.state === 'notfound') toast('Still nothing found for that name', 1800);
  });

  // keep the active line in view while the song plays
  const iv = setInterval(() => {
    if (!isSheetOpen()) { clearInterval(iv); return; }
    const rows = $$('.lyr-row', host);
    if (!rows.length) return;
    const { index } = linesAt(current, position());
    rows.forEach((r, i) => r.classList.toggle('is-now', i === index));
  }, 500);
}

// ---------- paste ----------
export function openPasteSheet(track) {
  openSheet({
    title: 'Paste lyrics',
    body: `<div class="lyr-paste">
      <p>Paste the words, one line per line. Timestamps like <code>[00:12.30]</code> are used if they are there.</p>
      <textarea id="lyrPaste" dir="auto" rows="9" placeholder="Lyrics…"></textarea>
      <button class="btn btn-primary" data-paste="save">Save lyrics</button>
    </div>`,
    onMount: (host) => {
      host.addEventListener('click', async (e) => {
        if (!e.target.closest('[data-paste]')) return;
        const text = host.querySelector('#lyrPaste').value.trim();
        if (!text) return;
        current = await saveManual(track, text);
        closeSheet();
        renderPreview();
        toast(current.state === 'synced' ? 'Lyrics saved with timing' : 'Lyrics saved', 1800);
        if (current.state === 'plain') openSyncScreen(track);
      });
    },
  });
}

// ---------- tap-to-sync ----------
export function openSyncScreen(track) {
  const existing = current?.id === track.id ? current : null;
  let lines = [];
  if (existing?.state === 'synced') lines = existing.lines.map((l) => ({ text: l.text, t: l.t }));
  else if (existing?.state === 'plain') lines = plainToLines(existing.plain).map((text) => ({ text, t: null }));
  if (!lines.length) { openPasteSheet(track); return; }

  const overlay = document.createElement('div');
  overlay.className = 'sync-screen';
  overlay.innerHTML = `
    <header class="sync-head">
      <button class="iconbtn" data-sync="close" aria-label="Close"><svg class="ico"><use href="#i-chevron-down"/></svg></button>
      <div class="sync-head-mid"><span class="eyebrow">Set timing</span><div class="sync-title" dir="auto">${esc(track.title)}</div></div>
      <button class="iconbtn" data-sync="undo" aria-label="Undo"><svg class="ico"><use href="#i-refresh"/></svg></button>
    </header>
    <div class="sync-clock"><span id="syncNow">0:00</span><span class="sync-hint">Tap the button the moment each line starts</span></div>
    <div class="sync-list" id="syncList">
      ${lines.map((l, i) => `<button class="sync-row ${l.t == null ? 'is-untimed' : ''}" data-i="${i}">
        <span class="sync-t">${l.t == null ? '—' : fmtTime(l.t)}</span>
        <span class="sync-text" dir="auto">${esc(l.text)}</span>
      </button>`).join('')}
    </div>
    <div class="sync-foot">
      <button class="sync-tap" data-sync="tap"><span>Tap when this line starts</span><b id="syncNext" dir="auto">${esc(lines.find((l) => l.t == null)?.text || 'All lines timed')}</b></button>
      <div class="sync-actions">
        <button class="chip-btn" data-sync="play"><svg class="ico"><use href="#i-play"/></svg><span id="syncPlayLabel">Play</span></button>
        <button class="btn btn-primary" style="flex:1;height:46px" data-sync="save">Save timing</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  document.body.classList.add('no-scroll');
  requestAnimationFrame(() => overlay.classList.add('is-open'));

  const list = overlay.querySelector('#syncList');
  const clock = overlay.querySelector('#syncNow');
  let nextIdx = lines.findIndex((l) => l.t == null);
  let history = [];

  const now = () => position();
  const paint = () => {
    const rows = list.querySelectorAll('.sync-row');
    rows.forEach((r, i) => {
      const l = lines[i];
      r.classList.toggle('is-untimed', l.t == null);
      r.classList.toggle('is-next', i === nextIdx);
      r.querySelector('.sync-t').textContent = l.t == null ? '—' : fmtTime(l.t);
    });
    overlay.querySelector('#syncNext').textContent = lines[nextIdx]?.text || 'All lines timed';
    list.querySelector('.sync-row.is-next')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };
  const stamp = (i, t) => {
    history.push({ i, prev: lines[i].t });
    lines[i].t = Math.round(t * 100) / 100;
    nextIdx = lines.findIndex((l) => l.t == null);
    paint();
  };
  const tick = setInterval(() => { clock.textContent = fmtTime(now()); }, 120);
  paint();

  overlay.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-sync]');
    const row = e.target.closest('.sync-row');
    if (row && !act) { stamp(Number(row.dataset.i), now()); return; }
    if (!act) return;
    const what = act.dataset.sync;
    if (what === 'close') { clearInterval(tick); overlay.remove(); document.body.classList.remove('no-scroll'); }
    if (what === 'tap') {
      if (nextIdx < 0) { toast('Every line has a time'); return; }
      stamp(nextIdx, now());
    }
    if (what === 'undo') {
      const last = history.pop();
      if (last) { lines[last.i].t = last.prev; nextIdx = lines.findIndex((l) => l.t == null); paint(); }
    }
    if (what === 'play') { toggle(); overlay.querySelector('#syncPlayLabel').textContent = player.playing ? 'Pause' : 'Play'; }
    if (what === 'save') {
      const timed = lines.filter((l) => l.t != null).sort((a, b) => a.t - b.t);
      if (!timed.length) { toast('No times set yet'); return; }
      current = await saveTiming(track, timed);
      clearInterval(tick);
      overlay.remove();
      document.body.classList.remove('no-scroll');
      renderPreview();
      toast('Timing saved for this track', 2000);
    }
  });
}
