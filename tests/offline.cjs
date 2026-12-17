// First visit downloads the hand-tracking files once and saves them; the second visit loads them from the device;
// with the network switched off, the site still opens and hand tracking still starts.
// Run: python3 -m http.server 8123 &  node tests/offline.cjs http://localhost:8123/
const { chromium } = require('playwright');
(async () => {
  const url = process.argv[2] || 'http://localhost:8123/';
  const b = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['camera'] });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  let big = 0; page.on('response', r => { if (/\.(task|wasm)$/.test(r.url()) && !r.fromServiceWorker()) big++; });
  const ready = async label => {
    await page.waitForSelector('#preload.ok', { timeout: 90000 });
    console.log(label.padEnd(16), '|', await page.textContent('#preload'), '| big files from the network:', big);
  };
  await page.goto(url); await ready('first visit');
  big = 0; await page.reload(); await ready('second visit');
  const second = big;
  await ctx.setOffline(true);
  big = 0; await page.reload(); await ready('offline');
  await page.click('#start-cam');
  await page.waitForSelector('#loading.hidden', { state: 'attached', timeout: 60000 });
  const cam = await page.evaluate(() => !!document.querySelector('.kind-camera canvas'));
  console.log('camera starts offline:', cam);
  console.log(errs.length ? 'page errors: ' + errs.join('\n') : 'no page errors');
  await b.close();
  process.exit(second === 0 && cam && !errs.length ? 0 : 1);
})();
