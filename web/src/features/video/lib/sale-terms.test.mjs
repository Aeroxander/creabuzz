// What a video put up for sale needs decided before a file is chosen: who may, the project's key, the price and the flags.
// Run with: node --experimental-strip-types --test src/features/video/lib/sale-terms.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { notAllowedWords, SALE_COPY } from "./sale-copy.ts";
import { PUBLIC_CHOICE, withBackersFree, withPrice } from "./private-choice.ts";
import {
  planKeyOf,
  saleChoiceOf,
  saleRoleProblem,
  saleTermsOf,
} from "./sale-terms.ts";

const PLAN = "ab".repeat(32);

test("only the one person who runs a project alone may put a video up for sale; the two people of a Pair, and anyone else, are told why", () => {
  assert.equal(saleRoleProblem("alone"), null);
  assert.equal(saleRoleProblem("signer"), SALE_COPY.pairRuns);
  assert.equal(saleRoleProblem("none"), SALE_COPY.notAllowed);
  assert.notEqual(SALE_COPY.pairRuns, SALE_COPY.notAllowed);
  assert.match(SALE_COPY.pairRuns, /Two people run this project/);
});

test("GUARD: someone who is not the runner is told which wallet is connected and to connect the one that runs the project, not only to ask someone else", () => {
  const wallet = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
  const said = saleRoleProblem("none", wallet);
  assert.equal(said, notAllowedWords(wallet));
  assert.match(said, /0x3c44…93bc/, "the connected wallet, in its short form");
  assert.match(said, /Connect the wallet that runs it/);
  assert.match(said, /ask the person who does/);
  assert.doesNotMatch(
    said,
    /^Only the person who runs/,
    "not the old, wrong recovery",
  );
  // With no wallet connected the sentence still says both things.
  assert.match(SALE_COPY.notAllowed, /Connect the wallet that runs it/);
  assert.match(SALE_COPY.notAllowed, /ask the person who does/);
  assert.equal(saleRoleProblem("none"), SALE_COPY.notAllowed);
});

test("a project's key is 64 hex characters, with or without 0x and in any case; anything else is no project", () => {
  assert.equal(planKeyOf(PLAN), PLAN);
  assert.equal(planKeyOf(`0x${PLAN.toUpperCase()}`), PLAN);
  for (const bad of ["", "0x", "ab", `${PLAN}0`, `zz${PLAN.slice(2)}`])
    assert.equal(planKeyOf(bad), null, JSON.stringify(bad));
});

test("a price and the backers switch become the terms: the price in the dollar's smallest unit and the flags byte", () => {
  const plain = saleTermsOf({ price: "4", backersFree: false }, PLAN);
  assert.deepEqual(plain, {
    ok: true,
    terms: { plan: PLAN, price: 4_000_000n, flags: 0 },
  });
  const free = saleTermsOf({ price: " 4.50 ", backersFree: true }, `0x${PLAN}`);
  assert.deepEqual(free, {
    ok: true,
    terms: { plan: PLAN, price: 4_500_000n, flags: 2 },
  });
});

test("GUARD: a price the shop would refuse is a sentence here, so the wallet is never asked: below the lowest, above the highest, not a number, empty", () => {
  for (const price of [
    "0.05",
    "0",
    "-3",
    "abc",
    "1e3",
    "4.0000001",
    "1000000.01",
  ]) {
    const out = saleTermsOf({ price, backersFree: false }, PLAN);
    assert.equal(out.ok, false, price);
    assert.ok(out.problem.length > 10, price);
  }
  assert.deepEqual(saleTermsOf({ price: "", backersFree: false }, PLAN), {
    ok: false,
    problem: SALE_COPY.needsPrice,
  });
  assert.deepEqual(saleTermsOf({ price: "4", backersFree: false }, "nope"), {
    ok: false,
    problem: SALE_COPY.unread,
  });
  // The lowest and the highest the shop takes are taken.
  assert.equal(
    saleTermsOf({ price: "0.10", backersFree: false }, PLAN).ok,
    true,
  );
  assert.equal(
    saleTermsOf({ price: "1000000", backersFree: false }, PLAN).ok,
    true,
  );
});

test("what a picked file starts: today's way without a price, a sale with a good price and a set-up project, and nothing at all while a price is typed and the sale cannot start", () => {
  const priv = { ...PUBLIC_CHOICE, on: true };
  // No price, or not private: nothing about a sale, whatever the page knows.
  assert.deepEqual(saleChoiceOf(priv, null), { kind: "none" });
  assert.deepEqual(saleChoiceOf(priv, PLAN), { kind: "none" });
  assert.deepEqual(saleChoiceOf(withPrice(PUBLIC_CHOICE, "4"), PLAN), {
    kind: "none",
  });
  // A price, and a project that is set up: a sale.
  assert.deepEqual(
    saleChoiceOf(withBackersFree(withPrice(priv, "4"), true), PLAN),
    {
      kind: "sale",
      terms: { plan: PLAN, price: 4_000_000n, flags: 2 },
    },
  );
  // A price, and no sale set up (no project, a Pair, no wallet): blocked, so no file starts and no sealing is made.
  assert.deepEqual(saleChoiceOf(withPrice(priv, "4"), null), {
    kind: "blocked",
  });
  // A price the shop would refuse: blocked too.
  for (const price of ["0.01", "abc", "9999999"])
    assert.deepEqual(
      saleChoiceOf(withPrice(priv, price), PLAN),
      { kind: "blocked" },
      price,
    );
});
