#!/usr/bin/env node
// Proof: when the middle relay B dies while a viewer on C is watching, a viewer that knows a second route recovers, a plain
// viewer does not, and what stock cluster routing does by itself is measured (docs/next-version/MOQ-NETWORK-SPIKE.md, 4a). Real
// pictures: the creator page's own encoder publishes into A in headless Chromium, a viewer page plays through MSE and reads the
// clock burned into the picture (paint to decode), and relay B is killed (SIGKILL: no goodbye) after the viewer has played for
// 12 s. All relays are stock moq-relay 0.22.2 as three independent stand-in operators.
//
//   node scripts/moq-network-proof-failover.mjs            all three legs (prints PASS), about 6 minutes
//   node scripts/moq-network-proof-failover.mjs --leg stock|plain|resilient [--seconds 45] [--out <json>] [--signal SIGSTOP]
// `--signal SIGSTOP` freezes B instead of killing it: its socket stays open and nothing is sent, as when a link goes silent
// (a killed process on one computer makes the kernel answer at once, a silent one does not). Only the stock leg is meant for it.
//
// What this proves and what it does not: the viewer is `resilientViewer` in `moq-network-browser.mjs`, a stand-in written for the spike
// (a route list and a 3 s stall rule around the earlier spike's bare player). Its media does not go through `LiveSession`, so no head
// or hash check runs here. The proof shows that the NETWORK can be re-routed by a viewer that holds two routes, not that the shipped
// viewer does it; the removed "guard" is the spike viewer's own route list, not creaton-core code.
//
// Legs:
//   stock      C dials B (price 1) and also A (price 5). The viewer is the plain one, on C. Does C re-route by itself?
//   plain      C dials B only. The plain viewer (no route list) on C. Expected: the picture freezes for good (the broken guard).
//   resilient  C dials B only. The viewer holds two routes, C then A, and moves when no group has come for 3 s. Expected: recovers.
import { createServer } from "node:http";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { onTeardown } from "./moq-spike-cleanup.mjs";
import { buildBrowserBundle, median } from "./moq-spike-lib.mjs";
import { startPublishing } from "./moq-spike-publish.mjs";
import {
  runChild,
  sleep,
  startTopology,
  waitForPeers,
  workDir,
} from "./moq-network-lib.mjs";
import { startBrowser, startWeb, until } from "./storage-live-lib.mjs";

const SELF = fileURLToPath(import.meta.url);
const arg = (k, d) =>
  process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d;
const round2 = (x) => Math.round(x * 100) / 100;

/**
 * What the readings say about an outage that began at `killAt` (ms since the epoch). A reading `[at, late]` shows the picture
 * stamped at `at - late*1000`; the picture advances when that stamp moves forward. The viewer has some seconds of picture in
 * its buffer when the relay dies, so the freeze starts a little after `killAt`; it ends when the stamp moves again.
 */
function analyse(readings, killAt, endAt) {
  const rows = [...readings]
    .sort((a, b) => a[0] - b[0])
    .map(([at, late]) => ({ at, shown: at - late * 1000, late }));
  const advances = [];
  let last = -Infinity;
  for (const r of rows) {
    if (r.shown > last + 100) {
      advances.push(r.at);
      last = r.shown;
    }
  }
  const before = rows
    .filter((r) => r.at < killAt && r.at > killAt - 8000)
    .map((r) => r.late);
  const baseline = before.length ? median(before) : null;
  // the longest run of no advance that starts near or after the kill
  let freeze = null;
  for (let i = 0; i + 1 < advances.length; i++) {
    const gap = advances[i + 1] - advances[i];
    if (
      advances[i + 1] > killAt &&
      gap > 1500 &&
      (freeze === null || gap > freeze.gap)
    ) {
      freeze = { gap, from: advances[i], to: advances[i + 1] };
    }
  }
  const lastAdvance = advances.at(-1) ?? null;
  const stuck = lastAdvance !== null && endAt - lastAdvance > 5000;
  // How live the picture is once things settled: after the freeze, or (no freeze) a few seconds after the kill.
  const settledFrom = freeze ? freeze.to + 3000 : killAt + 8000;
  const after = rows.filter((r) => r.at > settledFrom).map((r) => r.late);
  return {
    baselineLate: baseline === null ? null : round2(baseline),
    frozen: freeze !== null,
    // The picture advanced again after the freeze and kept going to the end.
    recovered:
      !stuck && (freeze !== null || advances.some((a) => a > killAt + 5000)),
    freezeSec: freeze
      ? round2(freeze.gap / 1000)
      : stuck
        ? round2((endAt - lastAdvance) / 1000)
        : 0,
    lastPictureBeforeFreezeSec: freeze
      ? round2((freeze.from - killAt) / 1000)
      : lastAdvance
        ? round2((lastAdvance - killAt) / 1000)
        : null,
    pictureBackSec: freeze ? round2((freeze.to - killAt) / 1000) : null,
    lateAfterRecovery: after.length ? round2(median(after)) : null,
    stuckForSec: stuck ? round2((endAt - lastAdvance) / 1000) : 0,
  };
}

