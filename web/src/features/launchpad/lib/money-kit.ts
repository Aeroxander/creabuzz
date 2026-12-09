/**
 * Which money kit a project is on: the one rule every screen asks.
 *
 * A project's money lives in one of two places. The pot is the kit a project is opened to backers with today; the
 * founder's record names it (`chain-key`). The old kit is everything that came before: a sale, a token, a DAO and the
 * parts that go with them, each named by its own tag on the record, or a DAO known only from the project's own receipt.
 * A project with neither has no money yet and can be opened to backers.
 *
 * A DAO the whole community is bound to (its organisation's root, `buzz org bind`) is not this project's money: it does
 * not put a project on the old kit, it only keeps the Treasury tab's way out of that DAO on the page.
 *
 * A record can carry both (a project started on the old kit and later opened with a pot). The pot wins for anything
 * that moves money, and the old kit's cards stay readable so nobody loses sight of what they already hold.
 *
 * Alias-free on purpose: `money-kit.test.mjs` drives it under `node --test`.
 */

import { resolveDaoBinding } from "./org-money.ts";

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
 * `hasDaoBinding` is whether a DAO was found for the project outside its record, from its own receipts
 * (`projectMoney` asks `resolveDaoBinding` with no community bindings): such a project is on the old kit even when its
 * record names none of the parts.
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

/** What of the old kit a project's page draws. */
interface OldKitOnPage {
  /**
   * Its cards for reading and its Treasury (or Funds) tab, which holds a holder's way out: on for every project on the old
   * kit, and for a pot project that also has old-kit parts, so nobody loses sight of (or the way out of) what they hold.
   */
  readable: boolean;
  /**
   * What puts money into the old kit or sets it up: the sale's bid button and dialog, the line about what a buyer gets,
   * the sale's checklist and the sale's settings. Never on a pot project: the pot wins for anything that moves money.
   */
  actions: boolean;
  /**
   * The Treasury (or Funds) tab, which holds a holder's way out of a DAO: wherever the old cards are readable, and on a
   * pot project or a project with no money yet whose community is bound to a DAO, or whose community's bindings could not be read (hiding
   * it on a guess would hide the only way out; the tab says the read failed, with Try again). While they are still being
   * read it is not drawn, so it never shows for a moment and then goes.
   */
  treasury: boolean;
}

/**
 * What the page knows of the community's own DAO (`useOrgMoney`): still being read, the read failed, or read and bound
 * to one, or to none.
 */
export type CommunityDao = "loading" | "failed" | "bound" | "none";

/**
 * What the community's DAO bindings say. `bindings` is `useOrgMoney`'s data (undefined until a read answered); `failed`
 * is whether its failure is on screen (`useReadRetry`: kept while Try again runs). Bindings already read win over a
 * later read that failed.
 */
export function communityDaoOf(
  bindings: readonly unknown[] | undefined,
  failed: boolean,
): CommunityDao {
  if (bindings !== undefined) return bindings.length > 0 ? "bound" : "none";
  return failed ? "failed" : "loading";
}

/**
 * What the panel to leave a DAO says when the page knows of no DAO for the project: the community's bindings are still
 * read ("reading"), could not be read ("failed": the way out may be there, so that is said, with Try again), or were read
 * and name none for it ("none": there is nothing to leave yet).
 */
export function leaveWithoutDao(
  community: CommunityDao,
): "reading" | "failed" | "none" {
  if (community === "loading") return "reading";
  return community === "failed" ? "failed" : "none";
}

/** Said in the panel to leave a DAO while the community's bindings could not be read. */
export const LEAVE_UNREAD =
  "We couldn't read which shared money this community is tied to, so your way to leave with your part may be missing here. Nothing changed. Try again.";

/**
 * The old kit on a project's page. A project with no money yet is a pot project to be: on a build that names a pot
 * network it gets none of the old kit (only the Treasury tab when its community is bound to a DAO, or that could not be
 * read; not while it is still read), and elsewhere (no pot to open) it keeps the old sale's set-up as before. A pot project
 * keeps the Treasury tab on the same terms, so a member of the community's DAO can still leave it.
 */
export function oldKitOnPage(
  money: MoneyKit,
  potBuild: boolean,
  community: CommunityDao,
): OldKitOnPage {
  // The community's DAO is left from the Treasury tab whatever kit the project is on.
  const communityExit = community === "bound" || community === "failed";
  if (money.kit === "old")
    return { readable: true, actions: true, treasury: true };
  if (money.kit === "pot")
    return {
      readable: money.oldReadable,
      actions: false,
      treasury: money.oldReadable || communityExit,
    };
  return potBuild
    ? { readable: false, actions: false, treasury: communityExit }
    : { readable: true, actions: true, treasury: true };
}

/** A receipt the page holds for the project (`Launch.receipts`). */
interface ProjectReceipt {
  table: string;
  payload: Record<string, unknown>;
  tx: string;
  createdAt: number;
}

/**
 * The one place a project's page decides its money: its kit, from its record and its own receipts only (a community's
 * DAO is no project's own), and what of the old kit it draws.
 */
export function projectMoney(input: {
  record: MoneyKitRecord;
  receipts: readonly ProjectReceipt[];
  community: CommunityDao;
  potBuild: boolean;
}): { money: MoneyKit; old: OldKitOnPage } {
  const own = resolveDaoBinding({ receipts: input.receipts, orgBindings: [] });
  const money = moneyKitOf(input.record, own !== null);
  return {
    money,
    old: oldKitOnPage(money, input.potBuild, input.community),
  };
}

/**
 * The old kit's steps that lead money out, drawn on their own beside the founder's small settings when the sale's own
 * settings (which hold them) are not drawn: a pot project that also ran an old sale still ends that sale (its money goes
 * to the project's treasury and reserve), and still settles and pays out its milestone submissions.
 */
export function oldStepsOut(
  old: OldKitOnPage,
  record: { auction: string | null; claimStake: string | null },
): { graduation: boolean; milestones: boolean } {
  const shown = old.readable && !old.actions;
  return {
    graduation: shown && named(record.auction),
    milestones: shown && named(record.claimStake),
  };
}

/**
 * Whether the sale's main button is drawn for this action. Where old-kit actions are off but its cards are readable (a
 * pot project with an old sale), the buttons that take a buyer to what the old sale owes them (tokens, or a refund) stay:
 * hiding them would hide a way out.
 */
export function saleButtonShown(
  action: "bid" | "closed" | "claim" | "refund",
  old: OldKitOnPage,
): boolean {
  if (old.actions) return true;
  return old.readable && (action === "claim" || action === "refund");
}
