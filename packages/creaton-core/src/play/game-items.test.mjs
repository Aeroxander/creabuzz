import assert from "node:assert/strict";
import test from "node:test";
import {
  buyItemCall,
  formatEthPrice,
  gameItemTokenId,
  itemBalanceCallData,
  itemPriceWei,
  itemStoreAddress,
} from "./game-items.ts";
import { parseGameManifest } from "../project/game-package.ts";

const PACKAGE = "e6cbc9e56411656ec6dd9db8dc63b481c11b75d8bd74bef4f4f5ab9786c261dc";
const STORE = "0x1111111111111111111111111111111111111111";

test("the item token id matches GameItems.tokenIdFor", () => {
  // Cross-checked with `cast keccak $(cast abi-encode 'f(bytes32,string)' ... 'star-hat')` and GameItems.t.sol.
  assert.equal(
    gameItemTokenId(PACKAGE, "star-hat"),
    "0xe2c4df1ce4b6e93f87368e78851eeff1b02ace7b4cb644f7283fa481386da71c",
  );
  assert.throws(() => gameItemTokenId("not-a-package", "star-hat"));
});

test("a buy call carries the exact token id, quantity and native value", () => {
  const call = buyItemCall({
    store: STORE,
    packageId: PACKAGE,
    item: { sku: "star-hat", priceWei: "1000000000000000" },
    quantity: 2,
  });
  // selector buy(uint256,uint256) = 0xd6febde8; two uint256 arguments follow.
  assert.equal(call.to, STORE);
  assert.equal(call.data.slice(0, 10), "0xd6febde8");
  assert.equal(call.data.length, 10 + 64 + 64);
  assert.equal(BigInt(`0x${call.data.slice(10, 74)}`), 0xe2c4df1ce4b6e93f87368e78851eeff1b02ace7b4cb644f7283fa481386da71cn);
  assert.equal(BigInt(`0x${call.data.slice(74)}`), 2n);
  assert.equal(call.value, "0x71afd498d0000"); // 0.002 ETH
});

test("item prices and quantities are validated", () => {
  assert.equal(itemPriceWei({ priceWei: "0" }), 0n);
  assert.equal(itemPriceWei({ priceWei: "1000000000000000" }), 1_000_000_000_000_000n);
  assert.throws(() => itemPriceWei({ priceWei: "-1" }));
  assert.throws(() => itemPriceWei({ priceWei: "1.5" }));
  assert.throws(() => buyItemCall({ store: STORE, packageId: PACKAGE, item: { sku: "x", priceWei: "1" }, quantity: 0 }));
  assert.throws(() => buyItemCall({ store: "nope", packageId: PACKAGE, item: { sku: "x", priceWei: "1" } }));
  assert.equal(itemStoreAddress(` ${STORE} `), STORE);
  assert.equal(itemStoreAddress("0x123"), null);
});

test("ETH prices read plainly", () => {
  assert.equal(formatEthPrice(0n), "Free");
  assert.equal(formatEthPrice(1_000_000_000_000_000n), "0.001 ETH");
  assert.equal(formatEthPrice(12_345_000_000_000_000n), "0.0123 ETH");
  assert.equal(formatEthPrice(1n), "<0.0001 ETH");
  assert.equal(formatEthPrice(2_000_000_000_000_000_000n), "2 ETH");
});

test("balanceOf calldata uses the owner and token id", () => {
  const data = itemBalanceCallData("0x2222222222222222222222222222222222222222", "0xe2c4df1ce4b6e93f87368e78851eeff1b02ace7b4cb644f7283fa481386da71c");
  assert.equal(data.slice(0, 10), "0x00fdd58e"); // balanceOf(address,uint256)
  assert.equal(data.length, 10 + 64 + 64);
});

test("a manifest can list items and refuses bad ones", () => {
  const base = { format: 1, name: "Orb Collect", entry: "client/index.html" };
  const items = [{ sku: "star-hat", name: "Star Hat", description: "  A  glowing hat. ", priceWei: "1000000000000000" }];
  assert.deepEqual(parseGameManifest({ ...base, items }).items, [
    { sku: "star-hat", name: "Star Hat", description: "A glowing hat.", priceWei: "1000000000000000", maxSupply: 0 },
  ]);
  assert.equal(parseGameManifest({ ...base, items: [] }).items, undefined);
  assert.equal(parseGameManifest({ ...base, items: [{ ...items[0], sku: "Bad SKU" }] }), null);
  assert.equal(parseGameManifest({ ...base, items: [{ ...items[0], priceWei: "1e18" }] }), null);
  assert.equal(parseGameManifest({ ...base, items: [{ ...items[0], maxSupply: -1 }] }), null);
  assert.equal(parseGameManifest({ ...base, items: [items[0], items[0]] }), null);
  assert.equal(parseGameManifest({ ...base, items: [{ ...items[0], description: "x".repeat(281) }] }), null);
});
