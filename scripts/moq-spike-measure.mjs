#!/usr/bin/env node
// Paint-to-decode delay of the live video over the HTTP path (what ships) and over Media over QUIC (the spike), taken the
// same way for all paths: the creator page paints the test picture with a clock burned into it (the clock is stamped at
// canvas paint time) and encodes it; a viewer page in the same headless Chromium reads the clock back from the decoded
// frame on screen every 250 ms and says how late it is (docs/next-version/MOQ-SPIKE.md; the same reading as
// `storage-live-measure.mjs`, `clock-code.ts`). It is NOT glass to glass: there is no camera capture and no display
// scan-out in it, and a real glass-to-glass figure is typically 100 to 300 ms higher (not measured). Scripts only.
//
//   node scripts/moq-spike-measure.mjs [--only http-1000-2,moq-pieces-1000-2] [--seconds 60] [--lines 720]
//        [--shape none|bad] [--loss <percent>] [--joins 1] [--repeat 1] [--out <file>] [--list]
// `--joins N` splits the window over N separate viewers that join one after the other (a viewer's delay depends on where in a
// piece it joined, so a single join can sit anywhere in a one-piece range). `--repeat R` runs the whole list R times, one
// pass after another (so the cases of a pair sit next to each other in time and machine load drifts across both alike);
// the unit that is summarised is the median of one join, and the spread across joins and passes is what is reported.
//
// A case is  <path>-<piece ms>-<hold>  where path is one of
//   http         the shipped viewer (head-driven, checks the signed head chain and every piece's hash, holds `hold` pieces)
//   httpspike    the CONTROL: the same HTTP pieces played by the spike's own bare player (moq-spike-browser.mjs), the same
//                player the MoQ rows use, so http vs httpspike is the shipped viewer against the bare one and httpspike vs
//                moq-pieces is the transport alone
//   moq-pieces   whole pieces over MoQ into the bare player
//   moq-frames   every frame as it is made, over MoQ, into the bare player
// and hold is how many pieces the viewer loads before it plays (the shipped viewer holds 2; for frames it is a number of
// milliseconds instead). The MoQ and httpspike paths skip head signing, chain checks and hash checks against a head.
// `--shape bad` puts 200 ms of round trip time, 3 % loss (or `--loss`) and a 2 Mbit/s limit on the viewer's path to the
// server (see `moq-spike-shaper.mjs` for how, and what that favours); the publisher's path is never shaped.
//
// Needs the work directory (`SPIKE_MOQ_WORK`, default $TMPDIR/moq-spike) set up as docs/next-version/TRY-IT.md says: the stock
// relay binary in relay/bin, and `@moq/net` + `esbuild` installed in it.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { onTeardown } from "./moq-spike-cleanup.mjs";
import {
  buildBrowserBundle,
  makeCert,
  relayBinary,
  sleep,
  startRelay,
  median,
  workDir,
} from "./moq-spike-lib.mjs";
import { startPublishing } from "./moq-spike-publish.mjs";
import { dropTcpPort, tcpShaper, udpShaper } from "./moq-spike-shaper.mjs";
import {
  creatorNumbers,
  freePort,
  goLive,
  startBrowser,
  startStandin,
  until,
} from "./storage-live-lib.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

const BAD = { delayMs: 100, lossPct: 3, rateBps: 2_000_000, queueMs: 400 };
const round2 = (x) => Math.round(x * 100) / 100;

/** The web app's dev server, with the viewer's hold (pieces loaded before play) set to `hold`. */
async function startWebHold(hold) {
  const web = join(root, "web");
  const pkg = require.resolve("vite/package.json", { paths: [web] });
  const vite = await import(
    pathToFileURL(join(dirname(pkg), "dist/node/index.js")).href
  );
  const port = await freePort();
  const server = await vite.createServer({
    root: web,
    configFile: join(web, "vite.config.ts"),
    logLevel: "error",
    server: { port, strictPort: true, host: "127.0.0.1", hmr: false },
    plugins: [
      {
        name: "spike-hold",
        enforce: "pre",
        transform(code, id) {
          if (!id.split("?")[0].endsWith("storage/live-session.ts"))
            return null;
          const changed = code.replace(/edgeHold: 2,/, `edgeHold: ${hold},`);
          if (changed === code && hold !== 2) {
            throw new Error("edgeHold: 2 was not found in live-session.ts");
          }
          return changed;
        },
      },
    ],
  });
  await server.listen();
  return { base: `http://127.0.0.1:${port}`, stop: () => server.close() };
}

