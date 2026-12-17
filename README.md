# HandDesk

An experiment in controlling a computer with hand gestures. It shows a mock desktop with files, folders, a trash and windows, and you drive it with your hands through the webcam. Hand tracking (MediaPipe Hand Landmarker, up to two hands) runs in the browser, and the video never leaves your device.

**Live:** https://mohalmouie-beep.github.io/handdesk/ (Chrome, Edge or Safari, with a webcam)

## Gestures

| Gesture | Meaning |
|---|---|
| Hand in view | The cursor follows the middle of your palm. Its ring fills as you close the pinch. While your fingers close or open (pinch, fist), it holds still (dashed ring), so a gesture acts where you started it |
| Hand turned side-on to the camera | Ignored, as if there were no hand (shown greyed in the camera view) |
| Pinch held | Stays a pinch until your fingers are clearly open again for ~0.1 s; a loosening grip doesn't drop what you hold |
| Quick pinch and release | Tap: select a file, press a button |
| Two taps | Open a file or folder. On a title bar: maximise |
| Pinch, hold and move | Grab: move windows and files |
| Let go of a file over a folder or the Trash | Move it there |
| Both hands pinch one window | Scale it. On pictures, turning your hands also rotates it |
| Let go of a window while moving fast | Throw it. Off screen = closed |
| ✌ moved up or down | Scroll the window under it |
| Open palm flicked left or right | Switch between desktop 1 and 2 |
| Fist held for a moment | Show the desktop, or bring the windows back |

The mouse works too: click = tap, drag = grab, wheel = scale, Shift+click = pin a second "hand" (to try two-handed scaling), ←/→ = swipe, F = fist.

**Camera view** opens when the camera starts: a mirrored picture of what the tracker sees, with each hand's skeleton, the thumb–index pinch gap (green when it counts as a pinch), the pose and pinch amount, and a dashed frame for the part of the picture that covers the screen. It is an ordinary window, so you can move, scale or close it with gestures. While tracking starts, a panel shows each step: camera permission, the download progress of the tracking engine (≈9.6 MB) and hand model (≈7.8 MB), and the tracker warming up.

**Tuning** (top bar) changes the reach, the pinch thresholds and the smoothing. **Inspector** shows the pose of each hand, how closed each pinch is, and a log of every recognised gesture.

## Downloads: once, then never

Hand tracking needs two files: the MediaPipe tracking engine (≈9.6 MB, ≈2.9 MB compressed in transit) and the hand model (≈7.8 MB, ≈5.9 MB in transit). They start downloading as soon as the site opens (the start card shows the progress) and are then **saved on the device** (browser Cache Storage). Every later visit loads them from the device with no download, and a service worker (`sw.js`) keeps the rest of the site too, so HandDesk opens and tracks hands even offline. Clearing the site's data in the browser removes the saved copy. To ship new MediaPipe files, change the cache name in `sw.js` and `js/hands.js`.

## How it works

- `js/gestures.js`: the gesture engine (pure, no DOM). It keeps the same id for each hand from frame to frame, places the cursor at the palm centre (wrist + knuckles, which barely move when fingers curl), holds it still while the hand's shape changes fast (until the shape settles or the whole hand moves more than ~45 px), smooths it with a One Euro filter plus a small dead zone against tremor, and detects pinches with hysteresis: the thumb–index gap is measured in palm lengths with 3D world landmarks, so it does not depend on how far the hand is. It also classifies poses (palm, fist, point, victory) from which fingers are extended, and produces `down`/`up`/`swipe`/`fist`/`scroll` events.
- `js/desktop.js`: the mock desktop and **what each gesture means**. Every hand (or the mouse) is a pointer with down/move/up, so new meanings go here.
- `js/hands.js`: the camera and the MediaPipe Hand Landmarker.
- `js/synth.js`: synthetic hands in MediaPipe's format, for tests and for trying ideas without a camera. In the browser console: `handdesk.sim([{ x: .3, y: .5, pinch: 1 }, { x: .7, y: .5, pose: 'palm' }])`, then `handdesk.sim(null)`.
- `js/main.js`: the wiring, the mouse fallback and the inspector.

## Run locally

```bash
bash scripts/fetch-vendor.sh     # MediaPipe files (not stored in git)
python3 -m http.server 8000      # then open http://localhost:8000
```

Tests:

```bash
node tests/gestures.test.mjs                       # gesture engine on synthetic hands
npm i -D playwright && node tests/e2e.mjs http://localhost:8000/   # whole page, driven by synthetic hands
node tests/camera-start.cjs http://localhost:8000/                   # start-up with a fake webcam: loading steps + camera view
node tests/offline.cjs http://localhost:8000/                        # downloads once; second visit and offline use load from the device
```

Every push to `main` publishes to GitHub Pages (`.github/workflows/pages.yml`).
