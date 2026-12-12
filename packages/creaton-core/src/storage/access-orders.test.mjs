// The signed buy in code (access-orders.ts), held to the shared vectors in test-fixtures/access-orders.json that the Solidity
// test of AccessOrders reads too (AccessOrders.t.sol, test_theSharedFixtureHoldsTheSameVectorsAsTheContractTests), and to an
// independent EIP-712 hasher written in this file, so the typed data a wallet hashes is proved to be the digest the contract
// computes.
// Run with: node --experimental-strip-types --test src/storage/access-orders.test.mjs
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { keccak_256 } from "@noble/hashes/sha3.js";
import {
  bytesToHex,
  concatBytes,
  hexToBytes,
  utf8ToBytes,
} from "@noble/hashes/utils.js";

import { recoverWallet } from "../account/wallet-proof.ts";
import { selectorOf } from "../launchpad/evmAbi.ts";
import { signatureOf } from "../pot/abi-codec.ts";
import { ACCESS_ORDERS_ABI } from "./access-orders-abi.generated.ts";
import {
  buildOrder,
  checkOrder,
  DEFAULT_ORDER_TTL,
  domainSeparator,
  FILL_SIGNATURE,
  fillCalldata,
  firstFreeNonce,
  MAX_ORDER_TTL,
  MAX_UINT256,
  nonceWordAndBit,
  ORDER_DOMAIN_NAME,
  ORDER_DOMAIN_VERSION,
  ORDER_KINDS,
  ORDER_TYPE,
  OrderError,
  orderAllowanceNeeded,
  orderDigest,
  orderDomain,
  orderPermitTypedData,
  orderStructHash,
  orderTypedData,
  PERMIT_TYPE,
  permitDigest,
  permitTypedData,
  permitValue,
  recoverOrderSigner,
  stopRenewalsPermitTypedData,
} from "./access-orders.ts";

const fx = JSON.parse(
  readFileSync(
    new URL("../../test-fixtures/access-orders.json", import.meta.url),
    "utf8",
  ),
);
const domain = orderDomain(fx.domain.chainId, fx.domain.verifyingContract);
const orderOf = (entry) => ({
  buyer: fx.buyer,
  kind: entry.kind,
  plan: fx.plan,
  number: entry.number,
  scope: entry.scope,
  months: entry.months,
  to: entry.to,
  maxPrice: BigInt(entry.maxPrice),
  maxCutBps: entry.maxCutBps,
  nonce: BigInt(entry.nonce),
  deadline: entry.deadline,
});
const vector = (name) => fx.orders.find((o) => o.name === name);
const keccak = (bytes) => keccak_256(bytes);
const hex = (bytes) => `0x${bytesToHex(bytes)}`;
const addr = (n) => `0x${n.toString(16).padStart(40, "0")}`;
const OTHER = addr(0xbeef);
const throwsCode = (fn, code, why) =>
  assert.throws(
    fn,
    (e) => e instanceof OrderError && e.code === code,
    why ?? code,
  );

// --- An independent EIP-712 hasher (atomic types and strings: all an order, a permit and a domain use) ----------------------------

function encodeType(primary, types) {
  return `${primary}(${types[primary].map((f) => `${f.type} ${f.name}`).join(",")})`;
}
function encodeValue(type, value) {
  const word = new Uint8Array(32);
  if (type === "string") return keccak(utf8ToBytes(value));
  if (type === "bytes32") return hexToBytes(value.slice(2));
  if (type === "address") {
    word.set(hexToBytes(value.slice(2)), 12);
    return word;
  }
  if (/^uint\d+$/.test(type)) {
    word.set(hexToBytes(BigInt(value).toString(16).padStart(64, "0")));
    return word;
  }
  throw new Error(`type ${type} is not handled`);
}
function hashStruct(primary, types, message) {
  return keccak(
    concatBytes(
      keccak(utf8ToBytes(encodeType(primary, types))),
      ...types[primary].map((f) => encodeValue(f.type, message[f.name])),
    ),
  );
}
/** What a wallet computes for `eth_signTypedData_v4` from the JSON alone. */
function walletDigest(typed) {
  return hex(
    keccak(
      concatBytes(
        Uint8Array.of(0x19, 0x01),
        hashStruct("EIP712Domain", typed.types, typed.domain),
        hashStruct(typed.primaryType, typed.types, typed.message),
      ),
    ),
  );
}

