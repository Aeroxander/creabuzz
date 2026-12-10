/**
 * The chain calls of the agent wallet (`contracts/pq`: the key registry, the account factory and the account) as plain
 * data for a sender to send: `{to, data, value}`, built from the generated ABIs (`abis.generated.ts`) so no signature is
 * typed by hand. Pure: the calldata of each builder is read back with the ABI in `pq-calls.test.mjs`, and a few are pinned
 * against `cast calldata`. Unaudited, test networks only.
 *
 * Who may send what: anyone registers a key and creates an account (the sender pays the gas and has no authority). A
 * signed call (grant, revoke, pay, ...) carries an `Authorization` (`authorization.ts`): the account reads the signing key
 * and the signature, never the sender. The two finalize calls carry nothing and anyone may send them once their wait is
 * over.
 */
import type { AbiValue } from "../launchpad/evmAbi.ts";
import { type Abi, decodeRevert, encodeCall } from "../pot/abi-codec.ts";
import {
  PQ_ACCOUNT_ABI,
  PQ_FACTORY_ABI,
  PQ_REGISTRY_ABI,
  PQ_VERIFIER_ABI,
} from "./abis.generated.ts";
import {
  type Authorization,
  expandedKeyOf,
  messageOf,
  valuesOf,
} from "./authorization.ts";
import { fromHex, hex } from "./hex.ts";
import { PUBLIC_KEY_BYTES } from "./mldsa.ts";
import type { KindName } from "./protocol.ts";

