#!/usr/bin/env node
// Does a relay in the middle send one copy to each relay below it, or one per viewer? (docs/next-version/MOQ-NETWORK-SPIKE.md)
// One publisher (the creator page's own encoder, 1 s pieces) feeds relay A. A relay B dials A and a relay C dials B (a chain) or A
// (a star). N counting viewers (no decoding; the earlier spike's `counter`) connect to C. UDP bytes are counted between every
// pair of addresses with iptables (headers included), CPU and memory of each relay from /proc. One computer, loopback.
//
//   node scripts/moq-network-fanout.mjs [--shape chain|star] [--counts 1,20] [--seconds 20] [--on C|B,C]
import { createServer } from "node:http";
import { onTeardown } from "./moq-spike-cleanup.mjs";
import { buildBrowserBundle } from "./moq-spike-lib.mjs";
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

const arg = (k, d) =>
  process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d;
const shape = arg("--shape", "chain");
const counts = arg("--counts", "1,20").split(",").map(Number);
const seconds = Number(arg("--seconds", 20));
const on = arg("--on", "C").split(","); // which relays the viewers sit on; the count is shared evenly

const dir = workDir();
const bundle = await buildBrowserBundle(dir);
const top = await startTopology(shape);
const counters = startCounters();
const web = await startWeb();
const browser = await startBrowser();
const holder = createServer((_, res) => {
  res.setHeader("content-type", "text/html");
  res.end("<!doctype html><p>viewers");
});
await new Promise((r) => holder.listen(0, "127.0.0.1", r));
const close = async () => {
  counters.stop();
  holder.close();
  web.stop();
  await browser.close().catch(() => {});
  await top.stop(true);
};
const off = onTeardown(close);
const kBs = (bytes, wall) => (bytes / wall / 1000).toFixed(0);
try {
  await waitForPeers(top.B, 1);
  await waitForPeers(top.C, 1);
  const name = `fanout-${shape}-${Date.now()}`;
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
    "pieces",
    async () => ((await pub.report()).sent.groups ?? 0) >= 5,
    60_000,
  );
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${holder.address().port}/`);
  await page.evaluate(bundle.code);
  console.log(
    `topology: ${shape}; viewers connect to ${on.join(" and ")}; rates are KB/s (1 KB = 1000 bytes, IP headers included), averaged over ${seconds} s`,
  );
  console.log(
    "| viewers | creator to A | A to B | A to C | B to C | C to viewers | B to viewers | A to viewers | A cpu | B cpu | C cpu | A rss MB | B rss MB | C rss MB | viewers with an error |",
  );
  console.log("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
  let open = 0;
  for (const n of counts) {
    for (const where of on) {
      const add = Math.round(n / on.length) - (open / on.length || 0);
      await page.evaluate(
        async ({ add, url, cert, name }) => {
          globalThis.__fan ??= [];
          for (let i = 0; i < add; i++)
            globalThis.__fan.push(
              await globalThis.moqSpike.counter({ url, cert, name }),
            );
        },
        { add, url: top[where].url, cert: top[where].cert, name },
      );
    }
    open = n;
    await sleep(4000);
    const b0 = counters.read();
    const c0 = Object.fromEntries(
      Object.entries(top.nodes).map(([k, x]) => [k, cpuSeconds(x.pid)]),
    );
    const t0 = Date.now();
    await sleep(seconds * 1000);
    const wall = (Date.now() - t0) / 1000;
    const d = delta(counters.read(), b0);
    const cpu = (k) =>
      ((cpuSeconds(top.nodes[k].pid) - c0[k]) / wall).toFixed(3);
    const errors = await page.evaluate(
      () => globalThis.__fan.filter((f) => f.state.error).length,
    );
    console.log(
      `| ${n} | ${kBs(d["client>A"], wall)} | ${kBs(d["A>B"], wall)} | ${kBs(d["A>C"], wall)} | ${kBs(d["B>C"], wall)} | ${kBs(d["C>client"], wall)} | ${kBs(d["B>client"], wall)} | ${kBs(d["A>client"], wall)} | ${cpu("A")} | ${cpu("B")} | ${cpu("C")} | ${rssMb(top.A.pid)} | ${rssMb(top.B.pid)} | ${rssMb(top.C.pid)} | ${errors} |`,
    );
  }
  await page.evaluate(() => {
    for (const f of globalThis.__fan) f.stop();
  });
  await pub.stop();
} finally {
  off();
  await close();
}
