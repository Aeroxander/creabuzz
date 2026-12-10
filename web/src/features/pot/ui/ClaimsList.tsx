/**
 * "Money you can claim" on a project's Money card: the tasks a person took out of while money was set aside for them,
 * newest first, each with what a claim pays now and a press to claim it. The list is made from the server's record (a
 * hint), what this browser remembers of the person's own Take outs, and a look back through the network's own records that
 * the person asks for; every figure and every press is read from the pot's own node for the connected account. A look that
 * did not reach the start of the project's tasks never says "none". Nothing here stands in front of Take out. What it says
 * is decided by `lib/claims-view.ts`; this only draws it.
 */

import {
  notesUnsure,
  ownNoteSerials,
  settleNotes,
} from "@creaton/core/pot/holding/own-history.ts";
import type { MoneyTarget } from "@creaton/core/pot/holding/target.ts";
import {
  type ClaimsReader,
  noteCandidates,
  readNotes,
} from "@creaton/core/pot/claims/notes-read.ts";
import {
  CLAIMS_HEADING,
  CLAIMS_NEVER_EXPIRE,
} from "@creaton/core/pot/claims/notes-words.ts";
import type { ChainTasks } from "@creaton/core/pot/record/chain-task-types.ts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/shared/ui/button";

import {
  CLAIMS_HEADING_ID,
  claimsListView,
  claimsQueryKey,
  type Look,
  lookBack,
  lookLabel,
  lookWords,
  NO_LOOK,
} from "../lib/claims-view";
import { potLogs } from "../lib/pot-logs";
import { potRead } from "../lib/pot-read";
import { focusLost } from "../lib/read-failure";
import { useFocusAfterRetry, useReadRetry } from "../use-read-retry";
import { ClaimDialog } from "./ClaimDialog";
import { PotGate, type PotReady } from "./PotGate";

interface ClaimsProps {
  target: MoneyTarget;
  /** The record's list of the project's tasks: where the look back starts and stops, and the server's hint. */
  queue: ChainTasks;
  /** The record's time and its wind-down time: the clock never goes behind the record, and a sweep reads as one. */
  asOf: number;
  windDownAt: number | null;
}

