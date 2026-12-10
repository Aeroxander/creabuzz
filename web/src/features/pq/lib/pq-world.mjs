// A small world for the agent wallet page's tests: the contracts' stand-in (core's pq-fake-chain.mjs), this browser's storage,
// the person's account as a lock that can be locked, a sender that applies the calls it is given to the stand-in one by one
// (and can fail after a number of them), and the keys of a founder, with a project and a wallet record to match.
// Test-only; nothing in the product imports this.
import { SigningBlockedError } from "@creaton/core/client/nostr-signer.ts";
import { hex } from "@creaton/core/pq/hex.ts";
import { publicKeyOf } from "@creaton/core/pq/mldsa.ts";
import { FAKE, fakePqChain } from "@creaton/core/pq/pq-fake-chain.mjs";
import { predictAddress } from "@creaton/core/pq/pq-reads.ts";
import { keyHash, OWNER, RECOVERY } from "@creaton/core/pq/pq-testing.mjs";
import { newWalletRecord } from "@creaton/core/pq/wallet-record.ts";
import { WalletStepError } from "@creaton/core/pot/send/wallet-types.ts";

export const CHAIN = 31337;
const PROJECT = "0xabcd000000000000000000000000000000000001";
export const FOUNDER_ACCOUNT = "0x90f79bf6eb2c4f870365e785982e1f101e93b906";
const SALT = `0x${"5a".repeat(32)}`;
const DELAY = 3600;
const ME = "ab".repeat(32);

/** Parts of the stand-in network, as `checkPinnedCode` would name them. */
const PARTS = Object.freeze({
  factory: FAKE.factory,
  implementation: FAKE.implementation,
  verifier: FAKE.verifier,
  registry: FAKE.registry,
  helper: "0x5fbdb2315678afecb367f032d93f642f64180aa3",
});

/** This browser's storage. */
function fakeStorage() {
  const items = new Map();
  return {
    items,
    getItem: (name) => (items.has(name) ? items.get(name) : null),
    setItem: (name, value) => items.set(name, String(value)),
    removeItem: (name) => items.delete(name),
  };
}

/** The account's own lock: nothing plain is kept; `state.locked` makes it answer as a passkey that is not unlocked. */
function fakeBox() {
  const state = { locked: false };
  return {
    state,
    me: () => ME,
    encrypt: async (_peer, plain) => {
      if (state.locked) throw new SigningBlockedError();
      return `nip44:${Buffer.from([...plain].reverse().join("")).toString("base64")}`;
    },
    decrypt: async (_peer, cipher) => {
      if (state.locked) throw new SigningBlockedError();
      return Buffer.from(cipher.slice(6), "base64")
        .toString()
        .split("")
        .reverse()
        .join("");
    },
  };
}

/** Everything a test of a step needs. `ownerSeed` and `recoverySeed` default to the shared test seeds. */
export async function world({
  ownerSeed = OWNER,
  recoverySeed = RECOVERY,
} = {}) {
  const fake = fakePqChain({ chainId: CHAIN });
  const chain = { read: fake.read, readCode: fake.readCode };
  const storage = fakeStorage();
  const box = fakeBox();
  const deps = {
    chain,
    keys: { storage, box },
    storage,
    now: async () => fake.chain.time,
  };
  const account = await predictAddress(fake.read, FAKE.factory, {
    ownerKeyHash: keyHash(ownerSeed),
    recoveryKeyHash: keyHash(recoverySeed),
    recoveryDelay: DELAY,
    salt: SALT,
  });
  const record = newWalletRecord({
    chainId: CHAIN,
    factory: FAKE.factory,
    account,
    salt: SALT,
    recoveryDelay: DELAY,
    ownerPublicKey: publicKeyOf(ownerSeed),
    recoveryPublicKey: publicKeyOf(recoverySeed),
  });
  const wallet = { chainId: CHAIN, parts: PARTS, project: PROJECT, account };
  const seen = { sends: 0, calls: [] };
  /** A sender that applies each call to the stand-in; `failAfter` calls in, it fails (once) as a wallet that was closed does. */
  const sender = (opts = {}) => ({
    kind: "wallet",
    isAvailable: () => true,
    connectedAddress: async () => FOUNDER_ACCOUNT,
    getAddress: async () => FOUNDER_ACCOUNT,
    ensureChain: async () => {},
    chainId: async () => CHAIN,
    blockNumber: async () => 1,
    outcomeOf: async () => "unknown",
    async sendCalls(calls, _chainId, options) {
      seen.sends += 1;
      for (const [index, call] of calls.entries()) {
        if (opts.failAfter !== undefined && index >= opts.failAfter)
          throw new WalletStepError("failed", index, new Error("closed"));
        await fake.send(call);
        seen.calls.push(call);
        options?.onSent?.(
          {
            hash: `0x${seen.calls.length.toString(16).padStart(64, "0")}`,
            from: FOUNDER_ACCOUNT,
            nonce: seen.calls.length,
          },
          index,
        );
      }
      return { txHash: `0x${"9".repeat(64)}`, status: "confirmed" };
    },
  });
  return {
    fake,
    chain,
    storage,
    box,
    deps,
    account,
    record,
    wallet,
    seen,
    sender,
    ownerSeed,
    recoverySeed,
    hex,
  };
}
