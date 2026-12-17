// Gesture engine: turns hand landmarks (MediaPipe Hand Landmarker format) into screen cursors
// and gesture events. Pure: no DOM, no camera. Tested in tests/gestures.test.mjs.
//
// Per hand, each frame:
//   cursor position = midpoint of thumb tip (4) and index tip (8), mirrored, mapped to the screen
//   pinch           = thumb–index distance / palm length, with hysteresis (on below `pinchOn`, off above `pinchOff`)
//   pose            = pinch | palm | fist | point | victory | other (from which fingers are extended)
// Events: down / up (pinch start / end), swipe (fast open-palm flick), fist (fist held), scroll (victory sign moved).

export const DEFAULTS = {
  pinchOn: 0.30,       // thumb–index distance in palm lengths that starts a pinch
  pinchOff: 0.45,      // ...and that ends it (hysteresis stops flicker)
  margin: 0.12,        // part of the camera picture on each side that is outside the screen (smaller = more hand travel)
  smoothing: 1.0,      // One Euro filter min cutoff (Hz): lower = smoother but laggier
  lostGraceMs: 250,    // a hand that disappears this briefly keeps its grab
  poseFrames: 4,       // frames a pose must hold before it counts
  swipeMs: 400, swipeDist: 0.28, swipeCooldownMs: 900,
  fistHoldMs: 700,
  releaseLookbackMs: 60, // on release, use where the pinch was a moment ago (opening fingers drags the point)
};

// ---------- One Euro filter (Casiez et al. 2012): smooth when slow, responsive when fast ----------
class LowPass { constructor() { this.y = null; } f(x, a) { return (this.y = this.y === null ? x : a * x + (1 - a) * this.y); } }
export class OneEuro {
  constructor(minCutoff = 1, beta = 0.01, dCutoff = 1) { Object.assign(this, { minCutoff, beta, dCutoff }); this.x = new LowPass(); this.dx = new LowPass(); this.t = null; this.prev = null; }
  static alpha(cutoff, dt) { const tau = 1 / (2 * Math.PI * cutoff); return 1 / (1 + tau / dt); }
  filter(x, t) {
    if (this.t === null) { this.t = t; this.prev = x; this.dx.f(0, 1); return this.x.f(x, 1); }
    const dt = Math.max(1e-3, (t - this.t) / 1000); this.t = t;
    const dx = this.dx.f((x - this.prev) / dt, OneEuro.alpha(this.dCutoff, dt)); this.prev = x;
    return this.x.f(x, OneEuro.alpha(this.minCutoff + this.beta * Math.abs(dx), dt));
  }
}

const d3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0));
const FINGERS = { index: [5, 6, 8], middle: [9, 10, 12], ring: [13, 14, 16], pinky: [17, 18, 20] }; // mcp, pip, tip

// Shape of one hand, independent of where it is: pinch distance, which fingers are extended, pose.
export function handShape(hand) {
  const p = hand.wl && hand.wl.length === 21 ? hand.wl : hand.lm; // world landmarks (metres, 3D) are angle-robust
  const palm = d3(p[0], p[9]) || 1e-6;
  const ext = {}, curl = {};
  for (const [name, [, pip, tip]] of Object.entries(FINGERS)) {
    curl[name] = d3(p[0], p[tip]) / (d3(p[0], p[pip]) || 1e-6); // >1 straight, <1 curled into the palm
    ext[name] = curl[name] > 1.15;
  }
  return { pinchDist: d3(p[4], p[8]) / palm, ext, curl };
}

export function poseOf(shape, pinching) {
  if (pinching) return 'pinch';
  const { index, middle, ring, pinky } = shape.ext;
  const n = index + middle + ring + pinky;
  if (n === 4) return 'palm';
  if (n === 0) return 'fist';
  if (index && !middle && !ring && !pinky) return 'point';
  if (index && middle && !ring && !pinky) return 'victory';
  return 'other';
}

export class GestureEngine {
  constructor(opts = {}) { this.opts = { ...DEFAULTS, ...opts }; this.tracks = []; this.W = 1280; this.H = 720; }
  setSize(W, H) { this.W = W; this.H = H; }
  set(opts) { Object.assign(this.opts, opts); for (const tr of this.tracks) tr.fx.minCutoff = tr.fy.minCutoff = this.opts.smoothing; }

  // Camera coords (0..1, not mirrored) → screen pixels (mirrored, so moving your hand right moves the cursor right).
  toScreen(x, y) {
    const m = this.opts.margin, mv = m * 0.8;
    const sx = (1 - x - m) / (1 - 2 * m), sy = (y - mv) / (1 - 2 * mv);
    return [Math.min(1, Math.max(0, sx)) * this.W, Math.min(1, Math.max(0, sy)) * this.H];
  }

