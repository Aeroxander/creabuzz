// Working out deal openings from the server's copy: the same values as the whole file in memory, a copy that differs
// stops everything, a longer copy is refused by the read itself, and a read that is called off stops at once.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import { dealOpening } from "@creaton/core/storage/deal.ts";

import { makeFetchStream } from "../../video/lib/fetch-bytes.ts";
import { KeepStop, readOpenings } from "./keep-openings.ts";

const HOST = "https://media.test";
const bytesOf = (n, seed) =>
  Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 0xff);
const partOf = (bytes) => ({
  hash: createHash("sha256").update(bytes).digest("hex"),
  bytes: bytes.length,
});

/** A server holding `bodies` (by hash), answering signed reads of its media path with the body in `piece`-byte chunks. */
function server(bodies, { piece = 700, hold } = {}) {
  const asked = [];
  const fetch = async (url, init) => {
    const hash = new URL(url).pathname.split("/").pop();
    asked.push(hash);
    const body = bodies.get(hash);
    if (!body) return new Response(null, { status: 404 });
    let at = 0;
    return new Response(
      new ReadableStream({
        async pull(controller) {
          if (hold && at > 0) await hold(init.signal);
          if (at >= body.length) return controller.close();
          controller.enqueue(body.slice(at, at + piece));
          at += piece;
        },
      }),
      { status: 200 },
    );
  };
  return {
    asked,
    stream: makeFetchStream({
      header: async () => "Nostr signed",
      drop: () => {},
      fetch,
    }),
  };
}

const FILES = [1, 1024, 1025, 5000, 70_001].map((n, i) => bytesOf(n, i + 1));

test("the server's right bytes give the same openings as each whole file in memory", async () => {
  const parts = FILES.map(partOf);
  const { stream } = server(new Map(FILES.map((b, i) => [parts[i].hash, b])));
  const openings = await readOpenings({
    files: parts,
    host: HOST,
    stream,
    signal: new AbortController().signal,
  });
  assert.equal(openings.size, FILES.length);
  for (const [i, bytes] of FILES.entries())
    assert.deepEqual(openings.get(parts[i].hash), dealOpening(bytes));
});

test("one changed byte in the server's copy stops everything: the copy differs", async () => {
  const parts = FILES.map(partOf);
  const changed = FILES.map((b) => b.slice());
  changed[3][4321] ^= 1;
  const { stream } = server(new Map(changed.map((b, i) => [parts[i].hash, b])));
  await assert.rejects(
    readOpenings({
      files: parts,
      host: HOST,
      stream,
      signal: new AbortController().signal,
    }),
    (error) =>
      error instanceof KeepStop && error.reason === "server-copy-differs",
  );
});

test("a shorter copy differs too", async () => {
  const [bytes] = [FILES[3]];
  const part = partOf(bytes);
  const { stream } = server(new Map([[part.hash, bytes.slice(0, 4999)]]));
  await assert.rejects(
    readOpenings({
      files: [part],
      host: HOST,
      stream,
      signal: new AbortController().signal,
    }),
    (error) => error.reason === "server-copy-differs",
  );
});

test("a longer copy is refused by the read itself, before its extra bytes are handed on", async () => {
  const bytes = FILES[3];
  const part = partOf(bytes);
  const longer = new Uint8Array(bytes.length + 2048);
  longer.set(bytes);
  const { stream } = server(new Map([[part.hash, longer]]));
  await assert.rejects(
    readOpenings({
      files: [part],
      host: HOST,
      stream,
      signal: new AbortController().signal,
    }),
    (error) =>
      error instanceof KeepStop &&
      error.reason === "server-copy-differs" &&
      // The read's limit is the file's length: the stream refused it, the opening never saw a byte too many.
      error.cause?.name === "FetchTooLong",
  );
});

test("a file the server does not have stops everything: it could not be read", async () => {
  const { stream } = server(new Map());
  await assert.rejects(
    readOpenings({
      files: [partOf(FILES[0])],
      host: HOST,
      stream,
      signal: new AbortController().signal,
    }),
    (error) =>
      error instanceof KeepStop && error.reason === "server-unreadable",
  );
});

test("progress counts each file read, one at a time", async () => {
  const parts = FILES.slice(0, 3).map(partOf);
  const { stream, asked } = server(
    new Map(FILES.slice(0, 3).map((b, i) => [parts[i].hash, b])),
  );
  const seen = [];
  await readOpenings({
    files: parts,
    host: HOST,
    stream,
    signal: new AbortController().signal,
    onProgress: (done, total) => seen.push([done, total, asked.length]),
  });
  assert.deepEqual(seen, [
    [1, 3, 1],
    [2, 3, 2],
    [3, 3, 3],
  ]);
});

test("an abort between files asks for no more", async () => {
  const parts = FILES.slice(0, 3).map(partOf);
  const { stream, asked } = server(
    new Map(FILES.slice(0, 3).map((b, i) => [parts[i].hash, b])),
  );
  const stop = new AbortController();
  await assert.rejects(
    readOpenings({
      files: parts,
      host: HOST,
      stream,
      signal: stop.signal,
      onProgress: (done) => {
        if (done === 1) stop.abort(new Error("closed"));
      },
    }),
    /closed/,
  );
  assert.equal(asked.length, 1);
});

test("an abort inside a file stops its read at once", async () => {
  const bytes = FILES[4];
  const part = partOf(bytes);
  const stop = new AbortController();
  let held = 0;
  const { stream } = server(new Map([[part.hash, bytes]]), {
    // After the first chunk the server stalls until the read is called off: only the abort ends it.
    hold: (signal) =>
      new Promise((_, reject) => {
        held += 1;
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
        stop.abort(new Error("closed"));
      }),
  });
  await assert.rejects(
    readOpenings({ files: [part], host: HOST, stream, signal: stop.signal }),
    /closed/,
  );
  assert.equal(held, 1);
});
