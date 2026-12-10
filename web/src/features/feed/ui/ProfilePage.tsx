import { Link } from "@tanstack/react-router";
import { ArrowLeft, Link as LinkIcon, Mail, Scale } from "lucide-react";
import { useMemo, useState } from "react";

import {
  CREATE_ACCOUNT,
  SIGN_IN_EVENT,
  SIGN_UP_EVENT,
} from "@/features/identity/lib/account-copy";
import { useLaunches } from "@/features/launchpad/use-launches";
import { notListedYet } from "@/features/launchpad/lib/listing";
import { PaymentWalletCard } from "@/features/identity/ui/PaymentWalletCard";
import { AccountMoneyCard } from "@/features/launchpad/ui/AccountMoneyCard";
import {
  hasUserName,
  resolveUserName,
  resolveUserSecondaryName,
} from "@/features/profiles/use-profiles";
import { tokenize } from "@/features/social/lib/content";
import { keepVideoUrl } from "@/features/video/lib/video-url";
import { videoOf } from "@creaton/core/social/post-video.ts";
import {
  firstError,
  firstPageError,
  listView,
  olderPageError,
  partialError,
} from "@/features/social/lib/read-view";
import { EditProfileDialog } from "@/features/social/ui/EditProfileDialog";
import { PostList } from "@/features/social/ui/PostList";
import {
  SCORE_POSTS,
  useAuthorScore,
} from "@/features/social/use-author-score";
import { useMixedTimeline } from "@/features/social/use-mixed-timeline";
import {
  MutePersonButton,
  ReportPersonButton,
} from "@/features/social/ui/PersonSafety";
import { PageBar, SocialShell } from "@/features/social/ui/SocialShell";
import {
  EmptyState,
  PartialFailure,
  TimelineSkeleton,
} from "@/features/social/ui/Status";
import { TabStrip, tabPanelProps } from "@/features/social/ui/TabStrip";
import { usePeople } from "@/features/social/use-people";
import {
  useFollowerCount,
  useFollowing,
  useLikedIds,
  useNotesById,
  useTimeline,
} from "@/features/social/use-social-data";
import { KIND_REACTION, KIND_TEXT_NOTE } from "@/shared/constants/kinds";
import { existingUserPubkey } from "@/shared/lib/identity";
import { relayWsUrl } from "@/shared/lib/relay-url";
import { QueryError } from "@/shared/ui/query-error";
import { Button } from "@/shared/ui/button";
import { Chip } from "@/shared/ui/chip";
import { MoreInfo } from "@/shared/ui/more-info";
import { UserAvatar } from "@/shared/ui/UserAvatar";
import { ServerImage } from "@/shared/ui/ServerImage";

import {
  defaultProfileTab,
  type ProfileTab,
  tabFromHash,
} from "../lib/profile-tab";
import { EMPTY_TALLY } from "../lib/ranking";
import { trustTierLabel } from "../lib/trust-weight";
import { useVoteTallies, useVoteWeights } from "../use-feed";
import { FollowButton } from "./FollowButton";
import { launchCoord, LaunchVoteCard } from "./LaunchVoteCard";
import { ForecastRecordLine } from "@/features/launchpad/ui/ForecastRecordLine";
import { AccountAgentBadge } from "@/features/launchpad/ui/AccountAgentBadge";
import { moneyOffered } from "@/features/launchpad/lib/money-offered";
import { raisesOffered } from "@/features/launchpad/lib/raises-offered";
import { PersonTrackRecord } from "@/features/launchpad/ui/PersonTrackRecord";
import { ProfileBacks } from "@/features/pot/ui/ProfileBacks";

type Tab = ProfileTab;

const TABS: readonly { id: Tab; label: string }[] = [
  { id: "posts", label: "Posts" },
  { id: "replies", label: "Replies" },
  { id: "media", label: "Media" },
  { id: "likes", label: "Upvoted" },
  { id: "launches", label: "Projects" },
  // Their track record: work accepted, and for a founder updates and promises (`PersonTrackRecord`).
  { id: "record", label: "Record" },
];

