import assert from "node:assert/strict";
import { test } from "node:test";

import {
  accessNamespace,
  combineShares,
  deriveKey,
  encodeHeader,
  fromBase64,
  headerFromBase64,
  headerToBase64,
  openSealedKey,
  parseHeader,
  planContentId,
  splitContentId,
  splitSecret,
  toBase64,
  toHex,
} from "./seal-math.ts";
import { vectors } from "./seal-testing.mjs";

const bytes = (hex) => Uint8Array.from(Buffer.from(hex, "hex"));
const sealed = vectors.sealed;
const headerBytes = fromBase64(sealed.header);
const boxBytes = fromBase64(sealed.box);
const rustShares = vectors.shares.map((s) => ({
  index: s.index,
  share: bytes(s.share),
}));

test("a content id is the plan, then the period as four bytes, the same as the contract's", () => {
  const plan = new Uint8Array(32);
  plan[31] = 0xab;
  // The vector in crates/buzz-sealed/src/lib.rs and contracts/seal/test/PlanAccess.t.sol.
  assert.equal(
    toHex(planContentId(plan, 7)),
    "00000000000000000000000000000000000000000000000000000000000000ab00000007",
  );
  assert.deepEqual(
    splitContentId(planContentId(plan, 0x01020304)).period,
    0x01020304,
  );
  assert.notEqual(toHex(planContentId(plan, 7)), toHex(planContentId(plan, 8)));
  assert.throws(() => planContentId(plan, -1));
  assert.throws(() => planContentId(plan, 2 ** 32));
  assert.throws(() => planContentId(new Uint8Array(31), 1));
});

test("the namespace is the hash of the chain and the access contract, as Rust and the contract compute it", () => {
  assert.equal(
    toHex(accessNamespace(vectors.chain_id, vectors.access)),
    vectors.namespace,
  );
  assert.notEqual(
    toHex(accessNamespace(1, vectors.access)),
    toHex(accessNamespace(2, vectors.access)),
  );
  assert.throws(() => accessNamespace(1, "0x1234"));
});

test("shares combine as Rust's Shamir does (its own small vectors)", () => {
  // `test_combine_byte` in crates/buzz-sealed/src/seal/tss.rs.
  const one = [
    { index: 1, share: Uint8Array.of(2) },
    { index: 2, share: Uint8Array.of(3) },
    { index: 3, share: Uint8Array.of(4) },
    { index: 4, share: Uint8Array.of(5) },
  ];
  assert.deepEqual([...combineShares(one)], [202]);
  // `typescript_test_vector` there: shares made by the upstream TypeScript library.
  const made = [
    "C7rQzQ0iL+L+fBcIAZipXBhtZsUju7ot",
    "lO0Boejog7ARBVXjjLUMqAFP/Iut0ZpZ",
    "FsrVroJ5+eWfw7sFgXq8Y3AWDN2Ogvc9",
  ].map((text) => {
    const raw = fromBase64(text);
    return { index: raw[23], share: raw.slice(0, 23) };
  });
  const want = "My super secret message";
  for (const pick of [
    [0, 1],
    [1, 2],
    [0, 2],
    [0, 1, 2],
  ]) {
    const got = combineShares(pick.map((i) => made[i]));
    assert.equal(new TextDecoder().decode(got), want);
  }
  assert.notEqual(new TextDecoder().decode(combineShares([made[0]])), want);
});

test("combine refuses no shares, a repeated index, a zero index and shares of different lengths", () => {
  const share = { index: 1, share: new Uint8Array(4) };
  assert.equal(combineShares([]), null);
  assert.equal(combineShares([share, share]), null);
  assert.equal(combineShares([{ index: 0, share: new Uint8Array(4) }]), null);
  assert.equal(
    combineShares([share, { index: 2, share: new Uint8Array(3) }]),
    null,
  );
});

test("split then combine gives the secret back from any threshold of shares, and not from fewer", () => {
  const secret = Uint8Array.from(
    { length: 32 },
    (_, i) => (i * 37 + 11) & 0xff,
  );
  const shares = splitSecret(secret, 3, 5);
  assert.deepEqual(
    shares.map((s) => s.index),
    [1, 2, 3, 4, 5],
  );
  for (const pick of [
    [0, 1, 2],
    [2, 3, 4],
    [0, 2, 4],
    [4, 1, 3, 0],
  ]) {
    assert.deepEqual(combineShares(pick.map((i) => shares[i])), secret);
  }
  assert.notDeepEqual(combineShares(shares.slice(0, 2)), secret);
  assert.throws(() => splitSecret(secret, 0, 3));
  assert.throws(() => splitSecret(secret, 4, 3));
});

