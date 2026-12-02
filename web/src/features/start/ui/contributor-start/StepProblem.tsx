import { Button } from "@/shared/ui/button";

import { STEP_LABELS, type StepIssue } from "../../lib/contributor-steps";
import type { ContributorStep } from "../../lib/contributor-step-keys";

/**
 * What is wrong on this step, said again at the bottom for a screen reader (the answer itself is also marked invalid and
 * named by its message): sighted people see it once, beside the answer, unless a button here is the way to fix it. When another step can put it right, the way there is a button beside it: a problem about two
 * steps (the work areas against the budget) never leaves someone with a Next that only refuses.
 */
export function StepProblem({
  issue,
  onGo,
}: {
  issue: StepIssue | null;
  onGo: (step: ContributorStep) => void;
}) {
  if (!issue) return null;
  return (
    <div
      className={
        issue.also
          ? "flex flex-wrap items-center gap-2 text-sm text-destructive"
          : "sr-only"
      }
    >
      <p
        className="min-w-0 [overflow-wrap:anywhere]"
        data-testid="contributor-problem"
        role="alert"
      >
        {issue.message}
      </p>
      {issue.also ? (
        <Button
          data-testid="contributor-problem-fix"
          onClick={() => onGo(issue.also as ContributorStep)}
          size="sm"
          type="button"
          variant="outline"
        >
          Fix in {STEP_LABELS[issue.also]}
        </Button>
      ) : null}
    </div>
  );
}
