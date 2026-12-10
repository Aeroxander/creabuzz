/**
 * What each key signs for the agent wallet, exactly as the account contract defines it
 * (`contracts/pq/src/PQAccount.sol`, docs/next-version/PQ-AGENT-WALLET.md).
 *
 * Ported from the pure parts of GRIFT's `src/protocol.js` (MIT, Copyright (c) 2026 GRIFT contributors; see
 * contracts/pq/THIRD-PARTY.md). Pure: no key, no network. A signer builds its message HERE, from the fields it was
 * shown, and never signs bytes someone else handed it; the chain is asked only for the epoch and the nonce, and a wrong
 * answer to those can only produce a signature the account rejects.
 *
 * Every signed message carries a deadline in its envelope, and the domain and the contexts carry the version, so a
 * signature made for another version, account, chain, epoch or kind of message does not verify.
 */
import { encodeParameters } from "../launchpad/evmAbi.ts";
import type { AbiType, AbiValue } from "../launchpad/evmAbi.ts";
import { fromHex, keccak, utf8 } from "./hex.ts";

/** The protocol's name and version; it is hashed into every message and written into every signing context. */
export const VERSION = "grift.world/pq-account/v2";
/** Keccak-256 of {@link VERSION}: the first word of every signed message. */
export const DOMAIN = keccak(utf8(VERSION));

/** The signing context of each role (FIPS 204 context strings). */
export const CTX = Object.freeze({
  owner: utf8(`${VERSION}/owner`),
  operator: utf8(`${VERSION}/operator`),
  recovery: utf8(`${VERSION}/recovery`),
});

/** The number each kind of message carries in its envelope. */
export const KIND = Object.freeze({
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
});

/** The name of a kind of message. */
export type KindName = keyof typeof KIND;
/** Which key signs a kind of message. */
export type Role = keyof typeof CTX;

/** Which role signs each kind: the founder's owner key, the agent's operator key, or the recovery key. */
export const ROLE_OF_KIND: Readonly<Record<KindName, Role>> = Object.freeze({
  grant: "owner",
  revoke: "owner",
  revokeAll: "owner",
  rekeyGrant: "owner",
  rotateOwner: "owner",
  withdraw: "owner",
  cancelRecovery: "owner",
  scheduleRecoveryKey: "owner",
  pay: "operator",
  initiateRecovery: "recovery",
});

/** The most recipients one grant may list. */
export const MAX_RECIPIENTS = 16;
/** The shortest recovery delay the factory accepts, in seconds. */
export const MIN_RECOVERY_DELAY = 60;
/** The longest recovery delay the factory accepts, in seconds. */
export const MAX_RECOVERY_DELAY = 90 * 86400;

/** A grant as the founder writes it: who may be paid, how much per payment and in all, and the window. */
export interface GrantParams {
  readonly grantId: string;
  readonly operatorKeyHash: string;
  readonly token: string;
  readonly recipients: readonly string[];
  readonly maxPerPayment: bigint | number | string;
  readonly totalAllowance: bigint | number | string;
  readonly validAfter: number;
  readonly validUntil: number;
}

/** A grant with its numbers made exact. */
export interface NormalGrant {
  readonly grantId: string;
  readonly operatorKeyHash: string;
  readonly token: string;
  readonly recipients: string[];
  readonly maxPerPayment: bigint;
  readonly totalAllowance: bigint;
  readonly validAfter: number;
  readonly validUntil: number;
}

/** What the signed message names: the chain, the account and the account's epoch. */
export interface Where {
  readonly chainId: number | bigint;
  readonly account: string;
  readonly epoch: number;
}

/** The values a message is built from: its own fields and the deadline (the last second the account accepts it). */
export interface MessageValues {
  readonly deadline?: number | bigint | string;
  readonly grantId?: string;
  readonly token?: string;
  readonly to?: string;
  readonly amount?: bigint | number | string;
  readonly newOperatorKeyHash?: string;
  readonly newOwnerKeyHash?: string;
  readonly newRecoveryKeyHash?: string;
  readonly operatorKeyHash?: string;
  readonly recipients?: readonly string[];
  readonly maxPerPayment?: bigint | number | string;
  readonly totalAllowance?: bigint | number | string;
  readonly validAfter?: number;
  readonly validUntil?: number;
}

