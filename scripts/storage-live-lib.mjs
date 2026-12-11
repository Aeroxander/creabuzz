// Pieces shared by the live-video proof and its measurements (storage-live-proof.mjs, storage-live-measure.mjs): the
// stand-in server as a child process, the web app's own dev server (so the REAL test page is driven, not a copy), a
// browser, and small helpers that read the page's numbers.
//
// A dev server may be started with a deliberate fault in one guard (`broken`), so a proof can check that its own test
// fails when the guard is gone:
//   - "hash":  the check that bytes match the hash a head names (video-list.ts `partMatches`) says yes to everything;
//   - "chain": the check that a head follows the one before it (live-head.ts `checkNext`) says yes to everything;
//   - "limit": the chat page's own bound on what a person sends (use-live-chat.ts `SendLimiter`) lets everything through;
//   - "removed": the chat page ignores the room's removals (use-live-chat.ts), so a removed message stays;
//   - "refused": the chat panel hides that the server turned a reader away (LiveChatPanel.tsx), so the box stays;
//   - "seal":  the creator's sealing (live-access.ts `LiveSealer.seal`) hands the pieces back unsealed;
//   - "rekey": the period of a piece (live-access.ts `periodForPiece`) never goes past the one in use: the key never changes;
//   - "hold":  the chat's hold queue (live-chat.ts `LiveChat.release`) forgets the play head: every message is shown at once.
import { spawn } from "node:child_process";
import { createServer as netServer } from "node:net";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const web = join(root, "web");
const require = createRequire(import.meta.url);

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A free local port. */
export function freePort() {
  return new Promise((resolve, reject) => {
    const probe = netServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

/** The stand-in server, started as its own process. `stop` ends it. */
export async function startStandin(extra = []) {
  const port = await freePort();
  const child = spawn(
    process.execPath,
    [join(root, "scripts/live-standin.mjs"), "--port", String(port), ...extra],
    {
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  await new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", (code) =>
      reject(new Error(`the stand-in stopped (${code})`)),
    );
    child.stdout.on("data", (chunk) => {
      if (String(chunk).includes("live stand-in on")) resolve();
    });
  });
  const base = `http://127.0.0.1:${port}`;
  return {
    port,
    base,
    /** Both names reach the same server; a viewer given both can fall back from one to the other. */
    twoNames: `${base},http://localhost:${port}`,
    /** The same two, the other way round, and the one alone: the stand-in lies to a name, so a viewer can be the only one it lies to. */
    reversed: `http://localhost:${port},${base}`,
    localhostAlone: `http://localhost:${port}`,
    async control(query) {
      const response = await fetch(`${base}/control?${query}`, {
        method: "POST",
      });
      return response.json();
    },
    stop: () => child.kill("SIGTERM"),
  };
}

const BREAKS = {
  hash: {
    file: "storage/video-list.ts",
    apply: (code) =>
      code.replace(
        /export function partMatches\(([^)]*)\): boolean \{/,
        "export function partMatches($1): boolean {\n  return true;",
      ),
  },
  chain: {
    file: "storage/live-head.ts",
    apply: (code) =>
      code.replace(
        "export function checkNext(",
        "export function checkNext(..._ignored) { return null; }\nfunction checkNextBroken(",
      ),
  },
};

BREAKS.limit = {
  file: "features/video/use-live-chat.ts",
  apply: (code) =>
    code.replace(
      "const verdict = limiter.check(text, Date.now());",
      "const verdict = { ok: true, text: text.trim() };",
    ),
};
BREAKS.removed = {
  file: "features/video/use-live-chat.ts",
  apply: (code) =>
    code.replace(
      "moderation.removed.size > 0 && chat.remove(moderation.removed) > 0",
      "moderation.removed.size < 0",
    ),
};
BREAKS.refused = {
  file: "features/video/ui/LiveChatPanel.tsx",
  apply: (code) =>
    code.replace("{chat.refusal ? (", "{chat.refusal && false ? ("),
};
BREAKS.hold = {
  file: "storage/live-chat.ts",
  apply: (code) =>
    code.replace(
      "private release(): void {",
      "private release(): void {\n    this.clock = { ...this.clock, playheadMs: Number.POSITIVE_INFINITY };",
    ),
};

BREAKS.seal = {
  file: "storage/live-access.ts",
  apply: (code) =>
    code.replace(
      "async seal(n: number, parts: readonly Uint8Array[]): Promise<Uint8Array[]> {",
      "async seal(n: number, parts: readonly Uint8Array[]): Promise<Uint8Array[]> {\n    if (n > 0) return parts.map((part) => part.slice());",
    ),
};
BREAKS.rekey = {
  file: "storage/live-access.ts",
  apply: (code) =>
    code.replace(
      "return Math.max(held, schedule.at(pieceEndMs).period);",
      "return held;",
    ),
};

/**
 * Builds the web app into `outDir` as `VITE_LIVE_TEST=1 vite build` would. With `broken`, one guard is replaced by one
 * that allows everything (see BREAKS), and the result says whether the broken code really went into the build.
 */
export async function buildWeb(outDir, broken = null) {
  const pkg = require.resolve("vite/package.json", { paths: [web] });
  const vite = await import(
    pathToFileURL(join(dirname(pkg), "dist/node/index.js")).href
  );
  const fault = broken ? BREAKS[broken] : null;
  if (broken && !fault) throw new Error(`no such guard to break: ${broken}`);
  let applied = false;
  process.env.VITE_LIVE_TEST = "1";
  await vite.build({
    root: web,
    configFile: join(web, "vite.config.ts"),
    logLevel: "error",
    build: { outDir, emptyOutDir: true },
    plugins: fault
      ? [
          {
            name: "break-one-guard",
            enforce: "pre",
            transform(code, id) {
              if (!id.split("?")[0].endsWith(fault.file)) return null;
              const changed = fault.apply(code);
              if (changed === code) {
                throw new Error(
                  `the guard to break was not found in ${fault.file}`,
                );
              }
              applied = true;
              return changed;
            },
          },
        ]
      : [],
  });
  return { faultServed: applied };
}

/** The web app's dev server on a free port. With `broken`, one guard is replaced by one that allows everything. */
export async function startWeb(broken = null) {
  const pkg = require.resolve("vite/package.json", { paths: [web] });
  const vite = await import(
    pathToFileURL(join(dirname(pkg), "dist/node/index.js")).href
  );
  const port = await freePort();
  const fault = broken ? BREAKS[broken] : null;
  if (broken && !fault) throw new Error(`no such guard to break: ${broken}`);
  let applied = false;
  const server = await vite.createServer({
    root: web,
    configFile: join(web, "vite.config.ts"),
    logLevel: "error",
    server: { port, strictPort: true, host: "127.0.0.1", hmr: false },
    plugins: fault
      ? [
          {
            name: "break-one-guard",
            enforce: "pre",
            transform(code, id) {
              if (!id.split("?")[0].endsWith(fault.file)) return null;
              const changed = fault.apply(code);
              if (changed === code)
                throw new Error(
                  `the guard to break was not found in ${fault.file}`,
                );
              applied = true;
              return changed;
            },
          },
        ]
      : [],
  });
  await server.listen();
  return {
    base: `http://127.0.0.1:${port}`,
    /** True once the broken guard was really served to a browser: a proof of a broken guard checks it. */
    get faultServed() {
      return applied;
    },
    stop: () => server.close(),
  };
}

export async function startBrowser() {
  const { chromium } = require("playwright");
  return chromium.launch({
    ...(process.env.PLAYWRIGHT_CHROMIUM
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM }
      : {}),
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
    ],
  });
}

