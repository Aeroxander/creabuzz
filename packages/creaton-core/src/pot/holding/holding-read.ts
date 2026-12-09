/**
 * What an account holds in a project, with what taking all of it out would give now, read from the chain alone (not the
 * server's record), so Your Shares and Take out stand whatever the door, the allowance or the project's state is.
 */
import { quoteParkedTakeOut } from "../pot-plans.ts";
import { balanceOf, type ReadCall, type TakeOutQuote } from "../pot-reads.ts";
import { readParked } from "./parked-read.ts";
import type { MoneyTarget } from "./target.ts";

/** What `readHolding` gives: the Shares (wallet and parked), and the extras, each null when it could not be read. */
export interface Holding {
  /** Shares held in all: in the wallet and parked. */
  shares: bigint;
  wallet: bigint;
  parked: bigint;
  /** The project's pause contract, or null when it has none. */
  gate: string | null;
  teamShares: bigint | null;
  dollars: bigint | null;
  /** What taking all the Shares out would give now; null when nothing is held or the quote could not be read. */
  quote: TakeOutQuote | null;
}

/**
 * What `account` holds in the project at `target`. Only the Shares balance and the parked Shares are needed to offer Take
 * out, so a failure there fails the read; the Team Shares, the play dollars and the quote are extras, so one that cannot be
 * read comes back as null and never removes the way out.
 */
export async function readHolding(
  read: ReadCall,
  target: MoneyTarget,
  account: string,
): Promise<Holding> {
  const wallet = await balanceOf(read, target.shares, account);
  // What is parked in the project's pause is still the person's: it counts in what they hold, and Take out takes it back.
  const { gate, parked } = await readParked(read, target, account);
  const shares = wallet + parked;
  const [teamShares, dollars, quote] = await Promise.all([
    balanceOf(read, target.team, account).catch(() => null),
    target.dollar
      ? balanceOf(read, target.dollar, account).catch(() => null)
      : Promise.resolve(null),
    shares > 0n
      ? quoteParkedTakeOut(read, {
          treasury: target.treasury,
          pause: gate,
          holder: account,
          walletShares: wallet,
          parkedShares: parked,
        }).catch(() => null)
      : Promise.resolve(null),
  ]);
  return { shares, wallet, parked, gate, teamShares, dollars, quote };
}
