import assert from "node:assert/strict";
import test from "node:test";
import {
  buyItemCall,
  formatEthPrice,
  formatTokenPrice,
  gameItemTokenId,
  isTokenItem,
  itemBalanceCallData,
  itemBuyCalls,
  itemPriceToken,
  itemPriceWei,
  itemStoreAddress,
  registerItemsCall,
  creatorAttestationCallData,
} from "./game-items.ts";
import { parseGameManifest } from "../project/game-package.ts";

const PACKAGE =
  "e6cbc9e56411656ec6dd9db8dc63b481c11b75d8bd74bef4f4f5ab9786c261dc";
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
  assert.equal(
    BigInt(`0x${call.data.slice(10, 74)}`),
    0xe2c4df1ce4b6e93f87368e78851eeff1b02ace7b4cb644f7283fa481386da71cn,
  );
  assert.equal(BigInt(`0x${call.data.slice(74)}`), 2n);
  assert.equal(call.value, "0x71afd498d0000"); // 0.002 ETH
});

test("item prices and quantities are validated", () => {
  assert.equal(itemPriceWei({ priceWei: "0" }), 0n);
  assert.equal(
    itemPriceWei({ priceWei: "1000000000000000" }),
    1_000_000_000_000_000n,
  );
  assert.throws(() => itemPriceWei({ priceWei: "-1" }));
  assert.throws(() => itemPriceWei({ priceWei: "1.5" }));
  assert.throws(() =>
    buyItemCall({
      store: STORE,
      packageId: PACKAGE,
      item: { sku: "x", priceWei: "1" },
      quantity: 0,
    }),
  );
  assert.throws(() =>
    buyItemCall({
      store: "nope",
      packageId: PACKAGE,
      item: { sku: "x", priceWei: "1" },
    }),
  );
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
  const data = itemBalanceCallData(
    "0x2222222222222222222222222222222222222222",
    "0xe2c4df1ce4b6e93f87368e78851eeff1b02ace7b4cb644f7283fa481386da71c",
  );
  assert.equal(data.slice(0, 10), "0x00fdd58e"); // balanceOf(address,uint256)
  assert.equal(data.length, 10 + 64 + 64);
});

test("a $GAME-priced item buys with an exact approve then buyWithToken", () => {
  const TOKEN = "0x3333333333333333333333333333333333333333";
  const item = {
    sku: "star-hat",
    priceWei: "0",
    paymentToken: TOKEN,
    priceToken: "2500000000000000000",
  };
  assert.equal(isTokenItem(item), true);
  assert.equal(itemPriceToken(item), 2_500_000_000_000_000_000n);
  const calls = itemBuyCalls({
    store: STORE,
    packageId: PACKAGE,
    item,
    quantity: 2,
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].to, TOKEN);
  assert.equal(calls[0].data.slice(0, 10), "0x095ea7b3"); // approve(address,uint256)
  assert.equal(calls[0].value, "0x0");
  assert.equal(
    calls[0].data.toLowerCase().includes(STORE.slice(2).toLowerCase()),
    true,
  );
  assert.equal(
    BigInt(`0x${calls[0].data.slice(74)}`),
    5_000_000_000_000_000_000n,
  ); // exact 2 × 2.5
  assert.equal(calls[1].to, STORE);
  assert.equal(calls[1].data.slice(0, 10), "0x3089448a"); // buyWithToken(uint256,uint256)
  assert.equal(calls[1].value, "0x0");
});

