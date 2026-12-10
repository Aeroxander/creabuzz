// payRefusal says what the account would refuse a payment for, in the account's own order. It is checked against a table
// (one case per refusal), against the order itself (each pair of neighbouring checks swapped would give a different answer
// on a case that trips both), and against GRIFT's own statement of the rules, reference/model.js, over a few thousand
// generated cases. Run with: node --experimental-strip-types --test src/pq/pay-rules.test.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { grantStatus, payableNow, payRefusal } from "./pay-rules.ts";
import { GRANT_STATUS_WORDS, PAY_WORDS } from "./pq-words.ts";
import * as model from "./reference/model.js";

const A = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const B = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const C = "0x90f79bf6eb2c4f870365e785982e1f101e93b906";
const NOW = 1_800_000_000;
const BIG = 10n ** 30n;

const grant = (over = {}) => ({
  recipients: [A, B],
  maxPerPayment: 5_000_000n,
  totalAllowance: 20_000_000n,
  spent: 0n,
  epoch: 0,
  revoked: false,
  validAfter: NOW - 100,
  validUntil: NOW + 100,
  accountEpoch: 0,
  ...over,
});
const ask = (over = {}) => ({ to: A, amount: 1_000_000n, ...over });
const check = (g, p, over = {}) =>
  payRefusal(
    g,
    p,
    over.now ?? NOW,
    over.balance ?? BIG,
    over.deadline ?? NOW + 60,
  );

test("a payment inside the grant is not refused", () => {
  assert.equal(check(grant(), ask()), null);
  assert.equal(check(grant(), ask({ amount: 5_000_000n })), null);
  assert.equal(
    check(grant({ spent: 15_000_000n }), ask({ amount: 5_000_000n })),
    null,
  );
  // the window's two ends are inside it, and so is the deadline's last second
  assert.equal(check(grant({ validAfter: NOW }), ask()), null);
  assert.equal(check(grant({ validUntil: NOW }), ask()), null);
  assert.equal(check(grant(), ask(), { deadline: NOW }), null);
  // the recipient is matched whatever its case
  assert.equal(
    check(grant(), ask({ to: A.toUpperCase().replace("0X", "0x") })),
    null,
  );
});

const TABLE = [
  ["no such grant", null, ask(), {}, "GrantNotLive", PAY_WORDS.notFound],
  [
    "taken back",
    grant({ revoked: true }),
    ask(),
    {},
    "GrantNotLive",
    PAY_WORDS.revoked,
  ],
  [
    "another epoch",
    grant({ accountEpoch: 1 }),
    ask(),
    {},
    "GrantNotLive",
    PAY_WORDS.otherEpoch,
  ],
  [
    "not started",
    grant({ validAfter: NOW + 1 }),
    ask(),
    {},
    "GrantNotLive",
    PAY_WORDS.notStarted(NOW + 1),
  ],
  [
    "ended",
    grant({ validUntil: NOW - 1 }),
    ask(),
    {},
    "GrantNotLive",
    PAY_WORDS.ended(NOW - 1),
  ],
  [
    "too late",
    grant(),
    ask(),
    { deadline: NOW - 1 },
    "Expired",
    PAY_WORDS.expired,
  ],
  [
    "not a recipient",
    grant(),
    ask({ to: C }),
    {},
    "NotRecipient",
    PAY_WORDS.notRecipient,
  ],
  [
    "zero",
    grant(),
    ask({ amount: 0n }),
    {},
    "OverPaymentLimit",
    PAY_WORDS.zero,
  ],
  [
    "over one payment",
    grant(),
    ask({ amount: 5_000_001n }),
    {},
    "OverPaymentLimit",
    PAY_WORDS.overPayment(5_000_000n),
  ],
  [
    "over what is left",
    grant({ spent: 18_000_000n }),
    ask({ amount: 3_000_000n }),
    {},
    "OverAllowance",
    PAY_WORDS.overAllowance(2_000_000n),
  ],
  [
    "wallet holds less",
    grant(),
    ask({ amount: 2_000_000n }),
    { balance: 1_999_999n },
    "TransferFailed",
    PAY_WORDS.walletHolds(1_999_999n),
  ],
];
for (const [name, g, p, over, code, words] of TABLE)
  test(`refused: ${name}`, () => {
    const refusal = check(g, p, over);
    assert.equal(refusal?.code, code);
    assert.equal(refusal?.words, words);
    // every refusal says what to do next
    assert.match(refusal.words, /Ask the founder|Pay |Try/);
  });

