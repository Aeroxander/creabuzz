/**
 * The board on a wide screen: five lanes side by side. Five fit from 1440px; below that the board scrolls sideways
 * inside itself, and it is a focusable region so the arrow keys scroll it. From 1440px each lane is at least a
 * third of the screen tall, so the board reads as a board and not as a strip across the top; a lane with more cards
 * than that holds them to a maximum and scrolls inside itself, under its own heading. Cards are never dragged.
 */

import { forwardRef } from "react";

import type { LaneId, WorkLane } from "../lib/work-board";
import type { LaneRead } from "../lib/work-reads";
import { LaneSection } from "./WorkLane";

export const WorkBoard = forwardRef<
  HTMLElement,
  {
    lanes: readonly WorkLane[];
    reads: Record<LaneId, LaneRead>;
    onRetry: (lane: LaneId) => void;
    ensure: string | null;
    busy: boolean;
  }
>(function WorkBoard({ lanes, reads, onRetry, ensure, busy }, ref) {
  return (
    <section
      aria-busy={busy || undefined}
      aria-label="Work board"
      className="relative flex snap-x items-start gap-3 overflow-x-auto rounded-xl pb-2 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring min-[1440px]:grid min-[1440px]:grid-cols-5 min-[1440px]:items-stretch min-[1440px]:overflow-visible"
      data-testid="work-board"
      ref={ref}
      // A scroller with nothing to scroll to by keyboard but its cards: the arrow keys scroll it from here.
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a labelled, scrollable region
      tabIndex={0}
    >
      {lanes.map((lane) => (
        <LaneSection
          className="w-[16rem] shrink-0 snap-start min-[1440px]:w-auto min-[1440px]:min-h-[min(60vh,34rem)] min-[1440px]:max-h-[min(80vh,48rem)]"
          ensure={ensure}
          key={lane.id}
          lane={lane}
          onRetry={() => onRetry(lane.id)}
          read={reads[lane.id]}
        />
      ))}
    </section>
  );
});
