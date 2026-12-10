/**
 * The one door for starting something.
 *
 * First comes the short form: a name, one sentence, the goal, and how everyone will know (`QuickStartForm`). It makes a
 * project one person can start alone. Below it come the other ways: the contributor project and, in a build that offers
 * raises, the steps toward a raise in the order most projects take them, each ticked when the person has really done it.
 *
 * Where the build offers no raises (the contributor-only hosted image, the stage 1 build), nothing about raising is
 * listed: the form is the one way to start, plus the contributor project where a kit exists.
 *
 * Where the build names a pot network (`lib/start-offers.ts`), nothing of the old kit is listed: no contributor project
 * and no old sale steps. A project made with the form is opened to backers from its own page.
 */

import { Link, useSearch } from "@tanstack/react-router";
import {
  Check,
  ChevronRight,
  DoorOpen,
  HandCoins,
  Lightbulb,
  Lock,
  type LucideIcon,
  Play,
  UserCheck,
  Users,
  Vote,
} from "lucide-react";
import { type ReactNode, useId } from "react";

import { useLaunches } from "@/features/launchpad/use-launches";
import { isIdea } from "@/features/launchpad/lib/idea";
import { raisesOffered } from "@/features/launchpad/lib/raises-offered";
import { hasFirstStep } from "@/shared/lib/first-steps";
import { existingUserPubkey } from "@/shared/lib/identity";
import { cn } from "@/shared/lib/cn";
import { Chip } from "@/shared/ui/chip";
import { PageHeader } from "@/shared/ui/PageHeader";

import { QuickStartForm } from "./QuickStartForm";
import { startOffers } from "../lib/start-offers";
import {
  type StartStep,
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
  describedBy,
  children,
}: {
  target: StartTarget;
  className: string;
  testId: string;
  /** The row's one line, read to a screen reader and not shown. */
  describedBy?: string;
  children: ReactNode;
}) {
  if (target.to === "/c")
    return (
      <Link
        aria-describedby={describedBy}
        className={className}
        data-testid={testId}
        to="/c"
      >
        {children}
      </Link>
    );
  if (target.to === "/launchpad")
    return (
      <Link
        aria-describedby={describedBy}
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
      aria-describedby={describedBy}
      className={className}
      data-testid={testId}
      params={{ launchId: target.launchId }}
      to="/launchpad/$launchId"
    >
      {children}
    </Link>
  );
}

/** Each step's icon: what the row is about, so the words can stay short. */
const STEP_ICONS: Record<StartStep["key"], LucideIcon> = {
  workspace: DoorOpen,
  idea: Lightbulb,
  raise: HandCoins,
  run: Play,
};

/** One status per row: done, next, or a lock while a raise is not open yet. Nothing for the rest. */
function StepStatus({ step }: { step: StartStepView }) {
  if (step.done)
    return (
      <Chip data-testid={`start-done-${step.key}`} icon={Check} tone="success">
        Done
      </Chip>
    );
  if (step.next)
    return (
      <Chip data-testid="start-next" tone="success">
        Next
      </Chip>
    );
  if (step.key === "raise")
    return (
      <Chip icon={Lock} tone="neutral">
        Opens later
      </Chip>
    );
  return null;
}

function StepRow({ step }: { step: StartStepView }) {
  const lineId = useId();
  const Icon = STEP_ICONS[step.key];
  return (
    <li className="relative" data-testid={`start-step-${step.key}`}>
      <RowLink
        className={cn(
          ROW,
          step.next ? "border-primary/60 bg-primary/5" : "border-border/60",
        )}
        describedBy={lineId}
        target={step.target}
        testId={`start-go-${step.key}`}
      >
        <span
          aria-hidden
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"
        >
          <Icon className="h-4 w-4" />
        </span>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <h3 className="text-base font-semibold">{step.title}</h3>
          <StepStatus step={step} />
        </div>
        <ChevronRight
          aria-hidden
          className="h-4 w-4 shrink-0 text-muted-foreground"
        />
      </RowLink>
      <span className="sr-only" id={lineId}>
        {step.line}
      </span>
    </li>
  );
}

export function StartPage() {
  const me = existingUserPubkey();
  // A Projects-board project its founder is starting here (`?project=&author=`): the form starts from it.
  const search = useSearch({ from: "/start" });
  const launches = useLaunches();
  const mine = (launches.data ?? []).filter(
    (launch) => me !== null && launch.record.author === me,
  );
  const raises = raisesOffered();
  const offers = startOffers();
  const steps = startSteps(
    {
      madeProject: hasFirstStep(localStorage, "project"),
      hasIdea: mine.some((launch) => isIdea(launch.record)),
      hasSale: mine.some((launch) => !isIdea(launch.record)),
    },
    raises,
    offers.oldSale,
  );
  // The contributor project is the one other way to start on a build with no pot network: listed there whatever the kit,
  // so the contributor flow is reachable from here (a build with no contributor kit reports that on the project itself).
  const contributorRow = offers.contributorStart ? (
    <li data-testid="start-contributor">
      <Link
        className={cn(ROW, "border-border/60")}
        data-testid="start-go-contributor"
        to="/start/contributor"
      >
        <span
          aria-hidden
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"
        >
          <Users className="h-4 w-4" />
        </span>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <h3 className="text-base font-semibold">Build with contributors</h3>
          <Chip icon={UserCheck} tone="neutral">
            Reviewers
          </Chip>
          <Chip icon={Vote} tone="neutral">
            Shares
          </Chip>
        </div>
        <ChevronRight
          aria-hidden
          className="h-4 w-4 shrink-0 text-muted-foreground"
        />
      </Link>
    </li>
  ) : null;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8">
      <PageHeader title="Start a project" />
      <QuickStartForm
        board={
          search.project
            ? { project: search.project, author: search.author }
            : undefined
        }
      />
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
          {contributorRow ? (
            <ul className="flex flex-col gap-2">{contributorRow}</ul>
          ) : null}
          {/* These are steps in an order, and the next one is marked. */}
          <ul className="flex flex-col gap-2" data-testid="start-steps">
            {steps.map((step) => (
              <StepRow key={step.key} step={step} />
            ))}
          </ul>
        </section>
      ) : contributorRow ? (
        <ul className="flex flex-col gap-2" data-testid="start-other">
          {contributorRow}
        </ul>
      ) : null}
    </div>
  );
}
