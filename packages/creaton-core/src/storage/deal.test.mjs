// A storage deal's numbers and the operator's check, pinned to the contract's own tests
// (contracts/stake/test/StorageNetwork.t.sol): the same deal, penalty, cover and CREATE set aside.
// Run with: node --experimental-strip-types --test src/storage/deal.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { chunkRoot, dealRoot, fileRoot } from "./chunk-tree.ts";
import {
  createForSeat,
  dealCost,
  dealOpening,
  fileFitsDeal,
  proofPay,
  seatPenalty,
  stakeCover,
} from "./deal.ts";

const fileOf = (n) =>
  Uint8Array.from({ length: n }, (_, i) => (i * 31 + (i >> 8) * 17 + 7) & 0xff);

// sha256 of one byte 0x07 (the first byte of the invented file), from `printf '\x07' | sha256sum`
const ONE_BYTE_NAME =
  "0xca358758f6d27e6cf45272937977a748fd88391db679ceda7dc7bf1f005ee879";

test("what a deal is opened with: the file's name, its tree root and its length", () => {
  const opening = dealOpening(fileOf(1));
  assert.deepEqual(opening, {
    file: ONE_BYTE_NAME,
    tree: "0x536de30aa2aad680c7e3512b12387344f306b6a0405517401959f8ff4a5e8cf7",
    size: 1,
  });
  const big = fileOf(5000);
  assert.equal(dealOpening(big).tree, chunkRoot(big));
  assert.equal(dealOpening(big).size, 5000);
});

test("an operator takes a seat only on a deal that names the file it fetched", () => {
  const bytes = fileOf(4096);
  const { file, tree, size } = dealOpening(bytes);
  const deal = { file, root: dealRoot(tree, size), size };
  assert.equal(deal.root, fileRoot(bytes));
  assert.equal(fileFitsDeal(bytes, deal), "fits");
  // hex in capitals, as some tools print it
  assert.equal(
    fileFitsDeal(bytes, {
      ...deal,
      file: `0x${deal.file.slice(2).toUpperCase()}`,
      root: `0x${deal.root.slice(2).toUpperCase()}`,
    }),
    "fits",
  );
  // another file under the deal's name
  const other = bytes.slice();
  other[100] ^= 1;
  assert.equal(fileFitsDeal(other, deal), "another-file");
  assert.equal(fileFitsDeal(new Uint8Array(0), deal), "another-file");
  // the payer named the right tree but one byte less: the contract then keeps another root, and names another length
  const short = { file, root: dealRoot(tree, 4095), size: 4095 };
  assert.equal(fileFitsDeal(bytes, short), "another-length");
  // the length is right and the root is not (a tree over other bytes, or the bare tree root)
  assert.equal(
    fileFitsDeal(bytes, { ...deal, root: dealRoot(chunkRoot(other), size) }),
    "another-root",
  );
  assert.equal(fileFitsDeal(bytes, { ...deal, root: tree }), "another-root");
  // the right length beside a root made for another length
  assert.equal(
    fileFitsDeal(bytes, { ...deal, root: dealRoot(tree, 4095) }),
    "another-root",
  );
});

test("a deal's cost, a proof's pay and a seat's penalty match the contract's", () => {
  // two seats for five periods at ten dollars: 100 dollars, a 100 dollar penalty at twice the seat's price
  const terms = { seats: 2, periods: 5, price: 10_000_000n };
  assert.equal(dealCost(terms), 100_000_000n);
  assert.equal(seatPenalty(terms, 2), 100_000_000n);
  // the multiple is penaltyX, not the number of seats: the contract's 1,500 dollar penalty, and one of twenty times
  assert.equal(
    seatPenalty({ seats: 1, periods: 10, price: 75_000_000n }, 2),
    1_500_000_000n,
  );
  assert.equal(
    seatPenalty({ seats: 8, periods: 10, price: 75_000_000n }, 20),
    15_000_000_000n,
  );
  // a tenth of a proof's pay goes to the pot
  assert.equal(proofPay(10_000_000n, 1000), 9_000_000n);
  assert.equal(proofPay(3n, 1000), 3n); // the pot's part rounds down
  assert.equal(proofPay(10_000_000n, 0), 10_000_000n);
  assert.throws(() => dealCost({ ...terms, seats: 0 }));
  assert.throws(() => dealCost({ ...terms, seats: 9 }));
  assert.throws(() => dealCost({ ...terms, seats: 1.5 }));
  assert.throws(() => dealCost({ ...terms, periods: 0 }));
  assert.throws(() => dealCost({ ...terms, periods: 1041 }));
  assert.throws(() => dealCost({ ...terms, price: 0n }));
  assert.throws(() => seatPenalty({ ...terms, periods: 0 }, 2));
  assert.equal(dealCost({ seats: 8, periods: 1040, price: 1n }), 8320n);
});

test("the stake a seat takes: the penalty and the prover's part, rounded up, in dollars and in CREATE", () => {
  // the contract's test: an 1,800 dollar penalty with a tenth to the prover needs 2,000 dollars
  assert.equal(stakeCover(1_800_000_000n, 1000), 2_000_000_000n);
  assert.equal(stakeCover(1_500_000_000n, 1000), 1_666_666_667n);
  assert.equal(stakeCover(100_000_000n, 1000), 111_111_112n);
  assert.equal(stakeCover(100_000_000n, 0), 100_000_000n);
  // at one dollar a CREATE, and at half a dollar
  assert.equal(
    createForSeat(1_500_000_000n, 1000, 1_000_000n),
    1_666_666_667n * 10n ** 12n,
  );
  assert.equal(
    createForSeat(300_000_000n, 1000, 500_000n),
    666_666_668n * 10n ** 12n,
  );
  // a value that does not divide evenly rounds up, never down
  assert.equal(createForSeat(1n, 0, 3n), 333_333_333_333_333_334n);
  assert.equal(createForSeat(1_500_000_000n, 1000, 0n), null);
});