function Claims({
  target,
  queue,
  asOf,
  windDownAt,
  ready,
  onDialog,
}: ClaimsProps & {
  ready: PotReady;
  /** The Claim dialog opened (true) or closed (false). */
  onDialog: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const heading = useRef<HTMLHeadingElement>(null);
  const clock = Math.max(Math.floor(Date.now() / 1000), asOf);
  const reader: ClaimsReader = useMemo(
    () => ({ address: ready.address, read: potRead(), wallet: potLogs() }),
    [ready.address],
  );
  const [look, setLook] = useState<Look>(NO_LOOK);
  const [looking, setLooking] = useState(false);
  // Only the newest press of the look writes its answer, and never after the block is gone.
  const lookRun = useRef(0);
  useEffect(
    () => () => {
      lookRun.current += 1;
    },
    [],
  );
  const candidates = noteCandidates({
    queue,
    account: ready.address,
    own: ownNoteSerials(ready.address, target.key),
    found: look.found,
  });
  const key = claimsQueryKey(target.treasury, ready.address, candidates);
  const reading = useQuery({
    queryKey: key,
    enabled: candidates.length > 0,
    staleTime: 10_000,
    retry: false,
    queryFn: () => readNotes(reader, target.treasury, candidates, clock),
  });
  const retry = useReadRetry(reading, key);
  const view = claimsListView({
    read: reading.data,
    error: retry.error,
    candidates: candidates.length,
    cut: queue.truncated || queue.cut.notesRowsDropped > 0,
    unsure: notesUnsure(ready.address, target.key),
    clock,
    windDownAt,
  });
  // Try again found the list: its button is gone, so focus goes to the heading.
  useFocusAfterRetry(view.kind === "failed", retry, () => heading.current);

  // The task whose Claim dialog is open, or was last: it stays while the dialog closes, so focus goes back to its press.
  const [claiming, setClaiming] = useState<bigint | null>(null);
  const [open, setOpen] = useState(false);
  const claimingNow = useRef<bigint | null>(null);
  claimingNow.current = claiming;
  const presses = useRef(new Map<bigint, HTMLButtonElement>());
  // Where the dialog gives focus back: the row's press, or the heading when the row has none by then.
  const back = useMemo(
    () => ({
      get current(): HTMLElement | null {
        const serial = claimingNow.current;
        return (
          (serial !== null ? presses.current.get(serial) : undefined) ??
          heading.current
        );
      },
    }),
    [],
  );
  // A claim that landed: once the list read again no longer offers its press, focus goes to the heading.
  const [claimed, setClaimed] = useState<bigint | null>(null);
  const stillOffered =
    claimed !== null &&
    view.kind === "list" &&
    view.rows.some((row) => row.serial === claimed && row.press !== null);
  const settled = claimed !== null && !reading.isFetching && !stillOffered;
  useEffect(() => {
    if (!settled) return;
    setClaimed(null);
    if (focusLost(document.activeElement, document.body))
      heading.current?.focus();
  }, [settled]);

  const press = async () => {
    if (looking) return;
    const run = ++lookRun.current;
    setLooking(true);
    const next = await lookBack(potLogs(), queue, ready.address, look);
    if (run !== lookRun.current) return;
    // Back to the start of the project's tasks: every Take out before the look began is covered by what it found.
    if (next.status === "all" && next.from !== null)
      settleNotes(ready.address, target.key, next.from);
    setLook(next);
    setLooking(false);
  };

  const said = lookWords(look);
  return (
    <section
      aria-labelledby={CLAIMS_HEADING_ID}
      className="mt-4 flex flex-col gap-2 border-t border-border pt-4"
      data-testid="claims"
    >
      <h3
        className="text-sm font-semibold outline-none"
        id={CLAIMS_HEADING_ID}
        ref={heading}
        tabIndex={-1}
      >
        {CLAIMS_HEADING}
      </h3>
      <p
        className="text-sm text-muted-foreground"
        data-testid="claims-never-expire"
      >
        {CLAIMS_NEVER_EXPIRE}
      </p>
      {view.kind === "reading" ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="claims-reading"
          role="status"
        >
          Reading what you can claim…
        </p>
      ) : view.kind === "failed" ? (
        <div className="flex flex-col gap-2" data-testid="claims-read-failed">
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
      ) : view.kind === "none" ? (
        <p className="text-sm" data-testid="claims-none">
          {view.text}
        </p>
      ) : (
        <ul className="flex flex-col gap-3" data-testid="claims-list">
          {view.rows.map((row) => (
            <li
              className="flex flex-col gap-1"
              data-testid="claims-row"
              key={row.serial.toString()}
            >
              <p
                className="break-words text-sm font-semibold"
                id={`pot-claim-${row.serial}`}
              >
                {row.headline}
              </p>
              <p className="break-words text-sm" data-testid="claims-row-line">
                {row.line}
              </p>
              {row.press ? (
                <Button
                  // Its own row's sentence says which task the press is for: presses with the same amount differ.
                  aria-describedby={`pot-claim-${row.serial}`}
                  className="self-start"
                  data-testid="claims-claim"
                  onClick={() => {
                    setClaiming(row.serial);
                    setOpen(true);
                    onDialog(true);
                  }}
                  ref={(node) => {
                    if (node) presses.current.set(row.serial, node);
                    else presses.current.delete(row.serial);
                  }}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  {row.press}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {view.kind === "list" && view.more ? (
        <p className="text-sm" data-testid="claims-more">
          {view.more}
        </p>
      ) : null}
      <div className="flex flex-col items-start gap-1">
        <Button
          // Kept focusable while it looks, so a keyboard does not lose its place; a second press does nothing.
          aria-disabled={looking}
          data-testid="claims-look"
          onClick={() => void press()}
          size="sm"
          type="button"
          variant="ghost"
        >
          {lookLabel(look, looking)}
        </Button>
        <p
          aria-live="polite"
          className="text-sm"
          data-testid="claims-look-words"
        >
          {said}
        </p>
      </div>
      {claiming !== null ? (
        <ClaimDialog
          clock={clock}
          onClose={() => {
            setOpen(false);
            onDialog(false);
          }}
          onLanded={() => {
            setClaimed(claiming);
            void queryClient.invalidateQueries({
              queryKey: claimsQueryKey(target.treasury, ready.address),
            });
          }}
          open={open}
          reader={reader}
          ready={ready}
          returnFocus={back}
          key={claiming.toString()}
          serial={claiming}
          target={target}
          windDownAt={windDownAt}
        />
      ) : null}
    </section>
  );
}

/**
 * The list for the account the wallet shares. While a Claim dialog is open the list stays for the account it was opened
 * for: a wallet that switched account under it then has the dialog's press say so, instead of the dialog vanishing. Once
 * it closes, the list is read for the account shown now, and focus left on nothing goes to the list's heading.
 */
function ClaimsFor(props: ClaimsProps & { ready: PotReady }) {
  const [held, setHeld] = useState<string | null>(null);
  const address = held ?? props.ready.address;
  const drawnFor = useRef(address);
  useEffect(() => {
    if (drawnFor.current === address) return;
    drawnFor.current = address;
    if (focusLost(document.activeElement, document.body))
      document.getElementById(CLAIMS_HEADING_ID)?.focus();
  }, [address]);
  return (
    <Claims
      {...props}
      key={address}
      onDialog={(open) => setHeld(open ? address : null)}
      ready={{ address, wallet: props.ready.wallet }}
    />
  );
}

/**
 * The list behind the wallet's gate, drawn only once the person can send: the gate that speaks is Your Shares' or the Back
 * box's, so "Connect your wallet" has one owner on the card.
 */
export function ClaimsList(props: ClaimsProps) {
  return (
    <PotGate
      chainId={props.target.chainId}
      quiet
      what="see the money you can claim"
    >
      {(ready) => <ClaimsFor {...props} ready={ready} />}
    </PotGate>
  );
}
