#!/usr/bin/env node
// Delay through a chain of independent stock relays (docs/next-version/MOQ-NETWORK-SPIKE.md): the creator page's own encoder
// publishes into relay A, a viewer page joins at A (0 extra hops), at B (1 hop) or at C (2 hops), and reads the clock burned
// into the picture, as `moq-spike-measure.mjs` does (paint to decode; not glass to glass). The viewer is the earlier spike's
// bare player with the same hold and jump rules, so the rows are like for like with the table in MOQ-SPIKE.md.
//
//   node scripts/moq-network-measure.mjs [--only chain-0-pieces-1000-2,chain-1-pieces-1000-2] [--seconds 48] [--joins 4]
//        [--repeat 1] [--lines 720] [--hop-delay-ms 0] [--out <file>] [--list]
// `--hop-delay-ms N` puts N ms each way on every relay-to-relay link (a stand-in for distance; viewers and the creator are not
// delayed). The byte counts in such a run are not by operator (the delay's own address is in the way), so the byte columns
// print n/a there and the saved `bytes` must not be read: read only the delays, the CPU and the memory.
//
// Every pass line and the summary print what the tables of the document are made of: the join medians, `identical` (pieces the
// viewers received that equal one the creator sent, over all pieces received: the two numbers must be the same), the bytes on each
// link in KB/s (1 KB = 1,000 bytes: bytes between two addresses over the run's wall time, IP headers included; `client` is the
// browsers: the creator page and the viewers), the CPU share of each relay (3 decimals) and its memory.
//
// A case is  <shape>-<hops>-<mode>-<piece ms>-<hold>   shape: chain (B dials A, C dials B) or star (B and C dial A);
// hops: 0 (viewer on A), 1 (viewer on B), 2 (viewer on C, chain only); mode: pieces (whole pieces) or frames (every frame);
// hold: pieces the viewer loads before it plays (pieces) or milliseconds (frames). In a star "1" means the viewer is on C.
//
// Each case runs in a process of its own with its own three relays, browser and dev server, and a repeat runs the list again
// from the top (so the cases of a comparison sit next to each other in time), as the earlier spike does.
import { spawn } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { onTeardown } from "./moq-spike-cleanup.mjs";
import { buildBrowserBundle, median } from "./moq-spike-lib.mjs";
import { startPublishing } from "./moq-spike-publish.mjs";
import {
  cpuSeconds,
  delta,
  rssMb,
  sleep,
  startCounters,
  startTopology,
  waitForPeers,
  workDir,
} from "./moq-network-lib.mjs";
import { startBrowser, startWeb, until } from "./storage-live-lib.mjs";

const round2 = (x) => Math.round(x * 100) / 100;
const round3 = (x) => Math.round(x * 1000) / 1000;

const ALL = [
  // 1 s pieces, a two-piece buffer: the table of MOQ-SPIKE.md, now with hops
  "chain-0-pieces-1000-2",
  "chain-1-pieces-1000-2",
  "chain-2-pieces-1000-2",
  "star-1-pieces-1000-2",
  // 0.5 s pieces, a one-piece buffer
  "chain-0-pieces-500-1",
  "chain-1-pieces-500-1",
  "chain-2-pieces-500-1",
  // every frame as it is made
  "chain-0-frames-1000-100",
  "chain-1-frames-1000-100",
  "chain-2-frames-1000-100",
];

function parseCase(id) {
  const [shape, hops, mode, pieceMs, hold] = id.split("-");
  const viewerOn =
    hops === "0" ? "A" : shape === "star" ? "C" : hops === "1" ? "B" : "C";
  return {
    id,
    shape,
    hops: Number(hops),
    mode,
    pieceMs: Number(pieceMs),
    hold: Number(hold),
    viewerOn,
  };
}

