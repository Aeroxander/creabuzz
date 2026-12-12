// The fee split in code, held to the table that the Solidity test of the real buy path reads too
// (test-fixtures/access-split.json). The sum alone does not say who gets the dust; the vectors do.
// Run with: node --experimental-strip-types --test src/storage/access-split.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  cutBpsOf,
  isAllowedSplit,
  MAX_CUT_BPS,
  MAX_PART_BPS,
  splitPrice,
} from "./access-split.ts";

const fixture = JSON.parse(
  readFileSync(
    new URL("../../test-fixtures/access-split.json", import.meta.url),
    "utf8",
  ),
);

test("the shared table holds the target split and the launch split, with the dust cases the design names", () => {
  assert.deepEqual(
    fixture.splits.map((s) => s.name),
    ["target", "launch"],
  );
  const target = fixture.splits[0].vectors.map((v) => v.price);
  for (const price of [
    "100000",
    "100001",
    "4000000",
    "4000001",
    "1000000000000",
  ])
    assert.ok(target.includes(price), `the table has the price ${price}`);
  const count = fixture.splits.reduce((n, s) => n + s.vectors.length, 0);
  assert.ok(count > 12, "a table of fewer than 13 vectors pins too little");
});

test("every vector of the shared table is what splitPrice gives, part by part", () => {
  for (const split of fixture.splits) {
    const bps = {
      platformBps: split.platformBps,
      keyBps: split.keyBps,
      storageBps: split.storageBps,
    };
    for (const v of split.vectors) {
      const got = splitPrice(BigInt(v.price), bps);
      const where = `${split.name} split at price ${v.price}`;
      assert.equal(got.platform, BigInt(v.platform), `platform, ${where}`);
      assert.equal(got.key, BigInt(v.key), `key, ${where}`);
      assert.equal(got.storage, BigInt(v.storage), `storage, ${where}`);
      assert.equal(got.creator, BigInt(v.creator), `creator, ${where}`);
      assert.equal(got.price, BigInt(v.price));
      // and the table itself is honest
      assert.equal(
        BigInt(v.platform) +
          BigInt(v.key) +
          BigInt(v.storage) +
          BigInt(v.creator),
        BigInt(v.price),
        `the table adds up, ${where}`,
      );
    }
  }
});

test("the creator gets the dust: the parts round down, the creator is the remainder, the four add up", () => {
  const target = { platformBps: 500, keyBps: 200, storageBps: 300 };
  for (let price = 100_000n; price < 100_400n; price += 1n) {
    const p = splitPrice(price, target);
    assert.equal(p.platform + p.key + p.storage + p.creator, price);
    // rounded down: the part times 10,000 never passes the exact figure, and the next unit would
    assert.ok(p.platform * 10_000n <= price * 500n);
    assert.ok((p.platform + 1n) * 10_000n > price * 500n);
    assert.ok(p.key * 10_000n <= price * 200n);
    assert.ok((p.key + 1n) * 10_000n > price * 200n);
    assert.ok(p.storage * 10_000n <= price * 300n);
    assert.ok((p.storage + 1n) * 10_000n > price * 300n);
    // at most three units of dust sit in the creator's side
    const exact = (price * 9_000n) / 10_000n;
    assert.ok(p.creator >= exact && p.creator - exact <= 3n);
  }
});

test("a price of zero divides into zeros, and a split of zeros gives everything to the creator", () => {
  const zero = splitPrice(0n, { platformBps: 500, keyBps: 0, storageBps: 0 });
  assert.deepEqual(zero, {
    price: 0n,
    creator: 0n,
    platform: 0n,
    key: 0n,
    storage: 0n,
  });
  const none = splitPrice(4_000_001n, {
    platformBps: 0,
    keyBps: 0,
    storageBps: 0,
  });
  assert.equal(none.creator, 4_000_001n);
});

test("a price or a part that is not a whole number in range is refused, never guessed", () => {
  const ok = { platformBps: 500, keyBps: 0, storageBps: 0 };
  assert.throws(() => splitPrice(-1n, ok), RangeError);
  assert.throws(
    () => splitPrice(5, ok),
    RangeError,
    "a plain number is not a price",
  );
  assert.throws(
    () => splitPrice(1_000_000n, { ...ok, platformBps: MAX_PART_BPS + 1 }),
    RangeError,
  );
  assert.throws(
    () => splitPrice(1_000_000n, { ...ok, keyBps: -1 }),
    RangeError,
  );
  assert.throws(
    () => splitPrice(1_000_000n, { ...ok, storageBps: 1.5 }),
    RangeError,
  );
});

test("the cut a buyer must accept is the three parts added, and the caps are the contract's", () => {
  assert.equal(
    cutBpsOf({ platformBps: 500, keyBps: 200, storageBps: 300 }),
    1_000,
  );
  assert.equal(cutBpsOf({ platformBps: 500, keyBps: 0, storageBps: 0 }), 500);
  assert.equal(MAX_PART_BPS, 1_000);
  assert.equal(MAX_CUT_BPS, 2_000);
  assert.ok(
    isAllowedSplit({ platformBps: 1_000, keyBps: 500, storageBps: 500 }),
  );
  assert.ok(
    isAllowedSplit({ platformBps: 1_000, keyBps: 1_000, storageBps: 0 }),
  );
  assert.ok(
    !isAllowedSplit({ platformBps: 1_000, keyBps: 1_000, storageBps: 1_000 }),
    "three parts of 10% are 30%, over the 20% cap",
  );
  assert.ok(!isAllowedSplit({ platformBps: 1_001, keyBps: 0, storageBps: 0 }));
  assert.ok(!isAllowedSplit({ platformBps: -1, keyBps: 0, storageBps: 0 }));
});
