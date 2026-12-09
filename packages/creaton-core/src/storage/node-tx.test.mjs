// An operator's own transactions: pinned against `cast mktx` (Foundry), read back to recover the sender, and a bad key's
// error never carries the key. Run with: node --experimental-strip-types --test src/storage/node-tx.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, concatBytes, hexToBytes } from "@noble/hashes/utils.js";

import { addressOfKey, keyFromHex, signEip1559 } from "./node-tx.ts";

// anvil's public development account 0 (from its public mnemonic): never a real key
const DEV_KEY =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const DEV_ADDRESS = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";

// cast mktx --private-key <DEV_KEY> --chain 31337 --nonce 7 --gas-limit 100000 --priority-gas-price 1000000000
//   --gas-price 30000000000 --value 12345 0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0 0xdeadbeef0011
const CAST_CALL =
  "0x02f876827a6907843b9aca008506fc23ac00830186a0949fe46736679d2d9a65f0992f2272de9f3c7fa6e082303986deadbeef0011c080a0b381c93010ff20a88aad71bd688052ceea79156570be79039f3f797193b8a4e0a07c0f8038cf4a14ec4a53ae69353a0743f1bcdf33589cc1e1cf87d8bb2387a6f0";
// cast mktx --private-key <DEV_KEY> --chain 31337 --nonce 0 --gas-limit 21000 --priority-gas-price 0 --gas-price 1
//   --value 0 0x70997970C51812dc3A010C7d01b50e0d17dc79C8
const CAST_ZEROS =
  "0x02f864827a698080018252089470997970c51812dc3a010c7d01b50e0d17dc79c88080c001a0c69d5953b6100cd3010d88a202fd908529bcb6169f36e41fe8037983f12abc24a024d4122b492d3dc23aa2725fccd22e202b4ab07f17b0c78b0dd45198cab7e3b8";

const CALL_TX = {
  chainId: 31337n,
  nonce: 7n,
  maxPriorityFeePerGas: 1_000_000_000n,
  maxFeePerGas: 30_000_000_000n,
  gas: 100_000n,
  to: "0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0",
  value: 12345n,
  data: "0xdeadbeef0011",
};

/** A small RLP reader for the test: items as byte arrays or lists. */
function readRlp(bytes, at = 0) {
  const lead = bytes[at];
  const long = (offset) => {
    const n = lead - offset;
    let length = 0;
    for (let i = 1; i <= n; i += 1) length = length * 256 + bytes[at + i];
    return { start: at + 1 + n, length };
  };
  if (lead < 0x80) return { item: bytes.slice(at, at + 1), end: at + 1 };
  if (lead < 0xb8) {
    const length = lead - 0x80;
    return { item: bytes.slice(at + 1, at + 1 + length), end: at + 1 + length };
  }
  if (lead < 0xc0) {
    const { start, length } = long(0xb7);
    return { item: bytes.slice(start, start + length), end: start + length };
  }
  const { start, length } =
    lead < 0xf8 ? { start: at + 1, length: lead - 0xc0 } : long(0xf7);
  const items = [];
  let p = start;
  while (p < start + length) {
    const read = readRlp(bytes, p);
    items.push(read.item);
    p = read.end;
  }
  return { item: items, end: start + length };
}

function encodeRlp(item) {
  const prefix = (length, offset) => {
    if (length < 56) return new Uint8Array([offset + length]);
    let digits = length.toString(16);
    if (digits.length % 2) digits = `0${digits}`;
    const size = hexToBytes(digits);
    return concatBytes(new Uint8Array([offset + 55 + size.length]), size);
  };
  if (item instanceof Uint8Array) {
    if (item.length === 1 && item[0] < 0x80) return item;
    return concatBytes(prefix(item.length, 0x80), item);
  }
  const body = concatBytes(...item.map(encodeRlp));
  return concatBytes(prefix(body.length, 0xc0), body);
}

/** The sender a raw type-2 transaction was signed by. */
function senderOf(raw) {
  const bytes = hexToBytes(raw.slice(2));
  assert.equal(bytes[0], 2, "a type-2 transaction");
  const { item: fields } = readRlp(bytes, 1);
  assert.equal(fields.length, 12);
  const unsigned = fields.slice(0, 9);
  const digest = keccak_256(
    concatBytes(new Uint8Array([2]), encodeRlp(unsigned)),
  );
  const pad = (b) => concatBytes(new Uint8Array(32 - b.length), b);
  const v = fields[9].length === 0 ? 0 : fields[9][0];
  const signature = concatBytes(
    new Uint8Array([v]),
    pad(fields[10]),
    pad(fields[11]),
  );
  const publicKey = secp256k1.recoverPublicKey(signature, digest, {
    prehash: false,
  });
  const full = secp256k1.Point.fromBytes(publicKey).toBytes(false);
  return `0x${bytesToHex(keccak_256(full.slice(1)).slice(-20))}`;
}

test("the key's address is anvil's account 0", () => {
  assert.equal(addressOfKey(keyFromHex(DEV_KEY)), DEV_ADDRESS);
});

test("a call is signed byte for byte as cast mktx signs it", () => {
  assert.equal(signEip1559(keyFromHex(DEV_KEY), CALL_TX), CAST_CALL);
});

test("zero values and no data are signed as cast mktx signs them", () => {
  const raw = signEip1559(keyFromHex(DEV_KEY), {
    chainId: 31337n,
    nonce: 0n,
    maxPriorityFeePerGas: 0n,
    maxFeePerGas: 1n,
    gas: 21_000n,
    to: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    value: 0n,
    data: "0x",
  });
  assert.equal(raw, CAST_ZEROS);
});

test("the sender recovered from the signature is the key's address", () => {
  const key = keyFromHex(
    "59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  );
  for (const nonce of [0n, 1n, 2n, 300n]) {
    const raw = signEip1559(key, { ...CALL_TX, nonce });
    assert.equal(senderOf(raw), addressOfKey(key));
  }
  assert.equal(senderOf(CAST_CALL), DEV_ADDRESS);
});

test("a key is read with or without 0x, around spaces and newlines", () => {
  const bare = DEV_KEY.slice(2);
  for (const text of [
    DEV_KEY,
    bare,
    `  ${bare}\n`,
    `${DEV_KEY.toUpperCase().replace("0X", "0x")}\r\n`,
  ])
    assert.equal(addressOfKey(keyFromHex(text)), DEV_ADDRESS);
});

test("a bad key's error never carries the key", () => {
  const bare = DEV_KEY.slice(2);
  for (const text of [
    `${bare}0`,
    bare.slice(0, 63),
    `${bare.slice(0, 63)}g`,
    `${bare} extra`,
    "0".repeat(64),
    "f".repeat(64),
  ]) {
    let message = "";
    try {
      keyFromHex(text);
    } catch (error) {
      message = String(error.message);
    }
    assert.ok(message.length > 0, "refused");
    assert.ok(
      !message.includes(text.trim()),
      "the error does not carry the text",
    );
    assert.ok(!message.includes(bare.slice(0, 16)), "nor any long part of it");
    assert.ok(
      !message.includes("0".repeat(16)) && !message.includes("f".repeat(16)),
    );
  }
});

test("a recipient that is not 20 bytes is refused", () => {
  assert.throws(
    () => signEip1559(keyFromHex(DEV_KEY), { ...CALL_TX, to: "0x1234" }),
    /20 bytes/,
  );
});
