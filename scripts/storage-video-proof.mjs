#!/usr/bin/env node
// Proof, in a real browser, that the stored-video code works end to end.
//
// A headless Chromium encodes twelve seconds of drawn video at two sizes, and a tone, with its own encoders, wraps and packs them with
// the shared code (packages/creaton-core/src/storage), and then plays it back through the shared reading loop from two
// made-up servers, one of which changes the picture in every segment it serves. The page then reports what happened,
// and this script checks it:
//   - the browser accepted and played what the wrapper wrote;
//   - the player started on the small size and went up to the large one;
//   - the changed segments were never shown: each piece came from the honest server, and the other one was not asked
//     again;
//   - the sound came through the same way and was decoded;
//   - a jump lands on the right segment.
//
// Run:  node scripts/storage-video-proof.mjs
// Needs the `typescript` and `playwright` packages to be resolvable (set NODE_PATH when they are installed elsewhere),
// and a Chromium that Playwright can launch (PLAYWRIGHT_CHROMIUM names another one).
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const { chromium } = require("playwright");

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const core = join(root, "packages/creaton-core/src/storage");
const noble = dirname(
  createRequire(join(root, "packages/creaton-core/package.json")).resolve(
    "@noble/hashes/sha2.js",
  ),
);

const PAGE = `<!doctype html>
<meta charset="utf-8">
<title>Stored video proof</title>
<script type="importmap">{"imports":{"@noble/hashes/":"/noble/"}}</script>
<video muted playsinline width="640" height="360"></video>
<script type="module" src="/page.js"></script>`;

