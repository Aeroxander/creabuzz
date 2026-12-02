/**
 * A project's boards: the ones its record names, to open from here. Its founder can add the supporters and founders
 * boards, which are made inside the project, never loose on the server. Only the person who published a project can add
 * boards to it, because the project's record is what names them.
 */

import { Newspaper } from "lucide-react";
import { useMemo } from "react";
import { toast } from "sonner";

import { knownBoards } from "@/features/board/lib/named-boards";
import { droppedLinksNotice } from "@/features/board/lib/project-boards";
import { missingStarterBoards } from "@/features/board/lib/starter-boards";
import { BoardRow } from "@/features/board/ui/BoardRow";
import { useBoardMemberCounts } from "@/features/board/use-board-member-counts";
import { useMyBoards } from "@/features/board/use-my-boards";
import {
  useProjectBoardsOf,
  useProjectStarterBoards,
} from "@/features/board/use-project-boards";
import { unreadMarker } from "@/features/channels/lib/read-state";
import { useUnreadRooms } from "@/features/channels/use-unread-rooms";
import { needAccountTo } from "@/features/identity/lib/account-copy";
import { existingUserPubkey } from "@/shared/lib/identity";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { QueryError } from "@/shared/ui/query-error";

import type { Launch } from "../models";

/** What the button says for the boards still missing. */
function addBoardsLabel(missing: readonly { name: string }[]): string {
  return missing.length === 1
    ? `Add the ${missing[0].name} board`
    : "Add supporters and founders boards";
}

export function ProjectBoardsTab({
  launch,
  isFounder,
}: {
  launch: Launch;
  isFounder: boolean;
}) {
  const { boards, loading, error, retry } = useProjectBoardsOf(launch);
  const failed = error != null;
  const mine = useMyBoards();
  const unread = useUnreadRooms();
  const memberCounts = useBoardMemberCounts(
    useMemo(() => boards.map((board) => board.id), [boards]),
  );
  const missing = missingStarterBoards(boards);
  // Null until the project's boards have been read: nothing is offered, or made, from a list that is not known.
  const known = knownBoards({ boards, loading, error });
  const starter = useProjectStarterBoards(launch, known);
  const working = starter.state.phase === "working";

  const addBoards = async () => {
    if (existingUserPubkey() === null) {
      toast.error(needAccountTo("add boards"));
      return;
    }
    const dropped = await starter.create();
    const notice = droppedLinksNotice(launch.record.name, dropped ?? 0);
    if (notice) toast.message(notice);
  };

  const offer =
    isFounder && known !== null && missing.length > 0 ? (
      <div className="mt-3" data-testid="project-boards-offer">
        <Button
          data-testid="project-boards-add"
          disabled={working}
          onClick={() => void addBoards()}
          size="sm"
          variant={boards.length === 0 ? "default" : "outline"}
        >
          {working ? "Setting up…" : addBoardsLabel(missing)}
        </Button>
        <p className="mt-1 text-xs text-muted-foreground">
          Founders is invite only.
        </p>
      </div>
    ) : null;

  return (
    <Card className="overflow-hidden" data-testid="project-boards">
      <div className="px-4 pt-4">
        <h2 className="flex items-center gap-2 text-sm font-bold">
          <Newspaper
            aria-hidden
            className="h-4 w-4 shrink-0 text-primary-ink"
          />
          Boards
        </h2>
      </div>
      {failed ? (
        <div className="p-4">
          <QueryError
            description="The server did not answer, so the boards can't be listed."
            error={error}
            onRetry={retry}
            testId="project-boards-error"
            title="Couldn't load the boards"
          />
        </div>
      ) : loading ? (
        <p
          className="px-4 pb-4 pt-3 text-sm text-muted-foreground"
          role="status"
        >
          Loading boards…
        </p>
      ) : boards.length === 0 ? (
        <p
          className="px-4 pb-4 pt-3 text-sm text-muted-foreground"
          data-testid="project-boards-empty"
        >
          {isFounder
            ? "This project has no boards yet."
            : "This project has no boards yet. Its founder can add them."}
        </p>
      ) : (
        <ul
          className="mt-2 divide-y divide-border/60 border-t border-border/60"
          data-testid="project-boards-list"
        >
          {boards.map((board) => (
            <BoardRow
              board={board}
              joined={mine.joined.has(board.id)}
              key={board.id}
              marker={
                mine.joined.has(board.id)
                  ? unreadMarker(unread.rows.get(board.id))
                  : null
              }
              members={memberCounts?.get(board.id)}
              nameTestId="project-board-name"
              testId={`project-board-${board.id}`}
              unreadTestId={`project-board-${board.id}-unread`}
            />
          ))}
        </ul>
      )}

      {offer || starter.state.phase === "error" ? (
        <div className="px-4 pb-4">
          {offer}
          {starter.state.phase === "error" ? (
            <p
              className="mt-2 text-xs text-destructive"
              data-testid="project-boards-problem"
              role="alert"
            >
              {starter.state.message}{" "}
              <button
                className="underline"
                onClick={() => void addBoards()}
                type="button"
              >
                Try again
              </button>
            </p>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}
