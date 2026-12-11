// Reading a file kept as pieces: bounded concurrent fetching, every piece checked before use, early stop, named errors.
// Run with: node --experimental-strip-types --test src/storage/erasure/read-pieces.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { makeGroup, pieceFits } from "./group.ts";
import { keepAsPieces, repairPieces } from "./keep-pieces.ts";
import {
  auditPieces,
  DEFAULT_IN_FLIGHT,
  MAX_IN_FLIGHT,
  piecesToRepair,
  readFromPieces,
} from "./read-pieces.ts";
import {
  between,
  flipped,
  pick,
  randomBytes,
  rng,
} from "./erasure-testing.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const SMALL = { allowSmall: true };

function kept(seed, k = 4, m = 3, size = 1500) {
  const file = randomBytes(rng(seed), size);
  return { file, ...keepAsPieces(file, { k, m, ...SMALL }) };
}

/**
 * A fetch over `pieces` that records every call. `behaviour[i]` is "ok" (default), "none" (null), "throw", "lie" (a bit
 * flipped), "short" (a shorter answer), "long" (a longer answer), "text" (not bytes) or "hang" (never answers, ignores
 * its signal). `delay` is the answer time of each piece.
 */
function fetcher(pieces, behaviour = {}, delay = () => 0) {
  const calls = [];
  const aborted = [];
  let running = 0;
  let peak = 0;
  const fetchPiece = async (index, { signal, maxBytes }) => {
    calls.push(index);
    signal.addEventListener("abort", () => aborted.push(index), { once: true });
    assert.equal(maxBytes, pieces[0].bytes.length);
    running += 1;
    peak = Math.max(peak, running);
    try {
      await sleep(delay(index));
      const how = behaviour[index] ?? "ok";
      const bytes = pieces[index].bytes;
      if (how === "hang") return await new Promise(() => {});
      if (how === "none") return null;
      if (how === "throw") throw new Error(`operator ${index} is down`);
      if (how === "lie") return flipped(bytes, 5);
      if (how === "short") return bytes.subarray(0, bytes.length - 1);
      if (how === "long") return new Uint8Array([...bytes, 0]);
      if (how === "text") return "not bytes";
      return bytes;
    } finally {
      running -= 1;
    }
  };
  return { fetchPiece, calls, aborted, peak: () => peak };
}

const failsWith = async (promise) => {
  try {
    await promise;
  } catch (error) {
    return error.code ?? `other: ${error.message}`;
  }
  return "no error";
};

test("a healthy group reads exactly its k data pieces, in order, and nothing else", async () => {
  const { file, group, pieces } = kept(1);
  const f = fetcher(pieces, {}, () => 2);
  const read = await readFromPieces(group, f.fetchPiece);
  assert.deepEqual(read.file, file);
  assert.deepEqual([...f.calls].sort(), [0, 1, 2, 3]);
  assert.deepEqual(read.used, [0, 1, 2, 3]);
  assert.deepEqual(
    read.good.map((p) => p.index),
    [0, 1, 2, 3],
  );
  assert.deepEqual(read.failed, []);
  assert.deepEqual(read.rejected, []);
  assert.deepEqual(read.untried, [4, 5, 6]);
});

test("it never has more fetches in flight than asked, and no more than are still needed", async () => {
  const { file, group, pieces } = kept(2, 8, 4, 4000);
  for (const inFlight of [1, 2, 3, 5]) {
    const f = fetcher(pieces, {}, (i) => 3 + (i % 3));
    const read = await readFromPieces(group, f.fetchPiece, { inFlight });
    assert.deepEqual(read.file, file);
    assert.equal(
      f.peak() <= inFlight,
      true,
      `peak ${f.peak()} over ${inFlight}`,
    );
    assert.equal(
      f.peak(),
      Math.min(inFlight, 8),
      `it should use what it may (${inFlight})`,
    );
  }
  // more allowed than pieces needed: k of them, no more
  const wide = fetcher(pieces);
  await readFromPieces(group, wide.fetchPiece, { inFlight: 16 });
  assert.equal(wide.calls.length, 8);
  assert.equal(DEFAULT_IN_FLIGHT <= MAX_IN_FLIGHT, true);
});

test("a missing, failing or lying data piece is skipped and a spare piece is read instead", async () => {
  const { file, group, pieces } = kept(3);
  const f = fetcher(pieces, { 0: "none", 2: "throw", 3: "lie" });
  const read = await readFromPieces(group, f.fetchPiece);
  assert.deepEqual(read.file, file);
  assert.deepEqual(read.used, [1, 4, 5, 6]);
  assert.deepEqual(
    read.failed.map((x) => x.index),
    [0, 2],
  );
  assert.match(read.failed[1].reason, /operator 2 is down/);
  assert.deepEqual(read.rejected, [3]);
  assert.deepEqual(read.untried, []);
});

