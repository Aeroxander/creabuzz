import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { MessageSquarePlus, Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  FEED_PERIOD_LABELS,
  type FeedPeriod,
} from "@/features/board/lib/board-feed";

import { HomeHero } from "@/features/feed/ui/HomeHero";
import { MovingNow } from "@/features/feed/ui/MovingNow";
import { HomeNextStep } from "@/features/feed/ui/HomeNextStep";
import { NewcomerWelcome } from "@/features/feed/ui/NewcomerWelcome";
import { HomeYours } from "@/features/feed/ui/HomeYours";
import { RecordFeed } from "@/features/feed/ui/RecordFeed";
import { FollowedBacks } from "@/features/pot/ui/FollowedBacks";
import { KIND_CONTACT_LIST, KIND_TEXT_NOTE } from "@/shared/constants/kinds";
import { existingUserPubkey } from "@/shared/lib/identity";
import { communityHostName, relayWsUrl } from "@/shared/lib/relay-url";
import { Button } from "@/shared/ui/button";
import { QueryError } from "@/shared/ui/query-error";

import {
  freshLabel,
  freshOffered,
  lastVisitAtLoad,
  lastVisitDivider,
  newestAt,
  notMuted,
  writeLastVisit,
} from "../lib/home-fresh";
import {
  type HomeTab as Tab,
  homeTab,
  homeTabSearch,
  rememberHomeTab,
  storedHomeTab,
} from "../lib/home-tab";
import { useHomeFresh } from "../use-home-fresh";
import { useMutedSet } from "../use-social-actions";
import { NewPostsBar } from "./HomeFreshParts";
import { PostComposer } from "./PostComposer";
import { PostList } from "./PostList";
import { EmptyState, TimelineSkeleton } from "./Status";
import { PageBar, ROOMS_TO, SocialShell } from "./SocialShell";
import { SortPills } from "./SortPills";
import { TabStrip, tabPanelProps } from "./TabStrip";
import { type TimelineSort, useMixedTimeline } from "../use-mixed-timeline";
import { useFollowing } from "../use-social-data";
import {
  CREATE_ACCOUNT,
  SIGN_UP_EVENT,
} from "@/features/identity/lib/account-copy";

const TABS: readonly { id: Tab; label: string; testId?: string }[] = [
  { id: "everyone", label: "Everyone" },
  { id: "following", label: "Following" },
  // The projects' progress reports: "Projects" is Discover's list of the projects themselves. The test id is the old one.
  { id: "updates", label: "Updates", testId: "social-tab-projects" },
];

/** This browser's own storage, or null where it refuses to be read (the tab pick is then kept in the address). */
function browserStore(): Storage | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

/**
 * Home. It opens on Everyone, the timeline, unless the address or the person's own earlier pick says another tab
 * (`lib/home-tab.ts`). Everyone is every post on this server, short posts and board posts together, ranked by recency
 * lifted by votes. Following is the people you follow, from General and every board, newest first. Updates is the feed
 * of project records: updates, promises kept and missed, goals, help wanted and work accepted, from the projects the
 * reader follows or helps (every listed project otherwise). The boards to browse and join are their own page (Boards,
 * in the side menu). One composer on top posts to General or a board. Above it, for someone signed in, what is waiting
 * on them and their projects; for a visitor, what this place is for.
 */