/** CPU seconds (user + system) a process has used, from /proc. */
function procCpuSeconds(pid) {
  const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
  const f = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  return (Number(f[11]) + Number(f[12])) / 100;
}
function procRssMb(pid) {
  const m = /VmRSS:\s+(\d+) kB/.exec(
    readFileSync(`/proc/${pid}/status`, "utf8"),
  );
  return m ? Math.round(Number(m[1]) / 1024) : null;
}

/** Runs in a page: reads the clock in `selector`'s video every `every` ms. */
function samplerIn() {
  return async ({ selector, every }) => {
    const { readClock, lateByMs } = await import(
      "/src/features/video/lib/clock-code.ts"
    );
    const out = { readings: [], first: null };
    const probe = document.createElement("canvas");
    setInterval(() => {
      const video = document.querySelector(selector);
      if (!video || video.readyState < 2 || !video.videoWidth) return;
      try {
        if (probe.width !== video.videoWidth) {
          probe.width = video.videoWidth;
          probe.height = video.videoHeight;
        }
        const pen = probe.getContext("2d", { willReadFrequently: true });
        pen.drawImage(video, 0, 0);
        const shown = readClock(
          pen.getImageData(0, 0, probe.width, probe.height),
        );
        if (shown === null) return;
        out.first ??= Date.now();
        out.readings.push([Date.now(), lateByMs(shown, Date.now()) / 1000]);
      } catch {}
    }, every);
    globalThis.__sampler = out;
  };
}

/** Trims the settling time and gives the delay readings (seconds) of a run. */
function windowOf(readings, firstAt, warmMs, seconds) {
  return readings
    .filter(
      ([at]) =>
        at >= firstAt + warmMs && at <= firstAt + warmMs + seconds * 1000,
    )
    .map(([, late]) => late);
}

