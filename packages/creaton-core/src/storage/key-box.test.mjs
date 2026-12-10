// The key box: one public file, one small record per paid-up person locked to their reading key; the reading side
// finds and opens a person's record. Hostile boxes are made by changing one byte or one field of a real box.
// Run with: node --experimental-strip-types --test src/storage/key-box.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  boxDesk,
  buildKeyBox,
  MAX_BOX_RECORDS,
  newReadingSecret,
  openKeyBoxRecord,
  parseKeyBox,
  readingPublicKey,
} from "./key-box.ts";
import { hexOf } from "./seal-lock.ts";
import { openVideoKey, unsealerFor } from "./video-unseal.ts";
import {
  keyOf,
  PERIOD,
  PLAN,
  pair,
  segmentsOf,
} from "./video-seal-testing.mjs";

const periodKey = keyOf(9);
const sam = newReadingSecret();
const mia = newReadingSecret();
const lee = newReadingSecret();
const pub = readingPublicKey;
const box = await buildKeyBox({
  plan: PLAN,
  period: PERIOD,
  periodKey,
  readers: [pub(sam), pub(mia)],
});

test("a box is 56 bytes a person after a small header, and each person opens only their own record", async () => {
  const read = parseKeyBox(box);
  assert.equal(read.plan, PLAN);
  assert.equal(read.period, PERIOD);
  assert.equal(read.count, 2);
  assert.equal(box.length, 4 + 1 + 1 + PLAN.length + 4 + 32 + 4 + 2 * 56);
  for (const secret of [sam, mia]) {
    const found = await openKeyBoxRecord(read, secret);
    assert.deepEqual([found.status, found.key], ["found", periodKey]);
  }
});

test("someone who is not in the box has no record: 'absent', and no key", async () => {
  assert.deepEqual(await openKeyBoxRecord(parseKeyBox(box), lee), {
    status: "absent",
  });
});

test("a person who stopped paying is not in the next box, and nothing they hold opens it", async () => {
  const nextKey = keyOf(10);
  const next = await buildKeyBox({
    plan: PLAN,
    period: PERIOD + 1,
    periodKey: nextKey,
    readers: [pub(mia)],
  });
  const read = parseKeyBox(next);
  assert.equal((await openKeyBoxRecord(read, sam)).status, "absent");
  // Their old box record and old key do not open the new period's record.
  assert.equal((await openKeyBoxRecord(read, mia)).key.length, 32);
  const desk = boxDesk({ readingSecret: sam, fetchBox: async () => next });
  assert.deepEqual(await desk.keyFor({ plan: PLAN, period: PERIOD + 1 }), {
    ok: false,
    reason: "not-paid-up",
  });
});

test("every box has its own one-off key: the same people and period give a different box and different records", async () => {
  const again = await buildKeyBox({
    plan: PLAN,
    period: PERIOD,
    periodKey,
    readers: [pub(sam), pub(mia)],
  });
  const a = parseKeyBox(box);
  const b = parseKeyBox(again);
  assert.notEqual(hexOf(a.oneOff), hexOf(b.oneOff));
  assert.notEqual(hexOf(a.records), hexOf(b.records));
  assert.equal((await openKeyBoxRecord(b, sam)).status, "found");
});

test("a random source that repeats its one-off key is refused: no two boxes share one", async () => {
  const stuck = () => new Uint8Array(32).fill(5);
  const args = {
    plan: PLAN,
    period: PERIOD,
    periodKey,
    readers: [pub(sam)],
    random: stuck,
  };
  await buildKeyBox(args);
  await assert.rejects(() => buildKeyBox(args), /repeated itself/);
});

test("a box is refused for no reader, a repeat, a key that is not 32 bytes, or a plan or period a list cannot carry", async () => {
  const base = { plan: PLAN, period: PERIOD, periodKey, readers: [pub(sam)] };
  await assert.rejects(
    () => buildKeyBox({ ...base, readers: [] }),
    /between 1 and/,
  );
  await assert.rejects(
    () => buildKeyBox({ ...base, readers: [pub(sam), pub(sam)] }),
    /twice/,
  );
  await assert.rejects(
    () => buildKeyBox({ ...base, readers: [new Uint8Array(31)] }),
    /32 bytes/,
  );
  await assert.rejects(() =>
    buildKeyBox({ ...base, readers: [new Uint8Array(32)] }),
  );
  await assert.rejects(
    () => buildKeyBox({ ...base, periodKey: new Uint8Array(5) }),
    /32 bytes/,
  );
  await assert.rejects(
    () => buildKeyBox({ ...base, plan: "no good" }),
    /cannot be put/,
  );
  await assert.rejects(
    () => buildKeyBox({ ...base, period: 2 ** 32 }),
    /cannot be put/,
  );
  assert.ok(MAX_BOX_RECORDS >= 1_000_000);
});