test("the header Rust wrote parses, and writes back to the same bytes", () => {
  const header = parseHeader(headerBytes);
  assert.ok(header);
  assert.equal(header.threshold, 2);
  assert.equal(header.servers.length, 3);
  assert.deepEqual(
    header.servers.map((s) => s.index),
    [1, 2, 3],
  );
  assert.equal(toHex(header.contentId), vectors.content_id);
  assert.equal(toHex(header.namespace), vectors.namespace);
  assert.deepEqual(encodeHeader(header), headerBytes);
  assert.equal(headerToBase64(header), sealed.header);
  assert.equal(toHex(splitContentId(header.contentId).plan), vectors.plan);
});

test("a header that is not exactly the layout is refused", () => {
  const withByte = (at, value) => {
    const copy = headerBytes.slice();
    copy[at] = value;
    return copy;
  };
  const cases = {
    "another version": withByte(0, 1),
    "a content id of another length": withByte(33, 35),
    "a threshold of zero": withByte(
      headerBytes.length - 1 - 32 - 32 * 3 - 1 - 96 - 1 - 1,
      0,
    ),
    "a ciphertext that is not key-only": withByte(headerBytes.length - 1, 0),
    "a byte too many": Uint8Array.of(...headerBytes, 0),
    "a byte too few": headerBytes.slice(0, -1),
    nothing: new Uint8Array(0),
    "a long number written long": Uint8Array.of(
      ...headerBytes.slice(0, 33),
      0xa4,
      0x00,
      ...headerBytes.slice(34),
    ),
  };
  for (const [name, bad] of Object.entries(cases)) {
    assert.equal(parseHeader(bad), null, name);
  }
  // Two servers with one index, and two with one id.
  const same = parseHeader(headerBytes);
  same.servers[1].index = same.servers[0].index;
  assert.equal(parseHeader(encodeHeader(same)), null, "one index twice");
  const twin = parseHeader(headerBytes);
  twin.servers[1].id = twin.servers[0].id;
  assert.equal(parseHeader(encodeHeader(twin)), null, "one server twice");
  // The base64 form.
  assert.equal(headerFromBase64(""), null);
  assert.equal(headerFromBase64("not base64!"), null);
  assert.equal(headerFromBase64(`${sealed.header}A`), null);
  assert.ok(headerFromBase64(` ${sealed.header}\n`));
  assert.equal(headerFromBase64("A".repeat(16 * 1024 + 4)), null);
});

test("base64 is the standard form, with padding, and nothing else", () => {
  const data = Uint8Array.of(0, 250, 251, 252, 253, 254, 255);
  assert.equal(toBase64(data), Buffer.from(data).toString("base64"));
  assert.deepEqual(fromBase64(toBase64(data)), data);
  assert.equal(fromBase64("abc"), null);
  assert.equal(fromBase64("ab-_"), null);
  assert.equal(fromBase64("ab=c"), null);
});

test("the period key Rust sealed opens from any two of the three shares Rust's servers gave", async () => {
  const header = parseHeader(headerBytes);
  const want = sealed.period_key;
  for (const pick of [
    [0, 1],
    [1, 2],
    [0, 2],
    [2, 0],
    [0, 1, 2],
  ]) {
    const key = await openSealedKey(
      header,
      boxBytes,
      pick.map((i) => rustShares[i]),
    );
    assert.equal(toHex(key), want, `shares ${pick}`);
  }
});

test("one share, a wrong share, a changed box or header, another period's header, and a bad index open nothing", async () => {
  const header = parseHeader(headerBytes);
  assert.equal(
    await openSealedKey(header, boxBytes, [rustShares[0]]),
    null,
    "one share",
  );
  assert.equal(await openSealedKey(header, boxBytes, []), null, "none");
  const wrong = { index: 2, share: rustShares[1].share.map((b) => b ^ 1) };
  assert.equal(
    await openSealedKey(header, boxBytes, [rustShares[0], wrong]),
    null,
    "a wrong share",
  );
  const flipped = boxBytes.slice();
  flipped[3] ^= 1;
  assert.equal(
    await openSealedKey(header, flipped, rustShares),
    null,
    "a changed box",
  );
  assert.equal(
    await openSealedKey(header, boxBytes.slice(1), rustShares),
    null,
    "a short box",
  );
  const moved = parseHeader(headerBytes);
  moved.contentId = planContentId(new Uint8Array(32), 4);
  assert.equal(
    await openSealedKey(moved, boxBytes, rustShares),
    null,
    "another period's id",
  );
  const swapped = parseHeader(headerBytes);
  swapped.lockedShares[0] = swapped.lockedShares[0].map((b) => b ^ 1);
  assert.equal(
    await openSealedKey(swapped, boxBytes, rustShares),
    null,
    "a changed locked share",
  );
  const unnamed = { index: 9, share: rustShares[1].share };
  assert.equal(
    await openSealedKey(header, boxBytes, [rustShares[0], unnamed]),
    null,
    "an index the header does not have",
  );
  assert.notEqual(
    toHex(deriveKey("box", rustShares[0].share, header)),
    toHex(deriveKey("randomness", rustShares[0].share, header)),
    "the two purposes give two keys",
  );
});
