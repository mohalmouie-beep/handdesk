// The mock desktop: files, folders, trash, windows, dock, two workspaces.
// Input is "pointers": each tracked hand (or the mouse) is a pointer with down / move / up,
// so every gesture meaning lives here, in one place:
//   pinch + release quickly         → tap (select, press buttons)      two taps → open
//   pinch + move                    → grab and drag (windows, files; drop files on folders / trash)
//   two pinches on one window       → scale (and rotate, for pictures) like stretching a photo
//   release a dragged window fast   → throw it; thrown off screen = closed
//   pinch the corner handle         → resize          pinch a slider → set its value

const TEXT = {
  notes: `Shopping\n- oat milk\n- coffee beans\n- batteries for the webcam light\n\nIdeas\n- grab a window and throw it off screen to close it\n- two hands on a photo: stretch, shrink and twist\n- victory sign (✌) up/down to scroll this note\n\n` + 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(30),
  plan: `Plan\n1. Make a gesture vocabulary\n2. Test it on the mock desktop\n3. Keep what feels natural\n4. Drop what tires the arm\n\n` + 'More notes. '.repeat(60),
};
export const GUIDE = `Gestures (hand in front of the camera, palm facing it)

POINT  the cursor follows the middle of your palm
       (it holds still while you pinch or close your hand)
       hands turned side-on to the camera are ignored
TAP    pinch and release quickly: select, press buttons
       (a pinch ends only when your fingers are clearly open again)
OPEN   tap twice on a file or folder
GRAB   pinch and hold, move, release: move windows and files
DROP   release a file on a folder or the Trash to move it there
SCALE  pinch the same window with both hands, pull apart / together
TWIST  ...on a picture, also turn your hands to rotate it
THROW  release a grabbed window while moving fast; off screen = closed
SCROLL victory sign ✌, move up / down over a window
SWIPE  flick an open palm left / right: switch desktop
FIST   close your hand for a moment: show desktop / bring windows back

Mouse works too: click = tap, drag = grab, wheel = scale,
Shift+click = pin a second "hand" (Shift+click again to lift),
then drag the same window to scale it with "two hands",
←/→ = swipe, F = fist.`;

const ART = {
  sunset: 'radial-gradient(circle at 50% 70%, #ffd27a 0 12%, transparent 13%), linear-gradient(#1d2b64 0%, #c0477c 45%, #f8a45c 70%, #39205a 71%, #1b1033 100%)',
  peaks: 'linear-gradient(135deg, transparent 49%, #e8eef5 50% 54%, transparent 55%) 0 70%/50% 60% no-repeat, linear-gradient(150deg, #3a5a78 0 40%, transparent 41%) 0 100%/100% 55% no-repeat, linear-gradient(210deg, #2c4660 0 40%, transparent 41%) 100% 100%/100% 55% no-repeat, linear-gradient(#8fd3f4, #c9e8f7)',
  waves: 'repeating-radial-gradient(circle at 30% 120%, #0f4c75 0 18px, #3282b8 18px 36px, #bbe1fa 36px 40px)',
  aurora: 'linear-gradient(160deg, transparent 30%, rgba(80,255,170,.55) 45%, transparent 60%), linear-gradient(200deg, transparent 40%, rgba(150,90,255,.5) 55%, transparent 70%), linear-gradient(#020b1a, #0a2340)',
};

const FILES = () => [
  { id: 'guide', name: 'Gestures.md', type: 'text', parent: 'desktop', x: 28, y: 64 },
  { id: 'notes', name: 'Notes.txt', type: 'text', parent: 'desktop', x: 28, y: 164 },
  { id: 'sunset', name: 'Sunset.jpg', type: 'image', parent: 'desktop', x: 28, y: 264 },
  { id: 'peaks', name: 'Peaks.jpg', type: 'image', parent: 'desktop', x: 28, y: 364 },
  { id: 'projects', name: 'Projects', type: 'folder', parent: 'desktop', x: 128, y: 64 },
  { id: 'music', name: 'Music', type: 'folder', parent: 'desktop', x: 128, y: 164 },
  { id: 'plan', name: 'Plan.txt', type: 'text', parent: 'projects' },
  { id: 'waves', name: 'Waves.jpg', type: 'image', parent: 'projects' },
  { id: 'aurora', name: 'Aurora.jpg', type: 'image', parent: 'music' },
  { id: 'trash', name: 'Trash', type: 'trash', parent: 'desktop' },
];
const GLYPH = { text: '📄', image: '🖼️', folder: '📁', trash: '🗑️', settings: '⚙️', camera: '📷' };

