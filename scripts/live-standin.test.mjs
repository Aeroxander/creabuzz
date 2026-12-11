// The stand-in server of the first live-video slice: its bounds hold and say so, and its lies land where they say.
// Run with: node --test scripts/live-standin.test.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { request } from "node:http";
import test from "node:test";

import { createStandIn, readLimits } from "./live-standin.mjs";

const LIMITS = {
  port: 1,
  pieceBytes: 1024,
  pieces: 600,
  bytes: 64 * 1024,
  lives: 4,
  viewers: 64,
  headBytes: 2048,
};
const NAME = "live-test-0001";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const bytesOf = (n, seed) =>
  Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 0xff);

/** A stand-in listening on a free port, closed when the test ends. */
async function standin(t, limits = LIMITS) {
  const server = createStandIn(limits);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    put: (bytes, hash = sha(bytes)) =>
      fetch(`${base}/live/${NAME}/piece/${hash}`, {
        method: "PUT",
        body: bytes,
      }),
    get: async (hash) =>
      new Uint8Array(
        await (await fetch(`${base}/live/${NAME}/piece/${hash}`)).arrayBuffer(),
      ),
    head: (text) =>
      fetch(`${base}/live/${NAME}/head`, { method: "POST", body: text }),
    control: async (query) =>
      (await fetch(`${base}/control?${query}`, { method: "POST" })).json(),
  };
}

test("a piece over the limit is answered 413, not cut off, and nothing is kept", async (t) => {
  const s = await standin(t);
  const big = bytesOf(LIMITS.pieceBytes + 1, 1);
  const response = await s.put(big);
  assert.equal(response.status, 413);
  assert.equal((await s.control("")).pieces, 0);
  // The same on the same server a moment later: it is still answering.
  assert.equal((await s.put(bytesOf(LIMITS.pieceBytes, 2))).status, 200);
});

test("a piece sent in chunks with no length given is answered 413 once it is over the limit", async (t) => {
  const s = await standin(t);
  const status = await new Promise((resolve, reject) => {
    const url = new URL(`${s.base}/live/${NAME}/piece/${"a".repeat(64)}`);
    const out = request(
      url,
      { method: "PUT", headers: { "transfer-encoding": "chunked" } },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      },
    );
    out.on("error", reject);
    for (let i = 0; i < 6; i++) out.write(Buffer.alloc(512, i));
    out.end();
  });
  assert.equal(status, 413);
});

test("a piece that says it is over the limit is refused at once, before its bytes are read", async (t) => {
  const s = await standin(t);
  const status = await new Promise((resolve, reject) => {
    const url = new URL(`${s.base}/live/${NAME}/piece/${"a".repeat(64)}`);
    const out = request(
      url,
      { method: "PUT", headers: { "content-length": "100000" } },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      },
    );
    out.on("error", reject);
    // Ten bytes of the hundred thousand it announced, and no more: an answer that waits for the rest never comes.
    out.write(Buffer.alloc(10));
    setTimeout(() => reject(new Error("no answer before the body")), 1500);
  });
  assert.equal(status, 413);
});

test("a head over the limit is answered 413 and not passed on", async (t) => {
  const s = await standin(t);
  const response = await s.head("x".repeat(LIMITS.headBytes + 1));
  assert.equal(response.status, 413);
});

test("a piece exactly at the limit is kept and read back, and a wrong name is refused", async (t) => {
  const s = await standin(t);
  const exact = bytesOf(LIMITS.pieceBytes, 3);
  assert.equal((await s.put(exact)).status, 200);
  assert.deepEqual(await s.get(sha(exact)), exact);
  assert.equal((await s.put(exact, "b".repeat(64))).status, 400);
});

test("the bytes held are bounded: the oldest pieces make room", async (t) => {
  const s = await standin(t, { ...LIMITS, bytes: 3000 });
  for (let i = 0; i < 10; i++) await s.put(bytesOf(1000, i));
  const numbers = await s.control("");
  assert.ok(numbers.held <= 3000, `held ${numbers.held}`);
  assert.ok(numbers.pieces <= 3);
});

test("a limit that is not a whole number of one or more stops the server instead of removing its bound", () => {
  assert.throws(() => readLimits(["--max-bytes", "256MB"]), /--max-bytes/);
  assert.throws(() => readLimits(["--max-bytes"]), /--max-bytes/);
  assert.throws(() => readLimits(["--max-bytes", "0"]), /--max-bytes/);
  assert.throws(() => readLimits(["--max-lives", "-3"]), /--max-lives/);
  assert.throws(() => readLimits(["--max-viewers", "1e3"]), /--max-viewers/);
  assert.throws(
    () => readLimits(["--max-piece-bytes", "1.5"]),
    /--max-piece-bytes/,
  );
  assert.throws(() => readLimits(["--port", "70000"]), /--port/);
  assert.throws(() => readLimits(["--max-pieces", ""]), /--max-pieces/);
  const read = readLimits([
    "--max-bytes",
    "4096",
    "--port",
    "9000",
    "--max-pieces",
    "5",
  ]);
  assert.equal(read.bytes, 4096);
  assert.equal(read.port, 9000);
  assert.equal(read.pieces, 5);
  assert.equal(read.lives, 4, "a flag not given keeps its default");
  for (const value of Object.values(readLimits([]))) {
    assert.ok(Number.isSafeInteger(value) && value >= 1);
  }
});

test("'change one byte of the next piece read' lands on a piece, never on an opening part, whatever the opening part's size", async (t) => {
  const s = await standin(t);
  // An opening part as big as a piece: only the head's word about it can tell them apart.
  const opening = bytesOf(700, 9);
  const piece = bytesOf(700, 10);
  assert.equal((await s.put(opening)).status, 200);
  assert.equal((await s.put(piece)).status, 200);
  const named = JSON.stringify({
    content: JSON.stringify({ tracks: [{ init: { hash: sha(opening) } }] }),
  });
  assert.equal((await s.head(named)).status, 200);
  await s.control("flip=1");
  // The viewer reads the opening part first: the lie is not spent on it.
  assert.deepEqual(await s.get(sha(opening)), opening);
  assert.equal((await s.control("")).flipped, 0);
  const lied = await s.get(sha(piece));
  assert.notDeepEqual(lied, piece);
  assert.equal(lied.length, piece.length);
  assert.equal(lied.filter((b, i) => b !== piece[i]).length, 1, "one byte");
  assert.equal((await s.control("")).flipped, 1);
  // Spent: the next read is honest.
  assert.deepEqual(await s.get(sha(piece)), piece);
});
