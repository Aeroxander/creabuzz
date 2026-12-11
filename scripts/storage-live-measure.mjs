#!/usr/bin/env node
// Measurements for the first slice of live video (docs/next-version/LIVE-VIDEO.md, step 1), taken in a headless Chromium
// in whatever container this runs in. They say what THIS machine and THIS picture did; they are not a phone and not a
// camera. Printed as tables; nothing is checked.
//
//   1. The delay of a live at 1 second and 2 second pieces, at 720 and 360 lines: a viewer who joins late (so it holds the
//      newest two pieces, as a real viewer does) reads the clock burned into the picture it shows, for 30 seconds. The
//      creator page's own numbers are printed beside it: how long a piece waited for its keyframe, how long its upload
//      took, whether the encoder kept up.
//   2. The cost of a keyframe at the start of every piece: the same moving picture, 20 seconds, encoded with a keyframe
//      every 1, 2 and 4 seconds at the same bit rate: the size of a keyframe, of the frames after it, and of the whole.
//
// Run:  NODE_PATH=... PLAYWRIGHT_CHROMIUM=... node scripts/storage-live-measure.mjs
import {
  creatorNumbers,
  goLive,
  median,
  openPage,
  percentile,
  sleep,
  startBrowser,
  startStandin,
  startWeb,
  until,
  watchNumbers,
} from "./storage-live-lib.mjs";

const fixed = (value, digits = 2) =>
  value === null || value === undefined ? "–" : value.toFixed(digits);

async function delayAt(browser, web, pieceMs, lines) {
  const standin = await startStandin();
  try {
    const creator = await browser.newPage();
    const link = await goLive(creator, web, {
      helpers: standin.twoNames,
      pieceMs,
      lines,
    });
    // Ten pieces in: a late joiner.
    await until(
      "ten pieces",
      async () => (await creatorNumbers(creator)).sent.pieces >= 10,
      60_000,
    );
    const viewer = await browser.newPage();
    await openPage(viewer, link);
    await until(
      "a picture",
      async () => {
        const n = await watchNumbers(viewer);
        return n.received >= 3 && n.video.time > 0 ? n : false;
      },
      40_000,
    );
    const late = [];
    const behind = [];
    const end = Date.now() + 30_000;
    let last = null;
    while (Date.now() < end) {
      last = await watchNumbers(viewer);
      // Readings only while it plays: a read of a frozen picture is not a delay.
      for (const reading of last.readings.slice(-1)) late.push(reading);
      if (last.behind !== null) behind.push(last.behind);
      await sleep(500);
    }
    const all = (await watchNumbers(viewer)).readings;
    const made = await creatorNumbers(creator);
    const trips = made.trips;
    const closedToUploaded = trips.map(
      (t) => (t.uploadedAtMs - t.closedAtMs) / 1000,
    );
    const closedToHead = trips.map((t) => (t.headAtMs - t.closedAtMs) / 1000);
    const bytes = trips.map((t) => t.bytes);
    await creator.locator("[data-testid=live-end]").click();
    return {
      pieceMs,
      lines,
      size: `${made.made.width}x${made.made.height} ${made.made.codec}`,
      lateMedian: median(all),
      lateP90: percentile(all, 90),
      lateMin: Math.min(...all),
      lateMax: Math.max(...all),
      readings: all.length,
      behindMedian: median(behind),
      uploadMedian: median(closedToUploaded),
      headMedian: median(closedToHead),
      pieceBytesMedian: median(bytes),
      pieceBytesMax: Math.max(...bytes),
      encoder: made.encoder,
      received: last.received,
      refused: last.refused,
      lost: last.lost,
    };
  } finally {
    standin.stop();
  }
}

