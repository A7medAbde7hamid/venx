// Venx — the seek surface. Seven shapes, one behaviour: drag to scrub, tap to
// jump, elapsed and remaining time always visible. Changing shape never touches
// the audio element, so playback carries on.
import { seekFraction, player, position, duration } from './player.js';
import { getSettings, setSettings, db } from './db.js';
import { $, fmtTime, clamp, openSheet, closeSheet } from './ui.js';
import { t } from './i18n.js';

export const SHAPES = [
  ['ring', 'seekRing', 'A ring around the artwork that fills as it plays'],
  ['arc', 'seekArc', 'A wide arc under the artwork'],
  ['wave', 'seekWave', 'A waveform you can drag through'],
  ['segments', 'seekSegments', 'A rail of blocks that fill one at a time'],
  ['playring', 'seekPlayring', 'A thin ring around the play button'],
  ['side', 'seekSide', 'A vertical bar down the edge of the screen'],
  ['bar', 'seekBar', 'The plain straight line'],
];

const state = { kind: 'ring', drag: false, peaks: [] };

export const seekUI = {
  async mount() {
    const s = await getSettings();
    const layout = document.getElementById('np')?.dataset.layout;
    state.kind = (layout === 'console' && (s.seek || 'ring') === 'ring') ? 'bar' : (s.seek || 'ring');
    build();
  },
  set(t, d) {
    const pct = d ? clamp(t / d, 0, 1) : 0;
    const host = $('#seekHost');
    if (host) host.style.setProperty('--p', `${pct * 100}%`);
    if (state.kind === 'ring' || state.kind === 'playring') {
      const circle = state.kind === 'ring' ? $('#seekRingProgress') : $('#seekPlayProgress');
      if (circle) {
        const C = 2 * Math.PI * Number(circle.getAttribute('r'));
        circle.style.strokeDasharray = String(C);
        circle.style.strokeDashoffset = String(C * (1 - pct));
      }
      const knob = $('#seekRingKnob');
      if (knob) {
        const a = -Math.PI / 2 + pct * Math.PI * 2;
        const r = Number(knob.dataset.r || 124);
        knob.style.transform = `translate(${Math.cos(a) * r}px, ${Math.sin(a) * r}px)`;
      }
    }
    if (state.kind === 'arc') {
      const path = $('#seekArcProgress');
      if (path) {
        const L = path.getTotalLength();
        path.style.strokeDasharray = String(L);
        path.style.strokeDashoffset = String(L * (1 - pct));
        const pt = path.getPointAtLength(L * pct);
        const knob = $('#seekArcKnob');
        if (knob) knob.style.transform = `translate(${pt.x}px, ${pt.y}px)`;
      }
    }
    if (state.kind === 'wave') paintWave(pct);
    if (state.kind === 'segments') {
      const blocks = document.querySelectorAll('#seekSegments i');
      const on = Math.round(pct * blocks.length);
      blocks.forEach((b, i) => b.classList.toggle('is-on', i < on));
    }
    if (state.kind === 'side') {
      const bar = $('#seekSideFill');
      if (bar) bar.style.height = `${pct * 100}%`;
    }
    const cur = $('#npCur'); const dur = $('#npDur');
    if (cur) cur.textContent = fmtTime(t);
    if (dur) dur.textContent = d > 0 ? `-${fmtTime(Math.max(0, d - t))}` : '0:00';
    const pbCur = $('#pbCur'); const pbDur = $('#pbDur');
    if (pbCur) pbCur.textContent = fmtTime(t);
    if (pbDur) pbDur.textContent = fmtTime(d);
  },
  async cycle(kind) {
    await setSettings({ seek: kind });
    state.kind = kind;
    build();
    document.documentElement.dataset.seek = kind;
    // the cover shape follows the control: a ring wants a record, not a card
    const np = document.getElementById('np');
    if (np) np.dataset.art = kind === 'ring' ? 'circle' : 'square';
  },
  async openChooser() {
    const s = await getSettings();
    // what is on screen right now, not just what is stored: a layout can
    // override the style, and the highlight must not lie about it
    const cur = state.kind || s.seek || 'ring';
    openSheet({
      title: t('seekControl'),
      body: `<div class="seek-preview">
          <div class="sp-stage" id="spStage">${phoneMarkup(cur)}</div>
        </div>
        <div class="seek-grid">
          ${SHAPES.map(([k, key]) => `<button class="seek-tile ${cur === k ? 'is-on' : ''}" data-seek-set="${k}">
            <span class="st-prev">${previewMarkup(k, false)}</span><span class="st-label">${t(key)}</span></button>`).join('')}
        </div>`,
      onMount: (host) => {
        host.addEventListener('click', async (e) => {
          const tile = e.target.closest('[data-seek-set]');
          if (!tile) return;
          const k = tile.dataset.seekSet;
          await seekUI.cycle(k);
          host.querySelectorAll('.seek-tile').forEach((t) => t.classList.toggle('is-on', t.dataset.seekSet === k));
          const stage = host.querySelector('#spStage');
          if (stage) stage.innerHTML = phoneMarkup(k);
        });
      },
    });
  },
};

