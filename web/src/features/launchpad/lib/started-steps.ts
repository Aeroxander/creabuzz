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
