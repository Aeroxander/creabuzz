import assert from "node:assert/strict";
import test from "node:test";
import {
  DEV_MATCH_TICKET_SEED,
  matchPublicKeyFromSeed,
} from "./match-ticket.ts";
import { signMatchReceipt, verifyMatchReceipt } from "./match-receipt.ts";

const INPUT = {
  matchKey: "lobby-1",
  packageId: "a".repeat(64),
  hostId: "first-party-local",
  hostKind: "first-party",
  hostShareBps: 2500,
  roomId: "room-1",
  issuedAt: 1_700_000_000,
};

test("a signed match receipt verifies with the platform public key only", () => {
  const token = signMatchReceipt(INPUT, DEV_MATCH_TICKET_SEED);
  const claims = verifyMatchReceipt(
    token,
    matchPublicKeyFromSeed(DEV_MATCH_TICKET_SEED),
  );
  assert.deepEqual(claims, { v: 1, kind: "match-receipt", ...INPUT });
});

test("a changed receipt, wrong key or wrong shape is refused", () => {
  const token = signMatchReceipt(INPUT, DEV_MATCH_TICKET_SEED);
  const [payload, signature] = token.split(".");
  const changed = JSON.parse(
    Buffer.from(payload, "base64url").toString("utf8"),
  );
  changed.hostShareBps = 9000;
  const tampered = `${Buffer.from(JSON.stringify(changed)).toString("base64url")}.${signature}`;
  assert.equal(
    verifyMatchReceipt(tampered, matchPublicKeyFromSeed(DEV_MATCH_TICKET_SEED)),
    null,
  );
  assert.equal(
    verifyMatchReceipt(
      token,
      matchPublicKeyFromSeed(Buffer.alloc(32, 0x43).toString("base64url")),
    ),
    null,
  );
  assert.equal(
    verifyMatchReceipt(
      "not-a-receipt",
      matchPublicKeyFromSeed(DEV_MATCH_TICKET_SEED),
    ),
    null,
  );
  assert.equal(
    verifyMatchReceipt(
      `${payload}.${signature.slice(0, -2)}`,
      matchPublicKeyFromSeed(DEV_MATCH_TICKET_SEED),
    ),
    null,
  );
});

test("a receipt is not a join ticket and unsupported terms are refused", () => {
  const token = signMatchReceipt(
    { ...INPUT, hostShareBps: 10_001 },
    DEV_MATCH_TICKET_SEED,
  );
  assert.equal(
    verifyMatchReceipt(token, matchPublicKeyFromSeed(DEV_MATCH_TICKET_SEED)),
    null,
  );
  const badKind = signMatchReceipt(
    { ...INPUT, hostKind: "official" },
    DEV_MATCH_TICKET_SEED,
  );
  assert.equal(
    verifyMatchReceipt(badKind, matchPublicKeyFromSeed(DEV_MATCH_TICKET_SEED)),
    null,
  );
  const badPackage = signMatchReceipt(
    { ...INPUT, packageId: "short" },
    DEV_MATCH_TICKET_SEED,
  );
  assert.equal(
    verifyMatchReceipt(
      badPackage,
      matchPublicKeyFromSeed(DEV_MATCH_TICKET_SEED),
    ),
    null,
  );
});