async function leg(which) {
  const seconds = Number(arg("--seconds", 45));
  const dir = workDir();
  const bundle = await buildBrowserBundle(dir, "moq-network-browser.mjs");
  const top = await startTopology(which === "stock" ? "backup" : "chain");
  const web = await startWeb();
  const browser = await startBrowser();
  const server = createServer((_, res) => {
    res.setHeader("content-type", "text/html");
    res.end("<!doctype html><video id=v muted playsinline></video>");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const close = async () => {
    server.close();
    web.stop();
    await browser.close().catch(() => {});
    await top.stop(true);
  };
  const off = onTeardown(close);
  try {
    await waitForPeers(top.B, 1);
    await waitForPeers(top.C, which === "stock" ? 2 : 1);
    const name = `net-failover-${which}-${Date.now()}`;
    const pub = await startPublishing(browser, web, {
      relay: top.A.url,
      name,
      pieceMs: 1000,
      lines: 720,
      mode: "pieces",
      bundle,
      cert: top.A.cert,
    });
    await until(
      "pieces published",
      async () => ((await pub.report()).sent.groups ?? 0) >= 8,
      90_000,
    );
    await sleep(2000);
    const page = await browser.newPage();
    page.on("pageerror", (e) => console.error("viewer page:", e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.evaluate(bundle.code);
    const routes =
      which === "resilient"
        ? [
            { url: top.C.url, cert: top.C.cert, label: "C" },
            { url: top.A.url, cert: top.A.cert, label: "A" },
          ]
        : [{ url: top.C.url, cert: top.C.cert, label: "C" }];
    await page.evaluate(
      async ({ routes, name, reconnect }) => {
        globalThis.__v = await globalThis.moqNet.resilientViewer({
          routes,
          name,
          holdMs: 2000,
          reconnect,
          video: document.getElementById("v"),
        });
      },
      { routes, name, reconnect: which === "resilient" },
    );
    await until(
      "a picture",
      () =>
        page.evaluate(() =>
          globalThis.__v.state.readings.length > 0 ? true : null,
        ),
      60_000,
    );
    await sleep(12_000); // the viewer plays steadily first
    const killAt = Date.now();
    top.B.kill(arg("--signal", "SIGKILL"));
    await sleep(seconds * 1000);
    const endAt = Date.now();
    const state = await page.evaluate(() => ({
      readings: globalThis.__v.state.readings,
      events: globalThis.__v.state.events,
      switches: globalThis.__v.state.switches,
      error: globalThis.__v.state.error,
      route: globalThis.__v.state.route,
    }));
    const result = analyse(state.readings, killAt, endAt);
    const events = state.events.map((e) => ({
      t: round2((e.at - killAt) / 1000),
      e: e.e,
      route: e.route,
      why: e.why?.slice(0, 80),
    }));
    const facts = {
      leg: which,
      killedAtIso: new Date(killAt).toISOString(),
      watchedSec: seconds,
      ...result,
      viewerRoute: state.route,
      switches: state.switches,
      events,
    };
    await pub.stop();
    const out = arg("--out", null);
    if (out)
      writeFileSync(
        out,
        `${JSON.stringify({ ...facts, readings: state.readings.filter((_, i) => i % 2 === 0).map(([at, late]) => [at - killAt, round2(late)]) }, null, 1)}\n`,
      );
    return facts;
  } finally {
    off();
    await close();
  }
}

const which = arg("--leg", null);
if (which) {
  const facts = await leg(which);
  console.log(JSON.stringify(facts));
  // A leg "passes" when the picture never froze for long or came back within 20 s, and is as live as before (within 3 s of its old delay).
  const back =
    facts.recovered &&
    (facts.pictureBackSec ?? 0) <= 20 &&
    (facts.lateAfterRecovery ?? 99) <= (facts.baselineLate ?? 0) + 3;
  if (which === "stock") {
    console.log(
      `finding: stock routing ${back ? "re-routed by itself" : "did not bring the picture back in time"}; picture back after ${facts.pictureBackSec ?? "never"} s`,
    );
    process.exit(0);
  }
  console.log(
    `${back ? "leg ok" : "LEG FAILED"}: ${which}: the picture ${back ? "came back" : "did not come back"} (${facts.pictureBackSec === null ? (facts.stuckForSec > 0 ? `frozen for ${facts.stuckForSec} s` : "no freeze over 1.5 s") : `${facts.pictureBackSec} s`} after the kill)`,
  );
  process.exit(back ? 0 : 1);
}

async function child(w) {
  const result = await runChild(
    [SELF, "--leg", w, "--out", `${workDir()}/failover-${w}.json`],
    { timeoutMs: 400_000 },
  );
  process.stdout.write(result.stdout);
  if (result.status !== 0 && result.stderr)
    process.stderr.write(result.stderr.split("\n").slice(0, 4).join("\n"));
  // A leg that crashed before it measured anything is neither a pass nor a proof that the guard works.
  if (result.timedOut || !result.stdout.includes('"leg"')) {
    console.log(`leg ${w} did not run: no result`);
    process.exit(2);
  }
  let facts = null;
  try {
    facts = JSON.parse(
      result.stdout.split("\n").find((l) => l.startsWith("{")),
    );
  } catch {}
  return { ok: result.status === 0, facts };
}
await child("stock");
const resilient = await child("resilient");
const okResilient = resilient.ok;
console.log(
  "\n-- broken-guard leg: the same viewer without a route list; it must FAIL to recover --",
);
const plain = await child("plain");
// The plain viewer must fail because its picture stayed frozen to the end, not for any other reason.
const okPlain = plain.ok || !((plain.facts?.stuckForSec ?? 0) > 20);
console.log(
  okPlain
    ? "BROKEN GUARD NOT DETECTED"
    : "ok: the plain viewer does not recover, so the proof can fail",
);
const pass = okResilient && !okPlain;
console.log(
  `\n${pass ? "PASS" : "FAIL"}: middle relay killed while a viewer watches`,
);
process.exit(pass ? 0 : 1);
