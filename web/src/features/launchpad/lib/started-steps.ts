/**
 * The next steps a project page offers its founder straight after Start (`?started=1`), beside the project's link.
 *
 * Today there is one: "Let people back this", which takes the founder to the page's Open to backers card. It is offered
 * exactly when that card is on the page, by the same rule (`openCardOnPage`), so the line never points at a card that is
 * not there and the card has one way to its dialog: its own press. Start itself asks nothing about money.
 *
 * Pure and alias-free on purpose: `started-steps.test.mjs` drives it under `node --test`.
 */

import { openCardShown } from "../../pot/lib/open-state.ts";

/** What the page knows when it decides. */
interface OpenCardInputs {
  /** The signed-in person founded the project and is a person, not an agent account. */
  isFounder: boolean;
  /**
   * Which money kit the project is on (`projectMoney`): from the record and the project's own receipts, which the page
   * already holds, so it is settled with the page and never waits on the community's DAO bindings.
   */
  kit: "pot" | "old" | "none";
  /** The build names a pot network and the server has not said new money is off (`backOffered`). */
  backOffered: boolean;
}

/** Whether the page draws the Open to backers card. */
export function openCardOnPage(input: OpenCardInputs): boolean {
  return openCardShown(input);
}

type StartedStep = "open-to-backers";

/** The steps the line under a just-started project offers, in order. */
export function startedSteps(input: OpenCardInputs): StartedStep[] {
  return openCardOnPage(input) ? ["open-to-backers"] : [];
}

/**
 * One look, while "Let people back this" waits for the Open to backers card (its code loads on its own and can be slow):
 * `go` once the card's heading is drawn, `stop` when the person moved on meanwhile (focus is somewhere other than the
 * press or the page) or a newer press took over, `give-up` once the wait ran out (said, so the press never does nothing
 * without a word), else `wait`.
 */
export function openCardWait(input: {
  /** The card's heading is on the page. */
  drawn: boolean;
  /** Focus is still on the press, or fell to the page. */
  focusHere: boolean;
  /** This wait is the newest press's. */
  newest: boolean;
  now: number;
  until: number;
}): "go" | "stop" | "give-up" | "wait" {
  if (!input.newest || !input.focusHere) return "stop";
  if (input.drawn) return "go";
  return input.now < input.until ? "wait" : "give-up";
}

/** Said when the wait for the card ran out. */
export const OPEN_CARD_SLOW =
  "The part of the page to open it to backers has not loaded yet. Press Let people back this again in a moment.";

/** What the started line's one status says: the newest of what happened, never an older sentence over a newer one. */
export type StartedSaid = "none" | "slow" | "copied" | "manual";

/** What happened on the line: a "Let people back this" press, its wait gave up, the card came after all, a copy. */
export type StartedEvent =
  | "press"
  | "gave-up"
  | "card-came"
  | "copied"
  | "copy-failed";

/** The status after `event`: a copy is said over the slow card; a new press, or the card arriving, takes "slow" away. */
export function startedSaid(
  was: StartedSaid,
  event: StartedEvent,
): StartedSaid {
  if (event === "copied") return "copied";
  if (event === "copy-failed") return "manual";
  if (event === "gave-up") return "slow";
  return was === "slow" ? "none" : was;
}

export const COPIED = "Copied.";
export const COPY_MANUAL =
  "Couldn't copy it for you. Select the link above and copy it.";

/** The status line's words. */
export function startedStatus(said: StartedSaid): string {
  if (said === "slow") return OPEN_CARD_SLOW;
  if (said === "copied") return COPIED;
  return said === "manual" ? COPY_MANUAL : "";
}
