// Venx — shared UI helpers: DOM, formatting, art cache, colour extraction,
// toasts and bottom sheets.
import { db } from './db.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function escapeHtml(s = '') {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function fmtTime(sec) {
  if (!isFinite(sec) || sec < 0) return '0:00';
  const s = Math.floor(sec % 60);
  const m = Math.floor(sec / 60) % 60;
  const h = Math.floor(sec / 3600);
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function fmtCount(n, one, many) {
  return n === 1 ? `1 ${one}` : `${n.toLocaleString()} ${many || one + 's'}`;
}

export function plural(n, one, many) {
  return n === 1 ? one : many;
}

export function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }

export function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

export function debounce(fn, ms = 120) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

// ---------- tiny event bus ----------
const listeners = new Map();
export const bus = {
  on(evt, fn) {
    if (!listeners.has(evt)) listeners.set(evt, new Set());
    listeners.get(evt).add(fn);
    return () => listeners.get(evt)?.delete(fn);
  },
  emit(evt, ...args) { listeners.get(evt)?.forEach((fn) => { try { fn(...args); } catch (e) { console.warn(e); } }); },
};

// ---------- artwork cache ----------
const artUrls = new Map(); // artId -> objectURL
const artPending = new Map();

export function artUrl(artId) {
  if (!artId) return null;
  return artUrls.get(artId) || null;
}

export async function ensureArt(artId) {
  if (!artId) return null;
  if (artUrls.has(artId)) return artUrls.get(artId);
  if (artPending.has(artId)) return artPending.get(artId);
  const p = (async () => {
    const row = await db.get('art', artId);
    if (!row || !row.blob) return null;
    const url = URL.createObjectURL(row.blob);
    if (artUrls.size > 400) {
      const first = artUrls.keys().next().value;
      URL.revokeObjectURL(artUrls.get(first));
      artUrls.delete(first);
    }
    artUrls.set(artId, url);
    return url;
  })();
  artPending.set(artId, p);
  const out = await p;
  artPending.delete(artId);
  return out;
}

// Fill any <img data-art="id"> inside root.
export async function hydrateArt(root = document) {
  const imgs = $$('img[data-art]', root);
  await Promise.all(imgs.map(async (img) => {
    if (img.dataset.done) return;
    img.dataset.done = '1';
    const url = await ensureArt(img.dataset.art);
    if (url) { img.src = url; img.style.opacity = '1'; }
  }));
}

// ---------- colour from artwork ----------
function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
  }
  return [h, s, l];
}

function hslToRgb(h, s, l) {
  h = ((h % 1) + 1) % 1;
  if (s === 0) { const v = Math.round(l * 255); return [v, v, v]; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t) => {
    if (t < 0) t += 1; if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [Math.round(f(h + 1 / 3) * 255), Math.round(f(h) * 255), Math.round(f(h - 1 / 3) * 255)];
}

const FALLBACK = [[206, 158, 96], [122, 78, 52]];

export async function colorsFromUrl(url) {
  if (!url) return null;
  try {
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.crossOrigin = 'anonymous';
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = url;
    });
    const c = document.createElement('canvas');
    c.width = c.height = 36;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, 36, 36);
    const data = ctx.getImageData(0, 0, 36, 36).data;
    const buckets = new Array(24).fill(0).map(() => ({ n: 0, r: 0, g: 0, b: 0, s: 0 }));
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a < 200) continue;
      const [h, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
      if (l < 0.12 || l > 0.93) continue;
      const idx = Math.floor(h * 24) % 24;
      const w = 0.25 + s * (1 - Math.abs(l - 0.55));
      buckets[idx].n += w; buckets[idx].r += data[i] * w; buckets[idx].g += data[i + 1] * w; buckets[idx].b += data[i + 2] * w; buckets[idx].s += s * w;
    }
    const ranked = buckets.filter((b) => b.n > 0).sort((a, b) => b.n - a.n);
    if (!ranked.length) return null;
    const top = ranked[0];
    const avg = [top.r / top.n, top.g / top.n, top.b / top.n];
    let [h, s, l] = rgbToHsl(...avg);
    s = clamp(s * 1.25 + 0.16, 0.3, 0.82);
    l = clamp(l, 0.42, 0.66);
    const primary = hslToRgb(h, s, l);
    const second = hslToRgb(h + 0.07, clamp(s * 0.9, 0.2, 0.7), clamp(l * 0.62, 0.2, 0.44));
    return { primary, second };
  } catch {
    return null;
  }
}

