// Reading one checked part of a video from whichever server will give it.
// Run with: node --experimental-strip-types --test src/storage/video-read.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { hashOf } from "./video-list.ts";
import {
  READ_ROUNDS,
  ROUND_WAIT_MS,
  readPart,
  SERVERS_A_ROUND,
  ServerBook,
  VideoReadError,
} from "./video-read.ts";
import { bytesOf, network } from "./video-testing.mjs";

const FILE = bytesOf(5000, 3);
const FILE_PART = { hash: hashOf(FILE), bytes: FILE.length };
const RANGE = { from: 1000, to: 2999 };
const PIECE = FILE.subarray(1000, 3000);
const PIECE_PART = { hash: hashOf(PIECE), bytes: 2000 };
const files = new Map([[FILE_PART.hash, FILE]]);

const read = (net, book, over = {}) =>
  readPart({
    book,
    file: FILE_PART,
    range: RANGE,
    expect: PIECE_PART,
    fetchBytes: net.fetchBytes,
    now: net.now,
    wait: net.wait,
    ...over,
  });

const failure = async (promise) => {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof VideoReadError, String(error));
    return error.failure;
  }
  assert.fail("the read did not fail");
};

test("a good server's bytes come back checked, with how long they took", async () => {
  const net = network(files, { a: "good" }, { bitsPerSecond: 1_600_000 });
  const result = await read(net, new ServerBook(["a"]));
  assert.deepEqual([...result.data], [...PIECE]);
  assert.equal(result.host, "a");
  // 2,000 bytes at 1.6 million bits a second is 10 milliseconds.
  assert.deepEqual(result.download, { bytes: 2000, ms: 10 });
  assert.deepEqual(net.state.asked, [
    { host: "a", file: FILE_PART.hash, range: RANGE, limit: 2000 },
  ]);
});

test("the whole file is asked for with no range", async () => {
  const net = network(files, { a: "good" });
  const result = await read(net, new ServerBook(["a"]), {
    range: null,
    expect: FILE_PART,
  });
  assert.equal(result.data.length, 5000);
  assert.equal(net.state.asked[0].range, null);
  assert.equal(net.state.asked[0].limit, 5000);
});

test("a server that sends wrong bytes is passed over and never asked again", async () => {
  const net = network(files, { bad: "wrong", good: "good" });
  const book = new ServerBook(["bad", "good"]);
  const result = await read(net, book);
  assert.equal(result.host, "good");
  assert.deepEqual([...result.data], [...PIECE]);
  assert.deepEqual(net.askedHosts(), ["bad", "good"]);
  await read(net, book);
  await read(net, book);
  assert.deepEqual(net.askedHosts(), ["good", "good"]);
  assert.deepEqual(book.inOrder(), ["good"]);
});

test("a server that sends too few or too many bytes is treated the same", async () => {
  for (const length of [1999, 2001, 0]) {
    const net = network(files, {
      odd: () => bytesOf(length, 9),
      good: "good",
    });
    const book = new ServerBook(["odd", "good"]);
    assert.equal((await read(net, book)).host, "good");
    assert.deepEqual(book.inOrder(), ["good"]);
  }
});

test("a server that does not answer goes to the back of the line, and is forgiven once it serves", async () => {
  const servers = { a: "down", b: "good" };
  const net = network(files, servers);
  const book = new ServerBook(["a", "b"]);
  assert.equal((await read(net, book)).host, "b");
  assert.deepEqual(net.askedHosts(), ["a", "b"]);
  // Next time the one that served is asked first.
  await read(net, book);
  assert.deepEqual(net.askedHosts(), ["b"]);
  assert.deepEqual(book.inOrder(), ["b", "a"]);
  // It comes back; when the other goes down it serves, and its failure is forgotten.
  servers.a = "good";
  servers.b = "down";
  assert.equal((await read(net, book)).host, "a");
  assert.deepEqual(book.inOrder(), ["a", "b"]);
});