export function SocialHomePage() {
  const me = existingUserPubkey();
  const search = useSearch({ from: "/" });
  // Home opens on Everyone, the timeline of every post (lib/home-tab.ts). A tab in the address wins, and someone who
  // picked a tab before keeps it (kept in this browser, for this person on this server).
  const tabScope = me ? `${communityHostName()}:${me}` : null;
  // The pick is read once and then held here: pressing a tab the bare address now opens on changes no address, so
  // the page would not draw again from the address alone.
  const [picked, setPicked] = useState(() =>
    storedHomeTab(browserStore(), tabScope),
  );
  const tab: Tab = homeTab({ asked: search.tab, stored: picked });
  const navigate = useNavigate();
  const setTab = (next: Tab) => {
    rememberHomeTab(browserStore(), tabScope, next);
    // What the browser really kept: one that refused keeps nothing, and the tab then rides in the address.
    const kept = storedHomeTab(browserStore(), tabScope);
    setPicked(kept);
    void navigate({
      to: "/",
      search: homeTabSearch(next, kept),
      replace: true,
    });
  };
  const following = useFollowing(me);

  const authors =
    tab === "following"
      ? [...(following.data ?? []), ...(me ? [me] : [])]
      : null;
  const [sort, setSort] = useState<TimelineSort>("hot");
  const [period, setPeriod] = useState<FeedPeriod>("week");
  const timeline = useMixedTimeline({
    tab: tab === "following" ? "following" : "everyone",
    authors,
    sort,
    period,
    enabled: tab === "everyone" || (tab === "following" && following.isSuccess),
  });

  // New posts since Home was opened wait behind "N new posts. Show" (Hot, New and Following; Top is a period's best).
  const showsTimeline =
    (tab === "everyone" && sort !== "top") ||
    (tab === "following" && following.isSuccess);
  const boardIds = useMemo(
    () => new Set(timeline.boards.names.keys()),
    [timeline.boards.names],
  );
  const check = useHomeFresh({
    tab: tab === "following" ? "following" : "everyone",
    authors,
    items: timeline.items,
    boards: boardIds,
    enabled: showsTimeline && !timeline.isLoading && !timeline.error,
  });
  const listTop = useRef<HTMLElement>(null);
  const [shownNote, setShownNote] = useState<string | null>(null);
  const { showFresh } = timeline;
  const { fresh: offered, restart } = check;
  const showNew = useCallback(() => {
    const fresh = offered;
    showFresh(fresh);
    if (fresh.capped) restart();
    setShownNote(
      fresh.capped
        ? "Showing the newest posts."
        : `${freshLabel(fresh)} shown at the top.`,
    );
    // The button goes away with the posts it offered: the reader is taken to them, and keyboard focus with them.
    listTop.current?.scrollIntoView({ block: "start" });
    listTop.current?.focus({ preventScroll: true });
  }, [offered, showFresh, restart]);
  // The note about the last Show is said once: new posts on offer replace it, and it does not come back after them.
  useEffect(() => {
    if (freshOffered(offered)) setShownNote(null);
  }, [offered]);

  // Where the reader's last visit ended, read once per page load, and drawn as a line in the newest-first orders (New and
  // Following), where the newest post shown is the one at the top, so it is the one they saw.
  const server = communityHostName();
  const lastVisit = me ? lastVisitAtLoad(server, me) : null;
  const newestFirst =
    tab === "following" || (tab === "everyone" && sort === "new");
  const muted = useMutedSet();
  const lastVisitBefore = useMemo(
    () =>
      newestFirst
        ? lastVisitDivider(timeline.items.filter(notMuted(muted)), lastVisit)
        : null,
    [newestFirst, timeline.items, muted, lastVisit],
  );
  useEffect(() => {
    if (!me || !newestFirst || timeline.isLoading) return;
    // The newest post drawn: a muted person's post is not shown, so it is not what the reader saw.
    const newest = newestAt(timeline.items.filter(notMuted(muted)));
    if (newest !== null)
      writeLastVisit(server, me, newest, Math.floor(Date.now() / 1000));
  }, [me, newestFirst, timeline.isLoading, timeline.items, muted, server]);

  return (
    <SocialShell>
      <PageBar title="Home">
        <TabStrip
          idBase="home-tabs"
          label="Timeline"
          onChange={setTab}
          tabs={TABS}
          value={tab}
        />
      </PageBar>
      <div {...tabPanelProps("home-tabs", tab)}>
        <PhonePlaces signedIn={me !== null} />
        <div className="flex flex-col gap-3 px-3 pt-3" data-testid="home-top">
          {me ? (
            <NewcomerWelcome me={me}>
              <HomeNextStep me={me} />
            </NewcomerWelcome>
          ) : null}
          {me ? <HomeYours me={me} /> : null}
          {/* What the people you follow back now; renders nothing when none of them back a listed project. */}
          {me ? <FollowedBacks /> : null}
          <HomeHero />
          {tab === "updates" ? <MovingNow /> : null}
        </div>
        {/* Signed out, the welcome above already offers the account: no second offer right under it. */}
        {me ? <PostComposer postTo /> : null}
        {tab === "everyone" ? (
          <SortBar
            onPeriod={setPeriod}
            onSort={setSort}
            period={period}
            sort={sort}
          />
        ) : null}
        {showsTimeline ? (
          <NewPostsBar
            failed={check.failed}
            fresh={check.fresh}
            onRetry={check.retry}
            onShow={showNew}
            shown={shownNote}
          />
        ) : null}
        {tab === "updates" ? (
          <div className="p-3">
            <RecordFeed />
          </div>
        ) : tab === "following" && !me ? (
          <EmptyState
            action={
              <Button
                onClick={() => window.dispatchEvent(new Event(SIGN_UP_EVENT))}
                size="sm"
                type="button"
                variant="outline"
              >
                {CREATE_ACCOUNT}
              </Button>
            }
            icon={Users}
            title="Following"
          >
            Create an account to follow people.
          </EmptyState>
        ) : tab === "following" &&
          following.isSuccess &&
          (following.data?.length ?? 0) === 0 ? (
          <EmptyState
            action={
              <Button asChild size="sm" variant="outline">
                <Link to="/social/explore">Find people</Link>
              </Button>
            }
            icon={Users}
            testId="social-following-empty"
            title="None yet"
          />
        ) : tab === "following" && following.error && !following.data ? (
          // Without who you follow there is no Following timeline: a failure, not "Nothing here yet".
          <div className="p-4">
            <QueryError
              description="The server did not answer, so who you follow isn't known and their posts can't be shown."
              error={following.error}
              kinds={[KIND_CONTACT_LIST]}
              onRetry={() => void following.refetch()}
              relayUrl={relayWsUrl()}
              testId="social-following-error"
              title="Couldn't load who you follow"
            />
          </div>
        ) : timeline.error ? (
          <div className="p-4">
            <QueryError
              description="The server did not answer, so no posts can be shown."
              error={timeline.error}
              kinds={[KIND_TEXT_NOTE]}
              onRetry={timeline.refetch}
              relayUrl={relayWsUrl()}
              testId="social-feed-error"
              title="Couldn't load posts"
            />
          </div>
        ) : timeline.isLoading ||
          (tab === "following" && following.isLoading) ? (
          <TimelineSkeleton />
        ) : timeline.items.length === 0 ? (
          <EmptyState
            icon={MessageSquarePlus}
            testId="social-feed-empty"
            title="Nothing here yet"
          />
        ) : (
          <section
            aria-label="Posts"
            className="scroll-mt-36 outline-none"
            ref={listTop}
            tabIndex={-1}
          >
            <PostList
              boards={timeline.boards}
              hasMore={timeline.hasMore}
              items={timeline.items}
              lastVisitBefore={lastVisitBefore}
              loadMoreError={timeline.loadMoreError}
              loadingMore={timeline.loadingMore}
              onLoadMore={timeline.loadMore}
            />
          </section>
        )}
      </div>
    </SocialShell>
  );
}

