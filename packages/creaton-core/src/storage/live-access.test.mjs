// Backers-only lives: the access block of a head (strict reading, canonical window), the epochs, the period schedule and
// the boundary rules, and the creator's sealer: a (track, piece) pair is never sealed twice under one key, a key never
// crosses a boundary unsealed. Every guard here was broken once to see a test here fail.
// Run with: node --experimental-strip-types --test src/storage/live-access.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  accessFollows,
  checkStart,
  epochFor,
  epochsForWindow,
  fixedPeriods,
  LAST_HOURS_MS,
  LiveSealer,
  MAX_HEAD_EPOCHS,
  MAX_LIVE_EPOCHS,
  NextKeyNotReady,
  onePeriod,
  parseLiveAccess,
  periodForPiece,
  TooManyKeys,
} from "./live-access.ts";
import { MAX_WINDOW } from "./live-head.ts";
import { unwrapVideoKey } from "./video-access.ts";
import { SegmentCipher } from "./video-seal.ts";
import { Sealing } from "./video-sealing.ts";
import { clearPiece, keyOf, MadeUpKeys, PLAN } from "./live-sealed-testing.mjs";

const kinds = ["picture"];

async function sealer(extra = {}) {
  const keys = extra.keys ?? new MadeUpKeys([1, 2, 3]);
  const made = await LiveSealer.begin({
    plan: PLAN,
    period: 1,
    kinds,
    keys,
    ...extra,
  });
  return { made, keys };
}

/** A parsed-and-written access block of three keys, for tests that change one field. */
async function threeEpochs() {
  const { made } = await sealer();
  await made.seal(1, [clearPiece(1)]);
  await made.seal(2, [clearPiece(2)]);
  await made.rekey(3, 2);
  await made.seal(3, [clearPiece(3)]);
  await made.rekey(4, 3);
  return JSON.parse(JSON.stringify({ epochs: made.epochs }));
}

const clone = (value) => JSON.parse(JSON.stringify(value));

test("the head's window and the most epochs a head carries are the same number", () => {
  assert.equal(MAX_HEAD_EPOCHS, MAX_WINDOW);
});

test("an access block reads back as written, for the window it governs", async () => {
  const block = await threeEpochs();
  const read = parseLiveAccess(clone(block), kinds, 1, 4);
  assert.deepEqual(read, block);
});

test("every field of an epoch is strict: a missing, extra, wrong or out-of-range one refuses the whole block", async () => {
  const block = await threeEpochs();
  const bad = (change, first = 1, newest = 4) => {
    const copy = clone(block);
    change(copy);
    return parseLiveAccess(copy, kinds, first, newest);
  };
  assert.notEqual(parseLiveAccess(clone(block), kinds, 1, 4), null);
  assert.equal(
    bad((c) => (c.extra = 1)),
    null,
    "an extra field on the block",
  );
  assert.equal(
    bad((c) => (c.epochs[0].extra = 1)),
    null,
    "an extra field",
  );
  assert.equal(
    bad((c) => delete c.epochs[0].plan),
    null,
    "a missing field",
  );
  assert.equal(
    bad((c) => (c.epochs = [])),
    null,
    "no epochs",
  );
  assert.equal(
    bad((c) => (c.epochs[0].from = 0)),
    null,
    "from below 1",
  );
  assert.equal(
    bad((c) => (c.epochs[0].from = 1.5)),
    null,
    "from not whole",
  );
  assert.equal(
    bad((c) => (c.epochs[0].scope = "month")),
    null,
    "an unknown scope",
  );
  assert.equal(
    bad((c) => (c.epochs[0].plan = "no spaces")),
    null,
    "a plan name",
  );
  assert.equal(
    bad((c) => (c.epochs[0].period = -1)),
    null,
    "a period",
  );
  assert.equal(
    bad((c) => (c.epochs[0].videoId = "ab")),
    null,
    "a short key id",
  );
  assert.equal(
    bad((c) => (c.epochs[0].videoId = "Z".repeat(32))),
    null,
    "key id not hex",
  );
  assert.equal(
    bad((c) => (c.epochs[0].wrappedKey = "ab".repeat(59))),
    null,
    "a short locked key",
  );
  assert.equal(
    bad((c) => (c.epochs[0].wrappedKey = `${c.epochs[0].wrappedKey}00`)),
    null,
    "a long locked key",
  );
  assert.equal(
    bad((c) => (c.epochs[0].clearSegments = -1)),
    null,
    "a negative opening",
  );
  assert.equal(
    bad((c) => (c.epochs[0].slots = {})),
    null,
    "no slot for the track",
  );
  assert.equal(
    bad((c) => (c.epochs[0].slots = { picture: 0, sound: 1 })),
    null,
    "a slot for a track the live lacks",
  );
  assert.equal(
    bad((c) => (c.epochs[0].slots = { sound: 0 })),
    null,
    "a slot named for the wrong track",
  );
  assert.equal(
    bad((c) => (c.epochs[0].slots.picture = 9)),
    null,
    "a slot past the most",
  );
  assert.equal(
    bad((c) => (c.epochs[0].slots.picture = 0.5)),
    null,
    "a slot not whole",
  );
  assert.equal(parseLiveAccess("x", kinds, 1, 4), null);
  assert.equal(parseLiveAccess(null, kinds, 1, 4), null);
  assert.equal(parseLiveAccess([], kinds, 1, 4), null);
});

