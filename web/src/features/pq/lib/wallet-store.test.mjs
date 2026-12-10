import assert from "node:assert/strict";
import test from "node:test";

import {
  newWalletRecord,
  markCreated,
} from "@creaton/core/pq/wallet-record.ts";
import { OWNER, RECOVERY, seedOf } from "@creaton/core/pq/pq-testing.mjs";
import { publicKeyOf } from "@creaton/core/pq/mldsa.ts";

import {
  clearGrantName,
  readGrantName,
  readWallet,
  saveGrantName,
  saveWallet,
  validGrantName,
  walletName,
  WalletRecordExists,
  WalletRecordNotSaved,
} from "./wallet-store.ts";

const CHAIN = 31337;
const PROJECT = "0xAbCd000000000000000000000000000000000001";
const A = "0x1111111111111111111111111111111111111111";
const B = "0x2222222222222222222222222222222222222222";

const record = (account, over = {}) =>
  newWalletRecord({
    chainId: CHAIN,
    factory: "0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9",
    account,
    salt: `0x${"5a".repeat(32)}`,
    recoveryDelay: 86_400,
    ownerPublicKey: publicKeyOf(over.owner ?? OWNER),
    recoveryPublicKey: publicKeyOf(over.recovery ?? RECOVERY),
  });

const storage = () => {
  const items = new Map();
  return {
    items,
    getItem: (k) => (items.has(k) ? items.get(k) : null),
    setItem: (k, v) => items.set(k, String(v)),
    removeItem: (k) => items.delete(k),
  };
};

test("a project's record round trips, is marked made, and holds no secret", () => {
  const s = storage();
  assert.deepEqual(readWallet(s, CHAIN, PROJECT), { kind: "none" });
  const pending = record(A);
  saveWallet(s, PROJECT, pending);
  assert.deepEqual(readWallet(s, CHAIN, PROJECT), {
    kind: "record",
    record: pending,
  });
  saveWallet(s, PROJECT, markCreated(pending));
  assert.equal(readWallet(s, CHAIN, PROJECT).record.status, "created");
  assert.deepEqual([...s.items.keys()], [walletName(CHAIN, PROJECT)]);
  // the project's name is the same in any letter case
  assert.equal(
    walletName(CHAIN, PROJECT),
    walletName(CHAIN, PROJECT.toLowerCase()),
  );
});

test("another wallet is never written over the project's, and an unreadable record is not 'no wallet'", () => {
  const s = storage();
  saveWallet(s, PROJECT, record(A));
  assert.throws(
    () => saveWallet(s, PROJECT, record(B, { owner: seedOf(3) })),
    WalletRecordExists,
  );
  assert.equal(readWallet(s, CHAIN, PROJECT).record.account, A);
  s.items.set(walletName(CHAIN, PROJECT), "{not json");
  assert.deepEqual(readWallet(s, CHAIN, PROJECT), { kind: "unreadable" });
  assert.throws(() => saveWallet(s, PROJECT, record(A)), WalletRecordExists);
  assert.equal(s.items.get(walletName(CHAIN, PROJECT)), "{not json");
  // a record for another chain under this chain's name is not this chain's wallet
  const other = storage();
  other.items.set(
    walletName(CHAIN, PROJECT),
    JSON.stringify({ ...record(A), chainId: 11155111 }),
  );
  assert.deepEqual(readWallet(other, CHAIN, PROJECT), { kind: "unreadable" });
  // storage that throws on read is unreadable, not empty
  const broken = {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {},
    removeItem() {},
  };
  assert.deepEqual(readWallet(broken, CHAIN, PROJECT), { kind: "unreadable" });
});

test("a record that was not kept is an error, not a success", () => {
  const dropping = { ...storage(), setItem() {} };
  assert.throws(
    () => saveWallet(dropping, PROJECT, record(A)),
    WalletRecordNotSaved,
  );
  const full = {
    ...storage(),
    setItem() {
      throw new Error("quota");
    },
  };
  assert.throws(
    () => saveWallet(full, PROJECT, record(A)),
    WalletRecordNotSaved,
  );
});

test("the name chosen for a grant is kept until the grant is made", () => {
  const s = storage();
  assert.equal(readGrantName(s, CHAIN, A), null);
  saveGrantName(s, CHAIN, A, "agent-1");
  assert.equal(
    readGrantName(s, CHAIN, A.toUpperCase().replace("0X", "0x")),
    "agent-1",
  );
  assert.equal(readGrantName(s, CHAIN, B), null);
  clearGrantName(s, CHAIN, A);
  assert.equal(readGrantName(s, CHAIN, A), null);
  assert.throws(
    () => saveGrantName(s, CHAIN, A, "Not Fine"),
    WalletRecordNotSaved,
  );
  // text that is not a name is not read back as one
  s.items.set(`creaton.pq.grant-name.${CHAIN}.${A}`, "has spaces");
  assert.equal(readGrantName(s, CHAIN, A), null);
});

test("a grant's name is a short word", () => {
  for (const ok of ["agent-1", "a", "x".repeat(32), "0day"])
    assert.equal(validGrantName(ok), true, ok);
  for (const bad of [
    "",
    "-a",
    "A",
    "has space",
    "x".repeat(33),
    "naïve",
    "a_b",
  ])
    assert.equal(validGrantName(bad), false, bad);
});

test("the names of grants made here are kept, newest last, once each, and bad ones are never kept", async () => {
  const { readGrantNames, rememberGrantName } = await import(
    "./wallet-store.ts"
  );
  const storage = new Map();
  const store = {
    getItem: (n) => (storage.has(n) ? storage.get(n) : null),
    setItem: (n, v) => storage.set(n, v),
    removeItem: (n) => storage.delete(n),
  };
  assert.deepEqual(readGrantNames(store, CHAIN, A), []);
  rememberGrantName(store, CHAIN, A, "agent-1");
  rememberGrantName(store, CHAIN, A, "agent-2");
  rememberGrantName(store, CHAIN, A, "agent-1");
  rememberGrantName(store, CHAIN, A, "Bad Name");
  assert.deepEqual(readGrantNames(store, CHAIN, A), ["agent-2", "agent-1"]);
  assert.deepEqual(readGrantNames(store, CHAIN, B), []);
  // damaged storage reads as none, and keeping a name that cannot be stored is quiet (the list falls back to a number)
  store.setItem(`creaton.pq.grant-names.${CHAIN}.${A}`, "{not json");
  assert.deepEqual(readGrantNames(store, CHAIN, A), []);
  const full = {
    ...store,
    setItem: () => {
      throw new Error("full");
    },
  };
  rememberGrantName(full, CHAIN, A, "agent-3");
});

test("discarding a pending record frees the project for a new wallet; a created one stays", async () => {
  const { discardPending } = await import("./wallet-store.ts");
  const storage = new Map();
  const store = {
    getItem: (n) => (storage.has(n) ? storage.get(n) : null),
    setItem: (n, v) => storage.set(n, v),
    removeItem: (n) => storage.delete(n),
  };
  saveWallet(store, PROJECT, record(A));
  discardPending(store, CHAIN, PROJECT);
  assert.equal(readWallet(store, CHAIN, PROJECT).kind, "none");
  saveWallet(store, PROJECT, markCreated(record(A)));
  discardPending(store, CHAIN, PROJECT);
  assert.equal(readWallet(store, CHAIN, PROJECT).kind, "record");
});