// A phone-shaped frame with the chosen control drawn where it actually sits,
// so the preview explains itself without a sentence under it.
function phoneMarkup(kind) {
  const ctl = previewMarkup(kind, true);
  return `<div class="sp-phone" data-kind="${kind}">
    <div class="pp-cover"><span class="pp-art"></span>${kind === 'ring' ? `<span class="pp-ctl">${ctl}</span>` : ''}</div>
    <div class="pp-lines"><i></i><i></i></div>
    ${kind === 'playring' ? `<div class="pp-play"><span></span><span class="pp-ctl">${ctl}</span></div>` : '<div class="pp-play"><span></span></div>'}
    ${['ring', 'playring', 'side'].includes(kind) ? '' : `<div class="pp-ctl pp-ctl-bar">${ctl}</div>`}
    ${kind === 'side' ? `<div class="pp-ctl pp-ctl-side">${ctl}</div>` : ''}
  </div>`;
}

function previewMarkup(kind, live) {
  const cls = live ? 'pv is-live' : 'pv';
  switch (kind) {
    case 'ring': return `<div class="${cls} pv-ring"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" class="pv-track"/><circle cx="50" cy="50" r="40" class="pv-fill pv-dash" transform="rotate(-90 50 50)"/></svg></div>`;
    case 'arc': return `<div class="${cls} pv-arc"><svg viewBox="0 0 120 60"><path d="M8 54 A 52 52 0 0 1 112 54" class="pv-track"/><path d="M8 54 A 52 52 0 0 1 112 54" class="pv-fill pv-dash2"/></svg></div>`;
    case 'wave': return `<div class="${cls} pv-wave">${Array.from({ length: 16 }, (_, i) => `<i style="--i:${i}"></i>`).join('')}</div>`;
    case 'segments': return `<div class="${cls} pv-seg">${Array.from({ length: 9 }, (_, i) => `<i style="--i:${i}"></i>`).join('')}</div>`;
    case 'playring': return `<div class="${cls} pv-play"><span></span><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" class="pv-track"/><circle cx="50" cy="50" r="44" class="pv-fill pv-dash" transform="rotate(-90 50 50)"/></svg></div>`;
    case 'side': return `<div class="${cls} pv-side"><i></i></div>`;
    default: return `<div class="${cls} pv-bar"><i></i></div>`;
  }
}

