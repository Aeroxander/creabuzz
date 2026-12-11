import * as React from "react";

import { useUsersBatchQuery } from "@/features/profile/hooks";
import {
  useSealedConfigQuery,
  useSealedPostsQuery,
} from "@/features/sealed/hooks";
import { SealedComposer } from "@/features/sealed/ui/SealedComposer";
import { SealedPostCard } from "@/features/sealed/ui/SealedPostCard";
import { Skeleton } from "@/shared/ui/skeleton";

// creabuzz: the Pulse "Paid" tab. Lists sealed posts (kind 30201) and lets
// the user publish one.

export function SealedPostsPanel() {
  const configQuery = useSealedConfigQuery();
  const config = configQuery.data;
  const postsQuery = useSealedPostsQuery(true);
  const posts = postsQuery.data ?? [];
  const pubkeys = React.useMemo(
    () => [...new Set(posts.map((p) => p.pubkey))],
    [posts],
  );
  const profilesQuery = useUsersBatchQuery(pubkeys, {
    enabled: pubkeys.length > 0,
  });
  const profiles = profilesQuery.data?.profiles ?? {};

  return (
    <div className="flex flex-col gap-4 pt-7" data-testid="sealed-panel">
      {config?.configured ? (
        <SealedComposer config={config} />
      ) : config ? (
        <p className="rounded-xl bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          Paid posts are not set up in this build, so you can read posts you
          already unlocked but not buy or publish new ones.
        </p>
      ) : null}

      {postsQuery.isLoading ? (
        <div className="space-y-4">
          {[1, 2].map((i) => (
            <Skeleton className="h-32 w-full rounded-2xl" key={i} />
          ))}
        </div>
      ) : postsQuery.isError ? (
        <p className="text-sm text-destructive">
          {postsQuery.error instanceof Error
            ? postsQuery.error.message
            : "Could not load paid posts"}
        </p>
      ) : posts.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border/60 px-4 py-12 text-center">
          <p className="text-sm text-muted-foreground">No paid posts yet.</p>
        </div>
      ) : (
        posts.map((post) => (
          <SealedPostCard
            canBuy={!!config?.configured && post.on_configured_paywall}
            key={post.id}
            post={post}
            profile={profiles[post.pubkey.toLowerCase()] ?? null}
          />
        ))
      )}
    </div>
  );
}
