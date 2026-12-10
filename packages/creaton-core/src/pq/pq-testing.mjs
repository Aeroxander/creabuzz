// Shared fixtures for the agent wallet's tests: fixed, public test seeds (never keys for anything), an account on a made-up
// chain, and signed authorizations of every kind. Test-only; nothing imports this from product code.
import { authorize } from "./authorization.ts";
import { hex, keccak } from "./hex.ts";
import { keyHashOf, publicKeyOf } from "./mldsa.ts";

/** A 32-byte seed made from one byte: test data. */
export const seedOf = (n) =>
  Uint8Array.from({ length: 32 }, (_, i) => (i + n) & 255);

export const OWNER = seedOf(1);
export const RECOVERY = seedOf(50);
export const AGENT = seedOf(100);
export const AGENT2 = seedOf(150);
export const STRANGER = seedOf(200);

export const FACTORY = "0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9";
export const REGISTRY = "0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0";
export const ACCOUNT = "0x1111111111111111111111111111111111111111";
export const DOLLAR = "0x5fbdb2315678afecb367f032d93f642f64180aa3";
export const PAYEE = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
export const PAYEE2 = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
export const FOUNDER = "0x90f79bf6eb2c4f870365e785982e1f101e93b906";
export const WHERE = { chainId: 31337, account: ACCOUNT, epoch: 0 };
export const NOW = 1_800_000_000;
export const DEADLINE = NOW + 600;

export const keyHash = (seed) => keyHashOf(publicKeyOf(seed));
export const publicKeyHex = (seed) => hex(publicKeyOf(seed));
export const GRANT_ID = keccak(new TextEncoder().encode("a grant"));

export const GRANT_VALUES = {
  grantId: GRANT_ID,
  operatorKeyHash: keyHash(AGENT),
  token: DOLLAR,
  recipients: [PAYEE, PAYEE2],
  maxPerPayment: 5_000_000n,
  totalAllowance: 20_000_000n,
  validAfter: NOW,
  validUntil: NOW + 7 * 86400,
  deadline: DEADLINE,
};

/** One signed authorization of each kind, from the right key. */
export function signedOfEveryKind() {
  const d = { deadline: DEADLINE };
  return {
    grant: authorize(OWNER, WHERE, "grant", 0, GRANT_VALUES),
    revoke: authorize(OWNER, WHERE, "revoke", 1, { grantId: GRANT_ID, ...d }),
    revokeAll: authorize(OWNER, WHERE, "revokeAll", 2, d),
    rekeyGrant: authorize(OWNER, WHERE, "rekeyGrant", 3, {
      grantId: GRANT_ID,
      newOperatorKeyHash: keyHash(AGENT2),
      ...d,
    }),
    rotateOwner: authorize(OWNER, WHERE, "rotateOwner", 4, {
      newOwnerKeyHash: keyHash(STRANGER),
      ...d,
    }),
    withdraw: authorize(OWNER, WHERE, "withdraw", 5, {
      token: DOLLAR,
      to: FOUNDER,
      amount: 3_000_000n,
      ...d,
    }),
    cancelRecovery: authorize(OWNER, WHERE, "cancelRecovery", 6, d),
    scheduleRecoveryKey: authorize(OWNER, WHERE, "scheduleRecoveryKey", 7, {
      newRecoveryKeyHash: keyHash(STRANGER),
      ...d,
    }),
    pay: authorize(AGENT, WHERE, "pay", 0, {
      grantId: GRANT_ID,
      token: DOLLAR,
      to: PAYEE,
      amount: 1_500_000n,
      ...d,
    }),
    initiateRecovery: authorize(RECOVERY, WHERE, "initiateRecovery", 0, {
      newOwnerKeyHash: keyHash(STRANGER),
      newRecoveryKeyHash: keyHash(AGENT2),
      ...d,
    }),
  };
}

// --- a fake chain that answers by function name --------------------------------------------------------------------

import { encodeParameters, selectorOf } from "../launchpad/evmAbi.ts";
import { abiTypeOf, signatureOf } from "../pot/abi-codec.ts";

/**
 * A `readCall` over handlers keyed `"<to>:<function name>"`: each gives the values the function returns (a list, in the
 * order of its outputs), or throws. A call nobody answers throws, so a read the test did not expect fails loudly.
 */
export function fakeRead(abis, handlers) {
  const bySelector = new Map();
  for (const abi of abis)
    for (const item of abi)
      if (item.type === "function")
        bySelector.set(selectorOf(signatureOf(item)), item);
  const calls = [];
  const read = async (to, data) => {
    const item = bySelector.get(data.slice(0, 10));
    if (!item)
      throw new Error(`fake chain: no function for ${data.slice(0, 10)}`);
    calls.push(`${to.toLowerCase()}:${item.name}`);
    const handler = handlers[`${to.toLowerCase()}:${item.name}`];
    if (handler === undefined)
      throw new Error(`fake chain: nobody answers ${to}:${item.name}`);
    const values = typeof handler === "function" ? handler(data) : handler;
    if (typeof values === "string") return values; // a raw answer, for a test of a bad one
    return encodeParameters((item.outputs ?? []).map(abiTypeOf), values);
  };
  read.calls = calls;
  return read;
}