test("wrong bytes of every kind are set aside and never used: flipped, short, long, not bytes", async () => {
  const { file, group, pieces } = kept(4, 4, 4, 1200);
  for (const how of ["lie", "short", "long", "text"]) {
    const f = fetcher(pieces, { 0: how, 1: how });
    const read = await readFromPieces(group, f.fetchPiece);
    assert.deepEqual(read.file, file, how);
    assert.deepEqual(read.rejected, [0, 1], how);
    assert.equal(read.used.includes(0) || read.used.includes(1), false, how);
  }
});

test("m pieces lost in any mix and the file is still the file; m + 1 is the named error and no bytes", async () => {
  const rand = rng(77);
  for (let round = 0; round < 30; round++) {
    const k = between(rand, 2, 7);
    const m = between(rand, 1, 5);
    const { file, group, pieces } = kept(
      100 + round,
      k,
      m,
      between(rand, 300, 2500),
    );
    const modes = ["none", "throw", "lie", "short", "long", "text"];
    const bad = (count) =>
      Object.fromEntries(
        pick(rand, k + m, count).map((i) => [i, modes[between(rand, 0, 5)]]),
      );
    const f = fetcher(pieces, bad(m), (i) => (i * 7) % 5);
    const read = await readFromPieces(group, f.fetchPiece, {
      inFlight: between(rand, 1, 6),
    });
    assert.deepEqual(read.file, file);
    const worse = fetcher(pieces, bad(m + 1));
    assert.equal(
      await failsWith(readFromPieces(group, worse.fetchPiece)),
      "too-few-pieces",
    );
  }
});

test("too few good pieces says how many, and which did not come and which were wrong", async () => {
  const { group, pieces } = kept(5);
  const f = fetcher(pieces, { 0: "none", 1: "throw", 2: "lie", 3: "none" });
  await assert.rejects(readFromPieces(group, f.fetchPiece), (error) => {
    assert.equal(error.code, "too-few-pieces");
    assert.match(error.message, /3 of the 4 pieces needed/);
    assert.match(error.message, /did not come: 0, 1, 3/);
    assert.match(error.message, /wrong bytes, set aside: 2/);
    return true;
  });
});

test("it stops as soon as k good pieces are in hand: the slow ones are never waited for", async () => {
  const { file, group, pieces } = kept(6, 4, 3);
  // data pieces 0 and 1 hang for ever; the read still ends once two spares have answered
  const f = fetcher(pieces, { 0: "hang", 1: "hang" });
  const started = Date.now();
  const read = await readFromPieces(group, f.fetchPiece, {
    inFlight: 4,
    pieceTimeoutMs: 80,
  });
  assert.deepEqual(read.file, file);
  assert.equal(Date.now() - started < 1000, true);
  assert.deepEqual(
    read.failed.map((x) => x.index),
    [0, 1],
  );
  assert.match(read.failed[0].reason, /in time/);
});

test("a piece that does not answer in its time is a failure and its fetch is told to stop", async () => {
  const { file, group, pieces } = kept(7);
  const f = fetcher(pieces, { 2: "hang" });
  const read = await readFromPieces(group, f.fetchPiece, {
    pieceTimeoutMs: 40,
  });
  assert.deepEqual(read.file, file);
  assert.deepEqual(read.failed, [
    { index: 2, reason: "did not answer in time", kind: "unreachable" },
  ]);
  assert.equal(f.aborted.includes(2), true);
});

test("the whole read has a deadline: it ends with read-timeout, never hangs, and tells the fetches to stop", async () => {
  const { group, pieces } = kept(8);
  const f = fetcher(pieces, {
    0: "hang",
    1: "hang",
    2: "hang",
    3: "hang",
    4: "hang",
    5: "hang",
    6: "hang",
  });
  const started = Date.now();
  const outcome = await failsWith(
    readFromPieces(group, f.fetchPiece, {
      pieceTimeoutMs: 5_000,
      deadlineMs: 60,
    }),
  );
  assert.equal(outcome, "read-timeout");
  assert.equal(Date.now() - started < 1500, true);
  assert.equal(f.aborted.length >= 1, true);
});