export function applyAccent(colors, { dark = true } = {}) {
  const [p, s] = colors ? [colors.primary, colors.second] : FALLBACK;
  const root = document.documentElement;
  root.style.setProperty('--a1', p.join(' '));
  root.style.setProperty('--a2', s.join(' '));
  if (!dark) {
    // lighten the accent slightly for paper background legibility
    const [h, sa, l] = rgbToHsl(...p);
    const [r, g, b] = hslToRgb(h, clamp(sa, 0.35, 0.8), clamp(l * 0.82, 0.28, 0.5));
    root.style.setProperty('--a1', [r, g, b].join(' '));
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  const bg = getComputedStyle(document.body).backgroundColor;
  if (meta && bg) meta.setAttribute('content', bg);
}


// The whole app takes its tone from the cover: a very dark base tint and a
// slightly lighter raised surface, both clamped so body text and the dimmed
// artist line keep their contrast. No colours, no tint: the theme's own.
export function applyTint(colors, { dark = true } = {}) {
  const root = document.documentElement;
  const body = document.body;
  if (!colors) {
    for (const el of [root, body]) {
      if (!el) continue;
      el.style.removeProperty('--bg');
      el.style.removeProperty('--bg-2');
    }
    if (body) body.style.removeProperty('background-color');
    return;
  }
  const [h, sa] = rgbToHsl(...colors.primary);
  if (dark) {
    const [r1, g1, b1] = hslToRgb(h, clamp(sa * 0.55, 0.10, 0.30), 0.055);
    const [r2, g2, b2] = hslToRgb(h, clamp(sa * 0.50, 0.09, 0.26), 0.085);
    for (const el of [root, body]) { if (!el) continue; el.style.setProperty('--bg', `rgb(${r1},${g1},${b1})`); el.style.setProperty('--bg-2', `rgb(${r2},${g2},${b2})`); }
    if (body) body.style.backgroundColor = `rgb(${r1},${g1},${b1})`;
  } else {
    const [r1, g1, b1] = hslToRgb(h, clamp(sa * 0.40, 0.08, 0.22), 0.945);
    const [r2, g2, b2] = hslToRgb(h, clamp(sa * 0.35, 0.06, 0.18), 0.975);
    for (const el of [root, body]) { if (!el) continue; el.style.setProperty('--bg', `rgb(${r1},${g1},${b1})`); el.style.setProperty('--bg-2', `rgb(${r2},${g2},${b2})`); }
    if (body) body.style.backgroundColor = `rgb(${r1},${g1},${b1})`;
  }
}

// ---------- toast ----------
let toastTimer;
export function toast(msg, ms = 2200) {
  const t = $('#toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('is-on'), ms);
}

// A toast with one way back. Used where an action is worth doing quickly but
// not worth losing sleep over: the offer expires with the toast.
export function toastAction(msg, label, onAct, ms = 6000) {
  const el = $('#toast');
  if (!el) return;
  el.innerHTML = `<span class="toast-msg"></span><button class="toast-act" type="button"></button>`;
  el.querySelector('.toast-msg').textContent = msg;
  const btn = el.querySelector('.toast-act');
  btn.textContent = label;
  btn.addEventListener('click', () => {
    el.classList.remove('is-on');
    clearTimeout(toastTimer);
    onAct();
  });
  el.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-on'), ms);
}

// ---------- bottom sheet ----------
let sheetOnClose = null;
let sheetCloseTimer = null;
export function openSheet({ title = '', body = '', onMount, onClose } = {}) {
  // a sheet opened while another is closing must survive the pending teardown
  if (sheetCloseTimer) { clearTimeout(sheetCloseTimer); sheetCloseTimer = null; }
  const host = $('#sheetHost');
  $('#sheetTitle').textContent = title;
  $('#sheetBody').innerHTML = body;
  host.hidden = false;
  // a toast from the last action must not sit over the sheet's own words
  const tst = $('#toast');
  if (tst) { tst.classList.remove('is-on'); clearTimeout(toastTimer); }
  requestAnimationFrame(() => host.classList.add('is-open'));
  sheetOnClose = onClose || null;
  onMount?.($('#sheetBody'));
  document.body.classList.add('no-scroll');
}
export function closeSheet() {
  const host = $('#sheetHost');
  if (!host || host.hidden) return;
  host.classList.remove('is-open');
  document.body.classList.remove('no-scroll');
  if (sheetCloseTimer) clearTimeout(sheetCloseTimer);
  sheetCloseTimer = setTimeout(() => {
    host.hidden = true;
    $('#sheetBody').innerHTML = '';
    sheetCloseTimer = null;
  }, 320);
  sheetOnClose?.(); sheetOnClose = null;
}
export function isSheetOpen() {
  const host = $('#sheetHost');
  return host && !host.hidden;
}

// ---------- misc ----------
export function haptic(ms = 8) {
  try { navigator.vibrate?.(ms); } catch { /* unsupported */ }
}

export function initials(name = '') {
  return name.trim().split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase();
}

export function greeting() {
  const h = new Date().getHours();
  if (h < 5) return 'Late night';
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}
