// planGrant: what a founder may grant, from what they typed. Every refusal has a case, the ceiling is never exceeded by
// any grant it accepts (a property test over random inputs), and the limits sit exactly where they are said to.
// Run with: node --experimental-strip-types --test src/pq/grant-rules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { authorize } from "./authorization.ts";
import { grantCeiling } from "./funding.ts";
import {
  endOfDay,
  MAX_GRANT_DAYS,
  parseAgentKey,
  parseRecipients,
  planGrant,
} from "./grant-rules.ts";
import { GRANT_WORDS, grantSummaryWords } from "./pq-words.ts";
import {
  ACCOUNT,
  AGENT,
  AGENT2,
  DOLLAR,
  GRANT_ID,
  keyHash,
  OWNER,
  PAYEE,
  PAYEE2,
  publicKeyHex,
  RECOVERY,
  WHERE,
} from "./pq-testing.mjs";

const D = 1_000_000n;
const DAY = 86_400;
// 2027-01-15 01:00 UTC
const START = Date.UTC(2027, 0, 15) / 1000;
const NOW = START + 3_600;
const ADDRESSES = Array.from(
  { length: 20 },
  (_, i) => `0x${(i + 1).toString(16).padStart(40, "a")}`,
);

const form = (over = {}) => ({
  recipients: `${PAYEE}\n${PAYEE2}`,
  perPayment: "5",
  total: "20",
  endDay: "2027-02-01",
  agentKey: publicKeyHex(AGENT),
  ...over,
});
const input = (over = {}, formOver = {}) => ({
  form: form(formOver),
  grantId: GRANT_ID,
  dollar: DOLLAR,
  account: ACCOUNT,
  ownerKeyHash: keyHash(OWNER),
  recoveryKeyHash: keyHash(RECOVERY),
  held: 30n * D,
  freeToday: 0n,
  committed: 0n,
  now: NOW,
  ...over,
});
const plan = (over, formOver) => planGrant(input(over, formOver));
const fields = (p) => p.problems.map((x) => x.field);
const words = (p) => p.problems.map((x) => x.words);

test("a good form makes the grant to sign, and says it in one line", () => {
  const p = plan();
  assert.equal(p.ok, true, JSON.stringify(p.problems));
  assert.deepEqual(p.problems, []);
  assert.deepEqual(p.params, {
    grantId: GRANT_ID,
    operatorKeyHash: keyHash(AGENT),
    token: DOLLAR,
    recipients: [PAYEE, PAYEE2],
    maxPerPayment: 5n * D,
    totalAllowance: 20n * D,
    validAfter: NOW,
    validUntil: endOfDay("2027-02-01"),
  });
  assert.equal(
    p.summary,
    "Up to $20 in all, at most $5 each time, only to these 2 addresses, until the end of 1 Feb 2027.",
  );
  assert.equal(p.agentKeyHash, keyHash(AGENT));
  assert.equal(p.short, 0n);
  assert.equal(p.shortWords, null);
  // what it gives is what the contract and the signer accept
  const auth = authorize(OWNER, WHERE, "grant", 0, {
    ...p.params,
    deadline: NOW + 600,
  });
  assert.equal(auth.kind, "grant");
});

test("the summary names one address in the singular and amounts to the cent", () => {
  assert.equal(
    grantSummaryWords({
      total: 2_500_500_000n,
      perPayment: 500_000n,
      recipients: 1,
      until: endOfDay("2027-02-01"),
    }),
    "Up to $2,500.50 in all, at most $0.50 each time, only to this 1 address, until the end of 1 Feb 2027.",
  );
});

test("a grant bigger than the wallet holds says how much still has to be moved in", () => {
  const p = plan({ held: 12n * D, freeToday: 100n * D });
  assert.equal(p.ok, true);
  assert.equal(p.short, 8n * D);
  assert.match(p.shortWords, /\$8 less/);
});

