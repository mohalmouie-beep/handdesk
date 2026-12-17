// Checks the gesture engine on synthetic hands. Run: node tests/gestures.test.mjs
import assert from 'node:assert/strict';
import { GestureEngine, handShape, poseOf } from '../js/gestures.js';
import { makeHand } from '../js/synth.js';

let failures = 0;
const test = (name, fn) => { try { fn(); console.log('ok  ', name); } catch (e) { failures++; console.log('FAIL', name, '\n    ', e.message); } };

// Run a sequence of frames: frames = [[hand, hand?], ...] at 30 fps. Returns all events and the last cursors.
function run(frames, opts) {
  const g = new GestureEngine(opts); g.setSize(1000, 600);
  const events = []; let cursors = [];
  frames.forEach((hands, i) => { const r = g.update(hands, i * 33); events.push(...r.events.map(e => ({ ...e, frame: i }))); cursors = r.cursors; });
  return { events, cursors };
}
const repeat = (n, f) => Array.from({ length: n }, (_, i) => f(i));

test('poses are recognised', () => {
  for (const pose of ['palm', 'fist', 'point', 'victory']) assert.equal(poseOf(handShape(makeHand({ pose })), false), pose);
});

test('pinch distance: open ≈ 1 palm, closed ≈ 0', () => {
  assert.ok(handShape(makeHand({ pinch: 0 })).pinchDist > 0.8);
  assert.ok(handShape(makeHand({ pinch: 1 })).pinchDist < 0.1);
});

test('cursor lands where the hand points (mirrored mapping)', () => {
  const { cursors } = run(repeat(10, () => [makeHand({ x: 0.25, y: 0.7 })]));
  assert.ok(Math.abs(cursors[0].x - 250) < 2 && Math.abs(cursors[0].y - 420) < 2, JSON.stringify(cursors[0]));
});

test('pinch → down, release → up, with hysteresis', () => {
  const p = [0, 0.3, 0.6, 0.8, 0.95, 1, 1, 0.8, 0.7, 0.75, 0.5, 0.2, 0, 0, 0];
  const { events } = run(p.map(k => [makeHand({ pinch: k })]));
  const types = events.map(e => e.type);
  assert.deepEqual(types, ['down', 'up'], types.join());
});

test('a loosening grip is still a pinch: only a clearly open hand ends it', () => {
  // grip relaxes to a gap of ~0.6 palm lengths (half open) for a while, and one noisy fully-open frame
  const p = [0, 0, 1, 1, 1, ...Array(12).fill(0.45), 1, 0, 1, 1, ...Array(5).fill(0.5)];
  const { events } = run(p.map(k => [makeHand({ pose: 'point', pinch: k })]));
  assert.deepEqual(events.map(e => e.type), ['down']);
  const { events: e2 } = run([...p, 0, 0, 0].map(k => [makeHand({ pose: 'point', pinch: k })]));
  assert.deepEqual(e2.map(e => e.type), ['down', 'up']);
});

test('poses are sticky: a few odd frames do not change a held fist', () => {
  const frames = [...repeat(20, () => 'fist'), 'palm', 'palm', 'palm', 'fist', 'palm', 'palm', ...repeat(5, () => 'fist')];
  const g = new GestureEngine(); g.setSize(1000, 600); const poses = [];
  frames.forEach((pose, i) => poses.push(g.update([makeHand({ pose })], i * 33).cursors[0].pose));
  assert.ok(poses.slice(10).every(p => p === 'fist'), poses.join());
});

test('side-on hands are ignored; a hand turned 30° still counts', () => {
  assert.equal(run(repeat(10, () => [makeHand({ turn: 1.35 })])).cursors.length, 0);   // ~77°: edge-on
  assert.equal(run(repeat(10, () => [makeHand({ turn: 0.52 })])).cursors.length, 1);   // 30°
});

test('a pinching hand may twist (60°) without dropping; turning fully side-on drops it', () => {
  const twist = run([...repeat(5, () => [makeHand({ pinch: 1, pose: 'point' })]), ...repeat(10, () => [makeHand({ pinch: 1, pose: 'point', turn: 1.05 })])]);
  assert.deepEqual(twist.events.map(e => e.type), ['down']);
  const side = run([...repeat(5, () => [makeHand({ pinch: 1, pose: 'point' })]), ...repeat(15, () => [makeHand({ pinch: 1, pose: 'point', turn: 1.45 })])]);
  assert.deepEqual(side.events.map(e => e.type), ['down', 'up']);
});

test('a fist is not a pinch, and holding it fires one fist event', () => {
  const { events } = run(repeat(40, () => [makeHand({ pose: 'fist' })]));
  assert.deepEqual(events.map(e => e.type), ['fist']);
});

test('fast open-palm flick to the left → swipe left', () => {
  const { events } = run(repeat(14, i => [makeHand({ x: 0.8 - i * 0.05, y: 0.5 })]));
  assert.deepEqual(events.filter(e => e.type === 'swipe').map(e => e.dir), ['left']);
});

