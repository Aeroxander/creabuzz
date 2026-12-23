/**
 * The controller around the game-token launch state machine.
 *
 * The state machine (`launch-campaign.ts`) decides what a campaign may do next; this module does the chain work for one
 * safe step and returns the next campaign. The caller persists the returned campaign: it is still the authority on
 * terms and settled facts, and the chain adapter is the authority on the auction. A step is written to be retried
 * after a crash (for example, a campaign left in `graduated` resumes by seeding the pool), but an adapter should make
 * `deployAuction`/`fundAuction` idempotent for a planned round if the process can die between them and the campaign
 * write: a crash after deploy but before the campaign is saved cannot be detected by the state machine alone.
 *
 * No chain client, RPC or contract address is baked in here: the launch operator supplies the `LaunchChain` adapter
 * for the target chain (the CCA factory, the `$GAME` token and CREATE on Robinhood Chain or a local test chain).
 */
import {
  type GameTokenLaunch,
  type LaunchRoundPlan,
  markPoolLive,
  openRound,
  planNextRound,
  presaleSoldOut,
  settleRound,
} from "./launch-campaign.ts";
import { presaleCcaFloorQ96 } from "./presale.ts";

/** What a settled CCA says after its end block has been checkpointed. */
export interface AuctionFacts {
  /** The end block the auction actually reported; checked against the campaign's open round before settling. */
  endBlock: number;
  /** True only after the end block and the CCA's checkpoint (the caller must not treat an early read as failure). */
  finalized: boolean;
  currencyRaised: bigint;
  graduated: boolean;
}

/** The chain operations the controller needs. Everything else (fees, token transfers inside the CCA) is the adapter's. */
export interface PresaleFacts {
  /** True once the presale has sold its whole cap. A closed-but-unsold presale does not open the CCA. */
  soldOut: boolean;
  /** The current whole-token price in currency base units. */
  price: bigint;
  /** The `$GAME` decimals, used to turn the whole-token price into the CCA's Q96 floor. */
  tokenDecimals: number;
}

export interface LaunchChain {
  /** The target chain's current block number. */
  blockNumber(): Promise<number>;
  /** Read the deployed presale, when the campaign has one. */
  readPresale?(presale: string): Promise<PresaleFacts>;
  /** Deploy the round's CCA for the plan and return its address. It must still be funded before opening the round. */
  deployAuction(input: {
    token: string;
    plan: LaunchRoundPlan;
  }): Promise<{ auction: string }>;
  /** Put the tranche into the auction (transfer + any CCA funding call the adapter needs). */
  fundAuction(input: {
    auction: string;
    token: string;
    amount: bigint;
  }): Promise<void>;
  /** Read a CCA. `finalized` must only be true after the end block and a checkpoint. */
  readAuction(auction: string): Promise<AuctionFacts>;
  /** Return the failed round's unsold tokens from its `tokensRecipient`. */
  sweepUnsoldTokens(auction: string): Promise<void>;
  /** Seed the graduated auction's `$GAME`/CREATE pool and return the pool address. */
  seedPool(auction: string): Promise<{ pool: string }>;
}

/** Deploy, fund and open the next CCA round, with an optional Q96 floor from the sold-out presale. */
async function openNextRound(
  campaign: GameTokenLaunch,
  chain: LaunchChain,
  floorPriceQ96?: bigint,
): Promise<GameTokenLaunch> {
  const now = await chain.blockNumber();
  const previous = campaign.rounds[campaign.rounds.length - 1];
  const startBlock = Math.max(now + 1, previous ? previous.endBlock + 1 : 0);
  const plan = planNextRound(campaign, startBlock, floorPriceQ96);
  const { auction } = await chain.deployAuction({
    token: campaign.token,
    plan,
  });
  await chain.fundAuction({
    auction,
    token: campaign.token,
    amount: plan.tokenAmount,
  });
  return openRound(campaign, { startBlock, auction, floorPriceQ96 });
}

/** The Q96 floor for a presale campaign. Reads the live presale; refuses to open if it has not sold out. */
async function presaleFloor(
  campaign: GameTokenLaunch,
  chain: LaunchChain,
  previousFloor?: bigint,
): Promise<{ ready: boolean; floor?: bigint }> {
  const presale = campaign.policy.presale;
  if (!presale) return { ready: true, floor: previousFloor };
  if (previousFloor !== undefined) return { ready: true, floor: previousFloor };
  if (!chain.readPresale) {
    throw new Error(
      "The launch adapter cannot read the presale, so the CCA cannot be gated.",
    );
  }
  const facts = await chain.readPresale(presale.address);
  if (!facts.soldOut) return { ready: false };
  return {
    ready: true,
    floor: presaleCcaFloorQ96(
      facts.price,
      facts.tokenDecimals,
      presale.spreadBps,
    ),
  };
}

/**
 * Do the next safe step of a campaign and return the resulting campaign.
 *
 * - `draft` / `round_failed`: plan the next round, deploy and fund its CCA, then open the round.
 * - `round_open`: read the CCA; before finalization nothing changes. A failed round is settled and its unsold tokens
 *   swept. A graduated round is settled, its pool seeded and the campaign marked `pool_live`.
 * - `graduated`: the settle happened but seeding may have stopped; seed the pool and mark it live.
 * - `pool_live`, `exhausted`, `cancelled`: nothing to do; returned unchanged.
 *
 * Errors from the state machine or the adapter propagate. The campaign is never mutated. A failed sweep or seed
 * leaves the caller's previous campaign in place so the step can be retried; the adapter should tolerate a repeat
 * (for example, skipping a sweep that already happened).
 */
export async function advanceLaunch(
  campaign: GameTokenLaunch,
  chain: LaunchChain,
): Promise<GameTokenLaunch> {
  switch (campaign.phase) {
    case "presale_open": {
      const { ready, floor } = await presaleFloor(campaign, chain);
      if (!ready) return campaign;
      return openNextRound(presaleSoldOut(campaign), chain, floor);
    }
    case "draft":
    case "round_failed": {
      const previous = campaign.rounds[campaign.rounds.length - 1];
      const { ready, floor } = await presaleFloor(
        campaign,
        chain,
        campaign.phase === "round_failed" ? previous?.floorPriceQ96 : undefined,
      );
      if (!ready) return campaign;
      return openNextRound(campaign, chain, floor);
    }
    case "round_open": {
      const current = campaign.rounds[campaign.rounds.length - 1];
      if (!current || current.result !== "open") return campaign;
      const facts = await chain.readAuction(current.auction);
      if (facts.endBlock !== current.endBlock) {
        throw new Error(
          `The auction reports end block ${facts.endBlock}, but round ${current.number} ends at ${current.endBlock}.`,
        );
      }
      if (!facts.finalized) return campaign;
      const settled = settleRound(campaign, {
        roundNumber: current.number,
        finalized: true,
        currencyRaised: facts.currencyRaised,
        graduated: facts.graduated,
      });
      if (settled.phase === "round_failed" || settled.phase === "exhausted") {
        await chain.sweepUnsoldTokens(current.auction);
        return settled;
      }
      if (settled.phase === "graduated") {
        const { pool } = await chain.seedPool(current.auction);
        return markPoolLive(settled, pool);
      }
      return settled;
    }
    case "graduated": {
      const current = campaign.rounds[campaign.rounds.length - 1];
      if (!current || current.result !== "graduated") return campaign;
      const { pool } = await chain.seedPool(current.auction);
      return markPoolLive(campaign, pool);
    }
    default:
      return campaign;
  }
}
