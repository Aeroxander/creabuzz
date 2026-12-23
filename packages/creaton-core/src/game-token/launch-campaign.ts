/**
 * The v1 launch campaign for a game token: a series of Uniswap Continuous Clearing Auction (CCA) rounds until one
 * graduates, or the campaign runs out of rounds.
 *
 * A game does not need a token to be playable. When its maker opens a token launch, the game's own token is offered in
 * a small fixed tranche, priced in CREATE, with a soft cap (`requiredCurrencyRaised`). A round that ends below the soft
 * cap refunds every bid and returns its unsold tokens; the same tranche can be tried again in a later round. The first
 * round that ends at or above the soft cap graduates; there are no further rounds, and the pool is seeded from it.
 *
 * This module is the pure state machine and the next round's parameters. It does not read a chain, a block clock, or
 * storage: the caller supplies the block number to open a round and the auction's settled facts
 * (`finalized`, `currencyRaised`, `graduated`). A round is only treated as failed after it has finalized, so a read
 * taken before the end block can never turn a still-running auction into a retry. Everything is immutable: each
 * accepted action returns a new campaign and leaves the old one as it was.
 *
 * CCA counts in blocks, not seconds. `roundBlocks` is the caller's chosen bidding window (one week of the target
 * chain's blocks, for example); the platform's launch controller computes it per chain.
 *
 * Before opening the next round after a failure, the caller must have swept the previous auction's unsold tokens back
 * from its `tokensRecipient`. This state machine tracks the auction result, not token custody.
 */

import { MAX_CCA_SPREAD_BPS } from "./presale.ts";

export const GAME_TOKEN_LAUNCH_VERSION = 1 as const;

/** A campaign is at most a year of weekly rounds. A longer one is a new campaign with fresh terms. */
export const MAX_CAMPAIGN_ROUNDS = 52;

const MAX_UINT128 = (1n << 128n) - 1n;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** The terms that stay the same for every round of a campaign. */
export interface LaunchPolicy {
  /** Tokens offered in each round, in the token's base units. The same tranche is tried again after a failed round. */
  trancheTokens: bigint;
  /** The soft cap: `requiredCurrencyRaised` for each CCA round, in CREATE's base units. */
  requiredCurrencyRaised: bigint;
  /** How many CCA rounds may be opened before the campaign ends without launching. */
  maxRounds: number;
  /** Blocks in one round's bidding window (startBlock to endBlock). */
  roundBlocks: number;
  /** Blocks after endBlock before the round can be claimed (CCA's claimBlock = endBlock + claimDelayBlocks). */
  claimDelayBlocks: number;
  /** Optional fixed-price presale that must sell out before the first CCA round. */
  presale?: {
    /** The deployed GameTokenPresale contract. */
    address: string;
    /** The CCA floor sits this many basis points above the presale price (0–5000). */
    spreadBps: number;
  };
}

export type LaunchPhase =
  | "presale_open"
  | "draft"
  | "round_open"
  | "round_failed"
  | "exhausted"
  | "graduated"
  | "pool_live"
  | "cancelled";

export type RoundResult = "open" | "failed" | "graduated";

export interface LaunchRound {
  /** 1-based. */
  number: number;
  startBlock: number;
  endBlock: number;
  claimBlock: number;
  /** The tranche this round offered, copied from the policy. */
  tokenAmount: bigint;
  /** The soft cap this round had to reach, copied from the policy. */
  requiredCurrencyRaised: bigint;
  /** The CCA's Q96 floor when the campaign has a presale; absent for a campaign without one. */
  floorPriceQ96?: bigint;
  /** The CCA contract deployed for this round. */
  auction: string;
  result: RoundResult;
  /** What the auction raised once finalized; null while the round is open. */
  currencyRaised: bigint | null;
}

export interface GameTokenLaunch {
  version: typeof GAME_TOKEN_LAUNCH_VERSION;
  /** The game's project coordinate, kept as the maker wrote it. */
  game: string;
  /** The `$GAME` token address, the same across every round. */
  token: string;
  policy: LaunchPolicy;
  phase: LaunchPhase;
  /** Every round attempted, oldest first. The current round is the last one. */
  rounds: readonly LaunchRound[];
  /** The seeded `$GAME` / CREATE pool, once it is live; otherwise null. */
  pool: string | null;
  cancelReason: string | null;
}

/** The next round's CCA parameters, before its auction address is known. */
export interface LaunchRoundPlan {
  number: number;
  startBlock: number;
  endBlock: number;
  claimBlock: number;
  tokenAmount: bigint;
  requiredCurrencyRaised: bigint;
  /** The CCA's Q96 floor when the campaign has a presale; absent for a campaign without one. */
  floorPriceQ96?: bigint;
}

/** What a caller reads from a CCA after making sure its end block has been checkpointed. */
export interface RoundSettlement {
  roundNumber: number;
  /** True only when the auction is over and its final checkpoint has been taken. */
  finalized: boolean;
  /** What the auction raised, in CREATE's base units. */
  currencyRaised: bigint;
  /** The auction's own `isGraduated()`: currencyRaised has reached requiredCurrencyRaised. */
  graduated: boolean;
}

