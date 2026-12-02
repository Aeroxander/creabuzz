import { Link } from "@tanstack/react-router";
import { Check } from "lucide-react";

import { SignRecovery } from "@/features/identity/ui/SignRecovery";
import { WalletStrip } from "@/features/launchpad/ui/account-widgets";
import { cn } from "@/shared/lib/cn";
import { SIGNING_BLOCKED_MESSAGE } from "@/shared/lib/nostr-signer";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";

import {
  CONTRIBUTOR_STEP_LABELS,
  CONTRIBUTOR_STEPS,
} from "../../lib/contributor-flow";
import { LOCKED_GATE_MESSAGE } from "../../lib/contributor-gate";
import { DONE_TEXT } from "../../lib/contributor-start-copy";
import type { IdeaHandoff } from "../../lib/from-idea";
import type { useContributorStart } from "../../use-contributor-start";

type Run = ReturnType<typeof useContributorStart>;

function Steps({ flow }: { flow: Run["flow"] }) {
  return (
    <ol className="flex flex-col gap-2" data-testid="contributor-steps">
      {CONTRIBUTOR_STEPS.map((step, index) => {
        const status = flow.steps[step];
        return (
          <li
            className="flex items-center gap-3 text-sm"
            data-status={status}
            data-testid={`contributor-step-${step}`}
            key={step}
          >
            <span
              aria-hidden
              className={cn(
                "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold",
                status === "done"
                  ? "bg-primary text-primary-foreground"
                  : status === "failed"
                    ? "bg-destructive text-destructive-foreground"
                    : "bg-foreground/10 text-foreground/70",
              )}
            >
              {status === "done" ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                index + 1
              )}
            </span>
            <span className={status === "active" ? "font-semibold" : undefined}>
              {CONTRIBUTOR_STEP_LABELS[step]}
              {status === "active" ? " (confirm when asked)" : ""}
              {status === "done" ? " (done)" : ""}
              {status === "failed" ? " (stopped)" : ""}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * The project being made, in place of the steps: the two things the run does, what stopped it and how to carry on, and
 * once it is made, where to go. A run cut short by a reload is offered again from where it stopped.
 */
export function RunCard({
  start,
  fromIdea,
  onAnother,
}: {
  start: Run;
  fromIdea: IdeaHandoff | null;
  /** Clears the run and the form, and goes back to the first step. */
  onAnother: () => void;
}) {
  const { job, flow, wallet } = start;
  if (!job) return null;
  const done = flow.phase === "done";
  const unfinished = !done;
  const projectLink = {
    to: "/launchpad/$launchId" as const,
    params: { launchId: job.launchId },
    search: { author: job.author, tab: "work" as const },
  };
  return (
    <Card className="flex flex-col gap-4 p-5" data-testid="contributor-run">
      <h2 className="text-base font-bold">{job.draft.name}</h2>
      <Steps flow={flow} />
      {flow.errorMessage ? (
        flow.errorMessage.includes(SIGNING_BLOCKED_MESSAGE) ? (
          // Locked after the DAO was made: unlock here, and the run carries on with the step that is left.
          <SignRecovery
            message={flow.errorMessage}
            messageTestId="contributor-failure"
            onUnlocked={start.resume}
            testId="contributor-failure-recovery"
          />
        ) : (
          <p
            className="text-sm text-destructive"
            data-testid="contributor-failure"
            role="alert"
          >
            {flow.errorMessage}
          </p>
        )
      ) : null}
      {flow.errorMessage && start.failureDetails ? (
        <details
          className="text-xs text-muted-foreground"
          data-testid="contributor-failure-details"
        >
          <summary className="cursor-pointer select-none font-medium">
            Technical details
          </summary>
          <p className="mt-1 break-words font-mono">{start.failureDetails}</p>
        </details>
      ) : null}
      {done ? (
        <div className="flex flex-col gap-3" data-testid="contributor-done">
          <h3 className="text-base font-bold">Your project is live</h3>
          <p className="text-sm">{DONE_TEXT}</p>
          {fromIdea && fromIdea.id === job.launchId ? (
            <p className="text-sm" data-testid="contributor-same-project">
              Same project as before: its page, updates and record are still
              there.
            </p>
          ) : fromIdea ? (
            <p className="text-sm" data-testid="contributor-from-idea-done">
              Your idea {fromIdea.name} is still listed on its own.{" "}
              <Link
                className="font-semibold underline"
                params={{ launchId: fromIdea.id }}
                search={{ author: fromIdea.author, tab: "manage" }}
                to="/launchpad/$launchId"
              >
                Take the idea off Discover
              </Link>{" "}
              so people find the project instead.
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button asChild data-testid="contributor-open-project">
              <Link {...projectLink}>Open work</Link>
            </Button>
            <Button onClick={onAnother} type="button" variant="outline">
              Start another
            </Button>
          </div>
        </div>
      ) : null}
      {/* Locked before the run picks up again: unlock here first, as the fresh start asks (the failure above already
          offers its own unlock when the run stopped on it). */}
      {unfinished &&
      !start.running &&
      start.locked &&
      !flow.errorMessage?.includes(SIGNING_BLOCKED_MESSAGE) ? (
        <SignRecovery
          message={LOCKED_GATE_MESSAGE}
          onUnlocked={start.resume}
          testId="contributor-resume-unlock"
        />
      ) : null}
      {unfinished && !start.running ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            data-testid="contributor-resume"
            disabled={
              start.locked ||
              !wallet.address ||
              wallet.address.toLowerCase() !== job.founder
            }
            onClick={start.resume}
            type="button"
          >
            {flow.phase === "failed" ? "Try again" : "Finish setting it up"}
          </Button>
          {wallet.address && wallet.address.toLowerCase() !== job.founder ? (
            <span className="text-xs text-muted-foreground">
              Switch to the account you started it with.
            </span>
          ) : null}
          <WalletStrip
            testIdPrefix="contributor-resume-account"
            wallet={wallet}
          />
          {job.dao ? null : (
            <Button onClick={start.clear} type="button" variant="ghost">
              Discard it
            </Button>
          )}
        </div>
      ) : null}
    </Card>
  );
}