/** A tiny local page server for the bare viewers: Chromium refuses WebTransport (and a mixed fetch) from a page it made up. */
async function servePage() {
  // A page from a loopback server of our own: Chromium refuses WebTransport to a local address from a page it does
  // not know to be local (local network access checks), which a page it made up with `route.fulfill` is.
  const server = createServer((_, res) => {
    res.setHeader("content-type", "text/html");
    res.end("<!doctype html><video id=v muted playsinline></video>");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${server.address().port}/`,
    close: () => server.close(),
  };
}

/**
 * One join of a bare viewer (`moqSpike.viewer` or `moqSpike.httpViewer`) in its own page: from the call to the first picture
 * whose clock could be read, then the settling time and the window of readings.
 */
async function bareJoin(browser, pages, bundle, kind, arg, window) {
  const page = await browser.newPage();
  try {
    page.on("pageerror", (e) => console.error("viewer page:", e.message));
    page.on("console", (m) => {
      if (m.type() === "error") console.error("viewer console:", m.text());
    });
    await page.goto(pages.url);
    await page.evaluate(bundle.code);
    const started = Date.now();
    await page.evaluate(
      async ({ kind, arg }) => {
        const v = document.getElementById("v");
        globalThis.__v = await globalThis.moqSpike[kind]({ ...arg, video: v });
      },
      { kind, arg },
    );
    const first = await until(
      "a picture",
      () =>
        page.evaluate(() => {
          const s = globalThis.__v.state;
          if (s.error) throw new Error(s.error);
          return s.readings.length > 0 ? s.readings[0][0] : null;
        }),
      60_000,
    );
    const warm = 4000;
    await sleep(warm + window * 1000 + 500);
    const state = await page.evaluate(() => globalThis.__v.state);
    const mine = windowOf(state.readings, first, warm, window);
    await page.evaluate(() => globalThis.__v.stop());
    return { joinMs: first - started, readings: mine, state };
  } finally {
    await page.close().catch(() => {});
  }
}

async function runHttp(c, o, env) {
  const bad = { ...BAD, lossPct: o.loss ?? BAD.lossPct };
  const standin = await startStandin();
  const web = await startWebHold(c.hold);
  const browser = await startBrowser();
  const pages = c.spike ? await servePage() : null;
  let undoLoss = null;
  let shaper = null;
  const close = async () => {
    // Everything that is not a browser first, in one go: a signal's handler waits for none of it.
    undoLoss?.();
    shaper?.stop();
    pages?.close();
    web.stop();
    standin.stop();
    await browser.close().catch(() => {});
  };
  const off = onTeardown(close);
  try {
    const creator = await browser.newPage();
    // 500 ms pieces are not on the test page's list: add the option as the select appears (the page takes any whole number
    // of milliseconds). An init script runs before the page's own, on every load, so `goLive`'s fresh load has it too.
    if (c.pieceMs !== 1000 && c.pieceMs !== 2000) {
      await creator.addInitScript((ms) => {
        const add = () => {
          const select = document.querySelector("[data-testid=live-piece]");
          if (!select || select.querySelector(`option[value="${ms}"]`)) return;
          const option = document.createElement("option");
          option.value = String(ms);
          option.textContent = `${ms} ms`;
          select.append(option);
        };
        new MutationObserver(add).observe(document, {
          childList: true,
          subtree: true,
        });
      }, c.pieceMs);
    }
    const link = await goLive(creator, web, {
      helpers: standin.base,
      pieceMs: c.pieceMs,
      lines: o.lines,
    });
    await until(
      "ten pieces",
      async () => (await creatorNumbers(creator)).sent.pieces >= 8,
      90_000,
    );
    let watch = link;
    let helperBase = standin.base;
    if (o.shape === "bad") {
      const port = await freePort();
      shaper = await tcpShaper({
        listenPort: port,
        target: { host: "127.0.0.1", port: standin.port },
        delayMs: bad.delayMs,
        rateBps: bad.rateBps,
        queueMs: bad.queueMs,
      });
      if (bad.lossPct > 0) {
        try {
          undoLoss = dropTcpPort(port, bad.lossPct);
        } catch (error) {
          c.note = `loss not applied: ${error.message}`;
        }
      }
      helperBase = `http://127.0.0.1:${port}`;
      watch = link.replaceAll(
        encodeURIComponent(standin.base),
        encodeURIComponent(helperBase),
      );
      if (watch === link) {
        watch = link.replaceAll(standin.base, helperBase);
      }
      if (watch === link)
        throw new Error(`could not point the link at the shaper: ${link}`);
    }
    const joins = [];
    let lostPieces = 0;
    const window = o.seconds / o.joins;
    for (let j = 0; j < o.joins; j++) {
      if (c.spike) {
        const session = new URL(watch).searchParams.get("watch");
        const got = await bareJoin(
          browser,
          pages,
          env.bundle,
          "httpViewer",
          { base: helperBase, session, holdPieces: c.hold },
          window,
        );
        joins.push({
          joinMs: got.joinMs,
          bootMs: null,
          readings: got.readings,
          median: median(got.readings),
          stalls: got.state.stalls,
          jumps: got.state.jumps,
          error: got.state.error,
        });
        continue;
      }
      const viewer = await browser.newPage();
      const started = Date.now();
      await viewer.goto(watch, {
        waitUntil: "domcontentloaded",
        timeout: 180_000,
      });
      await viewer
        .locator("[data-testid=live-title]")
        .waitFor({ timeout: 180_000 });
      const bootMs = Date.now() - started;
      await viewer.evaluate(samplerIn(), {
        selector: "[data-testid=live-video]",
        every: 250,
      });
      const first = await until(
        "a picture",
        () => viewer.evaluate(() => globalThis.__sampler.first),
        60_000,
      );
      const warm = 4000;
      await sleep(warm + window * 1000 + 500);
      const got = await viewer.evaluate(() => globalThis.__sampler);
      lostPieces += await viewer.evaluate(() =>
        Number(
          document.querySelector("[data-testid=live-lost]")?.textContent ?? 0,
        ),
      );
      const mine = windowOf(got.readings, first, warm, window);
      joins.push({
        joinMs: first - started,
        bootMs,
        readings: mine,
        median: median(mine),
      });
      await viewer.close();
    }
    await creator
      .locator("[data-testid=live-end]")
      .click()
      .catch(() => {});
    const bare = joins.some((x) => x.stalls !== undefined);
    return {
      joins,
      extra: bare
        ? `stalls ${joins.reduce((n, x) => n + (x.stalls ?? 0), 0)}, jumps ${joins.reduce((n, x) => n + (x.jumps ?? 0), 0)}, error ${joins.find((x) => x.error)?.error ?? "none"}`
        : `lost pieces ${lostPieces}`,
    };
  } finally {
    off();
    await close();
  }
}

