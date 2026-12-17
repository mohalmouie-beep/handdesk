// Drives the real page in headless Chromium with synthetic hands (window.handdesk.sim).
// Run: python3 -m http.server 8123 &  node tests/e2e.mjs [http://localhost:8123/] [--shots]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright'); // local install, or global with NODE_PATH
import assert from 'node:assert/strict';

const url = process.argv.find(a => a.startsWith('http')) || 'http://localhost:8123/';
const shots = process.argv.includes('--shots');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: shots ? 2 : 1 });
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => m.type() === 'error' && errors.push(m.text()));
await page.goto(url);
await page.click('#start-mouse');
const wait = ms => page.waitForTimeout(ms);
const W = 1280, H = 800;
let failures = 0;
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { failures++; console.log('FAIL', name, '\n    ', e.message); if (process.env.DEBUG) console.log((await page.evaluate(() => [...document.querySelectorAll('#log li')].slice(0, 12).map(l => l.textContent).reverse())).join('\n')); } };

// Hold hands (screen px) for a while. hands: [{x,y,pinch,pose}]
const hold = async (hands, ms = 150) => { await page.evaluate(h => window.handdesk.sim(h), hands.map(h => ({ pose: 'point', ...h, x: h.x / W, y: h.y / H }))); await wait(ms); };
// (pose 'point' by default: an open palm jumping between spots would count as a swipe)
// Move hands along a path over `ms`, path: t∈[0,1] → hands (screen px). Passed as source text.
const move = async (pathSrc, ms) => {
  await page.evaluate(([src, ms, W, H]) => { const f = eval(src); window.handdesk.sim(t => f(Math.min(1, t / ms)).map(h => ({ pose: 'point', ...h, x: h.x / W, y: h.y / H }))); }, [pathSrc, ms, W, H]);
  await wait(ms + 120);
};
const off = async () => { await page.evaluate(() => window.handdesk.sim(null)); await wait(350); };
const center = sel => page.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel);
const tap = async (p, idle = 160) => { await hold([{ ...p, pinch: 0 }], 200); await hold([{ ...p, pinch: 1 }], 120); await hold([{ ...p, pinch: 0 }], idle); };
const winState = id => page.evaluate(id => { const w = window.handdesk.desktop.wins.find(w => w.fileId === id); return w && { x: w.x, y: w.y, w: w.w, h: w.h, rot: w.rot, min: w.min, ws: w.ws }; }, id);

await step('two quick pinches on Notes.txt open it', async () => {
  const p = await center('#icons [data-file="notes"]');
  await tap(p, 120); await tap(p, 300);
  assert.ok(await winState('notes'), 'notes window open');
});

await step('pinch-drag the window by its title bar', async () => {
  const before = await winState('notes');
  const t = await center('.win.kind-text .titlebar .title');
  await hold([{ ...t, pinch: 0 }], 200); await hold([{ ...t, pinch: 1 }], 150);
  await move(`t => [{ x: ${t.x} + 300 * t, y: ${t.y} + 120 * t, pinch: 1 }]`, 600);
  await hold([{ x: t.x + 300, y: t.y + 120, pinch: 0 }], 200);
  const after = await winState('notes');
  assert.ok(Math.abs(after.x - before.x - 300) < 25 && Math.abs(after.y - before.y - 120) < 25, JSON.stringify({ before, after }));
  await off();
});

await step('two hands pinching one window scale it', async () => {
  const b = await winState('notes');
  const L = { x: b.x + 60, y: b.y + 150 }, R = { x: b.x + b.w - 60, y: b.y + 150 };
  await hold([{ ...L, pinch: 0 }, { ...R, pinch: 0 }], 250);
  await hold([{ ...L, pinch: 1 }, { ...R, pinch: 0 }], 150);
  await hold([{ ...L, pinch: 1 }, { ...R, pinch: 1 }], 150);
  await move(`t => [{ x: ${L.x} - 80 * t, y: ${L.y}, pinch: 1 }, { x: ${R.x} + 80 * t, y: ${R.y}, pinch: 1 }]`, 600);
  await hold([{ x: L.x - 80, y: L.y, pinch: 0 }, { x: R.x + 80, y: R.y, pinch: 0 }], 200);
  const a = await winState('notes');
  assert.ok(Math.abs(a.w / b.w - (b.w + 160) / (b.w)) < 0.12, `scale ${(a.w / b.w).toFixed(2)} expected ≈ ${((b.w + 160) / b.w).toFixed(2)}`);
  if (shots) await page.screenshot({ path: 'shot-scale.png' });
  await off();
});

await step('two hands twist a picture to rotate it', async () => {
  const p = await center('#icons [data-file="peaks"]');
  await tap(p, 120); await tap(p, 300);
  const b = await winState('peaks');
  const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 + 20 }, r = 110;
  await hold([{ x: c.x - r, y: c.y, pinch: 0 }, { x: c.x + r, y: c.y, pinch: 0 }], 250);
  await hold([{ x: c.x - r, y: c.y, pinch: 1 }, { x: c.x + r, y: c.y, pinch: 0 }], 150);
  await hold([{ x: c.x - r, y: c.y, pinch: 1 }, { x: c.x + r, y: c.y, pinch: 1 }], 150);
  await move(`t => { const a = 0.5 * t; return [{ x: ${c.x} - ${r} * 1.3 * Math.cos(a), y: ${c.y} - ${r} * 1.3 * Math.sin(a), pinch: 1 }, { x: ${c.x} + ${r} * 1.3 * Math.cos(a), y: ${c.y} + ${r} * 1.3 * Math.sin(a), pinch: 1 }]; }`, 700);
  if (shots) await page.screenshot({ path: 'shot-rotate.png' });
  await hold([{ x: c.x, y: c.y, pinch: 0 }, { x: c.x + 2 * r, y: c.y, pinch: 0 }], 200);
  const a = await winState('peaks');
  assert.ok(Math.abs(a.rot - 0.5) < 0.1 && a.w / b.w > 1.2, JSON.stringify(a));
  await off();
});