/** A refusal from the campaign state machine, with a stable code for the caller to map to words. */
export class LaunchCampaignError extends Error {
  readonly code:
    | "invalid-input"
    | "invalid-state"
    | "invalid-round"
    | "invalid-settlement"
    | "inconsistent-settlement";

  constructor(code: LaunchCampaignError["code"], message: string) {
    super(message);
    this.name = "LaunchCampaignError";
    this.code = code;
  }
}

function fail(
  code: LaunchCampaignError["code"],
  message: string,
): LaunchCampaignError {
  return new LaunchCampaignError(code, message);
}

function isAddress(value: string): boolean {
  return ADDRESS.test(value);
}

function positiveBlock(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw fail(
      "invalid-input",
      `${label} must be a positive whole number of blocks.`,
    );
  }
  return value;
}

function checkPolicy(policy: LaunchPolicy): LaunchPolicy {
  if (typeof policy.trancheTokens !== "bigint" || policy.trancheTokens <= 0n) {
    throw fail(
      "invalid-input",
      "The round tranche must be a positive token amount.",
    );
  }
  if (policy.trancheTokens > MAX_UINT128) {
    throw fail(
      "invalid-input",
      "The round tranche does not fit the auction's amount.",
    );
  }
  if (
    typeof policy.requiredCurrencyRaised !== "bigint" ||
    policy.requiredCurrencyRaised <= 0n
  ) {
    throw fail("invalid-input", "The soft cap must be a positive amount.");
  }
  if (policy.requiredCurrencyRaised > MAX_UINT128) {
    throw fail(
      "invalid-input",
      "The soft cap does not fit the auction's threshold.",
    );
  }
  if (
    !Number.isSafeInteger(policy.maxRounds) ||
    policy.maxRounds < 1 ||
    policy.maxRounds > MAX_CAMPAIGN_ROUNDS
  ) {
    throw fail(
      "invalid-input",
      `A campaign must allow between 1 and ${MAX_CAMPAIGN_ROUNDS} rounds.`,
    );
  }
  positiveBlock(policy.roundBlocks, "The bidding window");
  positiveBlock(policy.claimDelayBlocks, "The claim delay");
  let presale: LaunchPolicy["presale"];
  if (policy.presale) {
    if (!isAddress(policy.presale.address)) {
      throw fail("invalid-input", "The presale must be an EVM address.");
    }
    if (
      !Number.isInteger(policy.presale.spreadBps) ||
      policy.presale.spreadBps < 0 ||
      policy.presale.spreadBps > MAX_CCA_SPREAD_BPS
    ) {
      throw fail(
        "invalid-input",
        `The CCA spread must be between 0 and ${MAX_CCA_SPREAD_BPS} basis points.`,
      );
    }
    presale = { ...policy.presale };
  }
  return { ...policy, ...(presale ? { presale } : {}) };
}

/** Start a campaign in `draft`: no round has been deployed yet. */
export function createGameTokenLaunch(input: {
  game: string;
  token: string;
  policy: LaunchPolicy;
}): GameTokenLaunch {
  const game = input.game.trim();
  if (!game) throw fail("invalid-input", "A campaign needs a game.");
  const token = input.token.trim();
  if (!isAddress(token)) {
    throw fail("invalid-input", "The token must be an EVM address.");
  }
  return {
    version: GAME_TOKEN_LAUNCH_VERSION,
    game,
    token,
    policy: checkPolicy(input.policy),
    phase: input.policy.presale ? "presale_open" : "draft",
    rounds: [],
    pool: null,
    cancelReason: null,
  };
}

/** A presale campaign whose sale sold out may now open its first CCA round. */
export function presaleSoldOut(campaign: GameTokenLaunch): GameTokenLaunch {
  if (campaign.phase !== "presale_open" || !campaign.policy.presale) {
    throw fail(
      "invalid-state",
      "Only a campaign waiting on a sold-out presale can open the CCA.",
    );
  }
  return { ...campaign, phase: "draft" };
}

/** Whether this campaign may open another round now. */
export function canOpenRound(campaign: GameTokenLaunch): boolean {
  return campaign.phase === "draft" || campaign.phase === "round_failed";
}

/**
 * Plan the next round without opening it. The caller uses this to deploy the CCA, then passes the same `startBlock`
 * and the deployed address to `openRound`. A retry starts after the previous round's end block.
 */
