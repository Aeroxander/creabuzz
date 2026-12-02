/**
 * "Needs you": the few things only this person can move forward, one line each with one button, the ones other people
 * wait on first. It is not drawn at all when nothing needs the person; while it is read it is one quiet bar; when it
 * could not be read it says so with a retry. The first rows show, the rest on "Show all".
 */

import {
  CalendarClock,
  CircleHelp,
  ClipboardCheck,
  Clock,
  DoorOpen,
  HandHelping,
  type LucideIcon,
  UserPlus,
} from "lucide-react";
import { useId, useState } from "react";

import type { Need } from "@/features/launchpad/lib/project-state";
import { NeedLink } from "@/features/launchpad/ui/NeedLink";
import type { LaunchRecord } from "@/features/launchpad/models";
import { Button } from "@/shared/ui/button";
import { Chip } from "@/shared/ui/chip";

import { needLabel, needLine } from "../lib/need-lines";

const ICONS: Record<Need["kind"], LucideIcon> = {
  check: ClipboardCheck,
  offers: HandHelping,
  "task-yes": CircleHelp,
  invitation: UserPlus,
  "task-due": Clock,
  "update-due": CalendarClock,
  "leave-by": DoorOpen,
  "round-claim": DoorOpen,
};

const BUTTON_CLASS =
  "inline-flex h-8 shrink-0 items-center rounded-full bg-primary px-3 text-sm font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-11 max-sm:px-4";

export function NeedsYouStrip({
  needs,
  ready,
  failed,
  retry,
  shown,
}: {
  needs: ReadonlyArray<{ need: Need; project: LaunchRecord }>;
  ready: boolean;
  failed: boolean;
  retry: () => void;
  /** How many rows show before "Show all". */
  shown: number;
}) {
  const [all, setAll] = useState(false);
  const headingId = useId();
  const listId = useId();
  if (failed) {
    return (
      <p
        className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card px-4 py-2 text-sm"
        data-testid="work-waiting-failed"
        role="alert"
      >
        Couldn't check what needs you.
        <Button onClick={retry} size="sm" type="button" variant="outline">
          Try again
        </Button>
      </p>
    );
  }
  if (!ready) {
    return (
      <div
        aria-hidden
        className="h-11 animate-pulse rounded-xl border border-border bg-card motion-reduce:animate-none"
        data-testid="work-waiting-loading"
      />
    );
  }
  if (needs.length === 0) return null;
  const rows = all ? needs : needs.slice(0, shown);
  return (
    <section
      aria-labelledby={headingId}
      className="rounded-xl border border-border bg-card pb-1.5"
      data-testid="work-waiting"
    >
      <div className="flex items-center gap-2 px-4 pt-3">
        <h2 className="text-sm font-semibold" id={headingId}>
          Needs you
        </h2>
        <Chip data-testid="work-waiting-count" tone="warning">
          {needs.length}
        </Chip>
      </div>
      <ul className="flex flex-col px-2 pb-1 pt-1" id={listId}>
        {rows.map(({ need, project }) => {
          const line = needLine(need);
          const Icon = ICONS[need.kind];
          const late = need.kind === "task-due" && need.late;
          const taskId = "taskId" in need ? need.taskId : undefined;
          return (
            <li
              className="flex min-h-10 items-center gap-3 rounded-lg px-2 py-1.5"
              data-kind={need.kind}
              data-task-id={taskId}
              data-testid="work-waiting-item"
              key={`${need.kind}:${need.coordinate}:${taskId ?? ("updateId" in need ? need.updateId : "")}`}
            >
              <Icon
                aria-hidden
                className={
                  late
                    ? "h-4 w-4 shrink-0 text-red-700 dark:text-red-300"
                    : "h-4 w-4 shrink-0 text-muted-foreground"
                }
              />
              <span className="min-w-0 flex-1">
                <span
                  aria-hidden
                  className="line-clamp-2 break-words text-sm sm:line-clamp-1"
                  title={line.text}
                >
                  {line.text}
                </span>
                <span
                  aria-hidden
                  className="block truncate text-xs text-muted-foreground sm:hidden"
                >
                  {project.name}
                </span>
              </span>
              <span
                aria-hidden
                className="hidden max-w-[10rem] shrink-0 truncate text-xs text-muted-foreground sm:inline"
              >
                {project.name}
              </span>
              <NeedLink className={BUTTON_CLASS} need={need} project={project}>
                <span aria-hidden>{line.action}</span>
                <span className="sr-only">{needLabel(need, project.name)}</span>
              </NeedLink>
            </li>
          );
        })}
      </ul>
      {needs.length > shown ? (
        <div className="px-2">
          <Button
            aria-controls={listId}
            aria-expanded={all}
            className="w-full justify-center text-muted-foreground"
            data-testid="work-waiting-toggle"
            onClick={() => setAll((on) => !on)}
            size="sm"
            type="button"
            variant="ghost"
          >
            {all ? "Show less" : `Show all ${needs.length}`}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