await step('drag Sunset.jpg onto the Trash', async () => {
  const s = await center('#icons [data-file="sunset"]'), tr = await center('#icons [data-file="trash"]');
  await hold([{ ...s, pinch: 0 }], 200); await hold([{ ...s, pinch: 1 }], 150);
  await move(`t => [{ x: ${s.x} + (${tr.x} - ${s.x}) * t, y: ${s.y} + (${tr.y} - ${s.y}) * t, pinch: 1 }]`, 700);
  if (shots) await page.screenshot({ path: 'shot-drop.png' });
  await hold([{ ...tr, pinch: 0 }], 200);
  const parent = await page.evaluate(() => window.handdesk.desktop.files.find(f => f.id === 'sunset')?.parent);
  assert.equal(parent, 'trash');
  await off();
});

await step('drag Notes.txt into the Projects folder', async () => {
  const s = await center('#icons [data-file="notes"]'), d = await center('#icons [data-file="projects"]');
  await hold([{ ...s, pinch: 0 }], 200); await hold([{ ...s, pinch: 1 }], 150);
  await move(`t => [{ x: ${s.x} + (${d.x} - ${s.x}) * t, y: ${s.y} + (${d.y} - ${s.y}) * t, pinch: 1 }]`, 600);
  await hold([{ ...d, pinch: 0 }], 200);
  assert.equal(await page.evaluate(() => window.handdesk.desktop.files.find(f => f.id === 'notes').parent), 'projects');
  await off();
});

await step('throw the Notes window off screen closes it', async () => {
  const t = await center('.win.kind-text .titlebar .title');
  await hold([{ ...t, pinch: 0 }], 200); await hold([{ ...t, pinch: 1 }], 150);
  await move(`t => [{ x: ${t.x} + 60 * t, y: ${t.y}, pinch: 1 }]`, 300);           // grab, small move
  await move(`t => [{ x: ${t.x} + 60 + 600 * t, y: ${t.y} + 40 * t, pinch: t < 0.75 ? 1 : 0 }]`, 220); // fast flick right, letting go mid-flick
  await off(); await wait(600);
  assert.equal(await winState('notes'), undefined, 'notes window closed');
  await off();
});

await step('open palm flick left → desktop 2; fist → show desktop', async () => {
  await move(`t => [{ x: 1000 - 700 * t, y: 400, pose: 'palm' }]`, 300);
  assert.equal(await page.evaluate(() => window.handdesk.desktop.ws), 1);
  await wait(700); // swipe cooldown
  await move(`t => [{ x: 300 + 700 * t, y: 400, pose: 'palm' }]`, 300);
  assert.equal(await page.evaluate(() => window.handdesk.desktop.ws), 0);
  await off();
  await hold([{ x: 640, y: 400, pose: 'fist' }], 1100);
  assert.equal((await winState('peaks')).min, true);
  await off();
  await hold([{ x: 640, y: 400, pose: 'fist' }], 1100);
  assert.equal((await winState('peaks')).min, false);
  await off();
});

await step('tap the close button of a window', async () => {
  const x = await center('.win.kind-image .ctl .x');
  await tap(x, 300);
  assert.equal(await winState('peaks'), undefined);
});

await step('mouse: double-click opens, wheel scales, Shift-pin + drag scales', async () => {
  await off();
  const p = await center('#icons [data-file="guide"]');
  await page.mouse.click(p.x, p.y); await page.mouse.click(p.x, p.y); await wait(100);
  const b = await winState('guide'); assert.ok(b, 'guide open');
  await page.mouse.move(b.x + 100, b.y + 17); await page.mouse.wheel(0, -300); await wait(100);
  const a = await winState('guide'); assert.ok(a.w > b.w * 1.2, 'wheel scaled');
  const y = a.y + a.h / 2;
  await page.keyboard.down('Shift'); await page.mouse.click(a.x + 40, y); await page.keyboard.up('Shift');
  await page.mouse.move(a.x + a.w - 40, y); await page.mouse.down(); await page.mouse.move(a.x + a.w + 60, y, { steps: 5 }); await page.mouse.up();
  await page.keyboard.down('Shift'); await page.mouse.click(a.x + 40, y); await page.keyboard.up('Shift');
  const c = await winState('guide'); assert.ok(Math.abs(c.w / a.w - (a.w + 20) / (a.w - 80)) < 0.05, `pin-scale ${c.w / a.w}`);
  if (shots) { await page.evaluate(() => document.getElementById('hud').classList.add('open')); await page.screenshot({ path: 'shot-desktop.png' }); }
});

console.log(errors.length ? 'page errors:\n' + errors.join('\n') : 'no page errors');
await browser.close();
process.exit(failures || errors.length ? 1 : 0);
