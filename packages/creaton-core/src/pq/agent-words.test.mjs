// The agent program's sentences: each refusal has its stable word and a sentence that says what to do, and the request is
// bounded and carries no more than it should. Run with:
// node --experimental-strip-types --no-warnings --test src/pq/agent-words.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  AGENT_WORDS,
  ASK_WORDS,
  PAY_REASONS,
  REQUEST_MAX_CHARS,
  reasonOf,
  refusalSentence,
  requestText,
} from "./agent-words.ts";
import { PAY_WORDS } from "./pq-words.ts";

test("every refusal a payment can meet has a stable word, and anything else is just refused", () => {
  assert.deepEqual(Object.values(PAY_REASONS).sort(), [
    "grant-not-usable",
    "over-allowance",
    "over-payment-limit",
    "payment-expired",
    "recipient-not-allowed",
    "wallet-holds-too-little",
  ]);
  assert.equal(reasonOf("NotRecipient"), "recipient-not-allowed");
  assert.equal(reasonOf("BadSignature"), "refused");
  assert.equal(reasonOf("constructor"), "refused");
  assert.equal(reasonOf("__proto__"), "refused");
});

test("the sentences say what happened and what to do, and never name a key", () => {
  const sentences = [
    AGENT_WORDS.keyFileReadable("/k/agent.json"),
    AGENT_WORDS.chainMismatch(31337, 1),
    AGENT_WORDS.clockApart(900),
    AGENT_WORDS.onItsWay,
    AGENT_WORDS.pending(`0x${"ab".repeat(32)}`),
    AGENT_WORDS.wrongKey,
    AGENT_WORDS.gasEmpty("0x1"),
    refusalSentence("OverAllowance"),
    ASK_WORDS.noChannel,
    ASK_WORDS.tooMany(20),
    ASK_WORDS.recently(3),
  ];
  for (const s of sentences) {
    assert.match(s, /[.]$|chmod 600 \/k\/agent\.json$/, s);
    assert.equal(/quantum/i.test(s), false, "no claim about quantum safety");
    assert.equal(/\bseed\b|secret key|private key/i.test(s), false, s);
  }
  assert.match(
    AGENT_WORDS.keyFileReadable("/k/agent.json"),
    /\/k\/agent\.json.*chmod 600/,
  );
  assert.match(AGENT_WORDS.onItsWay, /^A payment is still on its way/);
});

test("a request has a fixed first line, the plain reason, the grant, and what the founder can do; and a bound", () => {
  const text = requestText({
    to: "0x70997970C51812DC3A010C7D01B50E0D17DC79C8",
    amount: 6_500_000n,
    words: PAY_WORDS.overPayment(5_000_000n),
    grantId: `0x${"AB".repeat(32)}`,
  });
  assert.deepEqual(text.split("\n"), [
    "Payment request: $6.50 to 0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
    PAY_WORDS.overPayment(5_000_000n),
    `Grant: 0x${"ab".repeat(32)}`,
    "Give a new grant from the project's Agent wallet if you agree.",
  ]);
  const long = requestText({
    to: `0x${"1".repeat(40)}`,
    amount: 1n,
    words: "x".repeat(5_000),
    grantId: `0x${"2".repeat(64)}`,
  });
  assert.equal(long.length, REQUEST_MAX_CHARS);
});
