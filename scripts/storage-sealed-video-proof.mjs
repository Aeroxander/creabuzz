#!/usr/bin/env node
// Proof, in a real browser, that a PRIVATE stored video works end to end: sealed by the shared upload code, served by a
// server that lies, opened only with the right key, and played.
//
// A headless Chromium encodes twelve seconds of drawn video at two sizes, and a tone, with its own encoders, then:
//   - builds the video twice from the same encoded frames, once in the clear and once sealed
//     (packages/creaton-core/src/storage/video-build-sealed.ts), so the page can say what the player should get;
//   - plays the sealed video through the shared reading loop from two made-up servers, one of which changes a byte of
//     every segment it serves, with a key desk that holds the right key;
//   - tries to open it with a desk that holds a wrong key, with a desk that refuses, and with no desk at all.
// This script then checks what the page reports:
//   - the stored segments are scrambled (they are not the clear ones) and have the clear ones' lengths;
//   - each piece the player handed over is, byte for byte, the clear video's piece: the hash check came first, so the
//     changed segments were never unscrambled, and the lying server was asked once and then not again;
//   - the browser decoded and played what the player handed over: both sizes, the sound, and a jump;
//   - a wrong key, a refusal and no desk each stopped at the door, before any index or segment was fetched.
//
// Run:  node scripts/storage-sealed-video-proof.mjs
// Needs the `typescript` and `playwright` packages to be resolvable (set NODE_PATH when they are installed elsewhere),
// and a Chromium that Playwright can launch (PLAYWRIGHT_CHROMIUM names another one).
import { createRequire } from "node:module";

import { ENCODE_SOURCE, startProofServer } from "./storage-proof-shared.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");

