import { readFailureWords } from "../../core/client/readable-error.ts";
import { APP_NAME } from "../../core/brand.ts";
import { Link } from "one";
import { PenLine, Sprout } from "lucide-react";
import { useMemo, useState } from "react";
import { Mark } from "../../app/Mark";
import { useAccount } from "../../lib/account";
import { useFollows } from "../../lib/follows";
import { useProfiles } from "../../lib/profiles";
import { useRequireAccount } from "../../lib/use-require-account";
import { RetryAction } from "../account/RetryAction";
import { LazyComposer } from "../posts/LazyComposer";
import { PostCard } from "../posts/PostCard";
import {
  engagementOf,
  feedRows,
  useEngagement,
  useRecentPosts,
  useReposts,
} from "../posts/use-posts";
import { useVisibleRows } from "../safety/use-hidden";
import { Button, ButtonLink } from "../../ui/button";
import { Card } from "../../ui/card";
import { EmptyState } from "../../ui/empty-state";

/** The Twitter-style home feed: recent posts from people you follow (or everyone when you follow nobody), plus a composer. */
export function HomeFeed() {
  const { pubkey } = useAccount();
  const requireAccount = useRequireAccount();
  const [composing, setComposing] = useState(false);
  const follows = useFollows().data;
  const followedPeople = follows ? [...follows.people] : [];
  const posts = useRecentPosts(followedPeople.length > 0 ? followedPeople : null);
  const reposts = useReposts(followedPeople.length > 0 ? followedPeople : null);
  const rows = useMemo(() => feedRows(posts.data, reposts.data), [posts.data, reposts.data]);
  const visible = useVisibleRows(rows);
  const postRows = visible.shown.slice(0, 20);
  const postEvents = postRows.map((row) => row.event);
  const profiles = useProfiles([
    ...postRows.flatMap((row) =>
      row.repostedBy ? [row.event.pubkey, row.repostedBy.pubkey] : [row.event.pubkey],
    ),
  ]).data;
  const engagement = useEngagement(postEvents.map((event) => event.id)).data;
  return (
    <main className="screen mx-auto flex max-w-lg flex-col gap-6">
      <header className="flex items-center justify-between gap-3 pt-2">
        <Link className="flex items-center gap-2.5" href="/">
          <Mark size={30} />
          <span className="text-lg font-semibold tracking-tight">{APP_NAME}</span>
        </Link>
        <div className="flex items-center gap-2">
          <ButtonLink data-testid="home-make" size="sm" to="/make">
            <PenLine aria-hidden="true" size={16} />
            Make
          </ButtonLink>
          <Button
            aria-label="Write a post"
            data-testid="home-compose"
            onClick={() => requireAccount(() => setComposing(true))}
            size="sm"
            variant="secondary"
          >
            <PenLine aria-hidden="true" size={16} />
            Post
          </Button>
        </div>
      </header>
      <nav aria-label="Discover" className="-mt-3 flex items-center gap-1 text-sm font-semibold" data-testid="home-discover">
        <Link className="text-mint-ink" href="/">Home</Link>
        <span aria-hidden="true" className="text-muted/50">·</span>
        <Link className="text-muted hover:text-ink" href="/play">Play</Link>
        <span aria-hidden="true" className="text-muted/50">·</span>
        <Link className="text-muted hover:text-ink" href="/hosting">Hosting</Link>
        <span aria-hidden="true" className="text-muted/50">·</span>
        <Link className="text-mint-ink" href="/lab/one-game">One Game lab</Link>
        <span aria-hidden="true" className="text-muted/50">·</span>
        <Link className="text-mint-ink" href="/lab/world">World lab</Link>
        <span aria-hidden="true" className="text-muted/50">·</span>
        <Link className="text-mint-ink" href="/lab/assets">Asset lab</Link>
        <span aria-hidden="true" className="text-muted/50">·</span>
        <Link className="text-mint-ink" href="/lab/engine">Engine lab</Link>
        <span aria-hidden="true" className="text-muted/50">·</span>
        <Link className="text-mint-ink" href="/lab/play">Play lab</Link>
        <span aria-hidden="true" className="text-muted/50">·</span>
        <Link className="text-mint-ink" href="/lab/moderation">Moderation</Link>
      </nav>
      <section className="flex flex-col gap-3" data-testid="home-posts">
        <div className="flex items-center justify-between gap-2">
          <h1 className="headline text-2xl" id="feed-title">
            {followedPeople.length > 0 ? "Posts from people you follow" : "Recent posts"}
          </h1>
          <Link className="text-xs font-semibold text-mint-ink" href="/play">
            <Sprout aria-hidden="true" className="inline" size={14} /> Play
          </Link>
        </div>
        {posts.isPending || !visible.ready ? (
          <Card className="h-24 animate-pulse" tone="plain" />
        ) : posts.isError ? (
          <EmptyState
            action={<RetryAction error={posts.error} onRetry={() => void posts.refetch()} />}
            title="Posts could not be read"
          >
            {readFailureWords(posts.error).text}
          </EmptyState>
        ) : postEvents.length === 0 ? (
          <p className="px-1 text-sm text-muted">No posts yet.</p>
        ) : (
          postRows.map((row) => (
            <PostCard
              engagement={engagementOf(engagement, row.event.id)}
              event={row.event}
              key={row.event.id}
              profiles={profiles}
              repostedBy={row.repostedBy}
            />
          ))
        )}
      </section>
      <LazyComposer onOpenChange={setComposing} open={composing} />
    </main>
  );
}