const GRANT_TYPE: AbiType = {
  tuple: [
    "bytes32",
    "bytes32",
    "address",
    { array: "address" },
    "uint128",
    "uint128",
    "uint48",
    "uint48",
  ],
};

function need<T>(value: T | undefined, name: string): T {
  if (value === undefined || value === null)
    throw new Error(`the message needs ${name}`);
  return value;
}

function enc(types: readonly AbiType[], values: readonly AbiValue[]): string {
  return encodeParameters(types, values);
}

/** A grant with its numbers made exact; the shape the contract's `GrantParams` has. */
export function normalizeGrant(p: GrantParams): NormalGrant {
  return {
    grantId: p.grantId,
    operatorKeyHash: p.operatorKeyHash,
    token: p.token,
    recipients: [...p.recipients],
    maxPerPayment: BigInt(p.maxPerPayment),
    totalAllowance: BigInt(p.totalAllowance),
    validAfter: Number(p.validAfter),
    validUntil: Number(p.validUntil),
  };
}

/** The `fields` of each kind of message, exactly as the contract encodes them. */
export const FIELDS: Readonly<Record<KindName, (v: MessageValues) => string>> =
  Object.freeze({
    grant: (v) => {
      const g = normalizeGrant({
        grantId: need(v.grantId, "grantId"),
        operatorKeyHash: need(v.operatorKeyHash, "operatorKeyHash"),
        token: need(v.token, "token"),
        recipients: need(v.recipients, "recipients"),
        maxPerPayment: need(v.maxPerPayment, "maxPerPayment"),
        totalAllowance: need(v.totalAllowance, "totalAllowance"),
        validAfter: need(v.validAfter, "validAfter"),
        validUntil: need(v.validUntil, "validUntil"),
      });
      return enc(
        [GRANT_TYPE],
        [
          [
            g.grantId,
            g.operatorKeyHash,
            g.token,
            g.recipients,
            g.maxPerPayment,
            g.totalAllowance,
            BigInt(g.validAfter),
            BigInt(g.validUntil),
          ],
        ],
      );
    },
    revoke: (v) => enc(["bytes32"], [need(v.grantId, "grantId")]),
    revokeAll: () => "0x",
    rekeyGrant: (v) =>
      enc(
        ["bytes32", "bytes32"],
        [
          need(v.grantId, "grantId"),
          need(v.newOperatorKeyHash, "newOperatorKeyHash"),
        ],
      ),
    rotateOwner: (v) =>
      enc(["bytes32"], [need(v.newOwnerKeyHash, "newOwnerKeyHash")]),
    withdraw: (v) =>
      enc(
        ["address", "address", "uint256"],
        [
          need(v.token, "token"),
          need(v.to, "to"),
          BigInt(need(v.amount, "amount")),
        ],
      ),
    cancelRecovery: () => "0x",
    scheduleRecoveryKey: (v) =>
      enc(["bytes32"], [need(v.newRecoveryKeyHash, "newRecoveryKeyHash")]),
    pay: (v) =>
      enc(
        ["bytes32", "address", "address", "uint128"],
        [
          need(v.grantId, "grantId"),
          need(v.token, "token"),
          need(v.to, "to"),
          BigInt(need(v.amount, "amount")),
        ],
      ),
    initiateRecovery: (v) =>
      enc(
        ["bytes32", "bytes32"],
        [
          need(v.newOwnerKeyHash, "newOwnerKeyHash"),
          need(v.newRecoveryKeyHash, "newRecoveryKeyHash"),
        ],
      ),
  });

/**
 * The bytes a key signs: `abi.encode(DOMAIN, chainId, account, epoch, kind, nonce, deadline, fields)`. `where` names the
 * chain, the account and its epoch; `values.deadline` is the last second (unix time) at which the account accepts the
 * message.
 */
