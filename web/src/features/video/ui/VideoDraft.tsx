import { useBlocker } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef } from "react";

import { Button } from "@/shared/ui/button";
import { TechnicalDetails } from "@/shared/ui/technical-details";

import { videoWorking } from "../lib/draft-state";
import { PRIVATE_COPY, privateReadyWords } from "../lib/private-copy";
import { SALE_COPY, SALE_STEP_WORDS } from "../lib/sale-copy";
import {
  announceStep,
  preparingWords,
  uploadingWords,
  VIDEO_COPY,
} from "../lib/video-copy";
import type { VideoDraftControls } from "../use-video-draft";

/**
 * Asks before the page is left while a video is being prepared or uploaded, or is ready and not yet posted: leaving
 * throws it away. Mounted only then.
 */
function LeaveGuard() {
  useBlocker({
    shouldBlockFn: () => !window.confirm(VIDEO_COPY.leave),
    enableBeforeUnload: true,
  });
  return null;
}

/**
 * The video in a post being written: how far its preparing and upload have got (with Cancel), the poster once it is
 * ready (with Remove), or what went wrong (with "Try again" after a failed upload, and the original file offered when
 * the server can take it).
 *
 * The line on screen shows every percent; screen readers hear only each tenth, politely.
 *
 * Focus: the buttons here come and go as the draft moves on. When the one that had focus goes, focus moves to the
 * button that took its place (Cancel while working, Remove once ready, the first offer after a failure); when the
 * whole box goes (Cancel or Remove), `onGone` lets the composer put focus back on "Add a video". Focus is only moved
 * when it was in this box, never taken from someone typing.
 */