/** Encodes the same moving test picture with a keyframe every `keySec` seconds, in the page, as fast as the encoder goes. */
function keyframeRun() {
  return async ({ lines, keySec }) => {
    const { openClockSource } = await import(
      "/src/features/video/lib/live-source.ts"
    );
    const { liveStep } = await import("/src/features/video/lib/live-step.ts");
    const source = openClockSource();
    const family = "vp9";
    const step = liveStep(source, family, lines);
    const seconds = 20;
    const fps = step.framesPerSecond;
    const sizes = { key: [], delta: [] };
    let failed = null;
    const encoder = new VideoEncoder({
      output: (chunk) =>
        sizes[chunk.type === "key" ? "key" : "delta"].push(chunk.byteLength),
      error: (error) => {
        failed = error;
      },
    });
    encoder.configure({
      codec: step.codecString,
      width: step.width,
      height: step.height,
      bitrate: step.bitsPerSecond,
      framerate: fps,
      latencyMode: "realtime",
    });
    const picture = new OffscreenCanvas(source.width, source.height);
    const pen = picture.getContext("2d");
    const canvas = new OffscreenCanvas(step.width, step.height);
    const small = canvas.getContext("2d");
    const started = performance.now();
    const t0 = 1_700_000_000_000;
    for (let i = 0; i < seconds * fps; i++) {
      source.paint(pen, t0 + (i * 1000) / fps);
      small.drawImage(picture, 0, 0, step.width, step.height);
      const frame = new VideoFrame(canvas, {
        timestamp: Math.round((i * 1e6) / fps),
        duration: Math.round(1e6 / fps),
      });
      encoder.encode(frame, { keyFrame: i % (keySec * fps) === 0 });
      frame.close();
      while (encoder.encodeQueueSize > 6)
        await new Promise((r) => setTimeout(r, 2));
    }
    await encoder.flush();
    encoder.close();
    if (failed) throw failed;
    const sum = (a) => a.reduce((x, y) => x + y, 0);
    const total = sum(sizes.key) + sum(sizes.delta);
    return {
      lines,
      keySec,
      bitrateAsked: step.bitsPerSecond,
      width: step.width,
      height: step.height,
      keyframes: sizes.key.length,
      keyAvg: Math.round(sum(sizes.key) / Math.max(1, sizes.key.length)),
      deltaAvg: Math.round(sum(sizes.delta) / Math.max(1, sizes.delta.length)),
      totalBytes: total,
      bitsPerSecond: Math.round((total * 8) / seconds),
      keyShare: sum(sizes.key) / total,
      encodeSeconds: (performance.now() - started) / 1000,
      contentSeconds: seconds,
    };
  };
}

const browser = await startBrowser();
const web = await startWeb();
try {
  console.log(
    "1. Delay (a viewer that joined late, the clock in the picture read for 30 s; this container, not a phone)\n",
  );
  console.log(
    "| pieces | size | picture late: median / p90 / min-max (s) | behind newest piece (s) | piece waits for upload (s) | upload+head (s) | piece bytes median / max | encoder most queued / repeated frames | refused / lost |",
  );
  console.log("|---|---|---|---|---|---|---|---|---|");
  for (const [pieceMs, lines] of [
    [1000, 720],
    [2000, 720],
    [1000, 360],
    [2000, 360],
  ]) {
    const r = await delayAt(browser, web, pieceMs, lines);
    console.log(
      `| ${pieceMs / 1000} s | ${r.size} | ${fixed(r.lateMedian)} / ${fixed(r.lateP90)} / ${fixed(r.lateMin)}-${fixed(r.lateMax)} (${r.readings} readings) | ${fixed(r.behindMedian)} | ${fixed(r.uploadMedian, 3)} | ${fixed(r.headMedian, 3)} | ${r.pieceBytesMedian} / ${r.pieceBytesMax} | ${r.encoder.mostQueued} / ${r.encoder.repeated} of ${r.encoder.frames} | ${r.refused} / ${r.lost} |`,
    );
  }
  console.log(
    "\n2. Keyframe cost (the same 20 s moving picture, VP9 realtime, the same bit rate asked; this container)\n",
  );
  console.log(
    "| lines | keyframe every | keyframe bytes (avg) | frame after it (avg) | whole (bytes) | real bits/s (asked) | keyframes' share of bytes | encoded in (s) for 20 s |",
  );
  console.log("|---|---|---|---|---|---|---|---|");
  const page = await browser.newPage();
  await openPage(page, `${web.base}/live-test`);
  for (const lines of [720, 360]) {
    for (const keySec of [1, 2, 4]) {
      const r = await page.evaluate(keyframeRun(), {
        lines,
        keySec,
      });
      console.log(
        `| ${lines} (${r.width}x${r.height}) | ${keySec} s | ${r.keyAvg} | ${r.deltaAvg} | ${r.totalBytes} | ${r.bitsPerSecond} (${r.bitrateAsked}) | ${(r.keyShare * 100).toFixed(0)}% | ${fixed(r.encodeSeconds, 1)} |`,
      );
    }
  }
} finally {
  await browser.close();
  web.stop();
}
