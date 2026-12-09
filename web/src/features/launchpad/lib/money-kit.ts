/**
 * Which money kit a project is on: the one rule every screen asks.
 *
 * A project's money lives in one of two places. The pot is the kit a project is opened to backers with today; the
 * founder's record names it (`chain-key`). The old kit is everything that came before: a sale, a token, a DAO and the
 * parts that go with them, each named by its own tag on the record, or a DAO known only from a receipt or the
 * project's organisation. A project with neither has no money yet and can be opened to backers.
 *
 * A record can carry both (a project started on the old kit and later opened with a pot). The pot wins for anything
 * that moves money, and the old kit's cards stay readable so nobody loses sight of what they already hold.
 *
 * Alias-free on purpose: `money-kit.test.mjs` drives it under `node --test`.
 */

/** The slice of a project record this rule reads. */
interface MoneyKitRecord {
  chainKey: string | null;
  auction: string | null;
  token: string | null;
  treasury: string | null;
  claimStake: string | null;
  distributor: string | null;
  hooks: readonly unknown[];
  tokenPlan?: { mode: string } | null;
}

interface MoneyKit {
  /** Where the project's money actions go: its pot, the old kit, or nowhere yet. */
  kit: "pot" | "old" | "none";
  /** Whether the project has old-kit parts to show: always for "old", never for "none", and for "pot" when both are named. */
  oldReadable: boolean;
}

const named = (value: string | null | undefined): boolean =>
  typeof value === "string" && value.trim() !== "";

/**
 * `hasDaoBinding` is whether a DAO was found for the project outside its record (`resolveDaoBinding` in
 * `org-money.ts`): such a project is on the old kit even when its record names none of the parts.
 */
export function moneyKitOf(
  record: MoneyKitRecord,
  hasDaoBinding: boolean,
): MoneyKit {
  const old =
    named(record.auction) ||
    named(record.token) ||
    named(record.claimStake) ||
    named(record.distributor) ||
    record.hooks.length > 0 ||
    // A treasury on its own is only a wallet the founder named; with the project's own Shares it is a DAO.
    (named(record.treasury) && record.tokenPlan?.mode === "dao") ||
    hasDaoBinding;
  if (named(record.chainKey)) return { kit: "pot", oldReadable: old };
  return old
    ? { kit: "old", oldReadable: true }
    : { kit: "none", oldReadable: false };
}
