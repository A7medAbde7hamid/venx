import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox','--disable-gpu','--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errs = [];
page.on('pageerror', e => errs.push('pageerror: ' + e.message));
const wait = (ms) => new Promise(r => setTimeout(r, ms));
await page.goto(process.argv[2], { waitUntil: 'networkidle2', timeout: 40000 });
await page.waitForSelector('.track', { timeout: 20000 });
await wait(900);
await page.evaluate(() => document.querySelector('.track').click());
await wait(1200);
await page.evaluate(() => document.querySelector('#pbMain').click());
await wait(1200);
const playing = await page.evaluate(() => {
  const art = document.querySelector('#npArt');
  const bg = document.querySelector('#npBg');
  return {
    playing: document.body.dataset.playing,
    artAnim: getComputedStyle(art).animationName, artDur: getComputedStyle(art).animationDuration,
    bgAnim: getComputedStyle(bg).animationName,
    artTransform: getComputedStyle(art).transform,
    motion: document.documentElement.dataset.motion,
  };
});
await wait(3000);
const later = await page.evaluate(() => getComputedStyle(document.querySelector('#npArt')).transform);
// pause: everything must freeze
await page.evaluate(() => document.querySelector('#npPlay').click());
await wait(700);
const paused = await page.evaluate(() => ({
  playing: document.body.dataset.playing,
  artAnim: getComputedStyle(document.querySelector('#npArt')).animationName,
  bgAnim: getComputedStyle(document.querySelector('#npBg')).animationName,
}));
// switch off in settings
await page.evaluate(() => document.querySelector('#npClose').click());
await wait(500);
await page.evaluate(() => { location.hash = '#/settings'; });
await wait(900);
const beforeToggle = await page.evaluate(() => document.documentElement.dataset.motion);
await page.evaluate(() => [...document.querySelectorAll('.set-row')].find(r => /Motion while playing/i.test(r.textContent))?.click());
await wait(900);
const afterToggle = await page.evaluate(async () => ({ motion: document.documentElement.dataset.motion, stored: (await (await import('./js/db.js')).getSettings()).npMotion }));
console.log(JSON.stringify({ playing, later, paused, beforeToggle, afterToggle, errs }, null, 1));
await browser.close();
