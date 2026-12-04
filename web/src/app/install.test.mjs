// The web app is installable and opens offline: the page names the manifest and icons, the manifest is complete and
// its files exist, and the service worker (public/sw.js, loaded as the browser loads it, in an isolated context with a
// fake worker scope) keeps only the shell. Every read and write to the server goes past it to the network.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import vm from "node:vm";

const WEB = join(import.meta.dirname, "..", "..");
const PUBLIC = join(WEB, "public");
const INDEX = readFileSync(join(WEB, "index.html"), "utf8");
const MANIFEST = JSON.parse(
  readFileSync(join(PUBLIC, "assets", "manifest.webmanifest"), "utf8"),
);
const WORKER = readFileSync(join(PUBLIC, "sw.js"), "utf8");
const MAIN = readFileSync(join(WEB, "src", "main.tsx"), "utf8");
const ORIGIN = "https://app.example";

/** A public path (`/assets/x.png`) to its file in public/. */
const publicFile = (path) => join(PUBLIC, ...path.split("/").filter(Boolean));

test("the page names the manifest, the home-screen icon and the title, under /assets/", () => {
  assert.match(
    INDEX,
    /<link rel="manifest" href="\/assets\/manifest\.webmanifest" \/>/,
  );
  const touch = INDEX.match(/<link rel="apple-touch-icon" href="([^"]+)"/);
  assert.ok(touch, "an apple-touch-icon");
  assert.ok(touch[1].startsWith("/assets/"), "served as a file by the relay");
  assert.ok(existsSync(publicFile(touch[1])), `${touch[1]} exists`);
  assert.match(INDEX, /name="apple-mobile-web-app-title" content="Creaton"/);
  const policy = INDEX.match(
    /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/,
  );
  assert.ok(policy, "a document policy");
  assert.match(policy[1], /worker-src 'self'/);
  assert.match(policy[1], /manifest-src 'self'/);
});

test("the manifest opens the whole site full-screen, in the page's colour, with icons that exist", () => {
  assert.equal(MANIFEST.name, "Creaton");
  assert.equal(MANIFEST.start_url, "/");
  assert.equal(MANIFEST.scope, "/");
  assert.equal(MANIFEST.display, "standalone");
  const themeColor = INDEX.match(/name="theme-color" content="([^"]+)"/)?.[1];
  assert.equal(MANIFEST.theme_color, themeColor, "the same colour as the page");
  const sizes = MANIFEST.icons.map((icon) => `${icon.sizes}:${icon.purpose}`);
  for (const wanted of ["192x192:any", "512x512:any", "512x512:maskable"])
    assert.ok(sizes.includes(wanted), `an icon ${wanted}`);
  for (const icon of MANIFEST.icons) {
    assert.ok(icon.src.startsWith("/assets/"), icon.src);
    assert.ok(existsSync(publicFile(icon.src)), `${icon.src} exists`);
  }
});

