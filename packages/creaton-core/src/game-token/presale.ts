/**
 * Pure price math for the game-token presale and the CCA floor that follows it.
 *
 * A presale price is stated in currency base units per **whole** game token (10**tokenDecimals base units), so the same
 * number works for an 18-decimal CREATE or a 6-decimal USDC. Buyers pay the ceiling of their cost in base units, so a
 * dust-sized purchase is never free. The CCA floor is the presale price plus a configured spread, expressed in the
 * CCA's Q96 price format (currency base units per token base unit, times 2**96).
 *
 * The contracts are the authority for a live sale's price, sold amount and cap; these helpers are for planning,
 * display and the launch controller, and are pinned against the presale contract's quote() rounding.
 */
import type { GameTokenLaunch } from "./launch-campaign.ts";

export const Q96 = 1n << 96n;
export const BPS = 10_000n;
/** The most the CCA floor may sit above the presale price (50%). */
export const MAX_CCA_SPREAD_BPS = 5_000;
/** The default “slightly higher” CCA floor: presale price + 10%. */
export const DEFAULT_CCA_SPREAD_BPS = 1_000;

const MAX_DECIMALS = 36;

function checkedDecimals(tokenDecimals: number): bigint {
  if (
    !Number.isInteger(tokenDecimals) ||
    tokenDecimals < 0 ||
    tokenDecimals > MAX_DECIMALS
  ) {
    throw new Error("A token must have between 0 and 36 decimals.");
  }
  return 10n ** BigInt(tokenDecimals);
}

function checkedPrice(value: bigint): bigint {
  if (typeof value !== "bigint" || value <= 0n) {
    throw new Error(
      "A presale price must be a positive whole number of currency base units.",
    );
  }
  return value;
}

function checkedAmount(value: bigint): bigint {
  if (typeof value !== "bigint" || value <= 0n) {
    throw new Error(
      "An amount must be a positive whole number of token base units.",
    );
  }
  return value;
}

/** What `amount` base units of the game token cost at a whole-token price, rounded up to the next base unit. */
export function presaleCost(
  amount: bigint,
  pricePerWholeToken: bigint,
  tokenDecimals = 18,
): bigint {
  const amountBase = checkedAmount(amount);
  const price = checkedPrice(pricePerWholeToken);
  const unit = checkedDecimals(tokenDecimals);
  return (amountBase * price + unit - 1n) / unit;
}

/** The price per whole token after a spread in basis points, rounded up (never below the presale price). */
export function ccaFloorPerWholeToken(
  pricePerWholeToken: bigint,
  spreadBps = DEFAULT_CCA_SPREAD_BPS,
): bigint {
  const price = checkedPrice(pricePerWholeToken);
  if (
    !Number.isInteger(spreadBps) ||
    spreadBps < 0 ||
    spreadBps > MAX_CCA_SPREAD_BPS
  ) {
    throw new Error(
      `The CCA spread must be between 0 and ${MAX_CCA_SPREAD_BPS} basis points.`,
    );
  }
  return (price * (BPS + BigInt(spreadBps)) + BPS - 1n) / BPS;
}

/**
 * The CCA `floorPrice` in Q96 for a presale price plus spread.
 *
 * With the presale price in currency base units per whole token, this is:
 *   ceil(ceil(price * (1 + spread)) * 2**96 / 10**tokenDecimals)
 * The CCA's own floor is a raw-unit ratio, so both tokens' decimals stay in base units; the CCA will quote the same
 * nominal price the presale did.
 */
export function presaleCcaFloorQ96(
  pricePerWholeToken: bigint,
  tokenDecimals = 18,
  spreadBps = DEFAULT_CCA_SPREAD_BPS,
): bigint {
  const unit = checkedDecimals(tokenDecimals);
  const floorWhole = ccaFloorPerWholeToken(pricePerWholeToken, spreadBps);
  return (floorWhole * Q96 + unit - 1n) / unit;
}

/** Whether a campaign may open its first CCA round: with a presale it must have sold out first. */
export function canOpenFirstCcaRound(
  campaign: Pick<GameTokenLaunch, "phase" | "rounds">,
  presale?: { soldOut: boolean } | null,
): boolean {
  if (campaign.rounds.length !== 0) return false;
  if (presale)
    return (
      presale.soldOut &&
      (campaign.phase === "presale_open" || campaign.phase === "draft")
    );
  return campaign.phase === "draft";
}
