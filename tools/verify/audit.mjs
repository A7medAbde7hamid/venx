import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox','--disable-gpu','--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errs = [];
page.on('pageerror', e => errs.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error' && !/404|Failed to load resource/.test(m.text())) errs.push('console: ' + m.text()); });
const wait = (ms) => new Promise(r => setTimeout(r, ms));
await page.goto(process.argv[2], { waitUntil: 'networkidle2', timeout: 40000 });
await page.waitForSelector('.track', { timeout: 20000 });
await wait(1000);
const routes = ['#/library','#/search','#/favourites','#/recent','#/settings'];
const out = [];
for (const r of routes) {
  await page.evaluate((r) => { location.hash = r; }, r);
  await wait(900);
  const info = await page.evaluate(() => ({
    title: document.querySelector('#viewTitle')?.textContent,
    rows: document.querySelectorAll('.track').length,
    cards: document.querySelectorAll('.card').length,
    empty: !!document.querySelector('.empty'),
    textLen: (document.querySelector('#view')?.innerText || '').length,
  }));
  out.push({ route: r, ...info });
}
// album + artist pages from the library
await page.evaluate(() => { location.hash = '#/library'; });
await wait(800);
const album = await page.evaluate(async () => {
  const { lib } = await import('./js/library.js');
  const t = lib.tracks.find(x => x.albumKey);
  return t ? t.albumKey : null;
});
if (album) {
  await page.evaluate((k) => { location.hash = '#/album/' + encodeURIComponent(k); }, album);
  await wait(900);
  out.push({ route: 'album', ...(await page.evaluate(() => ({ title: document.querySelector('#viewTitle')?.textContent, rows: document.querySelectorAll('.track').length, textLen: (document.querySelector('#view')?.innerText || '').length }))) });
}
const artist = await page.evaluate(async () => { const { lib } = await import('./js/library.js'); return lib.tracks[0]?.artistKey; });
if (artist) {
  await page.evaluate((k) => { location.hash = '#/artist/' + encodeURIComponent(k); }, artist);
  await wait(900);
  out.push({ route: 'artist', ...(await page.evaluate(() => ({ title: document.querySelector('#viewTitle')?.textContent, rows: document.querySelectorAll('.track').length }))) });
}
// search interaction
await page.evaluate(() => { location.hash = '#/search'; });
await wait(700);
await page.evaluate(() => { const i = document.querySelector('#searchInput') || document.querySelector('input[type=search]'); if (i) { i.value = 'night'; i.dispatchEvent(new Event('input', { bubbles: true })); } });
await wait(900);
out.push({ route: 'search:night', ...(await page.evaluate(() => ({ rows: document.querySelectorAll('.track').length, empty: !!document.querySelector('.empty'), text: (document.querySelector('#view')?.innerText || '').slice(0, 80) }))) });
console.log(JSON.stringify({ out, errs: errs.slice(0, 8) }, null, 1));
await browser.close();