// What runs in the page.
const PAGE_SCRIPT = `
import { buildPack, fileBytes, hashOf } from "/core/video-list.ts";
import { cutIntoSegments, pictureInit, segmentOf, soundInit, ticksOf } from "/core/video-mux.ts";
import { ladderFor } from "/core/video-ladder.ts";
import { VideoSession } from "/core/video-session.ts";

const FPS = 15;
const SECONDS = 12;
const SEGMENT_SECONDS = 4;
const CLOCK = FPS * 1000;
const CODEC = "vp09.00.31.08";

function join(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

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
    encoder.encode(frame, { keyFrame: i % (FPS * SEGMENT_SECONDS) === 0 });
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

function packSound(encoded) {
  const init = soundInit({ codec: "opus", channels: 1, sampleRate: SOUND_RATE, description: encoded.description });
  let startsAt = 0;
  const segments = cutIntoSegments(encoded.packets, SEGMENT_SECONDS * SOUND_RATE).map((frames, i) => {
    const data = segmentOf(i + 1, startsAt, frames, "sound");
    const ticks = ticksOf(frames);
    startsAt += ticks;
    return { data, ms: Math.round((ticks * 1000) / SOUND_RATE) };
  });
  const built = buildPack({ init, segments });
  return { built, bytes: join([init, ...segments.map((s) => s.data)]) };
}

function pack(step, encoded) {
  const init = pictureInit({
    codec: "vp9",
    codecString: CODEC,
    width: step.width,
    height: step.height,
    timescale: CLOCK,
    description: encoded.description,
  });
  let startsAt = 0;
  const segments = cutIntoSegments(encoded.frames, SEGMENT_SECONDS * CLOCK).map((frames, i) => {
    const data = segmentOf(i + 1, startsAt, frames);
    const ticks = ticksOf(frames);
    startsAt += ticks;
    return { data, ms: (ticks * 1000) / CLOCK };
  });
  const built = buildPack({ init, segments });
  return { built, bytes: join([init, ...segments.map((s) => s.data)]) };
}

async function run() {
  const result = { stages: [] };
  const support = await VideoEncoder.isConfigSupported({ codec: CODEC, width: 1280, height: 720 });
  result.encoderSupported = support.supported;
  result.playerSupported = MediaSource.isTypeSupported('video/mp4; codecs="' + CODEC + '"');
  const soundSupport = await AudioEncoder.isConfigSupported({ codec: "opus", sampleRate: SOUND_RATE, numberOfChannels: 1 });
  result.soundEncoderSupported = soundSupport.supported;
  result.soundPlayerSupported = MediaSource.isTypeSupported('audio/mp4; codecs="opus"');
  if (!support.supported || !result.playerSupported) return result;
  if (!soundSupport.supported || !result.soundPlayerSupported) return result;

  // The upload side: the ladder for a 1280x720 source, encoded and packed.
  const ladder = ladderFor({ width: 1280, height: 720, framesPerSecond: FPS }, "vp9");
  result.ladder = ladder.map((s) => s.width + "x" + s.height + " " + s.bitsPerSecond);
  const files = new Map();
  const sizes = [];
  const segmentHashes = new Set();
  for (const step of ladder) {
    const encoded = await encode(step);
    const made = pack(step, encoded);
    files.set(made.built.pack.hash, made.bytes);
    files.set(made.built.indexPart.hash, made.built.indexFile);
    sizes.push({
      lines: step.lines,
      width: step.width,
      height: step.height,
      framesPerSecond: step.framesPerSecond,
      codec: CODEC,
      bitsPerSecond: step.bitsPerSecond,
      pack: made.built.pack,
      index: made.built.indexPart,
    });
    result.stages.push(step.lines + " lines: " + encoded.frames.length + " frames, " +
      made.built.index.segments.length + " segments, " + made.bytes.length + " bytes");
  }
  const tone = await encodeSound();
  const sound = packSound(tone);
  files.set(sound.built.pack.hash, sound.bytes);
  files.set(sound.built.indexPart.hash, sound.built.indexFile);
  result.stages.push("sound: " + tone.packets.length + " packets, " +
    sound.built.index.segments.length + " segments, " + sound.bytes.length + " bytes, header " +
    (tone.description ? tone.description.length + " bytes" : "none"));
  const audio = { codec: "opus", bitsPerSecond: 64000, pack: sound.built.pack, index: sound.built.indexPart };
  const list = { version: 1, durationMs: SECONDS * 1000, sizes, audio, poster: null };
  const listFile = fileBytes(list);
  const listPart = { hash: hashOf(listFile), bytes: listFile.length };
  files.set(listPart.hash, listFile);

  // Two servers. "changer" is honest about the small files and the opening parts, and changes every segment.
  const asked = [];
  const fetchBytes = async ({ host, file, range }) => {
    const whole = files.get(file.hash);
    if (!whole) throw new Error("no such file");
    const data = range === null ? whole : whole.slice(range.from, range.to + 1);
    const segment = range !== null && range.from > 0;
    asked.push(host + (segment ? ":segment" : ":other"));
    if (host === "changer" && segment) data[data.length - 20] ^= 0xff;
    return data;
  };

  // The watching side.
  const session = await VideoSession.open({
    list: listPart,
    hosts: ["changer", "honest"],
    fetchBytes,
    canPlay: (codec) => MediaSource.isTypeSupported('video/mp4; codecs="' + codec + '"'),
  });
  const video = document.querySelector("video");
  const source = new MediaSource();
  video.src = URL.createObjectURL(source);
  await new Promise((r) => source.addEventListener("sourceopen", r, { once: true }));
  const buffer = source.addSourceBuffer('video/mp4; codecs="' + CODEC + '"');
  const soundBuffer = source.addSourceBuffer('audio/mp4; codecs="opus"');
  const appendTo = (to, bytes) =>
    new Promise((resolve, reject) => {
      to.addEventListener("updateend", resolve, { once: true });
      to.addEventListener("error", () => reject(new Error("the browser refused a part")), { once: true });
      to.appendBuffer(bytes);
    });
  const append = (bytes) => appendTo(buffer, bytes);
  result.pieces = [];
  // The first piece on a small player, the rest on a large one with plenty loaded.
  let view = { loadedMs: 0, viewLines: 360 };
  for (;;) {
    const piece = await session.step(view);
    if (piece === "end") break;
    if (piece.init) await append(piece.init);
    await append(piece.data);
    result.pieces.push({ number: piece.number, lines: session.sizes[piece.size].lines, init: piece.init !== null });
    view = { loadedMs: 30000, viewLines: 2160 };
  }
  result.soundPieces = [];
  for (;;) {
    const piece = await session.stepSound();
    if (piece === "end") break;
    if (piece.init) await appendTo(soundBuffer, piece.init);
    await appendTo(soundBuffer, piece.data);
    result.soundPieces.push({ number: piece.number, init: piece.init !== null });
  }
  result.soundBufferedEnd = soundBuffer.buffered.length
    ? soundBuffer.buffered.end(soundBuffer.buffered.length - 1)
    : 0;
  source.endOfStream();
  result.asked = asked;
  result.bufferedEnd = buffer.buffered.length ? buffer.buffered.end(buffer.buffered.length - 1) : 0;

  // Play it, and note the picture's height as it goes.
  result.heights = [];
  const note = () => {
    const height = video.videoHeight;
    if (height && result.heights.at(-1) !== height) result.heights.push(height);
  };
  video.addEventListener("resize", note);
  video.playbackRate = 4;
  await video.play();
  await new Promise((resolve, reject) => {
    const started = performance.now();
    const tick = () => {
      note();
      if (video.error) return reject(new Error("playback failed: " + video.error.message));
      if (video.ended || video.currentTime >= 11) return resolve();
      if (performance.now() - started > 60000) return reject(new Error("playback did not get to the end"));
      setTimeout(tick, 50);
    };
    tick();
  });
  result.playedTo = video.currentTime;
  result.soundBytesDecoded = video.webkitAudioDecodedByteCount ?? null;
  result.duration = video.duration;

  // A jump: the next piece is the one playing there.
  session.seek(9500);
  const jumped = await session.step(view);
  result.jumpedTo = jumped.number;
  return result;
}

run().then(
  (result) => { window.proof = result; },
  (error) => { window.proof = { error: String(error && error.stack || error) }; },
);
`;

