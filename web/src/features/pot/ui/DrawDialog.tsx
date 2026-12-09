/**
 * The Draw dialog of the "Run the money" block: what has built up in the allowance box and the daily rate, read from the
 * chain when it opens, one amount (everything built up, filled in) and one press that draws it to the account the wallet
 * shows. Right before sending, the box and the pause are read once more, and nothing is sent if the draw no longer fits.
 * What it shows and sends is `lib/runner-view.ts`; this only draws it.
 */

import type { ProjectNumbers } from "@creaton/core/pot/record/numbers.ts";
import { useQuery } from "@tanstack/react-query";
import { type RefObject, useId, useRef, useState } from "react";

import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";

import { potRead } from "../lib/pot-read";
import {
  DRAW_BARE,
  DRAW_LOOK,
  DRAWN,
  drawAction,
  drawRecheckBy,
  drawView,
  readRunner,
} from "../lib/runner-view";
import { pressable, useFocusAfterRetry, useReadRetry } from "../use-read-retry";
import { PotDialog } from "./PotDialog";
import type { PotReady } from "./PotGate";

export function DrawDialog({
  numbers,
  ready,
  open,
  onClose,
  returnFocus,
}: {
  numbers: ProjectNumbers;
  ready: PotReady;
  open: boolean;
  onClose: () => void;
  returnFocus: RefObject<HTMLElement | null>;
}) {
  const treasury = numbers.contracts.treasury;
  // `open` is in the key: every opening reads the box afresh, and a closed dialog's read is dropped (gcTime 0).
  const key = ["pot", "draw", treasury, ready.address, open];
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
  // Null until the person changes the amount: then everything built up is what is drawn.
  const [text, setText] = useState<string | null>(null);
  const view = drawView({
    numbers,
    account: ready.address,
    read: reading.data,
    failed: retry.error !== null,
    text,
  });
  const confirm = useRef<HTMLButtonElement>(null);
  // Try again found the box: its button is gone, so focus goes to the press (when there is something to draw).
  useFocusAfterRetry(view.kind === "failed", retry, () => pressable(confirm));
  const id = useId();
  const ok = view.kind === "ready" ? view : null;
  const amount = ok?.amount ?? null;

  const close = () => {
    setText(null);
    onClose();
  };

  return (
    <PotDialog
      account={ready.address}
      action={drawAction(numbers.chainId, treasury)}
      calls={ok?.calls ?? null}
      chainId={numbers.chainId}
      confirmLabel={ok ? ok.confirm : DRAW_BARE}
      confirmRef={confirm}
      description="Taking money from the allowance box"
      done={DRAWN}
      lookLabel={DRAW_LOOK}
      onClose={close}
      open={open}
      playMoney={numbers.playMoney}
      pot={numbers.key}
      problemAction="draw"
      recheck={
        amount !== null ? drawRecheckBy(potRead(), numbers, amount) : undefined
      }
      returnFocus={returnFocus}
      testId="draw-dialog"
      title="Draw from the allowance"
      wallet={ready.wallet}
    >
      {ok ? (
        <div className="flex flex-col gap-1">
          <label className="text-sm font-medium" htmlFor={`${id}-amount`}>
            How many dollars?
          </label>
          <Input
            aria-describedby={`${id}-intro${ok.problem ? ` ${id}-problem` : ""}`}
            aria-invalid={ok.problem ? true : undefined}
            autoComplete="off"
            data-testid="draw-amount"
            id={`${id}-amount`}
            inputMode="decimal"
            onChange={(event) => setText(event.target.value)}
            value={text ?? ok.filled}
          />
          {ok.problem ? (
            <p
              className="text-sm text-destructive"
              data-testid="draw-amount-problem"
              id={`${id}-problem`}
              role="alert"
            >
              {ok.problem}
            </p>
          ) : null}
        </div>
      ) : null}
      {/* What arrives after the dialog opened (the box, the terms, a pause) is read out. */}
      <div aria-live="polite" className="flex flex-col gap-3">
        {view.kind === "reading" ? (
          <p
            className="text-sm text-muted-foreground"
            data-testid="draw-reading"
          >
            Reading the allowance box…
          </p>
        ) : view.kind === "failed" ? (
          <div className="flex flex-col gap-2" data-testid="draw-read-failed">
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
            <p className="text-sm" data-testid="draw-box" id={`${id}-intro`}>
              {view.intro}
            </p>
            <p
              className="text-sm text-muted-foreground"
              data-testid="draw-rate"
            >
              {view.rate}
            </p>
            {view.paused ? (
              <p className="text-sm" data-testid="draw-paused">
                {view.paused}
              </p>
            ) : null}
            {view.terms ? (
              <p className="text-sm" data-testid="draw-terms">
                {view.terms}
              </p>
            ) : null}
          </>
        )}
      </div>
    </PotDialog>
  );
}
