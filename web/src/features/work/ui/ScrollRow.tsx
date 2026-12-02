/**
 * A row that scrolls sideways inside itself on a narrow screen: a fade with an arrow at an edge says more is off to that
 * side, and what is in the row stays reachable by keyboard and screen reader whatever is scrolled. Wider than
 * `wideFrom` the row wraps instead.
 */

import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  type HTMLAttributes,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import { cn } from "@/shared/lib/cn";

export function ScrollRow({
  children,
  className,
  rowClassName,
  watch,
  ...props
}: Omit<HTMLAttributes<HTMLDivElement>, "onScroll"> & {
  children: ReactNode;
  /** On the wrapper. */
  className?: string;
  /** On the scrolling row. */
  rowClassName?: string;
  /** Changes when the row's contents or the chosen one change: the chosen one is scrolled into view. */
  watch?: unknown;
}) {
  const row = useRef<HTMLDivElement | null>(null);
  const [overflow, setOverflow] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const el = row.current;
    if (!el) return;
    const left = el.scrollLeft > 2;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setOverflow((was) =>
      was.left === left && was.right === right ? was : { left, right },
    );
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-run when what is chosen or shown changes
  useEffect(() => {
    const el = row.current;
    const chosen = el?.querySelector<HTMLElement>(
      '[aria-selected="true"], [aria-pressed="true"]',
    );
    // Sideways only: scrolling the page to the row would move someone who is reading further down.
    if (el && chosen) {
      const start = chosen.offsetLeft;
      const end = start + chosen.offsetWidth;
      if (start < el.scrollLeft) el.scrollLeft = Math.max(0, start - 16);
      else if (end > el.scrollLeft + el.clientWidth)
        el.scrollLeft = end - el.clientWidth + 16;
    }
    measure();
  }, [watch, measure]);
  useEffect(() => {
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure]);
  return (
    <div className={cn("relative min-w-0", className)}>
      <div
        className={cn("[scrollbar-width:none]", rowClassName)}
        onScroll={measure}
        ref={row}
        {...props}
      >
        {children}
      </div>
      {/* Decorative: the row's own controls stay reachable by keyboard and screen reader whatever is scrolled. */}
      {overflow.left ? (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-0 flex w-8 items-center bg-gradient-to-r from-background to-transparent lg:hidden"
          data-testid="work-row-more-left"
        >
          <ChevronLeft className="h-4 w-4 text-muted-foreground" />
        </span>
      ) : null}
      {overflow.right ? (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 right-0 flex w-8 items-center justify-end bg-gradient-to-l from-background to-transparent lg:hidden"
          data-testid="work-row-more-right"
        >
          <ChevronRight className="h-4 w-4 text-muted-foreground" />
        </span>
      ) : null}
    </div>
  );
}
