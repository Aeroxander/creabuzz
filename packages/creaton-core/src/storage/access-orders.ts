/**
 * The signed buy, in code (docs/next-version/OPERATOR-RENEWALS.md, section 8): a buyer who holds only the dollar (a chain
 * whose gas is paid in ETH cannot be paid for with it) signs an **order** with their wallet, and anyone, a relayer, submits it
 * to `AccessOrders.fill` and pays the gas. The dollars still come out of the buyer's own allowance to the sales contract, and
 * everything the buyer signed stays what they signed: the recipient, the kind, the plan, both ceilings, the deadline and the
 * nonce.
 *
 * This file makes the order (`buildOrder`), the typed data a wallet signs (`orderTypedData`, for `eth_signTypedData_v4`), its
 * digest (`orderDigest`), the optional EIP-2612 permit that gives the first allowance without gas (`orderPermitTypedData`,
 * `permitValue`), the permit that stops renewals without gas (`stopRenewalsPermitTypedData`), the nonce arithmetic and the
 * call a relayer sends (`fillCalldata`). The digests are held to `test-fixtures/access-orders.json`, which the Solidity test of
 * `AccessOrders` reads too.
 *
 * **The clock.** The contract's `now` is the chain's own `block.timestamp`, which on a rollup can differ from the device's clock
 * by hours. So `buildOrder` and `stopRenewalsPermitTypedData` take `chainNow`, the timestamp of the latest block the caller read
 * from the chain, and never read `Date.now()`. Reading the block is the wallet layer's job.
 *
 * Pure: no chain, no clock, no wallet. Alias-free on purpose: `access-orders.test.mjs` drives it under `node --test`.
 */

import { keccak_256 } from "@noble/hashes/sha3.js";
import {
  bytesToHex,
  concatBytes,
  hexToBytes,
  utf8ToBytes,
} from "@noble/hashes/utils.js";

import { recoverWallet } from "../account/wallet-proof.ts";
import {
  type AbiType,
  type AbiValue,
  encodeFunctionData,
  encodeParameters,
  keccak256Hex,
  ZERO_ADDRESS,
} from "../launchpad/evmAbi.ts";
import { isItemNumber } from "./access-ids.ts";

// --- Constants ---------------------------------------------------------------------------------------------------------------

/** The EIP-712 type of an order, exactly as `AccessOrders.ORDER_TYPE` spells it. Wallets show these field names. */
export const ORDER_TYPE =
  "Order(address buyer,uint8 kind,bytes32 plan,uint32 number,uint8 scope,uint8 months,address to,uint256 maxPrice,uint16 maxCutBps,uint256 nonce,uint64 deadline)";
/** The EIP-712 domain name of `AccessOrders`. */
export const ORDER_DOMAIN_NAME = "Creaton Orders";
/** The EIP-712 domain version of `AccessOrders`. */
export const ORDER_DOMAIN_VERSION = "1";
/** The EIP-2612 type of a permit. */
export const PERMIT_TYPE =
  "Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)";
const DOMAIN_TYPE =
  "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)";

/** What an order buys: 1 one post, 2 a pass, 3 a subscription, 4 months of a subscription for someone else. */
export const ORDER_KINDS = { item: 1, pass: 2, subscribe: 3, gift: 4 } as const;
/** The name of a kind. */
export type OrderKindName = keyof typeof ORDER_KINDS;
/** The furthest ahead of the chain's clock a deadline may be, in seconds (`AccessOrders.MAX_TTL`). */
export const MAX_ORDER_TTL = 86_400;
/** How long the app lets an order live: 30 minutes. A buyer without ETH cannot cancel it, so it is kept short. */
export const DEFAULT_ORDER_TTL = 1_800;
/** The most months of a gift. */
export const MAX_GIFT_MONTHS = 12;
/** The months of pulls a signed subscription's permit covers: the first month and a year of renewals (section 8.3). */
export const SUBSCRIPTION_PERMIT_MONTHS = 12;
/** The highest `scope` of a pass: 0 so far, 1 so far plus a year, 2 forever. */
export const MAX_PASS_SCOPE = 2;
/** The largest number a `uint256` holds. */
export const MAX_UINT256 = (1n << 256n) - 1n;

