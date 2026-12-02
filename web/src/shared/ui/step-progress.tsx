import { Check } from "lucide-react";

import { cn } from "@/shared/lib/cn";

type StepState = "done" | "current" | "todo" | "attention";

export interface StepProgressItem {
  key: string;
  /** The short word the step goes by. */
  label: string;
  state: StepState;
  /** Whether the person has been to this step, so it can be gone back to; a step not yet reached is plain text. */
  reached: boolean;
}

/**
 * Where someone is in a form of several steps, and a way back to the ones they have been to: numbered circles joined by
 * a line, the current one bold, finished ones ticked, one that needs a second look marked. One list, read once: the
 * numbers and the line are decorative, each item is named by its label, with "done" or "needs attention" said in words.
 * On a phone the labels leave the row (they are still read) and the current step is said above the circles as "Step 2 of
 * 5 · Work".
 */
export function StepProgress({
  items,
  label,
  onGo,
  testId,
}: {
  items: readonly StepProgressItem[];
  /** Names the list for a screen reader, e.g. "Steps to start a contributor project". */
  label: string;
  onGo: (key: string) => void;
  testId?: string;
}) {
  const currentIndex = items.findIndex((item) => item.state === "current");
  const current = items[currentIndex];
  return (
    <nav aria-label={label} data-testid={testId}>
      {current ? (
        <p
          aria-hidden
          className="mb-2 text-sm font-semibold sm:hidden"
          data-testid="step-progress-phone"
        >
          Step {currentIndex + 1} of {items.length} · {current.label}
        </p>
      ) : null}
      <ol className="flex items-center">
        {items.map((item, index) => {
          const isCurrent = item.state === "current";
          const goes = item.reached && !isCurrent;
          const circle = (
            <span
              aria-hidden
              className={cn(
                "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold",
                isCurrent || item.state === "done"
                  ? "bg-primary text-primary-foreground"
                  : item.state === "attention"
                    ? "bg-amber-500/25 text-amber-900 dark:text-amber-100"
                    : "bg-foreground/10 text-foreground/70",
              )}
            >
              {item.state === "done" ? (
                <Check className="h-3.5 w-3.5" />
              ) : item.state === "attention" ? (
                "!"
              ) : (
                index + 1
              )}
            </span>
          );
          const text = (
            <span
              className={cn(
                "text-sm",
                isCurrent ? "font-bold" : "text-muted-foreground",
                // On a phone the line above the circles says where you are, so no label crowds the row.
                "max-sm:sr-only",
              )}
            >
              {item.label}
            </span>
          );
          const said =
            item.state === "done" ? (
              <span className="sr-only"> (done)</span>
            ) : item.state === "attention" ? (
              <span className="sr-only"> (needs attention)</span>
            ) : null;
          return (
            <li
              className={cn(
                "flex items-center",
                index < items.length - 1 && "flex-1",
              )}
              data-state={item.state}
              data-testid={`step-progress-${item.key}`}
              key={item.key}
            >
              {goes ? (
                <button
                  className="flex items-center gap-2 rounded-md focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-11 max-sm:min-w-11 max-sm:justify-center"
                  data-testid={`step-progress-go-${item.key}`}
                  onClick={() => onGo(item.key)}
                  type="button"
                >
                  {circle}
                  {text}
                  {said}
                </button>
              ) : (
                <span
                  aria-current={isCurrent ? "step" : undefined}
                  className="flex items-center gap-2 max-sm:min-h-11 max-sm:justify-center"
                >
                  {circle}
                  {text}
                  {said}
                </span>
              )}
              {index < items.length - 1 ? (
                <span
                  aria-hidden
                  className="mx-2 h-px min-w-3 flex-1 bg-border"
                />
              ) : null}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
