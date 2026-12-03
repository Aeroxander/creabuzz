/**
 * The words on the contributor Start page that explain how the project works, in one place so a test can read what the
 * page renders (not its source) and so one idea keeps one word:
 *
 * - Shares are defined once, on the Shares step, as votes in the project. Nothing else on the page defines them again.
 * - A Share can be "sold" (never "transferred" or taken to "a market" in these lines); the weekly sale only says when.
 * - The rules a founder agrees to are said on the last step, before Start, in four short lines. The success text adds
 *   only the founder's own step, which the steps no longer show once the project exists.
 *
 * Alias-free on purpose: `ui/contributorStartCopy.test.mjs` drives it under `node --test`.
 */

import type { ContributorStep } from "./contributor-step-keys.ts";

/** The one place Shares are said to be votes: the hint under the Shares step's heading. */
export const SHARES_DEFINITION = "Shares are votes in the project.";

/** Each step's heading and the one line under it. */
export const STEP_COPY: Record<
  ContributorStep,
  { title: string; hint: string }
> = {
  about: {
    title: "What are you making?",
    hint: "Name it and say who it is for.",
  },
  work: {
    title: "What can people work on first?",
    hint: "Name it and say what done looks like.",
  },
  reviewers: {
    title: "Who checks the work?",
    hint: "Pick people who will check the work, not do it.",
  },
  shares: { title: "What do you share?", hint: SHARES_DEFINITION },
  review: { title: "Review and start", hint: "Check it over, then start." },
};

/**
 * The last step's rules, one line each, kept before Start: what a founder agrees to by making the project. A build that
 * offers raises sets the project against one ("No token sale"); a contributor-only build has no sale to compare with and
 * never brings one up, so its first line says only what the founder starts with.
 */
export const BEFORE_YOU_START_TITLE = "Before you start";
export function beforeYouStart(raises: boolean): readonly string[] {
  return [
    raises
      ? "No token sale. You start with Shares of your own."
      : "You start with Shares of your own.",
    "New Shares come only from awards: the reviewers you name check the work, then the project votes on an award. Approval alone gives no Shares.",
    "Shares can't be sold at first. Selling opens after two project votes, at least 30 days apart.",
    "The project can still receive money.",
  ];
}

/**
 * The same four rules as short chips, in the same order, for the Before you start block. The award rule's whole sentence
 * stays in `beforeYouStart` (shown behind an info button); its chip says the same fact in words anyone can read.
 */
export function beforeYouStartChips(raises: boolean): readonly string[] {
  return [
    raises ? "No token sale" : "You start with Shares",
    "Awarded for accepted work, not approval",
    "Can't sell until 2 votes, at least 30 days apart",
    "Project can receive money",
  ];
}

/** The hint under "How many reviewers must agree": what an empty box means. One reviewer is enough, so no minimum is said. */
export const QUORUM_HINT = "Leave empty for more than half.";

/** The hint under "How do you know them?": what to write when there is no tie. Where the answer shows is `TIES_SHOWN`. */
export const TIES_HINT = 'Write "none" if there is no tie.';

/** Beside "How do you know them?": the answer is public, so the founder sees it before typing (no hover needed). */
export const TIES_SHOWN = "Shown on the project page";

/**
 * When nobody on this server has linked an account, so there is no one to pick by name: what to do. The page adds a button
 * back out of this setup after it, which says where Shares can wait.
 */
export const NO_LINKED_PEOPLE =
  "Nobody here can be picked yet. Ask people to link an account, or paste addresses.";

/** When this server cannot reach its network, said in place of the wallet line: what happened, and that Shares can wait. */
export const NO_NETWORK_LINE =
  "Shares can't be set up right now: this server could not reach its network. You don't need Shares to start a project.";

/** Once the project exists the steps are gone, so this keeps the founder's step and the next action. */
export const DONE_TEXT =
  "People can submit work now. You accept each submission, then your reviewers check it.";

/** Weekly sale intro: who can sell, when, and what buyers pay with. */
export const SALE_INTRO =
  "Holders offer Shares and buyers bid each week once selling opens. Buyers pay with a free test token.";

/** Under "Days before you can sell any of your Shares". */
export const SALE_CLIFF_HINT = "0 means no wait.";

/** Under "Days over which your Shares unlock": readable without the field above it. */
export const SALE_DAYS_HINT = "These days start when the wait ends.";
