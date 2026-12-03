/**
 * The list of every board on this server, the way a list of communities reads elsewhere: search it, show only the ones
 * you joined, join from the row and open a board from anywhere on it. Boards are under the project each belongs to
 * (which opens the project); the rest are under "This server", last. A board's posts are in the Everyone timeline (and
 * Following, for people you follow); this is where you find a board, see how big and how busy it is, and open it. A
 * joined board shows what is unread in it, as the workspace's sidebar does, when the server keeps read state (D101);
 * otherwise no marker at all, never a false "all read".
 *
 * The list is read a bounded stretch of the server's channels at a time (`use-board-list.ts`). When older channels
 * have not been looked through, the page says so and offers "Show more boards"; a failed read further back keeps the
 * boards already listed and offers to try again. Search and Joined work on the boards listed so far, so an empty
 * match over a partial list says so and offers the older boards right under it.
 */

import { Link } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { useMemo, useState } from "react";

import { unreadMarker } from "@/features/channels/lib/read-state";
import { useUnreadRooms } from "@/features/channels/use-unread-rooms";
import { SortPills } from "@/features/social/ui/SortPills";
import { useUserNames } from "@/features/profiles/use-profiles";
import { existingUserPubkey } from "@/shared/lib/identity";
import { Button } from "@/shared/ui/button";
import { MoreInfo } from "@/shared/ui/more-info";
import { QueryError } from "@/shared/ui/query-error";

import { groupBoardsByProject, projectQualifiers } from "../lib/project-boards";
import { useBoardMemberCounts } from "../use-board-member-counts";
import { useBoardFeed } from "../use-board-feed";
import { useMyBoards } from "../use-my-boards";
import { useBoardProjects } from "../use-project-boards";
import { BoardRow } from "./BoardRow";
import { StartBoardForm } from "./StartBoardForm";

const WEEK = 7 * 24 * 3600;

type Show = "all" | "joined";

/** Does `board` match what was typed in the search box? Name and description, any case; nothing typed matches all. */
function matchesSearch(
  board: { name: string; description: string },
  query: string,
): boolean {
  const wanted = query.trim().toLowerCase();
  if (wanted === "") return true;
  return (
    board.name.toLowerCase().includes(wanted) ||
    board.description.toLowerCase().includes(wanted)
  );
}