test("serving the right bytes wipes a server's earlier failures", async () => {
  const servers = { b: "down", c: "down", a: "good" };
  const net = network(files, servers);
  const book = new ServerBook(["b", "c", "a"]);
  await read(net, book);
  assert.deepEqual(book.inOrder(), ["a", "b", "c"]);
  Object.assign(servers, { a: "down", b: "good" });
  await read(net, book);
  Object.assign(servers, { b: "down", c: "good" });
  await read(net, book);
  // b has failed twice in all, but served in between: it stands ahead of a, which failed once and never made up for it.
  assert.deepEqual(book.inOrder(), ["c", "b", "a"]);
});

test("when nobody answers, the read makes a bounded number of rounds with a wait between, then fails", async () => {
  const net = network(files, { a: "down", b: "down" });
  const book = new ServerBook(["a", "b"]);
  assert.equal(await failure(read(net, book)), "not-served");
  assert.equal(net.state.asked.length, READ_ROUNDS * 2);
  assert.deepEqual(net.state.waits, [ROUND_WAIT_MS, ROUND_WAIT_MS * 2]);
  // The servers are still there to ask next time.
  assert.equal(book.inOrder().length, 2);
});

test("at most a few servers are asked in a round", async () => {
  const names = Array.from({ length: 9 }, (_, i) => `s${i}`);
  const net = network(files, Object.fromEntries(names.map((n) => [n, "down"])));
  assert.equal(await failure(read(net, new ServerBook(names))), "not-served");
  assert.equal(net.state.asked.length, READ_ROUNDS * SERVERS_A_ROUND);
});

test("when every server has sent wrong bytes there is no server left, and each was asked once", async () => {
  const net = network(files, { a: "wrong", b: "wrong" });
  const book = new ServerBook(["a", "b"]);
  assert.equal(await failure(read(net, book)), "no-server");
  assert.deepEqual(net.askedHosts(), ["a", "b"]);
  assert.equal(await failure(read(net, book)), "no-server");
  assert.deepEqual(net.askedHosts(), []);
  assert.equal(await failure(read(net, new ServerBook([]))), "no-server");
});

test("a server that turns out wrong on the last round leaves no server", async () => {
  let asked = 0;
  const net = network(files, {
    a: (request, slice) => {
      asked += 1;
      if (asked < READ_ROUNDS) throw new Error("no answer");
      const data = slice(request).slice();
      data[0] ^= 1;
      return data;
    },
  });
  assert.equal(await failure(read(net, new ServerBook(["a"]))), "no-server");
  assert.equal(asked, READ_ROUNDS);
});

test("a server named twice is asked once", async () => {
  const net = network(files, { a: "down" });
  await failure(read(net, new ServerBook(["a", "a", "a"])));
  assert.equal(net.state.asked.length, READ_ROUNDS);
});

test("a read that is called off stops at once and counts against nobody", async () => {
  const stopper = new AbortController();
  const net = network(files, {
    a: async () => {
      stopper.abort();
      throw new Error("aborted");
    },
    b: "good",
  });
  const book = new ServerBook(["a", "b"]);
  assert.equal(
    await failure(read(net, book, { signal: stopper.signal })),
    "stopped",
  );
  assert.deepEqual(net.askedHosts(), ["a"]);
  assert.deepEqual(book.inOrder(), ["a", "b"], "a was not marked as failing");
  // Called off before it starts: nobody is asked.
  assert.equal(
    await failure(read(net, book, { signal: stopper.signal })),
    "stopped",
  );
  assert.deepEqual(net.askedHosts(), []);
  // Called off while the bytes were arriving: they are not handed over, and the server is not blamed.
  const late = new AbortController();
  const slow = network(files, {
    a: (request, slice) => {
      late.abort();
      return slice(request);
    },
  });
  const slowBook = new ServerBook(["a"]);
  assert.equal(
    await failure(read(slow, slowBook, { signal: late.signal })),
    "stopped",
  );
  assert.deepEqual(slowBook.inOrder(), ["a"]);
});

test("asking for a range that is not the size of the part is a mistake in the caller", async () => {
  const net = network(files, { a: "good" });
  await assert.rejects(
    read(net, new ServerBook(["a"]), { range: { from: 0, to: 10 } }),
    /not the size of the part/,
  );
  assert.equal(net.state.asked.length, 0);
});
