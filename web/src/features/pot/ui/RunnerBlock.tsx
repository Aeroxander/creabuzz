/**
 * "Run the money" on a project's Money card, for the account that runs the project: the last check-in and when the next
 * is due, what has built up in the allowance box, the daily rate and the door to new backing, read from the chain, and the
 * presses: Check in, Draw, open or close the door, change the daily rate, and apply an announced raise once its wait is
 * over. Who sees it and what it says is `lib/runner-view.ts`; this only draws it. Behind a quiet wallet gate: the card's
 * other gate (Back, or Your Shares) is the one that says what is missing, so no "Connect your wallet" is offered twice.
 */

import type { ProjectNumbers } from "@creaton/core/pot/record/numbers.ts";
import { useQuery } from "@tanstack/react-query";
import { type RefObject, useEffect, useId, useRef, useState } from "react";

import { Button } from "@/shared/ui/button";

import { focusLost } from "../lib/read-failure";
import { potRead } from "../lib/pot-read";
import {
  readRunner,
  RUNNER_UNREAD,
  runnerBlock,
  runnerView,
} from "../lib/runner-view";
import { useFocusAfterRetry, useReadRetry } from "../use-read-retry";
import { CheckInDialog } from "./CheckInDialog";
import { DoorDialog } from "./DoorDialog";
import { DrawDialog } from "./DrawDialog";
import { PotGate, type PotReady } from "./PotGate";
import { ApplyRateDialog, RateDialog } from "./RateDialog";

type Dialog = "check-in" | "draw" | "door" | "rate" | "apply";

/** Draw again once `at` (unix seconds) has passed, so a press that waits for that moment turns on without a reload. */
function useRenderAt(at: number | null) {
  const [, setPassed] = useState<number | null>(null);
  useEffect(() => {
    if (at === null) return;
    const ms = at * 1000 - Date.now();
    // A timer holds at most about 23 days; a wait (one time unit, 7 days on a real network) is shorter.
    if (ms <= 0 || ms > 2_000_000_000) return;
    const id = setTimeout(() => setPassed(at), ms + 250);
    return () => clearTimeout(id);
  }, [at]);
}

