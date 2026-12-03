/**
 * The board's list of posts: sorting, the filter for proposals, the composer, and the "show" button that keeps the
 * list still while it is read. Above them, the board's rules; pinned threads come first, and locked ones say so. The
 * Moderation button opens who moderates the board and its public moderation log. On the board's own page the head, the
 * "Create a post" row and the sort pills are laid out like a page of posts; in the workspace and a project's
 * discussion one header row holds the same controls.
 *
 * Proposal posts are not ranked by votes. With "Proposals" chosen the order is fixed (decisions that can still change
 * first, then latest activity) and the sort buttons are hidden, because a vote on a board is not the DAO's vote.
 */

import { VolumeX } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import type { Channel } from "@/features/channels/use-channels";
import { EditChannelDialog } from "@/features/channels/ui/EditChannelDialog";
import type { Profile } from "@/features/profiles/use-profiles";
import { needAccountTo } from "@/features/identity/lib/account-copy";
import { existingUserPubkey } from "@/shared/lib/identity";
import { liveRefusalText, whenText } from "@/shared/lib/refusal-text";
import { SortPills } from "@/features/social/ui/SortPills";
import { Button } from "@/shared/ui/button";
import { Chip } from "@/shared/ui/chip";
import { MoreInfo } from "@/shared/ui/more-info";

import {
  arrange,
  type Board,
  type BoardFilter,
  type BoardPost,
  type BoardSort,
  filterPosts,
  SORT_LABELS,
} from "../lib/board-model";
import {
  type BoardState,
  type LogEntry,
  pinnedFirst,
} from "../lib/board-moderation";
import { type PostStatus, priorityMap } from "../lib/post-status";
import { type BoardRecords, POST_LIMIT } from "../use-board";
import type { BoardActions } from "../use-board-actions";
import type { BoardModerationActions } from "../use-board-moderation";
import type { BoardReports } from "../use-board-reports";
import { BoardHeader } from "./BoardHeader";
import { BoardModerationPanel } from "./BoardModerationPanel";
import { BoardPeople } from "./BoardPeople";
import { BoardRules } from "./BoardRules";
import { CreatePostBar } from "./CreatePostBar";
import { JoinBoardButton } from "./JoinBoardButton";
import { PostComposer } from "./PostComposer";
import { PostRow } from "./PostRow";
import { failureWords } from "@/shared/lib/readable-error";

const SORTS = Object.keys(SORT_LABELS) as BoardSort[];

function needAccount(action: string): boolean {
  if (existingUserPubkey() !== null) return true;
  toast.error(needAccountTo(action));
  return false;
}

/** The board's moderation, as the list shows and offers it. */
export interface BoardListModeration {
  state: BoardState;
  log: LogEntry[];
  me: string | null;
  canModerate: boolean;
  canManage: boolean;
  /** When the reader's mute on this board ends (unix seconds), if they are muted. */
  mutedUntil: number | null;
  actions: BoardModerationActions;
  /** May the reader undo what this person did (lift their mute)? */
  mayUndoBy: (placer: string | undefined) => boolean;
  /** A post's title, when the board has it. */
  titleOf: (post: string) => string | null;
  onOpenPost: (id: string) => void;
  /** People the reader could appoint as moderators. */
  candidates: string[];
  /** Open reports about this board, for a reader who moderates it. */
  reports: BoardReports;
}

function sameOrder(a: readonly string[] | null, b: readonly string[]): boolean {
  return a !== null && a.length === b.length && a.every((id, i) => id === b[i]);
}

