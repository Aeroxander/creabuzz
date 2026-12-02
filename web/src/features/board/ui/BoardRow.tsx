/**
 * One board as a row in a list of boards, the way a list of communities reads elsewhere: a mark, the name, a line about
 * what it is for, how big and how busy it is, and Join at the right. The whole row opens the board (the name is a
 * stretched link, so there is one stop for it, named by the board); Join sits above that and never opens it.
 *
 * Numbers are only printed when they are known: no member count while it is being read or when it could not be, and
 * "posts this week" only when there were some. A joined board shows what is unread in it when the server keeps read
 * state (the caller passes no marker otherwise).
 */

import { Link } from "@tanstack/react-router";
import { Lock } from "lucide-react";
import { Fragment } from "react";

import type { unreadMarker } from "@/features/channels/lib/read-state";
import { shortRelativeTime } from "@/shared/lib/relative-time";

import { BoardMark } from "./BoardMark";
import { JoinBoardButton } from "./JoinBoardButton";
import { UnreadChip } from "./UnreadChip";

export interface BoardRowBoard {
  id: string;
  name: string;
  description: string;
  visibility: "public" | "private";
}

export function memberWords(count: number): string {
  return count === 1 ? "1 member" : `${count} members`;
}

export function BoardRow({
  board,
  joined,
  members,
  week,
  weekIsLowerBound = false,
  latest,
  marker,
  testId,
  nameTestId,
  unreadTestId,
}: {
  board: BoardRowBoard;
  joined: boolean;
  /** People on the board, when the server's list was read; undefined says nothing (never a zero). */
  members?: number;
  /** Posts in the last week among the newest the page has read. */
  week?: number;
  /** The newest posts read do not reach back a week, so `week` is a floor: "3+". */
  weekIsLowerBound?: boolean;
  /** When the board last had a post or a reply (unix seconds), 0 or undefined when none was seen. */
  latest?: number;
  marker: ReturnType<typeof unreadMarker>;
  testId: string;
  nameTestId: string;
  unreadTestId: string;
}) {
  const facts: { key: string; text: string; wideOnly?: boolean }[] = [];
  if (members !== undefined)
    facts.push({ key: "members", text: memberWords(members) });
  if (latest !== undefined && latest > 0)
    facts.push({ key: "active", text: `Active ${shortRelativeTime(latest)}` });
  if (week !== undefined && week > 0) {
    const count = weekIsLowerBound ? `${week}+` : String(week);
    facts.push({
      key: "week",
      text:
        week === 1 && !weekIsLowerBound
          ? "1 post this week"
          : `${count} posts this week`,
      wideOnly: true,
    });
  }
  return (
    <li
      className="relative flex min-h-16 items-center gap-3 px-4 py-2 transition-colors hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
      data-joined={joined || undefined}
      data-testid={testId}
    >
      <BoardMark name={board.name} size={40} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <Link
            className="block truncate text-base font-semibold leading-snug hover:underline focus-visible:outline-hidden after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
            data-testid={nameTestId}
            params={{ boardId: board.id }}
            to="/b/$boardId"
          >
            {board.name}
            {marker ? (
              <span className="sr-only">{`, ${marker.words}`}</span>
            ) : null}
          </Link>
          {marker ? <UnreadChip marker={marker} testId={unreadTestId} /> : null}
        </div>
        {board.description ? (
          <p className="line-clamp-1 text-sm text-muted-foreground">
            {board.description}
          </p>
        ) : null}
        {facts.length > 0 ? (
          <p
            className="flex min-w-0 text-xs text-muted-foreground"
            data-testid="board-row-facts"
          >
            {facts.map((fact, index) => (
              <Fragment key={fact.key}>
                {index > 0 ? (
                  <span
                    aria-hidden
                    className={`px-1.5 ${fact.wideOnly ? "max-sm:hidden" : ""}`}
                  >
                    ·
                  </span>
                ) : null}
                <span
                  className={`truncate ${fact.wideOnly ? "max-sm:hidden" : ""}`}
                >
                  {fact.text}
                </span>
              </Fragment>
            ))}
          </p>
        ) : null}
      </div>
      <div className="relative z-10 shrink-0">
        {board.visibility === "public" ? (
          <JoinBoardButton boardId={board.id} boardName={board.name} quiet />
        ) : (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <Lock aria-hidden className="h-3 w-3" /> Invite only
          </span>
        )}
      </div>
    </li>
  );
}
