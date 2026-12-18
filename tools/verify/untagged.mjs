import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox','--disable-gpu'] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
const errs = [];
page.on('pageerror', e => errs.push('pageerror: ' + e.message));
const wait = (ms) => new Promise(r => setTimeout(r, ms));
await page.goto(process.argv[2], { waitUntil: 'networkidle2', timeout: 40000 });
await page.waitForSelector('.track', { timeout: 20000 });
await wait(800);
await page.evaluate(async () => {
  const { db } = await import('./js/db.js');
  const mk = (i, title, folder) => ({ id: 'untag_' + i, fp: 'fp' + i, name: title + '.mp3', relPath: folder + '/' + title + '.mp3', folder, title, artist: '<unknown>', album: '', albumArtist: '', trackNo: i, duration: 180, artId: null, sourceId: 'seed', src: 'seed', added: Date.now() - i * 1000, playedAt: 0, playCount: 0, fav: false, hay: title.toLowerCase(), albumKey: 'dir||' + folder.toLowerCase(), artistKey: '<unknown>' });
  await db.bulkPut('tracks', [mk(1, '1', 'Music/Z8Q'), mk(2, '2', 'Music/Z8Q'), mk(3, '03', 'Music/Origins'), mk(4, 'Ya Msafer', 'Music/Z8Q')]);
  await db.put('meta', { k: 'untaggedTitles', v: false });
});
await page.reload({ waitUntil: 'networkidle2' });
await page.waitForSelector('.track', { timeout: 20000 });
await wait(1200);
const titles = await page.evaluate(() => [...document.querySelectorAll('.track')].map(r => r.querySelector('.track-name')?.textContent).filter(Boolean));
const stored = await page.evaluate(async () => {
  const { db } = await import('./js/db.js');
  const all = await db.getAll('tracks');
  return all.filter(t => t.id.startsWith('untag_')).map(t => ({ title: t.title, raw: t.titleRaw || null }));
});
console.log(JSON.stringify({ titles: titles.slice(0, 8), stored, errs }, null, 1));
await browser.close();