/** A stable banner colour for people who have not set a header image. */
function bannerHue(pubkey: string): number {
  let hash = 0;
  for (let i = 0; i < pubkey.length; i++) {
    hash = (hash * 31 + pubkey.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) % 360;
}

/** One figure on a profile; a pulsing bar while it is read, so a count never shows as a dash first. */
function Count({
  value,
  label,
  testId,
  labelFirst = false,
}: {
  value: string | undefined;
  label: string;
  testId: string;
  /** "Score 7" rather than "7 Following". */
  labelFirst?: boolean;
}) {
  const figure =
    value === undefined ? (
      <span
        aria-label="Loading"
        className="inline-block h-3.5 w-5 animate-pulse rounded bg-black/10 align-middle dark:bg-white/15"
        data-testid={`${testId}-loading`}
        role="img"
      />
    ) : (
      <b className="text-foreground">{value}</b>
    );
  const words = <span className="text-muted-foreground">{label}</span>;
  return (
    <span className="text-sm" data-testid={testId}>
      {labelFirst ? words : figure} {labelFirst ? figure : words}
    </span>
  );
}

/** Posts: their short posts and board posts together, newest first. Replies and Media: short posts only. */
function AuthorPosts({
  pubkey,
  tab,
}: {
  pubkey: string;
  tab: "posts" | "replies" | "media";
}) {
  const timeline = useTimeline({
    key: ["author", pubkey, tab],
    authors: [pubkey],
    reposts: tab === "posts",
    enabled: tab !== "posts",
    select:
      tab === "replies"
        ? (row) => row.replyToId !== null
        : (row) =>
            tokenize(row.event.content).some((t) => t.type === "image") ||
            videoOf(row.event, keepVideoUrl) !== null,
  });
  const mixed = useMixedTimeline({
    tab: "following",
    authors: [pubkey],
    enabled: tab === "posts",
  });
  const rows = timeline.data?.pages.flatMap((p) => p.rows) ?? [];
  const error = tab === "posts" ? mixed.error : firstPageError(timeline);
  const view = listView({
    count: tab === "posts" ? mixed.items.length : rows.length,
    error,
    loading: tab === "posts" ? mixed.isLoading : timeline.isLoading,
  });
  const retry = () =>
    tab === "posts" ? mixed.refetch() : void timeline.refetch();
  if (view === "loading") return <TimelineSkeleton />;
  if (view === "error") {
    return (
      <div className="p-4">
        <QueryError
          description="The server did not answer, so this account's posts can't be shown. They are not known to be empty."
          error={error}
          kinds={[KIND_TEXT_NOTE]}
          onRetry={retry}
          relayUrl={relayWsUrl()}
          testId="profile-posts-error"
          title="Couldn't load posts"
        />
      </div>
    );
  }
  if (view === "empty") {
    return (
      <EmptyState testId="profile-posts-list" title="Nothing posted yet." />
    );
  }
  return (
    <div data-testid="profile-posts-list">
      {partialError(view, error) ? (
        <PartialFailure onRetry={retry} testId="profile-posts-partial-error">
          Some of this account's posts couldn't be loaded, so this list may not
          be complete.
        </PartialFailure>
      ) : null}
      {tab === "posts" ? (
        <PostList
          boards={mixed.boards}
          hasMore={mixed.hasMore}
          items={mixed.items}
          loadMoreError={mixed.loadMoreError}
          loadingMore={mixed.loadingMore}
          onLoadMore={mixed.loadMore}
        />
      ) : (
        <PostList
          hasMore={timeline.hasNextPage}
          loadMoreError={olderPageError(timeline)}
          loadingMore={timeline.isFetchingNextPage}
          onLoadMore={() => {
            if (!timeline.isFetchingNextPage) void timeline.fetchNextPage();
          }}
          rows={rows}
        />
      )}
    </div>
  );
}

function Likes({ pubkey }: { pubkey: string }) {
  const ids = useLikedIds(pubkey);
  const notes = useNotesById(ids.data ?? []);
  const error = firstError(ids.error, notes.error);
  const view = listView({
    count: notes.data?.length ?? 0,
    error,
    loading: ids.isLoading || Boolean(ids.data?.length && notes.isLoading),
  });
  const retry = () => {
    void ids.refetch();
    if (notes.error) void notes.refetch();
  };
  if (view === "loading") return <TimelineSkeleton />;
  if (view === "error") {
    return (
      <div className="p-4">
        <QueryError
          description="The server did not answer, so the posts this account voted up can't be shown."
          error={error}
          kinds={[KIND_REACTION, KIND_TEXT_NOTE]}
          onRetry={retry}
          relayUrl={relayWsUrl()}
          testId="profile-likes-error"
          title="Couldn't load upvoted posts"
        />
      </div>
    );
  }
  if (view === "empty") {
    return <EmptyState title="No upvotes yet" />;
  }
  return (
    <>
      {partialError(view, error) ? (
        <PartialFailure onRetry={retry} testId="profile-likes-partial-error">
          Some upvoted posts couldn't be loaded, so this list may not be
          complete.
        </PartialFailure>
      ) : null}
      <PostList rows={notes.data} />
    </>
  );
}

function Launches({ pubkey }: { pubkey: string }) {
  const launches = useLaunches();
  const viewer = existingUserPubkey();
  const weights = useVoteWeights();
  const { tallies } = useVoteTallies();
  const founded = useMemo(
    () =>
      (launches.data ?? []).filter(
        (l) =>
          l.record.author === pubkey &&
          // A project its founder marked "Not listed yet" is on no list, their profile included; they still see it.
          (pubkey === viewer || !notListedYet(l.record)),
      ),
    [launches.data, pubkey, viewer],
  );
  const weight = weights.data?.(pubkey);
  return (
    <div className="p-4">
      {weight !== undefined ? (
        <div
          className="flex flex-wrap items-center gap-2"
          data-testid="profile-vote-weight"
        >
          <Chip icon={Scale}>Trust: {trustTierLabel(weight)}</Chip>
          <MoreInfo label="What trust does">
            Votes count more once someone with a role in the organisation has
            accepted a person's work.
          </MoreInfo>
        </div>
      ) : null}
      {founded.length === 0 ? (
        <div className="mt-3">
          <Chip data-testid="profile-projects-count">0 projects</Chip>
        </div>
      ) : (
        <ul className="mt-3 flex flex-col gap-2">
          {founded.map((launch) => (
            <li key={launch.record.id}>
              <LaunchVoteCard
                record={launch.record}
                tally={tallies.get(launchCoord(launch.record)) ?? EMPTY_TALLY}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * A `/u/` address that names nobody (`app/lib/profile-param.ts`), or `/u/me` with no account here: said plainly,
 * with the way on, instead of a made-up person.
 */
export function ProfileMissing({ signedOut }: { signedOut: boolean }) {
  return (
    <SocialShell>
      <PageBar
        back={
          <Link
            aria-label="Back to Home"
            className="-ml-2 flex h-9 w-9 items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
            to="/"
          >
            <ArrowLeft aria-hidden className="h-5 w-5" />
          </Link>
        }
        title="Profile"
      />
      {signedOut ? (
        <EmptyState
          action={
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={() => window.dispatchEvent(new Event(SIGN_IN_EVENT))}
                size="sm"
                variant="outline"
              >
                Sign in
              </Button>
              <Button
                onClick={() => window.dispatchEvent(new Event(SIGN_UP_EVENT))}
                size="sm"
                variant="ghost"
              >
                {CREATE_ACCOUNT}
              </Button>
            </div>
          }
          testId="profile-signed-out"
          title="You're not signed in"
        />
      ) : (
        <EmptyState
          testId="profile-not-found"
          title="This profile can't be found"
        >
          Check the link, or search for them by name.
        </EmptyState>
      )}
      <div className="flex justify-center gap-2 pb-10">
        {signedOut ? (
          <>
            <Button
              onClick={() => window.dispatchEvent(new Event(SIGN_IN_EVENT))}
              variant="outline"
            >
              Sign in
            </Button>
            <Button
              onClick={() => window.dispatchEvent(new Event(SIGN_UP_EVENT))}
            >
              Sign up
            </Button>
          </>
        ) : (
          <Button asChild variant="outline">
            <Link to="/">Home</Link>
          </Button>
        )}
      </div>
    </SocialShell>
  );
}

/**
 * One person: header image, avatar, bio, follow counts, and tabs for their
 * posts, replies, media, likes and the launches they started.
 */
export function ProfilePage({ pubkey }: { pubkey: string }) {
  const me = existingUserPubkey();
  // The tab the reader pressed, or one the address names, always wins over the default.
  const [chosen, setChosen] = useState<Tab | null>(() =>
    tabFromHash(window.location.hash),
  );
  const [editing, setEditing] = useState(false);
  // Every profile opens on Posts; the record is a tab the reader can press.
  const tab: Tab = chosen ?? defaultProfileTab();
  const people = usePeople([pubkey]);
  const profile = people[pubkey];
  const isSelf = me === pubkey;
  // Your own profile before you have picked a name is "Your account", as the account menu calls it, never a key.
  const nameless = isSelf && !hasUserName(profile);
  const name = nameless ? "Your account" : resolveUserName(profile, pubkey);
  const following = useFollowing(pubkey);
  const followers = useFollowerCount(pubkey);
  const money = moneyOffered();
  // The payment wallet and the money card are for raising; a stage 1 server shows neither.
  const raises = raisesOffered();
  const score = useAuthorScore(pubkey, money);
  const hue = bannerHue(pubkey);

  return (
    <SocialShell>
      <PageBar
        back={
          <Link
            aria-label="Back to Home"
            className="-ml-2 flex h-9 w-9 items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
            to="/social"
          >
            <ArrowLeft aria-hidden className="h-5 w-5" />
          </Link>
        }
        title={name}
      />
      <div
        className="h-28 bg-foreground/10 sm:h-40"
        style={
          profile?.banner
            ? undefined
            : {
                backgroundImage: `linear-gradient(135deg, hsl(${hue} 55% 45%), hsl(${(hue + 60) % 360} 55% 35%))`,
              }
        }
      >
        {profile?.banner ? (
          <ServerImage
            alt=""
            className="h-full w-full object-cover"
            referrerPolicy="no-referrer"
            src={profile.banner}
            unavailable="hide"
          />
        ) : null}
      </div>

      <div className="px-4 pb-3">
        <div className="flex items-start justify-between">
          <UserAvatar
            avatarUrl={profile?.picture ?? null}
            className="-mt-10 h-20 w-20 border-4 border-white text-xl sm:-mt-14 sm:h-28 sm:w-28 sm:text-3xl dark:border-black"
            displayName={name}
          />
          <div className="flex items-center gap-2 pt-3">
            {isSelf ? (
              <Button
                className="rounded-full px-4 font-semibold"
                data-testid="profile-edit"
                onClick={() => setEditing(true)}
                size="sm"
                type="button"
                variant={nameless ? "default" : "outline"}
              >
                {nameless ? "Add your name" : "Edit profile"}
              </Button>
            ) : me ? (
              <>
                <MutePersonButton pubkey={pubkey} testId="profile-mute" />
                <ReportPersonButton
                  name={name}
                  pubkey={pubkey}
                  testId="profile-report"
                />
                <Button
                  asChild
                  className="rounded-full max-sm:h-11 max-sm:w-11"
                  size="icon"
                  variant="outline"
                >
                  <Link
                    aria-label="Message"
                    data-testid="profile-message"
                    params={{ peer: pubkey }}
                    title="Message"
                    to="/social/messages/$peer"
                  >
                    <Mail aria-hidden />
                  </Link>
                </Button>
                <FollowButton
                  label={name}
                  person={pubkey}
                  testId="profile-follow"
                />
              </>
            ) : null}
          </div>
        </div>

        <h2 className="mt-2 text-xl font-extrabold text-foreground">{name}</h2>
        {nameless ? null : (
          <p className="text-sm text-muted-foreground">
            {resolveUserSecondaryName(profile, pubkey)}
          </p>
        )}
        {profile?.about ? (
          <p className="mt-3 whitespace-pre-wrap break-words text-sm text-foreground">
            {profile.about}
          </p>
        ) : null}
        {profile?.website ? (
          <a
            className="mt-2 inline-flex items-center gap-1 text-sm text-primary-ink hover:underline"
            href={profile.website}
            rel="noopener noreferrer nofollow"
            target="_blank"
          >
            <LinkIcon aria-hidden className="h-4 w-4" />
            {profile.website.replace(/^https?:\/\//, "")}
          </a>
        ) : null}
        {/* A server with no sales, no investing and no contributor kit pays nobody: no wallet line, and no score
            beside a track record that says nobody is scored (`money-offered.ts`). */}
        {raises ? (
          <PaymentWalletCard isSelf={isSelf} key={pubkey} pubkey={pubkey} />
        ) : null}
        {isSelf && raises ? <AccountMoneyCard /> : null}
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1">
          {money ? (
            <Count
              label="Score"
              labelFirst
              testId="profile-score"
              value={score.data === undefined ? undefined : String(score.data)}
            />
          ) : null}
          <Count
            label="Following"
            testId="profile-following-count"
            value={following.data ? String(following.data.length) : undefined}
          />
          <Count
            label={followers.data?.count === 1 ? "Follower" : "Followers"}
            testId="profile-followers-count"
            value={
              followers.data
                ? `${followers.data.count}${followers.data.capped ? "+" : ""}`
                : undefined
            }
          />
        </div>
        {money ? (
          <div className="mt-1">
            <MoreInfo label="How the score counts">
              <span data-testid="profile-points-help">
                Up votes minus down votes on their newest {SCORE_POSTS} posts
                and {SCORE_POSTS} board posts: feedback on posts, not votes in
                any project and not Shares.
              </span>
            </MoreInfo>
          </div>
        ) : null}
        <ForecastRecordLine pubkey={pubkey} />
        {/* The projects their linked wallet backs; on your own profile, whether yours show. */}
        <ProfileBacks isSelf={isSelf} key={pubkey} pubkey={pubkey} />
      </div>

      <div className="sticky top-12 z-10 border-b border-border/60 bg-background/45 backdrop-blur-xl">
        <TabStrip
          idBase="profile-tabs"
          label="Profile"
          onChange={setChosen}
          tabs={TABS}
          value={tab}
        />
      </div>

      <div {...tabPanelProps("profile-tabs", tab)}>
        {tab === "posts" || tab === "replies" || tab === "media" ? (
          <AuthorPosts pubkey={pubkey} tab={tab} />
        ) : tab === "likes" ? (
          <Likes pubkey={pubkey} />
        ) : tab === "record" ? (
          <>
            {/* An account that is an agent says so on its own profile, with who runs it. */}
            <div className="px-4 pt-3 empty:hidden">
              <AccountAgentBadge pubkey={pubkey} />
            </div>
            <PersonTrackRecord isSelf={isSelf} pubkey={pubkey} />
          </>
        ) : (
          <Launches pubkey={pubkey} />
        )}
      </div>

      {isSelf ? (
        <EditProfileDialog
          onClose={() => setEditing(false)}
          open={editing}
          profile={profile}
        />
      ) : null}
    </SocialShell>
  );
}
