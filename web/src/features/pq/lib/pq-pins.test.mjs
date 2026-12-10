// The once-a-session check of a network's contracts. Run with:
// node --experimental-strip-types --test src/features/pq/lib/pq-pins.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { PINS_REFUSED_WORDS } from "@creaton/core/pq/pq-words.ts";

import { pinsCache, pinsState } from "./pq-pins.ts";

const FACTORY = "0xCF7ED3ACCA5A467E9E704C703E8D87F634FB0FC9";
const CHAIN = { read: async () => [], readCode: async () => "0x" };
const OK = { ok: true, parts: {} };
const DIFFERENT = { ok: false, reason: "different", words: "different" };
const UNREADABLE = { ok: false, reason: "unreadable", words: "unreadable" };

test("a yes is asked once for a factory, in any letter case", async () => {
  let asked = 0;
  const pins = pinsCache(async () => {
    asked += 1;
    return OK;
  });
  assert.equal((await pins.check(CHAIN, FACTORY)).ok, true);
  assert.equal((await pins.check(CHAIN, FACTORY.toLowerCase())).ok, true);
  assert.equal(asked, 1);
});

test("code that is different is remembered: it will not change", async () => {
  let asked = 0;
  const pins = pinsCache(async () => {
    asked += 1;
    return DIFFERENT;
  });
  assert.equal((await pins.check(CHAIN, FACTORY)).ok, false);
  assert.equal((await pins.check(CHAIN, FACTORY)).ok, false);
  assert.equal(asked, 1);
});

test("a read that failed is never a yes, and is asked again", async () => {
  const answers = [UNREADABLE, OK];
  let asked = 0;
  const pins = pinsCache(async () => answers[asked++]);
  const first = await pins.check(CHAIN, FACTORY);
  assert.equal(first.ok, false);
  assert.equal(first.reason, "unreadable");
  assert.equal((await pins.check(CHAIN, FACTORY)).ok, true);
  assert.equal(asked, 2);
});

test("a check that threw is not kept either", async () => {
  let asked = 0;
  const pins = pinsCache(async () => {
    asked += 1;
    if (asked === 1) throw new Error("node down");
    return OK;
  });
  await assert.rejects(pins.check(CHAIN, FACTORY), /node down/);
  assert.equal((await pins.check(CHAIN, FACTORY)).ok, true);
});

test("each factory has its own answer", async () => {
  const other = `0x${"11".repeat(20)}`;
  const pins = pinsCache(async (_chain, factory) =>
    factory === other ? DIFFERENT : OK,
  );
  assert.equal((await pins.check(CHAIN, FACTORY)).ok, true);
  assert.equal((await pins.check(CHAIN, other)).ok, false);
});

test("contracts are trusted only on an answer of yes; every other answer is a refusal with a sentence", () => {
  const parts = { factory: FACTORY };
  assert.deepEqual(pinsState({ data: { ok: true, parts }, failed: false }), {
    parts,
    refusal: null,
    canRetry: false,
    checking: false,
  });
  const different = pinsState({ data: DIFFERENT, failed: false });
  assert.equal(different.parts, null);
  assert.equal(different.refusal, "different");
  assert.equal(different.canRetry, false);
  const unreadable = pinsState({ data: UNREADABLE, failed: false });
  assert.equal(unreadable.parts, null);
  assert.equal(unreadable.refusal, "unreadable");
  assert.equal(unreadable.canRetry, true);
  // a check that threw is a refusal that asking again may fix, never a yes
  const threw = pinsState({ data: undefined, failed: true });
  assert.equal(threw.parts, null);
  assert.equal(threw.refusal, PINS_REFUSED_WORDS.unreadable);
  assert.equal(threw.canRetry, true);
  // still asking: nothing is trusted yet, and nothing is refused
  assert.deepEqual(pinsState({ data: undefined, failed: false }), {
    parts: null,
    refusal: null,
    canRetry: false,
    checking: true,
  });
});

test("the page's check is the real one, against the pinned code", async () => {
  const { pinChecker } = await import("./pin-checker.ts");
  const { checkPinnedCode } = await import("@creaton/core/pq/pq-reads.ts");
  assert.equal(pinChecker, checkPinnedCode);
});
