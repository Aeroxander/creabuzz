// The key desk socket and the hand desk: one question, a key or a plain refusal; a desk is not trusted.
// Run with: node --experimental-strip-types --test src/storage/key-desk.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  firstDeskWithKey,
  HandDesk,
  isRefusal,
  MAX_HAND_KEYS,
  refusalMessage,
} from "./key-desk.ts";
import { openVideoKey } from "./video-unseal.ts";
import { keyOf, PERIOD, PLAN, pair } from "./video-seal-testing.mjs";

const refusals = [
  "not-paid-up",
  "no-lock",
  "not-ready",
  "not-answering",
  "too-few-keepers",
  "not-held",
  "bad-answer",
  "stopped",
];

test("a hand desk answers with the key it was given, a copy, and refuses what it does not hold", async () => {
  const desk = new HandDesk();
  const key = keyOf(3);
  desk.add(PLAN, PERIOD, key);
  key.fill(0);
  const answer = await desk.keyFor({ plan: PLAN, period: PERIOD });
  assert.deepEqual([answer.ok, answer.key], [true, keyOf(3)]);
  answer.key.fill(1);
  assert.deepEqual(
    (await desk.keyFor({ plan: PLAN, period: PERIOD })).key,
    keyOf(3),
  );
  for (const [plan, period] of [
    [PLAN, PERIOD + 1],
    ["sam", PERIOD],
    [PLAN, 0],
  ]) {
    assert.deepEqual(await desk.keyFor({ plan, period }), {
      ok: false,
      reason: "not-held",
    });
  }
  desk.forget(PLAN, PERIOD);
  assert.equal((await desk.keyFor({ plan: PLAN, period: PERIOD })).ok, false);
});

test("a hand desk refuses what cannot be a key, and holds a bounded number", () => {
  const desk = new HandDesk();
  assert.throws(() => desk.add(PLAN, PERIOD, new Uint8Array(31)), /32 bytes/);
  assert.throws(() => desk.add(PLAN, PERIOD, "x".repeat(32)), /32 bytes/);
  assert.throws(() => desk.add("no good", PERIOD, keyOf(1)), /cannot hold/);
  assert.throws(() => desk.add(PLAN, -1, keyOf(1)), /cannot hold/);
  for (let i = 0; i < MAX_HAND_KEYS; i++) desk.add(PLAN, i, keyOf(1));
  assert.throws(() => desk.add(PLAN, MAX_HAND_KEYS, keyOf(1)), /as many keys/);
  // Replacing a key it holds is not adding one.
  desk.add(PLAN, 0, keyOf(2));
  assert.equal(desk.size, MAX_HAND_KEYS);
});

test("a stopped request is answered 'stopped', not a key", async () => {
  const desk = new HandDesk();
  desk.add(PLAN, PERIOD, keyOf(3));
  const stop = new AbortController();
  stop.abort();
  assert.deepEqual(
    await desk.keyFor({ plan: PLAN, period: PERIOD, signal: stop.signal }),
    {
      ok: false,
      reason: "stopped",
    },
  );
});

test("every refusal has words that say what happened and what to do, in plain language", () => {
  for (const reason of refusals) {
    assert.ok(isRefusal(reason));
    const words = refusalMessage(reason);
    assert.ok(words.length > 5, reason);
    assert.doesNotMatch(
      words,
      /nip|kind \d|relay|nsec|hash|mediasource|codec|gcm|aes|0x/i,
      reason,
    );
  }
  assert.ok(!isRefusal("nope"));
  assert.ok(!isRefusal(undefined));
  assert.ok(!isRefusal("constructor"));
  assert.match(refusalMessage("not-paid-up"), /subscribe|renew/i);
});

