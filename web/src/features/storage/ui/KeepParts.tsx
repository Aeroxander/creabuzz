/**
 * The keep dialog's parts that only draw what `lib/keep-view.ts` decided: the price before anything is sent (with the
 * files already kept and the play-dollar balance), what a run came to (kept so far, the problem, what is left, or the
 * sentence once every file is kept), and the one press.
 */

import { useEffect, useLayoutEffect, useRef } from "react";

import { Button } from "@/shared/ui/button";

import { focusLost } from "../../pot/lib/read-failure";
import {
  allKeptSentence,
  balanceSentence,
  doneSentence,
  fileCountSentence,
  KEEP_UNCHECKED,
  KEPT_ALREADY,
  KEPT_SO_FAR,
  leftSentence,
  TECHNICAL_DETAILS,
  TRY_AGAIN,
  walletAsksSentence,
} from "../lib/keep-copy";
import {
  doneHeadline,
  type KeptFileLine,
  keptFiles,
  pressView,
  priceLine,
  retryOffered,
  technicalLines,
} from "../lib/keep-view";
import type { useKeepStored } from "../use-keep-stored";

type Keep = ReturnType<typeof useKeepStored>;

function KeptList({
  heading,
  lines,
  testId,
}: {
  heading: string;
  lines: KeptFileLine[];
  testId: string;
}) {
  if (lines.length === 0) return null;
  return (
    <div className="flex flex-col gap-1" data-testid={testId}>
      <p className="text-sm font-semibold">{heading}</p>
      <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-sm text-muted-foreground">
        {lines.map((line) => (
          <li key={line.key}>{line.text}</li>
        ))}
      </ul>
    </div>
  );
}