test("the block is canonical: epochs rise, share a plan, never go back a period, never repeat a key, only the first has an opening", async () => {
  const block = await threeEpochs();
  const bad = (change, first = 1, newest = 4) => {
    const copy = clone(block);
    change(copy);
    return parseLiveAccess(copy, kinds, first, newest);
  };
  assert.equal(
    bad((c) => (c.epochs[1].from = c.epochs[0].from)),
    null,
    "from not rising",
  );
  assert.equal(
    bad((c) => c.epochs.reverse()),
    null,
    "epochs out of order",
  );
  assert.equal(
    bad((c) => (c.epochs[1].period = c.epochs[0].period)),
    null,
    "a period that does not rise",
  );
  assert.equal(
    bad((c) => (c.epochs[2].period = 1)),
    null,
    "a period that goes back",
  );
  assert.equal(
    bad((c) => (c.epochs[1].plan = "cd".repeat(32))),
    null,
    "a plan that changes",
  );
  assert.equal(
    bad((c) => (c.epochs[1].videoId = c.epochs[0].videoId)),
    null,
    "a key used twice",
  );
  assert.equal(
    bad((c) => (c.epochs[1].clearSegments = 1)),
    null,
    "an opening after the start",
  );
  // The window: the first epoch governs the window's first piece, the others start inside it and not past the newest.
  assert.equal(
    bad(() => {}, 1, 2),
    null,
    "an epoch after the newest piece",
  );
  assert.equal(
    bad(() => {}, 3, 4),
    null,
    "an epoch the window has already left",
  );
  assert.notEqual(
    bad(() => {}, 2, 4),
    null,
    "the first epoch may start before the window",
  );
  const long = clone(block);
  long.epochs = Array.from({ length: MAX_HEAD_EPOCHS + 1 }, (_, i) => ({
    ...clone(block.epochs[0]),
    from: i + 1,
    period: i + 1,
    videoId: `${String(i).padStart(2, "0")}${"a".repeat(30)}`,
  }));
  assert.equal(
    parseLiveAccess(long, kinds, 1, 20),
    null,
    "more epochs than a head carries",
  );
});

test("epochs must rise by their own start number, even when every other rule is met", async () => {
  const block = await threeEpochs();
  // From 1, then 5, then 3: the periods rise and 3 is inside the window, so only the rising rule can refuse it.
  const [a, b, c] = clone(block).epochs;
  const out = { epochs: [a, { ...b, from: 5 }, { ...c, from: 3 }] };
  assert.equal(parseLiveAccess(out, kinds, 1, 5), null);
  assert.notEqual(
    parseLiveAccess(
      { epochs: [a, { ...b, from: 3 }, { ...c, from: 5 }] },
      kinds,
      1,
      5,
    ),
    null,
    "the same three keys in order are fine",
  );
});

test("epochFor is the last epoch that starts at or before the piece; epochsForWindow keeps the one the window starts in and all after", async () => {
  const { epochs } = await threeEpochs();
  assert.equal(epochFor({ epochs }, 1).from, 1);
  assert.equal(epochFor({ epochs }, 2).from, 1);
  assert.equal(epochFor({ epochs }, 3).from, 3);
  assert.equal(epochFor({ epochs }, 4).from, 4);
  assert.equal(epochFor({ epochs }, 99).from, 4);
  assert.equal(epochFor({ epochs: [{ ...epochs[1] }] }, 1), null);
  assert.deepEqual(
    epochsForWindow(epochs, 1).map((e) => e.from),
    [1, 3, 4],
  );
  assert.deepEqual(
    epochsForWindow(epochs, 2).map((e) => e.from),
    [1, 3, 4],
  );
  assert.deepEqual(
    epochsForWindow(epochs, 3).map((e) => e.from),
    [3, 4],
  );
  assert.deepEqual(
    epochsForWindow(epochs, 50).map((e) => e.from),
    [4],
  );
});

