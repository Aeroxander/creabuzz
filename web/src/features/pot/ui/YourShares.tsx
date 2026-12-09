/**
 * Your Shares in a project, on its Money card: what you hold (in your wallet and parked), what taking all of it out would
 * give now, your Team Shares, and a Take out button while you hold any. Read from the chain alone, not the server's record,
 * so it stands whatever the door, the investing switch or the project's state; a record too old to show figures still
 * carries the contracts, so Take out stays here too. What it says is decided by `lib/take-out-view.ts`.
 */

import { readHolding } from "@creaton/core/pot/holding/holding-read.ts";
import type { MoneyTarget } from "@creaton/core/pot/holding/target.ts";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

import { Button } from "@/shared/ui/button";

import { potRead } from "../lib/pot-read";
import { HOLD_NONE, holdingView, TEAM_WORDS } from "../lib/take-out-view";
import { PotGate, type PotReady } from "./PotGate";
import { TakeOutDialog } from "./TakeOutDialog";

function Holding({
  target,
  ready,
  dueSecs,
}: {
  target: MoneyTarget;
  ready: PotReady;
  dueSecs: number | null;
}) {
  const [open, setOpen] = useState(false);
  // Whatever stands in Take out's place: the button, or the sentence that replaces it once nothing is held. The dialog
  // gives focus back to it, so a take-out of everything that is read before the dialog finished closing lands on the
  // sentence, not on nothing.
  const place = useRef<HTMLElement | null>(null);
  const reading = useQuery({
    queryKey: ["pot", "holding", target.treasury, ready.address],
    staleTime: 10_000,
    retry: false,
    queryFn: () => readHolding(potRead(), target, ready.address),
  });
  const view = holdingView({
    read: reading.data,
    error: reading.isError ? reading.error : null,
  });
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
          onClick={() => void reading.refetch()}
          size="sm"
          type="button"
          variant="outline"
        >
          Try again
        </Button>
      </div>
    );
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
      <TakeOutDialog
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
  quiet = false,
}: {
  target: MoneyTarget;
  /** The record's limit on how long a task's money can stay set aside; null when it has none. */
  dueSecs: number | null;
  quiet?: boolean;
}) {
  const holding = (ready: PotReady) => (
    <Holding dueSecs={dueSecs} ready={ready} target={target} />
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