// --- The order's type, domain and the four vectors ------------------------------------------------------------------------------

test("the order's type, its hash, the domain and the separator are the shared fixture's", () => {
  assert.equal(ORDER_TYPE, fx.orderType);
  assert.equal(hex(keccak(utf8ToBytes(ORDER_TYPE))), fx.orderTypeHash);
  assert.equal(ORDER_DOMAIN_NAME, fx.domain.name);
  assert.equal(ORDER_DOMAIN_VERSION, fx.domain.version);
  assert.equal(domainSeparator(domain), fx.domain.separator);
});

const SALES_ORDERS = fileURLToPath(
  new URL("../../../../contracts/seal/src/AccessOrders.sol", import.meta.url),
);

test("the type string, the name and the version are the ones AccessOrders.sol spells", {
  skip: existsSync(SALES_ORDERS)
    ? false
    : "SKIPPED: contracts/seal/src/AccessOrders.sol is not here. Nothing was compared.",
}, () => {
  const text = readFileSync(SALES_ORDERS, "utf8");
  const type = /ORDER_TYPE =\s*"([^"]+)"/.exec(text)?.[1];
  assert.equal(type, ORDER_TYPE);
  assert.match(
    text,
    new RegExp(`EIP712\\("${ORDER_DOMAIN_NAME}", "${ORDER_DOMAIN_VERSION}"\\)`),
  );
});

test("the four digests of the fixture are reproduced, and the struct hash of the first", () => {
  assert.equal(fx.orders.length, 4);
  for (const entry of fx.orders)
    assert.equal(orderDigest(orderOf(entry), domain), entry.digest, entry.name);
  assert.equal(
    orderStructHash(orderOf(vector("item"))),
    vector("item").structHash,
  );
});

test("the four signatures recover to the buyer (an order is good only for the account that signed it)", () => {
  for (const entry of fx.orders)
    assert.equal(
      recoverOrderSigner(orderOf(entry), domain, entry.signature),
      fx.buyer.toLowerCase(),
      entry.name,
    );
});

test("a signature is good for one chain and one contract only: in any other domain it recovers to a stranger", () => {
  const entry = vector("item");
  for (const other of [
    orderDomain(fx.domain.chainId + 1, fx.domain.verifyingContract),
    orderDomain(fx.domain.chainId, addr(0x2)),
    { ...domain, version: "2" },
    { ...domain, name: "Creaton Orders 2" },
  ])
    assert.notEqual(
      recoverOrderSigner(orderOf(entry), other, entry.signature),
      fx.buyer.toLowerCase(),
    );
});

test("the typed data a wallet signs hashes, by an independent EIP-712 hasher, to the contract's digest", () => {
  for (const entry of fx.orders) {
    const typed = orderTypedData(orderOf(entry), domain);
    assert.equal(typed.primaryType, "Order");
    assert.equal(walletDigest(typed), entry.digest, entry.name);
    JSON.stringify(typed); // no bigint: it survives the trip to a wallet
  }
});

test("the typed data's fields are the contract's type, in its order, so a wallet shows the same names", () => {
  const typed = orderTypedData(orderOf(vector("item")), domain);
  const inType = typed.types.Order.map((f) => `${f.type} ${f.name}`).join(",");
  assert.equal(`Order(${inType})`, ORDER_TYPE);
  assert.deepEqual(
    typed.types.EIP712Domain.map((f) => f.name),
    ["name", "version", "chainId", "verifyingContract"],
  );
  assert.deepEqual(
    Object.keys(typed.message),
    typed.types.Order.map((f) => f.name),
  );
});