function argv() {
  const a = process.argv.slice(2);
  const o = {
    seconds: 48,
    joins: 4,
    lines: 720,
    repeat: 1,
    only: ALL,
    out: null,
    child: null,
    result: null,
    list: false,
    hopDelayMs: 0,
  };
  for (let i = 0; i < a.length; i++) {
    if (a[i] === "--list") o.list = true;
    else if (a[i] === "--only") o.only = a[++i].split(",");
    else if (a[i] === "--seconds") o.seconds = Number(a[++i]);
    else if (a[i] === "--joins") o.joins = Number(a[++i]);
    else if (a[i] === "--lines") o.lines = Number(a[++i]);
    else if (a[i] === "--hop-delay-ms") o.hopDelayMs = Number(a[++i]);
    else if (a[i] === "--repeat") o.repeat = Number(a[++i]);
    else if (a[i] === "--out") o.out = a[++i];
    else if (a[i] === "--child") o.child = a[++i];
    else if (a[i] === "--result") o.result = a[++i];
  }
  return o;
}
const o = argv();
if (o.list) {
  console.log(ALL.join("\n"));
  process.exit(0);
}
const dir = workDir();

async function servePage() {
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

function windowOf(readings, firstAt, warmMs, seconds) {
  return readings
    .filter(
      ([at]) =>
        at >= firstAt + warmMs && at <= firstAt + warmMs + seconds * 1000,
    )
    .map(([, late]) => late);
}

/** One join of the bare viewer in its own page: the call to the first picture, then the settling time and the readings. */
async function join1(browser, pages, bundle, arg, window) {
  const page = await browser.newPage();
  try {
    page.on("pageerror", (e) => console.error("viewer page:", e.message));
    await page.goto(pages.url);
    await page.evaluate(bundle.code);
    const started = Date.now();
    await page.evaluate(async (arg) => {
      globalThis.__v = await globalThis.moqSpike.viewer({
        ...arg,
        video: document.getElementById("v"),
      });
    }, arg);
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

async function runCase(c) {
  const bundle = await buildBrowserBundle(dir);
  const top = await startTopology(c.shape, { hopDelayMs: o.hopDelayMs });
  const counters = startCounters();
  const web = await startWeb();
  const browser = await startBrowser();
  const pages = await servePage();
  const close = async () => {
    counters.stop();
    pages.close();
    web.stop();
    await browser.close().catch(() => {});
    await top.stop(true);
  };
  const off = onTeardown(close);
  try {
    await waitForPeers(top.B, 1);
    await waitForPeers(top.C, 1);
    const name = `net-${c.id}-${Date.now()}`;
    const pub = await startPublishing(browser, web, {
      relay: top.A.url,
      name,
      pieceMs: c.pieceMs,
      lines: o.lines,
      mode: c.mode,
      bundle,
      cert: top.A.cert,
    });
    await until(
      "pieces published",
      async () => ((await pub.report()).sent.groups ?? 0) >= 8,
      90_000,
    );
    await sleep(2000);
    const viewer = top[c.viewerOn];
    const holdMs = c.mode === "pieces" ? c.hold * c.pieceMs : c.hold;
    const window = o.seconds / o.joins;
    const cpu0 = Object.fromEntries(
      Object.entries(top.nodes).map(([k, n]) => [k, cpuSeconds(n.pid)]),
    );
    const bytes0 = counters.read();
    const t0 = Date.now();
    const joins = [];
    const states = [];
    for (let j = 0; j < o.joins; j++) {
      const got = await join1(
        browser,
        pages,
        bundle,
        { url: viewer.url, cert: viewer.cert, name, holdMs },
        window,
      );
      joins.push({
        joinMs: got.joinMs,
        readings: got.readings,
        median: median(got.readings),
      });
      states.push(got.state);
    }
    const wall = (Date.now() - t0) / 1000;
    const bytes = delta(counters.read(), bytes0);
    const cpu = Object.fromEntries(
      Object.entries(top.nodes).map(([k, n]) => [
        k,
        round3((cpuSeconds(n.pid) - cpu0[k]) / wall),
      ]),
    );
    const rss = Object.fromEntries(
      Object.entries(top.nodes).map(([k, n]) => [k, rssMb(n.pid)]),
    );
    const sent = await pub.report();
    const theirs = new Set(sent.hashes);
    const theirHashes = states.flatMap((s) => s.hashes);
    await pub.stop();
    return {
      joins,
      wallSeconds: round2(wall),
      cpuPerSecond: cpu,
      rssMb: rss,
      bytes,
      identical:
        c.mode === "pieces"
          ? `${theirHashes.filter((h) => theirs.has(h)).length}/${theirHashes.length}`
          : null,
      extra: `stalls ${states.reduce((n, s) => n + s.stalls, 0)}, jumps ${states.reduce((n, s) => n + s.jumps, 0)}, ${states[0].transport} ${states[0].version}, error ${states.find((s) => s.error)?.error ?? "none"}`,
    };
  } finally {
    off();
    await close();
  }
}

if (o.child) {
  const c = parseCase(o.child);
  let r;
  try {
    r = await runCase(c);
  } catch (error) {
    r = { error: String(error?.stack ?? error), joins: [] };
  }
  writeFileSync(o.result, JSON.stringify({ result: r }));
  process.exit(0);
}

function runInChild(id, pass) {
  const result = join(dir, `netcase-${process.pid}-${pass}-${id}.json`);
  const args = [
    fileURLToPath(import.meta.url),
    "--child",
    id,
    "--result",
    result,
    "--seconds",
    String(o.seconds),
    "--joins",
    String(o.joins),
    "--lines",
    String(o.lines),
    "--hop-delay-ms",
    String(o.hopDelayMs),
  ];
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      stdio: ["ignore", "inherit", "inherit"],
    });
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
          result: {
            error: `the case ended without a result (${code ?? signal})`,
            joins: [],
          },
        },
      );
    });
  });
}

