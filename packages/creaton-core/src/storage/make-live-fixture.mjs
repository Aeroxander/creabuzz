// Makes packages/creaton-core/src/storage/live-fixture.json: a short live made with the page's own code (the muxer, the
// head signer and the permission signer), with keys and times fixed in the file. The relay's Rust tests read the same
// file, so the two sides are checked against each other's bytes. Run from the repository root:
//   node --experimental-strip-types --no-warnings packages/creaton-core/src/storage/make-live-fixture.mjs
import { writeFileSync } from "node:fs";

import { bytesToHex } from "@noble/hashes/utils.js";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";

import { signDelegation } from "./live-delegation.ts";
import { signHead } from "./live-head.ts";
import { hashOf } from "./video-list.ts";
import { pictureInit, segmentOf, soundInit } from "./video-mux.ts";

const NOW = 1_800_000_000;
const SESSION = "fixture-live-0001";
const account = generateSecretKey();
const key = generateSecretKey();
const keyHex = getPublicKey(key);

const picture = {
  codec: "vp9",
  codecString: "vp09.00.31.08",
  width: 1280,
  height: 720,
  timescale: 90_000,
};
const sound = { codec: "opus", channels: 2, sampleRate: 48_000 };
const frames = (n) =>
  [0, 1, 2, 3].map((i) => ({
    data: Uint8Array.from({ length: 400 }, (_, j) => (j * 7 + n + i) & 0xff),
    duration: 22_500,
    key: i === 0,
  }));
const files = {};
const part = (bytes) => {
  const hash = hashOf(bytes);
  files[hash] = bytesToHex(bytes);
  return { hash, bytes: bytes.length };
};

const initPart = part(pictureInit(picture));
const soundPart = part(soundInit(sound));
const pieces = [1, 2, 3].map((n) => ({
  n,
  at: (n - 1) * 1000,
  ms: 1000,
  parts: [part(segmentOf(n, (n - 1) * 90_000, frames(n)))],
}));
const tracks = [
  {
    kind: "picture",
    codec: picture.codecString,
    width: 1280,
    height: 720,
    bitsPerSecond: 2_500_000,
    init: initPart,
  },
];
const heads = [];
let previous = null;
for (const [i, window] of [[0], [0, 1], [0, 1, 2]].entries()) {
  const text = signHead(
    key,
    {
      session: SESSION,
      seq: i + 1,
      previous,
      pieceMs: 1000,
      ended: false,
      tracks,
      pieces: window.map((k) => pieces[k]),
    },
    NOW,
  );
  previous = JSON.parse(text).id;
  heads.push(text);
}
const last = signHead(
  key,
  {
    session: SESSION,
    seq: 4,
    previous,
    pieceMs: 1000,
    ended: true,
    tracks,
    pieces: pieces,
  },
  NOW,
);

const fixture = {
  note: "Made by scripts/make-live-fixture.mjs. Read by live-fixture.test.mjs and by the relay's live tests.",
  now: NOW,
  session: SESSION,
  accountKey: getPublicKey(account),
  sessionKey: keyHex,
  delegation: signDelegation(bytesToHex(account), keyHex, NOW, 3600),
  heads,
  lastHead: last,
  soundInit: soundPart.hash,
  files,
};
writeFileSync(
  new URL("./live-fixture.json", import.meta.url),
  `${JSON.stringify(fixture, null, 1)}\n`,
);
console.log(
  `fixture: ${Object.keys(files).length} files, ${heads.length + 1} heads`,
);
