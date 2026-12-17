// Camera + MediaPipe Hand Landmarker (up to two hands). Runs fully in the browser; video never leaves the device.
// Vendor files (lib/, wasm/, models/) come from scripts/fetch-vendor.sh, as in the fingertap project.

export const BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]];

const CAM_ERRORS = {
  NotAllowedError: 'Camera permission was refused. Allow the camera for this site (camera or lock icon in the address bar) and try again.',
  SecurityError: 'The browser blocked the camera here. Open the page directly (https) in Chrome, Edge or Safari.',
  NotFoundError: 'No camera was found. Connect a webcam, or use the mouse.',
  NotReadableError: 'The camera is busy. Close other apps using it (Zoom, Teams, FaceTime…) and try again.',
};

export class HandSource {
  constructor(video) { this.video = video; this.landmarker = null; this.stream = null; this.lastTime = -1; this.ts = 0; }

  async load(onStatus = () => {}) {
    if (this.landmarker) return;
    onStatus('Loading hand model…');
    const base = new URL('../', import.meta.url);
    const { FilesetResolver, HandLandmarker } = await import(new URL('lib/vision_bundle.mjs', base).href);
    const fileset = await FilesetResolver.forVisionTasks(new URL('wasm', base).href);
    const model = new Uint8Array(await (await fetch(new URL('models/hand_landmarker.task', base))).arrayBuffer());
    const make = delegate => HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetBuffer: model, delegate }, runningMode: 'VIDEO', numHands: 2,
      minHandDetectionConfidence: 0.6, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    });
    try { this.landmarker = await make('GPU'); } catch { this.landmarker = await make('CPU'); }
  }

  async start(onStatus) {
    try {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error(''), { name: 'SecurityError' });
      onStatus?.('Starting camera…');
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 } } });
      this.video.srcObject = this.stream; await this.video.play();
      await this.load(onStatus);
      onStatus?.('');
    } catch (e) {
      this.stop();
      throw new Error(CAM_ERRORS[e?.name] || ('Could not start: ' + (e?.message || e?.name || e)));
    }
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

// Small mirrored camera preview with the hand skeletons drawn on it.
export function drawPreview(canvas, video, hands, colors) {
  const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
  ctx.save(); ctx.clearRect(0, 0, W, H); ctx.translate(W, 0); ctx.scale(-1, 1);
  if (video.readyState >= 2) ctx.drawImage(video, 0, 0, W, H); else { ctx.fillStyle = '#111'; ctx.fillRect(0, 0, W, H); }
  (hands || []).forEach((hd, i) => {
    ctx.strokeStyle = colors[i % colors.length]; ctx.lineWidth = 2;
    ctx.beginPath(); for (const [a, b] of BONES) { ctx.moveTo(hd.lm[a].x * W, hd.lm[a].y * H); ctx.lineTo(hd.lm[b].x * W, hd.lm[b].y * H); } ctx.stroke();
    ctx.fillStyle = '#fff'; for (const p of [hd.lm[4], hd.lm[8]]) { ctx.beginPath(); ctx.arc(p.x * W, p.y * H, 3, 0, 7); ctx.fill(); }
  });
  ctx.restore();
}
