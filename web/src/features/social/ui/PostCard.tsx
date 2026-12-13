import { Link, useNavigate } from "@tanstack/react-router";
import {
  Archive,
  Ban,
  Bookmark,
  Bot,
  Flag,
  Megaphone,
  MessageCircle,
  Quote,
  Repeat2,
  Rocket,
  Share,
  ShieldX,
  Trash2,
} from "lucide-react";
import { useMemo, useState, type ReactNode, type Ref } from "react";
import { toast } from "sonner";

import type { ProfileMetadata } from "@/features/profiles/lib/index-profiles";
import { ReasonDialog } from "@/features/board/ui/ReasonDialog";
import { useBanAuthor } from "@/features/communities/ui/BanAuthor";
import { buildDeleteContent } from "@/features/moderation/lib/moderationEvents";
import { ReportDialog } from "@/features/moderation/ui/ReportDialog";
import { cn } from "@/shared/lib/cn";
import { existingUserPubkey } from "@/shared/lib/identity";
import { publishAsUser } from "@/shared/lib/publish-as-user";
import { failureWords } from "@/shared/lib/readable-error";
import { relativeTime, shortRelativeTime } from "@/shared/lib/relative-time";
import { UserAvatar } from "@/shared/ui/UserAvatar";

import { parseLaunchCoordinate, parseNote } from "../../feed/lib/feed-events";
import type { Engagement } from "../lib/engagement";
import { avatarName, bylineHandle, bylineName } from "../lib/person-name";
import { buildRepost, buildUndo } from "../lib/post-events";
import type { Row } from "../lib/timeline";
import { useBookmark } from "../use-bookmarks";
import { useSocialPublish } from "../use-social-actions";
import { PostContent } from "./PostContent";
import { PostMoneyChip } from "./PostMoneyChip";
import { PostVotes } from "./PostVotes";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { MoreInfo } from "@/shared/ui/more-info";
import { QuoteDialog } from "./QuoteDialog";
import { videoOf } from "@creaton/core/social/post-video.ts";
import { keepVideoUrl } from "@/features/video/lib/video-url";
import { KEEP_ACTION_LABEL } from "@/features/storage/lib/keep-copy";
import { keepOffered } from "@/features/storage/lib/keep-view";
import { storageNetwork } from "@/features/storage/lib/storage-network";
import { KeepStoredButton } from "@/features/storage/ui/KeepStoredButton";

function compact(n: number): string {
  return n === 0
    ? ""
    : new Intl.NumberFormat("en-US", { notation: "compact" }).format(n);
}

type Tone = "reply" | "repost" | "bookmark" | "share" | "delete" | "report";

const HOVER: Record<Tone, string> = {
  reply: "hover:text-primary-ink [&:hover>span:first-child]:bg-primary/10",
  repost: "hover:text-emerald-600 [&:hover>span:first-child]:bg-emerald-500/10",
  bookmark: "hover:text-primary-ink [&:hover>span:first-child]:bg-primary/10",
  share: "hover:text-primary-ink [&:hover>span:first-child]:bg-primary/10",
  delete: "hover:text-red-600 [&:hover>span:first-child]:bg-red-500/10",
  report: "hover:text-red-600 [&:hover>span:first-child]:bg-red-500/10",
};

const ACTIVE: Record<Tone, string> = {
  reply: "",
  repost: "text-emerald-600",
  bookmark: "text-primary-ink",
  share: "",
  delete: "",
  report: "",
};

function ActionButton({
  label,
  count,
  tone,
  active = false,
  disabled = false,
  onClick,
  testId,
  ref,
  children,
}: {
  ref?: Ref<HTMLButtonElement>;
  label: string;
  count?: number;
  tone: Tone;
  active?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  testId: string;
  children: ReactNode;
}) {
  return (
    <button
      aria-label={label}
      aria-pressed={
        tone === "bookmark" || tone === "repost" ? active : undefined
      }
      className={cn(
        "group relative z-10 flex items-center gap-0.5 text-xs text-muted-foreground transition-colors disabled:cursor-default",
        HOVER[tone],
        active && ACTIVE[tone],
      )}
      data-testid={testId}
      disabled={disabled}
      onClick={onClick}
      ref={ref}
      type="button"
    >
      <span className="-m-2 flex h-9 w-9 items-center justify-center rounded-full transition-colors [&_svg]:h-[1.125rem] [&_svg]:w-[1.125rem]">
        {children}
      </span>
      {/* Only a button that counts keeps room for its number: the others stay narrow, so a phone's row fits. */}
      {count === undefined ? null : (
        <span className="min-w-4 tabular-nums">
          {count ? compact(count) : ""}
        </span>
      )}
    </button>
  );
}

