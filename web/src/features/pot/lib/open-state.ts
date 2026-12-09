/**
 * Opening a project to backers on its page: whether the card is there at all, and which one thing it offers.
 *
 * The card is for the founder of a project that has no money yet (no pot named, nothing of the old kit), on a build that
 * can put money into a pot. What it offers is decided from the network, never from the page alone, so an open is done
 * once and only ever finished after that:
 *
 * - this browser remembers a launch whose page is not tied yet (`open-note.ts`): only Finish linking, with that key,
 *   whichever wallet account is connected now;
 * - else the network is asked whether the connected account already opened it (the Launcher knows the key): yes is only
 *   Finish linking, no is the launch, and a read that failed offers neither (Try again), because "could not tell" is not
 *   "no".
 *
 * Pure and alias-free on purpose: `open-state.test.mjs` drives it under `node --test`; the card only draws its answer.
 */

import type { OpenNote } from "./open-note.ts";

/**
 * The card's heading, which is where "Let people back this" (the line under a just-started project) takes focus. Here,
 * not in the card's own file, so the page can name it without loading the card's code.
 */
export const OPEN_HEADING_ID = "open-to-backers-heading";

/** Whether the card is drawn on a project's page. */
export function openCardShown(input: {
  /** The signed-in person is the project's founder (and a person, not an agent account). */
  isFounder: boolean;
  /** Which money kit the project is on (`moneyKitOf`): only a project with none is offered a pot. */
  kit: "pot" | "old" | "none";
  /** The build names a pot network and the server has not said new money is off (`backOffered`). */
  backOffered: boolean;
}): boolean {
  return input.isFounder && input.kit === "none" && input.backOffered;
}

/** The network's answer to "did this account already open it": still out, failed, or yes / no. */
export type LaunchedRead =
  | { status: "pending" }
  | { status: "error" }
  | { status: "success"; launched: boolean };

/** The one thing the card offers. */
export type OpenOffer =
  /** No account to ask for yet: the wallet gate says what is missing. */
  | { kind: "gate" }
  | { kind: "checking" }
  /** The read failed: neither step, only Try again. */
  | { kind: "failed" }
  | { kind: "launch"; key: string }
  /** It is on the network under `key`: only the tie of this page to it. */
  | { kind: "finish"; key: string };

export function openOffer(input: {
  /** What this browser remembers of a launch not tied yet, or null. */
  note: OpenNote | null;
  /** The network's answer for the connected account, or null while there is no account to ask for. */
  read: LaunchedRead | null;
  /** The key the connected account would open it under, or null while there is none. */
  accountKey: string | null;
}): OpenOffer {
  if (input.note) return { kind: "finish", key: input.note.key };
  if (input.read === null || input.accountKey === null) return { kind: "gate" };
  if (input.read.status === "pending") return { kind: "checking" };
  if (input.read.status === "error") return { kind: "failed" };
  return input.read.launched
    ? { kind: "finish", key: input.accountKey }
    : { kind: "launch", key: input.accountKey };
}

/**
 * The change the tie makes to the founder's own record as the server has it: name the key, or nothing when the record
 * already names a pot (this one: it is tied; another: a link is never replaced from here).
 */
export function linkChange(
  own: { chainKey: string | null },
  key: string,
): { chainKey: string } | null {
  return own.chainKey ? null : { chainKey: key.toLowerCase() };
}

/**
 * What the tie did, from the founder's record as the server had it before: `tied` (it names the key now), `already`
 * (it named this key already) or `elsewhere` (it names another pot, so nothing was tied: a link is never replaced).
 */
export function linkOutcome(
  before: { chainKey: string | null },
  key: string,
): "tied" | "already" | "elsewhere" {
  if (linkChange(before, key) !== null) return "tied";
  return linkHolds(before, key) ? "already" : "elsewhere";
}

/** Whether the note can be forgotten once the record was read: it names the key the note holds. */
export function linkHolds(
  own: { chainKey: string | null },
  key: string,
): boolean {
  return own.chainKey?.toLowerCase() === key.toLowerCase();
}

/**
 * What this browser's note is beside a page that names a pot (the Open to backers card is gone): none, `tied` (the page
 * names the note's own key: the note is no longer needed) or `other` (another opening of this project, made from this
 * browser, that the page is not tied to and never will be from here: a link is never replaced).
 */
export function noteBeside(
  note: OpenNote | null,
  chainKey: string | null,
): "none" | "tied" | "other" {
  if (note === null || !chainKey) return "none";
  return linkHolds({ chainKey }, note.key) ? "tied" : "other";
}

/** The name a launch is remembered under while it is out: one per network, Launcher and project. */
export function openAction(
  chainId: number,
  launcher: string,
  projectId: string,
): string {
  return `open:${chainId}:${launcher.toLowerCase()}:${projectId.toLowerCase()}`;
}
