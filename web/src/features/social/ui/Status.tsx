import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** An empty timeline or page: what is missing and what to do about it. */
export function EmptyState({
  title,
  children,
  testId,
  icon: Icon,
  action,
}: {
  title: string;
  children?: ReactNode;
  testId?: string;
  /** A glyph above the title, decorative. */
  icon?: LucideIcon;
  /** The one thing to do next, a button or a link. */
  action?: ReactNode;
}) {
  return (
    <div
      className="mx-auto max-w-sm px-6 py-14 text-center"
      data-testid={testId}
    >
      {Icon ? (
        <Icon aria-hidden className="mx-auto mb-2 h-6 w-6 text-primary-ink" />
      ) : null}
      <h2 className="text-xl font-bold text-black dark:text-white">{title}</h2>
      {children ? (
        <p className="mt-2 text-sm text-black/60 dark:text-muted-foreground">
          {children}
        </p>
      ) : null}
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}

function SkeletonRow() {
  return (
    <div className="flex gap-3 border-b border-black/10 px-4 py-3 dark:border-white/10">
      <div className="h-10 w-10 shrink-0 animate-pulse rounded-full bg-black/10 dark:bg-white/10" />
      <div className="flex-1 space-y-2 pt-1">
        <div className="h-3 w-40 animate-pulse rounded bg-black/10 dark:bg-white/10" />
        <div className="h-3 w-full animate-pulse rounded bg-black/10 dark:bg-white/10" />
        <div className="h-3 w-2/3 animate-pulse rounded bg-black/10 dark:bg-white/10" />
      </div>
    </div>
  );
}

export function TimelineSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading posts" role="status">
      {["a", "b", "c", "d"].map((k) => (
        <SkeletonRow key={k} />
      ))}
    </div>
  );
}

/**
 * Said above a list when one of its reads failed and the rest loaded: what is missing, and a retry. The list stays on
 * screen; this keeps a partial list from passing for the whole one.
 */
export function PartialFailure({
  children,
  onRetry,
  testId,
}: {
  children: ReactNode;
  onRetry: () => void;
  testId: string;
}) {
  return (
    <p
      className="border-b border-black/10 px-4 py-2 text-xs text-amber-700 dark:border-white/10 dark:text-amber-300"
      data-testid={testId}
      role="status"
    >
      {children}{" "}
      <button
        className="font-semibold underline"
        onClick={onRetry}
        type="button"
      >
        Try again
      </button>
    </p>
  );
}