test("every field of an order moves the digest (a field left out of the hash would let a relayer change it)", () => {
  const item = orderOf(vector("item"));
  const pass = orderOf(vector("pass"));
  const gift = orderOf(vector("gift"));
  const changed = [
    ["buyer", item, { buyer: OTHER }],
    ["plan", item, { plan: `0x${"bb".repeat(32)}` }],
    ["number", item, { number: 8 }],
    ["scope", pass, { scope: 2 }],
    ["months", gift, { months: 7 }],
    ["to", item, { to: OTHER }],
    ["maxPrice", item, { maxPrice: 4_000_001n }],
    ["maxCutBps", item, { maxCutBps: 501 }],
    ["nonce", item, { nonce: 2n }],
    ["deadline", item, { deadline: 1_800_000_001 }],
  ];
  for (const [field, base, patch] of changed)
    assert.notEqual(
      orderDigest({ ...base, ...patch }, domain),
      orderDigest(base, domain),
      field,
    );
  // `kind` is bound by the vectors themselves: the four differ in kind and each matches its own digest
  assert.equal(new Set(fx.orders.map((o) => o.digest)).size, 4);
});

// --- The rules of an order -------------------------------------------------------------------------------------------------------

test("the four vectors pass the rules, and each rule of the contract's per-field table refuses with BadOrder", () => {
  for (const entry of fx.orders) checkOrder(orderOf(entry));
  const item = orderOf(vector("item"));
  const pass = orderOf(vector("pass"));
  const sub = orderOf(vector("subscribe"));
  const gift = orderOf(vector("gift"));
  const ZERO = addr(0);
  const refused = [
    ["buyer zero", { ...item, buyer: ZERO }],
    ["buyer not an address", { ...item, buyer: "0x12" }],
    ["kind 0", { ...item, kind: 0 }],
    ["kind 5", { ...item, kind: 5 }],
    ["kind pass with an item's number", { ...item, kind: 2 }],
    ["kind subscribe with an item's number", { ...item, kind: 3 }],
    ["pass with a number", { ...pass, number: 1 }],
    ["pass scope 3", { ...pass, scope: 3 }],
    ["item with a scope", { ...item, scope: 1 }],
    ["gift months 7 on an item", { ...item, months: 1 }],
    ["gift months 0", { ...gift, months: 0 }],
    ["gift months 13", { ...gift, months: 13 }],
    ["gift with a number", { ...gift, number: 1 }],
    ["gift with a scope", { ...gift, scope: 1 }],
    ["item to zero", { ...item, to: ZERO }],
    ["pass to zero", { ...pass, to: ZERO }],
    ["gift to zero", { ...gift, to: ZERO }],
    ["subscribe to someone else", { ...sub, to: OTHER }],
    ["subscribe with months", { ...sub, months: 1 }],
    ["number past 32 bits", { ...item, number: 2 ** 32 }],
    ["negative price", { ...item, maxPrice: -1n }],
    ["cut past 16 bits", { ...item, maxCutBps: 65_536 }],
    ["nonce past 256 bits", { ...item, nonce: 1n << 256n }],
    ["a plan of 31 bytes", { ...item, plan: `0x${"aa".repeat(31)}` }],
  ];
  for (const [why, bad] of refused) {
    throwsCode(() => checkOrder(bad), "BadOrder", why);
    // and a bad order never reaches a wallet or a hash
    throwsCode(() => orderTypedData(bad, domain), "BadOrder", why);
    throwsCode(() => orderDigest(bad, domain), "BadOrder", why);
    throwsCode(() => fillCalldata(bad, "0x00"), "BadOrder", why);
  }
});

test("the domain is checked too: a chain id and an address", () => {
  throwsCode(() => orderDomain(0, addr(1)), "BadOrder");
  throwsCode(() => orderDomain(4663, "0x12"), "BadOrder");
  assert.equal(
    orderDomain(4663, addr(1).toUpperCase().replace("0X", "0x"))
      .verifyingContract,
    addr(1),
  );
});

// --- Building an order -------------------------------------------------------------------------------------------------------------

const base = {
  buyer: fx.buyer,
  plan: fx.plan,
  maxPrice: 4_000_000n,
  maxCutBps: 500,
  nonce: 1n,
  chainNow: 1_800_000_000 - DEFAULT_ORDER_TTL,
};

