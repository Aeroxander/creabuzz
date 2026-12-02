/**
 * The contributor form as five steps (what, work, reviewers, shares, review): which step owns each answer, what blocks
 * a step's Next, and what the last step lists to fix before Start.
 *
 * Each step is checked on its own answers, with the same checks and the same words as the whole form's
 * (`contributorTerms` runs the same groups in the same order), so a step never passes because a later one is wrong, and
 * the page never starts with a problem the steps did not show. The one thing that depends on two steps is the work
 * areas' Shares against the budget and the most for one area: it is checked on the Shares step, which says which work
 * area to change and where.
 *
 * Alias-free: `contributor-steps.test.mjs` drives it under `node --test`.
 */

import {
  type ContributorDraft,
  type ContributorProblem,
  NO_SHARES_LIMIT,
  checkAbout,
  checkProjects,
  checkReviewers,
  checkShares,
  checkTies,
  contributorIssue,
  problemOf,
  reviewQuorum,
  reviewerList,
  sharePreview,
} from "./contributor-project.ts";
import {
  type ContributorStep,
  STEP_KEYS,
  parseStep,
  stepSearch,
} from "./contributor-step-keys.ts";
import { poolKitIssue, weeklySaleIssue } from "./weekly-sale.ts";

export { STEP_KEYS, parseStep, stepSearch };
export type { ContributorStep };

/** The short word each step goes by in the progress. */
export const STEP_LABELS: Record<ContributorStep, string> = {
  about: "What",
  work: "Work",
  reviewers: "Reviewers",
  shares: "Shares",
  review: "Review",
};

/** The step each answer belongs to. A work area's own Shares are its work step's; the totals are the Shares step's. */
export const FIELD_STEP: Record<keyof ContributorDraft, ContributorStep> = {
  name: "about",
  pitch: "about",
  builtOn: "about",
  remixInvited: "about",
  remixAsks: "about",
  projects: "work",
  reviewers: "reviewers",
  quorum: "reviewers",
  reviewerTies: "reviewers",
  symbol: "shares",
  founderShares: "shares",
  budgetShares: "shares",
  projectCap: "shares",
  saleLot: "shares",
  saleCliffDays: "shares",
  saleDays: "shares",
};

/** A refusal and the step that owns it; `also` is the other step that can put it right, when there is one. */
export interface StepIssue extends ContributorProblem {
  step: ContributorStep;
  also?: ContributorStep;
}

/** What the steps need to know besides the answers. */
export interface StepContext {
  draft: ContributorDraft;
  /** Every address known to be the founder's: none of them may review. */
  founderAddresses: readonly string[];
  /** The network's weekly-sale kit, when it has one: its sale fields are checked, and `pool` adds the pool kit's limits. */
  weekly: { pool?: boolean } | null;
}

export const stepIndex = (step: ContributorStep): number =>
  STEP_KEYS.indexOf(step);

export function nextStep(step: ContributorStep): ContributorStep {
  return STEP_KEYS[Math.min(stepIndex(step) + 1, STEP_KEYS.length - 1)];
}

export function prevStep(step: ContributorStep): ContributorStep {
  return STEP_KEYS[Math.max(stepIndex(step) - 1, 0)];
}

const own = (
  problem: ContributorProblem,
  step?: ContributorStep,
): StepIssue => ({
  ...problem,
  step: step ?? FIELD_STEP[problem.field],
});

/** The first problem with the answers of `step` alone, or null: what blocks its Next. */
export function stepIssue(
  step: ContributorStep,
  context: StepContext,
): StepIssue | null {
  const { draft, founderAddresses, weekly } = context;
  const pool = weekly?.pool ? poolKitIssue(draft) : null;
  const poolHere = (field: string) =>
    pool && pool.field === field
      ? own({ ...pool, index: null, part: null })
      : null;
  switch (step) {
    case "about": {
      const problem = problemOf(() => checkAbout(draft));
      return problem ? own(problem) : poolHere("name");
    }
    case "work": {
      // Whether the Shares fit the budget is the Shares step's to say: here only what is wrong with the area itself.
      const problem = problemOf(() =>
        checkProjects(draft.projects, NO_SHARES_LIMIT, NO_SHARES_LIMIT),
      );
      return problem ? own(problem, "work") : null;
    }
    case "reviewers": {
      const problem =
        problemOf(() => checkReviewers(draft, founderAddresses, false)) ??
        problemOf(() => checkTies(draft, false));
      return problem ? own(problem) : poolHere("reviewers");
    }
    case "shares": {
      const problem = problemOf(() => checkShares(draft));
      if (problem) return own(problem);
      const symbol = poolHere("symbol");
      if (symbol) return symbol;
      const preview = sharePreview(draft);
      const sale = weekly
        ? weeklySaleIssue(draft, preview?.founderWhole)
        : null;
      if (sale) return own({ ...sale, index: null, part: null });
      // The work areas against the budget and the most for one area, once their own answers are right.
      if (stepIssue("work", context)) return null;
      const fit = problemOf(() => {
        const shares = checkShares(draft);
        checkProjects(draft.projects, shares.capWhole, shares.budgetWhole);
      });
      return fit ? { ...fit, step: "shares", also: "work" } : null;
    }
    case "review":
      return null;
  }
}

/**
 * Everything to fix before Start, the first problem of each step in the order of the steps. When the steps found nothing
 * but the whole form still refuses, that refusal is listed rather than lost (the page never starts with a problem it did
 * not show).
 */
export function allIssues(context: StepContext): StepIssue[] {
  const issues = STEP_KEYS.map((step) => stepIssue(step, context)).filter(
    (issue): issue is StepIssue => issue !== null,
  );
  if (issues.length > 0) return issues;
  const whole = wholeIssue(context);
  return whole ? [whole] : [];
}

/** The first refusal of the whole form, in the order the page has always checked it (answers, pool limits, sale). */
function wholeIssue(context: StepContext): StepIssue | null {
  const { draft, founderAddresses, weekly } = context;
  const terms = contributorIssue(draft, founderAddresses);
  if (terms) return own(terms);
  const pool = weekly?.pool ? poolKitIssue(draft) : null;
  if (pool) return own({ ...pool, index: null, part: null });
  const sale = weekly
    ? weeklySaleIssue(draft, sharePreview(draft)?.founderWhole)
    : null;
  return sale ? own({ ...sale, index: null, part: null }) : null;
}

/** The first refusal of the whole form, or null when it can be started. */
export const firstIssue = (context: StepContext): StepIssue | null =>
  wholeIssue(context);

/** How the reviewers decide, in a few words for the review: "Decides alone", "2 of 3 decide", "All 3 must agree". */
export function decidersLabel(
  draft: Pick<ContributorDraft, "reviewers" | "quorum">,
): string | null {
  const count = reviewerList(draft.reviewers).length;
  const mustAgree = reviewQuorum(count, draft.quorum);
  if (
    count === 0 ||
    !Number.isInteger(mustAgree) ||
    mustAgree < 1 ||
    mustAgree > count
  )
    return null;
  if (count === 1) return "Decides alone";
  if (mustAgree === count)
    return count === 2 ? "Both must agree" : `All ${count} must agree`;
  return `${mustAgree} of ${count} decide`;
}
