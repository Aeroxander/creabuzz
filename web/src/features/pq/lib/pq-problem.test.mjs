import assert from "node:assert/strict";
import test from "node:test";

import { potFallback, potProblem } from "@creaton/core/pot/words/pot-copy.ts";
import { USER_REJECTED_MESSAGE } from "@creaton/core/launchpad/wallet-errors.ts";
import { WalletStepError } from "@creaton/core/pot/send/wallet-types.ts";
import {
  REFUSAL_NAMES,
  refusalWordsFor,
  STEP_STOPPED_WORDS,
} from "@creaton/core/pq/pq-words.ts";

import { pqProblem } from "./pq-problem.ts";

const reverted = (name) => new Error(`execution reverted: ${name}()`);

test("a refusal of the agent wallet's contracts is said in the wallet's own sentence, never the pot's", () => {
  for (const name of [
    "BadGrant",
    "GrantExists",
    "KeyNotRegistered",
    "BadSignature",
    "TransferFailed",
  ]) {
    assert.ok(REFUSAL_NAMES.includes(name), name);
    const said = pqProblem(reverted(name));
    assert.equal(said, refusalWordsFor(name), name);
    assert.doesNotMatch(said, /Team Share|Shares/, name);
  }
  // the pot would have said something else for the same names
  assert.notEqual(
    pqProblem(reverted("BadGrant")),
    potProblem(reverted("BadGrant"), "grant"),
  );
  assert.notEqual(
    pqProblem(reverted("TransferFailed")),
    potProblem(reverted("TransferFailed"), "pair"),
  );
});

test("a stop with no sentence of its own is about the agent wallet step and does not say nothing changed", () => {
  const said = pqProblem(new Error("socket hang up"));
  assert.equal(said, STEP_STOPPED_WORDS);
  assert.notEqual(said, potFallback("pair"));
  assert.doesNotMatch(said, /Nothing changed/);
  assert.equal(pqProblem(null), STEP_STOPPED_WORDS);
});

test("a person who said no still gets the shared words", () => {
  const said = pqProblem(new Error(USER_REJECTED_MESSAGE));
  assert.equal(said, "You said no in your wallet. Nothing was sent.");
});

test("a wallet on another network or without coin keeps the shared sentences, not the step-stopped one", () => {
  const wrong = new WalletStepError("wrong-network", 0);
  const said = pqProblem(wrong);
  assert.notEqual(said, STEP_STOPPED_WORDS);
  assert.equal(said, potProblem(wrong, "pair"));
});

test("a refusal that belongs to the pot is the pot's words only for the step that is the pot's own", () => {
  const door = reverted("DoorShut");
  assert.equal(pqProblem(door), STEP_STOPPED_WORDS);
  assert.equal(pqProblem(door, "draw"), potProblem(door, "draw"));
  assert.notEqual(pqProblem(door, "draw"), STEP_STOPPED_WORDS);
});