/**
 * The places the side menu holds on a wide screen and a phone's tab bar does not. A phone has no side menu, so these
 * are one tap from Home, in words, on Home only. Signed out, only the places anyone can look at are offered.
 */
const PHONE_PLACES = [
  { label: "Explore", to: "/social/explore", signedIn: false },
  { label: "Boards", to: "/boards", signedIn: false },
  { label: "Messages", to: "/social/messages", signedIn: true },
  { label: "Bookmarks", to: "/social/bookmarks", signedIn: true },
  { label: "Rooms", to: ROOMS_TO, signedIn: true },
] as const;

function PhonePlaces({ signedIn }: { signedIn: boolean }) {
  return (
    <nav
      aria-label="More places"
      className="flex flex-wrap gap-2 px-3 pt-3 md:hidden"
      data-testid="home-places"
    >
      {PHONE_PLACES.filter((place) => signedIn || !place.signedIn).map(
        (place) => (
          <Link
            className="glass inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-semibold text-foreground hover:bg-foreground/[0.06]"
            data-testid={`home-place-${place.label.toLowerCase()}`}
            key={place.to}
            to={place.to}
          >
            {place.label}
          </Link>
        ),
      )}
    </nav>
  );
}

const SORT_OPTIONS: readonly { key: TimelineSort; label: string }[] = [
  { key: "hot", label: "Hot" },
  { key: "new", label: "New" },
  { key: "top", label: "Top" },
];

/** Everyone's order: Hot (newer and better voted first), New, or Top for a period. */
function SortBar({
  sort,
  period,
  onSort,
  onPeriod,
}: {
  sort: TimelineSort;
  period: FeedPeriod;
  onSort: (sort: TimelineSort) => void;
  onPeriod: (period: FeedPeriod) => void;
}) {
  return (
    <div
      className="flex items-center gap-2 border-b border-foreground/10 px-4 py-2"
      data-testid="home-sort"
    >
      <SortPills
        legend="Order posts by"
        onChange={onSort}
        options={SORT_OPTIONS}
        testIdPrefix="home-sort"
        value={sort}
      />
      {sort === "top" ? (
        <label className="text-xs">
          <span className="sr-only">Top posts from</span>
          <select
            className="rounded-full border border-black/10 bg-transparent px-2 py-0.5 text-xs dark:border-white/15"
            data-testid="home-sort-period"
            onChange={(e) => onPeriod(e.target.value as FeedPeriod)}
            value={period}
          >
            {(Object.keys(FEED_PERIOD_LABELS) as FeedPeriod[]).map((key) => (
              <option key={key} value={key}>
                {FEED_PERIOD_LABELS[key]}
              </option>
            ))}
          </select>
        </label>
      ) : null}
    </div>
  );
}
