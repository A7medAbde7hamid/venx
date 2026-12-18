import puppeteer from 'puppeteer-core';
const url = process.argv[2];
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox','--disable-gpu','--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
const errs = [];
page.on('pageerror', e => errs.push('PAGEERROR: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 120)); });
const steps = [];
const wait = (ms) => new Promise(r => setTimeout(r, ms));
await page.goto(url, { waitUntil: 'networkidle2', timeout: 40000 });
await page.waitForSelector('.track', { timeout: 20000 });
await wait(800);

for (const seg of ['albums', 'artists', 'genres', 'folders', 'songs']) {
  const n = await page.evaluate((s) => { document.querySelector(`[data-seg="${s}"]`)?.click(); return 1; }, seg);
  await wait(500);
  steps.push({ seg, ok: n === 1, rows: await page.evaluate(() => document.querySelectorAll('.track, .card').length) });
}
await page.evaluate(() => { location.hash = '#/search'; });
await wait(700);
steps.push({ route: 'search', ok: await page.evaluate(() => !!document.querySelector('#searchInput')) });
await page.evaluate(() => { const i = document.querySelector('#searchInput'); i.value = 'a'; i.dispatchEvent(new Event('input', { bubbles: true })); });
await wait(500);
steps.push({ searchRows: await page.evaluate(() => document.querySelectorAll('.track').length) });
await page.evaluate(() => { location.hash = '#/favourites'; });
await wait(600);
steps.push({ route: 'favourites', ok: await page.evaluate(() => !!document.querySelector('#view')) });
await page.evaluate(() => { location.hash = '#/settings'; });
await wait(700);
steps.push({ route: 'settings', ok: await page.evaluate(() => !!document.querySelector('.set-row')) });

// playback: play, next, prev, pause, resume, seek
await page.evaluate(() => { location.hash = '#/library'; });
await wait(700);
await page.evaluate(() => document.querySelector('.track').click());
await wait(1500);
const p1 = await page.evaluate(() => ({ playing: window.__venx.player.playing, title: document.querySelector('#pbTitle')?.textContent }));
await page.evaluate(() => document.querySelector('#pbNext').click());
await wait(1200);
const p2 = await page.evaluate(() => ({ playing: window.__venx.player.playing, title: document.querySelector('#pbTitle')?.textContent }));
await page.evaluate(() => document.querySelector('#pbPrev').click());
await wait(1000);
await page.evaluate(() => document.querySelector('#pbPlay').click());
await wait(600);
const p3 = await page.evaluate(() => ({ playing: window.__venx.player.playing }));
await page.evaluate(() => document.querySelector('#pbPlay').click());
await wait(500);
await page.evaluate(() => document.querySelector('#pbQueue').click());
await wait(700);
const queue = await page.evaluate(() => ({ open: !document.querySelector('#sheetHost').hidden, rows: document.querySelectorAll('#sheetBody [data-queue-id], #sheetBody .track, #sheetBody .opt').length }));
await page.evaluate(() => document.querySelector('#sheetHost .iconbtn[data-sheet-close]')?.click());
await wait(500);
await page.screenshot({ path: '/tmp/s_smoke.png' });
console.log(JSON.stringify({ steps, p1, p2, p3, queue, errs: errs.slice(0, 8) }, null, 1));
await browser.close();
