// Venx — the lyrics page: its own full screen, the line being sung pinned to
// the middle of it, everything else fading with distance from that line.
import { player } from './player.js';
import { ensureLyrics, getCached, linesAt, plainToLines, setOffset, put as putLyrics } from './lyrics.js';
import { $, escapeHtml as esc } from './ui.js';

let record = null;
let track = null;
let lastIdx = -1;
let holdUntil = 0;      // while the person is scrolling by hand, stop following
let bound = false;

export async function openLyricsPage() {
  const t = player.current;
  const page = $('#lyrPage');
  if (!t || !page) return;
  track = t;
  page.hidden = false;
  requestAnimationFrame(() => page.classList.add('show'));

  const art = getComputedStyle($('#npArt')).backgroundImage;
  $('#lyrBg').style.backgroundImage = art && art !== 'none' ? art : 'none';

  const none = $('#lyrNone');
  const view = $('#lyrView');
  const list = $('#lyrList');
  none.hidden = true;
  view.hidden = false;
  view.classList.remove('is-plain');
  list.innerHTML = '<p class="lyr-line is-now" dir="auto">…</p>';

  const cached = await getCached(t.id);
  const rec = cached || await ensureLyrics(t);
  if (track?.id !== t.id) return;
  record = rec;

  const lines = rec?.state === 'synced' ? (rec.lines || []) : [];
  const plain = rec?.state === 'plain' ? plainToLines(rec.plain || '') : [];
  if (!lines.length && !plain.length) {
    $('#lyrNoneText').textContent = rec?.state === 'instrumental'
      ? 'الأغنية دي موسيقى، مفيش كلام'
      : 'مفيش كلام متسجل للأغنية دي';
    none.hidden = false;
    view.hidden = true;
    return;
  }

  if (lines.length) {
    list.innerHTML = lines.map((l, i) => `<p class="lyr-line" data-i="${i}" dir="auto">${esc(l.text)}</p>`).join('');
    wireTranslation(lines.map((l) => l.text));
  } else {
    view.classList.add('is-plain');
    list.innerHTML = plain.map((l) => `<p class="lyr-line" dir="auto">${esc(l)}</p>`).join('');
    wireTranslation(plain);
    fade();
    return;
  }
  // Some .lrc files are early or late. He can shift the whole file rather than
  // live with it, and the shift is remembered for this track.
  setupOffset(rec);
  bindScroll();
  lastIdx = -1;
  const first = record?.lines?.length ? linesAt(record, 0).index : 0;
  centerOn(Math.max(0, first), false);
}


// Arabic under each line, on demand and remembered for this track. One line in,
// one line out: if the translation comes back short, the lines stay lined up.
function wireTranslation(texts) {
  const row = $('#lyrTools');
  const btn = $('#lyrTransBtn');
  if (!row || !btn || !texts.length) return;
  row.hidden = false;
  let on = Array.isArray(record?.ar) && record.ar.length === texts.length;
  const paint = () => {
    const els = [...document.querySelectorAll('#lyrList .lyr-line')];
    els.forEach((el, i) => {
      el.querySelector('.lyr-tr')?.remove();
      if (on && record?.ar?.[i]) {
        const span = document.createElement('span');
        span.className = 'lyr-tr';
        span.textContent = record.ar[i];
        el.appendChild(span);
      }
    });
    btn.classList.toggle('is-on', on);
    btn.textContent = on ? 'عربي ✓' : 'عربي';
  };
  btn.onclick = async () => {
    if (Array.isArray(record?.ar) && record.ar.length === texts.length) { on = !on; paint(); return; }
    btn.textContent = '…';
    try {
      const { translateLines } = await import('./translate.js');
      const tr = await translateLines(texts, 'ar');
      record = { ...record, ar: tr };
      await putLyrics(record);
      on = true;
    } catch {
      btn.textContent = 'عربي';
      return;
    }
    paint();
  };
  paint();
}

function setupOffset(rec) {
  const box = $('#lyrOffset');
  const val = $('#lyrOffVal');
  if (!box || !val) return;
  if (!rec?.lines?.length) { box.hidden = true; return; }
  box.hidden = false;
  const show = () => { val.textContent = `${(record?.offset || 0).toFixed(1)}s`; };
  show();
  const bump = async (d) => {
    if (!record || !track) return;
    const next = Math.round(((record.offset || 0) + d) * 10) / 10;
    record = { ...record, offset: next };
    show();
    await setOffset(track, next);
    if (lastIdx >= 0) centerOn(lastIdx, true);
  };
  const minus = $('#lyrOffMinus');
  const plus = $('#lyrOffPlus');
  if (minus) minus.onclick = () => bump(-0.2);
  if (plus) plus.onclick = () => bump(0.2);
}

