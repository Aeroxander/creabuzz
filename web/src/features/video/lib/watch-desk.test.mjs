import assert from "node:assert/strict";
import test from "node:test";

import {
  buildKeyBox,
  readingPublicKey,
} from "@creaton/core/storage/key-box.ts";
import { hashOf } from "@creaton/core/storage/video-list.ts";
import { watchDesk } from "./watch-desk.ts";

const secretOf = (byte) => new Uint8Array(32).fill(byte);
const PLAN = "ab".repeat(32);
const PERIOD_KEY = secretOf(9);
const ME = secretOf(11);

async function boxFor(readers, key = PERIOD_KEY) {
  const bytes = await buildKeyBox({
    plan: PLAN,
    period: 2,
    periodKey: key,
    readers: readers.map(readingPublicKey),
  });
  return { bytes, part: { hash: hashOf(bytes), bytes: bytes.length } };
}

/** A desk over stand-ins: a record that names `box`, the file as the server serves it, and what was kept. */
function desk(options = {}) {
  const calls = { secret: 0, find: 0, read: 0, kept: [] };
  const input = {
    readingSecret: async () => {
      calls.secret += 1;
      return options.noSecret ? null : (options.secret ?? ME);
    },
    findBox: async (plan, period, signal) => {
      calls.find += 1;
      if (options.find) return options.find(plan, period, signal);
      if (options.findThrows) throw new Error("the server did not answer");
      return options.box && plan === PLAN && period === 2
        ? options.box.part
        : null;
    },
    readBox: async () => {
      calls.read += 1;
      if (options.readThrows) throw new Error("no server gave the file");
      return options.serve ?? options.box.bytes;
    },
    remember: async (plan, period, key) => {
      if (options.keepFails) throw new Error("the disk is full");
      calls.kept.push({ plan, period, key });
    },
  };
  return { desk: watchDesk(input), calls };
}

const ask = (d, extra = {}) => d.keyFor({ plan: PLAN, period: 2, ...extra });

test("a person in the box is given the key", async () => {
  const { desk: d } = desk({ box: await boxFor([ME, secretOf(12)]) });
  assert.deepEqual(await ask(d), { ok: true, key: PERIOD_KEY });
});

test("a person not in the box is told, calmly, that they are not let in", async () => {
  const { desk: d } = desk({ box: await boxFor([secretOf(12)]) });
  assert.deepEqual(await ask(d), { ok: false, reason: "not-paid-up" });
});

test("no record for the period means the creator has let no one in: not paid up, and no file is read", async () => {
  const { desk: d, calls } = desk({});
  assert.deepEqual(await ask(d), { ok: false, reason: "not-paid-up" });
  assert.equal(calls.read, 0);
});

test("a server that does not answer is said to be not answering, whether the record or the file is what failed", async () => {
  const box = await boxFor([ME]);
  assert.deepEqual(await ask(desk({ findThrows: true }).desk), {
    ok: false,
    reason: "not-answering",
  });
  assert.deepEqual(await ask(desk({ box, readThrows: true }).desk), {
    ok: false,
    reason: "not-answering",
  });
});

test("a box for another plan or period is never used to answer", async () => {
  const wrongPeriod = await boxFor([ME]);
  const { desk: d } = desk({ box: wrongPeriod });
  assert.deepEqual(await d.keyFor({ plan: PLAN, period: 3 }), {
    ok: false,
    reason: "not-paid-up",
  });
  // A record names a box made for period 2 when period 3 was asked: the box's own header says no.
  const lying = {
    readingSecret: async () => ME,
    findBox: async () => wrongPeriod.part,
    readBox: async () => wrongPeriod.bytes,
    remember: async () => {},
  };
  assert.deepEqual(await watchDesk(lying).keyFor({ plan: PLAN, period: 3 }), {
    ok: false,
    reason: "bad-answer",
  });
});

test("a plan that is not an account, or a device with no reading key, is not held", async () => {
  const { desk: d, calls } = desk({ box: await boxFor([ME]) });
  assert.deepEqual(await d.keyFor({ plan: "some-plan", period: 2 }), {
    ok: false,
    reason: "not-held",
  });
  assert.equal(calls.find, 0);
  const none = desk({ box: await boxFor([ME]), noSecret: true });
  assert.deepEqual(await ask(none.desk), { ok: false, reason: "not-held" });
  assert.equal(none.calls.find, 0);
});