export function planNextRound(
  campaign: GameTokenLaunch,
  startBlock: number,
  floorPriceQ96?: bigint,
): LaunchRoundPlan {
  if (!canOpenRound(campaign)) {
    throw fail(
      "invalid-state",
      `No round can be opened while the campaign is ${campaign.phase}.`,
    );
  }
  if (campaign.rounds.length >= campaign.policy.maxRounds) {
    throw fail("invalid-state", "The campaign has used all of its rounds.");
  }
  positiveBlock(startBlock, "startBlock");
  const previous = campaign.rounds[campaign.rounds.length - 1];
  if (previous && startBlock <= previous.endBlock) {
    throw fail(
      "invalid-round",
      `The next round must start after the previous round ended at block ${previous.endBlock}.`,
    );
  }
  if (campaign.policy.presale) {
    if (typeof floorPriceQ96 !== "bigint" || floorPriceQ96 <= 0n) {
      throw fail(
        "invalid-input",
        "A presale campaign needs a positive CCA floor in Q96.",
      );
    }
  }
  const endBlock = startBlock + campaign.policy.roundBlocks;
  const claimBlock = endBlock + campaign.policy.claimDelayBlocks;
  if (!Number.isSafeInteger(endBlock) || !Number.isSafeInteger(claimBlock)) {
    throw fail("invalid-round", "The round's block numbers are too large.");
  }
  return {
    number: campaign.rounds.length + 1,
    startBlock,
    endBlock,
    claimBlock,
    tokenAmount: campaign.policy.trancheTokens,
    requiredCurrencyRaised: campaign.policy.requiredCurrencyRaised,
    ...(floorPriceQ96 !== undefined ? { floorPriceQ96 } : {}),
  };
}

/**
 * Open the next round after its CCA has been deployed and funded. The auction address is the round's identity for
 * every later settlement; a second call while a round is open is refused.
 */
export function openRound(
  campaign: GameTokenLaunch,
  input: { startBlock: number; auction: string; floorPriceQ96?: bigint },
): GameTokenLaunch {
  if (campaign.phase === "round_open") {
    throw fail(
      "invalid-state",
      "A round is already open. Settle it before opening another.",
    );
  }
  const plan = planNextRound(campaign, input.startBlock, input.floorPriceQ96);
  const auction = input.auction.trim();
  if (!isAddress(auction)) {
    throw fail("invalid-input", "The auction must be an EVM address.");
  }
  const round: LaunchRound = {
    ...plan,
    auction,
    result: "open",
    currencyRaised: null,
  };
  return {
    ...campaign,
    phase: "round_open",
    rounds: [...campaign.rounds, round],
  };
}

/**
 * Record what the open round's CCA says. A read before the round has finalized leaves the campaign untouched. Once
 * finalized, the CCA's own `isGraduated()` must agree with the raised amount and the soft cap; a caller that passes
 * contradictory facts is refused instead of writing a misleading state.
 */
export function settleRound(
  campaign: GameTokenLaunch,
  settlement: RoundSettlement,
): GameTokenLaunch {
  if (campaign.phase !== "round_open") {
    throw fail("invalid-state", "There is no open round to settle.");
  }
  const current = campaign.rounds[campaign.rounds.length - 1];
  if (current?.result !== "open") {
    throw fail("invalid-state", "There is no open round to settle.");
  }
  if (settlement.roundNumber !== current.number) {
    throw fail(
      "invalid-settlement",
      `Settlement is for round ${settlement.roundNumber}, but round ${current.number} is open.`,
    );
  }
  if (
    typeof settlement.currencyRaised !== "bigint" ||
    settlement.currencyRaised < 0n
  ) {
    throw fail("invalid-settlement", "The raised amount cannot be negative.");
  }
  if (!settlement.finalized) return campaign;

  const reachedCap =
    settlement.currencyRaised >= current.requiredCurrencyRaised;
  if (settlement.graduated !== reachedCap) {
    throw fail(
      "inconsistent-settlement",
      "The auction's graduation flag does not agree with what it raised against its soft cap.",
    );
  }

  const settled: LaunchRound = {
    ...current,
    result: settlement.graduated ? "graduated" : "failed",
    currencyRaised: settlement.currencyRaised,
  };
  const rounds = [...campaign.rounds.slice(0, -1), settled];
  if (settlement.graduated) {
    return { ...campaign, phase: "graduated", rounds };
  }
  const exhausted = rounds.length >= campaign.policy.maxRounds;
  return {
    ...campaign,
    phase: exhausted ? "exhausted" : "round_failed",
    rounds,
  };
}

/**
 * The graduated round's liquidity has been seeded and the pool is live. This is the only successful final state; a
 * campaign cannot open another round after it, and does not have to seed a pool after a failed round.
 */
export function markPoolLive(
  campaign: GameTokenLaunch,
  pool: string,
): GameTokenLaunch {
  if (campaign.phase !== "graduated") {
    throw fail(
      "invalid-state",
      "Only a graduated auction can seed a live pool.",
    );
  }
  const address = pool.trim();
  if (!isAddress(address)) {
    throw fail("invalid-input", "The pool must be an EVM address.");
  }
  return { ...campaign, phase: "pool_live", pool: address };
}

/** Stop a campaign before an auction starts. An open or graduated round cannot be cancelled. */
export function cancelLaunch(
  campaign: GameTokenLaunch,
  reason = "",
): GameTokenLaunch {
  if (
    campaign.phase !== "presale_open" &&
    campaign.phase !== "draft" &&
    campaign.phase !== "round_failed"
  ) {
    throw fail(
      "invalid-state",
      "A launch can only be cancelled before a round opens, or after a failed round.",
    );
  }
  return {
    ...campaign,
    phase: "cancelled",
    cancelReason: reason.trim() || null,
  };
}
