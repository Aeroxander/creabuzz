/**
 * One signed instruction for the agent wallet, as plain data: which message, who signed it and the signature. Ported from
 * the `authorize` and `checkAuthorization` of GRIFT's `src/client.js` (MIT, Copyright (c) 2026 GRIFT contributors; see
 * contracts/pq/THIRD-PARTY.md). Unaudited, test networks only.
 *
 * Making one needs a key's 32-byte seed and nothing from the network except the account's epoch and the key's next
 * nonce, which the caller reads. An authorization holds no secret: it can be passed to any sender, and is good for
 * exactly the one call it names, until its deadline. The call it becomes is built in `pq-calls.ts`.
 */
import { fromHex, hex } from "./hex.ts";
import {
  expandKey,
  keyHashOf,
  publicKeyOf,
  sign,
  verify as verifyOffchain,
} from "./mldsa.ts";
import {
  contextFor,
  grantProblems,
  type KindName,
  type MessageValues,
  message,
  type Where,
} from "./protocol.ts";

/** What an authorization's `type` field says. */
export const AUTHORIZATION_TYPE = "grift.world/pq-account-authorization/v2";

/** The values of a message with every number as text, so an authorization can be saved as JSON. */
export type JsonValues = Readonly<Record<string, unknown>>;

/** A signed instruction for one account. */
export interface Authorization {
  readonly type: typeof AUTHORIZATION_TYPE;
  readonly chainId: number;
  /** The account, lowercase. */
  readonly account: string;
  readonly epoch: number;
  readonly kind: KindName;
  /** The signing key's next nonce, as text. */
  readonly nonce: string;
  /** The message's fields, numbers as text. Includes `deadline`. */
  readonly values: JsonValues;
  /** The signing key's hash (what the account stores). */
  readonly keyHash: string;
  /** The signing key's 1,952-byte public key, as `0x` hex. */
  readonly publicKey: string;
  /** The bytes that were signed, as `0x` hex. */
  readonly message: string;
  /** The 3,309-byte signature, as `0x` hex. */
  readonly signature: string;
}

const jsonable = (values: MessageValues): JsonValues =>
  JSON.parse(
    JSON.stringify(values, (_key, value) =>
      typeof value === "bigint" ? value.toString() : value,
    ),
  );

/**
 * Sign one message. `where` names the chain, the account and its epoch; `nonce` is the signing role's (or the grant's)
 * next nonce; `values.deadline` is the last second the account accepts the message (every kind has one). A grant the
 * contract would refuse is not signed. The signature is checked off chain before it is returned.
 */
export function authorize(
  seed: Uint8Array,
  where: Where,
  kind: KindName,
  nonce: bigint | number,
  values: MessageValues,
): Authorization {
  if (kind === "grant") {
    const bad = grantProblems(
      {
        grantId: values.grantId as string,
        operatorKeyHash: values.operatorKeyHash as string,
        token: values.token as string,
        recipients: values.recipients ?? [],
        maxPerPayment: values.maxPerPayment as bigint,
        totalAllowance: values.totalAllowance as bigint,
        validAfter: values.validAfter as number,
        validUntil: values.validUntil as number,
      },
      { account: where.account },
    );
    if (bad.length)
      throw new Error(`this grant would be refused: ${bad.join("; ")}`);
  }
  const bytes = message(where, kind, nonce, values);
  const publicKey = publicKeyOf(seed);
  const signature = sign(seed, bytes, contextFor(kind));
  if (!verifyOffchain(publicKey, bytes, contextFor(kind), signature))
    throw new Error("the signature just made does not verify");
  return {
    type: AUTHORIZATION_TYPE,
    chainId: Number(where.chainId),
    account: where.account.toLowerCase(),
    epoch: Number(where.epoch),
    kind,
    nonce: String(nonce),
    values: jsonable(values),
    keyHash: keyHashOf(publicKey),
    publicKey: hex(publicKey),
    message: hex(bytes),
    signature: hex(signature),
  };
}

/** The message values an authorization carries, with their numbers made exact again. */
export function valuesOf(auth: Authorization): MessageValues {
  const v = auth.values as Record<string, unknown>;
  const big = (x: unknown): bigint | undefined =>
    x === undefined ? undefined : BigInt(x as string | number);
  const num = (x: unknown): number | undefined =>
    x === undefined ? undefined : Number(x);
  return {
    deadline: num(v.deadline),
    grantId: v.grantId as string | undefined,
    token: v.token as string | undefined,
    to: v.to as string | undefined,
    amount: big(v.amount),
    newOperatorKeyHash: v.newOperatorKeyHash as string | undefined,
    newOwnerKeyHash: v.newOwnerKeyHash as string | undefined,
    newRecoveryKeyHash: v.newRecoveryKeyHash as string | undefined,
    operatorKeyHash: v.operatorKeyHash as string | undefined,
    recipients: v.recipients as readonly string[] | undefined,
    maxPerPayment: big(v.maxPerPayment),
    totalAllowance: big(v.totalAllowance),
    validAfter: num(v.validAfter),
    validUntil: num(v.validUntil),
  };
}

/** The message an authorization's fields give: what its signature must be over. */
export function messageOf(auth: Authorization): Uint8Array {
  return message(
    { chainId: auth.chainId, account: auth.account, epoch: auth.epoch },
    auth.kind,
    BigInt(auth.nonce),
    valuesOf(auth),
  );
}

/**
 * Check an authorization off chain: the message is what its fields say, the key hash is the key's, and the signature is
 * the key's over that message. `ok: false` says which of the three failed.
 */
export function checkAuthorization(
  auth: Authorization,
): { ok: true } | { ok: false; why: string } {
  let bytes: Uint8Array;
  try {
    bytes = messageOf(auth);
  } catch {
    return { ok: false, why: "the message cannot be built from its fields" };
  }
  if (hex(bytes) !== auth.message)
    return { ok: false, why: "the message is not the encoding of the fields" };
  let publicKey: Uint8Array;
  try {
    publicKey = fromHex(auth.publicKey);
    if (keyHashOf(publicKey) !== auth.keyHash)
      return { ok: false, why: "the key hash is not the key's" };
  } catch {
    return { ok: false, why: "the key is not a public key" };
  }
  if (
    !verifyOffchain(
      publicKey,
      bytes,
      contextFor(auth.kind),
      fromHex(auth.signature),
    )
  )
    return { ok: false, why: "the signature does not verify" };
  return { ok: true };
}

/** The account's on-chain form of the signing key (38,112 bytes), as `0x` hex: the `key` argument of every signed call. */
export function expandedKeyOf(auth: Authorization): string {
  return hex(expandKey(fromHex(auth.publicKey)));
}