test("a piece that answers after the read is over changes nothing, and a late failure is not an unhandled error", async () => {
  const { group, pieces } = kept(9);
  const late = fetcher(pieces, {}, (i) => (i === 0 ? 120 : 0));
  const audit = await auditPieces(group, late.fetchPiece, { deadlineMs: 40 });
  assert.equal(audit.timedOut, true);
  assert.equal(
    audit.good.some((p) => p.index === 0),
    false,
  );
  assert.deepEqual(audit.untried.includes(0), true);
  assert.equal(audit.missing.includes(0), false);
  // piece 0 answers now, well after the audit ended: what the audit returned does not change
  const seen = JSON.stringify([
    audit.good.map((p) => p.index),
    audit.failed,
    audit.rejected,
    audit.missing,
  ]);
  await sleep(200);
  assert.equal(
    JSON.stringify([
      audit.good.map((p) => p.index),
      audit.failed,
      audit.rejected,
      audit.missing,
    ]),
    seen,
  );
  assert.equal(late.calls.includes(0), true);
  const failing = async (index) => {
    if (index === 1) {
      await sleep(80);
      throw new Error("late failure");
    }
    return pieces[index].bytes;
  };
  const read = await readFromPieces(group, failing, { pieceTimeoutMs: 20 });
  assert.equal(read.failed[0].index, 1);
  await sleep(150);
});

test("a record that does not match its pieces never gives partial or wrong bytes", async () => {
  const a = kept(10);
  const b = kept(11);
  // the pieces are a's but the record claims b's whole file
  const lying = makeGroup({
    file: b.group.file,
    root: b.group.root,
    size: a.group.size,
    k: a.group.k,
    m: a.group.m,
    pieces: a.group.pieces,
  });
  const f = fetcher(a.pieces);
  assert.equal(
    await failsWith(readFromPieces(lying, f.fetchPiece)),
    "inconsistent-group",
  );
});

test("the order can be chosen: a nearer piece first, each piece once, only real pieces", async () => {
  const { file, group, pieces } = kept(12);
  const f = fetcher(pieces);
  const read = await readFromPieces(group, f.fetchPiece, {
    inFlight: 1,
    order: [6, 5, 4, 3, 2, 1, 0],
  });
  assert.deepEqual(f.calls, [6, 5, 4, 3]);
  assert.deepEqual(read.file, file);
  assert.equal(
    await failsWith(readFromPieces(group, f.fetchPiece, { order: [0, 0] })),
    "bad-options",
  );
  assert.equal(
    await failsWith(readFromPieces(group, f.fetchPiece, { order: [9] })),
    "bad-shape",
  );
  assert.equal(
    await failsWith(readFromPieces(group, f.fetchPiece, { order: [0.5] })),
    "bad-shape",
  );
  // an order that leaves out too many pieces cannot reach k
  assert.equal(
    await failsWith(readFromPieces(group, f.fetchPiece, { order: [0, 1] })),
    "too-few-pieces",
  );
});

test("settings are bounded: in flight, piece time and read time", async () => {
  const { group, pieces } = kept(13);
  const f = fetcher(pieces);
  for (const options of [
    { inFlight: 0 },
    { inFlight: MAX_IN_FLIGHT + 1 },
    { inFlight: 1.5 },
    { inFlight: Number.NaN },
    { pieceTimeoutMs: 0 },
    { pieceTimeoutMs: 600_001 },
    { deadlineMs: 0 },
    { deadlineMs: 3_600_001 },
    { deadlineMs: Number.POSITIVE_INFINITY },
  ]) {
    assert.equal(
      await failsWith(readFromPieces(group, f.fetchPiece, options)),
      "bad-options",
      JSON.stringify(options),
    );
  }
  assert.equal(
    f.calls.length,
    0,
    "a bad setting is refused before anything is fetched",
  );
  await readFromPieces(group, f.fetchPiece, {
    inFlight: MAX_IN_FLIGHT,
    pieceTimeoutMs: 600_000,
    deadlineMs: 3_600_000,
  });
});

test("the same answer however the pieces happen to arrive", async () => {
  const { file, group, pieces } = kept(14, 5, 3, 2000);
  const results = [];
  for (let seed = 1; seed <= 6; seed++) {
    const rand = rng(seed);
    const f = fetcher(pieces, { 1: "lie", 6: "none" }, () =>
      between(rand, 0, 6),
    );
    const read = await readFromPieces(group, f.fetchPiece, { inFlight: 3 });
    assert.deepEqual(read.file, file);
    results.push(read.used.join());
  }
  assert.equal(
    new Set(results).size,
    1,
    `the pieces used vary: ${results.join(" | ")}`,
  );
});

