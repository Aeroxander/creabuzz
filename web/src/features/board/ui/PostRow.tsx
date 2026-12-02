import { Link } from "@tanstack/react-router";
import {
  ExternalLink,
  Lock,
  MessageSquare,
  Pin,
  ScrollText,
} from "lucide-react";

import {
  type Profile,
  resolveUserName,
} from "@/features/profiles/use-profiles";
import { rewriteRelayUrl } from "@/shared/lib/mediaUrl";
import { shortRelativeTime } from "@/shared/lib/relative-time";
import { ServerImage } from "@/shared/ui/ServerImage";
import { UserAvatar } from "@/shared/ui/UserAvatar";

import { postMedia, previewText } from "../lib/board-feed";
import type { BoardPost } from "../lib/board-model";
import type { PostStatus } from "../lib/post-status";
import { TONE_CLASS } from "./status-tone";
import { VoteButtons } from "./VoteButtons";

/**
 * One post in a list, laid out like a post on a forum: the score in a column at the left, then who and when (and, when
 * the list mixes boards, which board), the title, the first lines of the text, how many replies, and a small picture at
 * the right when the post has one. A post with a link names the site it goes to. Rows are divided by hairlines, and the
 * whole row opens the post: the title is the one stop that does it, stretched over the row, and the links and votes in
 * it sit above that.
 *
 * A post about a DAO decision has no vote arrows. It is not ranked by votes (a vote here is not the DAO's vote and
 * would read as support), so where the arrows would be it says what it is, and where the decision stands when known.
 */
export function PostRow({
  post,
  profile,
  status,
  board,
  pinned = false,
  locked = false,
  voteDisabledReason = null,
  onOpen,
  onVote,
}: {
  /** Why the reader cannot vote here (muted on this board). */
  voteDisabledReason?: string | null;
  post: BoardPost;
  /** Pinned to the top of its board by a moderator. */
  pinned?: boolean;
  /** Locked by a moderator: no new replies. */
  locked?: boolean;
  profile: Profile | undefined;
  /** Where the decision this post is about stands, when it could be read and checked. */
  status?: PostStatus;
  /** The board the post is on, shown when the list mixes boards. */
  board?: { id: string; name: string };
  onOpen: () => void;
  onVote: (direction: "up" | "down") => void;
}) {
  const name = resolveUserName(profile, post.author);
  const preview = post.body ? previewText(post.body) : "";
  const media = postMedia(post.body);
  return (
    <li
      className="relative flex gap-2 px-4 py-3 transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
      data-testid={`board-post-${post.id}`}
    >
      {post.proposal ? (
        <div
          aria-hidden
          className="grid w-9 shrink-0 place-items-start pt-1 text-muted-foreground"
        >
          <ScrollText className="h-5 w-5" />
        </div>
      ) : (
        <VoteButtons
          disabledReason={voteDisabledReason}
          myVote={post.myVote}
          onVote={onVote}
          score={post.score}
          subject={`post "${post.title}"`}
        />
      )}
      <div className="flex min-w-0 flex-1 gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
            <Link
              aria-hidden
              className="relative z-10 shrink-0"
              params={{ pubkey: post.author }}
              tabIndex={-1}
              to="/u/$pubkey"
            >
              <UserAvatar
                avatarUrl={profile?.picture ?? null}
                displayName={name}
                size="sm"
              />
            </Link>
            <Link
              className="relative z-10 min-w-0 max-w-full truncate font-semibold text-foreground hover:underline"
              data-testid="board-post-author"
              params={{ pubkey: post.author }}
              to="/u/$pubkey"
            >
              {name}
            </Link>
            {board ? (
              <>
                <span aria-hidden>·</span>
                <Link
                  className="relative z-10 font-medium text-foreground/80 hover:underline"
                  data-testid="board-post-board"
                  params={{ boardId: board.id }}
                  to="/b/$boardId"
                >
                  {board.name}
                </Link>
              </>
            ) : null}
            <span aria-hidden>·</span>
            <span>{shortRelativeTime(post.createdAt)}</span>
            {pinned ? (
              <span
                className="inline-flex items-center gap-0.5 font-medium text-foreground/80"
                data-testid="board-post-pinned"
              >
                <Pin aria-hidden className="h-3 w-3" /> Pinned
              </span>
            ) : null}
            {locked ? (
              <span
                className="inline-flex items-center gap-0.5"
                data-testid="board-post-locked"
              >
                <Lock aria-hidden className="h-3 w-3" /> Locked
              </span>
            ) : null}
          </div>
          <button
            className="mt-1 block max-w-full text-left text-base font-semibold leading-snug hover:underline focus-visible:outline-hidden after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
            data-testid="board-post-title"
            onClick={onOpen}
            type="button"
          >
            {post.title}
          </button>
          {preview ? (
            <p
              className="mt-0.5 line-clamp-2 text-sm text-muted-foreground"
              data-testid="board-post-preview"
            >
              {preview}
            </p>
          ) : null}
          {media.link ? (
            <a
              className="relative z-10 mt-1 inline-flex max-w-full items-center gap-1 text-xs text-primary-ink hover:underline"
              data-testid="board-post-link"
              href={media.link.url}
              rel="noopener noreferrer"
              target="_blank"
            >
              <span className="truncate">{media.link.host}</span>
              <ExternalLink aria-hidden className="h-3 w-3 shrink-0" />
            </a>
          ) : null}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <MessageSquare aria-hidden className="h-3.5 w-3.5" />
              {post.commentCount === 1
                ? "1 reply"
                : `${post.commentCount} replies`}
            </span>
            {post.proposal ? (
              <>
                <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-2xs font-medium text-primary-ink">
                  Proposal
                </span>
                {status ? (
                  <span
                    className={`rounded-full px-2 py-0.5 text-2xs font-medium ${TONE_CLASS[status.tone]}`}
                    data-testid="board-post-status"
                  >
                    {status.label}
                  </span>
                ) : null}
              </>
            ) : null}
          </div>
        </div>
        {media.image ? (
          <ServerImage
            alt=""
            className="h-16 w-16 shrink-0 rounded-lg border object-cover"
            data-testid="board-post-thumbnail"
            loading="lazy"
            referrerPolicy="no-referrer"
            src={rewriteRelayUrl(media.image)}
            unavailable="icon"
          />
        ) : null}
      </div>
    </li>
  );
}
