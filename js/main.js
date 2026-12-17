// Wiring: camera hands → gesture engine → desktop pointers; mouse as a fallback "hand"; inspector HUD.
import { GestureEngine, DEFAULTS } from './gestures.js';
import { HandSource, drawCameraView } from './hands.js';
import { Desktop } from './desktop.js';
import { makeHand } from './synth.js';

const COLORS = ['#4fd1ff', '#ffb347', '#b88bff', '#7dff9a'];
const $ = id => document.getElementById(id);

const SETTINGS = [
  { key: 'margin', label: 'Reach (camera border ignored)', min: 0, max: 0.3, step: 0.01, value: DEFAULTS.margin, help: 'Higher = small hand moves cover the whole screen' },
  { key: 'pinchOn', label: 'Pinch: closes below', min: 0.1, max: 0.6, step: 0.01, value: DEFAULTS.pinchOn, help: 'Thumb–index gap, in palm lengths' },
  { key: 'pinchOff', label: 'Pinch: ends only when open above', min: 0.3, max: 1, step: 0.01, value: DEFAULTS.pinchOff, help: 'Higher = a held pinch is harder to drop by accident' },
  { key: 'minFacing', label: 'Ignore hands turned side-on (facing below)', min: 0, max: 0.9, step: 0.05, value: DEFAULTS.minFacing, help: '1 = palm square to the camera, 0 = edge-on' },
  { key: 'smoothing', label: 'Steadiness (filter cutoff)', min: 0.1, max: 3, step: 0.1, value: DEFAULTS.smoothing, help: 'Lower = steadier but more lag' },
  { key: 'deadzone', label: 'Ignore tremor below (px)', min: 0, max: 8, step: 0.5, value: DEFAULTS.deadzone, help: 'Tiny movements under this do not move the cursor' },
  { key: 'holdShape', label: 'Hold cursor when fingers move faster than', min: 0.5, max: 8, step: 0.1, value: DEFAULTS.holdShape, help: 'Lower = holds more readily while you pinch or make a fist' },
  { key: 'holdBreak', label: 'Hand movement that ends the hold (px)', min: 10, max: 150, step: 5, value: DEFAULTS.holdBreak, help: 'Higher = steadier gestures, but drags start later' },
];
try { const saved = JSON.parse(localStorage.getItem('handdesk-settings-v3') || '{}'); for (const s of SETTINGS) if (saved[s.key] != null) s.value = saved[s.key]; } catch {}

const engine = new GestureEngine(Object.fromEntries(SETTINGS.map(s => [s.key, s.value])));
const video = $('video'), source = new HandSource(video);
const logEl = $('log');
function log(msg) {
  const li = document.createElement('li'); li.textContent = `${(performance.now() / 1000).toFixed(1)}s  ${msg}`;
  logEl.prepend(li); while (logEl.children.length > 40) logEl.lastChild.remove();
}

const desktop = new Desktop($('desktop'), {
  settings: SETTINGS, onLog: log,
  onAction(name, s) {
    if (name === 'camera') { if (source.running) desktop.openCamera(); else startCamera(); }
    else if (name === 'camera-stop') stopCamera();
    else if (name === 'hud') $('hud').classList.toggle('open');
    else if (name === 'setting') { engine.set({ [s.key]: s.value }); localStorage.setItem('handdesk-settings-v3', JSON.stringify(Object.fromEntries(SETTINGS.map(z => [z.key, z.value])))); }
  },
});

// ---------- cursors ----------
const cursorEls = new Map();
function drawCursors(cursors) {
  const seen = new Set();
  for (const c of cursors) {
    seen.add(c.id);
    let el = cursorEls.get(c.id);
    if (!el) { el = document.createElement('div'); el.className = 'cursor'; el.innerHTML = '<i></i><b></b>'; $('cursors').append(el); cursorEls.set(c.id, el); }
    const color = c.id === 'mouse' ? '#fff' : COLORS[(c.id - 1) % COLORS.length];
    el.style.setProperty('--c', color);
    el.style.transform = `translate(${c.x}px, ${c.y}px)`;
    el.style.setProperty('--p', c.down ? 1 : (c.pinch || 0));
    el.className = `cursor pose-${c.pose || 'other'}${c.held ? ' held' : ''}${c.down ? ' down' : ''}${c.visible === false ? ' lost' : ''}${c.id === 'mouse' || c.id === 'pin' ? ' mouse' : ''}`;
    el.querySelector('b').textContent = c.id === 'pin' ? 'pinned' : c.id === 'mouse' ? '' : ({ pinch: '✊ grab', palm: '🖐', fist: '✊', point: '☝', victory: '✌', other: '' }[c.pose] || '');
  }
  for (const [id, el] of cursorEls) if (!seen.has(id)) { el.remove(); cursorEls.delete(id); }
}

