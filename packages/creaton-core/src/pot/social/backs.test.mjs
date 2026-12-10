// Who backs what, from signed pot records and linked wallets, and the "Most backed" order. Run with:
// node --experimental-strip-types --test src/pot/social/backs.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { parseNumbers } from "../record/numbers.ts";
import { backersOrder, backsOf, backsProject } from "./backs.ts";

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
const SHARE = 10n ** 18n;

/** Listed in the example's holders with backer Shares (checksummed, as a wallet link may write it). */
const BACKER = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
/** Listed with Team Shares only. */
const FOUNDER = EXAMPLE.founder;
/** Not listed. */
const STRANGER = "0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc";

let seq = 0;
/** A signed record read by the production parser: the example under chain key `key`, changed by `patch`. */
const record = (key, patch = () => {}) => {
  const content = structuredClone(EXAMPLE);
  content.key = key;
  patch(content);
  seq += 1;
  const numbers = parseNumbers(
    {
      id: seq.toString(16).padStart(64, "0"),
      pubkey: SERVER,
      kind: 39009,
      created_at: 1_000,
      tags: [["d", key]],
      content: JSON.stringify(content),
    },
    SERVER,
  );
  assert.ok(numbers, "the fixture record reads");
  return numbers;
};
const KEY_A = `0x${"a".repeat(64)}`;
const KEY_B = `0x${"b".repeat(64)}`;
const KEY_C = `0x${"c".repeat(64)}`;

/** A holder list of `n` backers holding `each` whole Shares, plus nothing else. */
const backers = (n, each) => (c) => {
  c.holders = Array.from({ length: n }, (_, i) => ({
    account: `0x${(i + 1).toString(16).padStart(40, "0")}`,
    shares: (BigInt(each) * SHARE).toString(),
    teamShares: "0",
  }));
  c.holderCount = n;
  c.teamHolderCount = 0;
  c.shares.backers = (BigInt(n) * BigInt(each) * SHARE).toString();
};

test("a linked wallet in a record's holders backs that project, with its Shares", () => {
  const a = record(KEY_A);
  const answer = backsOf([a], new Map([["jo", BACKER]]));
  assert.deepEqual(answer.backs, [
    { person: "jo", project: KEY_A, shares: 345744n * SHARE },
  ]);
  assert.equal(backsProject(answer, "jo", KEY_A), "yes");
});

test("a holder with no backer Shares does not back: Team Shares are not a back", () => {
  const a = record(KEY_A);
  const answer = backsOf([a], new Map([["founder", FOUNDER]]));
  assert.deepEqual(answer.backs, []);
  assert.equal(backsProject(answer, "founder", KEY_A), "no");

  const zero = record(KEY_B, (c) => {
    c.holders[0].shares = "0";
  });
  assert.deepEqual(backsOf([zero], new Map([["jo", BACKER]])).backs, []);
});

test("an unlinked person never appears, and a linked one not listed does not back a whole list", () => {
  const a = record(KEY_A);
  const answer = backsOf([a], new Map([["sam", STRANGER]]));
  assert.deepEqual(answer.backs, []);
  assert.equal(backsProject(answer, "sam", KEY_A), "no");
  // Nobody linked: the listed holders are wallets, never people.
  assert.deepEqual(backsOf([a], new Map()).backs, []);
});

test("a cut holder list is not certain, never 'does not back'", () => {
  const cut = record(KEY_A, (c) => {
    c.truncated = true;
  });
  const answer = backsOf(
    [cut],
    new Map([
      ["sam", STRANGER],
      ["jo", BACKER],
    ]),
  );
  assert.deepEqual(answer.cut, [KEY_A]);
  assert.equal(backsProject(answer, "sam", KEY_A), "unsure");
  // A listed backer still backs.
  assert.equal(backsProject(answer, "jo", KEY_A), "yes");
  // A project whose record was not read at all is not "no" either.
  assert.equal(backsProject(answer, "jo", KEY_B), "unsure");
});

test("a wallet two people claim is credited to neither", () => {
  const a = record(KEY_A);
  const answer = backsOf(
    [a],
    new Map([
      ["jo", BACKER],
      ["mallory", BACKER.toLowerCase()],
    ]),
  );
  assert.deepEqual(answer.backs, []);
});

test("a removed launch says nothing, and two records of one project count once (the newest)", () => {
  const older = record(KEY_A);
  const newer = record(KEY_A, (c) => {
    c.builtAt += 60;
    c.holders[0].shares = (7n * SHARE).toString();
  });
  const answer = backsOf(
    [older, newer, { removed: true, key: KEY_B }],
    new Map([["jo", BACKER]]),
  );
  assert.deepEqual(answer.backs, [
    { person: "jo", project: KEY_A, shares: 7n * SHARE },
  ]);
  assert.deepEqual(answer.whole, [KEY_A]);
});

test("Most backed: one big backer does not outrank many small ones", () => {
  const big = record(KEY_A, backers(1, 1_000_000));
  const many = record(KEY_B, backers(5, 1));
  const order = backersOrder([big, many]);
  assert.deepEqual(
    order.map((s) => [s.record.key, s.backers]),
    [
      [KEY_B, 5],
      [KEY_A, 1],
    ],
  );
});

test("Most backed: as many backers, more money first, then the key", () => {
  const less = record(KEY_A, backers(2, 1));
  const more = record(KEY_C, backers(2, 10));
  const same = record(KEY_B, backers(2, 1));
  const order = backersOrder([less, more, same]);
  assert.deepEqual(
    order.map((s) => s.record.key),
    [KEY_C, KEY_A, KEY_B],
  );
  // The money is what the backers' Shares take out now: 20 Shares at the example's value.
  assert.equal(order[0].money, 20n * BigInt(EXAMPLE.value.leaveValue));
});

test("Most backed: the founder's and the team's own Shares do not count", () => {
  // The example lists a Team grant member (0x15d3...) holding backer Shares: two outside backers, not three.
  const a = record(KEY_A);
  const [standing] = backersOrder([a]);
  assert.equal(standing.backers, 2);
  const outside = 345744000000000000000000n + 132419269279133836439362n;
  assert.equal(
    standing.money,
    (outside * BigInt(EXAMPLE.value.leaveValue)) / SHARE,
  );

  // A founder who backs their own project many times over does not climb above one with more outside backers.
  const selfBacked = record(KEY_B, (c) => {
    backers(2, 1)(c);
    c.holders.push({
      account: c.founder,
      shares: (1_000_000n * SHARE).toString(),
      teamShares: "0",
    });
    c.holderCount = 3;
    c.shares.backers = (2n * SHARE + 1_000_000n * SHARE).toString();
  });
  const other = record(KEY_C, backers(3, 1));
  assert.deepEqual(
    backersOrder([selfBacked, other]).map((s) => [s.record.key, s.backers]),
    [
      [KEY_C, 3],
      [KEY_B, 2],
    ],
  );
});
