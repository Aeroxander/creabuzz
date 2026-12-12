#!/usr/bin/env node
// How fast does a broadcast become known across a chain of independent stock relays, and how fast does its end? (docs/next-version/
// MOQ-NETWORK-SPIKE.md.) A publisher announces a broadcast on one relay; a poller on another relay asks for it every 20 ms until it
// is routable; then the publisher goes away and the poller waits for the route to disappear. Node over the WebSocket door (the
// announcement is a control message and does not depend on the transport); relay-to-relay links are QUIC. One computer, loopback:
// the time here is the relays' own work, with no distance in it (see `--hop-delay-ms` for a stand-in).
//
//   node scripts/moq-network-announce.mjs [--trials 10] [--shape chain|star] [--hop-delay-ms 0]
import { median } from "./moq-spike-lib.mjs";
import {
  nodeMoq,
  sleep,
  startTopology,
  waitForPeers,
} from "./moq-network-lib.mjs";

const arg = (k, d) =>
  process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d;
const trials = Number(arg("--trials", 10));
const shape = arg("--shape", "chain");
const hopDelayMs = Number(arg("--hop-delay-ms", 0));

const Moq = await nodeMoq();
const top = await startTopology(shape, { hopDelayMs });
try {
  await waitForPeers(top.B, 1);
  await waitForPeers(top.C, 1);
  await sleep(500);
  const polls = new Map(); // relay name -> { origin, link }
  for (const n of ["A", "B", "C"]) {
    const origin = new Moq.Origin.Producer();
    polls.set(n, {
      origin,
      link: await Moq.Connection.connect({
        url: new URL(top[n].wsUrl),
        webtransport: { enabled: false },
        consume: origin,
      }),
    });
  }
  async function appears(on, path, ms = 10_000) {
    const t0 = performance.now();
    while (performance.now() - t0 < ms) {
      const request = polls.get(on).origin.request(Moq.Path.from(path));
      const b = await request.broadcast().catch(() => null);
      if (b) return { ms: performance.now() - t0, request };
      request.close();
      await sleep(20);
    }
    return null;
  }
  async function disappears(on, path, ms = 15_000) {
    const t0 = performance.now();
    while (performance.now() - t0 < ms) {
      const request = polls.get(on).origin.request(Moq.Path.from(path));
      const b = await request.broadcast().catch(() => null);
      request.close();
      if (!b) return performance.now() - t0;
      await sleep(20);
    }
    return null;
  }
  const rows = [];
  for (const [pubOn, seeOn] of [
    ["A", "A"],
    ["A", "B"],
    ["A", "C"],
    ["C", "A"],
  ]) {
    const found = [];
    const gone = [];
    for (let i = 0; i < trials; i++) {
      const path = `announce-${pubOn}-${seeOn}-${i}-${Date.now()}`;
      const origin = new Moq.Origin.Producer();
      const link = await Moq.Connection.connect({
        url: new URL(top[pubOn].wsUrl),
        webtransport: { enabled: false },
        publish: origin.consume(),
      });
      const track = origin
        .route(Moq.Path.from(path))
        .broadcast.createTrack("t", { timescale: Moq.Time.Timescale.MILLI });
      track
        .appendGroup({
          payload: new Uint8Array([1]),
          timestamp: Moq.Time.Timestamp.now(),
        })
        .finish();
      const f = await appears(seeOn, path);
      if (f) {
        found.push(f.ms);
        f.request.close();
      }
      // The publisher goes away without ceremony (the session closes).
      link.close();
      origin.close();
      const g = await disappears(seeOn, path);
      if (g !== null) gone.push(g);
    }
    rows.push({ pubOn, seeOn, found, gone });
  }
  console.log(
    `shape ${shape}, hop delay ${hopDelayMs} ms each way, ${trials} trials each; milliseconds`,
  );
  console.log(
    "| published on | looked up on | hops | known after, middle (lowest to highest) | gone after, middle (lowest to highest) | trials answered |",
  );
  console.log("|---|---|---|---|---|---|");
  const hops = { A: 0, B: 1, C: 2 };
  const sp = (v) =>
    v.length
      ? `${median(v).toFixed(0)} (${Math.min(...v).toFixed(0)} to ${Math.max(...v).toFixed(0)})`
      : "never";
  for (const r of rows) {
    const h =
      shape === "star"
        ? r.pubOn === r.seeOn
          ? 0
          : 1
        : Math.abs(hops[r.pubOn] - hops[r.seeOn]);
    console.log(
      `| ${r.pubOn} | ${r.seeOn} | ${h} | ${sp(r.found)} | ${sp(r.gone)} | ${r.found.length}/${trials} found, ${r.gone.length}/${trials} gone |`,
    );
  }
  for (const { link, origin } of polls.values()) {
    link.close();
    origin.close();
  }
} finally {
  await top.stop(true);
}
process.exit(0);
