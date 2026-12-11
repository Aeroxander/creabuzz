// The reading side of the pieces loop: one operator's answer bounded in size and time, and a piece found across holders.
// Run with: node --experimental-strip-types --no-warnings --test scripts/storage-loop-pieces.test.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";

import {
  checkPiecesRun,
  fetchFromOperator,
  pieceFetcher,
} from "./storage-loop-pieces-lib.mjs";

const HASH = "ab".repeat(32);
const OTHER = "cd".repeat(32);

/** A server answering `handler(req, res)`; `url` and `close()`. */
async function serve(handler) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  };
}

const answer = (bytes) => (req, res) => {
  if (req.url !== `/media/${HASH}`) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { "content-length": String(bytes.length) });
  res.end(bytes);
};

test("fetchFromOperator: the bytes, null for a file the operator does not hold", async () => {
  const bytes = Uint8Array.from({ length: 3000 }, (_, i) => i & 0xff);
  const s = await serve(answer(bytes));
  try {
    assert.deepEqual(
      await fetchFromOperator(s.url, HASH, { maxBytes: 3000 }),
      bytes,
    );
    assert.equal(
      await fetchFromOperator(s.url, OTHER, { maxBytes: 3000 }),
      null,
    );
  } finally {
    await s.close();
  }
});

