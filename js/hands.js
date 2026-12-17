// Camera + MediaPipe Hand Landmarker (up to two hands). Runs fully in the browser; video never leaves the device.
// Vendor files (lib/, wasm/, models/) come from scripts/fetch-vendor.sh, as in the fingertap project.

export const BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]];

const CAM_ERRORS = {
  NotAllowedError: 'Camera permission was refused. Allow the camera for this site (camera or lock icon in the address bar) and try again.',
  SecurityError: 'The browser blocked the camera here. Open the page directly (https) in Chrome, Edge or Safari.',
  NotFoundError: 'No camera was found. Connect a webcam, or use the mouse.',
  NotReadableError: 'The camera is busy. Close other apps using it (Zoom, Teams, FaceTime…) and try again.',
};

// The two big files (tracking engine ≈9.6 MB, hand model ≈7.8 MB) are saved in the browser's Cache Storage after
// the first download, so later visits load them from the device with no network. Same cache as sw.js.
export const VENDOR_CACHE = 'handdesk-vendor-mediapipe-0.10.21';
async function savedBytes(url) {
  try { const hit = await (await caches.open(VENDOR_CACHE)).match(url); return hit ? new Uint8Array(await hit.arrayBuffer()) : null; }
  catch { return null; } // no Cache Storage (e.g. private mode in some browsers): just download
}
async function saveBytes(url, bytes, type) {
  try { await (await caches.open(VENDOR_CACHE)).put(url, new Response(bytes, { headers: { 'content-type': type } })); } catch {}
}
export async function isSaved() {
  try { const c = await caches.open(VENDOR_CACHE); return !!(await c.match(new URL('../models/hand_landmarker.task', import.meta.url).href)); } catch { return false; }
}

