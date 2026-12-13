import { Lock } from "lucide-react";
import { lazy, Suspense, useId } from "react";

import { soldNetwork } from "@/features/access/lib/access-network";

import { OPENING_SECONDS } from "../lib/private-choice";
import { openingWords, PRIVATE_COPY } from "../lib/private-copy";
import type { VideoDraftControls } from "../use-video-draft";

// The price, the project and the wallet: loaded only when a private video is chosen on a build that sells.
const SaleFields = lazy(() =>
  import("./SaleFields").then((m) => ({ default: m.SaleFields })),
);

/**
 * "Private video" and, when it is on, how much of the start everyone may watch free, and (on a build that sells) the price to
 * watch. It applies to the next video picked, so it is fixed (and said so by being disabled) while a video is being made or
 * waits to be posted.
 */
export function PrivateChoice({
  controls,
  testId,
}: {
  controls: VideoDraftControls;
  testId: string;
}) {
  const hint = useId();
  const locked = controls.draft.step !== "idle";
  const { on, openingSeconds } = controls.choice;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      <label className="flex items-center gap-1.5 font-semibold text-primary-ink max-sm:min-h-11">
        <input
          aria-describedby={on ? hint : undefined}
          checked={on}
          data-testid={`${testId}-private`}
          disabled={locked}
          onChange={(e) => controls.setPrivate(e.target.checked)}
          type="checkbox"
        />
        <Lock aria-hidden className="h-3.5 w-3.5" />
        {PRIVATE_COPY.choice}
      </label>
      {on ? (
        <>
          <label className="flex items-center gap-1.5 text-muted-foreground">
            {PRIVATE_COPY.opening}
            <select
              className="rounded-md border border-border bg-transparent px-1.5 py-0.5 text-xs text-foreground disabled:opacity-50"
              data-testid={`${testId}-private-opening`}
              disabled={locked}
              onChange={(e) => controls.setOpening(Number(e.target.value))}
              value={openingSeconds}
            >
              {OPENING_SECONDS.map((seconds) => (
                <option key={seconds} value={seconds}>
                  {openingWords(seconds)}
                </option>
              ))}
            </select>
          </label>
          <span
            className="basis-full text-muted-foreground"
            data-testid={`${testId}-private-hint`}
            id={hint}
          >
            {PRIVATE_COPY.choiceHint} {PRIVATE_COPY.keptHere}
          </span>
          {soldNetwork() !== null ? (
            <Suspense fallback={null}>
              <SaleFields controls={controls} locked={locked} testId={testId} />
            </Suspense>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
