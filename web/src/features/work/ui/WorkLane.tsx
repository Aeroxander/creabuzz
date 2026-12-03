/**
 * One lane's contents: its cards, or what the lane may honestly say instead. A lane that has not been read shows
 * skeletons, one whose read failed says so with a retry, one that hit its limit says it cannot tell, and only a lane
 * that was read in full and has nothing says "No tasks". A lane the filters emptied says "Nothing matches", with the way
 * back.
 */

import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { cn } from "@/shared/lib/cn";
import { Button } from "@/shared/ui/button";
import { EmptyState } from "@/shared/ui/empty-state";

import type { LaneId, WorkLane as Lane } from "../lib/work-board";
import type { LaneRead } from "../lib/work-reads";
import { useWork } from "./work-context";
import { WorkCard } from "./WorkCard";

/** Cards shown before "Show more". */
const SHOWN = 8;

const DOT: Record<LaneId, string> = {
  open: "bg-primary",
  accept: "bg-amber-500",
  doing: "bg-primary",
  review: "bg-violet-500",
  done: "bg-emerald-500",
};

/** A lane's title with its count inside the heading, so a screen reader jumping by headings hears both. */
function LaneHeading({
  lane,
  read,
  id,
}: {
  lane: Lane;
  read: LaneRead;
  id: string;
}) {
  return (
    <h2 className="flex items-center gap-2 px-1 text-sm font-semibold" id={id}>
      <span
        aria-hidden
        className={cn("h-2 w-2 shrink-0 rounded-full", DOT[lane.id])}
      />
      <span>{lane.title}</span>
      <span
        className="text-xs font-normal text-muted-foreground"
        data-testid={`work-lane-count-${lane.id}`}
      >
        {read.kind === "ready" ? (
          lane.total
        ) : (
          <>
            <span aria-hidden>–</span>
            <span className="sr-only">not loaded</span>
          </>
        )}
      </span>
    </h2>
  );
}

function Skeletons() {
  return (
    <ul aria-hidden className="flex flex-col gap-2">
      {[0, 1].map((n) => (
        <li
          className="h-24 animate-pulse rounded-lg border border-border bg-card motion-reduce:animate-none"
          key={n}
        />
      ))}
    </ul>
  );
}

function Failed({
  reason,
  onRetry,
}: {
  reason: "projects" | "check";
  onRetry: () => void;
}) {
  return (
    <p
      className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-3 text-sm"
      data-testid="work-open-failed"
      role="alert"
    >
      {reason === "projects"
        ? "Couldn't load projects."
        : "Couldn't check which requests are open."}
      <Button onClick={onRetry} size="sm" type="button" variant="outline">
        Try again
      </Button>
    </p>
  );
}

function Empty({ lane }: { lane: Lane }) {
  const { clearFilters } = useWork();
  if (lane.hidden > 0)
    return (
      <div
        className="flex flex-col items-start gap-1 rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground"
        data-testid={lane.id === "open" ? "work-open-empty" : "work-lane-empty"}
      >
        Nothing matches
        <Button
          data-testid="work-lane-clear"
          onClick={clearFilters}
          size="sm"
          type="button"
          variant="ghost"
        >
          Clear filters
        </Button>
      </div>
    );
  if (lane.id === "open")
    return (
      <EmptyState
        action={
          <Button asChild size="sm" variant="outline">
            <Link data-testid="work-open-start" to="/start">
              Start a project
            </Link>
          </Button>
        }
        className="rounded-lg border border-dashed border-border p-3"
        testId="work-open-empty"
        title="No open requests"
      />
    );
  return (
    <p
      className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground"
      data-testid="work-lane-empty"
    >
      {lane.id === "done" ? "Nothing yet" : "No tasks"}
    </p>
  );
}

export function LaneBody({
  lane,
  read,
  onRetry,
  ensure,
  grid = false,
}: {
  lane: Lane;
  read: LaneRead;
  onRetry: () => void;
  /** A card the page is about to focus: it is shown even past "Show more". */
  ensure: string | null;
  /** Cards in a responsive grid (a visitor's list of requests) rather than one column. */
  grid?: boolean;
}) {
  const [shown, setShown] = useState(SHOWN);
  const at = ensure ? lane.cards.findIndex((card) => card.key === ensure) : -1;
  const count = Math.max(shown, at + 1);
  const body =
    read.kind === "loading" ? (
      <Skeletons />
    ) : read.kind === "failed" ? (
      read.reason === "tasks" ? null : (
        <Failed onRetry={onRetry} reason={read.reason} />
      )
    ) : read.kind === "unknown" ? (
      <p
        className="rounded-lg border border-border bg-card p-3 text-sm"
        data-testid="work-open-unknown"
        role="status"
      >
        Too many answers to tell which requests are open.
      </p>
    ) : lane.cards.length === 0 ? (
      <Empty lane={lane} />
    ) : (
      <>
        <ul
          className={
            grid
              ? "grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
              : "flex flex-col gap-2"
          }
        >
          {lane.cards.slice(0, count).map((card) => (
            <WorkCard card={card} key={card.key} />
          ))}
        </ul>
        {lane.cards.length > count ? (
          <Button
            aria-label={`Show ${lane.cards.length - count} more in ${lane.title}`}
            className="mt-2 w-full text-muted-foreground"
            data-testid="work-lane-more"
            onClick={() => setShown(count + SHOWN)}
            size="sm"
            type="button"
            variant="ghost"
          >
            Show {lane.cards.length - count} more
          </Button>
        ) : null}
      </>
    );
  return (
    <div data-testid={lane.id === "open" ? "work-open" : undefined}>{body}</div>
  );
}

/** A lane on the desktop board. */
export function LaneSection({
  lane,
  read,
  onRetry,
  ensure,
  className,
}: {
  lane: Lane;
  read: LaneRead;
  onRetry: () => void;
  ensure: string | null;
  className?: string;
}) {
  const id = `work-lane-title-${lane.id}`;
  return (
    <section
      aria-labelledby={id}
      className={cn(
        "flex min-w-0 flex-col gap-2 rounded-xl bg-muted/40 p-2",
        className,
      )}
      data-testid={`work-lane-${lane.id}`}
    >
      <LaneHeading id={id} lane={lane} read={read} />
      <div className="min-h-0 min-w-0 min-[1440px]:flex-1 min-[1440px]:overflow-y-auto">
        <LaneBody ensure={ensure} lane={lane} onRetry={onRetry} read={read} />
      </div>
    </section>
  );
}
