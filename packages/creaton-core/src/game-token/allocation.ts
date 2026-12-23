/**
 * A supply-allocation planner for a game token. These are the launch holder's terms, not contract defaults: the helper
 * turns a supply and basis-point shares into token amounts for the presale, CCA sale, liquidity reserve, team and
 * treasury wallets. Shares must add up to exactly 10,000 bps; rounding dust goes to the treasury so the parts always
 * sum back to the supply.
 */
export const ALLOCATION_BPS = 10_000n;

export interface GameTokenAllocationBps {
  /** Tokens sold in the fixed-price presale. */
  presaleBps: number;
  /** Tokens offered in CCA rounds. */
  ccaBps: number;
  /** Tokens reserved for the standard Liquidity Launcher / v4 pool. */
  liquidityBps: number;
  /** Team allocation (put this behind a vesting wallet). */
  teamBps: number;
  /** Remaining treasury/community allocation; also receives rounding dust. */
  treasuryBps: number;
}

export interface GameTokenAllocation {
  presale: bigint;
  cca: bigint;
  liquidity: bigint;
  team: bigint;
  treasury: bigint;
}

/** An illustrative starting point only; the launch holder chooses the real numbers. */
export const EXAMPLE_GAME_TOKEN_ALLOCATION_BPS: GameTokenAllocationBps = {
  presaleBps: 500,
  ccaBps: 2_000,
  liquidityBps: 2_000,
  teamBps: 3_500,
  treasuryBps: 2_000,
};

function checkedShare(value: number, label: string): number {
  if (!Number.isInteger(value) || value < 0 || value > Number(ALLOCATION_BPS)) {
    throw new Error(
      `${label} must be a whole number of basis points between 0 and 10000.`,
    );
  }
  return value;
}

/** Split `supply` into the five buckets; the treasury absorbs rounding dust. */
export function allocateGameTokenSupply(
  supply: bigint,
  bps: GameTokenAllocationBps,
): GameTokenAllocation {
  if (typeof supply !== "bigint" || supply <= 0n) {
    throw new Error(
      "A token supply must be a positive whole number of base units.",
    );
  }
  const shares = {
    presale: checkedShare(bps.presaleBps, "presaleBps"),
    cca: checkedShare(bps.ccaBps, "ccaBps"),
    liquidity: checkedShare(bps.liquidityBps, "liquidityBps"),
    team: checkedShare(bps.teamBps, "teamBps"),
    treasury: checkedShare(bps.treasuryBps, "treasuryBps"),
  };
  const totalBps = Object.values(shares).reduce((sum, value) => sum + value, 0);
  if (totalBps !== Number(ALLOCATION_BPS)) {
    throw new Error(
      `The allocation shares must add up to 10000 basis points (got ${totalBps}).`,
    );
  }
  const presale = (supply * BigInt(shares.presale)) / ALLOCATION_BPS;
  const cca = (supply * BigInt(shares.cca)) / ALLOCATION_BPS;
  const liquidity = (supply * BigInt(shares.liquidity)) / ALLOCATION_BPS;
  const team = (supply * BigInt(shares.team)) / ALLOCATION_BPS;
  const treasury = supply - presale - cca - liquidity - team;
  return { presale, cca, liquidity, team, treasury };
}

/** A short human amount for a base-unit token amount (trims trailing zeros; up to 4 fraction digits). */
export function formatTokenAmount(amount: bigint, decimals: number): string {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) {
    throw new Error("A token amount needs 0–36 decimals.");
  }
  const unit = 10n ** BigInt(decimals);
  const whole = (amount / unit).toLocaleString("en-US");
  const fraction = (amount % unit)
    .toString()
    .padStart(decimals, "0")
    .slice(0, 4)
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}