test("a key a head named is never changed or taken back; a new key governs only pieces not yet named; open and sealed do not swap", async () => {
  const { epochs } = await threeEpochs();
  const [a, b, c] = epochs.map((e) => ({ ...e, slots: { ...e.slots } }));
  assert.equal(accessFollows({ epochs: [a] }, { epochs: [a] }, 2, 2), true);
  assert.equal(
    accessFollows({ epochs: [a] }, { epochs: [a, b] }, 2, 1),
    true,
    "a new key from the next piece",
  );
  assert.equal(
    accessFollows({ epochs: [a] }, { epochs: [a, { ...b, from: 2 }] }, 2, 1),
    false,
    "a new key over a piece already named",
  );
  assert.equal(
    accessFollows(
      { epochs: [a, b] },
      { epochs: [a, { ...b, wrappedKey: a.wrappedKey }] },
      3,
      1,
    ),
    false,
    "a key whose lock changed",
  );
  assert.equal(
    accessFollows(
      { epochs: [a, b] },
      { epochs: [a, { ...b, period: 9 }] },
      3,
      1,
    ),
    false,
    "a key bound to another period",
  );
  assert.equal(
    accessFollows(
      { epochs: [a, b] },
      { epochs: [a, { ...b, slots: { picture: 4 } }] },
      3,
      1,
    ),
    false,
    "another slot",
  );
  assert.equal(
    accessFollows(
      { epochs: [a, b] },
      { epochs: [a, { ...b, clearSegments: 3 }] },
      3,
      1,
    ),
    false,
    "another opening",
  );
  assert.equal(
    accessFollows(
      { epochs: [a, b] },
      { epochs: [a, { ...b, videoId: "cd".repeat(16) }] },
      3,
      1,
    ),
    false,
    "another key id under the same lock, start and period",
  );
  // The later window still needs a key the earlier one named: dropping it is a change; one the window has left may go.
  assert.equal(
    accessFollows({ epochs: [a, b, c] }, { epochs: [a, b] }, 4, 1),
    false,
    "a key taken back",
  );
  assert.equal(
    accessFollows({ epochs: [b, c] }, { epochs: [c] }, 5, 4),
    true,
    "a key the window has left",
  );
  assert.equal(accessFollows(undefined, undefined, 1, 1), true);
  assert.equal(
    accessFollows(undefined, { epochs: [a] }, 1, 1),
    false,
    "an open live turning sealed",
  );
  assert.equal(
    accessFollows({ epochs: [a] }, undefined, 1, 1),
    false,
    "a sealed live turning open",
  );
});

test("a period schedule: one period never ends; fixed periods count up from the start and say when each ends", () => {
  assert.deepEqual(onePeriod(7).at(5), { period: 7, endsAtMs: null });
  const month = fixedPeriods({ firstPeriod: 3, startMs: 1000, lengthMs: 5000 });
  assert.deepEqual(month.at(0), { period: 3, endsAtMs: 6000 });
  assert.deepEqual(month.at(1000), { period: 3, endsAtMs: 6000 });
  assert.deepEqual(month.at(5999), { period: 3, endsAtMs: 6000 });
  assert.deepEqual(month.at(6000), { period: 4, endsAtMs: 11000 });
  assert.deepEqual(month.at(16000), { period: 6, endsAtMs: 21000 });
  assert.throws(() =>
    fixedPeriods({ firstPeriod: 1, startMs: 0, lengthMs: 999 }),
  );
  assert.throws(() =>
    fixedPeriods({ firstPeriod: -1, startMs: 0, lengthMs: 2000 }),
  );
  assert.throws(() => onePeriod(1.5));
});

