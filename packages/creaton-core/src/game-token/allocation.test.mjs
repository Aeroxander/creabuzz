import assert from "node:assert/strict";
import test from "node:test";
import {
  allocateGameTokenSupply,
  EXAMPLE_GAME_TOKEN_ALLOCATION_BPS,
  formatTokenAmount,
} from "./allocation.ts";

const ONE = 10n ** 18n;

test("the example allocation splits a 1B supply into the five buckets and sums back", () => {
  const supply = 1_000_000_000n * ONE;
  const out = allocateGameTokenSupply(
    supply,
    EXAMPLE_GAME_TOKEN_ALLOCATION_BPS,
  );
  assert.equal(out.presale, 50_000_000n * ONE);
  assert.equal(out.cca, 200_000_000n * ONE);
  assert.equal(out.liquidity, 200_000_000n * ONE);
  assert.equal(out.team, 350_000_000n * ONE);
  assert.equal(out.treasury, 200_000_000n * ONE);
  assert.equal(
    out.presale + out.cca + out.liquidity + out.team + out.treasury,
    supply,
  );
});

test("rounding dust goes to the treasury and the parts always sum to the supply", () => {
  const out = allocateGameTokenSupply(101n, {
    presaleBps: 3_333,
    ccaBps: 3_333,
    liquidityBps: 3_334,
    teamBps: 0,
    treasuryBps: 0,
  });
  assert.equal(out.presale, 33n);
  assert.equal(out.cca, 33n);
  assert.equal(out.liquidity, 33n);
  assert.equal(out.team, 0n);
  assert.equal(out.treasury, 2n);
  assert.equal(
    out.presale + out.cca + out.liquidity + out.team + out.treasury,
    101n,
  );
});

test("shares must be whole, bounded and total exactly 10,000 bps", () => {
  assert.throws(
    () => allocateGameTokenSupply(0n, EXAMPLE_GAME_TOKEN_ALLOCATION_BPS),
    /positive/,
  );
  assert.throws(
    () =>
      allocateGameTokenSupply(ONE, {
        ...EXAMPLE_GAME_TOKEN_ALLOCATION_BPS,
        presaleBps: 501,
      }),
    /add up to 10000/,
  );
  assert.throws(
    () =>
      allocateGameTokenSupply(ONE, {
        ...EXAMPLE_GAME_TOKEN_ALLOCATION_BPS,
        teamBps: -1,
      }),
    /between 0 and 10000/,
  );
  assert.throws(
    () =>
      allocateGameTokenSupply(ONE, {
        ...EXAMPLE_GAME_TOKEN_ALLOCATION_BPS,
        presaleBps: 1.5,
      }),
    /between 0 and 10000/,
  );
});

test("a zero fraction and a fractional amount read plainly", () => {
  assert.equal(formatTokenAmount(50_000_000n * ONE, 18), "50,000,000");
  assert.equal(formatTokenAmount(1_234_500n * 10n ** 14n, 18), "123.45");
  assert.equal(formatTokenAmount(1n, 18), "0");
  assert.throws(() => formatTokenAmount(1n, 37), /decimals/);
});
