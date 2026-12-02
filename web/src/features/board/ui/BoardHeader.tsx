/**
 * The head of a board's own page, under the page bar (which holds its name and Join): the board's mark, what it is for,
 * who is on it, and quiet text actions for what can be done to the board itself. "Moderators and log" is for everyone;
 * "Moderation" (with the number of open reports), "People" (a private board) and "Edit board" are for those allowed.
 * The name itself is in the bar, so here it is only for screen readers (the page's heading for the board).
 */

import { Check, Lock } from "lucide-react";

import { Button } from "@/shared/ui/button";

import type { Channel } from "@/features/channels/use-channels";
import { BoardMark } from "./BoardMark";
import { memberWords } from "./BoardRow";
import type { BoardListModeration } from "./BoardList";

export function BoardHeader({
  channel,
  moderation,
  memberCount,
  canEdit,
  showingPeople,
  showingModeration,
  onTogglePeople,
  onToggleModeration,
  onEdit,
}: {
  channel: Channel;
  moderation: BoardListModeration;
  /** People on the board, when the server's list was read; undefined says nothing (never a zero). */
  memberCount: number | undefined;
  canEdit: boolean;
  showingPeople: boolean;
  showingModeration: boolean;
  onTogglePeople: () => void;
  onToggleModeration: () => void;
  onEdit: () => void;
}) {
  const moderator =
    moderation.me !== null &&
    (moderation.state.moderators.get(moderation.me) ?? 0) > Date.now() / 1000;
  const reports = moderation.reports.rows.length;
  return (
    <header className="flex gap-3 border-b px-4 py-3">
      <BoardMark
        className="max-sm:h-10 max-sm:w-10"
        name={channel.name}
        size={48}
      />
      <div className="min-w-0 flex-1">
        <h2 className="sr-only" data-testid="board-name">
          {channel.name}
        </h2>
        {channel.description ? (
          <p className="line-clamp-2 text-sm">{channel.description}</p>
        ) : null}
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {memberCount !== undefined ? (
            <span data-testid="board-members">{memberWords(memberCount)}</span>
          ) : null}
          {channel.visibility === "private" ? (
            <span className="inline-flex items-center gap-1">
              <Lock aria-hidden className="h-3 w-3" /> Invite only
            </span>
          ) : null}
          {moderator ? (
            <span
              className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5"
              data-testid="board-moderator-state"
            >
              <Check aria-hidden className="h-3 w-3" />
              Moderator
            </span>
          ) : null}
        </p>
        <div className="-ml-2 mt-1 flex flex-wrap items-center gap-x-1">
          {/* For a moderator it is a tool; for anyone else only who moderates and what they did. */}
          <Button
            aria-expanded={showingModeration}
            className="px-2"
            data-testid="board-moderation-toggle"
            onClick={onToggleModeration}
            size="sm"
            variant="link"
          >
            {moderation.canModerate ? "Moderation" : "Moderators and log"}
            {moderation.canModerate && reports > 0 ? (
              <span
                className="ml-1.5 rounded-full bg-destructive px-1.5 text-2xs font-semibold text-destructive-foreground"
                data-testid="board-report-count"
              >
                {reports}
                <span className="sr-only">
                  {reports === 1 ? " open report" : " open reports"}
                </span>
              </span>
            ) : null}
          </Button>
          {channel.visibility === "private" ? (
            <Button
              aria-expanded={showingPeople}
              className="px-2"
              data-testid="board-people-toggle"
              onClick={onTogglePeople}
              size="sm"
              variant="link"
            >
              People
            </Button>
          ) : null}
          {canEdit ? (
            <Button
              aria-haspopup="dialog"
              className="px-2"
              data-testid="board-edit"
              onClick={onEdit}
              size="sm"
              variant="link"
            >
              Edit board
            </Button>
          ) : null}
        </div>
      </div>
    </header>
  );
}