test("going live in the last hours of a period needs the next period's key already; a period with no end, or far from its end, does not", () => {
  const schedule = fixedPeriods({
    firstPeriod: 1,
    startMs: 0,
    lengthMs: 10 * 3600_000,
  });
  const now = (ms, ready) =>
    checkStart({ nowMs: ms, schedule, nextKeyReady: ready });
  assert.equal(now(0, false), "ok", "far from the end");
  assert.equal(
    now(10 * 3600_000 - LAST_HOURS_MS - 1, false),
    "ok",
    "just outside the last hours",
  );
  assert.equal(
    now(10 * 3600_000 - LAST_HOURS_MS, false),
    "next-key-missing",
    "inside the last hours, key missing",
  );
  assert.equal(
    now(10 * 3600_000 - 1000, false),
    "next-key-missing",
    "a second before the end",
  );
  assert.equal(now(10 * 3600_000 - 1000, true), "ok", "the next key is ready");
  assert.equal(
    checkStart({ nowMs: 5, schedule: onePeriod(1), nextKeyReady: false }),
    "ok",
  );
});

test("a piece is sealed under the schedule's period for the moment it closes, and never under a lower one than in use", () => {
  const schedule = fixedPeriods({
    firstPeriod: 1,
    startMs: 0,
    lengthMs: 10_000,
  });
  assert.equal(periodForPiece(schedule, 9_999, 1), 1);
  assert.equal(periodForPiece(schedule, 10_000, 1), 2);
  assert.equal(
    periodForPiece(schedule, 35_000, 1),
    4,
    "a page that stalled skips the periods it missed",
  );
  assert.equal(
    periodForPiece(schedule, 100, 3),
    3,
    "a clock that goes back does not bring an old key back",
  );
});

test("the first key is locked under the period key and opens only with it: not with another period's, another plan's or a wrong key", async () => {
  const { made, keys } = await sealer();
  const [epoch] = made.epochs;
  assert.equal(epoch.from, 1);
  assert.equal(epoch.period, 1);
  assert.equal(epoch.clearSegments, 0);
  assert.deepEqual(epoch.slots, { picture: 0 });
  assert.notEqual(
    await unwrapVideoKey(epoch, await keys.keyFor(PLAN, 1)),
    null,
  );
  assert.equal(
    await unwrapVideoKey(epoch, await keys.keyFor(PLAN, 2)),
    null,
    "another period's key",
  );
  assert.equal(await unwrapVideoKey(epoch, keyOf(99)), null, "a wrong key");
  assert.equal(
    await unwrapVideoKey(
      { ...epoch, plan: "cd".repeat(32) },
      await keys.keyFor(PLAN, 1),
    ),
    null,
    "bound to the plan",
  );
  assert.equal(
    await unwrapVideoKey({ ...epoch, period: 2 }, await keys.keyFor(PLAN, 1)),
    null,
    "bound to the period",
  );
  // The block is one a head may carry.
  assert.notEqual(parseLiveAccess({ epochs: [epoch] }, kinds, 1, 1), null);
});

test("a piece is scrambled inside its mdat only, and opens with the video key the period key unwraps", async () => {
  const { made, keys } = await sealer();
  const plain = clearPiece(1);
  const [sealed] = await made.seal(1, [plain]);
  assert.equal(sealed.length, plain.length);
  const payload = new DataView(plain.buffer, plain.byteOffset).getUint32(0) + 8;
  assert.deepEqual(
    sealed.subarray(0, payload),
    plain.subarray(0, payload),
    "the moof and the mdat header stay readable",
  );
  assert.notDeepEqual(sealed.subarray(payload), plain.subarray(payload));
  const videoKey = await unwrapVideoKey(
    made.epochs[0],
    await keys.keyFor(PLAN, 1),
  );
  assert.deepEqual(await new SegmentCipher(videoKey).open(0, 1, sealed), plain);
  assert.deepEqual(plain, clearPiece(1), "the input is not changed");
});

test("the free opening: the first pieces stay clear, the rest are scrambled, and it defaults to none", async () => {
  const { made } = await sealer({ clearSegments: 2 });
  assert.equal(made.epochs[0].clearSegments, 2);
  assert.deepEqual((await made.seal(1, [clearPiece(1)]))[0], clearPiece(1));
  assert.deepEqual((await made.seal(2, [clearPiece(2)]))[0], clearPiece(2));
  assert.notDeepEqual((await made.seal(3, [clearPiece(3)]))[0], clearPiece(3));
  const none = (await sealer()).made;
  assert.equal(none.epochs[0].clearSegments, 0);
  assert.notDeepEqual(
    (await none.seal(1, [clearPiece(1)]))[0],
    clearPiece(1),
    "piece 1 is sealed by default",
  );
});