const ORDER_FIELDS = [
  { name: "buyer", type: "address" },
  { name: "kind", type: "uint8" },
  { name: "plan", type: "bytes32" },
  { name: "number", type: "uint32" },
  { name: "scope", type: "uint8" },
  { name: "months", type: "uint8" },
  { name: "to", type: "address" },
  { name: "maxPrice", type: "uint256" },
  { name: "maxCutBps", type: "uint16" },
  { name: "nonce", type: "uint256" },
  { name: "deadline", type: "uint64" },
] as const;
const PERMIT_FIELDS = [
  { name: "owner", type: "address" },
  { name: "spender", type: "address" },
  { name: "value", type: "uint256" },
  { name: "nonce", type: "uint256" },
  { name: "deadline", type: "uint256" },
] as const;
const DOMAIN_FIELDS = [
  { name: "name", type: "string" },
  { name: "version", type: "string" },
  { name: "chainId", type: "uint256" },
  { name: "verifyingContract", type: "address" },
] as const;

// --- Types ---------------------------------------------------------------------------------------------------------------------

/** A signed buy, as `AccessOrders.Order` holds it. Every field is signed. */
export interface Order {
  /** The payer and the signer. Never the zero address. */
  buyer: string;
  /** 1 item, 2 pass, 3 subscribe, 4 gift (`ORDER_KINDS`). */
  kind: number;
  /** The plan's key, 32 bytes of hex. */
  plan: string;
  /** The post, for an item; 0 otherwise. */
  number: number;
  /** What a pass reaches (0 to 2), for a pass; 0 otherwise. */
  scope: number;
  /** Months (1 to 12), for a gift; 0 otherwise. */
  months: number;
  /** Who gets it. Never zero; for a subscription it is the buyer. */
  to: string;
  /** The most the buyer will pay (per month for a gift or a subscription), in the dollar's smallest unit. */
  maxPrice: bigint;
  /** The most the platform, key and storage parts may add up to, in basis points of the price. */
  maxCutBps: number;
  /** Unordered nonce: word `nonce >> 8`, bit `nonce & 255`. */
  nonce: bigint;
  /** The last second (chain time) the order may be filled. */
  deadline: number;
}

/** The EIP-712 domain: the chain and the contract a signature is good for, and nothing else. */
export interface TypedDomain {
  name: string;
  version: string;
  chainId: number;
  verifyingContract: string;
}

/** Typed data in the shape `eth_signTypedData_v4` takes. Integers wider than 32 bits are decimal strings so it survives JSON. */
export interface TypedData {
  types: Record<string, readonly { name: string; type: string }[]>;
  primaryType: string;
  domain: TypedDomain;
  message: Record<string, string | number>;
}

/** The refusals of this file, named like the contract's errors so one sentence table serves both. */
export type OrderErrorCode = "BadOrder" | "DeadlineTooFar" | "Expired";

/** An order that cannot be made or signed. `code` is the contract's name for the same problem. */
export class OrderError extends Error {
  readonly code: OrderErrorCode;
  constructor(code: OrderErrorCode, message: string) {
    super(message);
    this.name = "OrderError";
    this.code = code;
  }
}

