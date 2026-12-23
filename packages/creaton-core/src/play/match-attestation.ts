/**
 * The EIP-712 match attestation that lets a host share be split at item purchase.
 *
 * `GameItems` has a `matchAttestor` address. game-rooms signs one attestation per match with that EVM key:
 *   MatchAttestation(bytes32 matchKey,bytes32 packageId,address host,uint16 hostShareBps)
 * under EIP-712 domain `CreatonGameItems` version `1` at the item-store address. The buyer supplies the same signature
 * on every `buyForMatch` / `buyWithTokenForMatch` call in that match; the contract verifies the signer and uses the
 * package, host and share from the signed payload. It never trusts a client-supplied host/share without the signature.
 */
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { encodeParameters, keccak256Hex } from "../launchpad/evmAbi.ts";

export const ITEM_STORE_EIP712_NAME = "CreatonGameItems";
export const ITEM_STORE_EIP712_VERSION = "1";
export const MATCH_ATTESTATION_TYPEHASH =
  "0x41fd63d24e4fbf65aa4b1afa89321910e2a2e8de51046a1fca021d36ad588340";
const DOMAIN_TYPEHASH =
  "0x8b73c3c69bb8fe3d512ecc4cf759cc79239f7b179b0ffacaa9a75d522b39400f";
export const MATCH_ATTESTATION_TYPES = {
  MatchAttestation: [
    { name: "matchKey", type: "bytes32" },
    { name: "packageId", type: "bytes32" },
    { name: "host", type: "address" },
    { name: "hostShareBps", type: "uint16" },
  ],
} as const;

function textKeccak(text: string): string {
  const hex = Array.from(new TextEncoder().encode(text), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return keccak256Hex(hex);
}

/** Turn the match's text key (a lobby id/UUID) into the 32-byte key the item store and attestation use. */
export function matchKeyToBytes32(matchKey: string): string {
  if (
    typeof matchKey !== "string" ||
    matchKey.length === 0 ||
    matchKey.length > 256
  ) {
    throw new Error(
      "A match key must be a non-empty string up to 256 characters.",
    );
  }
  const hex = Array.from(new TextEncoder().encode(matchKey), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return keccak256Hex(hex);
}

export interface MatchAttestationInput {
  chainId: bigint | number;
  itemStore: string;
  matchKey: string;
  packageId: string;
  host: string;
  hostShareBps: number;
}

function validate(input: MatchAttestationInput): void {
  if (!/^0x[0-9a-fA-F]{40}$/.test(input.itemStore))
    throw new Error("The item store must be an EVM address.");
  if (!/^0x[0-9a-fA-F]{40}$/.test(input.host) || /^0x0{40}$/.test(input.host)) {
    throw new Error("The host must be a non-zero EVM address.");
  }
  if (
    !/^0x[0-9a-fA-F]{64}$/.test(input.matchKey) ||
    /^0x0{64}$/.test(input.matchKey)
  ) {
    throw new Error("The match key must be a non-zero 32-byte hex value.");
  }
  if (!/^[0-9a-f]{64}$/.test(input.packageId)) {
    throw new Error("The package id must be 64 lower-case hex characters.");
  }
  if (
    !Number.isInteger(input.hostShareBps) ||
    input.hostShareBps < 0 ||
    input.hostShareBps > 10_000
  ) {
    throw new Error("The host share must be between 0 and 10000 basis points.");
  }
  const chainId =
    typeof input.chainId === "bigint" ? input.chainId : BigInt(input.chainId);
  if (chainId <= 0n || chainId > 2n ** 256n - 1n)
    throw new Error("The chain id is invalid.");
}

/** The EIP-712 domain separator the GameItems contract computes for this store and chain. */
export function itemStoreDomainSeparator(
  chainId: bigint | number,
  itemStore: string,
): string {
  if (!/^0x[0-9a-fA-F]{40}$/.test(itemStore))
    throw new Error("The item store must be an EVM address.");
  return keccak256Hex(
    encodeParameters(
      ["bytes32", "bytes32", "bytes32", "uint256", "address"],
      [
        DOMAIN_TYPEHASH,
        textKeccak(ITEM_STORE_EIP712_NAME),
        textKeccak(ITEM_STORE_EIP712_VERSION),
        BigInt(chainId),
        itemStore,
      ],
    ),
  );
}

/** The EIP-712 digest that `GameItems` passes to ECDSA.recover for a match attestation. */
export function matchAttestationDigest(input: MatchAttestationInput): string {
  validate(input);
  const domain = itemStoreDomainSeparator(input.chainId, input.itemStore);
  const structHash = keccak256Hex(
    encodeParameters(
      ["bytes32", "bytes32", "bytes32", "address", "uint16"],
      [
        MATCH_ATTESTATION_TYPEHASH,
        input.matchKey,
        `0x${input.packageId}`,
        input.host,
        BigInt(input.hostShareBps),
      ],
    ),
  );
  return keccak256Hex(`1901${domain.slice(2)}${structHash.slice(2)}`);
}

/** Sign a match attestation with the platform EVM key (0x-prefixed 32-byte secret). Returns 65-byte r‖s‖v hex. */
export function signMatchAttestation(
  input: MatchAttestationInput,
  privateKeyHex: string,
): string {
  const clean = privateKeyHex.replace(/^0x/i, "");
  if (!/^[0-9a-fA-F]{64}$/.test(clean))
    throw new Error("The match attestor key must be a 32-byte hex secret.");
  const key = hexToBytes(clean);
  if (!secp256k1.utils.isValidSecretKey(key))
    throw new Error("The match attestor key is not a valid secp256k1 key.");
  const digest = hexToBytes(matchAttestationDigest(input).slice(2));
  const signed = secp256k1.sign(digest, key, {
    prehash: false,
    format: "recovered",
  });
  const rs = signed.slice(1);
  return `0x${bytesToHex(rs)}${(27 + signed[0]!).toString(16).padStart(2, "0")}`;
}

/** The address of a 0x-prefixed EVM private key; useful for configuring GameItems.matchAttestor. */
export function matchAttestorAddress(privateKeyHex: string): string {
  const clean = privateKeyHex.replace(/^0x/i, "");
  if (!/^[0-9a-fA-F]{64}$/.test(clean))
    throw new Error("The match attestor key must be a 32-byte hex secret.");
  const key = hexToBytes(clean);
  if (!secp256k1.utils.isValidSecretKey(key))
    throw new Error("The match attestor key is not a valid secp256k1 key.");
  const publicKey = secp256k1.getPublicKey(key, false).slice(1);
  return `0x${bytesToHex(keccak_256(publicKey).slice(-20))}`;
}
