// Starts the camera with Chromium's fake webcam on a slowed network: checks the loading steps and the camera window.
// Run: python3 -m http.server 8123 &  node tests/camera-start.cjs http://localhost:8123/
const { chromium } = require('playwright');
(async () => {
  const url = process.argv[2];
  const b = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, permissions: ['camera'] });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const cdp = await ctx.newCDPSession(page);
  await page.goto(url);
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 20, downloadThroughput: 4e6 / 8 * 8, uploadThroughput: 1e6 }); // ~4 MB/s
  await page.click('#start-cam');
  for (const ms of [1500, 2500]) { await page.waitForTimeout(ms); console.log(await page.evaluate(() => [...document.querySelectorAll('[data-step]')].map(li => `${li.dataset.step}:${li.className}:${li.querySelector('.size')?.textContent || ''}:${li.querySelector('.detail').textContent}`).join(' | '))); }
  await page.screenshot({ path: 'shot-loading.png' });
  await page.waitForSelector('#loading.hidden', { state: 'attached', timeout: 90000 });
  await page.waitForTimeout(1500);
  console.log('steps:', await page.evaluate(() => [...document.querySelectorAll('[data-step]')].map(li => li.dataset.step + '=' + li.className + ' ' + li.querySelector('.detail').textContent).join(' | ')));
  console.log('camera window:', await page.evaluate(() => !!document.querySelector('.kind-camera canvas')), 'running:', await page.evaluate(() => document.getElementById('cam-btn').textContent));
  await page.screenshot({ path: 'shot-camera.png' });
  console.log(errs.length ? 'errors: ' + errs.join('\n') : 'no page errors');
  await b.close();
})();