function bad(message: string): never {
  throw new OrderError("BadOrder", message);
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const WORD_32 = /^0x[0-9a-fA-F]{64}$/;

function wholeUint(value: unknown, bits: number, what: string): bigint {
  if (
    (typeof value !== "bigint" && !Number.isSafeInteger(value)) ||
    BigInt(value as number | bigint) < 0n ||
    BigInt(value as number | bigint) >= 1n << BigInt(bits)
  )
    bad(`${what} is a whole number that fits ${bits} bits`);
  return BigInt(value as number | bigint);
}

// --- The rules of an order (what `AccessOrders._checkFields` refuses) ------------------------------------------------------------

/**
 * Throws `OrderError("BadOrder")` for an order the contract would refuse before reading the signature: a buyer or recipient
 * that is zero, an unknown kind, a field out of its size, and a field a kind does not use that is not zero (an item uses
 * `number` and `to`; a pass `scope` and `to`; a subscription nothing else and `to` is the buyer; a gift `months` 1 to 12 and
 * `to`). The deadline's distance from the chain's clock is not checked here: `buildOrder` does it from `chainNow`.
 */
export function checkOrder(order: Order): void {
  if (!ADDRESS.test(order.buyer) || order.buyer.toLowerCase() === ZERO_ADDRESS)
    bad("the buyer must be an address and not zero");
  if (!ADDRESS.test(order.to) || order.to.toLowerCase() === ZERO_ADDRESS)
    bad("the recipient must be an address and not zero");
  if (!WORD_32.test(order.plan)) bad("the plan's key is 32 bytes of hex");
  wholeUint(order.kind, 8, "the kind");
  wholeUint(order.number, 32, "the number");
  wholeUint(order.scope, 8, "the scope");
  wholeUint(order.months, 8, "the months");
  wholeUint(order.maxPrice, 256, "the highest price");
  wholeUint(order.maxCutBps, 16, "the highest cut");
  wholeUint(order.nonce, 256, "the nonce");
  wholeUint(order.deadline, 64, "the deadline");
  const { kind } = order;
  if (kind === ORDER_KINDS.item) {
    if (order.scope !== 0 || order.months !== 0)
      bad("an item has no scope and no months");
  } else if (kind === ORDER_KINDS.pass) {
    if (order.number !== 0 || order.months !== 0)
      bad("a pass has no number and no months");
    if (order.scope > MAX_PASS_SCOPE) bad("that pass does not exist");
  } else if (kind === ORDER_KINDS.subscribe) {
    if (order.number !== 0 || order.scope !== 0 || order.months !== 0)
      bad("a subscription has no number, scope or months");
    if (order.to.toLowerCase() !== order.buyer.toLowerCase())
      bad("a subscription is for the buyer");
  } else if (kind === ORDER_KINDS.gift) {
    if (order.number !== 0 || order.scope !== 0)
      bad("a gift has no number and no scope");
    if (order.months < 1 || order.months > MAX_GIFT_MONTHS)
      bad("a gift is 1 to 12 months");
  } else {
    bad("that kind of order does not exist");
  }
}

/** What `buildOrder` takes. Give only the fields the kind uses: one it does not use is refused, never ignored. */
export interface BuildOrderInput {
  /** The signer and payer. */
  buyer: string;
  /** What to buy. */
  kind: OrderKindName;
  /** The plan's key. */
  plan: string;
  /** The post (item only). */
  number?: number;
  /** The pass (pass only): 0 so far, 1 so far plus a year, 2 forever. */
  scope?: number;
  /** The months (gift only). */
  months?: number;
  /** Who gets it. Defaults to the buyer for an item, a pass and a subscription; a gift needs it. */
  to?: string;
  /** The most to pay (per month for a gift or a subscription): the price the buyer was shown. */
  maxPrice: bigint;
  /** The most the platform, key and storage parts may add up to, in basis points: the cut the buyer was shown. */
  maxCutBps: number;
  /** A nonce no earlier order of this buyer used (`firstFreeNonce`). */
  nonce: bigint;
  /** The timestamp of the latest block, in seconds, as the caller read it from the chain. **Not the device's clock.** */
  chainNow: number;
  /** How long the order lives, in seconds, from `chainNow`. Defaults to 30 minutes; at most one day. */
  ttl?: number;
}

/**
 * Make an order, or throw `OrderError` before any wallet prompt: every rule of `checkOrder`, a price above zero, an item number
 * a post can have, and a deadline `chainNow + ttl` that the contract will take (`ttl` from 1 second to one day). It never reads
 * the device's clock: the deadline is built from `chainNow` alone.
 */
export function buildOrder(input: BuildOrderInput): Order {
  const ttl = input.ttl ?? DEFAULT_ORDER_TTL;
  if (!Number.isSafeInteger(ttl) || ttl < 1)
    bad("an order lives at least a second");
  if (ttl > MAX_ORDER_TTL)
    throw new OrderError(
      "DeadlineTooFar",
      "an order can be signed for at most one day",
    );
  if (!Number.isSafeInteger(input.chainNow) || input.chainNow <= 0)
    bad("the chain's time is a whole number of seconds");
  const kind = ORDER_KINDS[input.kind];
  if (kind === undefined) bad("that kind of order does not exist");
  const to =
    input.to ??
    (input.kind === "gift"
      ? bad("a gift needs the person it is for")
      : input.buyer);
  const order: Order = {
    buyer: input.buyer,
    kind,
    plan: input.plan.toLowerCase(),
    number: input.number ?? 0,
    scope: input.scope ?? 0,
    months: input.months ?? 0,
    to,
    maxPrice: input.maxPrice,
    maxCutBps: input.maxCutBps,
    nonce: input.nonce,
    deadline: input.chainNow + ttl,
  };
  checkOrder(order);
  if (order.maxPrice <= 0n) bad("the highest price must be above zero");
  if (kind === ORDER_KINDS.item && !isItemNumber(order.number))
    bad("that post number does not exist");
  return order;
}

// --- Typed data and digests --------------------------------------------------------------------------------------------------

/** The domain of `AccessOrders` on a chain: the one a buyer's signature is good for. */
export function orderDomain(
  chainId: number,
  verifyingContract: string,
): TypedDomain {
  if (!Number.isSafeInteger(chainId) || chainId <= 0)
    bad("a chain id is a whole number above zero");
  if (!ADDRESS.test(verifyingContract))
    bad("the verifying contract must be an address");
  return {
    name: ORDER_DOMAIN_NAME,
    version: ORDER_DOMAIN_VERSION,
    chainId,
    verifyingContract: verifyingContract.toLowerCase(),
  };
}

const keccakText = (text: string): string =>
  `0x${bytesToHex(keccak_256(utf8ToBytes(text)))}`;

/** The EIP-712 domain separator of `domain`. */
export function domainSeparator(domain: TypedDomain): string {
  return keccak256Hex(
    encodeParameters(
      ["bytes32", "bytes32", "bytes32", "uint256", "address"],
      [
        keccakText(DOMAIN_TYPE),
        keccakText(domain.name),
        keccakText(domain.version),
        BigInt(domain.chainId),
        domain.verifyingContract,
      ],
    ),
  );
}

const withDomain = (separator: string, structHash: string): string =>
  `0x${bytesToHex(
    keccak_256(
      concatBytes(
        Uint8Array.of(0x19, 0x01),
        hexToBytes(separator.slice(2)),
        hexToBytes(structHash.slice(2)),
      ),
    ),
  )}`;

/** The hash of the order's fields (`AccessOrders._digest` before the domain). Throws `OrderError` for a malformed order. */
export function orderStructHash(order: Order): string {
  checkOrder(order);
  return keccak256Hex(
    encodeParameters(
      [
        "bytes32",
        "address",
        "uint8",
        "bytes32",
        "uint32",
        "uint8",
        "uint8",
        "address",
        "uint256",
        "uint16",
        "uint256",
        "uint64",
      ],
      [
        keccakText(ORDER_TYPE),
        order.buyer,
        BigInt(order.kind),
        order.plan,
        BigInt(order.number),
        BigInt(order.scope),
        BigInt(order.months),
        order.to,
        order.maxPrice,
        BigInt(order.maxCutBps),
        order.nonce,
        BigInt(order.deadline),
      ],
    ),
  );
}

/**
 * The digest the buyer signs for `order` in `domain`, as `AccessOrders.hashOrder` computes it. Throws `OrderError` for a
 * malformed order.
 */
export function orderDigest(order: Order, domain: TypedDomain): string {
  return withDomain(domainSeparator(domain), orderStructHash(order));
}

/**
 * The typed data a wallet signs for `order` (`eth_signTypedData_v4`). The field names are the contract's, in its order, and a
 * wallet shows them. Throws `OrderError` for a malformed order, so a bad order never reaches a wallet prompt.
 */
export function orderTypedData(order: Order, domain: TypedDomain): TypedData {
  checkOrder(order);
  return {
    types: { EIP712Domain: DOMAIN_FIELDS, Order: ORDER_FIELDS },
    primaryType: "Order",
    domain,
    message: {
      buyer: order.buyer,
      kind: order.kind,
      plan: order.plan,
      number: order.number,
      scope: order.scope,
      months: order.months,
      to: order.to,
      maxPrice: order.maxPrice.toString(),
      maxCutBps: order.maxCutBps,
      nonce: order.nonce.toString(),
      deadline: String(order.deadline),
    },
  };
}

/**
 * The account a 65-byte signature of `order` recovers to (an account's signature, not a smart wallet's). Compare it with the
 * buyer before sending: a wallet that signed with another account makes an order the contract would refuse. Throws when the
 * signature is not 65 bytes.
 */
export function recoverOrderSigner(
  order: Order,
  domain: TypedDomain,
  signature: string,
): string {
  return recoverWallet(
    hexToBytes(orderDigest(order, domain).slice(2)),
    signature,
  );
}

// --- Nonces -----------------------------------------------------------------------------------------------------------------------

/** Where a nonce lives: its word, its bit and the mask that cancels it (`invalidateNonces(word, mask)`). */
export interface NonceSlot {
  word: bigint;
  bit: number;
  mask: bigint;
}

/** The word and bit of a nonce: `nonce >> 8` and `nonce & 255`. */
export function nonceWordAndBit(nonce: bigint): NonceSlot {
  wholeUint(nonce, 256, "the nonce");
  const bit = Number(nonce & 255n);
  return { word: nonce >> 8n, bit, mask: 1n << BigInt(bit) };
}

/**
 * The lowest nonce of word `wordIndex` that the chain's `nonceWord` bits and the orders already signed but not yet filled
 * (`reserved`) have not used, or `null` when all 256 are used. Keeping nonces in one word keeps each fill's first write cheap.
 */
export function firstFreeNonce(
  usedBits: bigint,
  wordIndex = 0n,
  reserved: Iterable<bigint> = [],
): bigint | null {
  wholeUint(usedBits, 256, "the used bits");
  wholeUint(wordIndex, 248, "the word");
  let used = usedBits;
  for (const nonce of reserved) {
    const slot = nonceWordAndBit(nonce);
    if (slot.word === wordIndex) used |= slot.mask;
  }
  for (let bit = 0n; bit < 256n; bit += 1n) {
    if (((used >> bit) & 1n) === 0n) return (wordIndex << 8n) | bit;
  }
  return null;
}

// --- Permits ----------------------------------------------------------------------------------------------------------------------

/**
 * What the dollar needs to let the sales contract pull for `order`, in the dollar's smallest unit: the price for an item or a
 * pass, the price of every month for a gift, and the first month plus a year of renewals (12 months) for a subscription.
 */
export function orderAllowanceNeeded(order: Order): bigint {
  checkOrder(order);
  const months =
    order.kind === ORDER_KINDS.gift
      ? BigInt(order.months)
      : order.kind === ORDER_KINDS.subscribe
        ? BigInt(SUBSCRIPTION_PERMIT_MONTHS)
        : 1n;
  const needed = order.maxPrice * months;
  return needed > MAX_UINT256 ? MAX_UINT256 : needed;
}

/**
 * The value to sign in a permit: the allowance the buyer has now **plus** what the order needs, capped at 2^256 - 1. Never a
 * bare price: an EIP-2612 permit sets the allowance, it does not add to it, and the allowance is shared by every plan the buyer
 * pays, so signing only the price would shrink it and starve their other renewals. (The contract applies a permit only when it
 * raises the allowance, so a value that does not is skipped, not harmful.) Throws for a negative allowance or a need that is
 * not above zero (to take an allowance away, use `stopRenewalsPermitTypedData`).
 */
export function permitValue(
  currentAllowance: bigint,
  amountNeeded: bigint,
): bigint {
  wholeUint(currentAllowance, 256, "the allowance");
  if (typeof amountNeeded !== "bigint" || amountNeeded <= 0n)
    bad("the amount needed is a whole number above zero");
  wholeUint(amountNeeded, 256, "the amount needed");
  const total = currentAllowance + amountNeeded;
  return total > MAX_UINT256 ? MAX_UINT256 : total;
}

/** The dollar's own EIP-712 domain, as its `eip712Domain()` or `name()` and `version()` give it: a permit is signed in this one. */
export type TokenDomain = TypedDomain;

/** What a permit is made of. */
export interface PermitInput {
  /** The dollar's domain (name, version, chain, its address). */
  token: TokenDomain;
  /** The buyer, who owns the dollars. */
  owner: string;
  /** The sales contract: the one that pulls. Not `AccessOrders`. */
  spender: string;
  /** The allowance to set. */
  value: bigint;
  /** The dollar's own permit nonce for `owner` (`nonces(owner)`). */
  nonce: bigint;
  /** When the permit expires, in seconds. */
  deadline: number;
}

/** The typed data of an EIP-2612 permit (`eth_signTypedData_v4`). */
export function permitTypedData(input: PermitInput): TypedData {
  if (!ADDRESS.test(input.owner)) bad("the owner must be an address");
  if (!ADDRESS.test(input.spender)) bad("the spender must be an address");
  wholeUint(input.value, 256, "the value");
  wholeUint(input.nonce, 256, "the permit nonce");
  wholeUint(input.deadline, 64, "the deadline");
  return {
    types: { EIP712Domain: DOMAIN_FIELDS, Permit: PERMIT_FIELDS },
    primaryType: "Permit",
    domain: input.token,
    message: {
      owner: input.owner,
      spender: input.spender,
      value: input.value.toString(),
      nonce: input.nonce.toString(),
      deadline: String(input.deadline),
    },
  };
}

/** The digest a wallet signs for a permit. */
export function permitDigest(input: PermitInput): string {
  permitTypedData(input);
  return withDomain(
    domainSeparator(input.token),
    keccak256Hex(
      encodeParameters(
        ["bytes32", "address", "address", "uint256", "uint256", "uint256"],
        [
          keccakText(PERMIT_TYPE),
          input.owner,
          input.spender,
          input.value,
          input.nonce,
          BigInt(input.deadline),
        ],
      ),
    ),
  );
}

/**
 * The permit that goes with `order`: it raises the buyer's allowance to the allowance now plus what the order needs
 * (`permitValue`), and it expires with the order (the contract skips a permit that outlives its order).
 */
export function orderPermitTypedData(input: {
  order: Order;
  token: TokenDomain;
  spender: string;
  currentAllowance: bigint;
  tokenNonce: bigint;
}): TypedData {
  return permitTypedData({
    token: input.token,
    owner: input.order.buyer,
    spender: input.spender,
    value: permitValue(
      input.currentAllowance,
      orderAllowanceNeeded(input.order),
    ),
    nonce: input.tokenNonce,
    deadline: input.order.deadline,
  });
}

/**
 * The permit that stops every renewal that uses this wallet's allowance, without gas (section 8.7): value 0, expiring
 * `ttl` seconds (30 minutes by default) after `chainNow`. Anyone may send it to the dollar. It stops every renewal from this
 * wallet, not one plan; access runs to the end of what was paid. Whether the real dollar accepts a permit of 0 is not
 * verified. Never reads the device's clock.
 */
export function stopRenewalsPermitTypedData(input: {
  token: TokenDomain;
  owner: string;
  spender: string;
  tokenNonce: bigint;
  chainNow: number;
  ttl?: number;
}): TypedData {
  const ttl = input.ttl ?? DEFAULT_ORDER_TTL;
  if (!Number.isSafeInteger(ttl) || ttl < 1 || ttl > MAX_ORDER_TTL)
    bad("a stop request lives from a second to a day");
  if (!Number.isSafeInteger(input.chainNow) || input.chainNow <= 0)
    bad("the chain's time is a whole number of seconds");
  return permitTypedData({
    token: input.token,
    owner: input.owner,
    spender: input.spender,
    value: 0n,
    nonce: input.tokenNonce,
    deadline: input.chainNow + ttl,
  });
}

// --- The relayer's call ------------------------------------------------------------------------------------------------------------

/** A permit as `AccessOrders.fill` takes it. An empty `signature` means none. */
export interface FillPermit {
  value: bigint;
  deadline: number;
  signature: string;
}

/** The text a selector of `AccessOrders.fill` is the hash of. */
export const FILL_SIGNATURE =
  "fill((address,uint8,bytes32,uint32,uint8,uint8,address,uint256,uint16,uint256,uint64),bytes,(uint256,uint256,bytes))";

const ORDER_TUPLE: readonly AbiType[] = [
  "address",
  "uint8",
  "bytes32",
  "uint32",
  "uint8",
  "uint8",
  "address",
  "uint256",
  "uint16",
  "uint256",
  "uint64",
];

/**
 * The call a relayer sends to `AccessOrders.fill`: the order, the buyer's signature and an optional permit. Throws
 * `OrderError` for a malformed order. A relayer should run it as an `eth_call` first: a refused buy costs it only gas, and
 * the buyer's nonce stays free.
 */
export function fillCalldata(
  order: Order,
  signature: string,
  permit?: FillPermit,
): string {
  checkOrder(order);
  if (!/^0x([0-9a-fA-F]{2})*$/.test(signature))
    bad("the signature must be hex");
  const permitSignature = permit?.signature ?? "0x";
  if (!/^0x([0-9a-fA-F]{2})*$/.test(permitSignature))
    bad("the permit's signature must be hex");
  const values: AbiValue[] = [
    [
      order.buyer,
      BigInt(order.kind),
      order.plan,
      BigInt(order.number),
      BigInt(order.scope),
      BigInt(order.months),
      order.to,
      order.maxPrice,
      BigInt(order.maxCutBps),
      order.nonce,
      BigInt(order.deadline),
    ],
    signature,
    [permit?.value ?? 0n, BigInt(permit?.deadline ?? 0), permitSignature],
  ];
  return encodeFunctionData(
    FILL_SIGNATURE,
    [
      { tuple: ORDER_TUPLE },
      "bytes",
      { tuple: ["uint256", "uint256", "bytes"] },
    ],
    values,
  );
}
