/** What a visitor sees: the open requests as a grid, and one quiet row that says where tasks would show. */

import { Lock } from "lucide-react";

import { Button } from "@/shared/ui/button";
import { MoreInfo } from "@/shared/ui/more-info";

import type { WorkLane } from "../lib/work-board";
import type { LaneRead } from "../lib/work-reads";
import { LaneBody } from "./WorkLane";

export function WorkSignedOut({
  lane,
  read,
  onRetry,
  onSignIn,
}: {
  lane: WorkLane;
  read: LaneRead;
  onRetry: () => void;
  onSignIn: () => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-4 py-2 text-sm"
        data-testid="work-signin"
      >
        <MoreInfo label="What do I see?">
          Sign in to see tasks you take on.
        </MoreInfo>
        <Button
          className="max-sm:min-h-11"
          onClick={onSignIn}
          size="sm"
          type="button"
          variant="outline"
        >
          <Lock aria-hidden />
          Sign in
        </Button>
      </div>
      <LaneBody ensure={null} grid lane={lane} onRetry={onRetry} read={read} />
    </div>
  );
}
