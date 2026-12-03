import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/shared/lib/cn";

/**
 * Where there is nothing yet: one title, one muted line that says what to do, and at most one action (pass a `Button`,
 * outline unless it is the page's next step). It says what the person can do alone; it is not an apology.
 */
export function EmptyState({
  title,
  line,
  action,
  icon: Icon,
  bare = false,
  className,
  testId,
}: {
  title: string;
  line?: string;
  /** The one thing to do next, as a button or a link. */
  action?: ReactNode;
  /** A mint-ink glyph at the top of the pane, decorative. */
  icon?: LucideIcon;
  /** No pane, for use inside a card that is already one (a second pane would double the border and the inset). */
  bare?: boolean;
  className?: string;
  testId?: string;
}) {
  return (
    <div
      className={cn(
        bare
          ? "flex flex-col items-start gap-1"
          : "glass flex flex-col items-start gap-1 rounded-2xl border p-4",
        className,
      )}
      data-testid={testId}
    >
      {Icon ? (
        <Icon aria-hidden className="mb-1 h-6 w-6 text-primary-ink" />
      ) : null}
      <p className="text-base font-medium">{title}</p>
      {line ? <p className="text-sm text-muted-foreground">{line}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