test("a creator registration batch encodes the manifest items as one registerItems call", () => {
  const call = registerItemsCall({
    store: STORE,
    packageId: PACKAGE,
    items: [
      { sku: "star-hat", priceWei: "1000000000000000", maxSupply: 100 },
      {
        sku: "orb-pass",
        priceWei: "0",
        maxSupply: 0,
        paymentToken: "0x3333333333333333333333333333333333333333",
        priceToken: "2500000000000000000",
      },
    ],
  });
  assert.equal(call.to, STORE);
  assert.equal(call.data.slice(0, 10), "0xbd1d5a97"); // registerItems(bytes32,(string,uint256,uint256,string,bool,address)[])
  assert.equal(call.value, "0x0");
  assert.ok(call.data.length > 10 + 64 * 2);
  assert.throws(() =>
    registerItemsCall({ store: STORE, packageId: PACKAGE, items: [] }),
  );
  assert.throws(() =>
    registerItemsCall({
      store: STORE,
      packageId: PACKAGE,
      items: new Array(51).fill({ sku: "x", priceWei: "1", maxSupply: 0 }),
    }),
  );
  assert.equal(creatorAttestationCallData(PACKAGE).slice(0, 10), "0x26678ee4"); // creatorAttestation(bytes32)
});

test("a signed attribution selects the attested purchase variants and bad terms are refused", () => {
  const attribution = {
    matchKey: `0x${"a".repeat(64)}`,
    host: "0x4444444444444444444444444444444444444444",
    hostShareBps: 2500,
    attestation: `0x${"ab".repeat(65)}`,
  };
  const native = itemBuyCalls({
    store: STORE,
    packageId: PACKAGE,
    item: { sku: "star-hat", priceWei: "1000000000000000" },
    quantity: 2,
    attribution,
  });
  assert.equal(native.length, 1);
  assert.equal(native[0].data.slice(0, 10), "0xed7358df"); // buyForMatch(uint256,uint256,bytes32,address,uint16,bytes)
  assert.ok(native[0].data.length > 10 + 64 * 6);

  const token = itemBuyCalls({
    store: STORE,
    packageId: PACKAGE,
    item: {
      sku: "star-hat",
      priceWei: "0",
      paymentToken: "0x3333333333333333333333333333333333333333",
      priceToken: "1000",
    },
    attribution,
  });
  assert.equal(token.length, 2);
  assert.equal(token[1].data.slice(0, 10), "0xcf10d456"); // buyWithTokenForMatch(uint256,uint256,bytes32,address,uint16,bytes)
  assert.equal(token[1].value, "0x0");

  assert.throws(() =>
    itemBuyCalls({
      store: STORE,
      packageId: PACKAGE,
      item: { sku: "x", priceWei: "1" },
      attribution: { ...attribution, matchKey: "0x0" },
    }),
  );
  assert.throws(() =>
    itemBuyCalls({
      store: STORE,
      packageId: PACKAGE,
      item: { sku: "x", priceWei: "1" },
      attribution: { ...attribution, host: "0x" + "0".repeat(40) },
    }),
  );
  assert.throws(() =>
    itemBuyCalls({
      store: STORE,
      packageId: PACKAGE,
      item: { sku: "x", priceWei: "1" },
      attribution: { ...attribution, hostShareBps: 10001 },
    }),
  );
  assert.throws(() =>
    itemBuyCalls({
      store: STORE,
      packageId: PACKAGE,
      item: { sku: "x", priceWei: "1" },
      attribution: { ...attribution, attestation: "0x1234" },
    }),
  );
});

test("native items keep their one-call purchase and token prices format plainly", () => {
  const calls = itemBuyCalls({
    store: STORE,
    packageId: PACKAGE,
    item: { sku: "star-hat", priceWei: "1" },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].data.slice(0, 10), "0xd6febde8");
  assert.equal(formatTokenPrice(0n, 18, "GAME"), "Free");
  assert.equal(
    formatTokenPrice(2_500_000_000_000_000_000n, 18, "GAME"),
    "2.5 GAME",
  );
  assert.equal(formatTokenPrice(1_000_000n, 6, "USDC"), "1 USDC");
  assert.throws(() => formatTokenPrice(1n, 37, "X"));
  assert.throws(() => itemPriceToken({}));
});