// What runs in the page.
const PAGE_SCRIPT = `
import { joinPieces } from "/core/file-pieces.ts";
import { buildVideo, SegmentClock, segmentTicks } from "/core/video-build.ts";
import { buildSealedVideo } from "/core/video-build-sealed.ts";
import { HandDesk } from "/core/key-desk.ts";
import { hashOf } from "/core/video-list.ts";
import { ladderFor } from "/core/video-ladder.ts";
import { VideoSession } from "/core/video-session.ts";

${ENCODE_SOURCE}

const PLAN = "proof";
const PERIOD = 3;

const deskWith = (key) => {
  const desk = new HandDesk();
  desk.add(PLAN, PERIOD, key);
  return desk;
};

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

  // The upload side: encoded once, built twice.
  const ladder = ladderFor({ width: 1280, height: 720, framesPerSecond: FPS }, "vp9");
  const encodedSizes = [];
  for (const step of ladder) {
    const encoded = await encode(step);
    encodedSizes.push({
      track: { codec: "vp9", codecString: CODEC, width: step.width, height: step.height, timescale: CLOCK, description: encoded.description },
      framesPerSecond: step.framesPerSecond,
      frames: encoded.frames,
    });
  }
  const tone = await encodeSound();
  const source = {
    sizes: encodedSizes,
    sound: { track: { codec: "opus", channels: 1, sampleRate: SOUND_RATE, description: tone.description }, packets: tone.packets },
  };
  const periodKey = crypto.getRandomValues(new Uint8Array(32));
  const clear = buildVideo(source);
  const sealed = await buildSealedVideo({ ...source, seal: { plan: PLAN, period: PERIOD, periodKey } });
  result.version = sealed.list.version;
  result.accessScope = sealed.list.access && sealed.list.access.scope;

  const files = new Map();
  for (const file of sealed.files) files.set(file.part.hash, joinPieces(file.pieces));
  const packOf = (built, lines) => built.files.find((f) => f.what === "pack" && f.track === lines);
  // The clear segments of each size, by the size's place (smallest first), and the stored ones.
  const segmentsOf = (built, place) => packOf(built, place).pieces.slice(1);
  result.storedScrambled = true;
  result.sameLengths = true;
  for (let place = 0; place < ladder.length; place++) {
    const a = segmentsOf(clear, place);
    const b = segmentsOf(sealed, place);
    if (a.length !== b.length) result.sameLengths = false;
    a.forEach((segment, i) => {
      if (segment.length !== b[i].length) result.sameLengths = false;
      if (hashOf(segment) === hashOf(b[i])) result.storedScrambled = false;
    });
  }
  result.fileCount = sealed.files.length;

  // Two servers. "changer" changes a byte in every segment it serves and is honest about everything else.
  const asked = [];
  const fetchBytes = async ({ host, file, range }) => {
    const whole = files.get(file.hash);
    if (!whole) throw new Error("no such file");
    const data = range === null ? whole.slice() : whole.slice(range.from, range.to + 1);
    const segment = range !== null && range.from > 0;
    asked.push(host + (segment ? ":segment" : ":other"));
    if (host === "changer" && segment) data[data.length - 20] ^= 0xff;
    return data;
  };
  const canPlay = (codec) => MediaSource.isTypeSupported('video/mp4; codecs="' + codec + '"');
  const open = (desk, hosts) =>
    VideoSession.open({ list: sealed.listPart, hosts, fetchBytes, canPlay, desk });

  // The doors: no desk, a desk with a wrong key, a desk that refuses, a desk that holds nothing. Nothing but the list
  // may be fetched, and the person is told in words, not codes.
  result.doors = [];
  const refusing = { keyFor: async () => ({ ok: false, reason: "not-paid-up" }) };
  for (const [name, desk] of [
    ["no desk", undefined],
    ["wrong key", deskWith(crypto.getRandomValues(new Uint8Array(32)))],
    ["refusing desk", refusing],
    ["empty desk", new HandDesk()],
  ]) {
    asked.length = 0;
    let outcome = "opened";
    let refusal = null;
    let message = "";
    try {
      const session = await open(desk, ["honest"]);
      session.close();
    } catch (error) {
      outcome = error.failure ?? "other";
      refusal = error.refusal ?? null;
      message = String(error.message);
    }
    result.doors.push({ name, outcome, refusal, message, fetched: asked.slice() });
  }
  asked.length = 0;

  // The watching side: the right key, a server that changes segments first in the order, and an honest one.
  let deskAsks = 0;
  const desk = { keyFor: async (request) => { deskAsks += 1; return deskWith(periodKey).keyFor(request); } };
  const session = await open(desk, ["changer", "honest"]);
  result.deskAsks = deskAsks;
  const video = document.querySelector("video");
  const mediaSource = new MediaSource();
  const url = URL.createObjectURL(mediaSource);
  video.src = url;
  await new Promise((r) => mediaSource.addEventListener("sourceopen", r, { once: true }));
  const buffer = mediaSource.addSourceBuffer('video/mp4; codecs="' + CODEC + '"');
  const soundBuffer = mediaSource.addSourceBuffer('audio/mp4; codecs="opus"');
  const appendTo = (to, bytes) =>
    new Promise((resolve, reject) => {
      to.addEventListener("updateend", resolve, { once: true });
      to.addEventListener("error", () => reject(new Error("the browser refused a part")), { once: true });
      to.appendBuffer(bytes);
    });
  result.pieces = [];
  result.piecesMatchClear = true;
  result.soundMatchesClear = true;
  let view = { loadedMs: 0, viewLines: 360 };
  for (;;) {
    const piece = await session.step(view);
    if (piece === "end") break;
    // What a clear upload would have stored for this size and segment.
    const wanted = segmentsOf(clear, piece.size)[piece.number];
    if (hashOf(piece.data) !== hashOf(wanted)) result.piecesMatchClear = false;
    if (piece.init) await appendTo(buffer, piece.init);
    await appendTo(buffer, piece.data);
    result.pieces.push({ number: piece.number, lines: session.sizes[piece.size].lines, init: piece.init !== null });
    view = { loadedMs: 30000, viewLines: 2160 };
  }
  result.soundPieces = 0;
  for (;;) {
    const piece = await session.stepSound();
    if (piece === "end") break;
    const wanted = packOf(clear, "sound").pieces.slice(1)[piece.number];
    if (hashOf(piece.data) !== hashOf(wanted)) result.soundMatchesClear = false;
    if (piece.init) await appendTo(soundBuffer, piece.init);
    await appendTo(soundBuffer, piece.data);
    result.soundPieces += 1;
  }
  mediaSource.endOfStream();
  result.asked = asked.slice();
  result.bufferedEnd = buffer.buffered.length ? buffer.buffered.end(buffer.buffered.length - 1) : 0;
  result.soundBufferedEnd = soundBuffer.buffered.length
    ? soundBuffer.buffered.end(soundBuffer.buffered.length - 1)
    : 0;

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

  // A jump: the next piece is the one playing there, unscrambled with the right counter.
  session.seek(9500);
  const jumped = await session.step(view);
  result.jumpedTo = jumped.number;
  result.jumpMatchesClear = hashOf(jumped.data) === hashOf(segmentsOf(clear, jumped.size)[jumped.number]);
  session.close();
  video.removeAttribute("src");
  video.load();
  URL.revokeObjectURL(url);
  return result;
}

run().then(
  (result) => { window.proof = result; },
  (error) => { window.proof = { error: String(error && error.stack || error) }; },
);
`;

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
  expect(
    result.version === 2,
    `the list should be version 2, is ${result.version}`,
  );
  expect(
    result.accessScope === "period",
    "the list should carry its access block",
  );
  expect(
    result.fileCount === 7,
    `expected 7 files to store, got ${result.fileCount}`,
  );
  expect(
    result.storedScrambled,
    "every stored segment should differ from the clear one",
  );
  expect(
    result.sameLengths,
    "stored segments should be as long as the clear ones",
  );

  // The doors.
  const doors = result.doors ?? [];
  expect(doors.length === 4, `expected 4 doors, got ${doors.length}`);
  const want = {
    "no desk": "not-held",
    "wrong key": "bad-answer",
    "refusing desk": "not-paid-up",
    "empty desk": "not-held",
  };
  for (const door of doors) {
    expect(
      door.outcome === "locked" && door.refusal === want[door.name],
      `${door.name}: expected a refusal "${want[door.name]}", got ${door.outcome} / ${door.refusal}`,
    );
    expect(
      door.fetched.length === 1 && door.fetched[0] === "honest:other",
      `${door.name}: only the list may be fetched, fetched ${door.fetched}`,
    );
    expect(
      door.message.length > 20 &&
        !/bad-answer|not-held|locked/.test(door.message),
      `${door.name}: the person should be told in plain words, was told "${door.message}"`,
    );
  }

  // The watching side.
  expect(
    result.deskAsks === 1,
    `the desk should be asked once, was asked ${result.deskAsks}`,
  );
  const pieces = result.pieces ?? [];
  expect(pieces.length === 3, `expected 3 pieces, got ${pieces.length}`);
  expect(
    JSON.stringify(pieces.map((p) => p.lines)) === "[360,720,720]",
    `expected the sizes 360, 720, 720, got ${pieces.map((p) => p.lines)}`,
  );
  expect(
    result.piecesMatchClear,
    "every picture piece should be exactly the clear video's piece",
  );
  expect(
    result.soundMatchesClear,
    "every sound piece should be exactly the clear video's piece",
  );
  expect(
    result.jumpMatchesClear,
    "the piece after a jump should be exactly the clear video's piece",
  );
  const segmentAsks = (result.asked ?? []).filter((a) =>
    a.endsWith(":segment"),
  );
  expect(
    segmentAsks.filter((a) => a.startsWith("changer")).length === 1,
    `the server that changes segments should be asked for one and no more, was asked ${segmentAsks}`,
  );
  expect(
    segmentAsks.filter((a) => a.startsWith("honest")).length ===
      3 + result.soundPieces,
    `every piece should come from the honest server, asks were ${segmentAsks}`,
  );
  expect(
    Math.abs(result.bufferedEnd - 12) < 0.2,
    `the browser should hold 12 seconds of picture, holds ${result.bufferedEnd}`,
  );
  expect(
    Math.abs(result.soundBufferedEnd - 12) < 0.3,
    `the browser should hold 12 seconds of sound, holds ${result.soundBufferedEnd}`,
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
    result.soundBytesDecoded === null || result.soundBytesDecoded > 0,
    "no sound was decoded while playing",
  );
  expect(
    result.jumpedTo === 2,
    `a jump to 9.5 seconds should give segment 2, gave ${result.jumpedTo}`,
  );
  return problems;
}

const { server, port } = await startProofServer(
  "Private stored video proof",
  PAGE_SCRIPT,
);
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
  "\nProven: a private video was sealed, a lying server and a wrong key were refused, the right key played it (both sizes, sound, a jump), and every piece equals the clear video's.",
);