export function closeLyricsPage() {
  const page = $('#lyrPage');
  if (!page || page.hidden) return;
  page.classList.remove('show');
  setTimeout(() => { if (!page.classList.contains('show')) page.hidden = true; }, 240);
}

export function __lyrDebug(t = 30) {
  return {
    hasRecord: !!record,
    lines: record?.lines?.length || 0,
    lastIdx,
    at: record?.lines?.length ? linesAt(record, t).index : null,
    holdUntil,
    open: lyricsPageOpen(),
  };
}

export function lyricsPageOpen() {
  const p = $('#lyrPage');
  return !!p && !p.hidden;
}

export function lyricsTick(t) {
  if (!lyricsPageOpen() || !record?.lines?.length) return;
  const { index } = linesAt(record, t);
  if (index === lastIdx) return;
  lastIdx = index;
  const list = $('#lyrList');
  [...list.children].forEach((el, i) => el.classList.toggle('is-now', i === index));
  if (Date.now() >= holdUntil) centerOn(index, true);
  else fade();
}

function bindScroll() {
  if (bound) return;
  bound = true;
  const view = $('#lyrView');
  const hold = () => { holdUntil = Date.now() + 4000; };
  view.addEventListener('touchstart', hold, { passive: true });
  view.addEventListener('wheel', hold, { passive: true });
  view.addEventListener('pointerdown', hold);
  view.addEventListener('scroll', () => { fade(); }, { passive: true });
  // once the hand stops, slide back to the line being sung
  setInterval(() => {
    if (!lyricsPageOpen() || !record?.lines?.length) return;
    if (Date.now() < holdUntil) return;
    if (lastIdx >= 0) centerOn(lastIdx, true);
  }, 700);
}

// One eased move, and then still. A spring was here before and its settle read
// as the page moving back down - to the eye that is a fault, not polish - so the
// motion is a plain ease-out with a fixed duration, retargeted from wherever the
// page currently is when the next line arrives. No overshoot, no bounce, and the
// resting position is the target exactly.
let anim = null;      // { from, to, t0, dur }
let raf = null;

function animate() {
  const view = $('#lyrView');
  if (!view || !anim) { raf = null; return; }
  const step = (now) => {
    if (!anim || !lyricsPageOpen()) { raf = null; return; }
    const k = Math.min(1, (now - anim.t0) / anim.dur);
    const e = 1 - Math.pow(1 - k, 3);          // ease-out, never past the target
    view.scrollTop = anim.from + (anim.to - anim.from) * e;
    fade();
    if (k < 1) { raf = requestAnimationFrame(step); return; }
    view.scrollTop = anim.to;                   // exact resting position
    anim = null; raf = null;
    fade();
  };
  raf = requestAnimationFrame(step);
}

function centerOn(i, smooth) {
  const view = $('#lyrView');
  const list = $('#lyrList');
  const el = list.children[i];
  if (!el || !view) return;
  const target = Math.max(0, el.offsetTop + el.offsetHeight / 2 - view.clientHeight / 2);
  if (!smooth) { anim = null; view.scrollTop = target; fade(); return; }
  const from = view.scrollTop;
  const distance = target - from;
  if (Math.abs(distance) < 0.5) { anim = null; view.scrollTop = target; fade(); return; }
  const dur = Math.min(480, Math.max(260, Math.abs(distance) * 1.25));
  anim = { from, to: target, t0: performance.now(), dur };
  if (!raf) animate();
}

// distance from the middle decides how loud a line is
function fade() {
  const view = $('#lyrView');
  const list = $('#lyrList');
  if (!view || !list || view.classList.contains('is-plain')) return;
  const cy = view.scrollTop + view.clientHeight / 2;
  const reach = view.clientHeight * 0.55;
  for (const el of list.children) {
    const c = el.offsetTop + el.offsetHeight / 2;
    const d = Math.abs(c - cy);
    const k = Math.min(1, d / reach);
    const o = Math.max(0.1, 1 - k * 0.95);
    const scale = 1 - k * 0.16;
    const blur = k > 0.55 ? (k - 0.55) * 5 : 0;
    el.style.opacity = o.toFixed(3);
    el.style.transform = `scale(${scale.toFixed(3)})`;
    el.style.filter = blur > 0.05 ? `blur(${blur.toFixed(2)}px)` : 'none';
  }
}