/** The price, before anything is sent: what it costs, until when, how many files, what is kept already, the balance. */
export function KeepPrice({ keep }: { keep: Keep }) {
  const { quote, files, terms } = keep;
  const price = useRef<HTMLDivElement>(null);
  const failed = keep.readProblem !== null;
  const wasFailed = useRef(failed);
  const retryPress = useRef<HTMLButtonElement>(null);
  // A read failed under the person's focus (a press turned off by it, or a part that went away): focus goes to Try
  // again, the one thing left to do. Before paint, while the focused press is still where focus is.
  useLayoutEffect(() => {
    if (!failed) return;
    const active = document.activeElement;
    if (
      focusLost(active, document.body) ||
      (active instanceof HTMLButtonElement && active.disabled)
    )
      retryPress.current?.focus();
  }, [failed]);
  // Try again found the answer: its button is gone, so focus goes to the price in its place, not to the page.
  useEffect(() => {
    const was = wasFailed.current;
    wasFailed.current = failed;
    if (was && !failed && focusLost(document.activeElement, document.body))
      price.current?.focus();
  });
  if (keep.readProblem)
    return (
      <div className="flex flex-col gap-2">
        <p
          className="text-sm text-destructive"
          data-testid="keep-read-problem"
          role="alert"
        >
          {keep.readProblem}
        </p>
        {retryOffered(keep.readProblem) ? (
          <Button
            // Kept focusable while the read runs again; a second press does nothing.
            aria-disabled={keep.retrying}
            className="self-start"
            data-testid="keep-retry"
            onClick={() => {
              if (!keep.retrying) keep.retry();
            }}
            ref={retryPress}
            size="sm"
            type="button"
            variant="outline"
          >
            {TRY_AGAIN}
          </Button>
        ) : null}
      </div>
    );
  if (keep.loading || !quote || !files || !terms) return null;
  const nothingLeft = quote.files.length === 0;
  const keptEnds = keep.keptBefore.map((k) => k.until);
  // After a run stopped part-way, what is kept is listed with the run's result instead.
  const finishing =
    keep.phase === "stopped" &&
    keep.opened.length + keep.alreadyKept.length > 0;
  return (
    <div
      className="flex flex-col gap-2 outline-hidden"
      ref={price}
      tabIndex={-1}
    >
      <p className="text-sm font-semibold" data-testid="keep-price">
        {nothingLeft
          ? keep.unchecked
            ? KEEP_UNCHECKED
            : allKeptSentence(Math.min(...keptEnds))
          : priceLine(quote, keep.keptBefore)}
      </p>
      {nothingLeft ? null : (
        <>
          <p className="text-sm" data-testid="keep-file-count">
            {fileCountSentence(quote.files.length, files.length)}
          </p>
          <p className="text-sm" data-testid="keep-wallet-asks">
            {walletAsksSentence(quote.files.length)}
          </p>
        </>
      )}
      {finishing ? null : (
        <KeptList
          heading={KEPT_ALREADY}
          lines={keptFiles({ files, keptBefore: keep.keptBefore })}
          testId="keep-kept-before"
        />
      )}
      {keep.balance === null ? null : (
        <p className="text-sm" data-testid="keep-balance">
          {balanceSentence(keep.balance)}
        </p>
      )}
      {nothingLeft ? null : (
        <details
          className="text-xs text-muted-foreground"
          data-testid="keep-technical"
        >
          <summary className="cursor-pointer select-none font-medium max-sm:py-3.5">
            {TECHNICAL_DETAILS}
          </summary>
          <ul className="m-0 mt-1 flex list-none flex-col gap-1 p-0">
            {technicalLines({ files, quote, terms }).map((line) => (
              <li className="break-words" key={line}>
                {line}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** What a run came to: the problem it stopped with and what it kept, or, once every file is kept, until when. */
export function KeepResult({ keep }: { keep: Keep }) {
  const done = useRef<HTMLDivElement>(null);
  const isDone = keep.phase === "done";
  // The press is gone once every file is kept: focus goes to the sentence in its place, not to the page.
  useEffect(() => {
    if (isDone && focusLost(document.activeElement, document.body))
      done.current?.focus();
  }, [isDone]);
  const files = keep.files ?? [];
  if (isDone)
    return (
      <div
        className="flex flex-col gap-1 outline-hidden"
        data-testid="keep-done"
        ref={done}
        tabIndex={-1}
      >
        <p className="text-sm font-semibold" data-testid="keep-done-until">
          {doneHeadline(files, keep.keptBefore) ?? ""}
        </p>
        <p className="text-sm">
          {doneSentence(keep.opened.length, keep.alreadyKept.length)}
        </p>
      </div>
    );
  const stopped = keep.phase === "stopped";
  return (
    <>
      {stopped ? (
        <KeptList
          heading={KEPT_SO_FAR}
          lines={keptFiles({
            files,
            keptBefore: keep.keptBefore,
            opened: keep.opened,
            alreadyKept: keep.alreadyKept,
          })}
          testId="keep-kept-so-far"
        />
      ) : null}
      {/* The run's "couldn't read" is the read problem above it again: said once. */}
      {keep.problem && keep.problem !== keep.readProblem ? (
        <p
          className="text-sm text-destructive"
          data-testid="keep-problem"
          role="alert"
        >
          {keep.problem}
        </p>
      ) : null}
      {stopped &&
      keep.left.length > 0 &&
      keep.opened.length + keep.alreadyKept.length > 0 ? (
        <p className="text-sm" data-testid="keep-left">
          {leftSentence(keep.left.length)}
        </p>
      ) : null}
    </>
  );
}

/** The one press: keep at the price shown, or finish what a stopped run left. */
export function KeepPress({ keep, held }: { keep: Keep; held: boolean }) {
  const view = pressView({
    phase: keep.phase,
    loading: keep.loading,
    readProblem: keep.readProblem,
    quote: keep.quote,
    balance: keep.balance,
    held,
    keptSoFar: keep.opened.length + keep.alreadyKept.length,
    unchecked: keep.unchecked,
    settling: keep.settling,
  });
  if (view.kind === "none") return null;
  const press = () => {
    if (!view.enabled) return;
    if (view.kind === "finish") keep.finish();
    else keep.start();
  };
  return (
    <div className="flex flex-col gap-2">
      {view.short ? (
        <p className="text-sm text-destructive" data-testid="keep-short">
          {view.short}
        </p>
      ) : null}
      <Button
        // Kept focusable while a run goes, so a keyboard does not lose its place; a press then does nothing.
        aria-disabled={view.busy}
        className="self-start"
        data-testid="keep-press"
        data-kind={view.kind}
        disabled={!view.enabled && !view.busy}
        onClick={press}
        type="button"
      >
        {view.label}
      </Button>
    </div>
  );
}
