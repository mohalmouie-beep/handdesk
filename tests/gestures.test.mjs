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
  const p = [0, 0.3, 0.6, 0.8, 0.95, 1, 1, 0.8, 0.7, 0.75, 0.5, 0.2, 0];
  const { events } = run(p.map(k => [makeHand({ pinch: k })]));
  const types = events.map(e => e.type);
  assert.deepEqual(types, ['down', 'up'], types.join());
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

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
