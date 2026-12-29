// Replaces the old page's worker: empties its copy, removes itself, and shows the page that says it has moved.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil((async () => {
  for (const n of await caches.keys()) if (n.startsWith("wellness-")) await caches.delete(n);
  await self.clients.claim();
  await self.registration.unregister();
  for (const c of await self.clients.matchAll({ type: "window" })) await c.navigate(c.url).catch(() => {});
})()));