test("a piece is sealed once and in order: the same number again, or an earlier one, is refused, and a failed one is not tried again", async () => {
  const { made } = await sealer();
  await made.seal(1, [clearPiece(1)]);
  await assert.rejects(() => made.seal(1, [clearPiece(1)]), /once, in order/);
  await made.seal(3, [clearPiece(3)]);
  await assert.rejects(() => made.seal(2, [clearPiece(2)]), /once, in order/);
  // A piece that is not a piece fails: its number is still spent (never sealed twice under one key).
  await assert.rejects(() => made.seal(4, [new Uint8Array(40)]));
  await assert.rejects(() => made.seal(4, [clearPiece(4)]), /once, in order/);
  assert.equal(made.newest, 4);
  await assert.rejects(() => made.seal(5, []), /one part for each track/);
  await assert.rejects(() => made.seal(5.5, [clearPiece(5)]), /once, in order/);
});

test("a piece sealed under the wrong number in its own header is refused (the piece says where it belongs)", async () => {
  const { made } = await sealer();
  await assert.rejects(() => made.seal(2, [clearPiece(7)]));
});

test("a new live is a new key: two lives of one plan share no key id, no locked key", async () => {
  const keys = new MadeUpKeys([1]);
  const a = (await sealer({ keys })).made.epochs[0];
  const b = (await sealer({ keys })).made.epochs[0];
  assert.notEqual(a.videoId, b.videoId);
  assert.notEqual(a.wrappedKey, b.wrappedKey);
  // Sealing the same (track, piece) under the two lives' keys gives different bytes: the key, not the counter, differs.
  const one = (await sealer({ keys })).made;
  const two = (await sealer({ keys })).made;
  assert.notDeepEqual(
    (await one.seal(1, [clearPiece(1)]))[0],
    (await two.seal(1, [clearPiece(1)]))[0],
  );
});

test("at a boundary the key changes: a new epoch from the new piece, locked under the new period's key, and the old key is spent", async () => {
  const { made, keys } = await sealer();
  await made.seal(1, [clearPiece(1)]);
  await made.seal(2, [clearPiece(2)]);
  const next = await made.rekey(3, 2);
  assert.equal(next.from, 3);
  assert.equal(next.period, 2);
  assert.equal(made.period, 2);
  assert.equal(next.clearSegments, 0);
  assert.notEqual(next.videoId, made.epochs[0].videoId);
  assert.notDeepEqual(next.wrappedKey, made.epochs[0].wrappedKey);
  assert.deepEqual(
    made.epochs.map((e) => e.from),
    [1, 3],
  );
  // Locked under period 2's key and not under period 1's: a person who only holds period 1 cannot open it.
  assert.notEqual(await unwrapVideoKey(next, await keys.keyFor(PLAN, 2)), null);
  assert.equal(await unwrapVideoKey(next, await keys.keyFor(PLAN, 1)), null);
  // The first epoch still opens with period 1's key (a continuing backer's earlier pieces).
  assert.notEqual(
    await unwrapVideoKey(made.epochs[0], await keys.keyFor(PLAN, 1)),
    null,
  );
  // Piece 3 is sealed under the new key: the old key does not open it.
  const [sealed] = await made.seal(3, [clearPiece(3)]);
  const oldKey = await unwrapVideoKey(
    made.epochs[0],
    await keys.keyFor(PLAN, 1),
  );
  const newKey = await unwrapVideoKey(next, await keys.keyFor(PLAN, 2));
  assert.notDeepEqual(
    await new SegmentCipher(oldKey).open(0, 3, sealed),
    clearPiece(3),
  );
  assert.deepEqual(
    await new SegmentCipher(newKey).open(0, 3, sealed),
    clearPiece(3),
  );
});

test("a free opening belongs to the first key only: a later key from a rekey has none, and the head that carries both is readable", async () => {
  const { made } = await sealer({ clearSegments: 3 });
  await made.seal(1, [clearPiece(1)]);
  const later = await made.rekey(2, 2);
  assert.equal(later.clearSegments, 0);
  assert.equal(made.epochs[0].clearSegments, 3);
  const read = parseLiveAccess(
    clone({ epochs: [...made.epochs] }),
    kinds,
    1,
    2,
  );
  assert.deepEqual(
    read?.epochs.map((e) => e.clearSegments),
    [3, 0],
  );
});