test("a stopped question gets no answer and asks nothing", async () => {
  const { desk: d, calls } = desk({ box: await boxFor([ME]) });
  const stop = new AbortController();
  stop.abort();
  assert.deepEqual(await ask(d, { signal: stop.signal }), {
    ok: false,
    reason: "stopped",
  });
  assert.equal(calls.secret, 0);
  assert.equal(calls.find, 0);
  // Stopped while the reading key was being made: the server is not asked.
  const late = new AbortController();
  let asked = 0;
  const slowDesk = watchDesk({
    readingSecret: async () => {
      late.abort();
      return ME;
    },
    findBox: async () => {
      asked += 1;
      return null;
    },
    readBox: async () => new Uint8Array(),
    remember: async () => {},
  });
  assert.deepEqual(await ask(slowDesk, { signal: late.signal }), {
    ok: false,
    reason: "stopped",
  });
  assert.equal(asked, 0);
});

test("a key is kept only after the player has shown it opens a video", async () => {
  const { desk: d, calls } = desk({ box: await boxFor([ME]) });
  await ask(d);
  assert.deepEqual(calls.kept, [], "given is not kept");
  assert.equal(await d.confirm(PLAN, 2), true);
  assert.equal(calls.kept.length, 1);
  assert.deepEqual(calls.kept[0].key, PERIOD_KEY);
  // Nothing more to keep for it.
  assert.equal(await d.confirm(PLAN, 2), false);
  assert.equal(await d.confirm(PLAN, 5), false);
});

test("a key that could not be kept is not lost: the watching goes on and it can be confirmed again", async () => {
  const flaky = { failing: true };
  const box = await boxFor([ME]);
  const kept = [];
  const d = watchDesk({
    readingSecret: async () => ME,
    findBox: async () => box.part,
    readBox: async () => box.bytes,
    remember: async (plan, period, key) => {
      if (flaky.failing) throw new Error("the disk is full");
      kept.push({ plan, period, key });
    },
  });
  assert.equal((await ask(d)).ok, true);
  assert.equal(await d.confirm(PLAN, 2), false);
  flaky.failing = false;
  assert.equal(await d.confirm(PLAN, 2), true);
  assert.equal(kept.length, 1);
});

test("a question stopped while the record is being looked up is answered as stopped, whether the lookup found nothing or failed", async () => {
  const lookups = [
    async () => null,
    async () => {
      throw new Error("the server did not answer");
    },
  ];
  for (const lookup of lookups) {
    const controller = new AbortController();
    const { desk: d, calls } = desk({
      find: async () => {
        controller.abort();
        return lookup();
      },
      box: await boxFor([ME]),
    });
    assert.deepEqual(await ask(d, { signal: controller.signal }), {
      ok: false,
      reason: "stopped",
    });
    assert.equal(calls.read, 0);
  }
});

test("keys given and never confirmed are bounded: the oldest is forgotten, the newest can still be kept", async () => {
  const plans = Array.from({ length: 17 }, (_, n) =>
    n.toString(16).padStart(64, "c"),
  );
  const boxes = new Map();
  for (const plan of plans) {
    const bytes = await buildKeyBox({
      plan,
      period: 2,
      periodKey: PERIOD_KEY,
      readers: [readingPublicKey(ME)],
    });
    boxes.set(plan, {
      bytes,
      part: { hash: hashOf(bytes), bytes: bytes.length },
    });
  }
  const kept = [];
  const d = watchDesk({
    readingSecret: async () => ME,
    findBox: async (plan) => boxes.get(plan).part,
    readBox: async (part) =>
      [...boxes.values()].find((box) => box.part.hash === part.hash).bytes,
    remember: async (plan) => {
      kept.push(plan);
    },
  });
  for (const plan of plans) {
    assert.equal((await d.keyFor({ plan, period: 2 })).ok, true);
  }
  assert.equal(await d.confirm(plans[0], 2), false, "the oldest was let go");
  assert.equal(await d.confirm(plans[16], 2), true);
  assert.deepEqual(kept, [plans[16]]);
});

test("a key the caller zeroes after being given it is still the key that gets kept", async () => {
  const { desk: d, calls } = desk({ box: await boxFor([ME]) });
  const answer = await ask(d);
  assert.equal(answer.ok, true);
  answer.key.fill(0);
  assert.equal(await d.confirm(PLAN, 2), true);
  assert.deepEqual(calls.kept[0].key, PERIOD_KEY);
});
