/**
 * The Take out dialog: what a person reads before the one press. It reads the chain when it opens (and again when the part
 * changes): what the account holds, what taking out gives now, what it keeps, and the call made from that quote with its
 * guard. Right before sending, what is held is read once more, and nothing is sent if it changed. What it shows and sends
 * is decided by `lib/take-out-view.ts`; this only draws it. It is open to anyone who holds Shares, whatever the door, the
 * investing switch or the project's state.
 */

import { rememberStep } from "@creaton/core/pot/holding/own-history.ts";
import type { MoneyTarget } from "@creaton/core/pot/holding/target.ts";
import {
  PORTION_WORDS,
  type Portion,
  readTakeOut,
} from "@creaton/core/pot/holding/takeout-read.ts";
import { useQuery } from "@tanstack/react-query";
import { type RefObject, useId, useRef, useState } from "react";

import { Button } from "@/shared/ui/button";

import { potRead } from "../lib/pot-read";
import {
  PORTIONS,
  TAKE_OUT_CONFIRM_BARE,
  TAKE_OUT_LOOK,
  TAKEN_OUT,
  takeOutAction,
  takeOutLandedBy,
  takeOutPortionsShown,
  takeOutRecheck,
  takeOutView,
} from "../lib/take-out-view";
import { stepToRemember } from "../lib/your-shares-view";
import { pressable, useFocusAfterRetry, useReadRetry } from "../use-read-retry";
import { PotDialog } from "./PotDialog";
import type { PotReady } from "./PotGate";

export function TakeOutDialog({
  target,
  ready,
  open,
  onClose,
  returnFocus,
  dueSecs,
}: {
  target: MoneyTarget;
  ready: PotReady;
  open: boolean;
  onClose: () => void;
  returnFocus: RefObject<HTMLElement | null>;
  /** The record's limit on how long a task's money can stay set aside; null when it has none. */
  dueSecs: number | null;
}) {
  const [portion, setPortion] = useState<Portion>("all");
  // The person chose a part in this opening: the choice stays on screen while that part is read.
  const [chosen, setChosen] = useState(false);
  const name = useId();
  // `open` is in the key: closing moves the dialog off the open read, which then has no one watching it and is dropped
  // (gcTime 0). Every opening starts with no figures and no press until its own read arrives.
  const key = [
    "pot",
    "take-out",
    target.treasury,
    portion,
    ready.address,
    open,
  ];
  const reading = useQuery({
    queryKey: key,
    enabled: open,
    // What taking out gives is read afresh every time the dialog opens, and never kept for the next one.
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: () =>
      readTakeOut(potRead(), target, "backer", portion, ready.address),
  });
  const retry = useReadRetry(reading, key);
  const view = takeOutView({ read: reading.data, error: retry.error, dueSecs });
  const confirm = useRef<HTMLButtonElement>(null);
  // Try again found the figures: its button is gone, so focus goes to the press they made (when there is one to make).
  useFocusAfterRetry(view.kind === "failed", retry, () => pressable(confirm));
  const ok = view.kind === "ready" ? view : null;
  const showPortions = takeOutPortionsShown(view, chosen);

  // Closing forgets the part, so the next opening starts from "All of it".
  const close = () => {
    setPortion("all");
    setChosen(false);
    onClose();
  };

  return (
    <PotDialog
      account={ready.address}
      action={takeOutAction(target.chainId, target.treasury)}
      calls={ok ? ok.calls : null}
      chainId={target.chainId}
      confirmRef={confirm}
      confirmLabel={ok ? ok.confirm : TAKE_OUT_CONFIRM_BARE}
      description="Taking your Shares out of this project"
      detail={ok?.detail}
      done={TAKEN_OUT}
      landed={takeOutLandedBy(potRead(), target)}
      lookLabel={TAKE_OUT_LOOK}
      onClose={close}
      onLanded={(txHash, landedDetail) => {
        const step = stepToRemember({
          kind: "take-out",
          project: target.key,
          shown: ok,
          txHash,
          landedDetail,
          at: Math.floor(Date.now() / 1000),
        });
        if (step) rememberStep(ready.address, step);
      }}
      open={open}
      pot={target.key}
      playMoney={target.playMoney}
      problemAction="take-out"
      recheck={
        ok
          ? takeOutRecheck(potRead(), target, ready.address, ok.held)
          : undefined
      }
      returnFocus={returnFocus}
      testId="takeout-dialog"
      title="Take out"
      wallet={ready.wallet}
    >
      {showPortions ? (
        <fieldset className="m-0 flex flex-col gap-1 border-0 p-0">
          <legend className="text-sm font-semibold">
            How much to take out
          </legend>
          <div className="flex flex-wrap gap-4">
            {PORTIONS.map((p) => (
              <label
                className="flex min-h-11 cursor-pointer items-center gap-2 text-sm"
                key={p}
              >
                <input
                  checked={portion === p}
                  className="size-4 accent-current"
                  data-testid={`takeout-portion-${p}`}
                  name={name}
                  onChange={() => {
                    setChosen(true);
                    setPortion(p);
                  }}
                  type="radio"
                  value={p}
                />
                {PORTION_WORDS[p]}
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
      {/* What arrives after the dialog opened (the quote, a refusal) is read out. */}
      <div aria-live="polite" className="flex flex-col gap-3">
        {view.kind === "reading" ? (
          <p
            className="text-sm text-muted-foreground"
            data-testid="takeout-reading"
          >
            Reading what taking out gives…
          </p>
        ) : view.kind === "failed" ? (
          <div
            className="flex flex-col gap-2"
            data-testid="takeout-read-failed"
          >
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
        ) : view.kind === "refused" ? (
          <p className="text-sm" data-testid={`takeout-${view.why}`}>
            {view.text}
          </p>
        ) : (
          <>
            <dl className="divide-y divide-border">
              {view.lines.map((line) => (
                <div
                  className="flex items-baseline justify-between gap-3 py-1.5"
                  key={line.key}
                >
                  <dt className="text-sm text-muted-foreground">
                    {line.label}
                  </dt>
                  <dd
                    className={`text-right text-sm ${line.key === "cash" ? "font-semibold" : ""}`}
                    data-testid={`takeout-${line.key}`}
                  >
                    {line.value}
                  </dd>
                </div>
              ))}
            </dl>
            {view.unparks ? (
              <p className="text-sm" data-testid="takeout-unparks">
                {view.unparks}
              </p>
            ) : null}
            {view.arriving ? (
              <p className="text-sm" data-testid="takeout-arriving">
                {view.arriving}
              </p>
            ) : null}
            {view.note ? (
              <p className="text-sm" data-testid="takeout-note">
                {view.note}
              </p>
            ) : null}
            <details className="text-sm">
              <summary className="cursor-pointer font-semibold">
                Details
              </summary>
              <p
                className="mt-1 text-muted-foreground"
                data-testid="takeout-guard"
              >
                {view.guard}
              </p>
            </details>
          </>
        )}
      </div>
    </PotDialog>
  );
}
