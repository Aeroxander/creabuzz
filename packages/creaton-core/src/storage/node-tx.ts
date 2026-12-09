/**
 * A storage operator's own transactions, signed where it runs: the key never leaves the program and no node has to hold
 * it unlocked. Pure, built on @noble only, and pinned in `node-tx.test.mjs` against `cast mktx`.
 *
 * `keyFromHex` reads a key from text (an environment variable or a file); its errors never carry the text, so a key
 * that is almost right is never printed. `signEip1559` gives the raw type-2 transaction for `eth_sendRawTransaction`.
 */
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, concatBytes, hexToBytes } from "@noble/hashes/utils.js";

/** An EIP-1559 transaction to a contract or an account: amounts and counts as bigints, `to` and `data` as 0x hex. */
export interface Eip1559Tx {
  chainId: bigint;
  nonce: bigint;
  maxPriorityFeePerGas: bigint;
  maxFeePerGas: bigint;
  gas: bigint;
  to: string;
  value: bigint;
  data: string;
}

/**
 * A secret key from text: 64 hex characters, with or without 0x, with surrounding spaces and newlines trimmed. Throws
 * when the text is not one, or not a key the curve accepts; the message never includes the text.
 */
export function keyFromHex(text: string): Uint8Array {
  const bare = String(text).trim().replace(/^0x/i, "");
  if (!/^[0-9a-fA-F]{64}$/.test(bare))
    throw new Error("The key is not 64 hex characters (with or without 0x).");
  const key = hexToBytes(bare);
  if (!secp256k1.utils.isValidSecretKey(key))
    throw new Error("The key is not a valid secret key.");
  return key;
}

/** The lowercase 0x address of a secret key. */
export function addressOfKey(key: Uint8Array): string {
  const publicKey = secp256k1.getPublicKey(key, false).slice(1);
  return `0x${bytesToHex(keccak_256(publicKey).slice(-20))}`;
}

type RlpItem = Uint8Array | RlpItem[];

/** An integer as RLP wants it: big-endian, no leading zeros, nothing at all for zero. */
function quantity(value: bigint, what: string): Uint8Array {
  if (typeof value !== "bigint" || value < 0n)
    throw new Error(`The transaction's ${what} is not a whole number.`);
  if (value === 0n) return new Uint8Array();
  const digits = value.toString(16);
  return hexToBytes(digits.length % 2 ? `0${digits}` : digits);
}

function lengthPrefix(length: number, offset: number): Uint8Array {
  if (length < 56) return new Uint8Array([offset + length]);
  const size = quantity(BigInt(length), "length");
  return concatBytes(new Uint8Array([offset + 55 + size.length]), size);
}

function rlp(item: RlpItem): Uint8Array {
  if (item instanceof Uint8Array) {
    if (item.length === 1 && (item[0] as number) < 0x80) return item;
    return concatBytes(lengthPrefix(item.length, 0x80), item);
  }
  const body = concatBytes(...item.map(rlp));
  return concatBytes(lengthPrefix(body.length, 0xc0), body);
}

function hexBytes(value: string, what: string, length?: number): Uint8Array {
  const bare = String(value).replace(/^0x/i, "");
  if (!/^([0-9a-fA-F]{2})*$/.test(bare))
    throw new Error(`The transaction's ${what} is not hex.`);
  const bytes = hexToBytes(bare);
  if (length !== undefined && bytes.length !== length)
    throw new Error(`The transaction's ${what} is not ${length} bytes.`);
  return bytes;
}

function stripZeros(bytes: Uint8Array): Uint8Array {
  let start = 0;
  while (start < bytes.length && bytes[start] === 0) start += 1;
  return bytes.slice(start);
}

/** The raw signed EIP-1559 transaction (0x02 ‖ rlp(...)), ready for `eth_sendRawTransaction`. */
export function signEip1559(key: Uint8Array, tx: Eip1559Tx): string {
  const fields: RlpItem[] = [
    quantity(tx.chainId, "chain id"),
    quantity(tx.nonce, "nonce"),
    quantity(tx.maxPriorityFeePerGas, "priority fee"),
    quantity(tx.maxFeePerGas, "fee"),
    quantity(tx.gas, "gas"),
    hexBytes(tx.to, "recipient", 20),
    quantity(tx.value, "value"),
    hexBytes(tx.data, "data"),
    [],
  ];
  const digest = keccak_256(concatBytes(new Uint8Array([0x02]), rlp(fields)));
  // recovered format: one recovery byte, then r and s
  const signature = secp256k1.sign(digest, key, {
    prehash: false,
    format: "recovered",
  });
  const signed: RlpItem[] = [
    ...fields,
    quantity(BigInt(signature[0] as number), "recovery"),
    stripZeros(signature.slice(1, 33)),
    stripZeros(signature.slice(33, 65)),
  ];
  return `0x${bytesToHex(concatBytes(new Uint8Array([0x02]), rlp(signed)))}`;
}
