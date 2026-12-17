// Gesture engine: turns hand landmarks (MediaPipe Hand Landmarker format) into screen cursors
// and gesture events. Pure: no DOM, no camera. Tested in tests/gestures.test.mjs.
//
// Per hand, each frame:
//   cursor position = palm centre (wrist + four knuckles), mirrored, mapped to the screen. Fingers curling
//                     into a pinch or a fist barely move this point, unlike the fingertips.
//   gesture hold    = while the hand's shape changes fast (fingers closing/opening), the cursor stays where it
//                     was just before; it lets go when the shape settles or the whole hand really moves
//                     (more than `holdBreak` px). Any leftover gap then closes gradually as the hand moves.
//   pinch           = thumb–index distance / palm length. Starts below `pinchOn`; once locked, it only ends when the
//                     fingers are clearly open again (above `pinchOff`) for `releaseFrames` frames in a row:
//                     everything in between still counts as pinching.
//   facing          = how squarely the palm (or back of the hand) faces the camera; side-on hands are ignored.
//   pose            = pinch | palm | fist | point | victory | other (from which fingers are extended)
// Events: down / up (pinch start / end), swipe (fast open-palm flick), fist (fist held), scroll (victory sign moved).

export const DEFAULTS = {
  pinchOn: 0.30,       // thumb–index distance in palm lengths that starts a pinch
  pinchOff: 0.6,       // ...and the gap needed to end it: well open, so a loosening grip doesn't drop things
  releaseFrames: 3,    // frames in a row the fingers must be open before the pinch ends (~0.1 s)
  minFacing: 0.45,     // palm facing the camera: 1 = square on, 0 = side-on. Below this a new hand is ignored
  keepFacing: 0.25,    // ...a hand already tracked (or holding a pinch) is only dropped below this
  margin: 0.12,        // part of the camera picture on each side that is outside the screen (smaller = more hand travel)
  smoothing: 1.2,      // One Euro filter min cutoff (Hz): lower = steadier but laggier
  beta: 0.008,         // One Euro speed coefficient: higher = less lag on fast moves
  deadzone: 2.5,       // px: movements smaller than this don't move the cursor (soft, no steps)
  holdShape: 2.5,      // shape change speed (palm lengths / s) that counts as "a gesture is starting"
  holdBreak: 45,       // px of real hand movement that ends the hold (so dragging still works)
  holdLookbackMs: 90,  // the hold goes back to where the cursor was this long ago (before the drift began)
  catchUpPx: 220,      // after a hold that ended because the fingers settled, the gap closes by ~63% per this much movement
  dragCatchUpPx: 70,   // ...and after a hold that ended because the hand really moved (a drag): catch up fast
  lostGraceMs: 250,    // a hand that disappears this briefly keeps its grab
  poseFrames: 4,       // frames a pose must hold before it counts
  poseExitFrames: 7,   // frames needed to leave a recognised pose (palm, fist, ...): poses are sticky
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

// How squarely the palm faces the camera: |z| of the palm's normal (wrist→index knuckle × wrist→pinky knuckle),
// from 3D landmarks. 1 = palm (or back of hand) square to the camera, 0 = edge-on.
export function facingOf(hand) {
  const p = hand.wl && hand.wl.length === 21 ? hand.wl : hand.lm;
  const a = { x: p[5].x - p[0].x, y: p[5].y - p[0].y, z: (p[5].z || 0) - (p[0].z || 0) };
  const b = { x: p[17].x - p[0].x, y: p[17].y - p[0].y, z: (p[17].z || 0) - (p[0].z || 0) };
  const n = { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
  const len = Math.hypot(n.x, n.y, n.z);
  return len ? Math.abs(n.z) / len : 0;
}

// Palm centre: wrist + the four knuckles. Stays put while fingers curl.
export const PALM = [0, 5, 9, 13, 17];
export function palmCentre(lm) {
  let x = 0, y = 0; for (const i of PALM) { x += lm[i].x; y += lm[i].y; }
  return { x: x / PALM.length, y: y / PALM.length };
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
  set(opts) { Object.assign(this.opts, opts); for (const tr of this.tracks) { tr.fx.minCutoff = tr.fy.minCutoff = this.opts.smoothing; tr.fx.beta = tr.fy.beta = this.opts.beta; } }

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
      // Side-on hands don't count: treated as if no hand were there (a held grab survives briefly, as when lost).
      hand.facing = facingOf(hand);
      hand.ignored = hand.facing < (best && best.visible ? o.keepFacing : o.minFacing);
      if (hand.ignored) continue;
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
    const cursors = this.tracks.map(tr => ({ id: tr.id, x: tr.x, y: tr.y, down: tr.down, pose: tr.pose, pinch: tr.pinchStrength, visible: tr.visible, handedness: tr.handedness, wx: tr.wx, wy: tr.wy, held: !!tr.hold, facing: tr.facing }));
    return { cursors, events };
  }

  newTrack(t) {
    const used = new Set(this.tracks.map(tr => tr.id)); let id = 1; while (used.has(id)) id++;
    const tr = { id, seen: t, down: false, pose: 'other', cand: null, candN: 0, hist: [], palmHist: [], lastSwipe: -1e9, fistStart: null, fistFired: false,
      fx: new OneEuro(this.opts.smoothing, this.opts.beta), fy: new OneEuro(this.opts.smoothing, this.opts.beta), visible: true, prevPose: null, prevY: 0,
      sx: null, sy: null, offX: 0, offY: 0, hold: null, shapeSpeed: 0, prevShape: null, prevT: t, out: [] };
    this.tracks.push(tr); return tr;
  }

  // How fast the hand itself moves (px/s over the last ~120 ms), ignoring the gesture hold: used for throwing,
  // because letting go (fingers opening) holds the cursor still right when the throw happens.
  handVelocity(tr, t) {
    const pts = tr.out.filter(h => h.t >= t - 120);
    if (pts.length < 2) return { x: 0, y: 0 };
    const a = pts[0], b = pts[pts.length - 1], dt = Math.max(0.016, (b.t - a.t) / 1000);
    return { x: (b.sx - a.sx) / dt, y: (b.sy - a.sy) / dt };
  }

  // Cursor position: filter → soft dead zone → gesture hold / catch-up offset.
  position(tr, a, shape, t) {
    const o = this.opts;
    const [rx, ry] = this.toScreen(a.x, a.y);
    const fx = tr.fx.filter(rx, t), fy = tr.fy.filter(ry, t);
    if (tr.sx === null) { tr.sx = fx; tr.sy = fy; }
    const ddx = fx - tr.sx, ddy = fy - tr.sy, dd = Math.hypot(ddx, ddy);
    const px = tr.sx, py = tr.sy;
    if (dd > o.deadzone) { const k = (dd - o.deadzone) / dd; tr.sx += ddx * k; tr.sy += ddy * k; }
    const moved = Math.hypot(tr.sx - px, tr.sy - py);

    // How fast is the hand changing shape? (pinch gap and finger curls, in palm lengths per second)
    const v = [shape.pinchDist, shape.curl.index, shape.curl.middle, shape.curl.ring, shape.curl.pinky];
    const dt = Math.max(0.005, (t - tr.prevT) / 1000);
    if (tr.prevShape) {
      const sp = Math.hypot(...v.map((x, i) => x - tr.prevShape[i])) / dt;
      tr.shapeSpeed = tr.shapeSpeed * 0.5 + sp * 0.5;
    }
    tr.prevShape = v; tr.prevT = t;

    if (!tr.hold && tr.shapeSpeed > o.holdShape) {
      // Go back to before the drift started.
      const back = tr.out.find(h => h.t >= t - o.holdLookbackMs) || { x: tr.sx + tr.offX, y: tr.sy + tr.offY, sx: tr.sx, sy: tr.sy };
      tr.hold = { x: back.x, y: back.y, sx: back.sx, sy: back.sy, calm: null };
    }
    if (tr.hold) {
      const h = tr.hold;
      tr.offX = h.x - tr.sx; tr.offY = h.y - tr.sy;
      if (Math.hypot(tr.sx - h.sx, tr.sy - h.sy) > o.holdBreak) { tr.hold = null; tr.catchUp = o.dragCatchUpPx; }  // real movement: let go
      else if (tr.shapeSpeed < o.holdShape * 0.4) { h.calm ??= t; if (t - h.calm > 150) { tr.hold = null; tr.catchUp = o.catchUpPx; } } // shape settled
      else h.calm = null;
    } else if (moved > 0) { const f = Math.exp(-moved / (tr.catchUp || o.catchUpPx)); tr.offX *= f; tr.offY *= f; }

    tr.x = Math.min(this.W, Math.max(0, tr.sx + tr.offX)); tr.y = Math.min(this.H, Math.max(0, tr.sy + tr.offY));
    tr.out.push({ t, x: tr.x, y: tr.y, sx: tr.sx, sy: tr.sy }); while (tr.out.length && t - tr.out[0].t > 400) tr.out.shift();
  }

  step(tr, hand, t, events) {
    const o = this.opts, lm = hand.lm;
    tr.seen = t; tr.visible = true; tr.wx = lm[0].x; tr.wy = lm[0].y; tr.handedness = hand.handedness; tr.facing = hand.facing;
    const s = handShape(hand);
    this.position(tr, palmCentre(lm), s, t);
    tr.hist.push({ t, x: tr.x, y: tr.y }); while (tr.hist.length && t - tr.hist[0].t > 300) tr.hist.shift();

    tr.pinchStrength = Math.min(1, Math.max(0, (0.9 - s.pinchDist) / (0.9 - o.pinchOn)));
    // A fist can bring thumb and index tips together too; a real pinch keeps the index finger mostly out.
    const indexOut = s.curl.index > 0.9;
    if (!tr.down && s.pinchDist < o.pinchOn && indexOut) {
      tr.down = true; tr.pose = 'pinch'; tr.cand = null;
      events.push({ type: 'down', id: tr.id, x: tr.x, y: tr.y });
    } else if (tr.down) {
      if (s.pinchDist > o.pinchOff) {
        tr.openSince ??= t; tr.openN = (tr.openN || 0) + 1;
        if (tr.openN >= o.releaseFrames) {
          tr.down = false;
          const at = tr.openSince - o.releaseLookbackMs; // where the hand was when the fingers started opening
          const back = tr.hist.find(h => h.t >= at) || tr.hist[tr.hist.length - 1];
          events.push({ type: 'up', id: tr.id, x: back.x, y: back.y, v: this.handVelocity(tr, t) });
          tr.openSince = null; tr.openN = 0;
        }
      } else { tr.openSince = null; tr.openN = 0; } // not clearly open: still pinching
    }

    // Pose, debounced.
    const raw = poseOf(s, tr.down);
    if (raw === 'pinch' || raw === tr.pose) { tr.pose = raw; tr.cand = null; }
    else if (raw === tr.cand) { if (++tr.candN >= (tr.pose === 'other' || tr.pose === 'pinch' ? o.poseFrames : o.poseExitFrames)) { tr.pose = raw; tr.cand = null; } }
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
