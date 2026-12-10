// Run with: node --experimental-strip-types --test src/pq/protocol.test.mjs
// Vectors from GRIFT's test/crypto.test.mjs (MIT, Copyright (c) 2026 GRIFT contributors).
import assert from "node:assert/strict";
import test from "node:test";
import { hex, keccak } from "./hex.ts";
import * as P from "./protocol.ts";

const WHERE = {
  chainId: 46630,
  account: "0x1111111111111111111111111111111111111111",
  epoch: 3,
};
const PAY = {
  grantId: `0x${"22".repeat(32)}`,
  token: "0x3333333333333333333333333333333333333333",
  to: "0x4444444444444444444444444444444444444444",
  amount: 1500000n,
  deadline: 1800000000,
};
const GRANT = {
  grantId: `0x${"22".repeat(32)}`,
  operatorKeyHash: `0x${"55".repeat(32)}`,
  token: "0x3333333333333333333333333333333333333333",
  recipients: [
    "0x4444444444444444444444444444444444444444",
    "0x6666666666666666666666666666666666666666",
  ],
  maxPerPayment: 5000000n,
  totalAllowance: 50000000n,
  validAfter: 1700000000,
  validUntil: 1700604800,
  deadline: 1800000000,
};

test("the version, domain and contexts are those of v2", () => {
  assert.equal(P.VERSION, "grift.world/pq-account/v2");
  assert.equal(
    P.DOMAIN,
    "0x5b42769165fe45b56abd252ad5c098aebd60367f3cc4f2fb1cf5e6f6138472a1",
  );
  const text = (b) => new TextDecoder().decode(b);
  assert.equal(text(P.CTX.owner), "grift.world/pq-account/v2/owner");
  assert.equal(text(P.CTX.operator), "grift.world/pq-account/v2/operator");
  assert.equal(text(P.CTX.recovery), "grift.world/pq-account/v2/recovery");
  assert.deepEqual(
    { ...P.KIND },
    {
      grant: 1,
      revoke: 2,
      revokeAll: 3,
      rekeyGrant: 4,
      rotateOwner: 5,
      withdraw: 6,
      cancelRecovery: 7,
      scheduleRecoveryKey: 8,
      pay: 16,
      initiateRecovery: 32,
    },
  );
  assert.equal(P.MAX_RECIPIENTS, 16);
  assert.equal(P.MIN_RECOVERY_DELAY, 60);
  assert.equal(P.MAX_RECOVERY_DELAY, 90 * 86400);
});

test("each kind of message is signed by the role the contract names", () => {
  for (const name of Object.keys(P.KIND)) assert.ok(P.ROLE_OF_KIND[name]);
  assert.equal(P.contextFor("pay"), P.CTX.operator);
  assert.equal(P.contextFor("grant"), P.CTX.owner);
  assert.equal(P.contextFor("withdraw"), P.CTX.owner);
  assert.equal(P.contextFor("initiateRecovery"), P.CTX.recovery);
});

test("the message encoding is stable for a fixed example", () => {
  const pay = P.message(WHERE, "pay", 7n, PAY);
  assert.equal(pay.length, 416);
  assert.equal(
    keccak(pay),
    "0xe98d21eeb216b3da2ccbf70ee6ef271c66f9e12810b11f057547dc7f4064f047",
  );
  // the envelope, word by word: domain, chain id, account, epoch, kind, nonce, deadline, offset of fields
  assert.equal(
    hex(pay).slice(2, 2 + 64 * 8),
    [
      "5b42769165fe45b56abd252ad5c098aebd60367f3cc4f2fb1cf5e6f6138472a1",
      "000000000000000000000000000000000000000000000000000000000000b626",
      "0000000000000000000000001111111111111111111111111111111111111111",
      "0000000000000000000000000000000000000000000000000000000000000003",
      "0000000000000000000000000000000000000000000000000000000000000010",
      "0000000000000000000000000000000000000000000000000000000000000007",
      "000000000000000000000000000000000000000000000000000000006b49d200",
      "0000000000000000000000000000000000000000000000000000000000000100",
    ].join(""),
  );
  const grant = P.message(WHERE, "grant", 0n, GRANT);
  assert.equal(grant.length, 672);
  assert.equal(
    keccak(grant),
    "0x90c7de36a17b789305023f20340a9052f9aa0acd71c7657867295fe097c308a8",
  );
});