test("the form's problems, each in plain words", () => {
  const cases = [
    [
      "no recipients",
      { recipients: "" },
      "recipients",
      GRANT_WORDS.recipientsEmpty,
    ],
    [
      "not an address",
      { recipients: `${PAYEE}, 0x1234` },
      "recipients",
      GRANT_WORDS.recipientFormat("0x1234"),
    ],
    [
      "a repeated address",
      { recipients: `${PAYEE}\n${PAYEE.toUpperCase().replace("0X", "0x")}` },
      "recipients",
      GRANT_WORDS.recipientRepeated,
    ],
    [
      "the wallet itself",
      { recipients: `${PAYEE}, ${ACCOUNT}` },
      "recipients",
      GRANT_WORDS.recipientIsWallet,
    ],
    [
      "the zero address",
      { recipients: `0x${"0".repeat(40)}` },
      "recipients",
      GRANT_WORDS.recipientZero,
    ],
    [
      "no per-payment",
      { perPayment: "" },
      "perPayment",
      GRANT_WORDS.perPaymentEmpty,
    ],
    [
      "a per-payment of zero",
      { perPayment: "0" },
      "perPayment",
      GRANT_WORDS.perPaymentZero,
    ],
    [
      "a per-payment that is not dollars",
      { perPayment: "five" },
      "perPayment",
      GRANT_WORDS.perPaymentFormat,
    ],
    ["no total", { total: "" }, "total", GRANT_WORDS.totalEmpty],
    ["a total of zero", { total: "0.00" }, "total", GRANT_WORDS.totalZero],
    [
      "a total that is not dollars",
      { total: "1,5" },
      "total",
      GRANT_WORDS.totalFormat,
    ],
    [
      "per-payment above total",
      { perPayment: "21" },
      "perPayment",
      GRANT_WORDS.perPaymentOverTotal,
    ],
    ["no end day", { endDay: "" }, "endDay", GRANT_WORDS.endEmpty],
    [
      "an end day that is not one",
      { endDay: "2027-02-30" },
      "endDay",
      GRANT_WORDS.endFormat,
    ],
    [
      "an end day written another way",
      { endDay: "1 Feb 2027" },
      "endDay",
      GRANT_WORDS.endFormat,
    ],
    [
      "an end day that has passed",
      { endDay: "2027-01-14" },
      "endDay",
      GRANT_WORDS.endPast,
    ],
    ["no agent key", { agentKey: "" }, "agentKey", GRANT_WORDS.agentKeyEmpty],
    [
      "a short agent key",
      { agentKey: "0x1234" },
      "agentKey",
      GRANT_WORDS.agentKeyFormat,
    ],
    [
      "an agent key that is not hex",
      { agentKey: `0x${"zz".repeat(1952)}` },
      "agentKey",
      GRANT_WORDS.agentKeyFormat,
    ],
    [
      "your own key as the agent's",
      { agentKey: publicKeyHex(OWNER) },
      "agentKey",
      GRANT_WORDS.agentKeyIsOwner,
    ],
    [
      "the recovery key as the agent's",
      { agentKey: publicKeyHex(RECOVERY) },
      "agentKey",
      GRANT_WORDS.agentKeyIsRecovery,
    ],
  ];
  for (const [name, over, field, text] of cases) {
    const p = plan({}, over);
    assert.equal(p.ok, false, name);
    assert.equal(p.params, null, name);
    assert.equal(p.summary, null, name);
    assert.ok(
      fields(p).includes(field),
      `${name}: ${JSON.stringify(p.problems)}`,
    );
    assert.ok(words(p).includes(text), `${name}: ${JSON.stringify(words(p))}`);
  }
});

test("the wallet must exist first", () => {
  const p = plan({ account: null });
  assert.equal(p.ok, false);
  assert.deepEqual(fields(p), ["wallet"]);
});

test("at most 16 addresses", () => {
  const sixteen = plan({}, { recipients: ADDRESSES.slice(0, 16).join(",") });
  assert.equal(sixteen.ok, true, JSON.stringify(sixteen.problems));
  assert.equal(sixteen.params.recipients.length, 16);
  const seventeen = plan({}, { recipients: ADDRESSES.slice(0, 17).join(",") });
  assert.equal(seventeen.ok, false);
  assert.deepEqual(words(seventeen), [GRANT_WORDS.tooManyRecipients(16)]);
});

test("a grant runs for at most 90 days on a play network", () => {
  assert.equal(MAX_GRANT_DAYS, 90);
  const day = (n) =>
    new Date((START + n * DAY) * 1000).toISOString().slice(0, 10);
  // the end of day 89 is a second before 90 days after the start of day 0, which is before NOW + 90 days: allowed
  assert.equal(plan({}, { endDay: day(89) }).ok, true);
  const far = plan({}, { endDay: day(90) });
  assert.equal(far.ok, false);
  assert.deepEqual(words(far), [GRANT_WORDS.endTooFar(90)]);
  assert.equal(plan({}, { endDay: day(400) }).ok, false);
  // the same day, at its last second, is the edge of "passed"
  assert.equal(plan({}, { endDay: day(0) }).ok, true);
  assert.equal(plan({ now: START + DAY - 2 }, { endDay: day(0) }).ok, true);
  assert.equal(plan({ now: START + DAY - 1 }, { endDay: day(0) }).ok, false);
});

