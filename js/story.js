// Venx — a track as a story image. Drawn on a canvas from what the app already
// has: the cover, the title, the artist. Nothing is uploaded anywhere; the file
// goes straight to the share sheet.
import { artUrl } from './ui.js';

const W = 1080;
const H = 1920;

function loadImage(src) {
  return new Promise((resolve) => {
    if (!src) { resolve(null); return; }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function wrap(ctx, text, maxWidth) {
  const words = String(text || '').split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) { lines.push(line); line = w; }
    else line = test;
  }
  if (line) lines.push(line);
  return lines.slice(0, 3);
}

export async function renderStory(track, { theme = 'dark' } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  const cover = await loadImage(track?.artId ? artUrl(track.artId) : null);

  // background: the cover blown up and blurred, or a calm gradient without one
  ctx.fillStyle = theme === 'light' ? '#f2efe9' : '#0b0b0f';
  ctx.fillRect(0, 0, W, H);
  if (cover) {
    ctx.save();
    ctx.filter = 'blur(60px) brightness(0.55) saturate(1.2)';
    const s = Math.max(W / cover.width, H / cover.height) * 1.25;
    ctx.drawImage(cover, (W - cover.width * s) / 2, (H - cover.height * s) / 2, cover.width * s, cover.height * s);
    ctx.restore();
    ctx.fillStyle = 'rgba(0,0,0,.35)';
    ctx.fillRect(0, 0, W, H);
  }

  // the cover itself
  const size = 720;
  const x = (W - size) / 2;
  const y = 430;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.55)';
  ctx.shadowBlur = 60;
  ctx.shadowOffsetY = 24;
  if (cover) {
    ctx.drawImage(cover, x, y, size, size);
  } else {
    ctx.fillStyle = 'rgba(255,255,255,.10)';
    ctx.fillRect(x, y, size, size);
  }
  ctx.restore();

  // text
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fff';
  ctx.font = '600 58px system-ui, "Noto Sans Arabic", sans-serif';
  const titleLines = wrap(ctx, track?.title || '', 860);
  titleLines.forEach((line, i) => ctx.fillText(line, W / 2, y + size + 120 + i * 72));
  ctx.fillStyle = 'rgba(255,255,255,.72)';
  ctx.font = '400 40px system-ui, "Noto Sans Arabic", sans-serif';
  ctx.fillText(String(track?.artist || '').slice(0, 40), W / 2, y + size + 120 + titleLines.length * 72 + 34);

  // a quiet mark, not a billboard
  ctx.fillStyle = 'rgba(255,255,255,.5)';
  ctx.font = '500 30px system-ui, sans-serif';
  ctx.fillText('Venx', W / 2, H - 110);

  return canvas.toDataURL('image/png');
}

export async function shareStory(track) {
  const { native } = await import('./native.js');
  const dataUrl = await renderStory(track);
  const base64 = dataUrl.split(',')[1] || '';
  const name = `venx-${(track?.title || 'track').replace(/[^\w\u0600-\u06FF-]+/g, '-').slice(0, 40)}.png`;
  if (native.available()) {
    return native.shareFile({ name, base64, mime: 'image/png', title: track?.title || 'Venx' });
  }
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  return { ok: true };
}
