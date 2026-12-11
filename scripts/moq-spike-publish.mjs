#!/usr/bin/env node
// The publisher of the Media over QUIC spike (docs/next-version/MOQ-SPIKE.md): the creator page's own encoder, with its
// pieces carried to a MoQ relay instead of an HTTP helper. Scripts only.
//
// It opens the web app's test page in a headless Chromium (so the REAL `live-encode.ts` / `live-source.ts` code runs, on
// the test picture with the clock burned into it), adds the browser bundle (`@moq/net`, see `moq-spike-lib.mjs`) and
// publishes over WebTransport. Two modes:
//   pieces  the encoder's pieces, bytes unchanged, one MoQ group per piece (what the HTTP path sends, same file)
//   frames  the same encoder and settings, but every frame goes out as a one-sample fMP4 fragment the moment the encoder
//           hands it over; a group is one keyframe-to-keyframe run. Not possible on the HTTP path as built (a piece is
//           named by its hash before it can be fetched), so this is what MoQ would add.
//
//   node scripts/moq-spike-publish.mjs --relay https://localhost:4443/anon --name demo [--piece-ms 1000] [--lines 720]
//        [--mode pieces|frames] [--seconds 90] [--cert <pem file>]
//
// As a module: `startPublishing(browser, web, options)` returns `{ stop(), report() }` for the measure script.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { onTeardown } from "./moq-spike-cleanup.mjs";
import { startBrowser, startWeb, openPage } from "./storage-live-lib.mjs";
import {
  buildBrowserBundle,
  makeCert,
  sleep,
  workDir,
} from "./moq-spike-lib.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
/** Where the page's dev server serves the muxer from, on whatever checkout this is (`/@fs/` + the file's absolute path). */
const MUX_URL = `/@fs${join(root, "packages/creaton-core/src/storage/video-mux.ts")}`;

/** Runs in the page: starts the encoder and the MoQ publisher. */
function inPage() {
  return async ({ url, cert, name, pieceMs, lines, mode, muxUrl }) => {
    const { openClockSource } = await import(
      "/src/features/video/lib/live-source.ts"
    );
    const { liveStep } = await import("/src/features/video/lib/live-step.ts");
    const { browserParts } = await import(
      "/src/features/video/lib/live-parts.ts"
    );
    const { setupBytes } = await import("/src/features/video/lib/bytes.ts");
    const pub = await globalThis.moqSpike.publisher({ url, cert, name });
    const source = openClockSource();
    // The picture family the creator page itself would pick here (H.264 first), so the bytes are the same kind.
    const family = await browserParts.chooseFamily(source, lines);
    const log = { first: null, failed: null, pieces: 0, frames: 0, family };
    let stop = () => {};
    if (mode === "pieces") {
      const { LiveEncoder } = await import(
        "/src/features/video/lib/live-encode.ts"
      );
      const encoder = LiveEncoder.start({
        source,
        family,
        lines,
        pieceMs,
        onInit: (init, step) =>
          pub.begin({ codec: step.codecString, pieceMs, mode }, init),
        onPiece: (piece) => {
          pub.startGroup(piece.data, true);
          log.pieces += 1;
          log.first ??= Date.now();
        },
        onFail: (error) => {
          log.failed = String(error);
        },
      });
      stop = () => encoder.stop().finally(() => pub.close());
    } else {
      const { pictureInit } = await import(muxUrl);
      const step = liveStep(source, family, lines);
      const fps = step.framesPerSecond;
      const timescale = fps * step.frameTicks;
      const gop = Math.max(1, Math.round((pieceMs * fps) / 1000));
      let begun = false;
      let count = 0;
      const encoder = new VideoEncoder({
        output: (chunk, meta) => {
          const data = new Uint8Array(chunk.byteLength);
          chunk.copyTo(data);
          if (!begun) {
            begun = true;
            pub.begin(
              { codec: step.codecString, pieceMs, mode },
              pictureInit({
                codec: family,
                codecString: step.codecString,
                width: step.width,
                height: step.height,
                timescale,
                description: setupBytes(meta?.decoderConfig?.description),
              }),
            );
          }
          const key = chunk.type === "key";
          const bytes = globalThis.moqSpike.chunkOf(
            count + 1,
            count * step.frameTicks,
            data,
            step.frameTicks,
            key,
          );
          count += 1;
          log.frames += 1;
          if (key) {
            pub.startGroup(bytes);
            log.pieces += 1;
            log.first ??= Date.now();
          } else {
            pub.frame(bytes);
          }
        },
        error: (error) => {
          log.failed = String(error);
        },
      });
      encoder.configure({
        codec: step.codecString,
        width: step.width,
        height: step.height,
        bitrate: step.bitsPerSecond,
        framerate: fps,
        latencyMode: "realtime",
        ...(family === "avc" ? { avc: { format: "avc" } } : {}),
      });
      const canvas = new OffscreenCanvas(source.width, source.height);
      const pen = canvas.getContext("2d");
      const small = new OffscreenCanvas(step.width, step.height);
      const smallPen = small.getContext("2d");
      const started = performance.now();
      let next = 0;
      let timer = null;
      let stopped = false;
      const tick = () => {
        if (stopped) return;
        const due =
          Math.floor(((performance.now() - started) * fps) / 1000) + 1;
        if (due > next) {
          source.paint(pen, Date.now());
          smallPen.drawImage(canvas, 0, 0, step.width, step.height);
          // One picture for every frame that is due (a late page repeats the picture, as the creator page does).
          for (; next < due && encoder.encodeQueueSize < 30; next++) {
            const frame = new VideoFrame(small, {
              timestamp: Math.round((next * 1e6) / fps),
              duration: Math.round(1e6 / fps),
            });
            encoder.encode(frame, { keyFrame: next % gop === 0 });
            frame.close();
          }
        }
        const wait = Math.max(
          1,
          (next * 1000) / fps - (performance.now() - started),
        );
        timer = setTimeout(tick, wait);
      };
      tick();
      stop = async () => {
        stopped = true;
        clearTimeout(timer);
        await encoder.flush();
        encoder.close();
        source.close();
        await pub.close();
      };
    }
    globalThis.__moqPublisher = {
      stop,
      report: () => ({ ...log, sent: pub.counts, hashes: pub.hashes }),
    };
  };
}

