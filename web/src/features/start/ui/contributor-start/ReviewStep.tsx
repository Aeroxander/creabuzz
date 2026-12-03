import { Award, Ban, Coins, Lock, Vote } from "lucide-react";
import type { ReactNode } from "react";

import { raisesOffered } from "@/features/launchpad/lib/raises-offered";
import { Button } from "@/shared/ui/button";
import { Chip } from "@/shared/ui/chip";
import { MoreInfo } from "@/shared/ui/more-info";

import {
  type ContributorDraft,
  formatWhole,
  sharePreview,
} from "../../lib/contributor-project";
import {
  BEFORE_YOU_START_TITLE,
  beforeYouStart,
  beforeYouStartChips,
} from "../../lib/contributor-start-copy";
import {
  type ContributorStep,
  STEP_LABELS,
  type StepIssue,
  decidersLabel,
} from "../../lib/contributor-steps";
import { SharesSplit } from "./SharesSplit";
import { ReviewerChips, useReviewerEntries } from "./ReviewerChips";
import { TestNotice } from "./SharesStep";

/** One icon per Before you start chip, in the order `beforeYouStartChips` gives them. */
const RULE_ICONS = [Ban, Award, Lock, Coins] as const;

/** The words after which a longer answer is cut in the summary. */
const TIES_SHOWN = 140;

const cut = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, length).trimEnd()}…` : text;

const sharesText = (shares: string) => {
  const text = shares.trim().replace(/[,_\s]/g, "");
  return /^\d+$/.test(text) ? formatWhole(BigInt(text)) : shares.trim();
};

function Summary({
  step,
  title,
  edit,
  onEdit,
  children,
}: {
  step: ContributorStep;
  title: string;
  /** What the Edit button says it edits, as a whole name for a screen reader. */
  edit: string;
  onEdit: (step: ContributorStep) => void;
  children: ReactNode;
}) {
  return (
    <section
      className="flex flex-col gap-1 rounded-lg border p-4"
      data-testid={`contributor-summary-${step}`}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        <Button
          aria-label={edit}
          className="h-auto px-1 py-0.5 text-xs text-primary-ink underline max-sm:h-11"
          data-testid={`contributor-edit-${step}`}
          onClick={() => onEdit(step)}
          size="sm"
          type="button"
          variant="link"
        >
          Edit
        </Button>
      </div>
      <div className="flex flex-col gap-1 text-sm [overflow-wrap:anywhere]">
        {children}
      </div>
    </section>
  );
}

const missing = (
  <span className="text-muted-foreground">Not filled in yet</span>
);

/**
 * The last step: what was typed in four short summaries, each with an Edit that goes back to its step; the rules a founder
 * agrees to before Start; what is still wrong, one line each with a Fix that goes to the step that owns it; and, below
 * them (given by the page), who starts it and the one Start button. It only reads: every change is made on its own step.
 */
export function ReviewStep({
  draft,
  issues,
  onEdit,
  onFix,
  testNotice,
  children,
}: {
  draft: ContributorDraft;
  issues: readonly StepIssue[];
  onEdit: (step: ContributorStep) => void;
  onFix: (issue: StepIssue) => void;
  testNotice: string | null;
  /** The account block, the gate, and the Start button. */
  children: ReactNode;
}) {
  const entries = useReviewerEntries(draft.reviewers);
  const preview = sharePreview(draft);
  const deciders = decidersLabel(draft);
  const ties = (draft.reviewerTies ?? "").trim();
  const areas = draft.projects.filter((project) => project.name.trim() !== "");
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Summary
          edit="Edit what you are making"
          onEdit={onEdit}
          step="about"
          title="What"
        >
          {draft.name.trim() ? (
            <>
              <span className="font-medium">{draft.name.trim()}</span>
              <span className="text-muted-foreground">
                {draft.pitch.trim()}
              </span>
              <span className="text-xs text-muted-foreground">
                Share code {draft.symbol.trim().toUpperCase() || "not set"}
              </span>
            </>
          ) : (
            missing
          )}
        </Summary>
        <Summary
          edit="Edit work areas"
          onEdit={onEdit}
          step="work"
          title="Work"
        >
          {areas.length > 0 ? (
            <ul className="flex flex-col gap-0.5">
              {areas.map((project, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: areas have no identity beyond their place in the list
                <li key={index}>
                  {project.name.trim()}
                  <span className="text-muted-foreground">
                    {" "}
                    · up to {sharesText(project.shares)} Shares
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            missing
          )}
        </Summary>
        <Summary
          edit="Edit reviewers"
          onEdit={onEdit}
          step="reviewers"
          title="Reviewers"
        >
          {entries.length > 0 ? (
            <>
              <ReviewerChips entries={entries} readOnly />
              {deciders ? (
                <span className="text-muted-foreground">{deciders}</span>
              ) : null}
              {ties ? (
                <span className="text-xs text-muted-foreground">
                  Ties: {cut(ties, TIES_SHOWN)}
                </span>
              ) : null}
            </>
          ) : (
            missing
          )}
        </Summary>
        <Summary
          edit="Edit shares"
          onEdit={onEdit}
          step="shares"
          title="Shares"
        >
          {preview ? <SharesSplit preview={preview} /> : missing}
        </Summary>
      </div>

      <section
        className="flex flex-col gap-2"
        data-testid="contributor-no-raise"
      >
        <h3 className="text-sm font-semibold">{BEFORE_YOU_START_TITLE}</h3>
        <ul className="flex flex-wrap items-center gap-2">
          {beforeYouStartChips(raisesOffered()).map((rule, index) => {
            const raises = raisesOffered();
            const Icon = index === 0 && !raises ? Vote : RULE_ICONS[index];
            return (
              <li key={rule}>
                <Chip icon={Icon} tone="neutral">
                  {rule}
                </Chip>
              </li>
            );
          })}
        </ul>
        <MoreInfo label="Why only awards?">
          {beforeYouStart(raisesOffered())[1]}
        </MoreInfo>
        <TestNotice text={testNotice} />
      </section>

      {issues.length > 0 ? (
        <section
          className="flex flex-col gap-2 rounded-lg bg-destructive/5 p-3"
          data-testid="contributor-issues"
        >
          <h3 className="text-sm font-semibold">Fix these first</h3>
          <ul className="flex flex-col gap-2">
            {issues.map((issue, index) => (
              <li
                className="flex items-center justify-between gap-3 text-sm"
                data-testid={`contributor-issue-${issue.step}`}
                key={`${issue.step}-${issue.field}`}
              >
                <span
                  className="min-w-0 text-destructive [overflow-wrap:anywhere]"
                  data-testid={index === 0 ? "contributor-problem" : undefined}
                  role={index === 0 ? "alert" : undefined}
                >
                  {issue.message}
                </span>
                <Button
                  aria-label={`Fix in ${STEP_LABELS[issue.step]}`}
                  data-testid={`contributor-fix-${issue.step}`}
                  onClick={() => onFix(issue)}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  Fix
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {children}
    </div>
  );
}
