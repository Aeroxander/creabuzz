// The money facts of a project row, from its signed pot record. Run with:
// node --experimental-strip-types --test src/pot/social/money-facts.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { parseNumbers } from "../record/numbers.ts";
import { moneyFacts } from "./money-facts.ts";

// The one example record the server and the phone app test against.
const EXAMPLE = JSON.parse(
  readFileSync(
    new URL(
      "../../../../../docs/next-version/record-v2-example.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const SERVER = "e2".repeat(32);
const NOW = EXAMPLE.builtAt + 60;
const DAY = 24 * 60 * 60;

/** The example, read by the production parser after `patch`. */
const record = (patch = () => {}) => {
  const content = structuredClone(EXAMPLE);
  patch(content);
  return parseNumbers(
    {
      id: "0".repeat(64),
      pubkey: SERVER,
      kind: 39009,
      created_at: 1_000,
      tags: [["d", content.key]],
      content: JSON.stringify(content),
    },
    SERVER,
  );
};

test("three facts from the example record", () => {
  assert.deepEqual(moneyFacts(record(), NOW), {
    inProject: 6_382_995_720n,
    // Three accounts hold backer Shares; one of them holds a Team grant, so two back it from outside.
    backers: 2,
    oneShareGives: 10_121n,
  });
});

test("a stale record gives no figure at all", () => {
  assert.deepEqual(moneyFacts(record(), EXAMPLE.builtAt + DAY + 1), {
    inProject: null,
    backers: null,
    oneShareGives: null,
  });
  // A day old exactly is still shown (as of its time).
  assert.notEqual(moneyFacts(record(), EXAMPLE.builtAt + DAY).inProject, null);
  // A record from far ahead of this clock cannot be told from a wrong one.
  assert.equal(moneyFacts(record(), EXAMPLE.builtAt - DAY).backers, null);
});

test("no record or a removed launch gives no figure", () => {
  for (const r of [null, undefined, { removed: true, key: EXAMPLE.key }])
    assert.deepEqual(moneyFacts(r, NOW), {
      inProject: null,
      backers: null,
      oneShareGives: null,
    });
});

test("before anyone holds a Share, what one Share gives is not said", () => {
  const empty = record((c) => {
    c.holders = [];
    c.holderCount = 0;
    c.teamHolderCount = 0;
    c.shares.backers = "0";
    c.value.leaveValue = "0";
    c.team.inHands = "0";
  });
  assert.ok(empty, "the empty record reads");
  const facts = moneyFacts(empty, NOW);
  assert.equal(facts.oneShareGives, null);
  assert.equal(facts.backers, 0);
});