  // hands: [{ lm: 21 × {x,y,z} image coords, wl?: 21 × world coords, handedness? }], t: ms.
  // Returns { cursors, events }.
  update(hands, t) {
    const o = this.opts, events = [];
    const unmatched = new Set(this.tracks);
    for (const hand of hands) {
      const w = hand.lm[0];
      let best = null, bd = 0.3;
      for (const tr of unmatched) { const d = Math.hypot(tr.wx - w.x, tr.wy - w.y); if (d < bd) { bd = d; best = tr; } }
      if (!best) best = this.newTrack(t);
      unmatched.delete(best);
      this.step(best, hand, t, events);
    }
    for (const tr of unmatched) {          // hands not seen this frame
      tr.visible = false;
      if (t - tr.seen > o.lostGraceMs) {
        if (tr.down) events.push({ type: 'up', id: tr.id, x: tr.x, y: tr.y, lost: true });
        this.tracks.splice(this.tracks.indexOf(tr), 1);
      }
    }
    const cursors = this.tracks.map(tr => ({ id: tr.id, x: tr.x, y: tr.y, down: tr.down, pose: tr.pose, pinch: tr.pinchStrength, visible: tr.visible, handedness: tr.handedness, wx: tr.wx, wy: tr.wy }));
    return { cursors, events };
  }

  newTrack(t) {
    const used = new Set(this.tracks.map(tr => tr.id)); let id = 1; while (used.has(id)) id++;
    const tr = { id, seen: t, down: false, pose: 'other', cand: null, candN: 0, hist: [], palmHist: [], lastSwipe: -1e9, fistStart: null, fistFired: false,
      fx: new OneEuro(this.opts.smoothing, 0.01), fy: new OneEuro(this.opts.smoothing, 0.01), visible: true, prevPose: null, prevY: 0 };
    this.tracks.push(tr); return tr;
  }

  step(tr, hand, t, events) {
    const o = this.opts, lm = hand.lm;
    tr.seen = t; tr.visible = true; tr.wx = lm[0].x; tr.wy = lm[0].y; tr.handedness = hand.handedness;
    const [rx, ry] = this.toScreen((lm[4].x + lm[8].x) / 2, (lm[4].y + lm[8].y) / 2);
    tr.x = tr.fx.filter(rx, t); tr.y = tr.fy.filter(ry, t);
    tr.hist.push({ t, x: tr.x, y: tr.y }); while (tr.hist.length && t - tr.hist[0].t > 300) tr.hist.shift();

    const s = handShape(hand);
    tr.pinchStrength = Math.min(1, Math.max(0, (0.9 - s.pinchDist) / (0.9 - o.pinchOn)));
    // A fist can bring thumb and index tips together too; a real pinch keeps the index finger mostly out.
    const indexOut = s.curl.index > 0.9;
    if (!tr.down && s.pinchDist < o.pinchOn && indexOut) {
      tr.down = true; tr.pose = 'pinch'; tr.cand = null;
      events.push({ type: 'down', id: tr.id, x: tr.x, y: tr.y });
    } else if (tr.down && s.pinchDist > o.pinchOff) {
      tr.down = false;
      const back = tr.hist.find(h => h.t >= t - o.releaseLookbackMs) || tr.hist[tr.hist.length - 1];
      events.push({ type: 'up', id: tr.id, x: back.x, y: back.y });
    }

    // Pose, debounced.
    const raw = poseOf(s, tr.down);
    if (raw === 'pinch' || raw === tr.pose) { tr.pose = raw; tr.cand = null; }
    else if (raw === tr.cand) { if (++tr.candN >= o.poseFrames) { tr.pose = raw; tr.cand = null; } }
    else { tr.cand = raw; tr.candN = 1; }

    // Open palm flicked sideways → swipe.
    if (tr.pose === 'palm') {
      tr.palmHist.push({ t, x: tr.x, y: tr.y });
      while (tr.palmHist.length && t - tr.palmHist[0].t > o.swipeMs) tr.palmHist.shift();
      const a = tr.palmHist[0], dx = tr.x - a.x, dy = tr.y - a.y;
      if (Math.abs(dx) > o.swipeDist * this.W && Math.abs(dy) < 0.6 * Math.abs(dx) && t - tr.lastSwipe > o.swipeCooldownMs) {
        events.push({ type: 'swipe', id: tr.id, dir: dx > 0 ? 'right' : 'left' });
        tr.lastSwipe = t; tr.palmHist = [];
      }
    } else tr.palmHist = [];

    // Fist held still-ish → one 'fist' event.
    if (tr.pose === 'fist') {
      if (tr.fistStart === null) tr.fistStart = t;
      if (!tr.fistFired && t - tr.fistStart > o.fistHoldMs) { tr.fistFired = true; events.push({ type: 'fist', id: tr.id, x: tr.x, y: tr.y }); }
    } else { tr.fistStart = null; tr.fistFired = false; }

    // Victory sign moved up/down → scroll.
    if (tr.pose === 'victory' && tr.prevPose === 'victory') {
      const dy = tr.y - tr.prevY;
      if (Math.abs(dy) > 0.5) events.push({ type: 'scroll', id: tr.id, x: tr.x, y: tr.y, dy });
    }
    tr.prevPose = tr.pose; tr.prevY = tr.y;
  }
}
