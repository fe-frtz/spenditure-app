const CACHE_NAME = "spendlog-cache-v10";
const ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./manifest.json"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    Promise.all([
      caches.keys().then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
      ),
      self.clients.claim(),
    ])
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const requestUrl = new URL(request.url);
  const isAppAsset =
    requestUrl.origin === self.location.origin &&
    (request.destination === "document" || /\.(html|css|js)$/i.test(requestUrl.pathname));

  if (!isAppAsset) {
    event.respondWith(caches.match(request).then((cached) => cached || fetch(request)));
    return;
  }

  event.respondWith((async () => {
    let response;
    try {
      response = await fetch(request, { cache: "no-cache" });
    } catch (error) {
      const cached = await caches.match(request);
      if (cached) return cached;
      throw error;
    }

    if (response.ok) {
      try {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(request, response.clone());
      } catch (error) {
        console.error("Could not update the cached app asset:", error);
      }
    }
    return response;
  })());
});