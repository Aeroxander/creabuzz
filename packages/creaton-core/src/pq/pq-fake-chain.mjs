// A small stand-in for the agent wallet's contracts, for the planner tests and the agent's tests: it keeps the registry, the
// factory's accounts, each account's keys, nonces, epoch, grants, recovery and the dollar balances, answers reads by
// decoding the calldata with the ABIs, and applies the calls a plan sends (`send`). It is a model of what the contracts do in
// the cases the tests use, not a copy of them (the Foundry tests are the contracts' own); it refuses what the contracts
// refuse (a key that is not saved, a wrong key, a stale nonce) so a plan that skips a step fails here the way it would fail
// on a chain. Test-only.
import { encodeParameters } from "../launchpad/evmAbi.ts";
import { abiTypeOf, decodeCall, functionOf } from "../pot/abi-codec.ts";
import { PLAY_DOLLAR_ABI } from "../pot/abis.generated.ts";
import {
  PQ_ACCOUNT_ABI,
  PQ_FACTORY_ABI,
  PQ_REGISTRY_ABI,
  PQ_VERIFIER_ABI,
} from "./abis.generated.ts";
import { fromHex, keccak } from "./hex.ts";
import { cloneCodeOf } from "./pq-reads.ts";
import { keyHashOf, verify } from "./mldsa.ts";
import { contextFor, message } from "./protocol.ts";

const ABIS = [
  PQ_ACCOUNT_ABI,
  PQ_FACTORY_ABI,
  PQ_REGISTRY_ABI,
  PQ_VERIFIER_ABI,
  PLAY_DOLLAR_ABI,
];
const ZERO = `0x${"0".repeat(64)}`;

export const FAKE = Object.freeze({
  factory: "0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9",
  registry: "0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0",
  verifier: "0xe7f1725e7734ce288f8367e1bb143e90bb3f0512",
  implementation: "0xd8058efe0198ae9dd7d563e1b4938dcbc86a1f81",
  dollar: "0x5fbdb2315678afecb367f032d93f642f64180aa3",
});

class Revert extends Error {
  constructor(name) {
    super(`reverted: ${name}`);
    this.revert = name;
  }
}