test("a message needs a deadline, and every bound field changes the bytes", () => {
  assert.throws(
    () => P.message(WHERE, "pay", 7n, { ...PAY, deadline: undefined }),
    /deadline/,
  );
  assert.throws(
    () => P.message(WHERE, "pay", 7n, { ...PAY, deadline: 2 ** 48 }),
    /deadline/,
  );
  assert.throws(() => P.message(WHERE, "nonsense", 0n, PAY), /no such kind/);
  const base = hex(P.message(WHERE, "pay", 7n, PAY));
  for (const other of [
    P.message({ ...WHERE, chainId: 1 }, "pay", 7n, PAY),
    P.message({ ...WHERE, account: `0x${"9".repeat(40)}` }, "pay", 7n, PAY),
    P.message({ ...WHERE, epoch: 4 }, "pay", 7n, PAY),
    P.message(WHERE, "pay", 8n, PAY),
    P.message(WHERE, "pay", 7n, { ...PAY, deadline: PAY.deadline + 1 }),
    P.message(WHERE, "pay", 7n, { ...PAY, amount: PAY.amount + 1n }),
    P.message(WHERE, "pay", 7n, { ...PAY, to: `0x${"9".repeat(40)}` }),
    P.message(WHERE, "pay", 7n, { ...PAY, token: `0x${"9".repeat(40)}` }),
    P.message(WHERE, "pay", 7n, { ...PAY, grantId: `0x${"23".repeat(32)}` }),
  ])
    assert.notEqual(hex(other), base);
});

test("every kind of message builds, and one missing field is a clear error", () => {
  const all = {
    ...GRANT,
    newOperatorKeyHash: `0x${"77".repeat(32)}`,
    newOwnerKeyHash: `0x${"88".repeat(32)}`,
    newRecoveryKeyHash: `0x${"99".repeat(32)}`,
    to: PAY.to,
    amount: 5n,
  };
  for (const kind of Object.keys(P.KIND)) {
    const bytes = P.message(WHERE, kind, 1n, all);
    assert.ok(bytes.length >= 256, kind);
  }
  assert.throws(
    () => P.message(WHERE, "withdraw", 1n, { deadline: 5, token: PAY.token }),
    /needs to/,
  );
});

test("a grant the contract would refuse is refused before signing", () => {
  const ctx = { account: WHERE.account };
  assert.deepEqual(P.grantProblems(GRANT, ctx), []);
  assert.ok(P.grantProblems({ ...GRANT, recipients: [] }, ctx).length > 0);
  assert.ok(
    P.grantProblems({ ...GRANT, maxPerPayment: 60000000n }, ctx).length > 0,
  );
  assert.ok(
    P.grantProblems({ ...GRANT, recipients: [WHERE.account] }, ctx).length > 0,
  );
  assert.ok(
    P.grantProblems(
      { ...GRANT, recipients: [GRANT.recipients[0], GRANT.recipients[0]] },
      ctx,
    ).length > 0,
  );
  assert.ok(
    P.grantProblems(
      {
        ...GRANT,
        recipients: Array.from(
          { length: 17 },
          (_, i) => `0x${(i + 1).toString(16).padStart(40, "0")}`,
        ),
      },
      ctx,
    ).length > 0,
  );
  assert.ok(P.grantProblems({ ...GRANT, validUntil: 1 }, ctx).length > 0);
  assert.ok(
    P.grantProblems(
      { ...GRANT, operatorKeyHash: `0x${"11".repeat(32)}` },
      { ...ctx, ownerKeyHash: `0x${"11".repeat(32)}` },
    ).length > 0,
  );
  assert.ok(
    P.grantProblems(
      { ...GRANT, operatorKeyHash: `0x${"11".repeat(32)}` },
      { ...ctx, recoveryKeyHash: `0x${"11".repeat(32)}` },
    ).length > 0,
  );
  assert.ok(
    P.grantProblems({ ...GRANT, token: WHERE.account }, ctx).length > 0,
  );
  assert.ok(
    P.grantProblems({ ...GRANT, totalAllowance: 1n << 128n }, ctx).length > 0,
  );
  assert.ok(P.grantProblems({ ...GRANT, maxPerPayment: 0n }, ctx).length > 0);
  assert.ok(P.grantProblems({ ...GRANT, maxPerPayment: "x" }, ctx).length > 0);
});