test("audit tries every piece and names the missing ones, ready for repair", async () => {
  const { file, group, pieces } = kept(15);
  const f = fetcher(pieces, { 0: "none", 5: "lie", 2: "none" });
  const audit = await auditPieces(group, f.fetchPiece);
  assert.deepEqual([...f.calls].sort(), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(audit.missing, [0, 2, 5]);
  assert.deepEqual(audit.unreachable, []);
  assert.deepEqual(
    audit.good.map((p) => p.index),
    [1, 3, 4, 6],
  );
  assert.deepEqual(audit.untried, []);
  assert.equal(audit.timedOut, false);
  // and the repair it leads to gives back exactly the lost pieces
  const repair = repairPieces(group, audit.good, audit.missing);
  assert.deepEqual(
    repair.place.map((p) => p.index),
    [0, 2, 5],
  );
  for (const piece of repair.place)
    assert.deepEqual(piece.bytes, pieces[piece.index].bytes);
  assert.deepEqual(file.length, group.size);
});

test("an audit of a healthy group tries every piece, not only k, and all are good", async () => {
  const { group, pieces } = kept(17);
  const f = fetcher(pieces);
  const audit = await auditPieces(group, f.fetchPiece, { inFlight: 2 });
  assert.deepEqual([...f.calls].sort(), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(
    audit.good.map((p) => p.index),
    [0, 1, 2, 3, 4, 5, 6],
  );
  assert.deepEqual(audit.missing, []);
  assert.deepEqual(audit.unreachable, []);
  assert.equal(f.peak() <= 2, true);
});

test("a read gives the pieces it used, so a repair needs no second fetch", async () => {
  const { group, pieces } = kept(16);
  const f = fetcher(pieces, { 1: "none" });
  const read = await readFromPieces(group, f.fetchPiece);
  const repair = repairPieces(
    group,
    read.good,
    read.failed.map((x) => x.index),
  );
  assert.deepEqual(repair.place[0].bytes, pieces[1].bytes);
});

// ---- the bound on fetches in flight

test("inFlight is a hard limit: fetches that time out and ignore their signal still hold their place", async () => {
  const { group, pieces } = kept(20);
  // pieces 0 to 2 never answer and never look at the signal; one at a time may be live
  const f = fetcher(pieces, { 0: "hang", 1: "hang", 2: "hang" });
  const started = Date.now();
  const outcome = await failsWith(
    readFromPieces(group, f.fetchPiece, {
      inFlight: 1,
      pieceTimeoutMs: 20,
      deadlineMs: 250,
    }),
  );
  assert.equal(f.peak(), 1, `${f.peak()} fetches were live at once, 1 allowed`);
  assert.deepEqual(
    f.calls,
    [0],
    "no second fetch starts while the first lives",
  );
  assert.equal(outcome, "read-timeout");
  assert.equal(Date.now() - started < 2000, true);
  // the same through an audit, with a wider limit: never more live than allowed, the rest are not started
  const g = fetcher(pieces, { 0: "hang", 1: "hang", 2: "hang", 3: "hang" });
  const audit = await auditPieces(group, g.fetchPiece, {
    inFlight: 2,
    pieceTimeoutMs: 20,
    deadlineMs: 250,
  });
  assert.equal(g.peak(), 2);
  assert.deepEqual([...g.calls].sort(), [0, 1]);
  assert.equal(audit.timedOut, true);
  assert.deepEqual(audit.unreachable, [0, 1]);
  assert.deepEqual(audit.missing, []);
});

test("a fetch that ignores its signal and answers late gives its place back, and the read goes on", async () => {
  const { file, group, pieces } = kept(21);
  // piece 0 answers after 150 ms whatever it is told; its time is 30 ms
  const f = fetcher(pieces, {}, (i) => (i === 0 ? 150 : 0));
  const read = await readFromPieces(group, f.fetchPiece, {
    inFlight: 1,
    pieceTimeoutMs: 30,
    deadlineMs: 5_000,
  });
  assert.deepEqual(read.file, file);
  assert.equal(f.peak(), 1);
  assert.deepEqual(read.failed, [
    { index: 0, reason: "did not answer in time", kind: "unreachable" },
  ]);
  assert.deepEqual(read.used, [1, 2, 3, 4]);
});

// ---- audits: could not find out is not lost

test("an audit with slow or failing holders names no piece missing, so nothing is repaired from it", async () => {
  const { group, pieces } = kept(22);
  const f = fetcher(pieces, { 1: "throw", 3: "hang", 4: "none", 5: "lie" });
  const audit = await auditPieces(group, f.fetchPiece, { pieceTimeoutMs: 30 });
  assert.deepEqual(audit.unreachable, [1, 3]);
  assert.deepEqual(
    audit.missing,
    [4, 5],
    "only a piece found absent or wrong is missing",
  );
  assert.deepEqual(
    audit.failed.map((x) => [x.index, x.kind]),
    [
      [1, "unreachable"],
      [3, "unreachable"],
      [4, "absent"],
    ],
  );
  // all holders unreachable: nothing at all is missing
  const down = fetcher(
    pieces,
    Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((i) => [i, "throw"])),
  );
  const none = await auditPieces(group, down.fetchPiece);
  assert.deepEqual(none.missing, []);
  assert.deepEqual(none.unreachable, [0, 1, 2, 3, 4, 5, 6]);
});

test("piecesToRepair: the latest audit's missing pieces, and those neither audit could reach", () => {
  assert.deepEqual(
    piecesToRepair(
      { unreachable: [1, 3] },
      { missing: [5], unreachable: [3, 6] },
    ),
    [3, 5],
    "3 was unreachable twice; 1 came back; 6 was only unreachable once",
  );
  assert.deepEqual(
    piecesToRepair({ unreachable: [] }, { missing: [], unreachable: [2] }),
    [],
  );
  assert.deepEqual(
    piecesToRepair({ unreachable: [2] }, { missing: [], unreachable: [] }),
    [],
  );
  assert.deepEqual(
    piecesToRepair({ unreachable: [4] }, { missing: [4], unreachable: [4] }),
    [4],
  );
});

// ---- the sizes and the words stay bounded

test("a fetch's own words are cut to 200 characters in every answer", async () => {
  const { group, pieces } = kept(23);
  const wordy = async (index) => {
    if (index === 0) throw new Error("x".repeat(5000));
    return pieces[index].bytes;
  };
  const read = await readFromPieces(group, wordy);
  assert.equal(read.failed[0].reason.length, 200);
  const audit = await auditPieces(group, wordy);
  assert.equal(audit.failed[0].reason.length, 200);
  const short = async (index) => {
    if (index === 0) throw new Error("short");
    return pieces[index].bytes;
  };
  assert.equal((await readFromPieces(group, short)).failed[0].reason, "short");
});

test("the limits are the ones the docs state", () => {
  assert.equal(MAX_IN_FLIGHT, 16);
  assert.equal(DEFAULT_IN_FLIGHT, 4);
});

test("pieces left out of the order, and pieces not reached, are named as not tried", async () => {
  const { group, pieces } = kept(24);
  const f = fetcher(pieces);
  await assert.rejects(
    readFromPieces(group, f.fetchPiece, { order: [0, 1] }),
    (error) => {
      assert.equal(error.code, "too-few-pieces");
      assert.match(error.message, /2 of the 4 pieces needed/);
      assert.match(error.message, /not tried: 2, 3, 4, 5, 6/);
      return true;
    },
  );
  // the time ran out with piece 0 unfinished: it and the rest are not known
  const slow = fetcher(pieces, { 0: "hang" });
  await assert.rejects(
    readFromPieces(group, slow.fetchPiece, {
      inFlight: 1,
      pieceTimeoutMs: 5_000,
      deadlineMs: 40,
    }),
    (error) => {
      assert.equal(error.code, "read-timeout");
      assert.match(error.message, /not tried: 0, 1, 2, 3, 4, 5, 6/);
      assert.match(error.message, /the time ran out/);
      return true;
    },
  );
});

test("an answer longer than a piece is refused on its length, before a byte of it is hashed", async () => {
  const { group, pieces } = kept(25);
  const touched = [];
  const oversized = () =>
    new Proxy(new Uint8Array(group.pieceLength + 5), {
      get(target, property) {
        if (property !== "length" && property !== "then")
          touched.push(String(property));
        return Reflect.get(target, property, target);
      },
    });
  assert.equal(pieceFits(group, 0, oversized()), false);
  assert.deepEqual(touched, [], "the length alone decided");
  // a fetch that ignores maxBytes and hands back more than it: the reader does not hash it either
  const f = fetcher(pieces);
  const greedy = async (index, context) =>
    index === 0 ? oversized() : f.fetchPiece(index, context);
  const read = await readFromPieces(group, greedy);
  assert.deepEqual(read.rejected, [0]);
  assert.equal(read.used.includes(0), false);
  assert.deepEqual(touched, [], "no byte of the oversized answer was read");
});