// ---------- hands loop ----------
let handCursors = [], lastHands = null, simHands = null, fps = 0, lastFrameT = 0;
function handle(hands, t) {
  lastHands = hands;
  const { cursors, events } = engine.update(hands, t);
  for (const e of events) if (e.type === 'down') desktop.pointerDown(e.id, e.x, e.y, t);
  for (const c of cursors) if (c.down) desktop.pointerMove(c.id, c.x, c.y, t);
  for (const e of events) {
    if (e.type === 'up') desktop.pointerUp(e.id, e.x, e.y, t, e.v);
    else if (e.type !== 'down') { desktop.gesture(e); if (e.type !== 'scroll') log(`hand ${e.id}: ${e.type}${e.dir ? ' ' + e.dir : ''}`); }
  }
  handCursors = cursors;
}
function frame(now) {
  engine.setSize(innerWidth, innerHeight);
  // Without camera or simulator, report "no hands" so held grabs and poses expire.
  const hands = simHands ? simHands() : source.running ? source.detect(now) : engine.tracks.length ? [] : null;
  if (hands) { handle(hands, now); fps = fps * 0.9 + 0.1 * (1000 / Math.max(1, now - lastFrameT)); lastFrameT = now; }
  const all = [...handCursors, ...extraCursors()];
  drawCursors(all);
  desktop.updateHover(all);
  if ($('hud').classList.contains('open')) {
    $('hands').innerHTML = handCursors.length ? handCursors.map(c => `<div style="color:${COLORS[(c.id - 1) % 4]}">hand ${c.id} · ${c.pose}${c.down ? ' (held)' : ''} <span class="bar"><span style="width:${(c.pinch * 100) | 0}%"></span></span></div>`).join('') : '<div class="dim">no hands seen</div>';
    $('fps').textContent = source.running ? `${fps.toFixed(0)} fps` : simHands ? 'simulated' : 'camera off';
  }
  drawCamera();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Camera window: draw what the tracker sees.
function drawCamera() {
  const w = desktop.wins.find(x => x.fileId === 'camera');
  if (!w || w.min || w.ws !== desktop.ws) return;
  const c = w.el.querySelector('canvas'), dpr = Math.min(2, devicePixelRatio || 1);
  const cw = Math.round(c.clientWidth * dpr), ch = Math.round(c.clientHeight * dpr);
  if (!cw || !ch) return;
  if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
  drawCameraView(c, video, source.running ? lastHands : [], handCursors, { margin: engine.opts.margin, colors: COLORS });
}

// ---------- camera on/off, with a progress panel ----------
const fmtMB = n => (n / 1e6).toFixed(1);
const dlState = {};
function onStep(id, state, detail) {
  const li = document.querySelector(`[data-step="${id}"]`); if (!li) return;
  li.className = state;
  if (typeof detail === 'string') li.querySelector('.detail').textContent = detail;
  else if (detail) {
    const k = detail.total ? Math.min(1, detail.loaded / detail.total) : 0;
    li.querySelector('.bar span').style.width = (k * 100).toFixed(1) + '%';
    li.querySelector('.size').textContent = detail.saved ? 'saved on this device' : state === 'done' ? `${fmtMB(detail.loaded)} MB` : `${fmtMB(detail.loaded)} / ${fmtMB(detail.total)} MB · ${Math.round(k * 100)}%`;
    dlState[id] = { ...detail, state };
  }
  showPreload(id, state, detail);
}
// One line on the start card: the download happens as soon as the site opens.
function showPreload(id, state, detail) {
  const el = $('preload'), e = dlState.engine, m = dlState.model;
  el.className = 'preload';
  if (state === 'error' && id !== 'camera') { el.textContent = 'Hand tracking could not load: ' + detail; el.classList.add('err'); return; }
  if (id === 'tracker' && state === 'done') {
    const saved = e?.saved && m?.saved;
    el.textContent = saved ? '✓ Hand tracking ready, loaded from this device (no download)' : '✓ Hand tracking ready. Saved on this device: next time, no download';
    el.classList.add('ok'); return;
  }
  if (id === 'tracker') { el.textContent = 'Hand tracking: starting the tracker…'; return; }
  if (e && m) {
    const loaded = e.loaded + m.loaded, total = e.total + m.total;
    if (e.state === 'done' && m.state === 'done') el.textContent = 'Hand tracking: files ready, starting…';
    else el.textContent = `Hand tracking: downloading once, ${fmtMB(loaded)} / ${fmtMB(total)} MB (${Math.round(100 * loaded / total)}%)`;
  }
}
// Start loading as soon as the site opens, so the camera starts at once.
if ('serviceWorker' in navigator && location.protocol === 'https:' || location.hostname === 'localhost') navigator.serviceWorker?.register('sw.js').catch(() => {});
navigator.storage?.persist?.().catch(() => {}); // ask the browser not to clear the saved files when space is low
source.load(onStep).catch(() => {});
let starting = false;
async function startCamera() {
  if (starting || source.running) return;
  starting = true;
  $('start').classList.add('hidden'); $('loading').classList.remove('hidden'); $('load-retry').classList.add('hidden');
  document.querySelectorAll('[data-step]').forEach(li => { if (!li.classList.contains('done') || li.dataset.step === 'camera' || li.dataset.step === 'tracker') li.className = ''; });
  try {
    await source.start(onStep);
    $('loading').classList.add('hidden');
    desktop.openCamera();
    desktop.toast('Camera on: raise a hand');
    log(`tracker ready (${source.delegate})`);
  } catch (e) {
    $('load-retry').classList.remove('hidden');
    log('camera failed: ' + e.message);
  }
  starting = false; setCamUI();
}
function stopCamera() {
  source.stop(); handCursors.forEach(c => c.down && desktop.pointerUp(c.id)); handCursors = []; engine.tracks = []; lastHands = null;
  desktop.closeFile('camera'); setCamUI();
}
function setCamUI() {
  $('cam-btn').textContent = source.running ? '📷 Camera view' : '📷 Start camera';
  $('cam-stop').classList.toggle('hidden', !source.running);
}
$('start-cam').onclick = startCamera;
$('start-mouse').onclick = () => $('start').classList.add('hidden');
$('load-retry').onclick = startCamera;
$('load-cancel').onclick = () => $('loading').classList.add('hidden');

// ---------- mouse fallback: the mouse is one more "hand" ----------
let mouse = null, pin = null;
function extraCursors() { return [mouse, pin].filter(Boolean); }
const desk = $('desktop');
desk.addEventListener('pointerdown', e => {
  if (e.button !== 0) return; e.preventDefault();
  if (e.shiftKey) { // Shift+click pins a second "hand" (pinched) there; Shift+click again lifts it
    if (pin) { desktop.pointerUp('pin'); pin = null; }
    else { pin = { id: 'pin', x: e.clientX, y: e.clientY, down: true, pose: 'pinch' }; desktop.pointerDown('pin', e.clientX, e.clientY); }
    return;
  }
  mouse = { id: 'mouse', x: e.clientX, y: e.clientY, down: true, pose: 'pinch' };
  desk.setPointerCapture(e.pointerId); desktop.pointerDown('mouse', e.clientX, e.clientY);
});
desk.addEventListener('pointermove', e => {
  mouse = { id: 'mouse', x: e.clientX, y: e.clientY, down: !!(mouse && mouse.down), pose: mouse?.down ? 'pinch' : 'point' };
  if (mouse.down) desktop.pointerMove('mouse', e.clientX, e.clientY);
});
desk.addEventListener('pointerup', e => { if (mouse?.down) { mouse.down = false; desktop.pointerUp('mouse', e.clientX, e.clientY); } });
desk.addEventListener('pointerleave', () => { if (mouse && !mouse.down) mouse = null; });
addEventListener('keydown', e => {
  if (e.key === 'ArrowLeft') desktop.gesture({ type: 'swipe', dir: 'right' });
  if (e.key === 'ArrowRight') desktop.gesture({ type: 'swipe', dir: 'left' });
  if (e.key === 'f' || e.key === 'F') desktop.gesture({ type: 'fist' });
  if (e.key === 'Escape' && pin) { desktop.pointerUp('pin'); pin = null; }
});
desk.addEventListener('wheel', e => {
  const w = desktop.winOf(document.elementFromPoint(e.clientX, e.clientY)); if (!w || e.target.closest('.body') && !e.ctrlKey && w.kind === 'text') return;
  e.preventDefault(); const k = Math.exp(-e.deltaY * 0.0015), cx = w.x + w.w / 2, cy = w.y + w.h / 2;
  w.w = Math.max(220, w.w * k); w.h = Math.max(140, w.h * k); w.x = cx - w.w / 2; w.y = cy - w.h / 2; desktop.applyWin(w);
}, { passive: false });

// ---------- simulator hook (tests, and for trying gesture ideas from the console) ----------
// handdesk.sim([{ x: .3, y: .5, pinch: 1 }, { x: .7, y: .5, pose: 'palm' }])  → synthetic hands until sim(null)
window.handdesk = {
  desktop, engine,
  // specs: array of hand specs, or a function (ms since start) → array, for moving hands.
  sim(specs) {
    if (!specs) { simHands = null; return; }
    const toHands = list => list.map(s => makeHand({ ...s, margin: engine.opts.margin }));
    if (typeof specs === 'function') { const t0 = performance.now(); simHands = () => toHands(specs(performance.now() - t0)); }
    else { const hands = toHands(specs); simHands = () => hands; }
  },
};