test("a desk that fails, answers nonsense, or sends a key that does not open the video gives a refusal, never a throw", async () => {
  const { sealedVideo, periodKey } = await pair();
  const access = sealedVideo.list.access;
  const desks = {
    "not-answering": {
      keyFor: async () => {
        throw new Error("down");
      },
    },
    "bad-answer": { keyFor: async () => ({ ok: true, key: keyOf(1) }) },
  };
  for (const [reason, desk] of Object.entries(desks)) {
    const result = await openVideoKey(desk, access);
    assert.deepEqual([result.ok, result.reason], [false, reason]);
    assert.equal(result.message, refusalMessage(reason));
  }
  for (const nonsense of [
    undefined,
    null,
    5,
    "key",
    {},
    { ok: true },
    { ok: true, key: "ab" },
    { ok: true, key: [1, 2] },
    { ok: false },
    { ok: false, reason: "constructor" },
  ]) {
    const result = await openVideoKey({ keyFor: async () => nonsense }, access);
    assert.deepEqual(
      [result.ok, result.reason],
      [false, "bad-answer"],
      JSON.stringify(nonsense),
    );
  }
  const refused = await openVideoKey(
    { keyFor: async () => ({ ok: false, reason: "not-paid-up" }) },
    access,
  );
  assert.deepEqual([refused.ok, refused.reason], [false, "not-paid-up"]);
  const good = await openVideoKey(
    { keyFor: async () => ({ ok: true, key: periodKey }) },
    access,
  );
  assert.equal(good.ok, true);
  assert.equal(good.videoKey.length, 32);
});

test("a stopped request stops the answer even from a desk that was slow or already gave a key", async () => {
  const { sealedVideo, periodKey } = await pair();
  const stop = new AbortController();
  const slow = {
    keyFor: async () => {
      stop.abort();
      return { ok: true, key: periodKey };
    },
  };
  const result = await openVideoKey(slow, sealedVideo.list.access, stop.signal);
  assert.deepEqual([result.ok, result.reason], [false, "stopped"]);
  const failing = new AbortController();
  const dies = {
    keyFor: async () => {
      failing.abort();
      throw new Error("aborted");
    },
  };
  assert.equal(
    (await openVideoKey(dies, sealedVideo.list.access, failing.signal)).reason,
    "stopped",
  );
});

test("desks in a row: the first key wins, and when none has one the most useful refusal does", async () => {
  const hand = new HandDesk();
  const refuse = (reason) => ({ keyFor: async () => ({ ok: false, reason }) });
  const throws = {
    keyFor: async () => {
      throw new Error("down");
    },
  };
  const ask = (desks) =>
    firstDeskWithKey(desks).keyFor({ plan: PLAN, period: PERIOD });
  assert.deepEqual(await ask([]), { ok: false, reason: "not-held" });
  assert.deepEqual(await ask([hand, refuse("not-paid-up")]), {
    ok: false,
    reason: "not-paid-up",
  });
  assert.deepEqual(await ask([refuse("not-paid-up"), hand]), {
    ok: false,
    reason: "not-paid-up",
  });
  assert.deepEqual(await ask([throws, hand]), {
    ok: false,
    reason: "not-answering",
  });
  // A desk that could not answer outranks one that said "not paid up" (it may have been the way in), but not a definite answer.
  assert.deepEqual(await ask([refuse("not-paid-up"), throws]), {
    ok: false,
    reason: "not-answering",
  });
  assert.deepEqual(await ask([throws, refuse("not-paid-up")]), {
    ok: false,
    reason: "not-answering",
  });
  assert.deepEqual(await ask([throws, refuse("no-lock")]), {
    ok: false,
    reason: "no-lock",
  });
  hand.add(PLAN, PERIOD, keyOf(4));
  assert.deepEqual(
    (await ask([throws, refuse("not-ready"), hand])).key,
    keyOf(4),
  );
  const stop = new AbortController();
  stop.abort();
  assert.equal(
    (
      await firstDeskWithKey([hand]).keyFor({
        plan: PLAN,
        period: PERIOD,
        signal: stop.signal,
      })
    ).reason,
    "stopped",
  );
});
