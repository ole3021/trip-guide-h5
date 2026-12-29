// This cache contains only the shared application. No per-trip routes,
// management requests, or cross-origin resources are intercepted or stored.
const shell = "trip-shell-__VERSION__";
const script = "__SCRIPT__";
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(shell).then((cache) => cache.addAll(["/", script])));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith("trip-shell-") && name !== shell)
          .map((name) => caches.delete(name)),
      );
      await clients.claim();
    })(),
  );
});
self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin) return;
  if (request.mode === "navigate" && /^\/t\/[a-f0-9]{32}$/.test(url.pathname)) {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(request, { signal: AbortSignal.timeout(2500) });
          if (fresh.status < 500) return fresh;
        } catch {}
        return (await caches.open(shell)).match("/");
      })(),
    );
  } else if (url.pathname === script) {
    event.respondWith(
      caches.open(shell).then(async (cache) => (await cache.match(script)) || fetch(request)),
    );
  }
});
