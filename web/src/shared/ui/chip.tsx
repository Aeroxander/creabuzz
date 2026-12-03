import type { LucideIcon } from "lucide-react";
import type * as React from "react";

import { cn } from "@/shared/lib/cn";

/** Tones are theme tokens: mint for done, amber for a warning, a pastel red for a risk, a white tint for a fact. */
const tones = {
  neutral: "bg-foreground/10 text-foreground",
  success: "bg-primary/20 text-primary-ink",
  warning: "bg-warn/20 text-warn",
  info: "bg-foreground/10 text-foreground",
  danger: "bg-danger-fill/20 text-danger-ink dark:bg-danger-fill/55",
} as const;

export type ChipTone = keyof typeof tones;

/**
 * A short fact in a pill: a rule, a status, an amount or a date. One line, sentence case, no full stop. Use it where a
 * sentence would say one thing; a sentence that needs a reason stays a sentence.
 */
export function Chip({
  icon: Icon,
  tone = "neutral",
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & {
  icon?: LucideIcon;
  tone?: ChipTone;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium",
        tones[tone],
        className,
      )}
      {...props}
    >
      {Icon ? <Icon aria-hidden className="h-3.5 w-3.5 shrink-0" /> : null}
      {children}
    </span>
  );
}