function send(response, type, body) {
  response.writeHead(200, {
    "content-type": type,
    "cache-control": "no-store",
  });
  response.end(body);
}

const server = createServer((request, response) => {
  try {
    const path = new URL(request.url, "http://localhost").pathname;
    if (path === "/") return send(response, "text/html", PAGE);
    if (path === "/page.js")
      return send(response, "text/javascript", PAGE_SCRIPT);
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

function check(result) {
  const problems = [];
  const expect = (ok, text) => {
    if (!ok) problems.push(text);
  };
  if (result.error) return [result.error];
  expect(result.encoderSupported, "this browser cannot encode VP9");
  expect(result.playerSupported, "this browser cannot play VP9 in MP4");
  expect(result.soundEncoderSupported, "this browser cannot encode Opus");
  expect(result.soundPlayerSupported, "this browser cannot play Opus in MP4");
  if (problems.length) return problems;
  const pieces = result.pieces ?? [];
  expect(pieces.length === 3, `expected 3 pieces, got ${pieces.length}`);
  expect(
    JSON.stringify(pieces.map((p) => p.lines)) === "[360,720,720]",
    `expected the sizes 360, 720, 720, got ${pieces.map((p) => p.lines)}`,
  );
  expect(
    JSON.stringify(pieces.map((p) => p.init)) === "[true,true,false]",
    "the opening part should come with the first piece and with the change of size",
  );
  const segmentAsks = (result.asked ?? []).filter((a) =>
    a.endsWith(":segment"),
  );
  expect(
    segmentAsks.filter((a) => a.startsWith("changer")).length === 1,
    `the server that changes segments should be asked for one and no more, was asked ${segmentAsks}`,
  );
  const soundPieces = result.soundPieces ?? [];
  expect(
    soundPieces.length >= 3 && soundPieces.length <= 4,
    `expected 3 or 4 pieces of sound, got ${soundPieces.length}`,
  );
  expect(
    soundPieces.every((p, i) => p.init === (i === 0)),
    "the sound's opening part should come with its first piece only",
  );
  expect(
    Math.abs(result.soundBufferedEnd - 12) < 0.3,
    `the browser should hold 12 seconds of sound, holds ${result.soundBufferedEnd}`,
  );
  expect(
    result.soundBytesDecoded === null || result.soundBytesDecoded > 0,
    "no sound was decoded while playing",
  );
  // Three pieces of picture and the sound's while loading, one more after the jump.
  expect(
    segmentAsks.filter((a) => a.startsWith("honest")).length ===
      4 + soundPieces.length,
    `every piece should come from the honest server, asks were ${segmentAsks}`,
  );
  expect(
    Math.abs(result.bufferedEnd - 12) < 0.2,
    `the browser should hold 12 seconds, holds ${result.bufferedEnd}`,
  );
  expect(
    result.playedTo >= 11,
    `playback should reach the end, reached ${result.playedTo}`,
  );
  expect(
    JSON.stringify(result.heights) === "[360,720]",
    `the picture should go from 360 to 720 lines, went ${result.heights}`,
  );
  expect(
    result.jumpedTo === 2,
    `a jump to 9.5 seconds should give segment 2, gave ${result.jumpedTo}`,
  );
  return problems;
}

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const browser = await chromium.launch(
  process.env.PLAYWRIGHT_CHROMIUM
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM }
    : {},
);
let problems;
let result;
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => window.proof !== undefined, null, {
    timeout: 180_000,
  });
  result = await page.evaluate(() => window.proof);
  problems = [...errors, ...check(result)];
} finally {
  await browser.close();
  server.close();
}
console.log(JSON.stringify(result, null, 2));
if (problems.length) {
  console.error(`\nNOT PROVEN:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log(
  "\nProven: picture and sound encoded, packed, served by a lying and an honest server, checked, played, size changed, jumped.",
);
