/**
 * The one door for starting something.
 *
 * First comes the short form: a name, one sentence, the goal, and how everyone will know (`QuickStartForm`). It makes a
 * project one person can start alone. Below it come the other ways: the contributor project and, in a build that offers
 * raises, the steps toward a raise in the order most projects take them, each ticked when the person has really done it.
 *
 * Where the build offers no raises (the contributor-only hosted image, the stage 1 build), nothing about raising is
 * listed: the form is the one way to start, plus the contributor project where a kit exists.
 */

import { Link } from "@tanstack/react-router";
import { Check, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

import { useLaunches } from "@/features/launchpad/use-launches";
import { isIdea } from "@/features/launchpad/lib/idea";
import { raisesOffered } from "@/features/launchpad/lib/raises-offered";
import { hasFirstStep } from "@/shared/lib/first-steps";
import { existingUserPubkey } from "@/shared/lib/identity";
import { cn } from "@/shared/lib/cn";
import { PageHeader } from "@/shared/ui/PageHeader";

import { QuickStartForm } from "./QuickStartForm";
import {
  startSteps,
  type StartStepView,
  type StartTarget,
} from "../lib/start-steps";

const ROW =
  "flex items-center gap-3 rounded-xl border p-4 transition-colors hover:bg-accent/50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-11";

/** A whole row that goes to `target`: the link is the row, so the pointer, the keyboard and a screen reader all find it. */
function RowLink({
  target,
  className,
  testId,
  children,
}: {
  target: StartTarget;
  className: string;
  testId: string;
  children: ReactNode;
}) {
  if (target.to === "/c")
    return (
      <Link className={className} data-testid={testId} to="/c">
        {children}
      </Link>
    );
  if (target.to === "/launchpad")
    return (
      <Link
        className={className}
        data-testid={testId}
        search={{ start: target.start }}
        to="/launchpad"
      >
        {children}
      </Link>
    );
  return (
    <Link
      className={className}
      data-testid={testId}
      params={{ launchId: target.launchId }}
      to="/launchpad/$launchId"
    >
      {children}
    </Link>
  );
}

function RowText({
  title,
  line,
  done,
  next,
}: {
  title: string;
  line: string;
  done?: boolean;
  next?: boolean;
}) {
  return (
    <>
      {done ? (
        <span
          aria-hidden
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
        >
          <Check className="h-3.5 w-3.5" />
        </span>
      ) : null}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-base font-semibold">{title}</h3>
          {done ? (
            <span className="text-xs font-medium text-muted-foreground">
              Done
            </span>
          ) : null}
          {next ? (
            <span
              className="rounded-full bg-primary/15 px-2 py-0.5 text-xs font-semibold text-primary-ink"
              data-testid="start-next"
            >
              Next
            </span>
          ) : null}
        </div>
        <p className="text-sm text-muted-foreground">{line}</p>
      </div>
      <ChevronRight
        aria-hidden
        className="h-4 w-4 shrink-0 text-muted-foreground"
      />
    </>
  );
}

function StepRow({ step }: { step: StartStepView }) {
  return (
    <li data-testid={`start-step-${step.key}`}>
      <RowLink
        className={cn(
          ROW,
          step.next ? "border-primary/60 bg-primary/5" : "border-border/60",
        )}
        target={step.target}
        testId={`start-go-${step.key}`}
      >
        <RowText
          done={step.done}
          line={step.line}
          next={step.next}
          title={step.title}
        />
      </RowLink>
    </li>
  );
}

export function StartPage() {
  const me = existingUserPubkey();
  const launches = useLaunches();
  const mine = (launches.data ?? []).filter(
    (launch) => me !== null && launch.record.author === me,
  );
  const raises = raisesOffered();
  const steps = startSteps(
    {
      madeProject: hasFirstStep(localStorage, "project"),
      hasIdea: mine.some((launch) => isIdea(launch.record)),
      hasSale: mine.some((launch) => !isIdea(launch.record)),
    },
    raises,
  );
  // The contributor project is the one other way to start, as it has always been: it stays listed on every build, so the
  // contributor flow is reachable from here (a build with no contributor kit reports that on the project itself).
  const contributorRow = (
    <li data-testid="start-contributor">
      <Link
        className={cn(ROW, "border-border/60")}
        data-testid="start-go-contributor"
        to="/start/contributor"
      >
        <RowText
          line="Reviewers and Shares for the people who help."
          title="Build with contributors"
        />
      </Link>
    </li>
  );

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8">
      <PageHeader
        description="Three answers make your project page."
        title="Start a project"
      />
      <QuickStartForm />
      {/* A build that offers raises also lists the steps toward one, in order. A build without raises has one way to
          start (the form above) and, with a contributor kit, the contributor project: no second list of options. */}
      {raises ? (
        <section
          aria-labelledby="start-other-ways"
          className="flex flex-col gap-3"
        >
          <h2
            className="text-sm font-semibold text-muted-foreground"
            id="start-other-ways"
          >
            Other ways to start
          </h2>
          <ul className="flex flex-col gap-2">{contributorRow}</ul>
          {/* These are steps in an order, and the next one is marked. */}
          <ul className="flex flex-col gap-2" data-testid="start-steps">
            {steps.map((step) => (
              <StepRow key={step.key} step={step} />
            ))}
          </ul>
        </section>
      ) : (
        <ul className="flex flex-col gap-2" data-testid="start-other">
          {contributorRow}
        </ul>
      )}
    </div>
  );
}
