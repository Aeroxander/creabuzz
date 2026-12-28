/**
 * The EIP-712 proof a player signs to let a game host check their item ownership.
 *
 * The player's wallet (EOA or passkey smart account) signs one short-lived statement binding this match, package, owner
 * and exact SKU list. The game host verifies the signature — EIP-191/ERC-1271 for a smart account — and then reads the
 * ERC-1155 balances from the configured GameItems store. Without this proof a client could name someone else's wallet;
 * a public address alone is not a credential.
 */
import { recoverWallet } from "../account/wallet-proof.ts";
import { encodeParameters, keccak256Hex } from "../launchpad/evmAbi.ts";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { keccak_256 } from "@noble/hashes/sha3.js";

export const ITEM_ENTITLEMENT_EIP712_NAME = "CreatonPlayEntitlement";
export const ITEM_ENTITLEMENT_EIP712_VERSION = "1";
const DOMAIN_TYPEHASH =
  "0x8b73c3c69bb8fe3d512ecc4cf759cc79239f7b179b0ffacaa9a75d522b39400f";
const ITEM_ENTITLEMENT_TYPEHASH = keccak256Hex(
  Array.from(
    utf8ToBytes(
      "ItemEntitlement(address owner,bytes32 matchKey,bytes32 packageId,bytes32 skusHash,uint256 deadline)",
    ),
  )
    .map((b) => b.toString(16).padStart(2, "0"))
    .join(""),
);
export const ITEM_ENTITLEMENT_TYPES = {
  ItemEntitlement: [
    { name: "owner", type: "address" },
    { name: "matchKey", type: "bytes32" },
    { name: "packageId", type: "bytes32" },
    { name: "skusHash", type: "bytes32" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

export interface ItemEntitlementInput {
  chainId: bigint | number;
  itemStore: string;
  owner: string;
  /** The 32-byte match key (hash the lobby id with matchKeyToBytes32). */
  matchKey: string;
  packageId: string;
  skus: readonly string[];
  /** Unix seconds; the host should refuse proofs too far in the future and expired ones. */
  deadline: number;
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const SKU = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const BYTES32 = /^0x[0-9a-fA-F]{64}$/;

function textKeccak(text: string): string {
  return `0x${bytesToHex(keccak_256(utf8ToBytes(text)))}`;
}

function check(input: ItemEntitlementInput): void {
  if (!ADDRESS.test(input.itemStore) || /^0x0{40}$/.test(input.itemStore))
    throw new Error("The item store must be a non-zero EVM address.");
  if (!ADDRESS.test(input.owner) || /^0x0{40}$/.test(input.owner))
    throw new Error("The owner must be a non-zero EVM address.");
  if (!BYTES32.test(input.matchKey) || /^0x0{64}$/.test(input.matchKey))
    throw new Error("The match key must be a non-zero 32-byte hex value.");
  if (!/^[0-9a-f]{64}$/.test(input.packageId))
    throw new Error("The package id must be 64 lower-case hex characters.");
  if (!Number.isInteger(input.deadline) || input.deadline <= 0)
    throw new Error("The deadline must be a unix timestamp.");
}

/** The sorted, de-duplicated SKU list hash used in the proof (newline-delimited, lower-case). */
export function itemEntitlementSkusHash(skus: readonly string[]): string {
  if (!Array.isArray(skus) || skus.length === 0 || skus.length > 50)
    throw new Error("An entitlement names 1–50 item SKUs.");
  const clean = [
    ...new Set(skus.map((sku) => sku.trim().toLowerCase())),
  ].sort();
  for (const sku of clean) {
    if (!SKU.test(sku))
      throw new Error(`Invalid item SKU: ${sku.slice(0, 40)}`);
  }
  return `0x${bytesToHex(keccak_256(utf8ToBytes(clean.join("\n"))))}`;
}

export function itemEntitlementDomainSeparator(
  chainId: bigint | number,
  itemStore: string,
): string {
  if (!ADDRESS.test(itemStore))
    throw new Error("The item store must be an EVM address.");
  return keccak256Hex(
    encodeParameters(
      ["bytes32", "bytes32", "bytes32", "uint256", "address"],
      [
        DOMAIN_TYPEHASH,
        textKeccak(ITEM_ENTITLEMENT_EIP712_NAME),
        textKeccak(ITEM_ENTITLEMENT_EIP712_VERSION),
        BigInt(chainId),
        itemStore,
      ],
    ),
  );
}

/** Typed data for `eth_signTypedData_v4` (the app's smart-account/wallet sender signs this). */
export function itemEntitlementTypedData(input: ItemEntitlementInput) {
  check(input);
  return {
    types: {
      EIP712Domain: [
        { name: "name", type: "string" },
        { name: "version", type: "string" },
        { name: "chainId", type: "uint256" },
        { name: "verifyingContract", type: "address" },
      ],
      ItemEntitlement: [
        { name: "owner", type: "address" },
        { name: "matchKey", type: "bytes32" },
        { name: "packageId", type: "bytes32" },
        { name: "skusHash", type: "bytes32" },
        { name: "deadline", type: "uint256" },
      ],
    },
    primaryType: "ItemEntitlement",
    domain: {
      name: ITEM_ENTITLEMENT_EIP712_NAME,
      version: ITEM_ENTITLEMENT_EIP712_VERSION,
      chainId: Number(input.chainId),
      verifyingContract: input.itemStore,
    },
    message: {
      owner: input.owner,
      matchKey: input.matchKey,
      packageId: `0x${input.packageId}`,
      skusHash: itemEntitlementSkusHash(input.skus),
      deadline: BigInt(input.deadline).toString(),
    },
  };
}

/** The EIP-712 digest the owner signs. */
export function itemEntitlementDigest(input: ItemEntitlementInput): string {
  check(input);
  const domain = itemEntitlementDomainSeparator(input.chainId, input.itemStore);
  const struct = keccak256Hex(
    encodeParameters(
      ["bytes32", "address", "bytes32", "bytes32", "bytes32", "uint256"],
      [
        ITEM_ENTITLEMENT_TYPEHASH,
        input.owner,
        input.matchKey,
        `0x${input.packageId}`,
        itemEntitlementSkusHash(input.skus),
        BigInt(input.deadline),
      ],
    ),
  );
  return keccak256Hex(`1901${domain.slice(2)}${struct.slice(2)}`);
}

/**
 * Verify an ordinary wallet's 65-byte signature (EOA). Smart-account signatures are verified by the host through
 * ERC-1271 (`isValidSignature`) instead; this function returns false for them.
 */
export function verifyItemEntitlementSignature(
  input: ItemEntitlementInput,
  signature: string,
): boolean {
  if (!/^0x[0-9a-fA-F]{130}$/.test(signature)) return false;
  try {
    const digest = hexToBytes(itemEntitlementDigest(input).slice(2));
    const recovered = recoverWallet(digest, signature);
    return recovered.toLowerCase() === input.owner.toLowerCase();
  } catch {
    return false;
  }
}

/** Sign an ItemEntitlement digest with an EVM key (EOA); useful for tests and agent tooling. Returns r‖s‖v hex. */
export function signItemEntitlement(
  input: ItemEntitlementInput,
  privateKeyHex: string,
): string {
  const clean = privateKeyHex.replace(/^0x/i, "");
  if (!/^[0-9a-fA-F]{64}$/.test(clean))
    throw new Error("The signer key must be 32-byte hex.");
  const digest = hexToBytes(itemEntitlementDigest(input).slice(2));
  const signed = secp256k1.sign(digest, hexToBytes(clean), {
    prehash: false,
    format: "recovered",
  });
  const rs = signed.slice(1);
  return `0x${bytesToHex(rs)}${(27 + signed[0]!).toString(16).padStart(2, "0")}`;
}