test('slow palm movement is not a swipe', () => {
  const { events } = run(repeat(60, i => [makeHand({ x: 0.8 - i * 0.008, y: 0.5 })]));
  assert.equal(events.filter(e => e.type === 'swipe').length, 0);
});

test('two hands get two stable ids, each pinch is its own pointer', () => {
  const frames = repeat(20, i => [makeHand({ x: 0.3 - i * 0.005, pinch: i > 5 ? 1 : 0 }), makeHand({ x: 0.7 + i * 0.005, pinch: i > 8 ? 1 : 0 })]);
  const { events, cursors } = run(frames);
  assert.equal(cursors.length, 2);
  const downs = events.filter(e => e.type === 'down');
  assert.equal(downs.length, 2); assert.notEqual(downs[0].id, downs[1].id);
  assert.ok(cursors.find(c => c.id === downs[1].id).x > 600, 'second hand stayed on the right');
});

test('hand lost briefly keeps the grab; lost for long releases it', () => {
  const frames = [...repeat(5, () => [makeHand({ pinch: 1 })]), [], [], ...repeat(3, () => [makeHand({ pinch: 1 })]), ...repeat(12, () => [])];
  const { events } = run(frames);
  assert.deepEqual(events.map(e => e.type), ['down', 'up']);
  assert.ok(events[1].lost && events[1].frame > 10);
});

test('victory sign moved down → scroll events', () => {
  const { events } = run(repeat(20, i => [makeHand({ pose: 'victory', y: 0.3 + i * 0.01 })]));
  const s = events.filter(e => e.type === 'scroll');
  assert.ok(s.length > 5 && s.every(e => e.dy > 0));
});

// The problem that motivated the gesture hold: closing the hand drags the whole hand (and the cursor) down.
const drift = (frames, k) => 0.07 * Math.min(1, k); // palm sinks 7% of the screen (≈ 42 px) while closing
test('closing into a fist while the palm sinks: cursor holds its place', () => {
  const seq = [...repeat(15, () => ({ close: 0, d: 0 })), ...repeat(6, i => ({ close: (i + 1) / 6, d: drift(6, (i + 1) / 6) })), ...repeat(20, () => ({ close: 1, d: 0.07 }))];
  const g = new GestureEngine(); g.setSize(1000, 600);
  let y0, maxDev = 0;
  seq.forEach((s, i) => { const c = g.update([makeHand({ y: 0.5 + s.d, close: s.close })], i * 33).cursors[0]; if (i === 14) y0 = c.y; if (i > 14) maxDev = Math.max(maxDev, Math.abs(c.y - y0)); });
  assert.ok(maxDev < 8, `cursor moved ${maxDev.toFixed(1)} px (palm sank 42 px)`);
});

test('pinching while the hand dips: the grab happens where the cursor was', () => {
  const g = new GestureEngine(); g.setSize(1000, 600);
  let y0, down;
  repeat(15, () => 0).forEach((_, i) => { y0 = g.update([makeHand({ pose: 'point', y: 0.5 })], i * 33).cursors[0].y; });
  repeat(5, i => i).forEach(i => { const r = g.update([makeHand({ pose: 'point', y: 0.5 + 0.012 * (i + 1), pinch: (i + 1) / 5 })], (15 + i) * 33); down ??= r.events.find(e => e.type === 'down'); });
  assert.ok(down && Math.abs(down.y - y0) < 6, `down at ${down?.y.toFixed(1)} vs ${y0.toFixed(1)}`);
});

test('pinch then move the hand 300 px: cursor follows (drag still works)', () => {
  const g = new GestureEngine(); g.setSize(1000, 600);
  let c;
  const frames = [...repeat(15, () => ({ x: 0.3, p: 0 })), ...repeat(4, () => ({ x: 0.3, p: 1 })), ...repeat(20, i => ({ x: 0.3 + 0.3 * (i + 1) / 20, p: 1 })), ...repeat(25, () => ({ x: 0.6, p: 1 }))];
  frames.forEach((f, i) => { c = g.update([makeHand({ pose: 'point', x: f.x, pinch: f.p })], i * 33).cursors[0]; });
  assert.ok(c.down && Math.abs(c.x - 600) < 30, `cursor at ${c.x.toFixed(1)}, hand at 600`);
});

test('a still hand with camera noise: cursor stays steady', () => {
  const g = new GestureEngine(); g.setSize(1280, 720);
  const xs = [];
  repeat(120, i => i).forEach(i => { const c = g.update([makeHand({ jitter: 0.003 })], i * 33).cursors[0]; if (i > 30) xs.push(c.x); });
  const range = Math.max(...xs) - Math.min(...xs);
  assert.ok(range < 4, `wobble ${range.toFixed(1)} px`);
});

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