test("buildOrder makes the fixture's four orders from plain inputs: the deadline is the chain's time plus 30 minutes", () => {
  assert.deepEqual(
    buildOrder({ ...base, kind: "item", number: 7 }),
    orderOf(vector("item")),
  );
  assert.deepEqual(
    buildOrder({
      ...base,
      kind: "pass",
      scope: 1,
      to: vector("pass").to,
      maxPrice: 20_000_000n,
      nonce: 258n,
    }),
    orderOf(vector("pass")),
  );
  assert.deepEqual(
    buildOrder({
      ...base,
      kind: "subscribe",
      maxPrice: 8_000_000n,
      nonce: 2n,
      chainNow: 1_800_003_600 - DEFAULT_ORDER_TTL,
    }),
    orderOf(vector("subscribe")),
  );
  assert.deepEqual(
    buildOrder({
      ...base,
      kind: "gift",
      months: 6,
      to: vector("gift").to,
      maxPrice: 8_000_000n,
      nonce: 3n,
    }),
    orderOf(vector("gift")),
  );
  assert.equal(DEFAULT_ORDER_TTL, 1_800);
  assert.equal(MAX_ORDER_TTL, 86_400);
});

test("the deadline is built from the chain's time and never from the device's clock", () => {
  const chainNow = 1_700_000_000;
  const real = Date.now;
  try {
    for (const skew of [86_400, -86_400, 0, 10 * 86_400]) {
      Date.now = () => (chainNow + skew) * 1000;
      assert.equal(
        buildOrder({ ...base, kind: "item", number: 1, chainNow }).deadline,
        chainNow + 1_800,
        `skew ${skew}`,
      );
      const stop = stopRenewalsPermitTypedData({
        token: fx.permit.domain,
        owner: fx.buyer,
        spender: fx.permit.spender,
        tokenNonce: 1n,
        chainNow,
      });
      assert.equal(
        stop.message.deadline,
        String(chainNow + 1_800),
        `stop, skew ${skew}`,
      );
    }
  } finally {
    Date.now = real;
  }
});

test("a longer or shorter life is the caller's, within a second and a day; beyond is refused before the wallet", () => {
  const at = (ttl) => buildOrder({ ...base, kind: "item", number: 1, ttl });
  assert.equal(at(1).deadline, base.chainNow + 1);
  assert.equal(at(86_400).deadline, base.chainNow + 86_400);
  throwsCode(() => at(86_401), "DeadlineTooFar");
  throwsCode(() => at(0), "BadOrder");
  throwsCode(() => at(-5), "BadOrder");
  throwsCode(() => at(1.5), "BadOrder");
  throwsCode(
    () => buildOrder({ ...base, kind: "item", number: 1, chainNow: 0 }),
    "BadOrder",
  );
  throwsCode(
    () =>
      buildOrder({ ...base, kind: "item", number: 1, chainNow: Number.NaN }),
    "BadOrder",
  );
});

test("buildOrder refuses what the contract would, before any wallet prompt", () => {
  const item = { ...base, kind: "item", number: 7 };
  throwsCode(
    () => buildOrder({ ...item, buyer: addr(0) }),
    "BadOrder",
    "buyer zero",
  );
  throwsCode(() => buildOrder({ ...item, to: addr(0) }), "BadOrder", "to zero");
  throwsCode(
    () => buildOrder({ ...base, kind: "gift", months: 6 }),
    "BadOrder",
    "a gift needs the person",
  );
  throwsCode(
    () => buildOrder({ ...base, kind: "gift", months: 13, to: OTHER }),
    "BadOrder",
    "13 months",
  );
  throwsCode(
    () => buildOrder({ ...base, kind: "pass", scope: 3 }),
    "BadOrder",
    "scope 3",
  );
  throwsCode(
    () => buildOrder({ ...base, kind: "pass", scope: 1, number: 4 }),
    "BadOrder",
    "a field the kind does not use is refused, never ignored",
  );
  throwsCode(
    () => buildOrder({ ...base, kind: "subscribe", to: OTHER }),
    "BadOrder",
    "subscribe to someone else",
  );
  throwsCode(
    () => buildOrder({ ...item, maxPrice: 0n }),
    "BadOrder",
    "a price of zero",
  );
  throwsCode(
    () => buildOrder({ ...item, number: 2 ** 31 }),
    "BadOrder",
    "a post number with the top bit is an item's reserved bit",
  );
  throwsCode(
    () => buildOrder({ ...base, kind: "refund" }),
    "BadOrder",
    "an unknown kind",
  );
});

