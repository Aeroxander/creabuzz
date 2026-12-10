// The keys made for a new wallet and for a recovery. Run with:
// node --experimental-strip-types --test src/features/pq/lib/create-draft.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { keyHashOf, publicKeyOf } from "@creaton/core/pq/mldsa.ts";
import { FAKE, fakePqChain } from "@creaton/core/pq/pq-fake-chain.mjs";
import { predictAddress } from "@creaton/core/pq/pq-reads.ts";

import {
  discardDraft,
  makeCreateDraft,
  makeRecoveryDraft,
  RECOVERY_DELAY_SECONDS,
} from "./create-draft.ts";
import { parseRecoveryFile } from "./recovery-file.ts";

const CHAIN = 31337;

/** A random source that gives each call different, non-zero bytes. */
const counter = () => {
  let n = 0;
  return (bytes) => {
    n += 1;
    bytes.fill(n);
    return bytes;
  };
};

test("a draft holds two different keys, the address the factory works out for them, and a file that holds the recovery key", async () => {
  const fake = fakePqChain({ chainId: CHAIN });
  const draft = await makeCreateDraft({
    read: fake.read,
    chainId: CHAIN,
    factory: FAKE.factory,
    appName: "Creaton",
    random: counter(),
  });
  assert.notDeepEqual(draft.ownerSeed, draft.recoverySeed);
  assert.equal(draft.record.status, "pending");
  assert.equal(draft.record.recoveryDelay, RECOVERY_DELAY_SECONDS);
  const again = await predictAddress(fake.read, FAKE.factory, {
    ownerKeyHash: keyHashOf(publicKeyOf(draft.ownerSeed)),
    recoveryKeyHash: keyHashOf(publicKeyOf(draft.recoverySeed)),
    recoveryDelay: RECOVERY_DELAY_SECONDS,
    salt: draft.record.salt,
  });
  assert.equal(draft.record.account, again);
  const file = parseRecoveryFile(draft.file.text);
  assert.equal(file.ok, true);
  assert.equal(file.file.account, draft.record.account);
  // nothing of the owner's seed is in the public record or the recovery file
  const ownerHex = Buffer.from(draft.ownerSeed).toString("hex");
  assert.ok(!JSON.stringify(draft.record).includes(ownerHex));
  assert.ok(!draft.file.text.includes(ownerHex));
  assert.match(draft.file.name, /Creaton/i);
});

test("keys that were made and not used are zeroed when the draft is dropped", async () => {
  const fake = fakePqChain({ chainId: CHAIN });
  const draft = await makeCreateDraft({
    read: fake.read,
    chainId: CHAIN,
    factory: FAKE.factory,
    appName: "Creaton",
    random: counter(),
  });
  discardDraft(draft);
  assert.ok(draft.ownerSeed.every((b) => b === 0));
  assert.ok(draft.recoverySeed.every((b) => b === 0));
});

test("a factory that cannot be read gives no draft and leaves no key behind", async () => {
  const seeds = [];
  const random = (bytes) => {
    bytes.fill(seeds.length + 1);
    seeds.push(bytes);
    return bytes;
  };
  await assert.rejects(
    makeCreateDraft({
      read: async () => {
        throw new Error("node down");
      },
      chainId: CHAIN,
      factory: FAKE.factory,
      appName: "Creaton",
      random,
    }),
  );
  assert.equal(seeds.length, 3);
  assert.ok(seeds[0].every((b) => b === 0));
  assert.ok(seeds[1].every((b) => b === 0));
});

test("a recovery draft makes two new keys and a file for the new recovery key", () => {
  const draft = makeRecoveryDraft({
    chainId: CHAIN,
    account: FAKE.factory,
    appName: "Creaton",
    random: counter(),
  });
  assert.notDeepEqual(draft.newOwnerSeed, draft.newRecoverySeed);
  assert.equal(parseRecoveryFile(draft.file.text).ok, true);
  discardDraft(draft);
  assert.ok(draft.newOwnerSeed.every((b) => b === 0));
  assert.ok(draft.newRecoverySeed.every((b) => b === 0));
});
