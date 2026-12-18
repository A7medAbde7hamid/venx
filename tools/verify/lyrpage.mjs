import puppeteer from 'puppeteer-core';
const url = process.argv[2];
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox','--disable-gpu','--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
const errs = [];
page.on('pageerror', e => errs.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type()==='error' && !/404/.test(m.text())) errs.push('console: '+m.text()); });
const wait = (ms) => new Promise(r => setTimeout(r, ms));
await page.goto(url, { waitUntil: 'networkidle2', timeout: 40000 });
await page.waitForSelector('.track', { timeout: 20000 });
await wait(900);
await page.evaluate(() => document.querySelector('.track').click());
await wait(1400);
await page.evaluate(() => document.querySelector('#pbMain').click());
await wait(1200);
// open from the artwork
await page.evaluate(() => document.querySelector('#npArt').click());
await wait(2600);
const info = await page.evaluate(() => {
  const page = document.querySelector('#lyrPage');
  const view = document.querySelector('#lyrView');
  const now = document.querySelector('.lyr-line.is-now');
  const vr = view.getBoundingClientRect();
  const nr = now ? now.getBoundingClientRect() : null;
  return {
    open: !page.hidden && page.classList.contains('show'),
    lines: document.querySelectorAll('.lyr-line').length,
    nowText: now?.textContent, nowCenterY: nr ? Math.round(nr.top + nr.height/2) : null,
    viewCenterY: Math.round(vr.height/2),
    scrollTop: Math.round(view.scrollTop),
    bg: getComputedStyle(document.querySelector('#lyrBg')).backgroundImage.slice(0,30),
    opacities: [...document.querySelectorAll('.lyr-line')].slice(0,6).map(e => e.style.opacity),
    dirs: [...document.querySelectorAll('.lyr-line')].slice(0,4).map(e => getComputedStyle(e).direction + '/' + getComputedStyle(e).textAlign),
  };
});
await page.screenshot({ path: '/tmp/s_lyrpage.png' });
console.log(JSON.stringify({ info, errs }, null, 1));
await browser.close();