async function runMoq(c, o, env) {
  const bad = { ...BAD, lossPct: o.loss ?? BAD.lossPct };
  const web = await startWebHold(2);
  const browser = await startBrowser();
  const pages = await servePage();
  let shaper = null;
  const close = async () => {
    shaper?.stop();
    pages.close();
    web.stop();
    await browser.close().catch(() => {});
  };
  const off = onTeardown(close);
  try {
    const name = `spike-${c.id}-${Date.now()}`;
    const pub = await startPublishing(browser, web, {
      relay: env.relay.url,
      name,
      pieceMs: c.pieceMs,
      lines: o.lines,
      mode: c.mode,
      bundle: env.bundle,
      cert: env.cert,
    });
    // Let the publisher run for a while first, so the viewer joins an old stream, as a real one does.
    await until(
      "pieces published",
      async () => ((await pub.report()).sent.groups ?? 0) >= 8,
      90_000,
    );
    await sleep(2000);
    let url = env.relay.url;
    if (o.shape === "bad") {
      const port = await freePort();
      shaper = await udpShaper({
        listenPort: port,
        target: { host: "127.0.0.1", port: env.relay.port },
        ...bad,
      });
      url = `https://127.0.0.1:${port}/anon`;
    }
    const joins = [];
    const states = [];
    const cpuBefore = procCpuSeconds(env.relay.pid);
    const window = o.seconds / o.joins;
    for (let j = 0; j < o.joins; j++) {
      const holdMs = c.mode === "pieces" ? c.hold * c.pieceMs : c.hold;
      const got = await bareJoin(
        browser,
        pages,
        env.bundle,
        "viewer",
        { url, cert: env.cert, name, holdMs },
        window,
      );
      joins.push({
        joinMs: got.joinMs,
        bootMs: null,
        readings: got.readings,
        median: median(got.readings),
      });
      states.push(got.state);
    }
    const state = {
      ...states[states.length - 1],
      stalls: states.reduce((n, x) => n + x.stalls, 0),
      jumps: states.reduce((n, x) => n + x.jumps, 0),
      hashes: states.flatMap((x) => x.hashes),
    };
    const sent = await pub.report();
    const cpuAfter = procCpuSeconds(env.relay.pid);
    const theirs = new Set(sent.hashes);
    const same =
      c.mode === "pieces"
        ? `bytes identical ${state.hashes.filter((h) => theirs.has(h)).length}/${state.hashes.length} pieces`
        : "";
    await pub.stop();
    return {
      joins,
      extra: `stalls ${state.stalls}, jumps ${state.jumps}, groups ${state.groups}, error ${state.error ?? "none"}; ${state.transport} ${state.version}; sent ${sent.sent.groups} groups ${sent.sent.bytes} B; ${same}; relay cpu ${(cpuAfter - cpuBefore).toFixed(1)} s, rss ${procRssMb(env.relay.pid)} MB${shaper ? `; shaper dropped ${shaper.stats.downDropped} of ${shaper.stats.downSent + shaper.stats.downDropped} down datagrams` : ""}`,
    };
  } finally {
    off();
    await close();
  }
}