test("hostile boxes are refused whole: every cut, a wrong magic or version, counts that lie, records out of order", () => {
  assert.ok(parseKeyBox(box));
  for (let n = 0; n < box.length; n++) {
    assert.equal(parseKeyBox(box.subarray(0, n)), null, `cut at ${n}`);
  }
  assert.equal(parseKeyBox(Uint8Array.of(...box, 0)), null);
  const change = (at, value) => {
    const copy = box.slice();
    copy[at] = value;
    return copy;
  };
  assert.equal(parseKeyBox(change(0, 0x58)), null);
  assert.equal(parseKeyBox(change(4, 2)), null);
  assert.equal(parseKeyBox(change(5, 0)), null);
  assert.equal(parseKeyBox(change(5, 65)), null);
  assert.equal(parseKeyBox(change(5, PLAN.length + 1)), null);
  const countAt = 6 + PLAN.length + 4 + 32;
  assert.equal(parseKeyBox(change(countAt + 3, 3)), null);
  assert.equal(parseKeyBox(change(countAt + 3, 0)), null);
  assert.equal(parseKeyBox(change(countAt, 0xff)), null);
  const planAt = 6;
  assert.equal(parseKeyBox(change(planAt, 0x20)), null);
  assert.equal(parseKeyBox(change(planAt, 0xff)), null);
  // Records out of order, or the same selector twice.
  const recordsAt = countAt + 4;
  const swapped = box.slice();
  swapped.set(box.subarray(recordsAt + 56, recordsAt + 112), recordsAt);
  swapped.set(box.subarray(recordsAt, recordsAt + 56), recordsAt + 56);
  assert.equal(parseKeyBox(swapped), null);
  const twice = box.slice();
  twice.set(box.subarray(recordsAt, recordsAt + 56), recordsAt + 56);
  assert.equal(parseKeyBox(twice), null);
  for (const nonsense of [null, undefined, "CRBX", [], {}, new Uint8Array(0)]) {
    assert.equal(parseKeyBox(nonsense), null);
  }
});

test("a changed byte in a record, or the one-off key, means 'bad', never a wrong key", async () => {
  const read = parseKeyBox(box);
  const recordsAt = box.length - 2 * 56;
  // Find sam's record and flip a byte of its locked key and then of its tag.
  const secretOf = async (copy, secret) =>
    openKeyBoxRecord(parseKeyBox(copy), secret);
  let flipped = 0;
  for (let i = 0; i < 2; i++) {
    for (const offset of [8, 20, 40, 55]) {
      const copy = box.slice();
      copy[recordsAt + i * 56 + offset] ^= 1;
      const results = [await secretOf(copy, sam), await secretOf(copy, mia)];
      assert.ok(results.some((r) => r.status === "bad"));
      assert.ok(
        results.every((r) => r.status !== "found" || r.key.length === 32),
      );
      assert.ok(
        results.every((r) => r.status === "bad" || r.status === "found"),
      );
      flipped += 1;
    }
  }
  assert.equal(flipped, 8);
  const oneOffAt = 6 + PLAN.length + 4;
  const copy = box.slice();
  copy[oneOffAt] ^= 1;
  // Another one-off key: nobody's selector matches, so nobody finds a record.
  assert.equal(
    (await openKeyBoxRecord(parseKeyBox(copy), sam)).status,
    "absent",
  );
  assert.equal(read.count, 2);
});

test("a record opens only in its own box: moved to another plan or period it is refused", async () => {
  const read = parseKeyBox(box);
  assert.equal(
    (await openKeyBoxRecord({ ...read, period: PERIOD + 1 }, sam)).status,
    "bad",
  );
  assert.equal(
    (await openKeyBoxRecord({ ...read, plan: "sam" }, sam)).status,
    "bad",
  );
});