const rows = new Map(o.only.map((id) => [id, { id, runs: [] }]));
const out = o.out ?? join(dir, "last-network-run.json");
function save() {
  writeFileSync(
    out,
    `${JSON.stringify(
      {
        when: new Date().toISOString(),
        node: process.version,
        options: { ...o, child: undefined, result: undefined },
        note: "readings are seconds late (paint to decode), every 250 ms inside each join's window; a join's median is the unit that is summarised. cpuPerSecond is the share of one core, 3 decimals. bytes are UDP bytes with IP headers between addresses of one computer, over the whole run of the joins (wallSeconds); with options.hopDelayMs above 0 they are not by operator and mean nothing.",
        rows: [...rows.values()].map((row) => ({
          id: row.id,
          runs: row.runs.map((run) => ({
            pass: run.pass,
            error: run.error,
            extra: run.extra,
            wallSeconds: run.wallSeconds,
            cpuPerSecond: run.cpuPerSecond,
            rssMb: run.rssMb,
            bytes: run.bytes,
            identical: run.identical,
            joins: run.joins?.map((x) => ({
              joinMs: x.joinMs,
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

/** Bytes per second of each link (1 KB = 1,000 bytes) over the run, for the pairs that carried at least 1 KB/s. */
function linkRates(run) {
  const out = {};
  for (const [pair, bytes] of Object.entries(run.bytes ?? {})) {
    const rate = bytes / run.wallSeconds / 1000;
    if (rate >= 1) out[pair] = Math.round(rate);
  }
  return out;
}
const linksText = (rates) =>
  Object.entries(rates)
    .map(([pair, kb]) => `${pair} ${kb}`)
    .join(", ") || "none";
const fixed = (x, n) => (x === null || x === undefined ? "–" : x.toFixed(n));

const spread = (v) =>
  v.length === 0
    ? "–"
    : `${median(v).toFixed(2)} (${Math.min(...v).toFixed(2)} to ${Math.max(...v).toFixed(2)})`;

try {
  for (let pass = 1; pass <= o.repeat; pass++) {
    for (const id of o.only) {
      process.stderr.write(
        `running ${id} (pass ${pass}/${o.repeat}, ${o.seconds} s in ${o.joins} joins)\n`,
      );
      const { result: r } = await runInChild(id, pass);
      rows.get(id).runs.push({ pass, ...r });
      console.log(
        `| ${id} | pass ${pass} | join medians ${r.joins.map((x) => (x.median === null ? "–" : x.median.toFixed(2))).join(" ")} | ${r.error ? `ERROR ${r.error.split("\n")[0]}` : r.extra} | identical ${r.identical ?? "n/a (frames)"} | cpu/s ${JSON.stringify(r.cpuPerSecond ?? {})} | rss MB ${JSON.stringify(r.rssMb ?? {})} | KB/s ${o.hopDelayMs > 0 ? "n/a (delayed run)" : r.bytes ? linksText(linkRates(r)) : "–"} |`,
      );
      save();
    }
  }
} finally {
  save();
}

console.log(
  "\n| case | passes | joins | middle of join medians (lowest to highest) | middle of pass medians | worst reading | join, s (middle) |",
);
console.log("|---|---|---|---|---|---|---|");
for (const row of rows.values()) {
  const ok = row.runs.filter((r) => r.joins?.length);
  const jm = ok
    .flatMap((r) => r.joins.map((x) => x.median))
    .filter((x) => x !== null);
  const pm = ok
    .map((r) => median(r.joins.flatMap((x) => x.readings)))
    .filter((x) => x !== null);
  const all = ok.flatMap((r) => r.joins.flatMap((x) => x.readings));
  console.log(
    `| ${row.id} | ${ok.length}/${row.runs.length} | ${jm.length} | ${spread(jm)} | ${spread(pm)} | ${all.length ? Math.max(...all).toFixed(2) : "–"} | ${ok.length ? (median(ok.flatMap((r) => r.joins.map((x) => x.joinMs))) / 1000).toFixed(2) : "–"} |`,
  );
}
// What the relays carried and cost, from the same passes (the document's relay table is made from these lines).
console.log(
  "\n| case | identical (all passes) | KB/s on each link (middle of passes) | cpu share A / B / C (middle of passes, 3 decimals) | rss MB A / B / C (middle) |",
);
console.log("|---|---|---|---|---|");
for (const row of rows.values()) {
  const ok = row.runs.filter((r) => r.joins?.length);
  if (ok.length === 0) {
    console.log(`| ${row.id} | – | – | – | – |`);
    continue;
  }
  const same = ok
    .filter((r) => r.identical)
    .map((r) => r.identical.split("/").map(Number));
  const identical = same.length
    ? `${same.reduce((n, [a]) => n + a, 0)}/${same.reduce((n, [, b]) => n + b, 0)}`
    : "n/a (frames)";
  let links = "n/a (delayed run)";
  if (o.hopDelayMs === 0) {
    const perPass = ok.map(linkRates);
    const pairs = new Set(perPass.flatMap((m) => Object.keys(m)));
    links = linksText(
      Object.fromEntries(
        [...pairs].map((pair) => [
          pair,
          Math.round(median(perPass.map((m) => m[pair] ?? 0))),
        ]),
      ),
    );
  }
  const mid = (field) =>
    ["A", "B", "C"]
      .map((k) => median(ok.map((r) => r[field]?.[k]).filter((x) => x != null)))
      .map((x) => fixed(x, field === "cpuPerSecond" ? 3 : 0))
      .join(" / ");
  console.log(
    `| ${row.id} | ${identical} | ${links} | ${mid("cpuPerSecond")} | ${mid("rssMb")} |`,
  );
}
console.log(`\nraw readings: ${out}`);