/** A new chain at `time` with `chainId`. `chain.time` moves with the tests. */
export function fakePqChain({ chainId = 31337, time = 1_800_000_000 } = {}) {
  const chain = {
    chainId,
    time,
    registered: new Set(),
    accounts: new Map(),
    balances: new Map(),
    /** Every call that was sent, as `{to, name, args}`. */
    sent: [],
    /** Reads asked: a test may count them. */
    reads: 0,
  };
  const dollar = (addr) => chain.balances.get(addr.toLowerCase()) ?? 0n;
  const account = (to) => {
    const a = chain.accounts.get(to.toLowerCase());
    if (!a) throw new Revert("no such account");
    return a;
  };
  const addressOf = (owner, recovery, delay, salt) =>
    `0x${keccak(fromHex(`${owner}${recovery.slice(2)}${BigInt(delay).toString(16).padStart(16, "0")}${salt.slice(2)}`)).slice(-40)}`;

  const views = {
    isRegistered: (_to, [h]) => [chain.registered.has(h)],
    addressOf: (_to, args) => [addressOf(...args)],
    balanceOf: (_to, [who]) => [dollar(who)],
    IMPLEMENTATION: () => [FAKE.implementation],
    VERIFIER: () => [FAKE.verifier],
    KEYS: () => [FAKE.registry],
    FACTORY: () => [FAKE.factory],
    F1600: () => ["0x5fbdb2315678afecb367f032d93f642f64180aa3"],
    f1600Helper: () => ["0x5fbdb2315678afecb367f032d93f642f64180aa3"],
    epoch: (to) => [BigInt(account(to).epoch)],
    recoveryDelay: (to) => [BigInt(account(to).delay)],
    ownerKeyHash: (to) => [account(to).owner],
    recoveryKeyHash: (to) => [account(to).recovery],
    ownerNonce: (to) => [account(to).ownerNonce],
    recoveryNonce: (to) => [account(to).recoveryNonce],
    pendingOwnerKeyHash: (to) => [account(to).pending?.owner ?? ZERO],
    pendingRecoveryKeyHash: (to) => [account(to).pending?.recovery ?? ZERO],
    recoveryReadyAt: (to) => [BigInt(account(to).pending?.readyAt ?? 0)],
    // a change of the recovery key the owner scheduled: `account.scheduledKey = { hash, readyAt }` (a test sets it)
    scheduledRecoveryKeyHash: (to) => [account(to).scheduledKey?.hash ?? ZERO],
    recoveryKeyChangeReadyAt: (to) => [
      BigInt(account(to).scheduledKey?.readyAt ?? 0),
    ],
    getGrant: (to, [id]) => {
      const a = account(to);
      const g = a.grants.get(id);
      if (!g)
        return [
          [ZERO, `0x${"0".repeat(40)}`, 0n, 0n, 0n, 0n, 0n, 0n, 0n, false],
          [],
          false,
        ];
      const live =
        !g.revoked &&
        g.epoch === a.epoch &&
        chain.time >= g.validAfter &&
        chain.time <= g.validUntil;
      return [
        [
          g.operatorKeyHash,
          g.token,
          BigInt(g.validAfter),
          BigInt(g.validUntil),
          g.maxPerPayment,
          g.totalAllowance,
          g.spent,
          g.nonce,
          BigInt(g.epoch),
          g.revoked,
        ],
        [...g.recipients],
        live,
      ];
    },
  };

  /** The `eth_call` of the sender. */
  const read = async (to, data) => {
    chain.reads += 1;
    for (const abi of ABIS) {
      const call = decodeCall(abi, data);
      if (!call || !views[call.name]) continue;
      const values = views[call.name](to, call.args);
      return encodeParameters(
        functionOf(abi, call.name, call.args.length).outputs.map(abiTypeOf),
        values,
      );
    }
    throw new Error("reverted: unknown read");
  };
  /** The `eth_getCode` of the sender. */
  const readCode = async (address) => {
    chain.reads += 1;
    const a = address.toLowerCase();
    return chain.accounts.has(a) ? cloneCodeOf(FAKE.implementation) : "0x";
  };

  const checkSigned = (a, kind, nonceOf, args, role) => {
    const [deadline, key, signature] = args;
    if (BigInt(chain.time) > deadline) throw new Revert("Expired");
    const hash = keccak(fromHex(key));
    const expected = role === "owner" ? a.owner : a.recovery;
    const bytes = message(
      { chainId: chain.chainId, account: a.address, epoch: a.epoch },
      kind,
      nonceOf(),
      { ...a.fields, deadline: Number(deadline) },
    );
    // the contract hashes the 38,112-byte expanded key; here the expanded key's hash is compared the same way
    if (hash !== expected) throw new Revert("WrongKey");
    // the public key is not in the call (only its expansion), so the signature is checked through the keys saved by register
    const publicKey = chain.keysByHash.get(hash);
    if (
      !publicKey ||
      !verify(publicKey, bytes, contextFor(kind), fromHex(signature))
    )
      throw new Revert("BadSignature");
  };
  chain.keysByHash = new Map();

  const writes = {
    register: (_to, [pk]) => {
      const bytes = fromHex(pk);
      const h = keyHashOf(bytes);
      chain.registered.add(h);
      chain.keysByHash.set(h, bytes);
    },
    create: (_to, [owner, recovery, delay, salt]) => {
      if (!chain.registered.has(owner) || !chain.registered.has(recovery))
        throw new Revert("KeyNotRegistered");
      const address = addressOf(owner, recovery, delay, salt);
      if (chain.accounts.has(address)) throw new Revert("CreateFailed");
      chain.accounts.set(address, {
        address,
        owner,
        recovery,
        delay: Number(delay),
        epoch: 0,
        ownerNonce: 0n,
        recoveryNonce: 0n,
        grants: new Map(),
        pending: null,
      });
    },
    grant: (to, [p, deadline, key, sig]) => {
      const a = account(to);
      const [
        grantId,
        operatorKeyHash,
        token,
        recipients,
        maxPerPayment,
        totalAllowance,
        validAfter,
        validUntil,
      ] = p;
      if (a.grants.has(grantId)) throw new Revert("GrantExists");
      if (!chain.registered.has(operatorKeyHash))
        throw new Revert("KeyNotRegistered");
      a.fields = {
        grantId,
        operatorKeyHash,
        token,
        recipients,
        maxPerPayment,
        totalAllowance,
        validAfter: Number(validAfter),
        validUntil: Number(validUntil),
      };
      checkSigned(
        a,
        "grant",
        () => a.ownerNonce,
        [deadline, key, sig],
        "owner",
      );
      a.ownerNonce += 1n;
      a.grants.set(grantId, {
        operatorKeyHash,
        token,
        recipients,
        maxPerPayment,
        totalAllowance,
        spent: 0n,
        nonce: 0n,
        epoch: a.epoch,
        revoked: false,
        validAfter: Number(validAfter),
        validUntil: Number(validUntil),
      });
    },
    revoke: (to, [grantId, deadline, key, sig]) => {
      const a = account(to);
      const g = a.grants.get(grantId);
      if (!g || g.revoked) throw new Revert("GrantNotLive");
      a.fields = { grantId };
      checkSigned(
        a,
        "revoke",
        () => a.ownerNonce,
        [deadline, key, sig],
        "owner",
      );
      a.ownerNonce += 1n;
      g.revoked = true;
    },
    revokeAll: (to, [deadline, key, sig]) => {
      const a = account(to);
      a.fields = {};
      checkSigned(
        a,
        "revokeAll",
        () => a.ownerNonce,
        [deadline, key, sig],
        "owner",
      );
      a.ownerNonce += 1n;
      a.epoch += 1;
    },
    withdraw: (to, [token, dest, amount, deadline, key, sig]) => {
      const a = account(to);
      a.fields = { token, to: dest, amount };
      checkSigned(
        a,
        "withdraw",
        () => a.ownerNonce,
        [deadline, key, sig],
        "owner",
      );
      if (dollar(a.address) < amount) throw new Revert("TransferFailed");
      a.ownerNonce += 1n;
      chain.balances.set(a.address, dollar(a.address) - amount);
      chain.balances.set(dest.toLowerCase(), dollar(dest) + amount);
    },
    initiateRecovery: (to, [newOwner, newRecovery, deadline, key, sig]) => {
      const a = account(to);
      if (a.pending) throw new Revert("RecoveryPending");
      if (!chain.registered.has(newOwner) || !chain.registered.has(newRecovery))
        throw new Revert("KeyNotRegistered");
      a.fields = { newOwnerKeyHash: newOwner, newRecoveryKeyHash: newRecovery };
      checkSigned(
        a,
        "initiateRecovery",
        () => a.recoveryNonce,
        [deadline, key, sig],
        "recovery",
      );
      a.recoveryNonce += 1n;
      a.pending = {
        owner: newOwner,
        recovery: newRecovery,
        readyAt: chain.time + a.delay,
      };
    },
    cancelRecovery: (to, [deadline, key, sig]) => {
      const a = account(to);
      if (!a.pending) throw new Revert("NothingPending");
      a.fields = {};
      checkSigned(
        a,
        "cancelRecovery",
        () => a.ownerNonce,
        [deadline, key, sig],
        "owner",
      );
      a.ownerNonce += 1n;
      a.pending = null;
    },
    finalizeRecovery: (to) => {
      const a = account(to);
      if (!a.pending) throw new Revert("NothingPending");
      if (chain.time < a.pending.readyAt) throw new Revert("TooEarly");
      a.owner = a.pending.owner;
      a.recovery = a.pending.recovery;
      a.epoch += 1;
      a.pending = null;
    },
  };

  /** Send one call as the chain would: applies it, or throws a revert with `.revert` naming the contract's error. */
  const send = async (call) => {
    for (const abi of ABIS) {
      const decoded = decodeCall(abi, call.data);
      if (!decoded || !writes[decoded.name]) continue;
      // a signed call carries the expanded key, which is hashed to find the key
      const args = decoded.args;
      writes[decoded.name](call.to, args);
      chain.sent.push({ to: call.to, name: decoded.name, args });
      return;
    }
    throw new Error("reverted: unknown call");
  };

  return {
    chain,
    read,
    readCode,
    send,
    dollar,
    mint: (to, amount) =>
      chain.balances.set(to.toLowerCase(), dollar(to) + amount),
  };
}
