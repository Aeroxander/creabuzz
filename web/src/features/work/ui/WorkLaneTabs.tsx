/**
 * The lanes on a phone: one lane at a time under a row of tabs, so a person lands on what is theirs to move and
 * reaches the others with one tap. The tabs are the real control (arrow keys, Home and End included); only the chosen
 * lane is in the page, so nothing is read twice.
 */

import { useRef } from "react";

import { cn } from "@/shared/lib/cn";

import type { LaneId, WorkLane } from "../lib/work-board";
import type { LaneRead } from "../lib/work-reads";
import { ScrollRow } from "./ScrollRow";
import { LaneBody } from "./WorkLane";

export function WorkLaneTabs({
  lanes,
  reads,
  selected,
  onPick,
  onRetry,
  ensure,
}: {
  lanes: readonly WorkLane[];
  reads: Record<LaneId, LaneRead>;
  selected: LaneId;
  onPick: (lane: LaneId) => void;
  onRetry: (lane: LaneId) => void;
  ensure: string | null;
}) {
  const buttons = useRef(new Map<LaneId, HTMLButtonElement>());
  const lane = lanes.find((l) => l.id === selected) ?? lanes[0];
  const move = (to: number) => {
    const next = lanes[(to + lanes.length) % lanes.length];
    onPick(next.id);
    buttons.current.get(next.id)?.focus();
  };
  return (
    <div data-testid="work-lane-tabs">
      <div className="sticky top-0 z-10 -mx-4 bg-background/95 px-4 backdrop-blur">
        <ScrollRow
          aria-label="Work status"
          onKeyDown={(e) => {
            // Browser and system shortcuts (Alt+Left is "back") are not the tabs'.
            if (e.altKey || e.ctrlKey || e.metaKey) return;
            const at = lanes.findIndex((l) => l.id === selected);
            const to =
              e.key === "ArrowRight"
                ? at + 1
                : e.key === "ArrowLeft"
                  ? at - 1
                  : e.key === "Home"
                    ? 0
                    : e.key === "End"
                      ? lanes.length - 1
                      : null;
            if (to === null) return;
            e.preventDefault();
            move(to);
          }}
          role="tablist"
          rowClassName="flex gap-x-5 overflow-x-auto border-b border-border"
          watch={selected}
        >
          {lanes.map((l) => (
            <button
              aria-controls="work-panel"
              aria-selected={selected === l.id}
              className={cn(
                "-mb-px inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-[3px] px-1 pb-2 pt-2 text-sm font-semibold transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-11",
                selected === l.id
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
              data-testid={`work-tab-${l.id}`}
              id={`work-tab-${l.id}`}
              key={l.id}
              onClick={() => onPick(l.id)}
              ref={(el) => {
                if (el) buttons.current.set(l.id, el);
                else buttons.current.delete(l.id);
              }}
              role="tab"
              tabIndex={selected === l.id ? 0 : -1}
              type="button"
            >
              {l.title}
              <span className="text-xs font-normal text-muted-foreground">
                {reads[l.id].kind === "ready" ? l.total : "–"}
              </span>
            </button>
          ))}
        </ScrollRow>
      </div>
      <div
        aria-labelledby={`work-tab-${lane.id}`}
        className="pt-3 outline-none focus-visible:ring-2 focus-visible:ring-ring"
        data-testid={`work-lane-${lane.id}`}
        id="work-panel"
        role="tabpanel"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the panel is reachable when it holds nothing focusable
        tabIndex={0}
      >
        <LaneBody
          ensure={ensure}
          key={lane.id}
          lane={lane}
          onRetry={() => onRetry(lane.id)}
          read={reads[lane.id]}
        />
      </div>
    </div>
  );
}
