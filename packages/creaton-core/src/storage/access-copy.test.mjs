// The words for the sales contract's errors (access-copy.ts). The walk test is the guard: an error added to the ABI
// without words fails it. Run with: node --experimental-strip-types --test src/storage/access-copy.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { encodeParameters, selectorOf } from "../launchpad/evmAbi.ts";
import { abiTypeOf, signatureOf } from "../pot/abi-codec.ts";
import {
  ACCESS_ERROR_NAMES,
  ACCESS_FALLBACK,
  ACCESS_STATE_WORDS,
  accessDay,
  accessProblem,
  accessRefusalOf,
  errorsWithoutWords,
  isUserRejection,
  walletSaidNo,
} from "./access-copy.ts";
import { ACCESS_SALES_ABI } from "./access-sales-abi.generated.ts";

const ERRORS = ACCESS_SALES_ABI.filter((item) => item.type === "error");

/** Revert data for an error, its arguments filled with a small number or an account. */
function revertData(item) {
  const inputs = item.inputs ?? [];
  const values = inputs.map((i) =>
    i.type === "address" ? `0x${"0".repeat(39)}1` : 7n,
  );
  return (
    selectorOf(signatureOf(item)) +
    encodeParameters(inputs.map(abiTypeOf), values).slice(2)
  );
}

/** A provider's refusal carrying `data`, the way a node nests it. */
const refused = (data) => ({
  code: -32603,
  message: "execution reverted",
  data: { data },
});

/** Words a person must never read: names, hex, codes. */
function assertPlain(sentence, where) {
  assert.ok(sentence.length > 20 || /^Choose 1 to 12/.test(sentence), where);
  assert.match(sentence, /[.!?]$/, where);
  assert.doesNotMatch(sentence, /0x[0-9a-f]/i, where);
  assert.doesNotMatch(sentence, /[a-z][A-Z]/, where);
  assert.doesNotMatch(
    sentence,
    /\b(revert|ERC|nsec|wei|undefined|NaN)\b/i,
    where,
  );
}

test("the ABI has errors, and every one has words (a new error cannot ship without them)", () => {
  assert.ok(ERRORS.length >= 25, `only ${ERRORS.length} errors in the ABI`);
  assert.deepEqual(
    errorsWithoutWords(ACCESS_SALES_ABI),
    [],
    "an error of the contract has no sentence in access-copy.ts",
  );
});

test("the walk is falsifiable: an ABI with one more error and no words is caught, by name", () => {
  const more = [
    ...ACCESS_SALES_ABI,
    { type: "error", name: "SomethingNew", inputs: [] },
    { type: "error", name: "AnotherNew", inputs: [] },
  ];
  assert.deepEqual(errorsWithoutWords(more), ["AnotherNew", "SomethingNew"]);
});

test("each error of the ABI is read back from its own data and says something specific, never the fallback", () => {
  for (const item of ERRORS) {
    const failure = refused(revertData(item));
    assert.equal(accessRefusalOf(failure)?.name, item.name, item.name);
    const sentence = accessProblem(failure);
    assert.notEqual(sentence, ACCESS_FALLBACK, `${item.name} fell back`);
    assertPlain(sentence, item.name);
    assert.ok(!sentence.includes(item.name), `${item.name}: names the error`);
  }
});

test("every sentence of the table is plain, with and without the screen's figures", () => {
  const context = {
    action: "renew",
    price: 10_000_000n,
    agreed: 8_000_000n,
    balance: 2_000_000n,
    cost: 4_000_000n,
    date: "12 Feb",
    because: "nothing-new",
  };
  for (const name of ACCESS_ERROR_NAMES) {
    for (const c of [
      {},
      context,
      { ...context, action: "resume", because: "free" },
    ]) {
      const failure = { message: `execution reverted: ${name}()` };
      assertPlain(
        accessProblem(failure, c),
        `${name} ${c.action ?? "no figures"} ${c.because ?? ""}`,
      );
    }
  }
});