export function VideoDraft({
  controls,
  testId,
  onGone,
}: {
  controls: VideoDraftControls;
  testId: string;
  /** Called when Cancel or Remove is pressed here, so the composer can take focus as the box goes. */
  onGone?: () => void;
}) {
  const { draft, preview, hidden } = controls;
  const box = useRef<HTMLDivElement | null>(null);
  const hadFocus = useRef(false);
  const cancelButton = useRef<HTMLButtonElement | null>(null);
  const removeButton = useRef<HTMLButtonElement | null>(null);
  const originalButton = useRef<HTMLButtonElement | null>(null);
  const retryButton = useRef<HTMLButtonElement | null>(null);

  const step = draft.step;
  // Which buttons a failure shows: a change between failures moves focus too.
  const failedOffers =
    draft.step === "failed"
      ? `${draft.retryUpload}-${draft.canPostOriginal}`
      : "";
  // Whether focus is in this box. A press elsewhere moves focus out; a button that goes from under the focus leaves it
  // nowhere, which still counts as in.
  const shown = draft.step !== "idle";
  useEffect(() => {
    const element = box.current;
    if (!shown || !element) return;
    const into = () => {
      hadFocus.current = true;
    };
    const out = (event: FocusEvent) => {
      const to = event.relatedTarget as Node | null;
      if (to && !element.contains(to)) hadFocus.current = false;
    };
    element.addEventListener("focusin", into);
    element.addEventListener("focusout", out);
    return () => {
      element.removeEventListener("focusin", into);
      element.removeEventListener("focusout", out);
    };
  }, [shown]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the buttons shown change, which `step` and `failedOffers` name.
  useLayoutEffect(() => {
    if (!hadFocus.current) return;
    const now = document.activeElement;
    if (now !== null && now !== document.body) return;
    const target =
      step === "preparing" || step === "uploading" || step === "postingOriginal"
        ? cancelButton.current
        : step === "ready"
          ? removeButton.current
          : step === "failed"
            ? (retryButton.current ??
              originalButton.current ??
              removeButton.current)
            : null;
    target?.focus();
  }, [step, failedOffers]);

  if (draft.step === "idle") return null;

  const working =
    draft.step === "preparing"
      ? {
          shown: preparingWords(draft.percent),
          heard: preparingWords(announceStep(draft.percent)),
          percent: draft.percent,
        }
      : draft.step === "uploading" || draft.step === "postingOriginal"
        ? {
            shown: uploadingWords(draft.done, draft.total),
            heard: uploadingWords(draft.done, draft.total),
            percent:
              draft.total > 0
                ? Math.round((100 * draft.done) / draft.total)
                : 0,
          }
        : null;
  const gone = (leave: () => void) => () => {
    onGone?.();
    leave();
  };

  return (
    <div
      className="my-2 flex flex-col gap-2 rounded-xl border border-foreground/10 p-3"
      data-testid={`${testId}-video`}
      ref={box}
    >
      {videoWorking(draft) || draft.step === "ready" ? <LeaveGuard /> : null}
      {preview ? (
        <img
          alt={VIDEO_COPY.poster}
          className="max-h-48 w-fit rounded-lg object-contain"
          data-testid={`${testId}-video-poster`}
          src={preview}
        />
      ) : null}
      {working ? (
        <>
          <div className="flex items-center justify-between gap-3">
            <p
              aria-hidden
              className="text-sm tabular-nums text-foreground"
              data-testid={`${testId}-video-progress`}
            >
              {working.shown}
            </p>
            <Button
              aria-label={VIDEO_COPY.cancelName}
              data-testid={`${testId}-video-cancel`}
              onClick={gone(controls.cancel)}
              ref={cancelButton}
              size="sm"
              type="button"
              variant="outline"
            >
              {VIDEO_COPY.cancel}
            </Button>
          </div>
          <div
            aria-hidden
            className="h-1.5 overflow-hidden rounded-full bg-foreground/10"
          >
            <div
              className="h-full rounded-full bg-primary motion-safe:transition-[width] motion-safe:duration-300 motion-reduce:transition-none"
              style={{ width: `${working.percent}%` }}
            />
          </div>
          {draft.step === "preparing" ? (
            <p
              className="text-xs text-foreground/70"
              data-testid={`${testId}-video-keep-open`}
            >
              {hidden ? VIDEO_COPY.paused : VIDEO_COPY.keepOpen}
            </p>
          ) : null}
        </>
      ) : null}
      <p
        aria-live="polite"
        className={working ? "sr-only" : "text-sm text-foreground"}
        data-testid={`${testId}-video-status`}
        role="status"
      >
        {working
          ? working.heard
          : draft.step === "ready"
            ? controls.saleStep !== null
              ? SALE_STEP_WORDS[controls.saleStep]
              : draft.video.kind === "plain"
                ? VIDEO_COPY.originalReady
                : controls.forSale
                  ? `${SALE_COPY.ready} ${PRIVATE_COPY.keptHere}`
                  : controls.sealedOpening !== null
                    ? privateReadyWords(controls.sealedOpening)
                    : VIDEO_COPY.ready
            : ""}
      </p>
      {controls.saleLive ? (
        <p
          className="text-sm text-foreground"
          data-testid={`${testId}-video-live`}
          role="status"
        >
          {SALE_COPY.live}
        </p>
      ) : null}
      {controls.saleNote ? (
        <p
          className="text-sm text-foreground"
          data-testid={`${testId}-video-sale-note`}
          role="status"
        >
          {controls.saleNote}
        </p>
      ) : null}
      {draft.step === "failed" ? (
        <>
          <p
            className="text-sm text-red-600 dark:text-red-400"
            data-testid={`${testId}-video-problem`}
            role="alert"
          >
            {draft.problem.text}
          </p>
          <TechnicalDetails
            detail={draft.problem.detail}
            testId={`${testId}-video-problem-details`}
          />
        </>
      ) : null}
      {draft.step === "ready" || draft.step === "failed" ? (
        <div className="flex flex-wrap gap-2">
          {draft.step === "failed" && draft.retryUpload ? (
            <Button
              aria-label={VIDEO_COPY.tryAgainName}
              data-testid={`${testId}-video-retry`}
              onClick={controls.retryUpload}
              ref={retryButton}
              size="sm"
              type="button"
            >
              {VIDEO_COPY.tryAgain}
            </Button>
          ) : null}
          {draft.step === "failed" && draft.canPostOriginal ? (
            <Button
              data-testid={`${testId}-video-original`}
              onClick={controls.postOriginal}
              ref={originalButton}
              size="sm"
              type="button"
            >
              {VIDEO_COPY.postOriginal}
            </Button>
          ) : null}
          <Button
            data-testid={`${testId}-video-remove`}
            disabled={controls.selling || controls.saleLive}
            onClick={gone(controls.remove)}
            ref={removeButton}
            size="sm"
            type="button"
            variant="outline"
          >
            {VIDEO_COPY.remove}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