/**
 * One post in a timeline: avatar column, author line, text and media, and the
 * action bar — reply, repost (or quote), up and down votes, bookmark, share. The whole card
 * opens the post through the timestamp's stretched link.
 */
export function PostCard({
  row,
  author,
  reposter,
  engagement,
  bookmarked,
  launchName,
  launchUpdate = false,
  onReply,
}: {
  row: Row;
  author?: ProfileMetadata;
  reposter?: ProfileMetadata;
  engagement: Engagement;
  bookmarked: boolean;
  launchName: (coord: string) => string | null;
  /** The team's official update for a launch (verified by the caller). */
  launchUpdate?: boolean;
  /** In a thread: Reply opens a box under this post instead of going to its page. */
  onReply?: () => void;
}) {
  const note = row.event;
  const me = existingUserPubkey();
  const navigate = useNavigate();
  const publish = useSocialPublish();
  const bookmark = useBookmark(note.id, bookmarked);
  const [menuOpen, setMenuOpen] = useState(false);
  const [quoting, setQuoting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [moderating, setModerating] = useState(false);
  const [deleted, setDeleted] = useState(false);

  const name = bylineName(author);
  const ban = useBanAuthor(note.pubkey, name);
  const handle = bylineHandle(author);
  const isReposted = engagement.viewerRepostId !== null;
  const parsed = parseNote(note);
  const launches = parsed?.launches ?? [];

  // Each action says what didn't happen; a refusal with plain words (a ban, the request limit) says those instead.
  const fail = (fallback: string) => (error: unknown) =>
    toast.error(failureWords(error, fallback).text);

  const repost = () => {
    setMenuOpen(false);
    publish.mutate(
      engagement.viewerRepostId
        ? buildUndo(engagement.viewerRepostId, 6)
        : buildRepost(note),
      {
        onError: fail(
          engagement.viewerRepostId
            ? "The server did not undo your repost. Try again."
            : "The server did not repost this. Try again.",
        ),
      },
    );
  };

  const share = () => {
    const url = `${window.location.origin}/social/post/${note.id}`;
    navigator.clipboard
      .writeText(url)
      .then(() => toast.success("Link copied"))
      .catch(() => toast.error("Couldn't copy the link"));
  };

  const isMine = me !== null && note.pubkey === me;
  // The author may keep their post's stored video kept by the storage network, where this build names one.
  const keepVideo = useMemo(
    () =>
      isMine
        ? keepOffered(
            storageNetwork(),
            videoOf({ tags: note.tags }, keepVideoUrl),
          )
        : null,
    [isMine, note.tags],
  );
  const remove = () => {
    setConfirmDelete(false);
    // Hidden at once; put back if the relay refuses.
    setDeleted(true);
    publish.mutate(buildUndo(note.id, note.kind), {
      onSuccess: () => toast.success("Post deleted"),
      onError: (error) => {
        setDeleted(false);
        fail("The server did not delete your post. It is back. Try again.")(
          error,
        );
      },
    });
  };

  // A community owner or admin takes someone else's post off Home (the same
  // people, by the same rank rule, who are offered Ban). The server decides
  // again, closes the reports about it and tells the author.
  const moderatorRemove = async (reason: string) => {
    try {
      await publishAsUser(
        buildDeleteContent({ channelId: null, eventId: note.id, reason }),
        "The server did not remove the post. Try again.",
      );
    } catch (error) {
      throw Object.assign(
        new Error(
          failureWords(error, "The server did not remove the post. Try again.")
            .text,
        ),
        { cause: error },
      );
    }
    setDeleted(true);
    toast.success(`Post removed. ${name} is told.`);
  };

  if (deleted) return null;

  return (
    <article
      aria-label={`Post by ${name}`}
      className={cn(
        "relative border-b border-foreground/10 px-4 pb-1 pt-3 transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.03]",
        launchUpdate && "border-l-[3px] border-l-primary bg-primary/[0.06]",
      )}
      data-launch-update={launchUpdate ? "true" : undefined}
      data-testid="social-post"
    >
      {launchUpdate ? (
        <p
          className="mb-1 flex items-center gap-1.5 pl-12 text-xs font-bold text-primary-ink"
          data-testid="social-launch-update"
        >
          <Megaphone aria-hidden className="h-3.5 w-3.5" /> Team update
        </p>
      ) : null}
      {row.repostedBy ? (
        <p
          className="mb-1 flex items-center gap-2 pl-12 text-xs font-semibold text-muted-foreground"
          data-testid="social-reposted-by"
        >
          <Repeat2 aria-hidden className="h-4 w-4" />
          <Link
            className="relative z-10 truncate hover:underline"
            params={{ pubkey: row.repostedBy.pubkey }}
            to="/u/$pubkey"
          >
            {row.repostedBy.pubkey === me ? "You" : bylineName(reposter)}{" "}
            reposted
          </Link>
        </p>
      ) : null}
      <div className="flex gap-3">
        <Link
          aria-label={`${name}'s profile`}
          className="relative z-10 h-fit shrink-0"
          params={{ pubkey: note.pubkey }}
          to="/u/$pubkey"
        >
          <UserAvatar
            avatarUrl={author?.picture ?? null}
            className="h-11 w-11"
            displayName={avatarName(author)}
          />
        </Link>
        <div className="min-w-0 flex-1">
          <p className="flex items-baseline gap-1 text-sm">
            <Link
              className="relative z-10 truncate font-bold text-foreground hover:underline"
              params={{ pubkey: note.pubkey }}
              to="/u/$pubkey"
            >
              {name}
            </Link>
            {parsed?.byAgent ? (
              <span
                className="inline-flex shrink-0 items-center gap-1 self-center rounded-full bg-primary/15 px-1.5 text-2xs font-medium text-primary-ink"
                title="Posted by an agent on its owner's behalf"
              >
                <Bot aria-hidden className="h-3 w-3" /> Agent
              </span>
            ) : null}
            {handle ? (
              <span className="truncate text-muted-foreground">{handle}</span>
            ) : null}
            <span className="text-muted-foreground">·</span>
            <Link
              aria-label={`Open post from ${relativeTime(note.created_at)}`}
              className="shrink-0 text-muted-foreground after:absolute after:inset-0 hover:underline"
              params={{ id: note.id }}
              title={new Date(note.created_at * 1000).toLocaleString()}
              to="/social/post/$id"
            >
              {shortRelativeTime(note.created_at)}
            </Link>
          </p>
          <div className="mt-0.5">
            <PostContent
              author={note.pubkey}
              tags={note.tags}
              text={note.content}
            />
          </div>
          {launches.length > 0 ? (
            <div className="mt-2 flex flex-wrap gap-2">
              {launches.map((coord) => {
                const ref = parseLaunchCoordinate(coord);
                if (!ref) return null;
                return (
                  <Link
                    className="relative z-10 inline-flex items-center gap-1.5 rounded-lg border border-violet-500/30 bg-violet-500/5 px-2 py-1 text-xs font-medium text-violet-800 hover:bg-violet-500/10 dark:text-violet-200"
                    key={coord}
                    params={{ launchId: ref.id }}
                    search={{ author: ref.pubkey, action: undefined }}
                    to="/launchpad/$launchId"
                  >
                    <Rocket aria-hidden className="h-3.5 w-3.5" />
                    {launchName(coord) ?? ref.id}
                  </Link>
                );
              })}
            </div>
          ) : null}
          <div className="mt-2 flex flex-wrap gap-2 empty:hidden">
            <PostMoneyChip post={note.id} />
          </div>
          <div className="mt-1 flex max-w-md items-center justify-between">
            <ActionButton
              count={engagement.replies}
              label="Reply"
              onClick={
                onReply ??
                (() =>
                  void navigate({
                    to: "/social/post/$id",
                    params: { id: note.id },
                  }))
              }
              testId="social-reply"
              tone="reply"
            >
              <MessageCircle aria-hidden />
            </ActionButton>
            <div className="relative">
              <ActionButton
                active={isReposted}
                count={engagement.reposts + engagement.quotes}
                disabled={!me}
                label={isReposted ? "Reposted" : "Repost"}
                onClick={() => setMenuOpen((open) => !open)}
                testId="social-repost"
                tone="repost"
              >
                <Repeat2 aria-hidden />
              </ActionButton>
              {menuOpen ? (
                <>
                  <button
                    aria-label="Close menu"
                    className="fixed inset-0 z-20 cursor-default"
                    onClick={() => setMenuOpen(false)}
                    type="button"
                  />
                  <div
                    className="absolute bottom-full left-0 z-30 mb-1 w-44 overflow-hidden rounded-xl border border-black/10 bg-white py-1 shadow-lg dark:border-white/15 dark:bg-neutral-900"
                    role="menu"
                  >
                    <button
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-semibold text-foreground hover:bg-black/5 dark:hover:bg-white/10"
                      data-testid="social-repost-confirm"
                      onClick={repost}
                      role="menuitem"
                      type="button"
                    >
                      <Repeat2 aria-hidden className="h-4 w-4" />
                      {isReposted ? "Undo repost" : "Repost"}
                    </button>
                    <button
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-semibold text-foreground hover:bg-black/5 dark:hover:bg-white/10"
                      data-testid="social-quote"
                      onClick={() => {
                        setMenuOpen(false);
                        setQuoting(true);
                      }}
                      role="menuitem"
                      type="button"
                    >
                      <Quote aria-hidden className="h-4 w-4" />
                      Quote
                    </button>
                  </div>
                </>
              ) : null}
            </div>
            <PostVotes
              engagement={engagement}
              label={`post by ${name}`}
              target={note}
            />
            <ActionButton
              active={bookmark.saved}
              label="Bookmark"
              onClick={bookmark.toggle}
              testId="social-bookmark"
              tone="bookmark"
            >
              <Bookmark
                aria-hidden
                className={cn(bookmark.saved && "fill-current")}
              />
            </ActionButton>
            <ActionButton
              label="Copy link"
              onClick={share}
              testId="social-share"
              tone="share"
            >
              <Share aria-hidden />
            </ActionButton>
            {!isMine && me !== null ? (
              <ActionButton
                label="Report post"
                onClick={() => setReporting(true)}
                testId="social-report"
                tone="report"
              >
                <Flag aria-hidden />
              </ActionButton>
            ) : null}
            {!isMine && me !== null && ban.allowed ? (
              <ActionButton
                label="Remove post"
                onClick={() => setModerating(true)}
                testId="social-moderator-remove"
                tone="delete"
              >
                <ShieldX aria-hidden />
              </ActionButton>
            ) : null}
            {!isMine && me !== null && ban.allowed ? (
              <ActionButton
                label={`Ban ${name}`}
                onClick={ban.start}
                testId="social-ban"
                tone="report"
              >
                <Ban aria-hidden />
              </ActionButton>
            ) : null}
            {keepVideo ? (
              <KeepStoredButton video={keepVideo}>
                {(open, ref) => (
                  <ActionButton
                    label={KEEP_ACTION_LABEL}
                    onClick={open}
                    ref={ref}
                    testId="social-keep-stored"
                    tone="share"
                  >
                    <Archive aria-hidden />
                  </ActionButton>
                )}
              </KeepStoredButton>
            ) : null}
            {isMine ? (
              <ActionButton
                label="Delete post"
                onClick={() => setConfirmDelete(true)}
                testId="social-delete"
                tone="delete"
              >
                <Trash2 aria-hidden />
              </ActionButton>
            ) : null}
          </div>
        </div>
      </div>
      {reporting ? (
        <ReportDialog
          onClose={() => setReporting(false)}
          target={{
            kind: "message",
            eventId: note.id,
            authorPubkey: note.pubkey,
          }}
          what="this post"
        />
      ) : null}
      {ban.dialog}
      {moderating ? (
        <ReasonDialog
          confirmLabel="Remove"
          description={`This post by ${name} will be removed from Home for everyone, and any reports about it closed. ${name} is told, with your reason.`}
          destructive
          onClose={() => setModerating(false)}
          onConfirm={moderatorRemove}
          testId="social-moderator-remove-dialog"
          title="Remove this post?"
        />
      ) : null}
      <ConfirmDialog
        confirmLabel="Delete"
        description="Removed for everyone. Copies in reposts may stay."
        details={
          <MoreInfo label="Copies elsewhere">
            Reposts and quotes that already copied it may still show it
            elsewhere.
          </MoreInfo>
        }
        onCancel={() => setConfirmDelete(false)}
        onConfirm={remove}
        open={confirmDelete}
        title="Delete this post?"
      />
      <QuoteDialog
        note={note}
        onClose={() => setQuoting(false)}
        open={quoting}
      />
    </article>
  );
}
