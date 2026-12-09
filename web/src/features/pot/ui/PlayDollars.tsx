/**
 * Get play dollars, in a project's Back box: how many play dollars the account holds and, while it has not taken them, the
 * press that opens the dialog to take them (once per account). Shown only for a record that says play money; a read the
 * node did not answer says so with a Try again, and a dollar with no play dollars to give shows nothing and leaves Back as
 * it is. What it says and sends is decided by `lib/play-dollars.ts`; this only draws it.
 */

import type { ProjectNumbers } from "@creaton/core/pot/record/numbers.ts";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/shared/ui/button";

import {
  giveWords,
  PLAY_DOLLARS_DONE,
  PLAY_DOLLARS_LOOK,
  type PlayDollarsView,
  playDollarsAction,
  playDollarsView,
  readPlayDollars,
  takeLabel,
} from "../lib/play-dollars";
import { potRead } from "../lib/pot-read";
import type { PotReady } from "./PotGate";
import { PotDialog } from "./PotDialog";

/** What the box shows, and how to ask the chain again after a read that failed. */
interface PlayDollarsState {
  view: PlayDollarsView;
  retry: () => void;
}

/** The account's play dollars for this project's dollar; read again after any money step lands (it lives under "pot"). */
export function usePlayDollars(
  numbers: ProjectNumbers,
  address: string,
): PlayDollarsState {
  const dollar = numbers.contracts.dollar;
  const reading = useQuery({
    queryKey: ["pot", "play-dollars", dollar, address],
    enabled: numbers.playMoney,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: () => readPlayDollars(potRead(), dollar, address),
  });
  // A read asked again after it failed has neither an answer nor an error while it runs: the failure stays on screen until
  // the new answer arrives, so the Try again the person pressed (and their focus on it) is not taken away mid-read.
  const lastError = useRef<unknown>(null);
  if (reading.isError) lastError.current = reading.error;
  else if (!reading.isFetching) lastError.current = null;
  return {
    view: playDollarsView({
      playMoney: numbers.playMoney,
      dollar,
      read: reading.data,
      error: lastError.current,
    }),
    retry: () => void reading.refetch(),
  };
}

export function PlayDollars({
  numbers,
  ready,
  state,
}: {
  numbers: ProjectNumbers;
  ready: PotReady;
  state: PlayDollarsState;
}) {
  const { view } = state;
  const [open, setOpen] = useState(false);
  const press = useRef<HTMLButtonElement>(null);
  const taken = useRef<HTMLParagraphElement>(null);
  const before = useRef(view.kind);
  // Once a take landed the press is gone: focus goes to the sentence in its place, not to the page's start.
  useEffect(() => {
    const was = before.current;
    before.current = view.kind;
    const lost =
      document.activeElement === document.body ||
      document.activeElement === null;
    if (!lost) return;
    if (was === "offered" && view.kind === "taken") taken.current?.focus();
    // Try again found them: its button is gone, so focus goes to what took its place.
    else if (was === "failed" && view.kind !== "failed")
      (press.current ?? taken.current)?.focus();
  }, [view.kind]);
  if (view.kind === "hidden") return null;
  if (view.kind === "failed")
    return (
      <div
        className="flex flex-col gap-2"
        data-testid="play-dollars-read-failed"
      >
        <p className="text-sm">{view.text}</p>
        <Button
          className="self-start"
          onClick={state.retry}
          size="sm"
          type="button"
          variant="outline"
        >
          Try again
        </Button>
      </div>
    );
  return (
    <div className="flex flex-col gap-2" data-testid="play-dollars">
      <p className="text-sm" data-testid="play-dollars-held">
        {view.held}
      </p>
      {view.kind === "taken" ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="play-dollars-taken"
          ref={taken}
          tabIndex={-1}
        >
          {view.text}
        </p>
      ) : (
        <>
          <Button
            className="self-start"
            data-testid="play-dollars-get"
            onClick={() => setOpen(true)}
            ref={press}
            size="sm"
            type="button"
            variant="outline"
          >
            {view.label}
          </Button>
          <PotDialog
            account={ready.address}
            action={playDollarsAction(
              numbers.chainId,
              numbers.contracts.dollar,
            )}
            calls={view.calls}
            chainId={numbers.chainId}
            confirmLabel={takeLabel(view.amount)}
            description="Taking play dollars"
            done={PLAY_DOLLARS_DONE}
            lookLabel={PLAY_DOLLARS_LOOK}
            onClose={() => setOpen(false)}
            open={open}
            playMoney={numbers.playMoney}
            problemAction="faucet"
            returnFocus={press}
            testId="play-dollars-dialog"
            title="Get play dollars"
            wallet={ready.wallet}
          >
            <p className="text-sm" data-testid="play-dollars-words">
              {giveWords(view.amount)}
            </p>
          </PotDialog>
        </>
      )}
    </div>
  );
}
