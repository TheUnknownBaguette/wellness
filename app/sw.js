// Keeps the page on the phone so it opens at once, with or without signal.
// Change VERSION whenever any file below changes, or phones keep the old copy.
const VERSION = "wellness-8";
const FILES = ["./", "app.js", "week.js", "weekpage.js", "plan.js", "planpage.js", "style.css", "manifest.webmanifest", "icon-180.png", "icon-192.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSION)
    .then(c => c.addAll(FILES.map(f => new Request(f, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  // Other pages on this github.io address share the cache list: only touch our own.
  e.waitUntil(caches.keys()
    .then(names => Promise.all(names.filter(n => n.startsWith("wellness-") && n !== VERSION).map(n => caches.delete(n))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin || new URL(e.request.url).pathname.startsWith("/api/")) return;
  e.respondWith(caches.open(VERSION)
    .then(c => c.match(e.request, { ignoreSearch: true }))
    .then(hit => hit || fetch(e.request)));
});