test("the order is the account's: each check comes before the one after it", () => {
  const every = grant({
    revoked: true,
    accountEpoch: 1,
    validAfter: NOW + 5,
    validUntil: NOW - 5,
    spent: 19_999_999n,
  });
  // all of these are wrong at once: the first named is the one given, one by one
  const worse = { to: C, amount: 0n };
  assert.equal(
    check(every, worse, { deadline: NOW - 1, balance: 0n }).words,
    PAY_WORDS.revoked,
  );
  let g = { ...every, revoked: false };
  assert.equal(
    check(g, worse, { deadline: NOW - 1, balance: 0n }).words,
    PAY_WORDS.otherEpoch,
  );
  g = { ...g, accountEpoch: 0 };
  assert.equal(
    check(g, worse, { deadline: NOW - 1, balance: 0n }).words,
    PAY_WORDS.notStarted(NOW + 5),
  );
  g = { ...g, validAfter: NOW - 5 };
  assert.equal(
    check(g, worse, { deadline: NOW - 1, balance: 0n }).words,
    PAY_WORDS.ended(NOW - 5),
  );
  g = { ...g, validUntil: NOW + 5 };
  assert.equal(
    check(g, worse, { deadline: NOW - 1, balance: 0n }).code,
    "Expired",
  );
  assert.equal(check(g, worse, { balance: 0n }).code, "NotRecipient");
  assert.equal(
    check(g, { to: A, amount: 0n }, { balance: 0n }).code,
    "OverPaymentLimit",
  );
  assert.equal(
    check(g, { to: A, amount: 2n }, { balance: 0n }).code,
    "OverAllowance",
  );
  assert.equal(
    check(g, { to: A, amount: 1n }, { balance: 0n }).code,
    "TransferFailed",
  );
});

// --- the same rules, stated a second time by GRIFT ------------------------------------------------------------------

test("agrees with GRIFT's model.js over generated cases", () => {
  // mulberry32: a small generator with good low bits, so the same cases come every run
  let seed = 12345;
  const rand = (n) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
  const pick = (list) => list[rand(list.length)];
  const KEY = `0x${"11".repeat(32)}`;
  const ZERO = `0x${"00".repeat(32)}`;
  let accepted = 0;
  const seen = new Set();
  const N = 6000;
  for (let i = 0; i < N; i += 1) {
    const total = BigInt(pick([0, 1, 5, 100, 1000])) * 1000n;
    const max = BigInt(pick([0, 1, 5, 100, 1000])) * 1000n;
    const spent = total === 0n ? 0n : (total * BigInt(rand(5))) / 4n;
    const g = {
      recipients: [A, B].slice(0, 1 + rand(2)),
      maxPerPayment: max,
      totalAllowance: total,
      spent: spent > total ? total : spent,
      epoch: rand(6) === 0 ? 0 : 1,
      revoked: rand(8) === 0,
      validAfter: NOW + pick([-50, -50, -1, 0, 1]),
      validUntil: NOW + pick([50, 50, 1, 0, -1]),
      accountEpoch: 1,
    };
    const p = {
      to: pick([A, B, C]),
      amount: BigInt(pick([0, 1, 4, 5, 6, 99, 100, 101, 1000, 1001])) * 1000n,
    };
    const now = NOW;
    const deadline = NOW + pick([-5, 0, 1, 60, 60]);
    // GRIFT's model of the same account
    const s = model.create({
      account: "0x1111111111111111111111111111111111111111",
      ownerKeyHash: `0x${"22".repeat(32)}`,
      recoveryKeyHash: `0x${"33".repeat(32)}`,
      recoveryDelay: 100,
      registered: [`0x${"22".repeat(32)}`, `0x${"33".repeat(32)}`],
    });
    s.epoch = 1;
    const grantId = `0x${"44".repeat(32)}`;
    s.grants.set(grantId, {
      operatorKeyHash: KEY,
      token: "0x5fbdb2315678afecb367f032d93f642f64180aa3",
      recipients: g.recipients,
      maxPerPayment: g.maxPerPayment,
      totalAllowance: g.totalAllowance,
      spent: g.spent,
      nonce: 0n,
      epoch: g.epoch,
      revoked: g.revoked,
      validAfter: g.validAfter,
      validUntil: g.validUntil,
    });
    assert.notEqual(KEY, ZERO);
    const theirs = model.apply(
      s,
      now,
      "pay",
      { grantId, to: p.to, amount: p.amount, deadline },
      KEY,
      () => true,
    );
    const mine = payRefusal(g, p, now, BIG, deadline);
    assert.equal(
      mine?.code ?? null,
      theirs,
      `case ${i}: ${JSON.stringify({ g, p, deadline }, (_k, v) => (typeof v === "bigint" ? `${v}n` : v))}`,
    );
    seen.add(theirs);
    if (theirs === null) accepted += 1;
  }
  // the cases reached every answer, not only the easy ones
  for (const name of [
    "GrantNotLive",
    "Expired",
    "NotRecipient",
    "OverPaymentLimit",
    "OverAllowance",
  ])
    assert.ok(seen.has(name), `no generated case was refused with ${name}`);
  assert.ok(accepted > 50, `only ${accepted} cases were accepted`);
});

