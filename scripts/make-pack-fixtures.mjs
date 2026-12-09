#!/usr/bin/env node
// Writes the stored-video fixtures the relay's media tests read (crates/buzz-media/tests/fixtures/stored-*).
//
// A stored video (docs/next-version/CREATE-STAKING.md section 8.2) is a signed list, one index per size, one pack per
// size and one sound pack. The packs come from the web app's own muxer, so these fixtures are made by that muxer too:
// the relay test then checks the real bytes the app uploads, not a hand-written copy. The frame bytes are made up:
// the relay reads only the boxes around them.
//
//   stored-pack-vp9.mp4  640x360 VP9 picture pack, two segments of three frames (via buildVideo)
//   stored-pack-opus.m4a two-channel 48 kHz Opus sound pack, two segments (via buildVideo)
//   stored-list.json     the list file buildVideo wrote for those two packs
//   stored-pack-avc.mp4  640x360 H.264 picture pack, two segments, written with pictureInit and segmentOf directly
//
// Remake them (they are committed; rerun only when video-mux.ts or video-list.ts changes the bytes):
//   node --experimental-strip-types --no-warnings scripts/make-pack-fixtures.mjs
// then run `cargo test -p buzz-media` to see the relay still accepts them.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildVideo } from "../packages/creaton-core/src/storage/video-build.ts";
import {
  pictureInit,
  segmentOf,
} from "../packages/creaton-core/src/storage/video-mux.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "crates/buzz-media/tests/fixtures");

/** Made-up frame bytes: byte i is (i * 31 + seed) mod 256. */
const bytesOf = (n, seed) =>
  Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 0xff);

function join2(pieces) {
  const all = new Uint8Array(pieces.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const piece of pieces) {
    all.set(piece, at);
    at += piece.length;
  }
  return all;
}

// Six picture frames at 30 a second on a 30000 clock: a key frame every third, so 100 ms segments cut in two.
const pictureFrames = Array.from({ length: 6 }, (_, i) => ({
  data: bytesOf(48, i),
  duration: 1000,
  key: i % 3 === 0,
}));
// Ten 20 ms Opus packets on a 48 kHz clock: two segments of 100 ms.
const soundPackets = Array.from({ length: 10 }, (_, i) => ({
  data: bytesOf(24, 100 + i),
  duration: 960,
  key: true,
}));

const built = buildVideo({
  sizes: [
    {
      track: {
        codec: "vp9",
        codecString: "vp09.00.21.08",
        width: 640,
        height: 360,
        timescale: 30_000,
      },
      framesPerSecond: 30,
      frames: pictureFrames,
    },
  ],
  sound: {
    track: { codec: "opus", channels: 2, sampleRate: 48_000 },
    packets: soundPackets,
  },
  segmentMs: 100,
});

const fileOf = (what, track) => {
  const file = built.files.find((f) => f.what === what && f.track === track);
  if (!file) throw new Error(`buildVideo gave no ${what} for ${track}`);
  return join2(file.pieces);
};

// A minimal avcC record: version 1, High profile, no constraints, level 3.0, four-byte lengths, one SPS, one PPS.
const sps = Uint8Array.of(0x67, 0x64, 0x00, 0x1e, 0xac, 0xd9);
const pps = Uint8Array.of(0x68, 0xeb, 0xe3, 0xcb);
const avcC = join2([
  Uint8Array.of(0x01, 0x64, 0x00, 0x1e, 0xff, 0xe1, 0x00, sps.length),
  sps,
  Uint8Array.of(0x01, 0x00, pps.length),
  pps,
]);
const avcPack = join2([
  pictureInit({
    codec: "avc",
    codecString: "avc1.64001e",
    width: 640,
    height: 360,
    timescale: 30_000,
    description: avcC,
  }),
  segmentOf(1, 0, pictureFrames.slice(0, 3)),
  segmentOf(2, 3000, pictureFrames.slice(3)),
]);

mkdirSync(out, { recursive: true });
const write = (name, bytes) => {
  writeFileSync(join(out, name), bytes);
  console.log(`${name}: ${bytes.length} bytes`);
};
write("stored-pack-vp9.mp4", fileOf("pack", 0));
write("stored-pack-opus.m4a", fileOf("pack", "sound"));
write("stored-list.json", fileOf("list", null));
write("stored-pack-avc.mp4", avcPack);
