import { FileLock2, KeyRound, Lock, LockOpen } from "lucide-react";
import * as React from "react";

import {
  useSealedBuyMutation,
  useSealedStatusQuery,
  useSealedUnlockMutation,
} from "@/features/sealed/hooks";
import {
  formatBytes,
  formatTokenAmount,
  joinNames,
} from "@/features/sealed/lib/format";
import type { SealedPost, SealedUnlockResult } from "@/shared/api/sealed";
import type { UserProfileSummary } from "@/shared/api/types";
import { truncatePubkey } from "@/shared/lib/pubkey";
import { Button } from "@/shared/ui/button";
import { Markdown } from "@/shared/ui/markdown";
import { Skeleton } from "@/shared/ui/skeleton";
import { Spinner } from "@/shared/ui/spinner";
import { UserAvatar } from "@/shared/ui/UserAvatar";

// creabuzz: one sealed (paid) post. The states, in order: locked with a
// price → paying → waiting for the payment to be final → fetching keys →
// unlocked. Any step can fail with a retry.

type SealedPostCardProps = {
  post: SealedPost;
  profile?: UserProfileSummary | null;
  /** The app can buy on this post's paywall. */
  canBuy: boolean;
};

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "Something went wrong";
}

function UnlockedBody({ result }: { result: SealedUnlockResult }) {
  if (result.text !== null) {
    return (
      <div className="text-sm text-foreground" data-testid="sealed-unlocked">
        <Markdown content={result.text} />
      </div>
    );
  }
  if (result.data_url !== null) {
    return (
      <img
        alt="Unlocked attachment"
        className="max-h-96 rounded-xl border border-border/50"
        data-testid="sealed-unlocked"
        src={result.data_url}
      />
    );
  }
  return (
    <div
      className="flex items-center gap-2 rounded-xl border border-border/50 bg-muted/25 px-3 py-2 text-sm"
      data-testid="sealed-unlocked"
    >
      <FileLock2 className="h-4 w-4 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate">{result.path}</span>
      <span className="shrink-0 text-xs text-muted-foreground">
        {formatBytes(result.size)}
      </span>
    </div>
  );
}

export function SealedPostCard({ post, profile, canBuy }: SealedPostCardProps) {
  const statusQuery = useSealedStatusQuery(post.id, canBuy);
  const buyMutation = useSealedBuyMutation(post.id);
  const unlockMutation = useSealedUnlockMutation(post.id);
  const status = statusQuery.data;
  const unlocked = unlockMutation.data ?? null;

  const displayName = profile?.displayName ?? truncatePubkey(post.pubkey);
  const price = status?.price ?? post.price ?? "0";
  const symbol = post.token_symbol ?? "USDC";
  const keyServers = joinNames(post.operator_names);

  // Unlock on its own once the payment is final, or when a cached copy exists.
  const unlockRef = React.useRef(unlockMutation.mutate);
  unlockRef.current = unlockMutation.mutate;
  const readyToUnlock =
    !!status &&
    (status.unlocked || status.access_safe) &&
    !unlocked &&
    unlockMutation.isIdle;
  React.useEffect(() => {
    if (readyToUnlock) {
      unlockRef.current();
    }
  }, [readyToUnlock]);

  function renderAction() {
    if (unlocked) {
      return <UnlockedBody result={unlocked} />;
    }
    if (!canBuy) {
      return (
        <p className="text-xs text-muted-foreground">
          This post is sold on a paywall this app is not set up for.
        </p>
      );
    }
    if (statusQuery.isLoading || !status) {
      return statusQuery.isError ? (
        <ActionError
          message={errorText(statusQuery.error)}
          onRetry={() => void statusQuery.refetch()}
        />
      ) : (
        <Skeleton className="h-9 w-48 rounded-lg" />
      );
    }
    if (unlockMutation.isPending) {
      return (
        <Progress
          label={`Collecting keys from ${post.threshold} of ${post.operator_count} key servers…`}
        />
      );
    }
    if (unlockMutation.isError) {
      return (
        <ActionError
          message={errorText(unlockMutation.error)}
          onRetry={() => unlockMutation.mutate()}
        />
      );
    }
    if (buyMutation.isPending) {
      return (
        <Progress label="Paying from your account. This takes a few seconds." />
      );
    }
    if (status.access_latest && !status.access_safe) {
      return (
        <Progress label="Payment received. Waiting for it to be final on Base, usually a few minutes." />
      );
    }
    if (status.is_creator) {
      return (
        <p
          className="text-xs text-muted-foreground"
          data-testid="sealed-own-post"
        >
          Your post · {status.access_count}{" "}
          {status.access_count === 1 ? "buyer" : "buyers"}. Your copy is kept on
          the device you published from.
        </p>
      );
    }
    if (!status.listed) {
      return <p className="text-xs text-muted-foreground">Not for sale yet.</p>;
    }
    if (!status.active) {
      return (
        <p className="text-xs text-muted-foreground">
          The creator has closed sales.
        </p>
      );
    }
    return (
      <div className="flex flex-col items-start gap-2">
        <Button
          data-testid="sealed-buy"
          onClick={() => buyMutation.mutate(price)}
          size="sm"
        >
          <Lock />
          Unlock for {formatTokenAmount(price)} {symbol}
        </Button>
        {buyMutation.isError ? (
          <p className="text-xs text-destructive">
            {errorText(buyMutation.error)}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <article
      className="flex items-start gap-2.5 rounded-2xl px-1 pb-1 pt-4 sm:px-2"
      data-testid="sealed-post"
    >
      <UserAvatar
        avatarUrl={profile?.avatarUrl ?? null}
        className="!h-9 !w-9 shrink-0"
        displayName={displayName}
      />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span className="truncate text-sm font-semibold tracking-tight">
            {displayName}
          </span>
          <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 text-2xs font-medium text-muted-foreground">
            {unlocked ? (
              <LockOpen className="h-3 w-3" />
            ) : (
              <Lock className="h-3 w-3" />
            )}
            {formatTokenAmount(price)} {symbol}
          </span>
          {post.size !== null ? (
            <span className="text-xs text-muted-foreground/70">
              {formatBytes(post.size)}
            </span>
          ) : null}
        </div>
        {post.teaser ? (
          <div className="mt-0.5 text-sm text-foreground">
            <Markdown content={post.teaser} />
          </div>
        ) : null}
        <div className="mt-3 rounded-2xl border border-dashed border-border/70 bg-muted/20 p-3">
          {renderAction()}
        </div>
        <p
          className="mt-2 flex items-center gap-1 text-2xs text-muted-foreground/80"
          data-testid="sealed-key-servers"
        >
          <KeyRound className="h-3 w-3 shrink-0" />
          Unlocked by any {post.threshold} of {keyServers}. No single one can
          open it.
        </p>
      </div>
    </article>
  );
}

function Progress({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground">
      <Spinner className="h-4 w-4" />
      <span>{label}</span>
    </div>
  );
}

function ActionError({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="flex flex-col items-start gap-2">
      <p className="text-xs text-destructive">{message}</p>
      <Button onClick={onRetry} size="xs" variant="outline">
        Try again
      </Button>
    </div>
  );
}