const TAP_MS = 450, TAP_MOVE = 28, DOUBLE_MS = 650, THROW_SPEED = 1600;
const $ = (s, r = document) => r.querySelector(s);
const h = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export class Desktop {
  constructor(root, { onAction, onLog, settings } = {}) {
    this.root = root; this.onAction = onAction || (() => {}); this.log = onLog || (() => {});
    this.settings = settings; // [{ key, label, min, max, step, value }]
    this.files = FILES(); this.wins = []; this.z = 10; this.ws = 0; this.ptrs = new Map(); this.lastTap = null; this.selected = null; this.nextWin = 1;
    root.innerHTML = `
      <div id="topbar"><b>✋ HandDesk</b>
        <div class="ws"><span data-act="ws:0">1</span><span data-act="ws:1">2</span></div>
        <div class="tb-right"><span data-act="camera" class="tb-btn" id="cam-btn">📷 Start camera</span><span data-act="camera-stop" class="tb-btn hidden" id="cam-stop">⏹ Stop</span><span data-act="hud" class="tb-btn">🔍 Inspector</span><span data-act="settings" class="tb-btn">⚙️ Tuning</span><span data-act="help" class="tb-btn">❔ Gestures</span><span id="clock"></span></div></div>
      <div id="icons"></div><div id="windows"></div><div id="dock"></div><div id="drag"></div><div id="toast"></div>`;
    this.$icons = $('#icons', root); this.$wins = $('#windows', root); this.$dock = $('#dock', root); this.$drag = $('#drag', root); this.$toast = $('#toast', root);
    this.renderIcons(); this.renderDock(); this.setWs(0, true);
    const tick = () => { const d = new Date(); $('#clock', root).textContent = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); };
    tick(); setInterval(tick, 10000);
    addEventListener('resize', () => this.renderIcons());
  }

  // ---------------- rendering ----------------
  iconEl(f) {
    const e = h('div', 'icon' + (this.selected === f.id ? ' selected' : ''), `<div class="glyph">${GLYPH[f.type]}</div><div class="label">${esc(f.name)}</div>`);
    e.dataset.file = f.id;
    if (f.type === 'folder') e.dataset.drop = f.id;
    if (f.type === 'trash') { e.dataset.drop = 'trash'; if (this.files.some(x => x.parent === 'trash')) e.querySelector('.glyph').textContent = '🗑️'; e.classList.toggle('full', this.files.some(x => x.parent === 'trash')); }
    return e;
  }
  renderIcons() {
    this.$icons.innerHTML = '';
    for (const f of this.files.filter(f => f.parent === 'desktop')) {
      const e = this.iconEl(f);
      if (f.type === 'trash') { f.x = innerWidth - 110; f.y = innerHeight - 190; }
      e.style.left = f.x + 'px'; e.style.top = f.y + 'px';
      this.$icons.append(e);
    }
    for (const w of this.wins) if (w.kind === 'folder' || w.kind === 'trash') this.renderFolder(w);
  }
  renderFolder(w) {
    const body = $('.body', w.el); body.innerHTML = '';
    const items = this.files.filter(f => f.parent === w.fileId);
    for (const f of items) body.append(this.iconEl(f));
    if (!items.length) body.append(h('div', 'empty', w.kind === 'trash' ? 'Trash is empty' : 'Empty folder: drop files here'));
    if (w.kind === 'trash' && items.length) { const b = h('div', 'btn', 'Empty Trash'); b.dataset.act = 'empty-trash'; body.append(b); }
  }
  renderDock() {
    this.$dock.innerHTML = '';
    const mine = this.wins.filter(w => w.ws === this.ws);
    if (!mine.length) this.$dock.append(h('div', 'dock-hint', 'No open windows: pinch twice on a file to open it'));
    for (const w of mine) {
      const e = h('div', 'dock-item' + (w.min ? ' min' : '') + (w.z === this.z ? ' active' : ''), `<span>${GLYPH[w.kind] || '📄'}</span>${esc(w.title)}`);
      e.dataset.act = 'dock:' + w.id; this.$dock.append(e);
    }
  }

  // ---------------- windows ----------------
  open(fileId) {
    const f = this.files.find(x => x.id === fileId); if (!f) return;
    const existing = this.wins.find(w => w.fileId === fileId);
    if (existing) { if (existing.ws !== this.ws) this.setWs(existing.ws); existing.min = false; this.focus(existing); this.applyWin(existing); this.renderDock(); return existing; }
    const kind = f.type === 'text' ? 'text' : f.type;
    const n = this.wins.length;
    const size = { text: [460, 360], image: [420, 300], folder: [440, 300], trash: [400, 280], settings: [420, 330], camera: [520, 328] }[kind];
    const w = { id: 'w' + this.nextWin++, fileId, kind, title: f.name, x: 240 + (n % 6) * 36, y: 70 + (n % 6) * 30, w: size[0], h: size[1], rot: 0, ws: this.ws, min: false };
    const el = h('div', 'win kind-' + kind);
    el.dataset.win = w.id;
    el.innerHTML = `<div class="titlebar"><span class="title">${GLYPH[kind]} ${esc(f.name)}</span><div class="ctl"><span data-act="min:${w.id}">–</span><span data-act="max:${w.id}">▢</span><span data-act="close:${w.id}" class="x">✕</span></div></div><div class="body"></div><div class="resize" title="pinch to resize"></div>`;
    const body = $('.body', el);
    if (kind === 'text') body.textContent = fileId === 'guide' ? GUIDE : (TEXT[fileId] || '(empty)');
    if (kind === 'image') { body.style.background = ART[fileId]; body.style.backgroundColor = '#000'; }
    if (kind === 'folder' || kind === 'trash') body.dataset.drop = f.type === 'trash' ? 'trash' : f.id;
    if (kind === 'settings') this.renderSettings(body);
    if (kind === 'camera') { body.innerHTML = '<canvas class="camview"></canvas>'; w.x = innerWidth - w.w - 16; w.y = innerHeight - w.h - 76; }
    w.el = el; this.wins.push(w); this.$wins.append(el);
    if (kind === 'folder' || kind === 'trash') this.renderFolder(w);
    this.focus(w); this.applyWin(w); this.renderDock();
    el.classList.add('opening'); setTimeout(() => el.classList.remove('opening'), 220);
    this.log(`open ${f.name}`);
    return w;
  }
  openSettings() {
    if (!this.files.find(f => f.id === 'settings')) this.files.push({ id: 'settings', name: 'Tuning', type: 'settings', parent: 'none' });
    this.open('settings');
  }
  openCamera() {
    if (!this.files.find(f => f.id === 'camera')) this.files.push({ id: 'camera', name: 'Camera view', type: 'camera', parent: 'none' });
    return this.open('camera');
  }
  closeFile(id) { const w = this.wins.find(x => x.fileId === id); if (w) this.close(w); }
  renderSettings(body) {
    body.innerHTML = '<p class="hint">Pinch a slider and slide. Changes apply instantly.</p>';
    for (const s of this.settings || []) {
      const row = h('div', 'setting', `<div class="lab">${esc(s.label)} <b></b></div><div class="slider" data-slider="${s.key}"><div class="fill"></div><div class="knob"></div></div><div class="sub">${esc(s.help || '')}</div>`);
      body.append(row); this.paintSlider(s, row);
    }
  }
  paintSlider(s, row = $(`[data-slider="${s.key}"]`, this.root)?.parentElement) {
    if (!row) return;
    const k = (s.value - s.min) / (s.max - s.min);
    $('.fill', row).style.width = k * 100 + '%'; $('.knob', row).style.left = k * 100 + '%';
    $('.lab b', row).textContent = (+s.value).toFixed(s.step < 0.1 ? 2 : s.step < 1 ? 1 : 0);
  }
  applyWin(w) {
    const s = w.el.style;
    s.left = w.x + 'px'; s.top = w.y + 'px'; s.width = w.w + 'px'; s.height = w.h + 'px'; s.zIndex = w.z;
    s.transform = w.rot ? `rotate(${w.rot}rad)` : '';
    w.el.classList.toggle('hidden', w.min || w.ws !== this.ws);
  }
  focus(w) {
    w.z = ++this.z; w.el.style.zIndex = w.z;
    for (const o of this.wins) o.el.classList.toggle('focused', o === w);
    this.renderDock();
  }
  close(w, how = 'closed') {
    w.el.classList.add('closing');
    setTimeout(() => w.el.remove(), 250);
    this.wins = this.wins.filter(o => o !== w);
    for (const [id, p] of this.ptrs) if (p.win === w) this.ptrs.set(id, { ...p, mode: 'none' });
    this.renderDock(); this.log(`${how} ${w.title}`);
  }
  minimize(w) { w.min = true; this.applyWin(w); this.renderDock(); }
  toggleMax(w) {
    if (w.prev) { Object.assign(w, w.prev); w.prev = null; }
    else { w.prev = { x: w.x, y: w.y, w: w.w, h: w.h, rot: w.rot }; Object.assign(w, { x: 0, y: 36, w: innerWidth, h: innerHeight - 36 - 64, rot: 0 }); }
    this.applyWin(w);
  }
  setWs(n, silent) {
    n = Math.max(0, Math.min(1, n));
    const dir = n > this.ws ? 'left' : 'right', changed = n !== this.ws;
    this.ws = n;
    this.root.querySelectorAll('.ws span').forEach((e, i) => e.classList.toggle('on', i === n));
    for (const w of this.wins) this.applyWin(w);
    if (changed) { this.$wins.classList.remove('slide-left', 'slide-right'); void this.$wins.offsetWidth; this.$wins.classList.add('slide-' + dir); }
    this.renderDock();
    if (!silent) this.toast(`Desktop ${n + 1}`);
  }
  showDesktop() {
    const mine = this.wins.filter(w => w.ws === this.ws);
    const anyOpen = mine.some(w => !w.min);
    for (const w of mine) { w.min = anyOpen; this.applyWin(w); }
    this.renderDock();
    this.toast(anyOpen ? 'Show desktop' : 'Windows back');
  }
  toast(msg) {
    this.$toast.textContent = msg; this.$toast.classList.remove('show'); void this.$toast.offsetWidth; this.$toast.classList.add('show');
    this.log('⇒ ' + msg);
  }

  // ---------------- files ----------------
  moveFile(id, target, x, y) {
    const f = this.files.find(z => z.id === id);
    if (!f || f.type === 'trash') return false;
    if (target === f.id) return false;
    for (let p = target; p && p !== 'desktop' && p !== 'trash'; p = this.files.find(z => z.id === p)?.parent) if (p === f.id) return false; // no folder into itself
    const from = f.parent; f.parent = target;
    if (target === 'desktop') { f.x = Math.max(0, x - 40); f.y = Math.max(40, y - 36); }
    else if (from === 'desktop') { f.x0 = f.x; f.y0 = f.y; }
    if (target === 'trash') { this.wins.filter(w => w.fileId === f.id).forEach(w => this.close(w)); this.toast(`${f.name} → Trash`); }
    else if (target !== 'desktop') this.toast(`${f.name} → ${this.files.find(z => z.id === target).name}`);
    this.renderIcons(); return true;
  }
  emptyTrash() { const n = this.files.filter(f => f.parent === 'trash').length; this.files = this.files.filter(f => f.parent !== 'trash'); this.renderIcons(); this.toast(`Deleted ${n} item${n === 1 ? '' : 's'}`); }

  // ---------------- actions (tap on [data-act]) ----------------
  act(a) {
    const [name, arg] = a.split(':'); const w = this.wins.find(x => x.id === arg);
    if (name === 'close' && w) this.close(w);
    else if (name === 'min' && w) this.minimize(w);
    else if (name === 'max' && w) this.toggleMax(w);
    else if (name === 'dock' && w) { if (w.min || w.z !== this.z) { w.min = false; this.applyWin(w); this.focus(w); } else this.minimize(w); }
    else if (name === 'ws') this.setWs(+arg);
    else if (name === 'empty-trash') this.emptyTrash();
    else if (name === 'help') this.open('guide');
    else if (name === 'settings') this.openSettings();
    else this.onAction(name);
  }

  // ---------------- pointers ----------------
  hit(x, y) { return document.elementFromPoint(x, y) || this.root; }
  winOf(el) { const e = el.closest?.('.win'); return e && this.wins.find(w => w.el === e); }

  pointerDown(id, x, y, t = performance.now()) {
    const el = this.hit(x, y);
    const p = { id, mode: 'none', x0: x, y0: y, t0: t, x, y, hist: [{ t, x, y }], el };
    const act = el.closest('[data-act]'), icon = el.closest('.icon'), slider = el.closest('[data-slider]'), win = this.winOf(el);
    if (win) this.focus(win);
    if (slider) { p.mode = 'slider'; p.slider = slider; this.slide(p, x); }
    else if (act) { p.mode = 'button'; p.act = act.dataset.act; act.classList.add('pressed'); p.actEl = act; }
    else if (icon) { p.mode = 'icon'; p.file = icon.dataset.file; p.iconEl = icon; const r = icon.getBoundingClientRect(); p.off = [x - r.left, y - r.top]; }
    else if (el.closest('.resize') && win) { p.mode = 'resize'; p.win = win; p.start = { w: win.w, h: win.h }; }
    else if (win) {
      const other = [...this.ptrs.entries()].find(([, q]) => q.win === win && (q.mode === 'drag' || q.mode === 'scale'));
      if (other) this.startScale(win, other[0], other[1], id, p);
      else { p.mode = 'drag'; p.win = win; p.off = [x - win.x, y - win.y]; p.moved = false; p.onTitle = !!el.closest('.titlebar'); }
    } else p.mode = 'empty';
    this.ptrs.set(id, p);
    this.refreshCursorTarget(id, p);
  }

  pointerMove(id, x, y, t = performance.now()) {
    const p = this.ptrs.get(id); if (!p) return;
    p.x = x; p.y = y; p.hist.push({ t, x, y }); while (p.hist.length > 2 && t - p.hist[0].t > 120) p.hist.shift();
    const far = Math.hypot(x - p.x0, y - p.y0) > TAP_MOVE;
    if (p.mode === 'slider') this.slide(p, x);
    else if (p.mode === 'drag') {
      const w = p.win;
      if (!p.moved && !far) return;
      if (!p.moved) { p.moved = true; if (w.prev) { w.prev = null; w.w = Math.min(w.w, 640); w.h = Math.min(w.h, 440); p.off = [w.w / 2, 14]; } w.el.classList.add('grabbed'); }
      w.x = x - p.off[0]; w.y = Math.max(36 - 10, y - p.off[1]); this.applyWin(w);
    } else if (p.mode === 'scale') this.updateScale(p.session);
    else if (p.mode === 'resize') { const w = p.win; w.w = Math.max(220, p.start.w + x - p.x0); w.h = Math.max(140, p.start.h + y - p.y0); this.applyWin(w); }
    else if (p.mode === 'icon' && far) this.startIconDrag(p);
    else if (p.mode === 'icondrag') {
      p.ghost.style.left = x - p.off[0] + 'px'; p.ghost.style.top = y - p.off[1] + 'px';
      const tgt = this.dropTarget(x, y, p.file);
      if (tgt.el !== p.dropEl) { p.dropEl?.classList.remove('drop-hover'); tgt.el?.classList.add('drop-hover'); p.dropEl = tgt.el; }
    } else if (p.mode === 'button') p.actEl.classList.toggle('pressed', this.hit(x, y).closest('[data-act]') === p.actEl);
  }

  // vel: the hand's own velocity at release (px/s), if known: hands hold the cursor still while letting go.
  pointerUp(id, x = this.ptrs.get(id)?.x, y = this.ptrs.get(id)?.y, t = performance.now(), vel = null) {
    const p = this.ptrs.get(id); if (!p) return;
    this.ptrs.delete(id);
    const quick = t - p.t0 < TAP_MS && Math.hypot(x - p.x0, y - p.y0) < TAP_MOVE;
    if (p.mode === 'button') { p.actEl.classList.remove('pressed'); if (this.hit(x, y).closest('[data-act]') === p.actEl) this.act(p.act); }
    else if (p.mode === 'icon') { if (quick) this.tapIcon(p.file, t); }
    else if (p.mode === 'icondrag') this.endIconDrag(p, x, y);
    else if (p.mode === 'drag') {
      p.win.el.classList.remove('grabbed');
      if (p.moved) this.maybeThrow(p, vel); else if (quick && p.onTitle) this.tapTitle(p.win, t);
    } else if (p.mode === 'scale') this.endScale(p.session, id);
    else if (p.mode === 'empty' && quick) { this.selected = null; this.renderIcons(); }
    else if (p.mode === 'slider') this.onAction('settings-done');
  }

  cancelAll() { for (const id of [...this.ptrs.keys()]) this.pointerUp(id); }

  refreshCursorTarget(id, p) { this.log(`hand ${id} pinch → ${p.mode}${p.win ? ' ' + p.win.title : p.file ? ' ' + p.file : p.act ? ' ' + p.act : ''}`); }

  tapIcon(file, t) {
    const dbl = this.lastTap && this.lastTap.file === file && t - this.lastTap.t < DOUBLE_MS;
    this.lastTap = dbl ? null : { file, t };
    this.selected = file; this.root.querySelectorAll('.icon').forEach(e => e.classList.toggle('selected', e.dataset.file === file));
    if (dbl) this.open(file);
  }
  tapTitle(w, t) { // two taps on a title bar → maximise / restore
    const key = 'win:' + w.id;
    const dbl = this.lastTap && this.lastTap.file === key && t - this.lastTap.t < DOUBLE_MS;
    this.lastTap = dbl ? null : { file: key, t };
    if (dbl) this.toggleMax(w);
  }

  slide(p, x) {
    const s = this.settings.find(z => z.key === p.slider.dataset.slider), r = p.slider.getBoundingClientRect();
    const k = Math.min(1, Math.max(0, (x - r.left) / r.width));
    s.value = Math.round((s.min + k * (s.max - s.min)) / s.step) * s.step;
    this.paintSlider(s, p.slider.parentElement); this.onAction('setting', s);
  }

  // ----- icon drag & drop -----
  startIconDrag(p) {
    const f = this.files.find(z => z.id === p.file);
    if (!f || f.type === 'trash') { p.mode = 'none'; return; }
    p.mode = 'icondrag';
    p.ghost = this.iconEl(f); p.ghost.classList.add('ghost'); this.$drag.append(p.ghost);
    p.iconEl.classList.add('lifted');
    this.pointerMove(p.id, p.x, p.y);
  }
  dropTarget(x, y, fileId) {
    const el = this.hit(x, y);
    const d = el.closest('[data-drop]');
    if (d && d.dataset.drop !== fileId) return { el: d, id: d.dataset.drop };
    if (!this.winOf(el)) return { el: null, id: 'desktop' };
    return { el: null, id: null }; // over a window that doesn't take files
  }
  endIconDrag(p, x, y) {
    p.ghost.remove(); p.iconEl.classList.remove('lifted'); p.dropEl?.classList.remove('drop-hover');
    const tgt = this.dropTarget(x, y, p.file);
    if (tgt.id) this.moveFile(p.file, tgt.id, x - p.off[0] + 40, y - p.off[1] + 36);
  }

  // ----- two-handed scale / rotate -----
  startScale(win, idA, pa, idB, pb) {
    win.el.classList.add('grabbed', 'scaling');
    const mid = [(pa.x + pb.x) / 2, (pb.y + pa.y) / 2];
    const s = { win, a: idA, b: idB, d0: Math.max(30, Math.hypot(pb.x - pa.x, pb.y - pa.y)), ang0: Math.atan2(pb.y - pa.y, pb.x - pa.x),
      w0: win.w, h0: win.h, rot0: win.rot, c0: [win.x + win.w / 2 - mid[0], win.y + win.h / 2 - mid[1]], rotatable: win.kind === 'image' };
    win.prev = null;
    pa.mode = pb.mode = 'scale'; pa.session = pb.session = s; pb.win = win;
    this.log(`two hands on ${win.title}: scale${s.rotatable ? ' + rotate' : ''}`);
  }
  updateScale(s) {
    const pa = this.ptrs.get(s.a), pb = this.ptrs.get(s.b); if (!pa || !pb) return;
    const w = s.win, d = Math.hypot(pb.x - pa.x, pb.y - pa.y);
    const minK = Math.max(220 / s.w0, 140 / s.h0), maxK = Math.min(2.4 * innerWidth / s.w0, 2.4 * innerHeight / s.h0);
    const k = Math.min(maxK, Math.max(minK, d / s.d0));
    const da = s.rotatable ? Math.atan2(pb.y - pa.y, pb.x - pa.x) - s.ang0 : 0;
    const mid = [(pa.x + pb.x) / 2, (pa.y + pb.y) / 2];
    const c = [Math.cos(da) * s.c0[0] - Math.sin(da) * s.c0[1], Math.sin(da) * s.c0[0] + Math.cos(da) * s.c0[1]];
    w.w = s.w0 * k; w.h = s.h0 * k; w.rot = s.rot0 + da;
    w.x = mid[0] + c[0] * k - w.w / 2; w.y = mid[1] + c[1] * k - w.h / 2;
    this.applyWin(w);
    s.k = k;
  }
  endScale(s, releasedId) {
    const otherId = releasedId === s.a ? s.b : s.a, o = this.ptrs.get(otherId);
    s.win.el.classList.remove('scaling');
    if (s.rotatable) { const q = Math.PI / 2, snap = Math.round(s.win.rot / q) * q; if (Math.abs(s.win.rot - snap) < 0.12) { s.win.rot = snap; this.applyWin(s.win); } }
    this.log(`scaled ${s.win.title} ×${(s.k || 1).toFixed(2)}${s.rotatable ? `, ${Math.round(s.win.rot * 180 / Math.PI)}°` : ''}`);
    if (o) { o.mode = 'drag'; o.win = s.win; o.off = [o.x - s.win.x, o.y - s.win.y]; o.moved = true; o.session = null; }
    else s.win.el.classList.remove('grabbed');
  }

  // ----- throwing -----
  maybeThrow(p, vel) {
    let vx, vy;
    if (vel) ({ x: vx, y: vy } = vel);
    else { const a = p.hist[0], b = p.hist[p.hist.length - 1], dt = (b.t - a.t) / 1000; if (dt <= 0.02) return; vx = (b.x - a.x) / dt; vy = (b.y - a.y) / dt; }
    if (Math.hypot(vx, vy) < THROW_SPEED) return;
    const w = p.win; let last = performance.now();
    w.el.classList.add('flying'); this.log(`throw ${w.title} at ${Math.round(Math.hypot(vx, vy))} px/s`);
    const step = now => {
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      w.x += vx * dt; w.y += vy * dt; const f = Math.pow(0.04, dt); vx *= f; vy *= f;
      this.applyWin(w);
      const visW = Math.min(w.x + w.w, innerWidth) - Math.max(w.x, 0), visH = Math.min(w.y + w.h, innerHeight) - Math.max(w.y, 0);
      const vis = Math.max(0, visW) * Math.max(0, visH) / (w.w * w.h);
      if (vis < 0.35) { w.el.classList.remove('flying'); this.close(w, 'thrown away:'); this.toast(`Thrown away: ${w.title}`); return; }
      if (Math.hypot(vx, vy) < 60 || !this.wins.includes(w)) { w.el.classList.remove('flying'); return; }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // ----- non-pinch gestures -----
  gesture(e) {
    if (e.type === 'swipe') this.setWs(this.ws + (e.dir === 'left' ? 1 : -1));
    else if (e.type === 'fist') this.showDesktop();
    else if (e.type === 'scroll') {
      const el = this.hit(e.x, e.y).closest('.body');
      if (el) el.scrollTop -= e.dy * 2.2;
    }
  }

  // Highlight what each hand would grab.
  updateHover(points) {
    const now = new Set();
    for (const { x, y, down } of points) {
      if (down) continue;
      const el = this.hit(x, y);
      const t = el.closest('[data-act], [data-slider], .icon, .resize') || el.closest('.titlebar');
      if (t) now.add(t);
    }
    for (const e of this.hovered || []) if (!now.has(e)) e.classList.remove('hover');
    for (const e of now) e.classList.add('hover');
    this.hovered = now;
  }
}