test("a manifest can list a token-priced item and refuses incomplete payment fields", () => {
  const base = { format: 1, name: "Orb Collect", entry: "client/index.html" };
  const tokenItem = {
    sku: "orb-pass",
    name: "Orb Pass",
    priceWei: "0",
    maxSupply: 0,
    paymentToken: "0x3333333333333333333333333333333333333333",
    priceToken: "2500000000000000000",
    paymentSymbol: "GAME",
    paymentDecimals: 18,
  };
  assert.deepEqual(parseGameManifest({ ...base, items: [tokenItem] }).items, [
    tokenItem,
  ]);
  assert.equal(
    parseGameManifest({
      ...base,
      items: [{ ...tokenItem, priceToken: undefined }],
    }),
    null,
  );
  assert.equal(
    parseGameManifest({
      ...base,
      items: [{ ...tokenItem, paymentSymbol: "" }],
    }),
    null,
  );
  assert.equal(
    parseGameManifest({
      ...base,
      items: [{ ...tokenItem, paymentDecimals: 37 }],
    }),
    null,
  );
  assert.equal(
    parseGameManifest({
      ...base,
      items: [
        {
          ...tokenItem,
          paymentToken: "0x0000000000000000000000000000000000000000",
        },
      ],
    }),
    null,
  );
  assert.equal(
    parseGameManifest({
      ...base,
      items: [{ ...tokenItem, paymentToken: undefined }],
    }),
    null,
  );
});

test("a manifest can point at a token presale and refuses incomplete token blocks", () => {
  const base = { format: 1, name: "Orb Collect", entry: "client/index.html" };
  const token = {
    address: "0x3333333333333333333333333333333333333333",
    presale: "0x4444444444444444444444444444444444444444",
    pack: "100000000000000000000",
    symbol: "ORB",
    paymentSymbol: "CREATE",
    paymentDecimals: 18,
  };
  assert.deepEqual(parseGameManifest({ ...base, token }).token, token);
  assert.equal(
    parseGameManifest({ ...base, token: { ...token, pack: "0" } }),
    null,
  );
  assert.equal(
    parseGameManifest({ ...base, token: { ...token, symbol: "" } }),
    null,
  );
  assert.equal(
    parseGameManifest({ ...base, token: { ...token, paymentDecimals: 37 } }),
    null,
  );
  assert.equal(
    parseGameManifest({ ...base, token: { ...token, presale: "nope" } }),
    null,
  );
  assert.equal(
    parseGameManifest({
      ...base,
      token: { ...token, address: "0x" + "0".repeat(40) },
    }),
    null,
  );
});

test("a manifest can list items and refuses bad ones", () => {
  const base = { format: 1, name: "Orb Collect", entry: "client/index.html" };
  const items = [
    {
      sku: "star-hat",
      name: "Star Hat",
      description: "  A  glowing hat. ",
      priceWei: "1000000000000000",
    },
  ];
  assert.deepEqual(parseGameManifest({ ...base, items }).items, [
    {
      sku: "star-hat",
      name: "Star Hat",
      description: "A glowing hat.",
      priceWei: "1000000000000000",
      maxSupply: 0,
    },
  ]);
  assert.equal(parseGameManifest({ ...base, items: [] }).items, undefined);
  assert.equal(
    parseGameManifest({ ...base, items: [{ ...items[0], sku: "Bad SKU" }] }),
    null,
  );
  assert.equal(
    parseGameManifest({ ...base, items: [{ ...items[0], priceWei: "1e18" }] }),
    null,
  );
  assert.equal(
    parseGameManifest({ ...base, items: [{ ...items[0], maxSupply: -1 }] }),
    null,
  );
  assert.equal(
    parseGameManifest({ ...base, items: [items[0], items[0]] }),
    null,
  );
  assert.equal(
    parseGameManifest({
      ...base,
      items: [{ ...items[0], description: "x".repeat(281) }],
    }),
    null,
  );
});
