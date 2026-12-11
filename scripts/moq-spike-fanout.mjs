#!/usr/bin/env node
// What one stock relay costs as the number of viewers grows (docs/next-version/MOQ-SPIKE.md): one publisher sends the test
// live (pieces of 1 s, the creator's own encoder), N viewer sessions on loopback only count what they receive (no
// decoding), and the relay's CPU time and memory are read from /proc. One machine, loopback, no real network: it says what
// the relay process costs per viewer, not what a real fan-out of internet viewers would cost. Scripts only.
//
//   node scripts/moq-spike-fanout.mjs [--counts 1,10,50,100] [--seconds 20]
import { readFileSync } from "node:fs";
import {
  buildBrowserBundle,
  makeCert,
  relayBinary,
  sleep,
  startRelay,
  workDir,
} from "./moq-spike-lib.mjs";
import { startPublishing } from "./moq-spike-publish.mjs";
import {
  freePort,
  startBrowser,
  startWeb,
  until,
} from "./storage-live-lib.mjs";
import { createServer } from "node:http";
import { onTeardown } from "./moq-spike-cleanup.mjs";

const a = process.argv.slice(2);
const opt = (k, d) => (a.includes(k) ? a[a.indexOf(k) + 1] : d);
const counts = opt("--counts", "1,10,50,100").split(",").map(Number);
const seconds = Number(opt("--seconds", 20));

const cpu = (pid) => {
  const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
  const f = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  return (Number(f[11]) + Number(f[12])) / 100;
};
const rss = (pid) =>
  Math.round(
    Number(
      /VmRSS:\s+(\d+) kB/.exec(readFileSync(`/proc/${pid}/status`, "utf8"))[1],
    ) / 1024,
  );

const dir = workDir();
const cert = makeCert(dir).pem;
const bundle = await buildBrowserBundle(dir);
const relay = await startRelay({
  bin: relayBinary(dir),
  dir,
  port: await freePort(),
});
const browser = await startBrowser();
const web = await startWeb();
const holder = createServer((_, res) => {
  res.setHeader("content-type", "text/html");
  res.end("<!doctype html><p>viewers");
});
await new Promise((r) => holder.listen(0, "127.0.0.1", r));
const close = async () => {
  holder.close();
  web.stop();
  relay.stop(true);
  await browser.close().catch(() => {});
};
const off = onTeardown(close);
try {
  const name = `fanout-${Date.now()}`;
  const pub = await startPublishing(browser, web, {
    relay: relay.url,
    name,
    pieceMs: 1000,
    lines: 720,
    mode: "pieces",
    bundle,
    cert,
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
    "| viewers | relay CPU (s of CPU per s of wall) | relay memory (MB) | bytes each viewer got per s | viewers with an error |",
  );
  console.log("|---|---|---|---|---|");
  let open = 0;
  for (const n of counts) {
    await page.evaluate(
      async ({ add, url, cert, name }) => {
        globalThis.__fan ??= [];
        for (let i = 0; i < add; i++) {
          globalThis.__fan.push(
            await globalThis.moqSpike.counter({ url, cert, name }),
          );
        }
      },
      { add: n - open, url: relay.url, cert, name },
    );
    open = n;
    await sleep(4000);
    const before = await page.evaluate(() =>
      globalThis.__fan.map((f) => f.state.bytes),
    );
    const c0 = cpu(relay.pid);
    const t0 = Date.now();
    await sleep(seconds * 1000);
    const wall = (Date.now() - t0) / 1000;
    const after = await page.evaluate(() =>
      globalThis.__fan.map((f) => ({ b: f.state.bytes, e: f.state.error })),
    );
    const perViewer =
      after.reduce((s, x, i) => s + (x.b - before[i]), 0) / n / wall;
    console.log(
      `| ${n} | ${((cpu(relay.pid) - c0) / wall).toFixed(2)} | ${rss(relay.pid)} | ${Math.round(perViewer)} | ${after.filter((x) => x.e).length} |`,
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