test("the ceiling: nothing above what is held plus what is free, less what the other grants may spend", () => {
  // held 30, free 10, committed 15: at most 25
  const at = (total, over = {}) =>
    plan(
      { held: 30n * D, freeToday: 10n * D, committed: 15n * D, ...over },
      { total, perPayment: "1" },
    );
  assert.equal(at("25").ok, true);
  assert.equal(at("25").ceiling, 25n * D);
  const over = at("25.01");
  assert.equal(over.ok, false);
  assert.deepEqual(words(over), [GRANT_WORDS.overCeiling(25n * D)]);
  // the free allowance counts
  assert.equal(at("40", { committed: 0n }).ok, true);
  assert.equal(at("40.01", { committed: 0n }).ok, false);
  assert.equal(at("1", { held: 0n, freeToday: 0n, committed: 0n }).ok, false);
  assert.match(
    at("1", { held: 0n, freeToday: 0n, committed: 0n }).problems[0].words,
    /nothing to give/,
  );
});

test("no grant it accepts is ever above the ceiling (random inputs)", () => {
  let seed = 7;
  const rand = (n) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
  const dollars = (max) => `${rand(max)}.${String(rand(100)).padStart(2, "0")}`;
  let accepted = 0;
  let refused = 0;
  for (let i = 0; i < 1500; i += 1) {
    const held = BigInt(rand(200)) * D + BigInt(rand(1000)) * 1000n;
    const freeToday = BigInt(rand(200)) * D;
    const committed = BigInt(rand(300)) * D;
    const total = dollars(400);
    const p = plan(
      { held, freeToday, committed },
      { total, perPayment: dollars(50) },
    );
    const ceiling = grantCeiling({ held, freeToday, committed });
    assert.equal(p.ceiling, ceiling);
    if (p.ok) {
      accepted += 1;
      assert.ok(
        p.params.totalAllowance <= held + freeToday - committed,
        `${total} above ${held}+${freeToday}-${committed}`,
      );
      assert.ok(p.params.totalAllowance <= ceiling);
    } else refused += 1;
    // and when the total reads and fits the ceiling, nothing but the other fields can refuse it
    if (
      !p.ok &&
      !fields(p).includes("total") &&
      !fields(p).includes("perPayment")
    )
      assert.fail(JSON.stringify(p.problems));
  }
  assert.ok(
    accepted > 100 && refused > 100,
    `${accepted} accepted, ${refused} refused`,
  );
});

// --- reading what is typed --------------------------------------------------------------------------------------

test("recipients are read from lines, commas and spaces, in order", () => {
  const a = PAYEE.toUpperCase().replace("0X", "0x");
  assert.deepEqual(
    parseRecipients(`${a}\n${PAYEE2}, ${ADDRESSES[0]};${ADDRESSES[1]}  \n\n`),
    {
      addresses: [PAYEE, PAYEE2, ADDRESSES[0], ADDRESSES[1]],
      bad: [],
    },
  );
  assert.deepEqual(parseRecipients(`${PAYEE},oops, 0x12`), {
    addresses: [PAYEE],
    bad: ["oops", "0x12"],
  });
  assert.deepEqual(parseRecipients(" \n , "), { addresses: [], bad: [] });
});

test("the agent's key may be pasted bare, with line breaks, or as the file the agent saved", () => {
  const key = publicKeyHex(AGENT);
  const hash = keyHash(AGENT);
  const wrapped = key.slice(2).replace(/(.{64})/g, "$1\n");
  for (const text of [
    key,
    key.slice(2),
    wrapped,
    `  ${key}\n`,
    JSON.stringify({ publicKey: key, keyHash: hash }),
  ]) {
    const read = parseAgentKey(text);
    assert.equal(read.ok, true);
    assert.equal(read.keyHash, hash);
    assert.equal(read.publicKey.length, 1952);
  }
  for (const text of [
    "",
    "{",
    "{}",
    '{"publicKey": 5}',
    key.slice(0, -2),
    `${key}00`,
    `${key.slice(0, -2)}zz`,
  ])
    assert.equal(parseAgentKey(text).ok, false, text.slice(0, 20));
  assert.notEqual(parseAgentKey(publicKeyHex(AGENT2)).keyHash, hash);
});

test("an end day is the last second of a real day in UTC", () => {
  assert.equal(endOfDay("2027-02-01"), Date.UTC(2027, 1, 1) / 1000 + 86_399);
  assert.equal(endOfDay("2028-02-29") - endOfDay("2028-02-28"), DAY);
  for (const bad of [
    "",
    "2027-13-01",
    "2027-02-29",
    "2027-00-10",
    "27-02-01",
    "2027-2-1",
    "tomorrow",
    "2027-02-01T10:00",
  ])
    assert.equal(endOfDay(bad), null, bad);
});
