import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox','--disable-gpu','--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
const errs = [];
page.on('pageerror', e => errs.push('pageerror: ' + e.message));
const wait = (ms) => new Promise(r => setTimeout(r, ms));
await page.goto(process.argv[2], { waitUntil: 'networkidle2', timeout: 40000 });
await page.waitForSelector('.track', { timeout: 20000 });
await wait(800);
const seeded = await page.evaluate(async () => {
  const { db } = await import('./js/db.js');
  const have = await db.getAll('tracks');
  if (have.length > 500) return { skipped: true, n: have.length };
  const adds = [];
  for (let i = 0; i < 600; i++) {
    const id = 'seed_' + i;
    adds.push({
      id, fp: 'fp' + i, name: `${i}.mp3`, relPath: `Music/Album ${i % 40}/${i}.mp3`,
      folder: `Music/Album ${i % 40}`, title: String(i + 1), artist: i % 3 ? 'Unknown artist' : 'Wegz',
      album: i % 5 ? '' : `Album ${i % 40}`, albumArtist: '', trackNo: i, duration: 180 + (i % 60),
      artId: null, sourceId: 'seed', src: 'seed', added: Date.now() - i * 1000, playedAt: 0, playCount: 0, fav: false,
      hay: `${i} ${i % 40}`.toLowerCase(), albumKey: `dir||album ${i % 40}`, artistKey: 'unknown artist',
    });
  }
  await db.bulkPut("tracks", adds);
  return { added: adds.length };
});
await page.reload({ waitUntil: 'networkidle2' });
await page.waitForSelector('.track', { timeout: 25000 });
await wait(1200);
const total = await page.evaluate(() => document.querySelector('.lib-stats')?.textContent);
// scroll to roughly row 400
await page.evaluate(() => window.scrollTo({ top: 400 * 72 }));
await wait(700);
const before = await page.evaluate(() => {
  const rows = [...document.querySelectorAll('.track')];
  const mid = rows.find(r => { const b = r.getBoundingClientRect(); return b.top > 260 && b.top < 620; });
  const b = mid.getBoundingClientRect();
  return { y: Math.round(window.scrollY), id: mid.dataset.trackId, top: Math.round(b.top), title: mid.querySelector('.track-name')?.textContent };
});
const preTap = await page.evaluate((id) => Math.round(document.querySelector(`.track[data-track-id="${id}"]`).getBoundingClientRect().top), before.id);
await page.evaluate((id) => document.querySelector(`[data-track-id="${id}"]`).click(), before.id);
await wait(1800);
const after = await page.evaluate((id) => {
  const row = document.querySelector(`.track[data-track-id="${id}"]`);
  const b = row?.getBoundingClientRect();
  return { y: Math.round(window.scrollY), top: b ? Math.round(b.top) : null, found: !!row, label: row?.querySelector('.track-name')?.textContent };
}, before.id);
await page.screenshot({ path: '/tmp/s_scroll590.png' });
// second tap with mini player already visible
await page.evaluate(() => { const r = [...document.querySelectorAll('.track')].find(r => { const b = r.getBoundingClientRect(); return b.top > 320 && b.top < 700; }); window.__id2 = r.dataset.trackId; r.click(); });
await wait(1600);
const after2 = await page.evaluate(() => {
  const row = document.querySelector(`.track[data-track-id="${window.__id2}"]`);
  const b = row?.getBoundingClientRect();
  return { y: Math.round(window.scrollY), top: b ? Math.round(b.top) : null, label: row?.querySelector('.track-name')?.textContent };
});
console.log(JSON.stringify({ seeded, total, before, preTap, after, after2, errs }, null, 1));
await browser.close();