/** Starts publishing from a page of `web`'s dev server. Resolves once the encoder runs; `stop` ends it. */
export async function startPublishing(browser, web, options) {
  const dir = workDir();
  const bundle = options.bundle ?? (await buildBrowserBundle(dir));
  const page = await browser.newPage();
  await openPage(page, `${web.base}/live-test`);
  await page.evaluate(bundle.code); // not an inline <script>: the page's policy would refuse that
  const cert = options.cert ?? makeCert(dir).pem;
  page.on("pageerror", (e) => console.error("publisher page:", e.message));
  await page.evaluate(inPage(), {
    url: options.relay,
    cert,
    name: options.name,
    pieceMs: options.pieceMs ?? 1000,
    lines: options.lines ?? 720,
    mode: options.mode ?? "pieces",
    muxUrl: MUX_URL,
  });
  return {
    page,
    report: () => page.evaluate(() => globalThis.__moqPublisher.report()),
    async stop() {
      await page
        .evaluate(() => globalThis.__moqPublisher.stop())
        .catch(() => {});
      await page.close().catch(() => {});
    },
  };
}

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    out[argv[i].replace(/^--/, "")] = argv[i + 1];
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const a = args(process.argv.slice(2));
  if (!a.relay || !a.name) {
    console.error(
      "usage: node scripts/moq-spike-publish.mjs --relay https://localhost:4443/anon --name demo [--piece-ms 1000] [--lines 720] [--mode pieces|frames] [--seconds 90] [--cert cert.pem]",
    );
    process.exit(1);
  }
  const browser = await startBrowser();
  const web = await startWeb();
  const close = async () => {
    web.stop();
    await browser.close().catch(() => {});
  };
  const off = onTeardown(close);
  try {
    const run = await startPublishing(browser, web, {
      relay: a.relay,
      name: a.name,
      pieceMs: Number(a["piece-ms"] ?? 1000),
      lines: Number(a.lines ?? 720),
      mode: a.mode ?? "pieces",
      cert: a.cert ? readFileSync(a.cert, "utf8") : undefined,
    });
    console.log(
      `publishing "${a.name}" (${a.mode ?? "pieces"}) for ${a.seconds ?? 90} s`,
    );
    const end = Date.now() + Number(a.seconds ?? 90) * 1000;
    while (Date.now() < end) {
      await sleep(5000);
      console.log(JSON.stringify(await run.report()));
    }
    await run.stop();
  } finally {
    off();
    await close();
  }
}
