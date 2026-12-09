/**
 * Your Shares in a project, on its Money card: what you hold (in your wallet and parked), what taking all of it out would
 * give now, what you paid in from this browser, your play dollars and Team Shares, how long you have held them, a Take out
 * button while you hold any, and this browser's own list of your Backs and Take outs. Read from the chain alone (the list
 * and what was paid in excepted: they are this browser's memory), not the server's record, so it stands whatever the door,
 * the investing switch or the project's state; a record too old to show figures still carries the contracts, so Take out
 * stays here too. What it says is decided by `lib/take-out-view.ts` and `lib/your-shares-view.ts`; a line that cannot be
 * read is left out and never takes Take out away.
 */

import { readHeldSince } from "@creaton/core/pot/holding/held-since.ts";
import { readHolding } from "@creaton/core/pot/holding/holding-read.ts";
import {
  ownSteps,
  paidInFromHere,
} from "@creaton/core/pot/holding/own-history.ts";
import type { MoneyTarget } from "@creaton/core/pot/holding/target.ts";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

import { Button } from "@/shared/ui/button";

import { potLogs } from "../lib/pot-logs";
import { potRead } from "../lib/pot-read";
import { HOLD_NONE, holdingView, TEAM_WORDS } from "../lib/take-out-view";
import {
  HISTORY_KEPT,
  HISTORY_TITLE,
  heldSinceLine,
  historyLines,
  holdingExtras,
} from "../lib/your-shares-view";
import { PotGate, type PotReady } from "./PotGate";
import { useFocusAfterRetry, useReadRetry } from "../use-read-retry";
import { TakeOutDialog } from "./TakeOutDialog";

