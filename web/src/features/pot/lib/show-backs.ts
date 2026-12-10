/**
 * A person's backs on their profile, and whether they are shown. Backs are public once a person links the account they
 * back with (a wallet link, kind 37017, `features/projects/lib/bindings.ts`): their profile then lists every project
 * whose newest signed record has that wallet holding backer Shares. After a Back from an account that is not linked, one
 * press offers to link it ("Show this on your profile"); on their own profile one press hides them again, which
 * withdraws the link (a newer record of the same wallet with `revoked: true`, as `bindings.ts` reads a withdrawal).
 * A person who hid their backs is not offered to show them after every Back: their own profile turns them back on.
 *
 * Only the person's own newest link counts: a link written by anyone else is never read as theirs, and an older live
 * link never comes back behind a newer withdrawal.
 *
 * Pure and alias-free on purpose: `show-backs.test.mjs` drives it under `node --test`; the screens only draw its answer.
 */

import {
  freshnessOf,
  type ProjectNumbers,
} from "@creaton/core/pot/record/numbers.ts";
import { backsOf } from "@creaton/core/pot/social/backs.ts";

import {
  type BindingEvent,
  canonicalBindingByPubkey,
  KIND_EVM_BINDING,
  parseBindingRecord,
} from "../../projects/lib/bindings.ts";

/** Wallet links asked for of one person: a person may have linked a few wallets over time. */
const PERSON_LINKS = 50;

/** The request for one person's own wallet links. */
export function personLinksFilter(person: string) {
  return { kinds: [KIND_EVM_BINDING], authors: [person], limit: PERSON_LINKS };
}

/** Where a person's backs stand, by their own newest wallet link. */
export type BacksShowing =
  /** They never linked a wallet: their backs cannot be told. */
  | { kind: "none" }
  /** Their newest link is live: their backs show. `eventId` is that link, the one a hide withdraws. */
  | { kind: "shown"; wallet: string; eventId: string; createdAt: number }
  /** Their newest link was withdrawn: their backs are hidden. */
  | { kind: "hidden"; createdAt: number };

/** Where `person`'s backs stand, from wallet links read for them (anyone else's are ignored). */
export function backsShowing(
  events: readonly BindingEvent[],
  person: string,
): BacksShowing {
  const records = events.flatMap((event) => {
    const record = parseBindingRecord(event);
    return record ? [record] : [];
  });
  // Newest per author: only `person`'s own links are ever theirs.
  const newest = canonicalBindingByPubkey(records).get(person);
  if (!newest) return { kind: "none" };
  if (newest.revoked) return { kind: "hidden", createdAt: newest.createdAt };
  return {
    kind: "shown",
    wallet: newest.address,
    eventId: newest.eventId,
    createdAt: newest.createdAt,
  };
}

/** After a Back from `account` lands: whether "Show this on your profile" is offered, and which linked wallet it replaces. */
export type ShowOffer =
  | { offered: false }
  | { offered: true; replaces: string | null };

export function showOffer(showing: BacksShowing, account: string): ShowOffer {
  if (showing.kind === "hidden") return { offered: false };
  if (showing.kind === "none") return { offered: true, replaces: null };
  return showing.wallet === account.toLowerCase()
    ? { offered: false }
    : { offered: true, replaces: showing.wallet };
}

/** "0x3c44…93bc": a wallet as a sentence names it. */
export function shortWallet(wallet: string): string {
  return `${wallet.slice(0, 6)}…${wallet.slice(-4)}`;
}

/**
 * The offer's sentence after a Back. Showing backs is the same link as the wallet a profile shows as where the person is
 * paid, so the offer says so, and names the wallet it takes the place of.
 */
export function offerText(offer: ShowOffer): string | null {
  if (!offer.offered) return null;
  const base =
    "Want people to see that you back this? Your profile can list the projects this wallet backs. This also makes it the wallet your profile shows as where you are paid";
  return offer.replaces
    ? `${base}, in place of ${shortWallet(offer.replaces)}.`
    : `${base}.`;
}

/** Said once the link was published. */
export const SHOWN_NOW = "Your backs now show on your profile.";
/** Said once the link was withdrawn. */
export const HIDDEN_NOW = "Your backs are hidden from your profile.";

/** The switch on a person's own profile: on when their backs show, and what one press does. */
export interface BacksSwitch {
  checked: boolean;
  /** What a press does: withdraw the link, link the browser's wallet, or nothing (no wallet here to link). */
  press: "hide" | "show" | null;
  /** Said under the switch. */
  text: string;
}

export function backsSwitch(
  showing: BacksShowing,
  walletHere: boolean,
): BacksSwitch {
  if (showing.kind === "shown")
    return {
      checked: true,
      press: "hide",
      text: "Hiding takes your linked wallet off your profile, so it no longer shows as where you are paid either.",
    };
  return {
    checked: false,
    press: walletHere ? "show" : null,
    text: walletHere
      ? "Showing them links the wallet in this browser to your profile, and makes it the wallet your profile shows as where you are paid. Your wallet asks you to approve."
      : "To show them, open this page in a browser with the wallet you back with.",
  };
}

