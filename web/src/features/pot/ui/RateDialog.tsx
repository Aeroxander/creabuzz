/**
 * The rate dialogs of the "Run the money" block. Change the daily rate: the rate now and the most allowed, read from the
 * chain when it opens, one box for the new rate, and before the press what it does (a lower rate at once, a higher one
 * announced first and applied after the wait, with the day). Apply the announced rate: once its wait is over, one press
 * sets it. What they say and send is `lib/runner-view.ts`; the press is the shared money dialog's (`PotDialog`).
 */

import type { ProjectNumbers } from "@creaton/core/pot/record/numbers.ts";
import { useQuery } from "@tanstack/react-query";
import { type RefObject, useId, useRef, useState } from "react";

import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";

import { potRead } from "../lib/pot-read";
import {
  applyRateAction,
  applyView,
  RATE_APPLIED,
  RATE_BARE,
  rateAction,
  rateView,
  readRunner,
  type RunnerRead,
} from "../lib/runner-view";
import { useFocusAfterRetry, useReadRetry } from "../use-read-retry";
import { PotDialog } from "./PotDialog";
import type { PotReady } from "./PotGate";

interface Props {
  numbers: ProjectNumbers;
  ready: PotReady;
  open: boolean;
  onClose: () => void;
  returnFocus: RefObject<HTMLElement | null>;
}

export function RateDialog({
  numbers,
  ready,
  open,
  onClose,
  returnFocus,
}: Props) {
  const treasury = numbers.contracts.treasury;
  // `open` is in the key: every opening reads the rate afresh, and a closed dialog's read is dropped (gcTime 0).
  const key = ["pot", "rate", treasury, ready.address, open];
  const reading = useQuery({
    queryKey: key,
    enabled: open,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: () => readRunner(potRead(), treasury),
  });
  const retry = useReadRetry(reading, key);
  const [text, setText] = useState("");
  const view = rateView({
    numbers,
    account: ready.address,
    read: reading.data,
    failed: retry.error !== null,
    text,
    now: Math.floor(Date.now() / 1000),
  });
  const box = useRef<HTMLInputElement>(null);
  // Try again found the rate: its button is gone, so focus goes to the new-rate box.
  useFocusAfterRetry(view.kind === "failed", retry, () => box.current);
  const id = useId();
  const ok = view.kind === "ready" ? view : null;

  const close = () => {
    setText("");
    onClose();
  };

  return (
    <PotDialog
      account={ready.address}
      action={rateAction(numbers.chainId, treasury)}
      calls={ok?.calls ?? null}
      chainId={numbers.chainId}
      confirmLabel={ok ? ok.confirm : RATE_BARE}
      description="Changing how much the allowance box fills each day"
      done={ok?.done ?? RATE_BARE}
      lookLabel="Look for your change"
      onClose={close}
      open={open}
      playMoney={numbers.playMoney}
      pot={numbers.key}
      problemAction="rate"
      returnFocus={returnFocus}
      testId="rate-dialog"
      title="Change the daily rate"
      wallet={ready.wallet}
    >
      {ok ? (
        <div className="flex flex-col gap-1">
          <label className="text-sm font-medium" htmlFor={`${id}-rate`}>
            New rate, in percent of the project's money a day
          </label>
          <Input
            aria-describedby={`${id}-now${ok.problem ? ` ${id}-problem` : ""}`}
            aria-invalid={ok.problem ? true : undefined}
            autoComplete="off"
            data-testid="rate-new"
            id={`${id}-rate`}
            inputMode="decimal"
            onChange={(event) => setText(event.target.value)}
            placeholder="For example: 0.05"
            ref={box}
            value={text}
          />
          {ok.problem ? (
            <p
              className="text-sm text-destructive"
              data-testid="rate-problem"
              id={`${id}-problem`}
              role="alert"
            >
              {ok.problem}
            </p>
          ) : null}
        </div>
      ) : null}
      {/* What arrives after the dialog opened (the rate now, what the new one does) is read out. */}
      <div aria-live="polite" className="flex flex-col gap-3">
        {view.kind === "reading" ? (
          <p
            className="text-sm text-muted-foreground"
            data-testid="rate-reading"
          >
            Reading the daily rate…
          </p>
        ) : view.kind === "failed" ? (
          <div className="flex flex-col gap-2" data-testid="rate-read-failed">
            <p className="text-sm">{view.text}</p>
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
        ) : (
          <>
            <p className="text-sm" data-testid="rate-now" id={`${id}-now`}>
              {view.current}
            </p>
            {view.terms ? (
              <p className="text-sm" data-testid="rate-terms">
                {view.terms}
              </p>
            ) : null}
            {view.replaces ? (
              <p className="text-sm" data-testid="rate-replaces">
                {view.replaces}
              </p>
            ) : null}
          </>
        )}
      </div>
    </PotDialog>
  );
}

/** Apply the announced higher rate, from what the block read; its press is on only once the wait is over. */
export function ApplyRateDialog({
  numbers,
  ready,
  read,
  open,
  onClose,
  returnFocus,
}: Props & { read: RunnerRead }) {
  const view = applyView({
    numbers,
    account: ready.address,
    read,
    now: Math.floor(Date.now() / 1000),
  });
  return (
    <PotDialog
      account={ready.address}
      action={applyRateAction(numbers.chainId, numbers.contracts.treasury)}
      calls={view?.calls ?? null}
      chainId={numbers.chainId}
      confirmLabel={view?.confirm ?? "Apply"}
      description="Setting the higher daily rate that was announced"
      done={RATE_APPLIED}
      lookLabel="Look for your change"
      onClose={onClose}
      open={open}
      playMoney={numbers.playMoney}
      pot={numbers.key}
      problemAction="rate"
      returnFocus={returnFocus}
      testId="apply-rate-dialog"
      title="Apply the announced rate"
      wallet={ready.wallet}
    >
      {view ? (
        <p className="text-sm" data-testid="apply-rate-words">
          {view.text}
        </p>
      ) : null}
    </PotDialog>
  );
}