export function message(
  where: Where,
  kindName: KindName,
  nonce: bigint | number,
  values: MessageValues,
): Uint8Array {
  const kind = KIND[kindName];
  if (!kind) throw new Error(`no such kind of message: ${kindName}`);
  const deadline = Number(values?.deadline);
  if (!Number.isSafeInteger(deadline) || deadline <= 0 || deadline >= 2 ** 48)
    throw new Error("every signed message needs a deadline (unix seconds)");
  const fields = FIELDS[kindName](values);
  return fromHex(
    enc(
      [
        "bytes32",
        "uint256",
        "address",
        "uint32",
        "uint8",
        "uint64",
        "uint48",
        "bytes",
      ],
      [
        DOMAIN,
        BigInt(where.chainId),
        where.account,
        BigInt(where.epoch),
        BigInt(kind),
        BigInt(nonce),
        BigInt(deadline),
        fields,
      ],
    ),
  );
}

/** The signing context of a kind of message. */
export function contextFor(kindName: KindName): Uint8Array {
  return CTX[ROLE_OF_KIND[kindName]];
}

/** What the contract knows about the account, to catch more refusals before signing. */
export interface GrantContext {
  readonly account?: string;
  readonly ownerKeyHash?: string;
  readonly recoveryKeyHash?: string;
}

const HASH_RE = /^0x[0-9a-f]{64}$/i;
const ADDRESS_RE = /^0x[0-9a-f]{40}$/i;
const ZERO_HASH_RE = /^0x0{64}$/;
const ZERO_ADDRESS_RE = /^0x0{40}$/i;

/** What the contract itself would refuse in a grant, said before anyone signs it. Empty when there is nothing to refuse. */
export function grantProblems(
  p: GrantParams,
  context: GrantContext = {},
): string[] {
  const { account, ownerKeyHash, recoveryKeyHash } = context;
  const out: string[] = [];
  if (!HASH_RE.test(p.grantId || "") || ZERO_HASH_RE.test(p.grantId))
    out.push("grantId must be 32 non-zero bytes");
  if (
    !HASH_RE.test(p.operatorKeyHash || "") ||
    ZERO_HASH_RE.test(p.operatorKeyHash)
  )
    out.push("operatorKeyHash must be 32 non-zero bytes");
  if (ownerKeyHash && p.operatorKeyHash === ownerKeyHash)
    out.push("the operator key is the owner key");
  if (recoveryKeyHash && p.operatorKeyHash === recoveryKeyHash)
    out.push("the operator key is the recovery key");
  if (!ADDRESS_RE.test(p.token || "") || ZERO_ADDRESS_RE.test(p.token))
    out.push("token must be an address");
  if (account && p.token?.toLowerCase() === account.toLowerCase())
    out.push("the token is the account itself");
  const r = p.recipients || [];
  if (r.length === 0 || r.length > MAX_RECIPIENTS)
    out.push(`between 1 and ${MAX_RECIPIENTS} recipients`);
  if (new Set(r.map((x) => x.toLowerCase())).size !== r.length)
    out.push("a recipient is listed twice");
  if (r.some((x) => !ADDRESS_RE.test(x) || ZERO_ADDRESS_RE.test(x)))
    out.push("a recipient is not an address");
  if (account && r.some((x) => x.toLowerCase() === account.toLowerCase()))
    out.push("the account is its own recipient");
  let max: bigint | undefined;
  let total: bigint | undefined;
  try {
    max = BigInt(p.maxPerPayment);
    total = BigInt(p.totalAllowance);
  } catch {
    out.push("limits must be integers of token units");
  }
  if (max !== undefined && total !== undefined) {
    if (max <= 0n) out.push("maxPerPayment must be above zero");
    if (max > total) out.push("maxPerPayment is above totalAllowance");
    if (total >= 1n << 128n) out.push("totalAllowance does not fit 128 bits");
  }
  if (
    !(
      Number.isSafeInteger(Number(p.validAfter)) &&
      Number.isSafeInteger(Number(p.validUntil))
    ) ||
    Number(p.validUntil) < Number(p.validAfter)
  )
    out.push("validUntil is before validAfter");
  return out;
}
