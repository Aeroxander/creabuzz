/**
 * How a Take out press that was looked up later is known to have landed: a call replaced in the wallet may have landed under
 * another hash, so the Shares held now (in the wallet and parked) are compared with what was held when the press was made.
 */
import { balanceOf, type ReadCall } from "../pot-reads.ts";
import { readParked } from "./parked-read.ts";
import type { MoneyTarget } from "./target.ts";

/** What a press remembers about itself: the Shares it takes out and what was held, as "shares:held". */
export function takeOutDetail(read: { shares: bigint; held: bigint }): string {
  return `${read.shares}:${read.held}`.slice(0, 80);
}

/**
 * Whether the take-out remembered as `detail` (from `takeOutDetail`) has landed for `from`: fewer Shares are held now than
 * then. A detail that cannot be read says no, so nothing is written down as landed on a guess.
 */
export async function takeOutLanded(
  read: ReadCall,
  target: Pick<MoneyTarget, "treasury" | "shares" | "team" | "pauseHint">,
  kind: "backer" | "team",
  from: string,
  detail: string | undefined,
): Promise<boolean> {
  const [shares, before] = (detail ?? "").split(":");
  if (!shares || !before || !/^\d+$/.test(before)) return false;
  // What is parked is still held: the Shares now are the wallet's and the pause's.
  const inWallet = await balanceOf(
    read,
    kind === "team" ? target.team : target.shares,
    from,
  );
  const parked =
    kind === "team" ? 0n : (await readParked(read, target, from)).parked;
  return inWallet + parked < BigInt(before);
}