export function BoardList({
  channel,
  board,
  records,
  actions,
  me,
  profiles,
  onOpenPost,
  suggestPeopleFrom,
  statuses,
  statusesReady,
  moderation,
  mutedHidden = null,
  nameInBar = false,
  memberCount,
  canEdit = false,
  fixedVisibility = false,
}: {
  channel: Channel;
  /** The reader owns or administers the board, so the server lets them change its name, description and who reads it. */
  canEdit?: boolean;
  /** Who can read it is not offered in the edit (a project's board stays open). */
  fixedVisibility?: boolean;
  /**
   * The board's own page: its bar above holds the name and Join, and the board is laid out as a page of posts (a head with
   * who is on it, a "Create a post" row, the sort pills). Off, it is the workspace's and a project's discussion, with the
   * name, sort and buttons in one header row.
   */
  nameInBar?: boolean;
  /** People on the board, when the server's member list was read; undefined says nothing (never a zero). */
  memberCount?: number;
  moderation: BoardListModeration;
  /** Posts left out because the reader muted their authors, and how to show them anyway. */
  mutedHidden?: { count: number; onShow: () => void } | null;
  board: Board;
  records: BoardRecords;
  actions: BoardActions;
  me: string | null;
  profiles: Record<string, Profile> | undefined;
  onOpenPost: (id: string) => void;
  suggestPeopleFrom: string | null;
  /** Where each proposal post's decision stands, by post id. */
  statuses: ReadonlyMap<string, PostStatus>;
  /** False while the decisions are still being read, so the order is not taken on half the facts. */
  statusesReady: boolean;
}) {
  const [sort, setSort] = useState<BoardSort>("active");
  const [filter, setFilter] = useState<BoardFilter>("all");
  const [composing, setComposing] = useState(false);
  const [showingPeople, setShowingPeople] = useState(false);
  const [showingModeration, setShowingModeration] = useState(false);
  const [editing, setEditing] = useState(false);
  const mutedReason =
    moderation.mutedUntil !== null
      ? `You are muted on this board until ${whenText(moderation.mutedUntil)}.`
      : null;
  const [frozen, setFrozen] = useState<string[] | null>(null);
  const createBar = useRef<HTMLButtonElement | null>(null);

  const proposalsView = filter === "proposals";
  const visible = useMemo(
    () => filterPosts(board.posts, filter),
    [board.posts, filter],
  );
  const priority = useMemo(
    () =>
      proposalsView
        ? priorityMap(
            visible.map((post) => post.id),
            statuses,
          )
        : undefined,
    [proposalsView, visible, statuses],
  );
  const arrangement = useMemo(
    () =>
      arrange({
        posts: visible,
        sort: proposalsView ? "active" : sort,
        frozen,
        me,
        priority,
      }),
    [visible, sort, proposalsView, frozen, me, priority],
  );

  // Take the order once the posts are in (and, for proposals, once their decisions have been read), and again
  // whenever it is asked for (a different sort or filter, or "show"); after that it only changes by the reader's own
  // posts arriving or posts being deleted.
  useEffect(() => {
    if (records.isLoading || (proposalsView && !statusesReady)) return;
    setFrozen((previous) =>
      sameOrder(previous, arrangement.order) ? previous : arrangement.order,
    );
  }, [arrangement.order, records.isLoading, proposalsView, statusesReady]);

  const hasProposals = board.posts.some((post) => post.proposal !== null);

  const pending = arrangement.fresh > 0 || arrangement.reordered;
  const pillText =
    arrangement.fresh > 0
      ? arrangement.fresh === 1
        ? "1 new post"
        : `${arrangement.fresh} new posts`
      : "New activity";

  const vote = (post: BoardPost, direction: "up" | "down") => {
    if (!needAccount("vote")) return;
    actions.vote(post.id, direction, post).catch((error) =>
      toast.error("Couldn't vote", {
        description: failureWords(error).text,
      }),
    );
  };

  return (
    // `relative`: the vote buttons' screen-reader words are positioned, and must stay inside this scroller rather than
    // stretch the page under it. `overscroll-contain`: reaching the end does not scroll the app's nav away.
    <div
      className="relative flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain"
      data-testid="board"
    >
      {nameInBar ? (
        <BoardHeader
          canEdit={canEdit}
          channel={channel}
          memberCount={memberCount}
          moderation={moderation}
          onEdit={() => setEditing(true)}
          onToggleModeration={() => setShowingModeration((v) => !v)}
          onTogglePeople={() => setShowingPeople((v) => !v)}
          showingModeration={showingModeration}
          showingPeople={showingPeople}
        />
      ) : (
        <header className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
          <div className="min-w-0">
            <h2
              className="truncate text-base font-bold"
              data-testid="board-name"
            >
              {channel.name}
            </h2>
            {channel.description ? (
              <p className="truncate text-xs text-muted-foreground">
                {channel.description}
              </p>
            ) : null}
          </div>
          {/* On a phone the actions take their own row, so New post does not wrap onto a line of its own. */}
          <div className="ml-auto flex flex-wrap items-center gap-2 max-sm:w-full max-sm:justify-end">
            {proposalsView ? null : (
              <fieldset className="m-0 flex min-w-0 rounded-md border p-0.5">
                <legend className="sr-only">Sort posts</legend>
                {SORTS.map((key) => (
                  <button
                    aria-pressed={sort === key}
                    className={`rounded px-2.5 py-1 text-xs font-medium ${
                      sort === key
                        ? "bg-secondary text-foreground"
                        : "text-muted-foreground hover:bg-secondary/60"
                    }`}
                    data-testid={`board-sort-${key}`}
                    key={key}
                    onClick={() => {
                      setSort(key);
                      setFrozen(null);
                    }}
                    type="button"
                  >
                    {SORT_LABELS[key]}
                  </button>
                ))}
              </fieldset>
            )}
            {hasProposals ? (
              <fieldset className="m-0 flex min-w-0 rounded-md border p-0.5">
                <legend className="sr-only">Show</legend>
                {(["all", "proposals"] as const).map((key) => (
                  <button
                    aria-pressed={filter === key}
                    className={`rounded px-2.5 py-1 text-xs font-medium ${
                      filter === key
                        ? "bg-secondary text-foreground"
                        : "text-muted-foreground hover:bg-secondary/60"
                    }`}
                    data-testid={`board-filter-${key}`}
                    key={key}
                    onClick={() => {
                      setFilter(key);
                      setFrozen(null);
                    }}
                    type="button"
                  >
                    {key === "all" ? "All" : "Proposals"}
                  </button>
                ))}
              </fieldset>
            ) : null}
            {channel.visibility === "private" ? (
              <Button
                aria-expanded={showingPeople}
                data-testid="board-people-toggle"
                onClick={() => setShowingPeople((v) => !v)}
                size="sm"
                variant="outline"
              >
                People
              </Button>
            ) : null}
            {canEdit ? (
              <Button
                aria-haspopup="dialog"
                data-testid="board-edit"
                onClick={() => setEditing(true)}
                size="sm"
                variant="outline"
              >
                Edit board
              </Button>
            ) : null}
            {/* For a moderator it is a tool; for anyone else only who moderates and what they did, so it reads as a link. */}
            <Button
              aria-expanded={showingModeration}
              data-testid="board-moderation-toggle"
              onClick={() => setShowingModeration((v) => !v)}
              size="sm"
              variant={moderation.canModerate ? "outline" : "link"}
            >
              {moderation.canModerate ? "Moderation" : "Moderators and log"}
              {moderation.canModerate && moderation.reports.rows.length > 0 ? (
                <span
                  className="ml-1.5 rounded-full bg-destructive px-1.5 text-2xs font-semibold text-destructive-foreground"
                  data-testid="board-report-count"
                >
                  {moderation.reports.rows.length}
                  <span className="sr-only">
                    {moderation.reports.rows.length === 1
                      ? " open report"
                      : " open reports"}
                  </span>
                </span>
              ) : null}
            </Button>
            {channel.visibility === "public" ? (
              <JoinBoardButton
                boardId={channel.id}
                boardName={channel.name}
                moderator={
                  moderation.me !== null &&
                  (moderation.state.moderators.get(moderation.me) ?? 0) >
                    Date.now() / 1000
                }
              />
            ) : null}
            <Button
              aria-describedby={
                mutedReason !== null ? "board-muted-note" : undefined
              }
              data-testid="board-new-post"
              disabled={mutedReason !== null}
              onClick={() => {
                if (needAccount("post")) setComposing(true);
              }}
              size="sm"
              title={mutedReason ?? undefined}
            >
              New post
            </Button>
          </div>
        </header>
      )}

      {editing ? (
        <EditChannelDialog
          channel={channel}
          fixedVisibility={fixedVisibility}
          onOpenChange={setEditing}
          open
        />
      ) : null}

      {showingPeople && channel.visibility === "private" ? (
        <BoardPeople
          boardId={channel.id}
          suggestFromChannelId={suggestPeopleFrom}
        />
      ) : null}

      {showingModeration ? (
        <BoardModerationPanel
          actions={moderation.actions}
          canManage={moderation.canManage}
          canModerate={moderation.canModerate}
          candidates={moderation.candidates}
          log={moderation.log}
          mayUndoBy={moderation.mayUndoBy}
          me={moderation.me}
          onOpenPost={moderation.onOpenPost}
          reports={moderation.reports}
          state={moderation.state}
          titleOf={moderation.titleOf}
        />
      ) : null}

      {records.liveStatus && records.liveStatus !== "open" ? (
        <p
          className="px-4 pt-2 text-xs text-amber-700 dark:text-amber-300"
          data-testid="board-live-status"
          role="status"
        >
          {records.liveStatus === "refused"
            ? liveRefusalText(records.liveRefusal)
            : records.liveStatus === "connecting"
              ? "Connecting for live updates…"
              : "Live updates paused. Reconnecting…"}
        </p>
      ) : null}

      <div className="flex flex-col gap-3 p-4">
        <BoardRules
          canEdit={moderation.canManage}
          onSave={moderation.actions.setRules}
          rules={moderation.state.rules}
        />
        {moderation.mutedUntil !== null ? (
          <div className="flex flex-wrap items-center gap-2">
            <Chip
              data-testid="board-muted-note"
              icon={VolumeX}
              id="board-muted-note"
              role="status"
              tone="warning"
            >
              Muted until{" "}
              {new Date(moderation.mutedUntil * 1000).toLocaleString()}
            </Chip>
            <MoreInfo label="What muted means">
              You can still read it, and post everywhere else.
            </MoreInfo>
          </div>
        ) : null}
        {nameInBar ? (
          <CreatePostBar
            me={me}
            mutedReason={mutedReason}
            onCreate={() => {
              if (needAccount("post")) setComposing(true);
            }}
            open={composing}
            ref={createBar}
          />
        ) : null}
        {composing ? (
          <PostComposer
            onCancel={() => {
              setComposing(false);
              // The composer is gone with the focus that was in it: back to the row that opened it.
              createBar.current?.focus();
            }}
            onSubmit={async (title, body) => {
              await actions.createPost({ title, body });
              setComposing(false);
            }}
          />
        ) : null}

        {nameInBar ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            {proposalsView ? (
              <span />
            ) : (
              <SortPills<BoardSort>
                legend="Sort posts"
                onChange={(key) => {
                  setSort(key);
                  setFrozen(null);
                }}
                options={SORTS.map((key) => ({
                  key,
                  label: SORT_LABELS[key],
                }))}
                tall
                testIdPrefix="board-sort"
                value={sort}
              />
            )}
            {hasProposals ? (
              <SortPills<BoardFilter>
                legend="Show"
                onChange={(key) => {
                  setFilter(key);
                  setFrozen(null);
                }}
                options={[
                  { key: "all", label: "All" },
                  { key: "proposals", label: "Proposals" },
                ]}
                tall
                testIdPrefix="board-filter"
                value={filter}
              />
            ) : null}
          </div>
        ) : null}

        <div
          aria-live="polite"
          className="sticky top-2 z-10 self-center"
          role="status"
        >
          {pending ? (
            <button
              className="rounded-full border bg-card px-4 py-1.5 text-xs font-medium shadow-sm"
              data-testid="board-show-new"
              onClick={() => setFrozen(null)}
              type="button"
            >
              {pillText}. Show
            </button>
          ) : null}
        </div>

        {records.isLoading ? (
          <p className="text-sm text-muted-foreground" role="status">
            Loading posts…
          </p>
        ) : arrangement.rows.length === 0 && arrangement.fresh === 0 ? (
          <p
            className="px-4 py-8 text-center text-sm text-muted-foreground"
            data-testid="board-empty"
          >
            {filter === "proposals"
              ? "No decisions are being discussed yet."
              : mutedHidden
                ? "Nothing here but posts from people you muted."
                : "No posts yet."}
          </p>
        ) : (
          <ul
            className="-mx-4 divide-y divide-border/60 border-y border-border/60"
            data-testid="board-posts"
          >
            {pinnedFirst(arrangement.rows, moderation.state.pinned).map(
              (post) => (
                <PostRow
                  key={post.id}
                  voteDisabledReason={mutedReason}
                  locked={moderation.state.locked.has(post.id)}
                  pinned={moderation.state.pinned.includes(post.id)}
                  onOpen={() => onOpenPost(post.id)}
                  onVote={(direction) => vote(post, direction)}
                  post={post}
                  profile={profiles?.[post.author]}
                  status={statuses.get(post.id)}
                />
              ),
            )}
          </ul>
        )}
        {mutedHidden ? (
          <p
            className="text-xs text-muted-foreground"
            data-testid="board-muted-hidden"
          >
            {mutedHidden.count === 1
              ? "1 post from someone you muted is not shown."
              : `${mutedHidden.count} posts from people you muted are not shown.`}{" "}
            <button
              className="underline"
              onClick={() => {
                mutedHidden.onShow();
                // The reader asked for them: put them in place now, not behind "new posts".
                setFrozen(null);
              }}
              type="button"
            >
              Show
            </button>
          </p>
        ) : null}
        {records.truncated ? (
          <p className="text-xs text-muted-foreground">
            Showing the newest {POST_LIMIT} posts.
          </p>
        ) : null}
      </div>
    </div>
  );
}
