/**
 * "Keep my access" on a project's Money card: for a person who backs a project whose runner set private-post settings, and
 * whom the chain has not written down for this period, one calm line and one button. The press goes through the same
 * dialog, sender and wallet as Back (`PotDialog`): nothing is sent until the person says yes there, a step that stops says
 * what happened and keeps the press as "Try again". It reads again right before sending (a person who no longer backs sends nothing) and reads the record after, so "kept" is only said when the chain has it. Hidden for a
 * person who does not back the project, for a project with no such settings, and on a build that names no adapter.
 *
 * What it says is `lib/keep-access-words.ts`; what it shows and sends is `lib/keep-access-view.ts` and `lib/keep-access-send.ts`.
 */

import type { MoneyTarget } from "@creaton/core/pot/holding/target.ts";
import { readKeepAccess } from "@creaton/core/storage/seal-checkin-reads.ts";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";

import { Button } from "@/shared/ui/button";

import { keepAccessStep } from "../lib/keep-access-send";
import {
  focusKept,
  keepAccessAction,
  keepAccessView,
} from "../lib/keep-access-view";
import {
  KEEP_AGAIN,
  KEEP_LOOK,
  KEEP_TITLE,
  keepBody,
  keepDescription,
  keptNote,
} from "../lib/keep-access-words";
import { planAccessNetwork } from "../lib/plan-access-network";
import { potLogs } from "../lib/pot-logs";
import { potNetwork } from "../lib/pot-network";
import { potRead } from "../lib/pot-read";
import { focusLost } from "../lib/read-failure";
import { useFocusAfterRetry, useReadRetry } from "../use-read-retry";
import { PotDialog } from "./PotDialog";
import { PotGate, type PotReady } from "./PotGate";

function Line({
  target,
  ready,
  access,
  launcher,
  fromBlock,
}: {
  target: MoneyTarget;
  ready: PotReady;
  access: string;
  launcher: string;
  fromBlock: number;
}) {
  const [open, setOpen] = useState(false);
  // A step that stopped: the press now says "Try again" until the dialog is closed.
  const [stopped, setStopped] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const keptLine = useRef<HTMLParagraphElement>(null);
  // The person's own press landed: when the line turns to "kept" its button is gone, and focus goes to the line.
  const pressed = useRef(false);
  const titleId = useId();
  const key = [
    "pot",
    "keep-access",
    access,
    target.key,
    ready.address.toLowerCase(),
  ];
  const reading = useQuery({
    queryKey: key,
    staleTime: 10_000,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: () =>
      readKeepAccess(potRead(), potLogs(), {
        launcher,
        access,
        plan: target.key,
        fromBlock,
        user: ready.address,
      }),
  });
  const retry = useReadRetry(reading, key);
  const view = keepAccessView({ read: reading.data, error: retry.error });
  // Where focus goes when what had it is gone: the button while there is one, else the line that says it is kept.
  useFocusAfterRetry(
    view.kind === "failed",
    retry,
    () => button.current ?? keptLine.current,
  );
  useEffect(() => {
    if (
      focusKept({
        kind: view.kind,
        pressed: pressed.current,
        lost: focusLost(document.activeElement, document.body),
      })
    ) {
      pressed.current = false;
      keptLine.current?.focus();
    }
  }, [view.kind]);
  if (view.kind === "hidden") return null;
  return (
    <section
      aria-labelledby={titleId}
      className="mt-4 flex flex-col gap-2 border-t border-border pt-4"
      data-testid="keep-access"
    >
      <h3 className="sr-only" id={titleId}>
        {KEEP_TITLE}
      </h3>
      {view.kind === "failed" ? (
        <div className="flex flex-col gap-2" data-testid="keep-access-failed">
          <p className="text-sm">{view.text}</p>
          <Button
            className="self-start"
            onClick={retry.retry}
            size="sm"
            type="button"
            variant="outline"
          >
            {KEEP_AGAIN}
          </Button>
        </div>
      ) : view.kind === "kept" ? (
        <p
          className="text-sm outline-none"
          data-testid="keep-access-kept"
          ref={keptLine}
          role="status"
          tabIndex={-1}
        >
          {view.line}
        </p>
      ) : (
        <>
          <p className="text-sm" data-testid="keep-access-line">
            {view.line}
          </p>
          <Button
            className="self-start"
            data-testid="keep-access-button"
            onClick={() => {
              setStopped(false);
              setOpen(true);
            }}
            ref={button}
            size="sm"
            type="button"
            variant="outline"
          >
            {view.button}
          </Button>
          <PotDialog
            {...keepAccessStep(potRead(), {
              launcher,
              access,
              plan: target.key,
              user: ready.address,
              period: view.period,
              unit: view.unit,
            })}
            account={ready.address}
            action={keepAccessAction({
              chainId: target.chainId,
              access,
              plan: target.key,
              period: view.period,
            })}
            chainId={target.chainId}
            confirmLabel={stopped ? KEEP_AGAIN : view.button}
            description={keepDescription(view.unit)}
            detail={String(view.period)}
            done={keptNote(view.unit)}
            lookLabel={KEEP_LOOK}
            onClose={() => {
              setOpen(false);
              setStopped(false);
            }}
            onLanded={() => {
              pressed.current = true;
            }}
            onStopped={() => setStopped(true)}
            open={open}
            playMoney={target.playMoney}
            pot={target.key}
            problemAction="keep-access"
            returnFocus={button}
            testId="keep-access-dialog"
            title={KEEP_TITLE}
            wallet={ready.wallet}
          >
            <p className="text-sm" data-testid="keep-access-body">
              {keepBody(view.unit)}
            </p>
          </PotDialog>
        </>
      )}
    </section>
  );
}

/** The line on a project's Money card, behind the same wallet gate as Your Shares (and as quiet: it never speaks for it). */
export function KeepAccess({ target }: { target: MoneyTarget }) {
  const pot = potNetwork();
  const access = planAccessNetwork();
  if (!pot || !access || access.chainId !== target.chainId) return null;
  return (
    <PotGate chainId={target.chainId} quiet what="keep your access">
      {(ready) => (
        <Line
          access={access.access}
          fromBlock={access.fromBlock}
          launcher={pot.launcher}
          ready={ready}
          target={target}
        />
      )}
    </PotGate>
  );
}