/** One call for a sender: always carries a zero native value. */
export interface PqCall {
  to: string;
  data: string;
  value: "0x0";
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const HASH = /^0x[0-9a-fA-F]{64}$/;

function build(
  abi: Abi,
  to: string,
  name: string,
  args: readonly AbiValue[],
): PqCall {
  if (!ADDRESS.test(to)) throw new Error("a call needs a contract address");
  return {
    to: to.toLowerCase(),
    data: encodeCall(abi, name, args),
    value: "0x0",
  };
}

function hash(value: string, what: string): string {
  if (!HASH.test(value)) throw new Error(`${what} must be 32 bytes of hex`);
  return value.toLowerCase();
}

// --- Keys and accounts ----------------------------------------------------------------------------------------------

/** Put a 1,952-byte public key in the registry (anyone may; the registry works out the form the verifier reads). */
export function registerCall(
  registry: string,
  publicKey: Uint8Array | string,
): PqCall {
  const bytes = typeof publicKey === "string" ? fromHex(publicKey) : publicKey;
  if (bytes.length !== PUBLIC_KEY_BYTES)
    throw new Error("a public key is 1,952 bytes");
  return build(PQ_REGISTRY_ABI, registry, "register", [hex(bytes)]);
}

/** Make an account (a clone of the pinned code) for these two keys; both must already be registered. */
export function createCall(
  factory: string,
  input: {
    ownerKeyHash: string;
    recoveryKeyHash: string;
    /** Seconds a recovery waits before it can finish. */
    recoveryDelay: number | bigint;
    salt: string;
  },
): PqCall {
  const delay = BigInt(input.recoveryDelay);
  if (delay < 0n || delay >= 1n << 64n)
    throw new Error("the recovery delay does not fit");
  return build(PQ_FACTORY_ABI, factory, "create", [
    hash(input.ownerKeyHash, "the owner key hash"),
    hash(input.recoveryKeyHash, "the recovery key hash"),
    delay,
    hash(input.salt, "the salt"),
  ]);
}

// --- Signed calls ---------------------------------------------------------------------------------------------------

function need(value: unknown, name: string): string {
  if (typeof value !== "string")
    throw new Error(`the authorization needs ${name}`);
  return value;
}

/**
 * The account call an authorization becomes. Refuses an authorization made for another account or kind, and one whose
 * message is not the encoding of its own fields (the account would refuse it too, after a transaction was paid for).
 * The signature itself is not checked here: `checkAuthorization` does that.
 */
function signedCall(
  account: string,
  auth: Authorization,
  expected: KindName,
): PqCall {
  if (auth.kind !== expected)
    throw new Error(`this is a ${auth.kind} authorization, not a ${expected}`);
  if (auth.account !== account.toLowerCase())
    throw new Error("this authorization was made for another account");
  if (hex(messageOf(auth)) !== auth.message)
    throw new Error(
      "the authorization's message is not the encoding of its fields",
    );
  const v = valuesOf(auth);
  const deadline = BigInt(v.deadline as number);
  const key = expandedKeyOf(auth);
  const sig = auth.signature;
  const a = (name: string, args: readonly AbiValue[]) =>
    build(PQ_ACCOUNT_ABI, account, name, [...args, key, sig]);
  switch (expected) {
    case "grant":
      return a("grant", [
        [
          need(v.grantId, "a grant id"),
          need(v.operatorKeyHash, "the agent's key hash"),
          need(v.token, "a token"),
          [...(v.recipients ?? [])],
          BigInt(v.maxPerPayment as bigint),
          BigInt(v.totalAllowance as bigint),
          BigInt(v.validAfter as number),
          BigInt(v.validUntil as number),
        ],
        deadline,
      ]);
    case "revoke":
      return a("revoke", [need(v.grantId, "a grant id"), deadline]);
    case "revokeAll":
      return a("revokeAll", [deadline]);
    case "rekeyGrant":
      return a("rekeyGrant", [
        need(v.grantId, "a grant id"),
        need(v.newOperatorKeyHash, "the new agent key hash"),
        deadline,
      ]);
    case "rotateOwner":
      return a("rotateOwner", [
        need(v.newOwnerKeyHash, "the new owner key hash"),
        deadline,
      ]);
    case "withdraw":
      return a("withdraw", [
        need(v.token, "a token"),
        need(v.to, "an address to pay"),
        BigInt(v.amount as bigint),
        deadline,
      ]);
    case "cancelRecovery":
      return a("cancelRecovery", [deadline]);
    case "scheduleRecoveryKey":
      return a("scheduleRecoveryKey", [
        need(v.newRecoveryKeyHash, "the new recovery key hash"),
        deadline,
      ]);
    case "pay":
      return a("pay", [
        need(v.grantId, "a grant id"),
        need(v.to, "an address to pay"),
        BigInt(v.amount as bigint),
        deadline,
      ]);
    case "initiateRecovery":
      return a("initiateRecovery", [
        need(v.newOwnerKeyHash, "the new owner key hash"),
        need(v.newRecoveryKeyHash, "the new recovery key hash"),
        deadline,
      ]);
  }
}

/** Give an agent a grant: the owner's signed `grant` (who may be paid, how much each time and in all, until when). */
export const grantCall = (account: string, auth: Authorization): PqCall =>
  signedCall(account, auth, "grant");
/** Take one grant back, for good. */
export const revokeCall = (account: string, auth: Authorization): PqCall =>
  signedCall(account, auth, "revoke");
/** Take every grant back at once (the account's epoch moves on). */
export const revokeAllCall = (account: string, auth: Authorization): PqCall =>
  signedCall(account, auth, "revokeAll");
/** Move a grant to another agent key. */
export const rekeyGrantCall = (account: string, auth: Authorization): PqCall =>
  signedCall(account, auth, "rekeyGrant");
/** Change the owner key. */
export const rotateOwnerCall = (account: string, auth: Authorization): PqCall =>
  signedCall(account, auth, "rotateOwner");
/** Take money out of the account to an address the owner names. */
export const withdrawCall = (account: string, auth: Authorization): PqCall =>
  signedCall(account, auth, "withdraw");
/** Stop a recovery that is waiting. */
export const cancelRecoveryCall = (
  account: string,
  auth: Authorization,
): PqCall => signedCall(account, auth, "cancelRecovery");
/** Announce a new recovery key (it takes over after the recovery wait). */
export const scheduleRecoveryKeyCall = (
  account: string,
  auth: Authorization,
): PqCall => signedCall(account, auth, "scheduleRecoveryKey");
/** The recovery key's signed start of a recovery to new owner and recovery keys. */
export const initiateRecoveryCall = (
  account: string,
  auth: Authorization,
): PqCall => signedCall(account, auth, "initiateRecovery");
/** The agent's signed payment under a grant. */
export const payCall = (account: string, auth: Authorization): PqCall =>
  signedCall(account, auth, "pay");

/** Make a scheduled recovery key take over once its wait is over (anyone). */
export const finalizeRecoveryKeyCall = (account: string): PqCall =>
  build(PQ_ACCOUNT_ABI, account, "finalizeRecoveryKey", []);
/** Finish a recovery once its wait is over (anyone). */
export const finalizeRecoveryCall = (account: string): PqCall =>
  build(PQ_ACCOUNT_ABI, account, "finalizeRecovery", []);

// --- Refusals -------------------------------------------------------------------------------------------------------

/**
 * Which of the contracts' own errors a failed call's data carries (`GrantNotLive`, `OverAllowance`, `KeyNotRegistered`
 * and the rest, from the account, the registry, the factory and the verifier), with its arguments by position; null for
 * anything else.
 */
export function pqRefusal(data: unknown) {
  return decodeRevert(
    [PQ_ACCOUNT_ABI, PQ_REGISTRY_ABI, PQ_FACTORY_ABI, PQ_VERIFIER_ABI],
    data,
  );
}
