// The public record of a wallet: it round-trips, and anything that is not exactly one is refused. Run with:
// node --experimental-strip-types --test src/pq/wallet-record.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { publicKeyOf } from "./mldsa.ts";
import { OWNER, RECOVERY, keyHash } from "./pq-testing.mjs";
import {
  MAX_WALLET_RECORD_CHARS,
  keyHashesOf,
  markCreated,
  newWalletRecord,
  parseWalletRecord,
  serializeWalletRecord,
} from "./wallet-record.ts";

const record = () =>
  newWalletRecord({
    chainId: 31337,
    factory: "0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9",
    account: "0x1111111111111111111111111111111111111111",
    salt: `0x${"5A".repeat(32)}`,
    recoveryDelay: 3600,
    ownerPublicKey: publicKeyOf(OWNER),
    recoveryPublicKey: publicKeyOf(RECOVERY),
  });

test("a record round-trips, in lower case, with no secret in it", () => {
  const r = record();
  assert.equal(r.status, "pending");
  assert.equal(r.factory, "0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9");
  assert.equal(r.salt, `0x${"5a".repeat(32)}`);
  const text = serializeWalletRecord(r);
  assert.deepEqual(parseWalletRecord(text), r);
  assert.deepEqual(parseWalletRecord(serializeWalletRecord(markCreated(r))), {
    ...r,
    status: "created",
  });
  assert.ok(text.length < MAX_WALLET_RECORD_CHARS);
  assert.deepEqual(keyHashesOf(r), {
    ownerKeyHash: keyHash(OWNER),
    recoveryKeyHash: keyHash(RECOVERY),
  });
});

test("anything that is not exactly one record is refused", () => {
  const r = record();
  const swap = (over) => JSON.stringify({ ...r, ...over });
  const drop = (name) => {
    const { [name]: _gone, ...rest } = r;
    return JSON.stringify(rest);
  };
  const bad = [
    undefined,
    null,
    5,
    "",
    "{",
    "[]",
    "null",
    `${serializeWalletRecord(r)} `.padEnd(MAX_WALLET_RECORD_CHARS + 1, " "),
    swap({ version: 2 }),
    swap({ chainId: "31337" }),
    swap({ chainId: 0 }),
    swap({ chainId: 1.5 }),
    swap({ factory: "0x12" }),
    swap({ factory: r.factory.toUpperCase().replace("0X", "0x") }),
    swap({ account: null }),
    swap({ salt: "0x12" }),
    swap({ recoveryDelay: 59 }),
    swap({ recoveryDelay: 90 * 86_400 + 1 }),
    swap({ recoveryDelay: "3600" }),
    swap({ ownerPublicKey: r.ownerPublicKey.slice(0, -2) }),
    swap({ recoveryPublicKey: `${r.recoveryPublicKey}00` }),
    swap({ recoveryPublicKey: r.ownerPublicKey }),
    swap({ status: "done" }),
    swap({ extra: 1 }),
    drop("salt"),
    drop("status"),
  ];
  for (const text of bad)
    assert.equal(parseWalletRecord(text), null, String(text).slice(0, 60));
  assert.equal(parseWalletRecord(serializeWalletRecord(r)) !== null, true);
});

test("a record cannot be made from parts that are not a wallet", () => {
  assert.throws(() =>
    newWalletRecord({
      chainId: 31337,
      factory: "0x12",
      account: "0x1111111111111111111111111111111111111111",
      salt: `0x${"5a".repeat(32)}`,
      recoveryDelay: 3600,
      ownerPublicKey: publicKeyOf(OWNER),
      recoveryPublicKey: publicKeyOf(RECOVERY),
    }),
  );
});
