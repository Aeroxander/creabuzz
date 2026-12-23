import assert from "node:assert/strict";
import test from "node:test";
import {
  BPS,
  canOpenFirstCcaRound,
  ccaFloorPerWholeToken,
  DEFAULT_CCA_SPREAD_BPS,
  MAX_CCA_SPREAD_BPS,
  presaleCost,
  presaleCcaFloorQ96,
  Q96,
} from "./presale.ts";

const ONE = 10n ** 18n;

test("presale cost rounds dust up and never gives tokens away for zero", () => {
  const price = 10n ** 16n; // 0.01 CREATE per whole token
  assert.equal(presaleCost(100n * ONE, price), ONE);
  assert.equal(presaleCost(1n, price), 1n);
  assert.equal(presaleCost(1n * ONE + 1n, price), price + 1n);
  assert.equal(presaleCost(50n * ONE, price), ONE / 2n);
});

test("a six-decimal payment token still uses the whole-token price", () => {
  // 1 USDC per whole token = 1_000_000 base units. 10 tokens cost 10 USDC.
  assert.equal(presaleCost(10n * ONE, 1_000_000n), 10_000_000n);
  // 0.000001 token costs one USDC base unit (ceil).
  assert.equal(presaleCost(10n ** 12n, 1_000_000n), 1n);
});

test("the CCA floor is slightly above the presale price, in Q96", () => {
  const price = 10n ** 16n; // 0.01 CREATE
  assert.equal(DEFAULT_CCA_SPREAD_BPS, 1_000);
  assert.equal(ccaFloorPerWholeToken(price), 11n * 10n ** 15n); // 0.011 CREATE
  // 0.011 * 2**96 = 11 * 2**96 / 1000; round the Q96 value up so the floor is never below the target.
  assert.equal(presaleCcaFloorQ96(price), (11n * Q96 + 999n) / 1000n);
  assert.equal(ccaFloorPerWholeToken(price, 0), price);
  assert.equal(ccaFloorPerWholeToken(price, 250), 1025n * 10n ** 13n); // +2.5%
});

test("spreads and decimals are bounded", () => {
  assert.throws(() => ccaFloorPerWholeToken(0n), /positive/);
  assert.throws(() => ccaFloorPerWholeToken(10n, -1), /between/);
  assert.throws(
    () => ccaFloorPerWholeToken(10n, MAX_CCA_SPREAD_BPS + 1),
    /between/,
  );
  assert.throws(() => presaleCost(1n, 0n), /positive/);
  assert.throws(() => presaleCost(0n, 1n), /positive/);
  assert.throws(() => presaleCost(1n, 1n, 37), /decimals/);
});

test("the CCA cannot open until a configured presale has sold out", () => {
  const draft = { phase: "draft", rounds: [] };
  const presaleOpen = { phase: "presale_open", rounds: [] };
  assert.equal(canOpenFirstCcaRound(draft), true);
  assert.equal(canOpenFirstCcaRound(presaleOpen, { soldOut: false }), false);
  assert.equal(canOpenFirstCcaRound(presaleOpen, { soldOut: true }), true);
  assert.equal(canOpenFirstCcaRound(draft, { soldOut: false }), false);
  assert.equal(
    canOpenFirstCcaRound(
      { phase: "presale_open", rounds: [{}] },
      { soldOut: true },
    ),
    false,
  );
  assert.equal(
    canOpenFirstCcaRound(
      { phase: "round_open", rounds: [] },
      { soldOut: true },
    ),
    false,
  );
});
