/**
 * The Claim dialog: the money a person is owed from a task they took out of while money was set aside for it. It reads the
 * task and the connected account's claim when it opens, says what was set aside, what came back and what is owed now, and
 * sends the one call, for the connected account only: the dialog has no way to name another. The network is asked again
 * right before the send, and a send that may have landed is looked for before another is made. A task that ran out and that
 * nobody has settled is not blocked: the claim settles it first. What it says and sends is `lib/claims-view.ts`; the press
 * is the shared money dialog's (`PotDialog`).
 */

import { readClaim } from "@creaton/core/pot/claims/claim-read.ts";
import type { ClaimsReader } from "@creaton/core/pot/claims/notes-read.ts";
import { CLAIM_LOOK } from "@creaton/core/pot/claims/notes-words.ts";
import type { MoneyTarget } from "@creaton/core/pot/holding/target.ts";
import { pendingSend, sendKey } from "@creaton/core/pot/send/pending-sends.ts";
import { useQuery } from "@tanstack/react-query";
import { type RefObject, useRef } from "react";

import { Button } from "@/shared/ui/button";

import {
  CLAIMED,
  claimAction,
  claimDialogView,
  claimLandedBy,
  claimRecheck,
} from "../lib/claims-view";
import { potRead } from "../lib/pot-read";
import { pressable, useFocusAfterRetry, useReadRetry } from "../use-read-retry";
import { PotDialog } from "./PotDialog";
import type { PotReady } from "./PotGate";

export function ClaimDialog({
  target,
  serial,
  ready,
  reader,
  clock,
  windDownAt,
  open,
  onClose,
  onLanded,
  returnFocus,
}: {
  target: MoneyTarget;
  serial: bigint;
  ready: PotReady;
  /** The pot's own node, for the connected account. */
  reader: ClaimsReader;
  clock: number;
  windDownAt: number | null;
  open: boolean;
  onClose: () => void;
  onLanded: () => void;
  returnFocus: RefObject<HTMLElement | null>;
}) {
  // `open` is in the key: every opening reads afresh, and closing drops the read (gcTime 0).
  const key = [
    "pot",
    "claim-note",
    target.treasury,
    serial.toString(),
    ready.address,
    open,
  ];
  const reading = useQuery({
    queryKey: key,
    enabled: open,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: () => readClaim(reader, target.treasury, serial, clock),
  });
  const retry = useReadRetry(reading, key);
  const action = claimAction(
    target.chainId,
    target.treasury,
    serial,
    ready.address,
  );
  const waiting = () => pendingSend(sendKey(action, ready.address)) !== null;
  const view = claimDialogView({
    read: reading.data,
    error: retry.error,
    clock,
    waiting: waiting(),
    treasury: target.treasury,
    serial,
    account: ready.address,
  });
  const confirm = useRef<HTMLButtonElement>(null);
  // Try again found the figures: its button is gone, so focus goes to the press (when there is one to make).
  useFocusAfterRetry(view.kind === "failed", retry, () => pressable(confirm));
  const data = reading.data;
  const ok = view.kind === "ready" ? view : null;

  return (
    <PotDialog
      account={ready.address}
      action={action}
      calls={ok ? ok.calls : null}
      chainId={target.chainId}
      confirmLabel={view.confirm}
      confirmRef={confirm}
      description="Claiming what you are owed from a task"
      detail={ok?.detail}
      done={CLAIMED}
      {...(data
        ? {
            landed: claimLandedBy(potRead(), data.book, serial),
            recheck: claimRecheck({
              reader,
              treasury: target.treasury,
              serial,
              clock,
              windDownAt,
              shown: data,
              waiting,
            }),
          }
        : {})}
      lookLabel={CLAIM_LOOK}
      onClose={onClose}
      onLanded={onLanded}
      open={open}
      playMoney={target.playMoney}
      problemAction="claim-note"
      returnFocus={returnFocus}
      testId="claim-dialog"
      title={view.title}
      wallet={ready.wallet}
    >
      {/* What arrives after the dialog opened is read out. */}
      <div aria-live="polite" className="flex flex-col gap-3">
        {view.kind === "reading" ? (
          <p
            className="text-sm text-muted-foreground"
            data-testid="claim-reading"
          >
            Reading what you can claim…
          </p>
        ) : view.kind === "failed" ? (
          <div className="flex flex-col gap-2" data-testid="claim-read-failed">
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
                    className={`text-right text-sm ${line.key === "owed" ? "font-semibold" : ""}`}
                    data-testid={`claim-${line.key}`}
                  >
                    {line.value}
                  </dd>
                </div>
              ))}
            </dl>
            {view.words ? (
              <p className="text-sm" data-testid="claim-words">
                {view.words}
              </p>
            ) : null}
            {view.blocked ? (
              <p
                className="rounded-md bg-muted px-3 py-2 text-sm"
                data-testid="claim-blocked"
                role="alert"
              >
                {view.blocked}
              </p>
            ) : null}
          </>
        )}
      </div>
    </PotDialog>
  );
}
