// Venx — the lyrics page: its own full screen, the line being sung pinned to
// the middle of it, everything else fading with distance from that line.
import { player } from './player.js';
import { ensureLyrics, getCached, linesAt, plainToLines } from './lyrics.js';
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
  } else {
    view.classList.add('is-plain');
    list.innerHTML = plain.map((l) => `<p class="lyr-line" dir="auto">${esc(l)}</p>`).join('');
    fade();
    return;
  }
  bindScroll();
  lastIdx = -1;
  const first = record?.lines?.length ? linesAt(record, 0).index : 0;
  centerOn(Math.max(0, first), false);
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

// A spring, evaluated every frame. Retargeting mid-flight is the normal case -
// two lines close together must bend the movement, not queue a second one - and
// a spring takes a new target without restarting. Slight overshoot on arrival is
// what makes the movement read as weight rather than as a slide.
let spring = null;          // { pos, vel, target }
let raf = null;

function springLoop() {
  const view = $('#lyrView');
  if (!view || !spring) { raf = null; return; }
  const stiffness = 0.115;
  const damping = 0.78;
  const step = () => {
    if (!spring || !lyricsPageOpen()) { raf = null; return; }
    const d = spring.target - spring.pos;
    spring.vel = (spring.vel + d * stiffness) * damping;
    spring.pos += spring.vel;
    if (Math.abs(d) < 0.35 && Math.abs(spring.vel) < 0.35) {
      spring.pos = spring.target; spring.vel = 0;
      view.scrollTop = spring.pos; fade(); raf = null; return;
    }
    view.scrollTop = spring.pos;
    fade();
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
}

function centerOn(i, smooth) {
  const view = $('#lyrView');
  const list = $('#lyrList');
  const el = list.children[i];
  if (!el || !view) return;
  const target = Math.max(0, el.offsetTop + el.offsetHeight / 2 - view.clientHeight / 2);
  if (!smooth) { spring = null; view.scrollTop = target; fade(); return; }
  if (spring) { spring.target = target; if (!raf) springLoop(); return; }
  spring = { pos: view.scrollTop, vel: 0, target };
  if (!raf) springLoop();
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
