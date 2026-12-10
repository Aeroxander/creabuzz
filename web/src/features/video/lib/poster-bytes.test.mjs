import assert from "node:assert/strict";
import test from "node:test";

import { assertMetadataFree } from "@creaton/core/social/picture-bytes.ts";

import { cleanPoster } from "./poster-bytes.ts";

const segment = (marker, payload) =>
  Uint8Array.of(
    0xff,
    marker,
    (payload.length + 2) >> 8,
    (payload.length + 2) & 0xff,
    ...payload,
  );
const text = (s) => [...s].map((c) => c.charCodeAt(0));

/** A JPEG as a browser's encoder writes it: the file header, then a colour profile, then the parts that draw the picture. */
function browserJpeg() {
  const parts = [
    Uint8Array.of(0xff, 0xd8),
    segment(0xe0, [...text("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    segment(0xe2, [...text("ICC_PROFILE\0"), 1, 1, ...new Array(460).fill(7)]),
    segment(0xdb, new Array(65).fill(3)),
    segment(0xc0, [8, 0, 48, 0, 64, 1, 1, 0x11, 0]),
    segment(0xc4, new Array(20).fill(1)),
    segment(0xda, [1, 1, 0, 0, 63, 0]),
    Uint8Array.of(0x12, 0x34, 0xff, 0x00, 0x56, 0x78),
    Uint8Array.of(0xff, 0xd9),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());

test("the browser's own JPEG is one the server would refuse, and the cleaned poster is one it takes", async () => {
  const raw = browserJpeg();
  assert.throws(() => assertMetadataFree(raw, "image/jpeg"));
  const clean = await cleanPoster(new Blob([raw], { type: "image/jpeg" }));
  assert.ok(clean, "a poster was made");
  assert.equal(clean.type, "image/jpeg");
  const out = await bytesOf(clean);
  assert.doesNotThrow(() => assertMetadataFree(out, "image/jpeg"));
  // Only the colour profile went: the picture's own parts and its data stay, byte for byte.
  assert.equal(
    new TextDecoder("latin1").decode(out).includes("ICC_PROFILE"),
    false,
  );
  assert.ok(
    new TextDecoder("latin1")
      .decode(out)
      .includes(String.fromCharCode(0x12, 0x34, 0xff, 0x00, 0x56, 0x78)),
  );
});

test("a poster that cannot be made clean is none, not a file the server refuses", async () => {
  assert.equal(
    await cleanPoster(
      new Blob([Uint8Array.of(1, 2, 3)], { type: "image/jpeg" }),
    ),
    null,
  );
  // A JPEG cut short has no end: it is not made up into one.
  const cut = browserJpeg().subarray(0, 40);
  assert.equal(await cleanPoster(new Blob([cut])), null);
});