test("the built app registers /sw.js, never in development", () => {
  assert.match(
    MAIN,
    /if \(import\.meta\.env\.PROD && "serviceWorker" in navigator\) \{\s+navigator\.serviceWorker\.register\("\/sw\.js"\)/,
  );
});

/** A response as a browser gives one from its own origin (`type` "basic"), and its copies too. */
function basic(response) {
  const clone = response.clone.bind(response);
  Object.defineProperty(response, "type", { value: "basic" });
  Object.defineProperty(response, "clone", { value: () => basic(clone()) });
  return response;
}

/** The worker file in a fake scope with a fake cache and network. */
function worker({ network }) {
  const handlers = {};
  const store = new Map();
  const fetched = [];
  const keyOf = (request) =>
    new URL(typeof request === "string" ? request : request.url, ORIGIN).href;
  const cache = {
    addAll: async (paths) => {
      for (const path of paths)
        store.set(keyOf(path), basic(new Response(`shell ${path}`)));
    },
    put: async (request, response) => {
      store.set(keyOf(request), response);
    },
    keys: async () => [...store.keys()].map((url) => new Request(url)),
    delete: async (request) => store.delete(keyOf(request)),
    match: async (request) => store.get(keyOf(request))?.clone(),
  };
  const caches = {
    open: async () => cache,
    keys: async () => [],
    delete: async () => true,
    match: async (request) => store.get(keyOf(request))?.clone(),
  };
  const scope = {
    addEventListener: (type, fn) => {
      handlers[type] = fn;
    },
    location: { origin: ORIGIN },
    clients: { claim: async () => undefined },
    skipWaiting: async () => undefined,
  };
  const fetch = async (request) => {
    fetched.push(keyOf(request));
    const answer = network(keyOf(request));
    if (answer === "offline") throw new TypeError("Failed to fetch");
    if (answer === "hang") return new Promise(() => {});
    return basic(answer);
  };
  // In a worker, `new Request("/")` is read against the worker's own address, as here.
  class WorkerRequest extends Request {
    constructor(input, init) {
      super(
        typeof input === "string" ? new URL(input, ORIGIN).href : input,
        init,
      );
    }
  }
  vm.runInContext(
    WORKER,
    vm.createContext({
      self: scope,
      caches,
      fetch,
      URL,
      Request: WorkerRequest,
      Response,
      AbortSignal,
    }),
  );
  /** Sends one request through the worker: what it answered (or null when it let the request pass) and what it waited on. */
  async function send(path, { method = "GET", mode = "cors" } = {}) {
    const url = new URL(path, ORIGIN).href;
    const waits = [];
    let answered = null;
    handlers.fetch({
      request: { url, method, mode },
      respondWith: (promise) => {
        answered = promise;
      },
      waitUntil: (promise) => waits.push(promise),
    });
    const response = answered ? await answered : null;
    await Promise.all(waits);
    return response;
  }
  return { handlers, store, fetched, send };
}

const page = (body = "<html>app</html>") =>
  new Response(body, { headers: { "content-type": "text/html" } });

test("the worker keeps the shell on install, and every SHELL file is one the build ships", async () => {
  const shell = WORKER.match(/const SHELL = \[([^\]]+)\]/)?.[1];
  assert.ok(shell, "a SHELL list");
  for (const path of shell.match(/"([^"]+)"/g).map((s) => s.slice(1, -1))) {
    if (path === "/") continue;
    assert.ok(existsSync(publicFile(path)), `${path} is in public/`);
  }
  const sw = worker({ network: () => page() });
  const waits = [];
  sw.handlers.install({ waitUntil: (promise) => waits.push(promise) });
  await Promise.all(waits);
  assert.ok(sw.store.has(`${ORIGIN}/`), "the page");
  assert.ok(sw.store.has(`${ORIGIN}/assets/manifest.webmanifest`));
});

test("reads and writes to the server pass the worker untouched", async () => {
  const sw = worker({ network: () => page() });
  for (const path of [
    "/query",
    "/info",
    "/communities",
    "/media/abc",
    "/api/x",
  ])
    assert.equal(await sw.send(path), null, `${path} goes to the network`);
  assert.equal(await sw.send("/assets/x.js", { method: "POST" }), null);
  assert.equal(await sw.send("https://other.example/assets/x.js"), null);
  assert.equal(sw.store.size, 0, "nothing cached");
});

test("a page loads from the network first and is kept as the offline shell; offline, the kept page opens", async () => {
  let online = true;
  const sw = worker({
    network: () => (online ? page("<html>v2</html>") : "offline"),
  });
  const fresh = await sw.send("/p/rhythm-0123456789abcdef", {
    mode: "navigate",
  });
  assert.equal(await fresh.text(), "<html>v2</html>");
  assert.ok(sw.store.has(`${ORIGIN}/`), "kept as the shell");
  online = false;
  const offline = await sw.send("/social", { mode: "navigate" });
  assert.equal(await offline.text(), "<html>v2</html>", "the kept page");
});

test("a server file opened as a page is never kept as the shell", async () => {
  const sw = worker({
    network: () =>
      new Response("{}", { headers: { "content-type": "application/json" } }),
  });
  await sw.send("/.well-known/nostr.json", { mode: "navigate" });
  assert.equal(sw.store.has(`${ORIGIN}/`), false);
});

test("built files come from the cache once kept; the manifest and icons go to the network first", async () => {
  const sw = worker({ network: () => new Response("file") });
  await sw.send("/assets/index-BX3aPc-r.js");
  await sw.send("/assets/index-BX3aPc-r.js");
  assert.equal(
    sw.fetched.filter((url) => url.endsWith("index-BX3aPc-r.js")).length,
    1,
    "a hashed file is fetched once",
  );
  await sw.send("/assets/manifest.webmanifest");
  await sw.send("/assets/manifest.webmanifest");
  assert.equal(
    sw.fetched.filter((url) => url.endsWith("manifest.webmanifest")).length,
    2,
    "an unhashed file is asked for every time, so an update reaches the installed app",
  );
});

