// Reading a file back into a Blob for a push: nothing but the file the list names is handed on, and what has arrived is
// given to the Blob as it comes, never joined in the page.
import assert from "node:assert/strict";
import test from "node:test";

import { BLOB_FLUSH_BYTES, CopyDiffers, fileBlob } from "./keep-file-blob.ts";
import { FetchTooLong } from "../../video/lib/fetch-bytes.ts";
import { madeUp } from "./keep-send-testing.mjs";

const signal = () => new AbortController().signal;
/** A stream that hands `bytes` over in pieces of `piece` bytes. */
const streaming =
  (bytes, piece = 1000) =>
  async ({ onChunk, limit }) => {
    for (let at = 0; at < bytes.length; at += piece)
      onChunk(bytes.slice(at, at + piece));
    return Math.min(limit, bytes.length);
  };
const read = (blob) => blob.arrayBuffer().then((b) => new Uint8Array(b));

test("the file the list names comes back whole", async () => {
  const { bytes, part } = madeUp(5000, 1);
  const blob = await fileBlob({
    stream: streaming(bytes, 700),
    host: "https://h.example.org",
    part,
    signal: signal(),
  });
  assert.equal(blob.size, 5000);
  assert.deepEqual(await read(blob), bytes);
});

test("bytes that are not the file are refused, whatever their length", async () => {
  const { bytes, part } = madeUp(5000, 1);
  const wrong = bytes.slice();
  wrong[17] ^= 1;
  await assert.rejects(
    fileBlob({ stream: streaming(wrong), host: "h", part, signal: signal() }),
    CopyDiffers,
  );
});

test("a copy that is too short, or runs past the limit, is refused", async () => {
  const { bytes, part } = madeUp(5000, 2);
  await assert.rejects(
    fileBlob({
      stream: streaming(bytes.slice(0, 4000)),
      host: "h",
      part,
      signal: signal(),
    }),
    CopyDiffers,
  );
  await assert.rejects(
    fileBlob({
      stream: async () => {
        throw new FetchTooLong();
      },
      host: "h",
      part,
      signal: signal(),
    }),
    CopyDiffers,
  );
});

test("a read that fails is its own failure, not a different file", async () => {
  const { part } = madeUp(100, 3);
  await assert.rejects(
    fileBlob({
      stream: async () => {
        throw new Error("the server answered 503");
      },
      host: "h",
      part,
      signal: signal(),
    }),
    /503/,
  );
});

test("a stop is honoured, even when the stream finished", async () => {
  const { bytes, part } = madeUp(2000, 4);
  const stopped = new AbortController();
  await assert.rejects(
    fileBlob({
      stream: async ({ onChunk }) => {
        onChunk(bytes);
        stopped.abort();
      },
      host: "h",
      part,
      signal: stopped.signal,
    }),
    (error) => error.name === "AbortError",
  );
});

test("what has arrived is handed to the Blob every few megabytes, so the page never holds a long file", async () => {
  const total = BLOB_FLUSH_BYTES * 2 + 5000;
  const { bytes, part } = madeUp(total, 5);
  const Real = globalThis.Blob;
  const handed = [];
  globalThis.Blob = class extends Real {
    constructor(parts = [], options) {
      super(parts, options);
      handed.push(
        parts
          .filter((p) => p instanceof Uint8Array)
          .reduce((n, p) => n + p.length, 0),
      );
    }
  };
  try {
    const blob = await fileBlob({
      stream: streaming(bytes, 1024 * 1024),
      host: "h",
      part,
      signal: signal(),
    });
    assert.equal(blob.size, total);
    assert.ok(
      Math.max(...handed) <= BLOB_FLUSH_BYTES + 1024 * 1024,
      `most handed at once: ${Math.max(...handed)}`,
    );
    assert.ok(handed.filter((n) => n > 0).length >= 3);
  } finally {
    globalThis.Blob = Real;
  }
});

test("the stream is asked for no more than the file's length, and given the stop signal", async () => {
  const { bytes, part } = madeUp(3000, 6);
  const seen = {};
  const stopper = new AbortController();
  await fileBlob({
    stream: async (request) => {
      seen.limit = request.limit;
      seen.signal = request.signal;
      for (let at = 0; at < bytes.length; at += 1000)
        request.onChunk(bytes.slice(at, at + 1000));
    },
    host: "h",
    part,
    signal: stopper.signal,
  });
  assert.equal(seen.limit, part.bytes);
  assert.equal(seen.signal, stopper.signal);
});

test("a server that sends more than the list names is cut off at the limit, and its bytes are never joined into a file", async () => {
  const { bytes, part } = madeUp(3000, 7);
  const longer = Uint8Array.from([...bytes, ...bytes, ...bytes]);
  let delivered = 0;
  // a stream that does what the real one does: it stops with FetchTooLong when more than `limit` bytes would arrive
  const honest = async ({ onChunk, limit }) => {
    for (let at = 0; at < longer.length; at += 1000) {
      delivered += 1000;
      if (delivered > limit) throw new FetchTooLong();
      onChunk(longer.slice(at, at + 1000));
    }
  };
  await assert.rejects(
    fileBlob({ stream: honest, host: "h", part, signal: signal() }),
    CopyDiffers,
  );
  assert.ok(delivered <= part.bytes + 1000, `${delivered} bytes were taken`);
});

test("closing the dialog while a file is arriving ends the read through the signal it was given", async () => {
  const { part } = madeUp(3000, 8);
  const stopper = new AbortController();
  let reached = false;
  const waiting = fileBlob({
    stream: ({ signal: given }) =>
      new Promise((_, reject) => {
        reached = true;
        given.addEventListener("abort", () => reject(given.reason));
      }),
    host: "h",
    part,
    signal: stopper.signal,
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(reached);
  stopper.abort(new DOMException("Stopped.", "AbortError"));
  await assert.rejects(waiting, (error) => error.name === "AbortError");
});
