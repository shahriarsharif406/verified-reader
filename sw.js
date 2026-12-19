/* Verified Reader service worker: lets the app open and read pages with no internet. */
const VERSION = "vr-v2";
const SHELL = ["./", "index.html", "evidence.html", "css/style.css", "manifest.webmanifest", "icons/icon.svg", "icons/icon-192.png",
  "js/app.js", "js/flagging.js", "js/structure.js", "js/image.js", "js/pipeline.js", "js/ocr.js", "js/input.js", "js/speech.js", "js/render.js",
  "vendor/fonts/atkinson-hyperlegible-latin-400-normal.woff2", "vendor/fonts/atkinson-hyperlegible-latin-700-normal.woff2"];
const HEAVY = /\/(vendor|data|samples)\//;

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => Promise.all(SHELL.map((u) => c.add(u).catch(() => null)))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  const heavy = HEAVY.test(req.url);
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (heavy && hit) return hit;                 // big files never change: cache first
    const net = fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; });
    if (hit) { net.catch(() => {}); return hit; }  // shell: show the saved copy, refresh in background
    try { return await net; } catch { return new Response("Offline and not saved yet.", { status: 503, headers: { "Content-Type": "text/plain" } }); }
  })());
});