// --- Nonces -------------------------------------------------------------------------------------------------------------------------

test("a nonce is a word and a bit, as the fixture says", () => {
  for (const r of fx.nonces.rows) {
    const slot = nonceWordAndBit(BigInt(r.nonce));
    assert.equal(slot.word, BigInt(r.word), r.nonce);
    assert.equal(slot.bit, r.bit, r.nonce);
    assert.equal(slot.mask, 1n << BigInt(r.bit));
    assert.equal(
      (slot.word << 8n) | BigInt(slot.bit),
      BigInt(r.nonce),
      "and back",
    );
  }
  assert.throws(() => nonceWordAndBit(-1n), OrderError);
  assert.throws(() => nonceWordAndBit(1n << 256n), OrderError);
});

test("the first free nonce skips what the chain used and what is signed but not yet filled, and says when a word is full", () => {
  assert.equal(firstFreeNonce(0n), 0n);
  assert.equal(firstFreeNonce(0b1011n), 2n);
  assert.equal(
    firstFreeNonce(0b1011n, 0n, [2n]),
    4n,
    "a reserved nonce counts as used",
  );
  assert.equal(firstFreeNonce(0n, 0n, [0n, 1n]), 2n);
  assert.equal(firstFreeNonce(0n, 3n), 3n * 256n, "another word");
  assert.equal(
    firstFreeNonce(0n, 3n, [0n, 1n, 3n * 256n]),
    3n * 256n + 1n,
    "only reservations in this word count",
  );
  assert.equal(firstFreeNonce((1n << 256n) - 1n), null, "a full word");
  assert.equal(firstFreeNonce((1n << 256n) - 2n), 0n);
});

// --- The permit -----------------------------------------------------------------------------------------------------------------------

const token = fx.permit.domain;
const SPENDER = fx.permit.spender;
const permitInput = (v) => ({
  token,
  owner: fx.buyer,
  spender: SPENDER,
  value: BigInt(v.value),
  nonce: BigInt(v.nonce),
  deadline: Number(v.deadline),
});

test("the permit's type and the dollar's separator are the fixture's, and both permit vectors are reproduced", () => {
  assert.equal(hex(keccak(utf8ToBytes(PERMIT_TYPE))), fx.permit.typeHash);
  assert.equal(domainSeparator(token), token.separator);
  for (const v of fx.permit.vectors) {
    assert.equal(permitDigest(permitInput(v)), v.digest, v.name);
    assert.equal(
      walletDigest(permitTypedData(permitInput(v))),
      v.digest,
      `${v.name}: typed data`,
    );
    assert.equal(
      recoverWallet(hexToBytes(v.digest.slice(2)), v.signature),
      fx.buyer.toLowerCase(),
      `${v.name}: signed by the buyer`,
    );
  }
});

test("what the buyer signs as a permit is the allowance now plus what the order needs, never a bare price", () => {
  const kinds = {
    item: { ...base, kind: "item", number: 1 },
    pass: { ...base, kind: "pass", scope: 1 },
    subscribe: { ...base, kind: "subscribe" },
    gift: { ...base, kind: "gift", to: OTHER },
  };
  for (const r of fx.permit.values.rows) {
    const order = buildOrder({
      ...kinds[r.kind],
      maxPrice: BigInt(r.maxPrice),
      ...(r.kind === "gift" ? { months: r.months } : {}),
    });
    assert.equal(
      permitValue(BigInt(r.current), orderAllowanceNeeded(order)),
      BigInt(r.value),
      `${r.kind} with ${r.current} now`,
    );
  }
  assert.equal(permitValue(500n, 4n), 504n, "500 now and 4 more is 504, not 4");
  assert.equal(permitValue(0n, 4n), 4n);
  assert.equal(
    permitValue(MAX_UINT256, 1n),
    MAX_UINT256,
    "capped, never wrapped",
  );
  assert.equal(permitValue(MAX_UINT256 - 1n, 5n), MAX_UINT256);
});

