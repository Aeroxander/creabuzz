/**
 * The web app's service worker. It does one thing: it keeps the shell (the page, its scripts, styles, fonts and
 * icons), so the app installed on a home screen opens without a network. It caches nothing else. Every read and write to
 * the server (WebSocket, /query, /info, /communities, media, invites) goes straight to the network, never to a cache,
 * so what a person sees is never stale. The same design as the phone app's worker (app/public/sw.js), without its
 * alerts: the web app has none from the server yet.
 *
 * Served at /sw.js by the relay (crates/buzz-relay/src/router.rs, SERVICE_WORKER_PATH), so its scope is the whole site.
 * Bounded: one cache, emptied of older versions on activation, and trimmed to MAX_ASSETS files.
 */
const CACHE = "creaton-web-shell-v1";
const SHELL = [
  "/",
  "/assets/manifest.webmanifest",
  "/assets/icons/icon-192.png",
  "/assets/icons/mark.svg",
  "/assets/theme-boot.js",
];
// A build is about 270 files (7 MB) and each page loads only some. Above one build's worth, so the page's own scripts are
// not pushed out while someone browses; trimming drops the oldest first, which after an update are the last version's.
const MAX_ASSETS = 400;
/** A built file's name ends in a content hash (`index-BX3aPc-r.js`); the manifest, icons and theme-boot.js do not. */
const HASHED = /-[A-Za-z0-9_-]{8}\.[a-z0-9]+$/;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

async function trim(cache) {
  const keys = await cache.keys();
  const extra = keys.length - MAX_ASSETS;
  for (let i = 0; i < extra; i += 1) await cache.delete(keys[i]);
}

async function keep(request, response) {
  if (!response.ok || response.type !== "basic" || response.redirected) return;
  const cache = await caches.open(CACHE);
  await cache.put(request, response);
  await trim(cache);
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // A page: the network first, so a new version shows at once; the kept shell when offline.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          // Only the app's own page becomes the offline shell: never a server file opened as a page (an image, a
          // markdown or JSON file), and never a redirect, which a browser refuses to show for a page load.
          const type = response.headers.get("content-type") ?? "";
          if (type.startsWith("text/html"))
            event.waitUntil(keep(new Request("/"), response.clone()));
          return response;
        })
        .catch(() => caches.match("/").then((hit) => hit ?? Response.error())),
    );
    return;
  }

  if (!url.pathname.startsWith("/assets/")) return;

  // The manifest, the icons and theme-boot.js keep their names between versions: the network first, so an update
  // reaches the installed app; the kept copy when offline.
  if (!HASHED.test(url.pathname)) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          event.waitUntil(keep(request, response.clone()));
          return response;
        })
        .catch(() =>
          caches.match(request).then((hit) => hit ?? Response.error()),
        ),
    );
    return;
  }

  // The built files: a content hash in their names, so a kept copy is always right.
  event.respondWith(
    caches.match(request).then(
      (hit) =>
        hit ??
        fetch(request).then((response) => {
          event.waitUntil(keep(request, response.clone()));
          return response;
        }),
    ),
  );
});