test("fetchFromOperator: more than a piece is refused from its declared length, before reading it", {
  timeout: 10_000,
}, async () => {
  let sent = 0;
  let closed = false;
  const s = await serve((_req, res) => {
    res.writeHead(200, { "content-length": "5000" });
    res.write(new Uint8Array(100));
    sent += 100;
    // the rest never comes: a read that waited for it would hang
    res.on("close", () => {
      closed = true;
    });
  });
  try {
    await assert.rejects(
      fetchFromOperator(s.url, HASH, { maxBytes: 3000 }),
      /would send 5000 bytes and a piece is 3000/,
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    // the request was given up, not left open for the operator to hang up on: the server's own socket is still up
    assert.equal(
      closed,
      true,
      "the connection to the lying operator was closed",
    );
  } finally {
    await s.close();
  }
  assert.equal(sent, 100);
});

test("fetchFromOperator: an answer with no length that runs over is cut off, not held", {
  timeout: 10_000,
}, async () => {
  let ended = false;
  const s = await serve((_req, res) => {
    res.writeHead(200);
    const timer = setInterval(() => res.write(new Uint8Array(1000)), 2);
    res.on("close", () => {
      ended = true;
      clearInterval(timer);
    });
  });
  try {
    await assert.rejects(
      fetchFromOperator(s.url, HASH, { maxBytes: 3500 }),
      /more than the 3500 bytes/,
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(ended, true, "the operator's connection was closed");
  } finally {
    await s.close();
  }
});

test("fetchFromOperator: an operator that is not running, a server error and an abort are errors", {
  timeout: 10_000,
}, async () => {
  const s = await serve((_req, res) => res.writeHead(500).end());
  try {
    await assert.rejects(
      fetchFromOperator(s.url, HASH, { maxBytes: 10 }),
      /answered 500/,
    );
  } finally {
    await s.close();
  }
  await assert.rejects(fetchFromOperator(s.url, HASH, { maxBytes: 10 }));
  const hang = await serve(() => {});
  try {
    const stop = new AbortController();
    const pending = fetchFromOperator(hang.url, HASH, {
      maxBytes: 10,
      signal: stop.signal,
    });
    setTimeout(() => stop.abort(), 20);
    await assert.rejects(pending);
    await assert.rejects(
      fetchFromOperator(hang.url, HASH, {
        maxBytes: 10,
        signal: AbortSignal.abort(),
      }),
    );
  } finally {
    await hang.close();
  }
});

test("fetchFromOperator: a bad name or size is refused before anything is sent", async () => {
  await assert.rejects(
    fetchFromOperator("http://127.0.0.1:1", "0xabc", { maxBytes: 5 }),
    /64 lowercase/,
  );
  await assert.rejects(
    fetchFromOperator("http://127.0.0.1:1", HASH, { maxBytes: 0 }),
    /maxBytes/,
  );
  await assert.rejects(
    fetchFromOperator("http://127.0.0.1:1", HASH, { maxBytes: 1.5 }),
    /maxBytes/,
  );
});

const context = () => ({ signal: new AbortController().signal, maxBytes: 4 });
const good = new Uint8Array([1, 2, 3, 4]);
const wrong = new Uint8Array([9, 9, 9, 9]);

test("pieceFetcher: tries the holders in order and takes the first answer that is the piece", async () => {
  const lying = await serve(answer(wrong));
  const honest = await serve(answer(good));
  try {
    const urls = { "0xnew": honest.url, "0xold": lying.url };
    const asked = [];
    const fetch = pieceFetcher({
      holdersOf: async () => ["0xold", "0xnew"],
      urlOf: (who) => urls[who] ?? null,
      hashOf: () => HASH,
      accept: (_index, bytes) => {
        asked.push(bytes[0]);
        return bytes[0] === 1;
      },
    });
    assert.deepEqual(await fetch(0, context()), good);
    assert.deepEqual(asked, [9, 1]);
  } finally {
    await lying.close();
    await honest.close();
  }
});

test("pieceFetcher: holders that are down, or do not have it, are passed over; a holder that is down is a reason", async () => {
  const empty = await serve((_req, res) => res.writeHead(404).end());
  const honest = await serve(answer(good));
  try {
    const urls = { a: null, b: empty.url, c: honest.url };
    const mk = (holders) =>
      pieceFetcher({
        holdersOf: async () => holders,
        urlOf: (who) => urls[who] ?? null,
        hashOf: () => HASH,
        accept: () => true,
      });
    assert.deepEqual(await mk(["a", "b", "c"])(0, context()), good);
    assert.equal(await mk(["b"])(0, context()), null);
    assert.equal(await mk([])(0, context()), null);
    await assert.rejects(mk(["a"])(0, context()), /is not answering/);
    // one that lacks it and one that is down: whether anyone has it is not known, so this is an error and not "no one"
    await assert.rejects(mk(["a", "b"])(0, context()), /is not answering/);
    await assert.rejects(mk(["b", "a"])(0, context()), /is not answering/);
  } finally {
    await empty.close();
    await honest.close();
  }
});

test("pieceFetcher: when every answer is wrong the last wrong one is handed over, for the reader to set aside by name", async () => {
  const lying = await serve(answer(wrong));
  try {
    const fetch = pieceFetcher({
      holdersOf: async () => ["x"],
      urlOf: () => lying.url,
      hashOf: () => HASH,
      accept: () => false,
    });
    assert.deepEqual(await fetch(0, context()), wrong);
  } finally {
    await lying.close();
  }
});

test("pieceFetcher: a holder that gave wrong bytes does not settle it while another could not be asked", async () => {
  const lying = await serve(answer(wrong));
  try {
    const urls = { liar: lying.url, down: null };
    const mk = (holders) =>
      pieceFetcher({
        holdersOf: async () => holders,
        urlOf: (who) => urls[who] ?? null,
        hashOf: () => HASH,
        accept: () => false,
      });
    await assert.rejects(
      mk(["liar", "down"])(0, context()),
      /is not answering/,
    );
    assert.deepEqual(await mk(["liar"])(0, context()), wrong);
  } finally {
    await lying.close();
  }
});

test("pieceFetcher: an abort is not swallowed as a holder's failure", async () => {
  const hang = await serve(() => {});
  try {
    const stop = new AbortController();
    let asked = 0;
    const fetch = pieceFetcher({
      holdersOf: async () => ["x", "y"],
      urlOf: () => {
        asked += 1;
        return hang.url;
      },
      hashOf: () => HASH,
      accept: () => true,
    });
    const pending = fetch(0, { signal: stop.signal, maxBytes: 4 });
    setTimeout(() => stop.abort(), 20);
    await assert.rejects(pending);
    assert.equal(asked, 1, "no second holder is asked once the read is over");
  } finally {
    await hang.close();
  }
});

test("checkPiecesRun: the shape must fit the accounts anvil has, and the key files must be exactly this run's", () => {
  const keys = (count) => Array.from({ length: count }, (_, j) => `op-${j}`);
  assert.equal(
    checkPiecesRun({ k: 10, m: 5, accounts: 48, keyNames: keys(20) }),
    20,
  );
  // the last shape that fits: 37 operators on accounts 11 to 47
  assert.equal(
    checkPiecesRun({ k: 27, m: 5, accounts: 48, keyNames: keys(37) }),
    37,
  );
  // one operator too many: named for what it is, not as a key file that is wrong
  assert.throws(
    () => checkPiecesRun({ k: 20, m: 10, accounts: 48, keyNames: keys(40) }),
    /40 operators need 51 anvil accounts .* only 48 exist; lower PIECES_K or PIECES_M/,
  );
  assert.throws(
    () => checkPiecesRun({ k: 28, m: 5, accounts: 48, keyNames: keys(38) }),
    /only 48 exist/,
  );
  // not whole numbers above zero
  for (const [k, m] of [
    [0, 5],
    [10, 0],
    [1.5, 2],
    [Number.NaN, 2],
    [10, -1],
  ]) {
    assert.throws(
      () => checkPiecesRun({ k, m, accounts: 48, keyNames: [] }),
      /whole numbers above zero/,
    );
  }
  // a leftover or extra key file, or a missing one
  assert.throws(
    () =>
      checkPiecesRun({
        k: 3,
        m: 2,
        accounts: 48,
        keyNames: [...keys(7), "op-9"],
      }),
    /not part of this run: op-9/,
  );
  assert.throws(
    () => checkPiecesRun({ k: 3, m: 2, accounts: 48, keyNames: keys(6) }),
    /missing op-6/,
  );
  assert.equal(
    checkPiecesRun({
      k: 3,
      m: 2,
      accounts: 48,
      keyNames: [...keys(7), "a", "watcher"],
    }),
    7,
  );
});
