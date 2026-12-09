import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import { UPLOAD_LIMITS } from "@creaton/core/client/upload-limits.ts";

import {
  OriginalRefused,
  originalLimit,
  readOriginal,
  SMALL_DEVICE_ORIGINAL_BYTES,
} from "./read-original.ts";

const bytesOf = (n, seed) =>
  Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 0xff);
const hashOf = (data) => createHash("sha256").update(data).digest("hex");

/** A server that sends `body` in chunks of `size`, and records what it was asked. */
function serving(body, size = 1000) {
  const asked = [];
  const fetchStream = async ({ file, limit, onChunk }) => {
    asked.push({ file, limit });
    let sent = 0;
    for (let at = 0; at < body.length; at += size) {
      const chunk = body.slice(at, at + size);
      if (sent + chunk.length > limit) throw new Error("more than the part");
      onChunk(chunk);
      sent += chunk.length;
    }
    return sent;
  };
  return { asked, fetchStream };
}

const read = (server, part, limitBytes = 10 ** 9) =>
  readOriginal({
    fetchStream: server.fetchStream,
    host: "https://s.test",
    part,
    limitBytes,
    signal: new AbortController().signal,
  });

test("the original is handed over only when it is the file the post names", async () => {
  const body = bytesOf(4500, 3);
  const part = { hash: hashOf(body), bytes: body.length };
  const blob = await read(serving(body), part);
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), body);
  assert.equal(blob.type, "video/mp4");

  // One byte changed, same length: refused.
  const changed = body.slice();
  changed[2000] ^= 0xff;
  await assert.rejects(
    read(serving(changed), part),
    (error) => error instanceof OriginalRefused && error.reason === "changed",
  );
  // Shorter than named: refused.
  await assert.rejects(
    read(serving(body.slice(0, 4400)), part),
    (error) => error instanceof OriginalRefused && error.reason === "changed",
  );
});

test("the file is read chunk by chunk, never joined into one buffer, and the read is limited to its length", async () => {
  const body = bytesOf(4500, 5);
  const part = { hash: hashOf(body), bytes: body.length };
  const server = serving(body);
  const made = [];
  const RealUint8Array = globalThis.Uint8Array;
  // Any buffer the size of the whole file made while reading would be a joined copy.
  globalThis.Uint8Array = class extends RealUint8Array {
    constructor(...args) {
      super(...args);
      if (this.length === body.length) made.push(this.length);
    }
  };
  try {
    await read(server, part);
  } finally {
    globalThis.Uint8Array = RealUint8Array;
  }
  assert.deepEqual(made, []);
  assert.deepEqual(server.asked, [{ file: part, limit: part.bytes }]);
});

test("a file larger than this device plays is not read at all", async () => {
  const body = bytesOf(100, 1);
  const server = serving(body);
  await assert.rejects(
    read(server, { hash: hashOf(body), bytes: 100 }, 99),
    (error) => error instanceof OriginalRefused && error.reason === "too-large",
  );
  assert.deepEqual(server.asked, []);
  assert.equal(originalLimit(4), SMALL_DEVICE_ORIGINAL_BYTES);
  assert.equal(originalLimit(2), SMALL_DEVICE_ORIGINAL_BYTES);
  assert.equal(originalLimit(8), UPLOAD_LIMITS.video);
  assert.equal(originalLimit(undefined), UPLOAD_LIMITS.video);
});