function parseCase(id) {
  const [kind, mode, pieceMs, hold] = id.split("-");
  if (kind === "http" || kind === "httpspike") {
    return {
      id,
      path: "http",
      spike: kind === "httpspike",
      pieceMs: Number(mode),
      hold: Number(pieceMs),
    };
  }
  return {
    id,
    path: "moq",
    mode,
    pieceMs: Number(pieceMs),
    hold: Number(hold),
  };
}

// Each HTTP case is followed by its control and its MoQ counterpart, so a pair sits next to each other in a pass.
const ALL = [
  "http-1000-2",
  "httpspike-1000-2",
  "moq-pieces-1000-2",
  "http-1000-1",
  "httpspike-1000-1",
  "moq-pieces-1000-1",
  "http-500-2",
  "httpspike-500-2",
  "moq-pieces-500-2",
  "http-500-1",
  "httpspike-500-1",
  "moq-pieces-500-1",
  "moq-frames-1000-100",
  "moq-frames-500-100",
];

function argv() {
  const a = process.argv.slice(2);
  const o = {
    seconds: 60,
    lines: 720,
    shape: "none",
    loss: null,
    only: ALL,
    list: false,
    joins: 1,
    repeat: 1,
    out: null,
    child: null,
    result: null,
  };
  for (let i = 0; i < a.length; i++) {
    if (a[i] === "--list") o.list = true;
    else if (a[i] === "--only") o.only = a[++i].split(",");
    else if (a[i] === "--seconds") o.seconds = Number(a[++i]);
    else if (a[i] === "--lines") o.lines = Number(a[++i]);
    else if (a[i] === "--shape") o.shape = a[++i];
    else if (a[i] === "--loss") o.loss = Number(a[++i]);
    else if (a[i] === "--joins") o.joins = Number(a[++i]);
    else if (a[i] === "--repeat") o.repeat = Number(a[++i]);
    else if (a[i] === "--out") o.out = a[++i];
    else if (a[i] === "--child") o.child = a[++i];
    else if (a[i] === "--result") o.result = a[++i];
  }
  return o;
}

/** Median, lowest and highest of the numbers, to 2 places, as text. */
function spread(values) {
  if (values.length === 0) return "–";
  return `${median(values).toFixed(2)} (${Math.min(...values).toFixed(2)} to ${Math.max(...values).toFixed(2)})`;
}

const o = argv();
if (o.list) {
  console.log(ALL.join("\n"));
  process.exit(0);
}
const dir = workDir();

/**
 * Runs ONE case in this process and writes `{ note, result }` to `o.result`. Every case runs in a process of its own (the
 * parent below starts it): a long list in one process grew past 9 GB (the dev server of the web app started once per case
 * is the suspect; not isolated), and a case that dies must not take the others with it.
 */
async function childMain() {
  const env = { cert: makeCert(dir).pem };
  const c = parseCase(o.child);
  let relay = null;
  const closeRelay = (hard) => relay?.stop(hard === true);
  const offRelay = onTeardown(closeRelay);
  let r;
  try {
    if (c.path === "moq" || c.spike) {
      env.bundle = await buildBrowserBundle(dir);
    }
    if (c.path === "moq") {
      relay = await startRelay({
        bin: relayBinary(dir),
        dir,
        port: await freePort(),
      });
      env.relay = relay;
    }
    try {
      r =
        c.path === "http" ? await runHttp(c, o, env) : await runMoq(c, o, env);
    } catch (error) {
      r = { error: String(error?.stack ?? error), joins: [] };
    }
  } finally {
    offRelay();
    await closeRelay();
  }
  writeFileSync(o.result, JSON.stringify({ note: c.note, result: r }));
}

if (o.child) {
  await childMain();
  process.exit(0);
}

