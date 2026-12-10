import assert from "node:assert/strict";
import test from "node:test";

import { hex } from "@creaton/core/pq/hex.ts";
import { keyHashOf, publicKeyOf } from "@creaton/core/pq/mldsa.ts";
import { RECOVERY, seedOf } from "@creaton/core/pq/pq-testing.mjs";

import {
  MAX_RECOVERY_FILE_CHARS,
  parseRecoveryFile,
  RECOVERY_FILE_NOTE,
  RECOVERY_FILE_TYPE,
  RECOVERY_FILE_WORDS,
  recoveryFileName,
  recoveryFileText,
  recoverySeedFor,
} from "./recovery-file.ts";

const ACCOUNT = "0x1111111111111111111111111111111111111111";
const text = () =>
  recoveryFileText({ seed: RECOVERY, account: ACCOUNT, chain: 31337 });
const KEY_HASH = keyHashOf(publicKeyOf(RECOVERY));

test("the file holds the seed, the public key, its hash, the wallet and a note that says keep it offline", () => {
  const file = JSON.parse(text());
  assert.deepEqual(Object.keys(file).sort(), [
    "account",
    "chain",
    "keyHash",
    "note",
    "publicKey",
    "role",
    "seed",
    "type",
  ]);
  assert.equal(file.type, RECOVERY_FILE_TYPE);
  assert.equal(file.role, "recovery");
  assert.equal(file.seed, hex(RECOVERY).slice(2));
  assert.equal(file.keyHash, KEY_HASH);
  assert.equal(file.account, ACCOUNT);
  assert.equal(file.chain, 31337);
  assert.match(file.note, /keep it offline/);
  assert.equal(file.note, RECOVERY_FILE_NOTE);
});

test("a file round trips to the same key", () => {
  const read = parseRecoveryFile(text());
  assert.equal(read.ok, true);
  assert.equal(hex(read.seed), hex(RECOVERY));
  assert.equal(read.file.account, ACCOUNT);
});

test("a file that is anything else is refused in words, and never gives a key", () => {
  const good = JSON.parse(text());
  const cases = [
    null,
    42,
    "",
    "not json",
    "[]",
    "null",
    JSON.stringify({ ...good, extra: 1 }),
    JSON.stringify({ ...good, type: "creaton/other/v1" }),
    JSON.stringify({ ...good, role: "owner" }),
    JSON.stringify({ ...good, seed: "zz".repeat(32) }),
    JSON.stringify({ ...good, seed: good.seed.slice(2) }),
    JSON.stringify({ ...good, account: "0x12" }),
    JSON.stringify({ ...good, chain: "31337" }),
    JSON.stringify({ ...good, chain: 0 }),
    JSON.stringify({ ...good, note: 5 }),
    // a seed that is not the key the file says
    JSON.stringify({ ...good, seed: hex(seedOf(9)).slice(2) }),
    JSON.stringify({ ...good, publicKey: `0x${"00".repeat(1952)}` }),
    JSON.stringify({ ...good, keyHash: `0x${"11".repeat(32)}` }),
    `${text()}${" ".repeat(MAX_RECOVERY_FILE_CHARS)}`,
  ];
  for (const bad of cases) {
    const read = parseRecoveryFile(bad);
    assert.equal(read.ok, false, String(bad).slice(0, 60));
    assert.equal(read.words, RECOVERY_FILE_WORDS.unreadable);
    assert.equal("seed" in read, false);
  }
});

test("a file is used only for the wallet and the key it is for", () => {
  const wallet = { account: ACCOUNT, chain: 31337, recoveryKeyHash: KEY_HASH };
  const ok = recoverySeedFor(parseRecoveryFile(text()), wallet);
  assert.equal(ok.ok, true);
  assert.equal(hex(ok.seed), hex(RECOVERY));
  const other = recoverySeedFor(parseRecoveryFile(text()), {
    ...wallet,
    account: `0x${"22".repeat(20)}`,
  });
  assert.deepEqual(other, {
    ok: false,
    words: RECOVERY_FILE_WORDS.otherWallet,
  });
  const chain = recoverySeedFor(parseRecoveryFile(text()), {
    ...wallet,
    chain: 1,
  });
  assert.equal(chain.words, RECOVERY_FILE_WORDS.otherWallet);
  const stale = recoverySeedFor(parseRecoveryFile(text()), {
    ...wallet,
    recoveryKeyHash: `0x${"11".repeat(32)}`,
  });
  assert.deepEqual(stale, { ok: false, words: RECOVERY_FILE_WORDS.notTheKey });
  assert.deepEqual(recoverySeedFor(parseRecoveryFile("x"), wallet), {
    ok: false,
    words: RECOVERY_FILE_WORDS.unreadable,
  });
});

test("the file is named after the app and the start of the wallet's address", () => {
  assert.equal(
    recoveryFileName("Creaton", ACCOUNT),
    "creaton-agent-wallet-recovery-11111111.json",
  );
  assert.equal(
    recoveryFileName("!!", ACCOUNT),
    "wallet-agent-wallet-recovery-11111111.json",
  );
});