test("the page names the files it loaded before the worker took over, and the worker keeps only built files it lacks", async () => {
  let online = true;
  const sw = worker({
    network: () => (online ? new Response("file") : "offline"),
  });
  const message = async (data) => {
    const waits = [];
    sw.handlers.message({ data, waitUntil: (promise) => waits.push(promise) });
    await Promise.all(waits);
  };
  await message({
    type: "keep-files",
    urls: [
      `${ORIGIN}/assets/index-BX3aPc-r.js`,
      `${ORIGIN}/assets/index-Cq9xYz12.css`,
      `${ORIGIN}/assets/theme-boot.js`,
      `${ORIGIN}/query`,
      "https://other.example/assets/index-BX3aPc-r.js",
      42,
    ],
  });
  assert.deepEqual(
    [...sw.store.keys()].sort(),
    [
      `${ORIGIN}/assets/index-BX3aPc-r.js`,
      `${ORIGIN}/assets/index-Cq9xYz12.css`,
    ],
    "only this site's built files",
  );
  await message({
    type: "keep-files",
    urls: [`${ORIGIN}/assets/index-BX3aPc-r.js`],
  });
  assert.equal(
    sw.fetched.filter((url) => url.endsWith("index-BX3aPc-r.js")).length,
    1,
    "a kept file is not fetched again",
  );
  online = false;
  await message({
    type: "keep-files",
    urls: [`${ORIGIN}/assets/later-Dd4eFg56.js`],
  });
  assert.equal(
    sw.store.has(`${ORIGIN}/assets/later-Dd4eFg56.js`),
    false,
    "offline: left for the next load to name again",
  );
  online = true;
  await message({ type: "other", urls: [`${ORIGIN}/assets/x-Aa1bCc2d.js`] });
  assert.equal(sw.store.has(`${ORIGIN}/assets/x-Aa1bCc2d.js`), false);
});

test("the built app names its loaded files to the worker when the worker takes over", () => {
  assert.match(
    MAIN,
    /navigator\.serviceWorker\.addEventListener\(\s*"controllerchange",\s*keepLoadedFiles,?\s*\)/,
  );
  assert.match(
    MAIN,
    /worker\.postMessage\(\{ type: "keep-files", urls, whole \}\)/,
  );
  assert.match(MAIN, /display-mode: standalone/);
});

test("opened from the home screen, the page reaches the screen's edges and the tab bar stays clear of the home indicator", () => {
  assert.match(INDEX, /name="viewport" content="[^"]*viewport-fit=cover/);
  const nav = readFileSync(join(WEB, "src", "app", "AppNav.tsx"), "utf8");
  assert.match(
    nav,
    /data-layout="phone"/,
    "the phone tab bar is in AppNav.tsx",
  );
  assert.match(nav, /pb-\[env\(safe-area-inset-bottom\)\]/);
});

test("opened from a home screen, the worker keeps the whole build from the list the build writes", async () => {
  const config = readFileSync(join(WEB, "vite.config.ts"), "utf8");
  assert.match(config, /fileName: "assets\/build-files\.json"/);
  assert.match(WORKER, /const BUILD_FILES = "\/assets\/build-files\.json"/);
  let online = true;
  const sw = worker({
    network: (url) => {
      if (!online) return "offline";
      if (url.endsWith("/assets/build-files.json"))
        return new Response(
          JSON.stringify([
            "/assets/index-BX3aPc-r.js",
            "/assets/Screen-Ee5fGh78.js",
            "/assets/index-Cq9xYz12.css",
          ]),
        );
      return new Response("file");
    },
  });
  const message = async (data) => {
    const waits = [];
    sw.handlers.message({ data, waitUntil: (promise) => waits.push(promise) });
    await Promise.all(waits);
  };
  await message({ type: "keep-files", urls: [], whole: false });
  assert.equal(sw.store.size, 0, "a browser tab keeps only what it loaded");
  await message({
    type: "keep-files",
    urls: [`${ORIGIN}/assets/index-BX3aPc-r.js`],
    whole: true,
  });
  assert.deepEqual(
    [...sw.store.keys()].sort(),
    [
      `${ORIGIN}/assets/Screen-Ee5fGh78.js`,
      `${ORIGIN}/assets/index-BX3aPc-r.js`,
      `${ORIGIN}/assets/index-Cq9xYz12.css`,
    ],
    "a screen never opened is kept too; the list itself is not",
  );
  online = false;
  await message({ type: "keep-files", urls: [], whole: true });
  assert.equal(sw.store.size, 3, "offline: nothing lost, nothing thrown");
});

test("the page's own files are kept first: a build list that never answers does not hold them up", async () => {
  const sw = worker({
    network: (url) =>
      url.endsWith("/assets/build-files.json") ? "hang" : new Response("file"),
  });
  sw.handlers.message({
    data: {
      type: "keep-files",
      urls: [`${ORIGIN}/assets/index-BX3aPc-r.js`],
      whole: true,
    },
    waitUntil: () => undefined,
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(
    sw.store.has(`${ORIGIN}/assets/index-BX3aPc-r.js`),
    "kept while the list is still on its way",
  );
  assert.match(WORKER, /signal: AbortSignal\.timeout\(BUILD_FILES_WAIT_MS\)/);
});