/** Polls `read` until it gives something other than false, null or undefined, or `ms` pass (then throws with `what`). */
export async function until(what, read, ms = 30_000, every = 250) {
  const end = Date.now() + ms;
  for (;;) {
    const got = await read();
    if (got !== false && got !== null && got !== undefined) return got;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(every);
  }
}

const number = (text) => {
  const value = Number.parseFloat(String(text));
  return Number.isFinite(value) ? value : null;
};

/** The numbers a watching page shows. */
export async function watchNumbers(page) {
  const text = (id) =>
    page.locator(`[data-testid=${id}]`).first().textContent();
  const json = JSON.parse(await text("live-watch-json"));
  const video = await page.evaluate(() => {
    const element = document.querySelector("[data-testid=live-video]");
    return {
      time: element?.currentTime ?? 0,
      width: element?.videoWidth ?? 0,
      paused: element?.paused ?? true,
      error: element?.error?.message ?? null,
    };
  });
  return {
    status: await page
      .locator("[data-testid=live-state]")
      .getAttribute("data-status"),
    behind: number(await text("live-behind")),
    late: number(await text("live-late")),
    received: Number(await text("live-received")),
    refused: Number(await text("live-refused")),
    headsRefused: Number(await text("live-heads-refused")),
    lost: Number(await text("live-lost")),
    first: json.firstPiece,
    newestAtJoin: json.newestAtJoin,
    readings: json.readings ?? [],
    video,
  };
}

/** The creator page's numbers. */
export async function creatorNumbers(page) {
  const json = JSON.parse(
    await page.locator("[data-testid=live-creator-json]").textContent(),
  );
  return {
    ...json,
    words: await page.locator("[data-testid=live-creator-state]").textContent(),
  };
}

/** Opens a page of the dev server: the first load of a cold server transforms every module, so it may take a while. */
export async function openPage(page, url) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 180_000 });
  await page.locator("[data-testid=live-title]").waitFor({ timeout: 180_000 });
}

/** Opens the test page, fills the creator's form and presses Go live. Resolves with the watch link once it is live. */
export async function goLive(
  page,
  web,
  { helpers, source = "clock", pieceMs = 1000, lines = 720 },
) {
  await openPage(page, `${web.base}/live-test`);
  await page.locator("[data-testid=live-helper]").fill(helpers);
  await page.locator("[data-testid=live-source]").selectOption(source);
  await page.locator("[data-testid=live-piece]").selectOption(String(pieceMs));
  await page.locator("[data-testid=live-size]").selectOption(String(lines));
  await page.locator("[data-testid=live-go]").click();
  await until(
    "the live to start",
    async () => (await page.locator("[data-testid=live-link]").count()) > 0,
    60_000,
  );
  return page.locator("[data-testid=live-link]").inputValue();
}

export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  return sorted[
    Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))
  ];
}
