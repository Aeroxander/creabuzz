/**
 * The three money facts a project row shows, from its signed pot record: the money in the project, how many people back
 * it and what one Share would give if taken out now. Pure. A fact the record cannot vouch for is null and the row shows
 * nothing for it, never an old figure and never zero for what is not known.
 */
import { freshnessOf } from "../record/numbers.ts";
import { backedStanding, type PotRecord } from "./backs.ts";

export interface MoneyFacts {
  /** The project's money: what taking out can reach now, in dollar units. */
  inProject: bigint | null;
  /** Accounts holding backer Shares, the project's own people left out (the count "Most backed" orders by). */
  backers: number | null;
  /** What one whole Share would give if taken out now, in dollar units; null while nobody holds a Share. */
  oneShareGives: bigint | null;
}

const NOTHING: MoneyFacts = {
  inProject: null,
  backers: null,
  oneShareGives: null,
};

/** The facts of `record` at `now` (unix seconds): all null when there is no record, the launch was removed, or the record is stale. */
export function moneyFacts(
  record: PotRecord | null | undefined,
  now: number,
): MoneyFacts {
  if (!record || record.removed) return NOTHING;
  if (freshnessOf(record, now).level === "stale") return NOTHING;
  return {
    inProject: record.money.pot,
    backers: backedStanding(record).backers,
    oneShareGives: record.shares.backers > 0n ? record.value.leaveValue : null,
  };
}