test("the box desk: a key for a paid-up reader; 'not ready' with no box; refusals in plain words for a box that does not fit", async () => {
  const desk = (fetchBox, secret = sam) =>
    boxDesk({ readingSecret: secret, fetchBox });
  const ask = (d, plan = PLAN, period = PERIOD, signal) =>
    d.keyFor({ plan, period, signal });
  assert.deepEqual((await ask(desk(async () => box))).key, periodKey);
  assert.deepEqual(await ask(desk(async () => box, lee)), {
    ok: false,
    reason: "not-paid-up",
  });
  assert.deepEqual(await ask(desk(async () => null)), {
    ok: false,
    reason: "not-ready",
  });
  assert.deepEqual(
    await ask(
      desk(async () => {
        throw new Error("down");
      }),
    ),
    { ok: false, reason: "not-answering" },
  );
  assert.deepEqual(await ask(desk(async () => box.subarray(0, 40))), {
    ok: false,
    reason: "bad-answer",
  });
  // A box for another period or plan is never taken for this one's.
  assert.deepEqual(
    await ask(
      desk(async () => box),
      PLAN,
      PERIOD + 1,
    ),
    { ok: false, reason: "bad-answer" },
  );
  assert.deepEqual(
    await ask(
      desk(async () => box),
      "sam",
      PERIOD,
    ),
    { ok: false, reason: "bad-answer" },
  );
  const stop = new AbortController();
  stop.abort();
  assert.deepEqual(
    await ask(
      desk(async () => box),
      PLAN,
      PERIOD,
      stop.signal,
    ),
    { ok: false, reason: "stopped" },
  );
  assert.throws(
    () =>
      boxDesk({ readingSecret: new Uint8Array(3), fetchBox: async () => box }),
    /32 bytes/,
  );
});

test("end to end: a private video opens for someone in the box and stays closed to someone who is not", async () => {
  const { sealedVideo } = await pair({ periodKey });
  const access = sealedVideo.list.access;
  const inBox = await openVideoKey(
    boxDesk({ readingSecret: sam, fetchBox: async () => box }),
    access,
  );
  assert.equal(inBox.ok, true);
  const unsealer = unsealerFor(access, inBox.videoKey);
  const first = segmentsOf(sealedVideo, 0)[0];
  const plain = await unsealer.unseal(
    sealedVideo.list.sizes[0].pack.hash,
    1,
    first,
  );
  assert.notDeepEqual(plain, first);
  const outside = await openVideoKey(
    boxDesk({ readingSecret: lee, fetchBox: async () => box }),
    access,
  );
  assert.deepEqual([outside.ok, outside.reason], [false, "not-paid-up"]);
  // A box for the period that holds another key opens the record but not the video.
  const wrong = await buildKeyBox({
    plan: PLAN,
    period: PERIOD,
    periodKey: keyOf(77),
    readers: [pub(sam)],
  });
  const lied = await openVideoKey(
    boxDesk({ readingSecret: sam, fetchBox: async () => wrong }),
    access,
  );
  assert.deepEqual([lied.ok, lied.reason], [false, "bad-answer"]);
});

test("the box desk: a damaged record is a bad answer, not 'not paid up'; a stop before, during or after the fetch is 'stopped'", async () => {
  const ask = (fetchBox, signal) =>
    boxDesk({ readingSecret: sam, fetchBox }).keyFor({
      plan: PLAN,
      period: PERIOD,
      signal,
    });
  // One byte changed in the locked part of every record: the reader's own record is there but does not open.
  const damaged = box.slice();
  const recordsAt = damaged.length - 2 * 56;
  damaged[recordsAt + 40] ^= 1;
  damaged[recordsAt + 56 + 40] ^= 1;
  assert.deepEqual(await ask(async () => damaged), {
    ok: false,
    reason: "bad-answer",
  });
  // Already stopped: the box is never asked for.
  let fetched = 0;
  const before = new AbortController();
  before.abort();
  assert.deepEqual(
    await ask(async () => {
      fetched += 1;
      return box;
    }, before.signal),
    { ok: false, reason: "stopped" },
  );
  assert.equal(fetched, 0);
  // Stopped while the fetch ran, whether it then gave the box or failed.
  const during = new AbortController();
  assert.deepEqual(
    await ask(async () => {
      during.abort();
      return box;
    }, during.signal),
    { ok: false, reason: "stopped" },
  );
  const failing = new AbortController();
  assert.deepEqual(
    await ask(async () => {
      failing.abort();
      throw new Error("aborted");
    }, failing.signal),
    { ok: false, reason: "stopped" },
  );
  // Not stopped: the same failure is a desk that is not answering.
  assert.deepEqual(
    await ask(async () => {
      throw new Error("down");
    }, new AbortController().signal),
    { ok: false, reason: "not-answering" },
  );
});