function build() {
  const host = $('#seekHost');
  if (!host) return;
  const wrap = $('.np-art-wrap');
  wrap?.querySelector('.seek-ring')?.remove();
  const play = $('#npPlay');
  play?.querySelector('.seek-playring')?.remove();
  $('#seekSide')?.remove();
  document.documentElement.dataset.seek = state.kind;
  host.className = `seek-host is-${state.kind}`;

  if (state.kind === 'bar') {
    host.innerHTML = `<div class="seek-bar"><i class="seek-fill"></i><span class="seek-thumb"></span></div>`;
    wireLinear(host, () => host.querySelector('.seek-bar'));
  } else if (state.kind === 'ring') {
    host.innerHTML = hintHtml();
    if (wrap) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'seek-ring');
      svg.setAttribute('viewBox', '0 0 288 288');
      svg.innerHTML = `
        <circle cx="140" cy="140" r="140" fill="none" stroke="var(--line-strong)" stroke-width="2.2"/>
        <circle id="seekRingProgress" cx="140" cy="140" r="140" fill="none" stroke="rgb(var(--a1))" stroke-width="2.2"
          stroke-linecap="round" transform="rotate(-90 140 140)"/>
        <circle id="seekRingKnob" data-r="140" cx="140" cy="140" r="5" fill="var(--text)"/>`;
      wrap.appendChild(svg);
      wireRing(svg);
    }
  } else if (state.kind === 'arc') {
    host.innerHTML = `<svg class="seek-arc" viewBox="0 0 340 120" preserveAspectRatio="none">
        <path d="M 14 104 A 200 200 0 0 1 326 104" fill="none" stroke="var(--line-strong)" stroke-width="4" stroke-linecap="round"/>
        <path id="seekArcProgress" d="M 14 104 A 200 200 0 0 1 326 104" fill="none" stroke="rgb(var(--a1))" stroke-width="4" stroke-linecap="round"/>
        <circle id="seekArcKnob" r="7" fill="var(--text)"/>
      </svg>`;
    wireLinear(host, () => host.querySelector('.seek-arc'));
  } else if (state.kind === 'wave') {
    host.innerHTML = `<canvas class="seek-wave" id="seekWave"></canvas>`;
    loadPeaks();
    wireLinear(host, () => $('#seekWave'));
  } else if (state.kind === 'segments') {
    host.innerHTML = `<div class="seek-segments" id="seekSegments">${Array.from({ length: 40 }, () => '<i></i>').join('')}</div>`;
    wireLinear(host, () => host.querySelector('#seekSegments'));
  } else if (state.kind === 'playring') {
    host.innerHTML = hintHtml();
    if (play) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'seek-playring');
      svg.setAttribute('viewBox', '0 0 100 100');
      svg.innerHTML = `<circle cx="50" cy="50" r="44" fill="none" stroke="var(--line-strong)" stroke-width="2.4"/>
        <circle id="seekPlayProgress" cx="50" cy="50" r="44" fill="none" stroke="rgb(var(--a1))" stroke-width="2.4"
          stroke-linecap="round" transform="rotate(-90 50 50)"/>`;
      play.appendChild(svg);
      wireRing(svg, true);
    }
  } else if (state.kind === 'side') {
    host.innerHTML = hintHtml();
    const rail = document.createElement('div');
    rail.className = 'seek-side';
    rail.id = 'seekSide';
    rail.innerHTML = `<i id="seekSideFill"></i><span class="seek-side-thumb" id="seekSideThumb"></span>`;
    $('#np').appendChild(rail);
    wireVertical(rail);
  }
  const t = position();
  seekUI.set(t, duration());
}

// No instruction lines on the player: a ring with a handle, a bar, an arc are
// self-evident. Anything that needs explaining belongs in Settings.
function hintHtml() {
  return '';
}

function progressFrom(clientX, el) {
  const r = el.getBoundingClientRect();
  return clamp((clientX - r.left) / r.width, 0, 1);
}

function wireLinear(host, getEl) {
  const el = getEl();
  if (!el) return;
  const move = (e) => {
    if (!state.drag) return;
    const x = e.touches ? e.touches[0].clientX : e.clientX;
    const p = progressFrom(x, el);
    seekUI.set(p * (duration()), duration());
  };
  const down = (e) => { state.drag = true; el.classList?.add('is-dragging'); el.setPointerCapture?.(e.pointerId); move(e); };
  const up = (e) => {
    if (!state.drag) return;
    state.drag = false;
    el.classList?.remove('is-dragging');
    const x = e.changedTouches ? e.changedTouches[0].clientX : e.clientX;
    seekFraction(progressFrom(x, el));
  };
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', () => { state.drag = false; });
  el.addEventListener('touchstart', down, { passive: true });
  el.addEventListener('touchmove', move, { passive: true });
  el.addEventListener('touchend', up, { passive: true });
}

function wireVertical(el) {
  const move = (e) => {
    if (!state.drag) return;
    const r = el.getBoundingClientRect();
    const y = (e.touches ? e.touches[0].clientY : e.clientY) - r.top;
    const p = clamp(y / r.height, 0, 1);
    seekUI.set(p * (duration()), duration());
  };
  const up = (e) => {
    if (!state.drag) return;
    state.drag = false;
    el.classList?.remove('is-dragging');
    const r = el.getBoundingClientRect();
    const y = (e.changedTouches ? e.changedTouches[0].clientY : e.clientY) - r.top;
    seekFraction(clamp(y / r.height, 0, 1));
  };
  el.addEventListener('pointerdown', (e) => { state.drag = true; move(e); });
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('touchstart', (e) => { state.drag = true; move(e); }, { passive: true });
  el.addEventListener('touchmove', move, { passive: true });
  el.addEventListener('touchend', up, { passive: true });
}

