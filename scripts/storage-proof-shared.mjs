// Pieces shared by the browser proofs of stored video (storage-video-proof.mjs, storage-sealed-video-proof.mjs): the
// code that runs in the page to draw and encode made-up frames and a tone, and the little static server that hands the
// page the shared core files (TypeScript turned to plain JavaScript on the way).
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ts = require("typescript");

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const core = join(root, "packages/creaton-core/src/storage");
const noble = dirname(
  createRequire(join(root, "packages/creaton-core/package.json")).resolve(
    "@noble/hashes/sha2.js",
  ),
);

/** Source text for the page: twelve seconds of drawn picture at 15 frames a second, and a tone, encoded by the browser. */
export const ENCODE_SOURCE = `
const FPS = 15;
const SECONDS = 12;
const CLOCK = FPS * 1000;
const CODEC = "vp09.00.31.08";

async function encode(step) {
  const frames = [];
  let description;
  let failed = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      if (meta?.decoderConfig?.description) description = new Uint8Array(meta.decoderConfig.description);
      frames.push({ data, duration: 1000, key: chunk.type === "key" });
    },
    error: (error) => { failed = error; },
  });
  encoder.configure({
    codec: CODEC,
    width: step.width,
    height: step.height,
    bitrate: step.bitsPerSecond,
    framerate: FPS,
    latencyMode: "realtime",
  });
  // The shared clock says which frames must stand alone, so every size is cut at the same moments.
  const clock = new SegmentClock(segmentTicks(CLOCK));
  const canvas = new OffscreenCanvas(step.width, step.height);
  const pen = canvas.getContext("2d");
  for (let i = 0; i < FPS * SECONDS; i++) {
    pen.fillStyle = "#102030";
    pen.fillRect(0, 0, step.width, step.height);
    pen.fillStyle = "#f0c040";
    const x = (i / (FPS * SECONDS)) * (step.width - step.height / 4);
    pen.fillRect(x, step.height / 3, step.height / 4, step.height / 4);
    pen.fillStyle = "#ffffff";
    pen.font = Math.round(step.height / 8) + "px sans-serif";
    pen.fillText(step.height + " lines, frame " + i, 10, step.height / 6);
    const frame = new VideoFrame(canvas, { timestamp: (i * 1e6) / FPS, duration: 1e6 / FPS });
    encoder.encode(frame, { keyFrame: clock.next(1000) });
    frame.close();
    if (encoder.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 5));
  }
  await encoder.flush();
  encoder.close();
  if (failed) throw failed;
  return { frames, description };
}

const SOUND_RATE = 48000;

async function encodeSound() {
  const packets = [];
  let description;
  let failed = null;
  const encoder = new AudioEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      if (meta?.decoderConfig?.description) description = new Uint8Array(meta.decoderConfig.description);
      // The length comes in millionths of a second; the track's clock is its sample rate.
      packets.push({ data, duration: Math.round(((chunk.duration ?? 20000) * SOUND_RATE) / 1e6), key: true });
    },
    error: (error) => { failed = error; },
  });
  encoder.configure({ codec: "opus", sampleRate: SOUND_RATE, numberOfChannels: 1, bitrate: 64000 });
  const block = SOUND_RATE / 10;
  for (let at = 0; at < SOUND_RATE * SECONDS; at += block) {
    const samples = new Float32Array(block);
    for (let i = 0; i < block; i++) samples[i] = 0.2 * Math.sin((2 * Math.PI * 440 * (at + i)) / SOUND_RATE);
    const data = new AudioData({
      format: "f32",
      sampleRate: SOUND_RATE,
      numberOfFrames: block,
      numberOfChannels: 1,
      timestamp: (at * 1e6) / SOUND_RATE,
      data: samples,
    });
    encoder.encode(data);
    data.close();
  }
  await encoder.flush();
  encoder.close();
  if (failed) throw failed;
  return { packets, description };
}
`;

function send(response, type, body) {
  response.writeHead(200, {
    "content-type": type,
    "cache-control": "no-store",
  });
  response.end(body);
}

/**
 * A server on a free local port for one proof: `/` is a page that runs `pageScript` as a module; `/core/...` and
 * `/noble/...` are the shared files. `title` names the page.
 */
export async function startProofServer(title, pageScript) {
  const page = `<!doctype html>
<meta charset="utf-8">
<title>${title}</title>
<script type="importmap">{"imports":{"@noble/hashes/":"/noble/"}}</script>
<video muted playsinline width="640" height="360"></video>
<script type="module" src="/page.js"></script>`;
  const server = createServer((request, response) => {
    try {
      const path = new URL(request.url, "http://localhost").pathname;
      if (path === "/") return send(response, "text/html", page);
      if (path === "/page.js")
        return send(response, "text/javascript", pageScript);
      if (path.startsWith("/core/") || path.startsWith("/noble/")) {
        const fromCore = path.startsWith("/core/");
        const base = fromCore ? core : noble;
        const file = normalize(join(base, path.slice(fromCore ? 6 : 7)));
        if (!file.startsWith(base)) throw new Error("outside");
        const text = readFileSync(file, "utf8");
        const js = file.endsWith(".ts")
          ? ts.transpileModule(text, {
              compilerOptions: {
                module: ts.ModuleKind.ESNext,
                target: ts.ScriptTarget.ES2022,
                verbatimModuleSyntax: true,
              },
            }).outputText
          : text;
        return send(response, "text/javascript", js);
      }
      response.writeHead(404);
      response.end();
    } catch {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, port: server.address().port };
}