// Download with progress. GitHub Pages may compress files, so Content-Length can be the compressed size:
// then fall back to the expected size and never claim more than 99% before the end.
async function fetchBytes(url, expected, onBytes) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status}): ${url}`);
  const len = +res.headers.get('content-length') || 0;
  const total = len && !res.headers.get('content-encoding') ? len : expected;
  if (!res.body) { const b = new Uint8Array(await res.arrayBuffer()); onBytes(b.length, b.length); return b; }
  const reader = res.body.getReader(), chunks = []; let got = 0;
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    chunks.push(value); got += value.length; onBytes(got, Math.max(total, got / 0.99));
  }
  const out = new Uint8Array(got); let o = 0; for (const c of chunks) { out.set(c, o); o += c.length; }
  onBytes(got, got);
  return out;
}

// Steps reported to onStep(id, state, detail): camera, engine, model, tracker.
//   state: 'active' | 'done' | 'error', detail: { loaded, total } for downloads, or a text.
export class HandSource {
  constructor(video) { this.video = video; this.landmarker = null; this.stream = null; this.lastTime = -1; this.ts = 0; this.delegate = ''; }

  // One load at a time; a failed load can be tried again.
  load(onStep = () => {}) {
    if (this.landmarker) { for (const k of ['engine', 'model']) onStep(k, 'done'); return Promise.resolve(); }
    return (this.loading ??= this.loadOnce(onStep).catch(e => { this.loading = null; throw e; }));
  }
  async loadOnce(onStep) {
    const base = new URL('../', import.meta.url);
    const { FilesetResolver, HandLandmarker } = await import(new URL('lib/vision_bundle.mjs', base).href);
    const fileset = await FilesetResolver.forVisionTasks(new URL('wasm', base).href);
    const dl = async (id, url, expected, type) => {
      const saved = await savedBytes(url);
      if (saved) { onStep(id, 'done', { loaded: saved.length, total: saved.length, saved: true }); return saved; }
      onStep(id, 'active', { loaded: 0, total: expected });
      try {
        const b = await fetchBytes(url, expected, (loaded, total) => onStep(id, 'active', { loaded, total }));
        await saveBytes(url, b, type);
        onStep(id, 'done', { loaded: b.length, total: b.length });
        return b;
      } catch (e) { onStep(id, 'error', e.message); throw e; }
    };
    const [wasm, model] = await Promise.all([
      dl('engine', new URL(fileset.wasmBinaryPath, location.href).href, fileset.wasmBinaryPath.includes('nosimd') ? 9.4e6 : 9.6e6, 'application/wasm'),
      dl('model', new URL('models/hand_landmarker.task', base).href, 7.8e6, 'application/octet-stream'),
    ]);
    fileset.wasmBinaryPath = URL.createObjectURL(new Blob([wasm], { type: 'application/wasm' }));
    onStep('tracker', 'active', 'Starting the tracker on the graphics card…');
    this.prepared = true;
    await new Promise(r => setTimeout(r, 30)); // let the page paint before the heavy work
    const make = delegate => HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetBuffer: model, delegate }, runningMode: 'VIDEO', numHands: 2,
      minHandDetectionConfidence: 0.6, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    });
    try { this.landmarker = await make('GPU'); this.delegate = 'GPU'; }
    catch { onStep('tracker', 'active', 'No graphics card support: starting on the processor…'); this.landmarker = await make('CPU'); this.delegate = 'CPU'; }
    onStep('tracker', 'done', `ready (${this.delegate === 'GPU' ? 'graphics card' : 'processor'})`);
  }

  async start(onStep = () => {}) {
    const loading = this.load(onStep); // downloads run while the browser asks for camera permission
    loading.catch(() => {});
    try {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error(''), { name: 'SecurityError' });
      onStep('camera', 'active', 'Allow the camera in the browser prompt');
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 } } });
      this.video.srcObject = this.stream; await this.video.play();
      onStep('camera', 'done', `${this.video.videoWidth}×${this.video.videoHeight}`);
    } catch (e) {
      this.stop();
      const msg = CAM_ERRORS[e?.name] || ('Could not start the camera: ' + (e?.message || e?.name || e));
      onStep('camera', 'error', msg); throw new Error(msg);
    }
    try { await loading; } catch (e) { this.stop(); throw e; }
    // The first detection compiles the GPU programs and can take a few seconds: do it now, behind the progress screen.
    onStep('tracker', 'active', 'Warming up (first detection)…');
    await new Promise(r => setTimeout(r, 30));
    this.ts = Math.max(this.ts + 1, Math.round(performance.now()));
    this.landmarker.detectForVideo(this.video, this.ts);
    onStep('tracker', 'done', this.delegate === 'GPU' ? 'running on the graphics card' : 'running on the processor (slower)');
  }
  stop() { this.stream?.getTracks().forEach(t => t.stop()); this.stream = null; this.video.srcObject = null; }
  get running() { return !!this.stream && !!this.landmarker; }

  // Returns hands for the newest camera frame, or null if there is no new frame yet.
  detect(now) {
    const v = this.video;
    if (!this.running || v.readyState < 2 || v.currentTime === this.lastTime) return null;
    this.lastTime = v.currentTime;
    this.ts = Math.max(this.ts + 1, Math.round(now));
    const res = this.landmarker.detectForVideo(v, this.ts);
    return (res.landmarks || []).map((lm, i) => ({ lm, wl: res.worldLandmarks?.[i], handedness: res.handedness?.[i]?.[0]?.categoryName }));
  }
}

// Camera view: mirrored video (like a mirror, so it matches the cursor), the part of the picture
// that maps to the screen, and each hand's skeleton, pinch gap and pose.
// hands: raw hands of this frame; cursors: engine cursors (same order is not guaranteed, matched by nearest).
export function drawCameraView(canvas, video, hands, cursors, { margin, colors, pinchOn }) {
  const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
  const vw = video.videoWidth || 16, vh = video.videoHeight || 9;
  const k = Math.min(W / vw, H / vh), dw = vw * k, dh = vh * k, ox = (W - dw) / 2, oy = (H - dh) / 2;
  const X = x => ox + (1 - x) * dw, Y = y => oy + y * dh; // mirrored
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  if (video.readyState >= 2) { ctx.save(); ctx.translate(ox + dw, oy); ctx.scale(-1, 1); ctx.drawImage(video, 0, 0, dw, dh); ctx.restore(); }
  // Area of the picture that covers the screen; outside it the cursor stays at the screen edge.
  const m = margin, mv = margin * 0.8, rx = ox + m * dw, ry = oy + mv * dh, rw = dw * (1 - 2 * m), rh = dh * (1 - 2 * mv);
  ctx.fillStyle = 'rgba(0,0,0,.45)';
  ctx.fillRect(ox, oy, dw, ry - oy); ctx.fillRect(ox, ry + rh, dw, oy + dh - ry - rh); ctx.fillRect(ox, ry, rx - ox, rh); ctx.fillRect(rx + rw, ry, ox + dw - rx - rw, rh);
  ctx.strokeStyle = 'rgba(255,255,255,.5)'; ctx.setLineDash([6, 5]); ctx.lineWidth = 1.5; ctx.strokeRect(rx, ry, rw, rh); ctx.setLineDash([]);
  const fs = Math.max(11, Math.round(H / 26));
  ctx.font = `600 ${fs}px system-ui`; ctx.fillStyle = 'rgba(255,255,255,.7)'; ctx.fillText('screen area', rx + 6, ry + fs + 2);
  const lw = Math.max(2, H / 180);
  for (const hd of hands || []) {
    const w = hd.lm[0];
    let cur = null, bd = Infinity; // which tracked hand this is (for its colour, pose and pinch)
    if (!hd.ignored) for (const c of cursors || []) { if (c.wx == null) continue; const d = Math.hypot(c.wx - w.x, c.wy - w.y); if (d < bd) { bd = d; cur = c; } }
    if (hd.ignored) { // side-on: drawn grey, not used
      ctx.strokeStyle = 'rgba(160,160,160,.7)'; ctx.lineWidth = lw; ctx.setLineDash([5, 4]); ctx.beginPath();
      for (const [a, b] of BONES) { ctx.moveTo(X(hd.lm[a].x), Y(hd.lm[a].y)); ctx.lineTo(X(hd.lm[b].x), Y(hd.lm[b].y)); }
      ctx.stroke(); ctx.setLineDash([]);
      const label = `side-on (facing ${Math.round(hd.facing * 100)}%): ignored`, tw = ctx.measureText(label).width, lx = X(w.x), ly = Math.min(oy + dh - 6, Y(w.y) + fs * 1.6);
      ctx.fillStyle = 'rgba(0,0,0,.65)'; ctx.fillRect(lx - tw / 2 - 6, ly - fs - 2, tw + 12, fs + 8);
      ctx.fillStyle = '#bbb'; ctx.textAlign = 'center'; ctx.fillText(label, lx, ly + 1); ctx.textAlign = 'start';
      continue;
    }
    const col = cur ? colors[(cur.id - 1) % colors.length] : '#fff';
    ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.beginPath();
    for (const [a, b] of BONES) { ctx.moveTo(X(hd.lm[a].x), Y(hd.lm[a].y)); ctx.lineTo(X(hd.lm[b].x), Y(hd.lm[b].y)); }
    ctx.stroke();
    ctx.fillStyle = col; for (const p of hd.lm) { ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), lw * 1.2, 0, 7); ctx.fill(); }
    // pinch gap: thumb tip ↔ index tip, green when closed
    const t = hd.lm[4], i = hd.lm[8], down = cur?.down;
    ctx.strokeStyle = down ? '#7dff9a' : `rgba(255,255,255,${0.3 + 0.6 * (cur?.pinch || 0)})`; ctx.lineWidth = lw * (down ? 2.2 : 1.2);
    ctx.beginPath(); ctx.moveTo(X(t.x), Y(t.y)); ctx.lineTo(X(i.x), Y(i.y)); ctx.stroke();
    // the cursor follows this point (palm centre); dashed ring = held still while a gesture starts
    const pc = [0, 5, 9, 13, 17].reduce((a, j) => ({ x: a.x + hd.lm[j].x / 5, y: a.y + hd.lm[j].y / 5 }), { x: 0, y: 0 });
    ctx.fillStyle = col; ctx.strokeStyle = '#fff'; ctx.lineWidth = lw;
    ctx.beginPath(); ctx.arc(X(pc.x), Y(pc.y), lw * 3, 0, 7); ctx.fill(); ctx.stroke();
    if (cur?.held) { ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.arc(X(pc.x), Y(pc.y), lw * 7, 0, 7); ctx.stroke(); ctx.setLineDash([]); }
    if (cur) {
      const label = `hand ${cur.id} · ${cur.down ? 'PINCH' : cur.pose} · ${Math.round(cur.pinch * 100)}%${cur.held ? ' · held' : ''} · facing ${Math.round((cur.facing ?? 1) * 100)}%`;
      const lx = X(w.x), ly = Math.min(oy + dh - 6, Y(w.y) + fs * 1.6), tw = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(0,0,0,.65)'; ctx.fillRect(lx - tw / 2 - 6, ly - fs - 2, tw + 12, fs + 8);
      ctx.fillStyle = col; ctx.textAlign = 'center'; ctx.fillText(label, lx, ly + 1); ctx.textAlign = 'start';
    }
  }
  if (!(hands || []).some(h => !h.ignored) && video.readyState >= 2) {
    ctx.font = `600 ${fs * 1.2}px system-ui`; ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.textAlign = 'center';
    ctx.fillText('Raise a hand, palm toward the camera', W / 2, oy + dh / 2); ctx.textAlign = 'start';
  }
}
