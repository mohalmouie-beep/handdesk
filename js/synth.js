// Synthetic hands in MediaPipe landmark format, for tests and for the in-page simulator
// (window.handdesk.sim). Coordinates: camera image, 0..1, not mirrored.
//
// makeHand({ x, y, pose, pinch, size }) — (x, y): where the palm centre is on the SCREEN side
// (0..1, already mirrored back for you), pose: 'palm' | 'fist' | 'point' | 'victory', pinch: 0 (open) .. 1 (closed).

// Hand-local frame: wrist at origin, fingers pointing up (-y), palm length (wrist→middle MCP) = 1.
const BASE = [
  [0, 0],
  [0.25, -0.2], [0.45, -0.4], [0.6, -0.6], [0.7, -0.8],          // thumb
  [0.3, -0.95], [0.35, -1.35], [0.38, -1.6], [0.4, -1.8],        // index
  [0.05, -1.0], [0.05, -1.45], [0.05, -1.72], [0.05, -1.95],     // middle
  [-0.2, -0.95], [-0.22, -1.35], [-0.24, -1.6], [-0.25, -1.8],   // ring
  [-0.4, -0.85], [-0.45, -1.15], [-0.48, -1.35], [-0.5, -1.5],   // pinky
];
const CHAINS = { index: [5, 6, 7, 8], middle: [9, 10, 11, 12], ring: [13, 14, 15, 16], pinky: [17, 18, 19, 20] };
const EXTENDED = { palm: ['index', 'middle', 'ring', 'pinky'], fist: [], point: ['index'], victory: ['index', 'middle'] };
const lerp = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];

export function handLocal({ pose = 'palm', pinch = 0 } = {}) {
  const P = BASE.map(p => p.slice());
  const ext = EXTENDED[pose] || EXTENDED.palm;
  for (const [name, [mcp, pip, dip, tip]] of Object.entries(CHAINS)) {
    if (ext.includes(name)) continue;
    const m = P[mcp];               // curl: tip folds back next to the knuckle
    P[dip] = [m[0], m[1] - 0.15]; P[tip] = [m[0], m[1] + 0.2]; P[pip] = [m[0], m[1] - 0.3];
  }
  if (pose === 'fist') { P[4] = [0.25, -0.85]; P[3] = [0.45, -0.7]; }
  if (pinch > 0) {
    const M = [0.6, -1.35]; // where thumb and index tips meet
    P[8] = lerp(P[8], [M[0] - 0.02, M[1]], pinch); P[7] = lerp(P[7], [0.5, -1.5], pinch);
    P[4] = lerp(P[4], [M[0] + 0.02, M[1]], pinch); P[3] = lerp(P[3], [0.62, -0.95], pinch);
  }
  return P;
}

// (x, y): screen position (0..1) of the palm centre, assuming the engine's default margin.
// close: 0..1 blends an open palm into a fist (a hand in the middle of closing).
// jitter: random noise added to every landmark, as a fraction of the picture (camera noise).
// turn: radians the hand is turned about the vertical axis (0 = palm to camera, π/2 = side-on).
export function makeHand({ x = 0.5, y = 0.5, pose = 'palm', pinch = 0, close = null, size = 0.18, margin = 0.12, jitter = 0, turn = 0 } = {}) {
  let P = handLocal({ pose, pinch });
  if (close !== null) { const A = handLocal({ pose: 'palm' }), B = handLocal({ pose: 'fist' }); P = A.map((a, i) => lerp(a, B[i], close)); }
  const C = [0, 5, 9, 13, 17], mid = [C.reduce((s, i) => s + P[i][0], 0) / 5, C.reduce((s, i) => s + P[i][1], 0) / 5]; // palm centre
  const mv = margin * 0.8;
  const camX = 1 - (x * (1 - 2 * margin) + margin), camY = y * (1 - 2 * mv) + mv; // inverse of GestureEngine.toScreen
  const n = () => (Math.random() - 0.5) * 2 * jitter;
  const c = Math.cos(turn), sn = Math.sin(turn);
  const lm = P.map(([px, py]) => ({ x: camX + (px - mid[0]) * c * size * 0.5625 + n(), y: camY + (py - mid[1]) * size + n(), z: (px - mid[0]) * sn * size })); // 16:9 picture
  const wl = P.map(([px, py]) => ({ x: px * c * 0.09, y: py * 0.09, z: px * sn * 0.09 })); // ~9 cm palm
  return { lm, wl, handedness: 'Right' };
}