function Holding({
  target,
  ready,
  dueSecs,
  claimsHere,
}: {
  target: MoneyTarget;
  ready: PotReady;
  dueSecs: number | null;
  claimsHere: boolean;
}) {
  const [open, setOpen] = useState(false);
  // Whatever stands in Take out's place: the button, or the sentence that replaces it once nothing is held. The dialog
  // gives focus back to it, so a take-out of everything that is read before the dialog finished closing lands on the
  // sentence, not on nothing.
  const place = useRef<HTMLElement | null>(null);
  const key = ["pot", "holding", target.treasury, ready.address];
  const reading = useQuery({
    queryKey: key,
    staleTime: 10_000,
    retry: false,
    queryFn: () => readHolding(potRead(), target, ready.address),
  });
  const retry = useReadRetry(reading, key);
  const view = holdingView({ read: reading.data, error: retry.error });
  const holds = reading.data?.shares ?? 0n;
  const gate = reading.data?.gate ?? null;
  // How long the Shares have been held, from the account's own transfers on the pot's node. A line only: it is read on
  // its own, never retried in a loop, and a read that cannot be finished leaves the line out and Take out where it is.
  const heldSince = useQuery({
    queryKey: [
      "pot",
      "held-since",
      target.treasury,
      ready.address.toLowerCase(),
      holds.toString(),
      gate ?? "",
    ],
    enabled: holds > 0n,
    staleTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: () =>
      readHeldSince(potLogs(), potRead(), {
        account: ready.address,
        shares: target.shares,
        treasury: target.treasury,
        pause: gate,
      }),
  });
  const historyId = useId();
  // Try again found what is held: its button is gone, so focus goes to Take out (or the sentence in its place).
  useFocusAfterRetry(view.kind === "failed", retry, () => place.current);
  const offered = view.kind === "held" && view.takeOut;
  const before = useRef(offered);
  // Read after the dialog closed: the button focus went back to is gone, so focus goes to the sentence in its place.
  useEffect(() => {
    const was = before.current;
    before.current = offered;
    const lost =
      document.activeElement === document.body ||
      document.activeElement === null;
    if (was && !offered && lost) place.current?.focus();
  }, [offered]);
  if (view.kind === "reading")
    return (
      <p
        className="text-sm text-muted-foreground"
        data-testid="holding-reading"
        role="status"
      >
        Reading what you hold…
      </p>
    );
  if (view.kind === "failed")
    return (
      <div className="flex flex-col gap-2" data-testid="holding-read-failed">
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
    );
  // This browser's own memory of its Backs and Take outs, read again on every draw (a landed step writes it first).
  const extras = holdingExtras({
    read: reading.data,
    paidIn: paidInFromHere(ready.address, target.key),
    playMoney: target.playMoney,
  });
  const since = heldSinceLine(heldSince.data, holds);
  const history = historyLines(ownSteps(ready.address, target.key));
  return (
    <div className="flex flex-col gap-2">
      <dl className="divide-y divide-border">
        <div className="flex items-baseline justify-between gap-3 py-1.5">
          <dt className="text-sm text-muted-foreground">You hold</dt>
          <dd
            className="text-right text-sm font-semibold"
            data-testid="holding-shares"
          >
            {view.held}
          </dd>
        </div>
        {view.cash !== null ? (
          <div className="flex items-baseline justify-between gap-3 py-1.5">
            <dt className="text-sm text-muted-foreground">
              What you would get if you took out now
            </dt>
            <dd className="text-right text-sm" data-testid="holding-cash">
              {view.cash}
            </dd>
          </div>
        ) : null}
        {extras.map((line) => (
          <div
            className="flex items-baseline justify-between gap-3 py-1.5"
            key={line.key}
          >
            <dt className="text-sm text-muted-foreground">{line.label}</dt>
            <dd
              className="text-right text-sm"
              data-testid={`holding-${line.key}`}
            >
              {line.value}
            </dd>
          </div>
        ))}
        {view.team !== null ? (
          <div className="flex items-baseline justify-between gap-3 py-1.5">
            <dt className="text-sm text-muted-foreground">
              Team Shares you hold
            </dt>
            <dd className="text-right text-sm" data-testid="holding-team">
              {view.team}
            </dd>
          </div>
        ) : null}
      </dl>
      {since !== null ? (
        <p className="text-sm" data-testid="holding-held-since">
          {since}
        </p>
      ) : null}
      {view.team !== null ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="holding-team-words"
        >
          {TEAM_WORDS}
        </p>
      ) : null}
      {view.takeOut ? (
        <Button
          className="self-start"
          data-testid="holding-take-out"
          onClick={() => setOpen(true)}
          ref={(node) => {
            place.current = node;
          }}
          type="button"
        >
          Take out
        </Button>
      ) : (
        <p
          className="text-sm"
          data-testid="holding-none"
          ref={(node) => {
            place.current = node;
          }}
          tabIndex={-1}
        >
          {HOLD_NONE}
        </p>
      )}
      {history.length > 0 ? (
        <section aria-labelledby={historyId} data-testid="history">
          <h4 className="text-sm font-semibold" id={historyId}>
            {HISTORY_TITLE}
          </h4>
          <ul className="mt-1 flex flex-col gap-1 text-sm">
            {history.map((line) => (
              <li data-testid="history-step" key={line.key}>
                {line.text}
              </li>
            ))}
          </ul>
          <p className="mt-1 text-sm text-muted-foreground">{HISTORY_KEPT}</p>
        </section>
      ) : null}
      <TakeOutDialog
        claimsAt={claimsHere ? "here" : "app"}
        dueSecs={dueSecs}
        onClose={() => setOpen(false)}
        open={open}
        ready={ready}
        returnFocus={place}
        target={target}
      />
    </div>
  );
}

function Section({ children }: { children: ReactNode }) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className="mt-4 flex flex-col gap-2 border-t border-border pt-4"
      data-testid="your-shares"
    >
      <h3 className="text-sm font-semibold" id={titleId}>
        Your Shares
      </h3>
      {children}
    </section>
  );
}

/**
 * Your Shares on a project's Money card, behind the wallet's gate. `quiet` when another gate on the card already says
 * what is missing (the Back box's): then the block is drawn only once the person can send, so no press is offered twice.
 */
export function YourShares({
  target,
  dueSecs,
  claimsHere,
  quiet = false,
}: {
  target: MoneyTarget;
  /** The record's limit on how long a task's money can stay set aside; null when it has none. */
  dueSecs: number | null;
  /** The card has the "Money you can claim" list: Take out's "Where you claim it" goes to it. */
  claimsHere: boolean;
  quiet?: boolean;
}) {
  const holding = (ready: PotReady) => (
    <Holding
      claimsHere={claimsHere}
      dueSecs={dueSecs}
      ready={ready}
      target={target}
    />
  );
  return quiet ? (
    <PotGate chainId={target.chainId} quiet what="see your Shares">
      {(ready) => <Section>{holding(ready)}</Section>}
    </PotGate>
  ) : (
    <Section>
      <PotGate chainId={target.chainId} what="see your Shares">
        {holding}
      </PotGate>
    </Section>
  );
}