test("a boundary with no key for the next period does not cross: the live must end, and nothing changed", async () => {
  const { made } = await sealer({ keys: new MadeUpKeys([1]) });
  await made.seal(1, [clearPiece(1)]);
  await assert.rejects(
    () => made.rekey(2, 2),
    (error) => error instanceof NextKeyNotReady && error.period === 2,
  );
  assert.equal(made.period, 1);
  assert.equal(made.epochs.length, 1);
  // The live that could not cross has no way to go on in the clear: sealing continues under the old key only.
  assert.notDeepEqual((await made.seal(2, [clearPiece(2)]))[0], clearPiece(2));
  // And a live cannot even start without the first period's key.
  await assert.rejects(
    () =>
      LiveSealer.begin({
        plan: PLAN,
        period: 5,
        kinds,
        keys: new MadeUpKeys([1]),
      }),
    NextKeyNotReady,
  );
});

test("a new key governs only pieces not yet sealed, goes only to a later period, and a live has a bounded number of them", async () => {
  const { made } = await sealer({
    keys: new MadeUpKeys(Array.from({ length: 80 }, (_, i) => i + 1)),
  });
  await made.seal(1, [clearPiece(1)]);
  await assert.rejects(() => made.rekey(1, 2), /not yet sealed/);
  await assert.rejects(() => made.rekey(3, 1), /later period/);
  await assert.rejects(() => made.rekey(3, 0), /later period/);
  await made.rekey(2, 2);
  await assert.rejects(() => made.seal(1, [clearPiece(1)]), /once, in order/);
  // A piece before the new key's first is not its to seal.
  await made.rekey(5, 3);
  await assert.rejects(
    () => made.seal(4, [clearPiece(4)]),
    /earlier key|once, in order/,
  );
  for (let epoch = 3; epoch < MAX_LIVE_EPOCHS; epoch++) {
    await made.rekey(epoch * 2, epoch + 1);
  }
  assert.equal(made.epochs.length, MAX_LIVE_EPOCHS);
  await assert.rejects(() => made.rekey(1000, 90), TooManyKeys);
});

test("a closed sealer seals nothing more", async () => {
  const { made } = await sealer();
  made.close();
  await assert.rejects(() => made.seal(1, [clearPiece(1)]), /finished/);
  made.close();
});

test("two tracks never share a slot, and the first key must reach the window it governs", async () => {
  const two = await LiveSealer.begin({
    plan: PLAN,
    period: 1,
    kinds: ["picture", "sound"],
    keys: new MadeUpKeys([1, 2]),
  });
  const block = clone({ epochs: two.epochs });
  assert.notEqual(
    parseLiveAccess(clone(block), ["picture", "sound"], 1, 1),
    null,
  );
  const same = clone(block);
  same.epochs[0].slots.sound = same.epochs[0].slots.picture;
  assert.equal(parseLiveAccess(same, ["picture", "sound"], 1, 1), null);
  // A window that starts before the first key was made is not covered by it.
  const late = clone(block);
  late.epochs[0].from = 2;
  assert.equal(parseLiveAccess(late, ["picture", "sound"], 1, 3), null);
  assert.notEqual(
    parseLiveAccess(clone(late), ["picture", "sound"], 2, 3),
    null,
  );
});

test("a piece is sealed or a key changed one at a time: a second call while one is under way is refused", async () => {
  const { made } = await sealer();
  const first = made.seal(1, [clearPiece(1)]);
  await assert.rejects(
    () => made.seal(2, [clearPiece(2)]),
    /being sealed already/,
  );
  await assert.rejects(() => made.rekey(2, 2), /being sealed already/);
  await first;
  const next = made.rekey(2, 2);
  await assert.rejects(
    () => made.seal(2, [clearPiece(2)]),
    /being sealed already/,
  );
  await assert.rejects(() => made.rekey(2, 3), /being sealed already/);
  await next;
  // Once settled, the sealer goes on.
  assert.equal((await made.seal(2, [clearPiece(2)])).length, 1);
});

test("the key that is left behind at a boundary, and every key when the live closes, is wiped", async () => {
  const retired = [];
  const real = Sealing.prototype.retire;
  Sealing.prototype.retire = function spy() {
    retired.push(this);
    return real.call(this);
  };
  try {
    const { made } = await sealer();
    await made.seal(1, [clearPiece(1)]);
    assert.equal(retired.length, 0);
    await made.rekey(2, 2);
    assert.equal(retired.length, 1, "the old key is wiped at the boundary");
    made.close();
    assert.equal(retired.length, 2, "the running key is wiped at close");
    await assert.rejects(() => made.seal(2, [clearPiece(2)]));
  } finally {
    Sealing.prototype.retire = real;
  }
});