test("the design's table of 4.4 is what a person reads", () => {
  const say = (name, c) => accessProblem({ message: `${name}()` }, c);
  assert.equal(
    say("PriceAboveMax", { price: 5_000_000n }),
    "The price changed to 5 dollars while you were looking. Nothing was taken. Look again and pay if you still want it.",
  );
  assert.equal(
    say("CutAboveMax"),
    "The shares of this sale changed. Nothing was taken. Look again.",
  );
  assert.equal(
    say("AlreadyOwned"),
    "You already have this. Nothing was taken.",
  );
  assert.equal(
    say("AlreadyOwned", { because: "free" }),
    "This post is free to open. Nothing was taken.",
  );
  assert.equal(
    say("AlreadyOwned", { because: "nothing-new" }),
    "This pass would not cover anything new yet. Nothing was taken. Try again after the next post.",
  );
  assert.equal(
    say("BalanceTooLow", { balance: 2_000_000n, cost: 4_000_000n }),
    "Your wallet has 2 dollars and this costs 4 dollars. Add dollars, then try again.",
  );
  assert.equal(
    say("AllowanceTooLow", { action: "renew", date: "5 Feb" }),
    "Your monthly payment could not be taken. Top up, then renew by 5 Feb to keep watching.",
  );
  assert.equal(
    say("PriceAboveMax", { price: 10_000_000n, agreed: 8_000_000n }),
    "The price rose to 10 dollars. You agreed to 8 dollars. Keep subscribing at the new price?",
  );
  assert.equal(
    say("TooEarly", { date: "27 Jan" }),
    "You can renew from 27 Jan. Nothing was taken.",
  );
  assert.equal(
    say("TooLate", { action: "resume" }),
    "This subscription already ended. Subscribe again to continue.",
  );
  assert.equal(say("BadMonths"), "Choose 1 to 12 months.");
  assert.equal(
    say("TooFarAhead"),
    "That would put the end more than a year ahead. Choose fewer months.",
  );
  assert.equal(
    say("NotForSale"),
    "The creator does not sell this on its own. Nothing was taken. Try a pass or a subscription, or back the project.",
  );
  assert.equal(
    say("Paused"),
    "Buying is paused for now. Nothing was taken. Try again later.",
  );
  assert.equal(
    say("BelowPotMinimum"),
    "There is not enough to send yet (the project's pot takes at least 1 dollar). It stays safe and adds up.",
  );
  assert.equal(
    say("PotHasNoBackers"),
    "The pot has no backers, so it cannot take money yet. Choose an address instead, or wait.",
  );
  assert.equal(
    ACCESS_STATE_WORDS.pairChangeWaiting("12 Feb"),
    "This change takes effect on 12 Feb. Your co-signer can cancel it before then.",
  );
  for (const [key, value] of Object.entries(ACCESS_STATE_WORDS)) {
    assertPlain(typeof value === "function" ? value("12 Feb") : value, key);
  }
});

test("the dollar's own refusals read as the same words as the contract's pre-checks", () => {
  const balance = {
    type: "error",
    name: "ERC20InsufficientBalance",
    inputs: [{ type: "address" }, { type: "uint256" }, { type: "uint256" }],
  };
  const allowance = { ...balance, name: "ERC20InsufficientAllowance" };
  assert.equal(
    accessProblem(refused(revertData(balance))),
    accessProblem({ message: "BalanceTooLow()" }),
  );
  assert.equal(
    accessProblem(refused(revertData(allowance))),
    accessProblem({ message: "AllowanceTooLow()" }),
  );
});

test("the wallet's no is its own sentence, whichever way the wallet says it", () => {
  const said = ACCESS_STATE_WORDS.cancelled;
  assert.equal(accessProblem({ code: 4001, message: "User denied" }), said);
  assert.equal(accessProblem({ code: "ACTION_REJECTED" }), said);
  assert.equal(
    accessProblem(new Error("You rejected the request in your wallet.")),
    said,
  );
  assert.equal(
    walletSaidNo({ cause: { code: 4001 } }),
    false,
    "only the top error's code counts",
  );
  assert.ok(isUserRejection("You rejected the request in your wallet."));
  // A refusal wins over nothing, and the no wins over a refusal that happens to be named in the same failure.
  assert.equal(accessProblem({ code: 4001, message: "PriceAboveMax()" }), said);
});

test("a failure nobody knows says what to do, not what went wrong inside", () => {
  for (const failure of [
    new Error("socket hang up"),
    "boom",
    null,
    undefined,
    { message: "execution reverted" },
    { message: "execution reverted: 0x4e487b710000" },
    { data: "0xdeadbeef" },
  ]) {
    assert.equal(accessProblem(failure), ACCESS_FALLBACK);
  }
  assertPlain(ACCESS_FALLBACK, "fallback");
});

test("a name inside another word is not a refusal", () => {
  // "NotYetAnything" must not read as NotYet, nor "NoSinkhole" as NoSink.
  assert.equal(accessRefusalOf({ message: "NotYetAnything()" }), null);
  assert.equal(accessRefusalOf({ message: "NoSinkhole" }), null);
});

test("dates are written for people", () => {
  assert.match(accessDay(1_765_000_000), /^\d{1,2} [A-Z][a-z]{2}$/);
});

test("the contract's error list in the source and in the ABI agree (when the source is there)", (t) => {
  let source;
  try {
    source = readFileSync(
      new URL(
        "../../../../contracts/seal/src/AccessSales.sol",
        import.meta.url,
      ),
      "utf8",
    );
  } catch {
    t.skip(
      "SKIPPED: contracts/seal/src/AccessSales.sol is not here. Nothing was compared.",
    );
    return;
  }
  const declared = [...source.matchAll(/^\s*error (\w+)\(/gm)].map((m) => m[1]);
  assert.ok(declared.length >= 25);
  // Every error the source declares has words, even when the ABI file has not been regenerated yet.
  assert.deepEqual(
    declared.filter((name) => !ACCESS_ERROR_NAMES.includes(name)),
    [],
    "an error declared in AccessSales.sol has no words in access-copy.ts",
  );
});