export function BoardDirectory({
  starting,
  onStart,
  onStartDone,
  onStarted,
}: {
  /** The Start a board form is open (the page bar's button opens it). */
  starting: boolean;
  /** Open the form, from the "No boards yet" line. */
  onStart: () => void;
  /** Close it without starting a board. */
  onStartDone: () => void;
  /** A board was started: go to it. */
  onStarted: (boardId: string) => void;
}) {
  const feed = useBoardFeed();
  const mine = useMyBoards();
  const unread = useUnreadRooms();
  const projects = useBoardProjects();
  const [query, setQuery] = useState("");
  const [show, setShow] = useState<Show>("all");
  const signedIn = existingUserPubkey() !== null;
  // Joined needs to know who you are: a visitor has no such list, and a stale pick never filters to nothing.
  const showing: Show = signedIn ? show : "all";

  // How busy each board is, from the newest posts read: posts this week and the latest one. The newest page of posts
  // is all that is read, so the week is a floor when that page does not reach back a whole week.
  const activity = useMemo(() => {
    const now = Math.floor(Date.now() / 1000);
    const map = new Map<string, { week: number; latest: number }>();
    let oldest = now;
    for (const post of feed.posts) {
      const seen = map.get(post.boardId) ?? { week: 0, latest: 0 };
      if (now - post.createdAt < WEEK) seen.week += 1;
      seen.latest = Math.max(seen.latest, post.lastActivity);
      map.set(post.boardId, seen);
      oldest = Math.min(oldest, post.createdAt);
    }
    return { map, reachesBackAWeek: now - oldest >= WEEK };
  }, [feed.posts]);
  const weekIsLowerBound = feed.hasOlder && !activity.reachesBackAWeek;

  const boards = useMemo(
    () =>
      [...feed.boards.entries()]
        .map(([id, board]) => ({
          id,
          ...board,
          joined: mine.joined.has(id),
          ...(activity.map.get(id) ?? { week: 0, latest: 0 }),
        }))
        .sort(
          (a, b) =>
            Number(b.joined) - Number(a.joined) ||
            b.latest - a.latest ||
            a.name.localeCompare(b.name),
        ),
    [feed.boards, mine.joined, activity],
  );
  const memberCounts = useBoardMemberCounts(
    useMemo(() => boards.map((board) => board.id), [boards]),
  );
  // Search and Joined work on the boards listed so far.
  const shown = useMemo(
    () =>
      boards.filter(
        (board) =>
          matchesSearch(board, query) && (showing === "all" || board.joined),
      ),
    [boards, query, showing],
  );
  // Under each project that names them. The boards are listed as soon as they are known and move under their projects
  // when those are read: the grouping is a way to find a board, not part of the board. If it cannot be read the boards
  // stay listed, and the page says the grouping is missing (below) instead of passing them off as the server's own.
  const groups = useMemo(
    () => groupBoardsByProject(shown, projects.projects),
    [shown, projects.projects],
  );
  // Two projects can share a name; the heading then says who made each.
  const nameOf = useUserNames(
    groups.flatMap((group) => (group.project ? [group.project.author] : [])),
  );
  const qualifiers = useMemo(
    () =>
      projectQualifiers(
        groups.flatMap((group) => (group.project ? [group.project] : [])),
        nameOf,
      ),
    [groups, nameOf],
  );

  const everyBoardKnown = !feed.hasMoreBoards;
  const filtering = query.trim() !== "" || showing === "joined";
  // Joined is only as true as the list of what you joined: when that could not be read, say so, never "none".
  const joinedUnknown = showing === "joined" && mine.failed;
  // ...and while that list is still being read, nothing is joined yet as far as the page knows: never "none" then either.
  const joinedLoading =
    showing === "joined" && mine.isLoading && shown.length === 0;

  return (
    <div data-testid="board-directory">
      {/* One row under the page bar: find a board, or show only yours. */}
      <div
        className="sticky top-12 z-20 flex flex-wrap items-center gap-2 border-b border-border/60 bg-background px-4 py-2"
        data-testid="boards-filter-bar"
      >
        <div className="relative min-w-0 flex-1 basis-48">
          <label className="sr-only" htmlFor="boards-filter">
            Find a board
          </label>
          <Search
            aria-hidden
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          />
          <input
            autoComplete="off"
            className="h-9 w-full rounded-lg border border-transparent bg-foreground/[0.07] pl-9 pr-3 text-sm placeholder:text-muted-foreground focus:border-ring focus:outline-none max-sm:h-11"
            data-testid="boards-filter"
            id="boards-filter"
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Find a board"
            type="search"
            value={query}
          />
        </div>
        {signedIn ? (
          <SortPills<Show>
            legend="Show"
            onChange={setShow}
            options={[
              { key: "all", label: "All" },
              { key: "joined", label: "Joined" },
            ]}
            tall
            testIdPrefix="boards-filter"
            value={showing}
          />
        ) : null}
      </div>

      {starting ? (
        <div className="px-4 py-3">
          <StartBoardForm onCancel={onStartDone} onStarted={onStarted} />
        </div>
      ) : null}

      {feed.error ? (
        <div className="p-4">
          <QueryError
            description="The server did not answer, so the boards can't be listed."
            error={feed.error}
            onRetry={feed.refetch}
            testId="board-directory-error"
            title="Couldn't load the boards"
          />
        </div>
      ) : feed.boardsLoading ? (
        // The boards are listed as soon as they are known; their numbers and activity fill in when they are read.
        <div aria-busy="true" role="status">
          <span className="sr-only">Loading boards…</span>
          <ul aria-hidden className="divide-y divide-border/60">
            {[0, 1, 2, 3, 4].map((row) => (
              <li
                className="flex min-h-16 items-center gap-3 px-4 py-2"
                key={row}
              >
                <span className="h-10 w-10 shrink-0 animate-pulse rounded-lg bg-foreground/10" />
                <span className="flex min-w-0 flex-1 flex-col gap-2">
                  <span className="h-3.5 w-1/3 animate-pulse rounded bg-foreground/10" />
                  <span className="h-3 w-2/3 animate-pulse rounded bg-foreground/10" />
                </span>
                <span className="h-8 w-16 shrink-0 animate-pulse rounded-md bg-foreground/10" />
              </li>
            ))}
          </ul>
        </div>
      ) : boards.length === 0 && everyBoardKnown ? (
        // Only once every channel record has been looked through: part of the list is never "no boards".
        <div
          className="flex flex-col items-center gap-3 px-4 py-10 text-center text-sm text-muted-foreground"
          data-testid="board-directory-empty"
        >
          <p>No boards yet.</p>
          <Button
            data-testid="board-directory-empty-start"
            onClick={onStart}
            size="sm"
          >
            Start a board
          </Button>
        </div>
      ) : (
        <div data-testid="board-directory-list">
          {projects.failed ? (
            <p
              className="px-4 pt-3 text-xs text-destructive"
              data-testid="board-directory-grouping-problem"
              role="alert"
            >
              Couldn't group boards by project.{" "}
              <button
                className="underline"
                onClick={projects.retry}
                type="button"
              >
                Try again
              </button>
            </p>
          ) : null}
          {joinedUnknown ? (
            <p
              className="px-4 py-6 text-center text-sm text-muted-foreground"
              data-testid="boards-joined-unknown"
              role="alert"
            >
              Couldn't check which boards you joined.{" "}
              <button className="underline" onClick={mine.retry} type="button">
                Check again
              </button>
            </p>
          ) : joinedLoading ? (
            <p
              aria-busy="true"
              className="px-4 py-6 text-center text-sm text-muted-foreground"
              data-testid="boards-joined-loading"
              role="status"
            >
              Loading your boards…
            </p>
          ) : shown.length === 0 ? (
            // Nothing listed and nothing asked for: the older-boards block below says so. Otherwise say what was
            // looked for, and never "none" over a list that is only part of the server's.
            boards.length === 0 && !filtering ? null : (
              <div
                className="flex flex-col items-center gap-3 px-4 py-8 text-center text-sm text-muted-foreground"
                data-testid="boards-no-match"
              >
                {query.trim() !== "" ? (
                  <p>{`No board matches "${query.trim()}".`}</p>
                ) : feed.hasMoreBoards && mine.joined.size > 0 ? (
                  <p>None of your boards are listed yet.</p>
                ) : (
                  <p>You haven't joined a board yet.</p>
                )}
                {showing === "joined" && query.trim() === "" ? (
                  <Button
                    onClick={() => setShow("all")}
                    size="sm"
                    variant="outline"
                  >
                    See all boards
                  </Button>
                ) : null}
              </div>
            )
          ) : (
            groups.map((group) => {
              const key = group.project?.key ?? "server";
              const heading = group.project?.name ?? "This server";
              const qualifier = group.project
                ? (qualifiers.get(group.project.key) ?? null)
                : null;
              // Without a project to tell apart from, one group needs no heading.
              const named = groups.length > 1 || group.project !== null;
              return (
                <section
                  aria-label={named ? undefined : "Boards"}
                  aria-labelledby={named ? `board-group-${key}` : undefined}
                  data-testid={`board-directory-group-${key}`}
                  key={key}
                >
                  {named ? (
                    <h2
                      className="min-w-0 truncate border-b border-border/60 bg-foreground/[0.03] px-4 py-1.5 text-xs font-semibold text-muted-foreground"
                      id={`board-group-${key}`}
                    >
                      {group.project ? (
                        <Link
                          className="hover:underline"
                          data-testid="board-directory-project-link"
                          params={{ launchId: group.project.id }}
                          search={{ author: group.project.author }}
                          to="/launchpad/$launchId"
                        >
                          {heading}
                        </Link>
                      ) : (
                        heading
                      )}
                      {qualifier ? (
                        <span
                          className="font-normal"
                          data-testid="board-directory-project-qualifier"
                        >
                          {" "}
                          {qualifier}
                        </span>
                      ) : null}
                    </h2>
                  ) : null}
                  <ul className="divide-y divide-border/60 border-b border-border/60">
                    {group.boards.map((board) => (
                      <BoardRow
                        board={board}
                        joined={board.joined}
                        key={board.id}
                        latest={board.latest}
                        marker={
                          board.joined
                            ? unreadMarker(unread.rows.get(board.id))
                            : null
                        }
                        members={memberCounts?.get(board.id)}
                        nameTestId="board-directory-name"
                        testId={`board-directory-${board.id}`}
                        unreadTestId={`board-directory-${board.id}-unread`}
                        week={board.week}
                        weekIsLowerBound={weekIsLowerBound}
                      />
                    ))}
                  </ul>
                </section>
              );
            })
          )}
        </div>
      )}
      {!feed.error && !feed.boardsLoading && feed.hasMoreBoards ? (
        // The boards are read a bounded stretch of the server's channels at a time; the rest only when asked for.
        <div
          className="flex flex-col items-start gap-2 px-4 py-3"
          data-testid="board-directory-more"
        >
          {feed.moreBoardsError ? (
            <p
              className="text-xs text-destructive"
              data-testid="board-directory-more-problem"
              role="alert"
            >
              {boards.length > 0
                ? "Couldn't load more boards. The ones above are still listed."
                : "Couldn't load more boards."}
            </p>
          ) : boards.length > 0 ? (
            <MoreInfo label="Older boards">
              This server has older boards that may not be listed yet.
            </MoreInfo>
          ) : (
            <p className="text-xs text-muted-foreground">
              No boards found yet. There may be older ones.
            </p>
          )}
          <Button
            aria-busy={feed.loadingMoreBoards || undefined}
            data-testid="board-directory-more-button"
            onClick={feed.loadMoreBoards}
            size="sm"
            variant="outline"
          >
            {feed.loadingMoreBoards
              ? "Loading more boards…"
              : feed.moreBoardsError
                ? "Try again"
                : "Show more boards"}
          </Button>
        </div>
      ) : null}
      {unread.paused ? (
        <p
          className="px-4 py-3 text-xs text-muted-foreground"
          data-testid="board-directory-unread-paused"
          role="status"
        >
          Unread counts may be out of date.{" "}
          <button className="underline" onClick={unread.refresh} type="button">
            Refresh
          </button>
        </p>
      ) : null}
    </div>
  );
}