/** One project a person backs: its coordinate and the backer Shares their wallet holds. */
export interface ProfileBack {
  coordinate: string;
  shares: bigint;
}

/**
 * The projects `wallet` backs now, by the newest records read (by coordinate), the biggest holding first. A record older
 * than a day is left out (what it says may have changed); `unsure` when such a record was left out or a record's holder
 * list was cut, so a project may be missing.
 */
export function profileBacks(
  records: ReadonlyMap<string, ProjectNumbers>,
  person: string,
  wallet: string,
  now: number,
): { backs: ProfileBack[]; unsure: boolean } {
  const coordinateOf = new Map<string, string>();
  const usable: ProjectNumbers[] = [];
  // A record left out may hold the wallet: the list cannot say it is whole.
  let skipped = false;
  for (const [coordinate, numbers] of records) {
    if (freshnessOf(numbers, now).level === "stale") {
      skipped = true;
      continue;
    }
    coordinateOf.set(numbers.key, coordinate);
    usable.push(numbers);
  }
  const answer = backsOf(usable, new Map([[person, wallet]]));
  const backs = answer.backs
    .flatMap((back) => {
      const coordinate = coordinateOf.get(back.project);
      return coordinate ? [{ coordinate, shares: back.shares }] : [];
    })
    .sort((a, b) =>
      a.shares !== b.shares
        ? a.shares > b.shares
          ? -1
          : 1
        : a.coordinate < b.coordinate
          ? -1
          : 1,
    );
  const found = new Set(answer.backs.map((b) => b.project));
  const unsure = skipped || answer.cut.some((key) => !found.has(key));
  return { backs, unsure };
}

/** Said under a profile's backs when one may be missing. */
export const BACKS_PARTIAL =
  "Some projects could not be checked just now, so this list may be missing one.";
/** Said on your own profile when nothing is listed and some projects could not be read: never "backs no project". */
export const BACKS_FAILED =
  "Your backs could not be read just now, so none are listed.";
/** Said on your own profile when nothing is listed but some projects could not be checked. */
export const BACKS_NONE_FOUND =
  "No project your wallet backs was found, but some projects could not be checked, so one may be missing.";
/** Said on your own profile when every project was checked and the wallet backs none. */
export const BACKS_NONE = "Your wallet backs no project yet.";

/**
 * What a profile says under its backs: "none" only when every project that could be listed was read and checked;
 * "failed" (with Try again) when a read failed; "partial" when the list may be missing one; null when nothing needs
 * saying. Others' profiles never say "none": they show nothing when nothing is listed.
 */
export function backsSaid(about: {
  /** How many projects are listed. */
  listed: number;
  /** A read of some projects' records failed (Try again is offered). */
  failed: boolean;
  /** The list may be missing a project for another reason: a cut list, a full answer, a record left out. */
  partial: boolean;
  isSelf: boolean;
}): { say: string; kind: "none" | "failed" | "partial" } | null {
  const { listed, failed, partial, isSelf } = about;
  if (failed)
    return {
      say: listed > 0 ? BACKS_PARTIAL : BACKS_FAILED,
      kind: "failed",
    };
  if (partial)
    return {
      say: listed > 0 ? BACKS_PARTIAL : BACKS_NONE_FOUND,
      kind: "partial",
    };
  if (listed === 0 && isSelf) return { say: BACKS_NONE, kind: "none" };
  return null;
}

/** Whether a wallet's answer was the person saying no (the standard "rejected" code, or words to that effect). */
function saidNo(error: unknown): boolean {
  const e = error as { code?: unknown; message?: unknown } | null;
  return (
    e?.code === 4001 ||
    (typeof e?.message === "string" &&
      /reject|denied|declined/i.test(e.message))
  );
}

/** A sentence that ends with a full stop. */
function sentence(error: unknown): string {
  const text = (error as { message?: unknown } | null)?.message;
  const said = typeof text === "string" ? text.trim() : "";
  if (!said) return "";
  return /[.!?]$/.test(said) ? ` ${said}` : ` ${said}.`;
}

/** What `signInWithWallet` throws when the wallet shows another account than the one that backed. */
export const OTHER_ACCOUNT = "other-account";

/** Why showing the backs did not work, and what to do next. */
export function showProblem(error: unknown): string {
  if ((error as { code?: unknown } | null)?.code === OTHER_ACCOUNT)
    return "Your wallet now shows another account than the one you backed with, so nothing was published. Switch back to that account, then press again.";
  if (saidNo(error))
    return "You said no in your wallet, so nothing was published. Press again when you want your backs to show.";
  return `Your backs could not be shown, and nothing was published.${sentence(error)} Try again.`;
}

/** Why hiding the backs did not work, and what to do next. */
export function hideProblem(error: unknown): string {
  return `Your backs are still showing: the change did not reach the server.${sentence(error)} Try again.`;
}