test("a permit is refused for a need of zero or less, a negative allowance or a number that is not a number", () => {
  assert.throws(() => permitValue(0n, 0n), OrderError);
  assert.throws(() => permitValue(0n, -1n), OrderError);
  assert.throws(() => permitValue(-1n, 5n), OrderError);
  assert.throws(() => permitValue(0n, 5), OrderError);
  assert.throws(() => permitValue(MAX_UINT256 + 1n, 5n), OrderError);
});

test("the permit that goes with an order expires with the order and raises the allowance by what it needs: it is the fixture's 'raise' permit", () => {
  const item = orderOf(vector("item"));
  const typed = orderPermitTypedData({
    order: item,
    token,
    spender: SPENDER,
    currentAllowance: 500n,
    tokenNonce: 0n,
  });
  const raise = fx.permit.vectors.find((v) => v.name === "raise");
  assert.equal(walletDigest(typed), raise.digest);
  assert.equal(typed.message.value, "4000500");
  assert.equal(
    typed.message.deadline,
    String(item.deadline),
    "never later than the order, or the contract skips it",
  );
  assert.equal(typed.message.spender, SPENDER);
});

test("stopping renewals without gas is a permit of value 0 that expires in 30 minutes of chain time: it is the fixture's 'stop' permit", () => {
  const stop = fx.permit.vectors.find((v) => v.name === "stop");
  const typed = stopRenewalsPermitTypedData({
    token,
    owner: fx.buyer,
    spender: SPENDER,
    tokenNonce: 1n,
    chainNow: 1_800_000_000,
  });
  assert.equal(typed.message.value, "0");
  assert.equal(walletDigest(typed), stop.digest);
  throwsCode(
    () =>
      stopRenewalsPermitTypedData({
        token,
        owner: fx.buyer,
        spender: SPENDER,
        tokenNonce: 1n,
        chainNow: 1_800_000_000,
        ttl: 86_401,
      }),
    "BadOrder",
  );
  throwsCode(
    () =>
      stopRenewalsPermitTypedData({
        token,
        owner: fx.buyer,
        spender: SPENDER,
        tokenNonce: 1n,
        chainNow: 0,
      }),
    "BadOrder",
  );
});

// --- The relayer's call --------------------------------------------------------------------------------------------------------------

test("the call to fill is what `cast calldata` makes, with and without a permit", () => {
  const item = vector("item");
  const order = orderOf(item);
  assert.equal(fx.fillCalldata.selector, selectorOf(FILL_SIGNATURE));
  assert.equal(
    fillCalldata(order, item.signature),
    fx.fillCalldata.withoutPermit,
  );
  const raise = fx.permit.vectors.find((v) => v.name === "raise");
  assert.equal(
    fillCalldata(order, item.signature, {
      value: BigInt(raise.value),
      deadline: Number(raise.deadline),
      signature: raise.signature,
    }),
    fx.fillCalldata.withPermit,
  );
});

test("fill's text is the generated ABI's, so a changed contract shows up here", () => {
  const fill = ACCESS_ORDERS_ABI.find(
    (i) => i.type === "function" && i.name === "fill",
  );
  assert.equal(signatureOf(fill), FILL_SIGNATURE);
  assert.equal(selectorOf(FILL_SIGNATURE), "0x91c3b4bb");
  const names = ORDER_KINDS;
  assert.deepEqual(names, { item: 1, pass: 2, subscribe: 3, gift: 4 });
});

test("a signature that is not hex is refused before it is sent", () => {
  const order = orderOf(vector("item"));
  throwsCode(() => fillCalldata(order, "not hex"), "BadOrder");
  throwsCode(
    () =>
      fillCalldata(order, "0x00", { value: 1n, deadline: 1, signature: "zz" }),
    "BadOrder",
  );
});
