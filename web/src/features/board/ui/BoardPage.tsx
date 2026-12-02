/**
 * One board on its own page, in the social column beside Home: the same board the community's workspace shows, so a
 * post can be found, linked to and answered without going into the workspace. The open post is in the address
 * (`?post=`) so it can be shared. Reading it here reads it everywhere: once it has been on screen a moment, the
 * server is told, as the workspace does for the board it shows (D101).
 */

import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { lazy } from "react";

import { useChannels } from "@/features/channels/use-channels";
import { useReadWhileOnScreen } from "@/features/channels/use-read-while-on-screen";
import { useUnreadRooms } from "@/features/channels/use-unread-rooms";
import { PageBar, SocialShell } from "@/features/social/ui/SocialShell";
import { QueryError } from "@/shared/ui/query-error";

import { BoardView } from "./BoardView";
import { JoinBoardButton } from "./JoinBoardButton";

/** The shape of a board while it is read: its head and a few rows, so the page does not jump when they arrive. */
function BoardSkeleton() {
  return (
    <div aria-busy="true" role="status">
      <span className="sr-only">Loading the board…</span>
      <div aria-hidden>
        <div className="flex gap-3 border-b px-4 py-3">
          <span className="h-12 w-12 shrink-0 animate-pulse rounded-lg bg-foreground/10" />
          <span className="flex flex-1 flex-col gap-2 pt-1">
            <span className="h-3.5 w-2/3 animate-pulse rounded bg-foreground/10" />
            <span className="h-3 w-1/4 animate-pulse rounded bg-foreground/10" />
          </span>
        </div>
        <ul className="divide-y divide-border/60">
          {[0, 1, 2].map((row) => (
            <li className="flex gap-3 px-4 py-3" key={row}>
              <span className="h-20 w-9 shrink-0 animate-pulse rounded-full bg-foreground/10" />
              <span className="flex flex-1 flex-col gap-2 pt-1">
                <span className="h-3 w-1/3 animate-pulse rounded bg-foreground/10" />
                <span className="h-4 w-3/4 animate-pulse rounded bg-foreground/10" />
                <span className="h-3 w-1/2 animate-pulse rounded bg-foreground/10" />
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

// A thread about a DAO decision reads the chain; only then is that code needed.
const ProposalExtras = lazy(() =>
  import("@/features/launchpad/ui/ProposalExtras").then((m) => ({
    default: m.ProposalExtras,
  })),
);
const ProposalStates = lazy(() =>
  import("@/features/launchpad/ui/ProposalStates").then((m) => ({
    default: m.ProposalStates,
  })),
);

export function BoardPage({
  boardId,
  postId,
}: {
  boardId: string;
  postId: string | undefined;
}) {
  const navigate = useNavigate();
  const channels = useChannels();
  const board = channels.channels.find(
    (channel) => channel.id === boardId && channel.type === "forum",
  );
  const unread = useUnreadRooms();
  const onScreen = board ? board.id : null;
  useReadWhileOnScreen(
    unread.markRead,
    onScreen,
    onScreen === null ? null : (unread.rows.get(onScreen)?.latest ?? null),
  );

  // One back control: from a thread it goes to the board's posts, from the board to all boards.
  const back = postId ? (
    <Link
      aria-label="Back to all posts"
      className="-ml-3 rounded-full p-3 hover:bg-black/5 dark:hover:bg-white/10"
      data-testid="board-back"
      params={{ boardId }}
      search={{}}
      to="/b/$boardId"
    >
      <ArrowLeft aria-hidden className="h-5 w-5" />
    </Link>
  ) : (
    <Link
      aria-label="Back to all boards"
      className="-ml-3 rounded-full p-3 hover:bg-black/5 dark:hover:bg-white/10"
      to="/boards"
    >
      <ArrowLeft aria-hidden className="h-5 w-5" />
    </Link>
  );

  return (
    <SocialShell>
      <PageBar
        actions={
          // Always reachable at the top, not only in the head that scrolls away. Only an open board can be joined.
          board && board.visibility === "public" ? (
            <JoinBoardButton boardId={board.id} boardName={board.name} quiet />
          ) : null
        }
        back={back}
        title={board?.name ?? "Board"}
      />
      {channels.error ? (
        <div className="p-4">
          <QueryError
            description="The server did not answer, so this board can't be found."
            error={channels.error}
            onRetry={() => void channels.refetch()}
            testId="board-page-error"
            title="Couldn't load this board"
          />
        </div>
      ) : channels.isLoading ? (
        <BoardSkeleton />
      ) : !board ? (
        <div className="flex flex-col items-start gap-3 p-6 text-sm">
          <p data-testid="board-page-missing">
            This board isn't here. It may be private, or it may have been
            removed.
          </p>
          <Link
            className="text-primary-ink underline-offset-4 hover:underline"
            data-testid="board-page-all-boards"
            to="/boards"
          >
            See all boards
          </Link>
        </div>
      ) : (
        <BoardView
          channel={board}
          inPage
          key={board.id}
          onOpenPost={(id) =>
            void navigate({
              to: "/b/$boardId",
              params: { boardId },
              search: id ? { post: id } : {},
            })
          }
          postId={postId}
          proposalExtras={ProposalExtras}
          proposalStates={ProposalStates}
        />
      )}
    </SocialShell>
  );
}
