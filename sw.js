// Service worker: keeps HandDesk on the device so it opens (and tracks hands) with no network after the first visit.
// - MediaPipe files (lib/, wasm/, models/): from the device if saved, else downloaded once and saved.
//   (The page itself saves the two big ones with progress; see js/hands.js. Same cache name.)
// - The app's own files: fresh from the network when online (so updates arrive), saved copy when offline.
const VENDOR = 'handdesk-vendor-mediapipe-0.10.21'; // change when the MediaPipe files change (scripts/fetch-vendor.sh)
const APP = 'handdesk-app';
const SHELL = ['./', 'index.html', 'style.css', 'js/main.js', 'js/gestures.js', 'js/desktop.js', 'js/hands.js', 'js/synth.js'];
const SMALL_VENDOR = ['lib/vision_bundle.mjs', 'wasm/vision_wasm_internal.js', 'wasm/vision_wasm_nosimd_internal.js'];

self.addEventListener('install', e => e.waitUntil((async () => {
  await (await caches.open(APP)).addAll(SHELL).catch(() => {});
  await (await caches.open(VENDOR)).addAll(SMALL_VENDOR).catch(() => {});
  self.skipWaiting();
})()));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== VENDOR && k !== APP) await caches.delete(k); // old MediaPipe versions
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(/\/(lib|wasm|models)\//.test(url.pathname) ? cacheFirst(e.request) : networkFirst(e.request));
});
async function cacheFirst(req) {
  const c = await caches.open(VENDOR), hit = await c.match(req, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) c.put(req, res.clone());
  return res;
}
async function networkFirst(req) {
  const c = await caches.open(APP);
  try { const res = await fetch(req); if (res.ok) c.put(req, res.clone()); return res; }
  catch (err) { const hit = await c.match(req, { ignoreSearch: true }); if (hit) return hit; throw err; }
}
