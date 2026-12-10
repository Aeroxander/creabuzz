// The card's own sentences. Run with:
// node --experimental-strip-types --test src/features/pq/lib/pq-card-words.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { PQ_NOTICE, PQ_PROMISE } from "@creaton/core/pq/pq-words.ts";

import * as words from "./pq-card-words.ts";

/** Every sentence in a group of words, calling the ones that take a value with a sample. */
function sentences(value, out = []) {
  if (typeof value === "string") out.push(value);
  else if (typeof value === "function")
    sentences(value("sample", "sample"), out);
  else if (value && typeof value === "object")
    for (const inner of Object.values(value)) sentences(inner, out);
  return out;
}

const mainCopy = Object.entries(words)
  .filter(([name]) => name !== "TECH_WORDS")
  .flatMap(([, value]) => sentences(value));

test("the card says first that it is a test and not audited", () => {
  assert.equal(
    words.TEST_ONLY_WORDS,
    "Test only. The agent wallet is not audited and works only on test networks with play money.",
  );
  assert.match(PQ_NOTICE + PQ_PROMISE, /./);
});

test("main copy uses plain words: no protocol names, no hashes, no gas, no 'relay'", () => {
  assert.ok(mainCopy.length > 40);
  const banned =
    /\b(ML-DSA|FIPS|keccak|hash|gas|wei|nsec|relay|calldata|CREATE2|epoch|nonce|bytecode|selector|ABI)\b/i;
  for (const text of mainCopy) assert.doesNotMatch(text, banned, text);
});

test("nothing claims that Creaton as a whole is quantum-safe", () => {
  for (const text of [...mainCopy, ...sentences(words.TECH_WORDS)])
    assert.doesNotMatch(
      text,
      /quantum[- ]?(safe|proof|secure|resistant)/i,
      text,
    );
});

test("the technical details are named once and hold the key fingerprints", () => {
  assert.equal(words.TECH_WORDS.summary, "Technical details");
  assert.match(
    words.TECH_WORDS.fingerprints("aa", "bb"),
    /Owner: aa\. Recovery: bb\./,
  );
});

test("every error says what to do next", () => {
  for (const text of [
    words.PREPARE_WORDS.failed,
    words.PREPARE_WORDS.recordExists,
    words.PREPARE_WORDS.grantNameTaken("agent-1"),
    words.CREATE_WORDS.makeFailed,
    words.GRANT_FORM.fileFailed,
    words.RECOVERY_WORDS_CARD.fileFailed,
    words.LIST_WORDS.failed,
    words.NOT_READY_WORDS.readFailed,
  ])
    assert.match(
      text,
      /(try again|reload|choose|pick|paste|start again|use)/i,
      text,
    );
});

test("a failed read of the list says so and never says there is nothing", () => {
  assert.match(words.LIST_WORDS.failed, /could not be read/);
  assert.match(words.LIST_WORDS.failed, /does not mean there are none/);
  assert.notEqual(words.LIST_WORDS.failed, words.LIST_WORDS.noPayments);
});

test("taking money out says it cannot go back into the allowance", () => {
  assert.match(
    words.TAKE_WORDS.outDone,
    /does not go back into the project's allowance/,
  );
});

test("each recovery dialog is described by its own step, and only the start says 'Starting'", () => {
  const w = words.RECOVERY_WORDS_CARD;
  assert.equal(
    new Set([w.startDescription, w.cancelDescription, w.finishDescription])
      .size,
    3,
  );
  assert.match(w.startDescription, /^Starting/);
  assert.match(w.cancelDescription, /Cancelling/);
  assert.match(w.finishDescription, /Finishing/);
  assert.doesNotMatch(w.cancelDescription + w.finishDescription, /Starting/);
});

test("the sentences about saving the recovery file and a step that stopped are plain and say what to do", () => {
  assert.match(words.SAVE_GATE_WORDS.pressFirst, /Save first/);
  assert.match(words.SAVE_GATE_WORDS.failed, /Try again/);
});

test("the Create dialog says only the public parts of the keys go to the network, as the page says the keys are never sent", () => {
  const intro = words.CREATE_WORDS.intro;
  const body = words.CREATE_WORDS.dialogBody;
  assert.match(intro, /never sent anywhere/);
  assert.match(body, /public part of your key and of the recovery key/);
  assert.match(body, /secret parts stay in this browser and in your file/);
  assert.doesNotMatch(body, /saves your key/);
});