/** Runs one case in a child process; resolves with its `{ note, result }`. */
function runInChild(id, pass) {
  const result = join(dir, `case-${process.pid}-${pass}-${id}.json`);
  const args = [
    fileURLToPath(import.meta.url),
    "--child",
    id,
    "--result",
    result,
    "--seconds",
    String(o.seconds),
    "--lines",
    String(o.lines),
    "--shape",
    o.shape,
    "--joins",
    String(o.joins),
    ...(o.loss === null ? [] : ["--loss", String(o.loss)]),
  ];
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      stdio: ["ignore", "inherit", "inherit"],
    });
    // A signal to this script goes on to the case, which stops its own relay, browser and loss rules.
    const off = onTeardown(
      () =>
        new Promise((done) => {
          child.once("exit", done);
          child.kill("SIGTERM");
          setTimeout(() => child.kill("SIGKILL"), 4000).unref();
        }),
    );
    child.on("exit", (code, signal) => {
      off();
      let got = null;
      try {
        got = JSON.parse(readFileSync(result, "utf8"));
      } catch {}
      rmSync(result, { force: true });
      resolve(
        got ?? {
          note: undefined,
          result: {
            error: `the case ended without a result (${code ?? signal})`,
            joins: [],
          },
        },
      );
    });
  });
}

/** id -> { notes, runs: [{ pass, joins: [{ joinMs, median, readings }], extra, error }] } */
const rows = new Map(o.only.map((id) => [id, { id, runs: [] }]));
const out = o.out ?? join(dir, `last-run-${o.shape}.json`);
function save() {
  writeFileSync(
    out,
    `${JSON.stringify(
      {
        when: new Date().toISOString(),
        node: process.version,
        options: { ...o, child: undefined, result: undefined },
        note: "readings are seconds late, every 250 ms inside each join's window, rounded to 2 places; a join's median is the unit that is summarised",
        rows: [...rows.values()].map((row) => ({
          id: row.id,
          note: row.note,
          runs: row.runs.map((run) => ({
            pass: run.pass,
            error: run.error,
            extra: run.extra,
            joins: run.joins?.map((x) => ({
              joinMs: x.joinMs,
              bootMs: x.bootMs,
              median: x.median === null ? null : round2(x.median),
              readings: x.readings.map(round2),
            })),
          })),
        })),
      },
      null,
      1,
    )}\n`,
  );
}
try {
  for (let pass = 1; pass <= o.repeat; pass++) {
    for (const id of o.only) {
      process.stderr.write(
        `running ${id} (pass ${pass}/${o.repeat}, ${o.seconds} s in ${o.joins} joins, ${o.lines} lines, shape ${o.shape}${o.loss === null ? "" : `, loss ${o.loss} %`}) ...\n`,
      );
      const { note, result: r } = await runInChild(id, pass);
      const row = rows.get(id);
      row.note = note ?? row.note;
      row.runs.push({ pass, ...r });
      const medians = r.joins.map((x) => x.median);
      console.log(
        `| ${id} | pass ${pass} | join medians ${medians.map((x) => (x === null ? "–" : x.toFixed(2))).join(" ")} | join ${r.joins.length ? (median(r.joins.map((x) => x.joinMs)) / 1000).toFixed(2) : "–"} s | ${r.error ? `ERROR ${r.error.split("\n")[0]}` : (r.extra ?? "")}${note ? ` ${note}` : ""} |`,
      );
      save();
    }
  }
} finally {
  save();
}
console.log(
  "\n| case | passes | joins | median of join medians (lowest to highest) | median of pass medians (lowest to highest) | worst reading | first picture, s (median) |",
);
console.log("|---|---|---|---|---|---|---|");
for (const row of rows.values()) {
  const ok = row.runs.filter((r) => r.joins?.length);
  const joinMedians = ok
    .flatMap((r) => r.joins.map((x) => x.median))
    .filter((x) => x !== null);
  const passMedians = ok
    .map((r) => median(r.joins.flatMap((x) => x.readings)))
    .filter((x) => x !== null);
  const all = ok.flatMap((r) => r.joins.flatMap((x) => x.readings));
  console.log(
    `| ${row.id} | ${ok.length}/${row.runs.length} | ${joinMedians.length} | ${spread(joinMedians)} | ${spread(passMedians)} | ${all.length ? Math.max(...all).toFixed(2) : "–"} | ${ok.length ? (median(ok.flatMap((r) => r.joins.map((x) => x.joinMs))) / 1000).toFixed(2) : "–"} |`,
  );
}
console.log(`\nraw readings: ${out}`);