/** The figures and, for the runner alone, the presses. */
function Running({
  numbers,
  ready,
  presses,
  dialog,
  onOpen,
  onClose,
}: {
  numbers: ProjectNumbers;
  ready: PotReady;
  /** The runner alone gets the presses; a Pair's signer sees the figures only. */
  presses: boolean;
  dialog: Dialog | null;
  onOpen: (dialog: Dialog) => void;
  onClose: () => void;
}) {
  const treasury = numbers.contracts.treasury;
  const key = ["pot", "runner", treasury];
  const reading = useQuery({
    queryKey: key,
    staleTime: 10_000,
    retry: false,
    queryFn: () => readRunner(potRead(), treasury),
  });
  const retry = useReadRetry(reading, key);
  const checkIn = useRef<HTMLButtonElement>(null);
  const draw = useRef<HTMLButtonElement>(null);
  const door = useRef<HTMLButtonElement>(null);
  const rate = useRef<HTMLButtonElement>(null);
  const apply = useRef<HTMLButtonElement>(null);
  // The Apply press goes away once the raise is applied (or a lower rate drops it): focus then goes to the rate's press.
  const [applyBack] = useState<RefObject<HTMLElement | null>>(() => ({
    get current() {
      return apply.current ?? rate.current;
    },
  }));
  const figures = useRef<HTMLDListElement>(null);
  const offId = useId();
  const raiseId = useId();
  const failed = retry.error !== null;
  const pending = reading.data?.allowance.pending ?? null;
  // An announced raise still waiting: its Apply press turns on the moment the wait is over.
  useRenderAt(pending?.applicableAt ?? null);
  const hasRaise = pending !== null;
  const hadRaise = useRef(hasRaise);
  useEffect(() => {
    const had = hadRaise.current;
    hadRaise.current = hasRaise;
    if (had && !hasRaise && focusLost(document.activeElement, document.body))
      rate.current?.focus();
  }, [hasRaise]);
  // Try again found the figures: its button is gone, so focus goes to Check in (or the figures, for a Pair's signer).
  useFocusAfterRetry(failed, retry, () => checkIn.current ?? figures.current);
  if (failed)
    return (
      <div className="flex flex-col gap-2" data-testid="runner-read-failed">
        <p className="text-sm">{RUNNER_UNREAD}</p>
        <Button
          className="self-start"
          onClick={retry.retry}
          size="sm"
          type="button"
          variant="outline"
        >
          Try again
        </Button>
      </div>
    );
  if (!reading.data)
    return (
      <p
        className="text-sm text-muted-foreground"
        data-testid="runner-reading"
        role="status"
      >
        Reading the allowance…
      </p>
    );
  const read = reading.data;
  const view = runnerView({
    numbers,
    read,
    now: Math.floor(Date.now() / 1000),
  });
  return (
    <>
      <dl className="divide-y divide-border" ref={figures} tabIndex={-1}>
        {view.rows.map((row) => (
          <div
            className="flex items-baseline justify-between gap-3 py-1.5"
            key={row.key}
          >
            <dt className="text-sm text-muted-foreground">{row.label}</dt>
            <dd
              className="text-right text-sm font-semibold"
              data-testid={`runner-${row.key}`}
            >
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
      <p
        className="text-sm"
        data-overdue={view.overdue ? "yes" : "no"}
        data-testid="runner-lapse"
      >
        {view.lapse}
      </p>
      {view.raise ? (
        <p
          className="text-sm"
          data-due={view.raise.due ? "yes" : "no"}
          data-testid="runner-raise"
          id={raiseId}
        >
          {view.raise.text}
        </p>
      ) : null}
      {view.drawOff !== null ? (
        <p
          className="text-sm"
          data-testid={view.paused ? "runner-paused" : "runner-nothing"}
          id={offId}
        >
          {view.drawOff}
        </p>
      ) : null}
      {presses ? (
        <div className="flex flex-wrap gap-2">
          <Button
            data-testid="runner-check-in"
            onClick={() => onOpen("check-in")}
            ref={checkIn}
            type="button"
          >
            Check in
          </Button>
          <Button
            // Kept focusable when there is nothing to draw, so focus that comes back to it after a draw is not lost.
            aria-describedby={view.drawOff !== null ? offId : undefined}
            aria-disabled={!view.drawOn}
            data-testid="runner-draw"
            onClick={() => {
              if (view.drawOn) onOpen("draw");
            }}
            ref={draw}
            type="button"
            variant="outline"
          >
            Draw from the box
          </Button>
          <Button
            data-testid="runner-door-press"
            onClick={() => onOpen("door")}
            ref={door}
            type="button"
            variant="outline"
          >
            {view.door
              ? "Close the door to new backing"
              : "Open the door to new backing"}
          </Button>
          <Button
            data-testid="runner-rate-change"
            onClick={() => onOpen("rate")}
            ref={rate}
            type="button"
            variant="outline"
          >
            Change the daily rate
          </Button>
          {view.raise ? (
            <Button
              // Kept focusable while the wait runs, with the date as its description; it opens nothing until then.
              aria-describedby={raiseId}
              aria-disabled={!view.raise.due}
              data-testid="runner-apply"
              onClick={() => {
                if (view.raise?.due) onOpen("apply");
              }}
              ref={apply}
              type="button"
              variant="outline"
            >
              Apply the new rate
            </Button>
          ) : null}
          <CheckInDialog
            numbers={numbers}
            onClose={onClose}
            open={dialog === "check-in"}
            read={read}
            ready={ready}
            returnFocus={checkIn}
          />
          <DrawDialog
            numbers={numbers}
            onClose={onClose}
            open={dialog === "draw"}
            ready={ready}
            returnFocus={draw}
          />
          <DoorDialog
            numbers={numbers}
            onClose={onClose}
            open={dialog === "door"}
            read={read}
            ready={ready}
            returnFocus={door}
          />
          <RateDialog
            numbers={numbers}
            onClose={onClose}
            open={dialog === "rate"}
            ready={ready}
            returnFocus={rate}
          />
          <ApplyRateDialog
            numbers={numbers}
            onClose={onClose}
            open={dialog === "apply"}
            read={read}
            ready={ready}
            returnFocus={applyBack}
          />
        </div>
      ) : null}
    </>
  );
}

function RunnerFor({
  numbers,
  isFounder,
  ready,
  heading,
}: {
  numbers: ProjectNumbers;
  isFounder: boolean;
  ready: PotReady;
  heading: () => HTMLElement | null;
}) {
  // While a dialog is open the block stays for the account it was opened for: a wallet that switched account under it
  // then has the dialog's press say so, instead of the dialog vanishing.
  const [open, setOpen] = useState<{ dialog: Dialog; account: string } | null>(
    null,
  );
  const account = open?.account ?? ready.address;
  const block = runnerBlock({ numbers, account, isFounder });
  const titleId = useId();
  const shown = block.kind !== "none";
  const wasShown = useRef(shown);
  // The block went away (the wallet moved to an account that does not run the project): focus inside it goes to the
  // Money card's heading instead of falling to the page.
  useEffect(() => {
    const was = wasShown.current;
    wasShown.current = shown;
    if (was && !shown && focusLost(document.activeElement, document.body))
      heading()?.focus();
  }, [shown, heading]);
  if (block.kind === "none") return null;
  return (
    <section
      aria-labelledby={titleId}
      className="mt-4 flex flex-col gap-2 border-t border-border pt-4"
      data-testid="runner-block"
    >
      <h3 className="text-sm font-semibold" id={titleId}>
        Run the money
      </h3>
      {block.kind === "other-account" ? (
        <p className="text-sm" data-testid="runner-other-account">
          {block.text}
        </p>
      ) : (
        <>
          {block.kind === "pair" ? (
            <p className="text-sm" data-testid="runner-pair">
              {block.text}
            </p>
          ) : null}
          <Running
            dialog={open?.dialog ?? null}
            numbers={numbers}
            onClose={() => setOpen(null)}
            onOpen={(dialog) => setOpen({ dialog, account: ready.address })}
            presses={block.kind === "runner"}
            ready={{ address: account, wallet: ready.wallet }}
          />
        </>
      )}
    </section>
  );
}

/**
 * "Run the money" on the Money card. `isFounder`: the founder is looking, and is told when another account runs it.
 * `heading`: the card's heading, where focus goes when the block goes away under it.
 */
export function RunnerBlock({
  numbers,
  isFounder,
  heading,
}: {
  numbers: ProjectNumbers;
  isFounder: boolean;
  heading: () => HTMLElement | null;
}) {
  return (
    <PotGate chainId={numbers.chainId} quiet what="run this project's money">
      {(ready) => (
        <RunnerFor
          heading={heading}
          isFounder={isFounder}
          numbers={numbers}
          ready={ready}
        />
      )}
    </PotGate>
  );
}