function wireRing(svg, small = false) {
  const cx = small ? 50 : 140, cy = small ? 50 : 140, size = small ? 100 : 280;
  const angleTo = (e) => {
    const r = svg.getBoundingClientRect();
    const x = ((e.touches ? e.touches[0].clientX : e.clientX) - r.left) / r.width * size;
    const y = ((e.touches ? e.touches[0].clientY : e.clientY) - r.top) / r.height * size;
    let a = Math.atan2(y - cy, x - cx) + Math.PI / 2;
    if (a < 0) a += Math.PI * 2;
    return a / (Math.PI * 2);
  };
  const move = (e) => { if (state.drag) seekUI.set(angleTo(e) * (duration()), duration()); };
  svg.addEventListener('pointerdown', (e) => { state.drag = true; move(e); });
  svg.addEventListener('pointermove', move);
  svg.addEventListener('pointerup', (e) => { if (!state.drag) return; state.drag = false; seekFraction(angleTo(e)); });
  svg.addEventListener('touchstart', (e) => { state.drag = true; move(e); }, { passive: true });
  svg.addEventListener('touchmove', move, { passive: true });
  svg.addEventListener('touchend', (e) => { if (!state.drag) return; state.drag = false; seekFraction(angleTo(e)); }, { passive: true });
}

// ---------- waveform ----------
const PEAKS = 96;

async function loadPeaks() {
  const track = player.current;
  if (!track) return;
  const cached = await db.get('lyrics', `peaks_${track.id}`).catch(() => null);
  if (cached?.peaks) { state.peaks = cached.peaks; paintWave(0); return; }
  state.peaks = pseudoPeaks(track.id);
  paintWave(0);
  try {
    const { fileForTrack } = await import('./library.js');
    const file = await fileForTrack(track);
    if (!file) return;
    const buf = await file.arrayBuffer();
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const audio = await ctx.decodeAudioData(buf.slice(0));
    const ch = audio.getChannelData(0);
    const block = Math.floor(ch.length / PEAKS) || 1;
    const peaks = [];
    for (let i = 0; i < PEAKS; i++) {
      let max = 0;
      for (let j = 0; j < block; j += 40) max = Math.max(max, Math.abs(ch[i * block + j] || 0));
      peaks.push(max);
    }
    const norm = Math.max(...peaks) || 1;
    state.peaks = peaks.map((p) => Math.max(0.06, p / norm));
    ctx.close();
    await db.put('lyrics', { id: `peaks_${track.id}`, peaks: state.peaks });
    paintWave(0);
  } catch { /* keep the placeholder */ }
}

function pseudoPeaks(seed) {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return Array.from({ length: PEAKS }, (_, i) => {
    h = (h * 1103515245 + 12345) >>> 0;
    const v = ((h >>> 8) % 100) / 100;
    return 0.18 + 0.82 * Math.abs(Math.sin(i / 5) * 0.6 + v * 0.5);
  });
}

function paintWave(pct) {
  const c = $('#seekWave');
  if (!c) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = c.clientWidth || 300;
  if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(64 * dpr); }
  const ctx = c.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, 64);
  const n = state.peaks.length || 1;
  const bw = w / n;
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--a1').trim() || '206 158 96';
  const rgb = accent.replace(/ /g, ',');
  for (let i = 0; i < n; i++) {
    const h = Math.max(3, state.peaks[i] * 52);
    const x = i * bw;
    const played = (x + bw / 2) / w <= pct;
    ctx.fillStyle = played ? `rgba(${rgb}, .95)` : 'rgba(255,255,255,.16)';
    const y = 32 - h / 2;
    const r = Math.min(1.6, bw / 3);
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x + bw * 0.16, y, Math.max(1.6, bw * 0.68), h, r);
    else ctx.rect(x + bw * 0.16, y, Math.max(1.6, bw * 0.68), h);
    ctx.fill();
  }
}