test("the copy of GRIFT's model.js is theirs, byte for byte, after its licence header", () => {
  const text = readFileSync(
    fileURLToPath(new URL("./reference/model.js", import.meta.url)),
    "utf8",
  );
  const marker = "// ---- end of header ----\n";
  const body = text.slice(text.indexOf(marker) + marker.length);
  assert.ok(text.includes("Copyright (c) 2026 GRIFT contributors"));
  assert.ok(text.includes("MIT License"));
  assert.equal(
    createHash("sha256").update(body).digest("hex"),
    "4fe2cb51718aafe5b5f97715ebc8c90fb735cac5a72f63bf8e6f417c1336ac09",
  );
  const theirs = process.env.GRIFT_DIR || "/home/user/keycho/grift-pq-accounts";
  if (existsSync(`${theirs}/src/model.js`))
    assert.equal(body, readFileSync(`${theirs}/src/model.js`, "utf8"));
});

// --- states ---------------------------------------------------------------------------------------------------------

test("a grant's state, in the account's order", () => {
  const base = {
    epoch: 2,
    revoked: false,
    validAfter: NOW - 10,
    validUntil: NOW + 10,
    totalAllowance: 100n,
    spent: 0n,
  };
  const at = (over, now = NOW, epochNow = 2, by = null) =>
    grantStatus({ ...base, ...over }, now, epochNow, by);
  assert.equal(at({}), "live");
  assert.equal(at({ spent: 99n }), "live");
  assert.equal(at({ spent: 100n }), "used-up");
  assert.equal(at({}, NOW + 11), "ended");
  assert.equal(at({ spent: 100n }, NOW + 11), "used-up");
  assert.equal(at({}, NOW - 11), "not-started");
  assert.equal(at({ revoked: true }), "revoked");
  assert.equal(at({ revoked: true }, NOW + 11, 3), "revoked");
  assert.equal(at({}, NOW, 3), "revoked");
  assert.equal(at({}, NOW, 3, "revokeAll"), "revoked");
  assert.equal(at({}, NOW, 3, "recovery"), "ended-by-recovery");
  for (const status of [
    "live",
    "not-started",
    "ended",
    "used-up",
    "revoked",
    "ended-by-recovery",
  ])
    assert.ok(GRANT_STATUS_WORDS[status]);
});

test("what a grant could pay right now", () => {
  assert.equal(payableNow(grant(), NOW, BIG), 5_000_000n);
  assert.equal(payableNow(grant({ spent: 18_000_000n }), NOW, BIG), 2_000_000n);
  assert.equal(payableNow(grant(), NOW, 3_000_000n), 3_000_000n);
  assert.equal(payableNow(grant({ revoked: true }), NOW, BIG), 0n);
  assert.equal(payableNow(grant({ accountEpoch: 1 }), NOW, BIG), 0n);
  assert.equal(payableNow(grant(), NOW + 1000, BIG), 0n);
  assert.equal(payableNow(grant(), NOW - 1000, BIG), 0n);
});
