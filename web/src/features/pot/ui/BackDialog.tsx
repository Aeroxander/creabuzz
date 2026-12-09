/**
 * The Back dialog: what a person reads before the one press. It opens on an amount, reads the chain at that moment (the
 * quote, the fee, the door, what the account holds) and shows exactly what will be put into the call. What it shows and
 * sends is decided by `lib/back-view.ts`; this only draws it.
 */

import { readBack } from "@creaton/core/pot/back-read.ts";
import { rememberStep } from "@creaton/core/pot/holding/own-history.ts";
import type { ProjectNumbers } from "@creaton/core/pot/record/numbers.ts";
import { useQuery } from "@tanstack/react-query";
import { type RefObject, useRef } from "react";

import { Button } from "@/shared/ui/button";

import { backAction, backLanded, backView } from "../lib/back-view";
import { BACKED, backLabel, LOOK_LABEL } from "../lib/back-words";
import { potRead } from "../lib/pot-read";
import { stepToRemember } from "../lib/your-shares-view";
import { pressable, useFocusAfterRetry, useReadRetry } from "../use-read-retry";
import { PotDialog } from "./PotDialog";
import type { PotReady } from "./PotGate";

export function BackDialog({
  numbers,
  amount,
  ready,
  onClose,
  returnFocus,
  playDollars,
}: {
  numbers: ProjectNumbers;
  /** The amount in dollar units; null while the dialog is shut. */
  amount: bigint | null;
  ready: PotReady;
  onClose: () => void;
  returnFocus: RefObject<HTMLElement | null>;
  /** What the account could still take as play dollars on the page; null when it cannot. */
  playDollars: bigint | null;
}) {
  const { treasury, shares } = numbers.contracts;
  const open = amount !== null;
  const key = [
    "pot",
    "back",
    treasury,
    amount?.toString() ?? "",
    ready.address,
  ];
  const reading = useQuery({
    queryKey: key,
    enabled: open,
    // A quote is read afresh every time the dialog opens, and never kept for the next one.
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: () => readBack(potRead(), numbers, amount ?? 0n, ready.address),
  });
  const retry = useReadRetry(reading, key);
  const view =
    amount === null
      ? null
      : backView({
          amount,
          read: reading.data,
          error: retry.error,
          recordFeeBps: numbers.feeBps,
          playDollars,
        });
  const confirm = useRef<HTMLButtonElement>(null);
  // Try again found the price: its button is gone, so focus goes to the press it made (when there is one to make).
  useFocusAfterRetry(view?.kind === "failed", retry, () => pressable(confirm));

  return (
    <PotDialog
      account={ready.address}
      action={backAction(numbers.chainId, treasury)}
      calls={view?.kind === "ready" ? view.calls : null}
      chainId={numbers.chainId}
      confirmRef={confirm}
      confirmLabel={amount === null ? "Back" : backLabel(amount)}
      description="Backing this project"
      detail={view?.kind === "ready" ? view.detail : undefined}
      done={BACKED}
      landed={backLanded(potRead(), shares)}
      lookLabel={LOOK_LABEL}
      onClose={onClose}
      onLanded={(txHash, landedDetail) => {
        const step = stepToRemember({
          kind: "back",
          project: numbers.key,
          shown: view?.kind === "ready" ? view : null,
          txHash,
          landedDetail,
          at: Math.floor(Date.now() / 1000),
        });
        if (step) rememberStep(ready.address, step);
      }}
      open={open}
      pot={numbers.key}
      playMoney={numbers.playMoney}
      problemAction="back"
      returnFocus={returnFocus}
      testId="back-dialog"
      title="Back this project"
      wallet={ready.wallet}
    >
      {/* What arrives after the dialog opened (the quote, a refusal) is read out. */}
      <div aria-live="polite" className="flex flex-col gap-3">
        {view?.kind === "reading" ? (
          <p
            className="text-sm text-muted-foreground"
            data-testid="back-reading"
          >
            Reading the price…
          </p>
        ) : view?.kind === "failed" ? (
          <div className="flex flex-col gap-2" data-testid="back-read-failed">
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
        ) : view?.kind === "door-shut" || view?.kind === "no-shares" ? (
          <p className="text-sm" data-testid={`back-${view.kind}`}>
            {view.text}
          </p>
        ) : view?.kind === "ready" ? (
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
                    className={`text-right text-sm ${line.key === "shares" ? "font-semibold" : ""}`}
                    data-testid={`back-${line.key}`}
                  >
                    {line.value}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="text-sm text-muted-foreground">{view.notReturn}</p>
            {view.short ? (
              <p
                className="text-sm text-destructive"
                data-testid="back-short"
                role="alert"
              >
                {view.short}
              </p>
            ) : null}
            <details className="text-sm">
              <summary className="cursor-pointer font-semibold">
                Details
              </summary>
              <ul className="mt-1 flex list-disc flex-col gap-1.5 pl-5 text-muted-foreground">
                {view.details.map((line) => (
                  <li data-testid={`back-${line.key}`} key={line.key}>
                    {line.text}
                  </li>
                ))}
              </ul>
            </details>
          </>
        ) : null}
      </div>
    </PotDialog>
  );
}
