/**
 * The Check in dialog of the "Run the money" block: when the last check-in was, when the next would be due after this
 * one, and the one press that sends the check-in. What it says and sends is `lib/runner-view.ts`; the press is the shared
 * money dialog's (`PotDialog`), which never sends twice and says what happened when a step stops.
 */

import type { ProjectNumbers } from "@creaton/core/pot/record/numbers.ts";
import type { RefObject } from "react";

import {
  CHECKED_IN,
  checkInAction,
  checkInDialogView,
  type RunnerRead,
} from "../lib/runner-view";
import { PotDialog } from "./PotDialog";
import type { PotReady } from "./PotGate";

export function CheckInDialog({
  numbers,
  ready,
  read,
  open,
  onClose,
  returnFocus,
}: {
  numbers: ProjectNumbers;
  ready: PotReady;
  /** What the block read from the chain: the last check-in and the project's check-in window. */
  read: RunnerRead;
  open: boolean;
  onClose: () => void;
  returnFocus: RefObject<HTMLElement | null>;
}) {
  const view = checkInDialogView({
    treasury: numbers.contracts.treasury,
    read,
    now: Math.floor(Date.now() / 1000),
  });
  return (
    <PotDialog
      account={ready.address}
      action={checkInAction(numbers.chainId, numbers.contracts.treasury)}
      calls={view.calls}
      chainId={numbers.chainId}
      confirmLabel="Check in"
      description="Telling backers the team is still at work"
      done={CHECKED_IN}
      lookLabel="Look for your check-in"
      onClose={onClose}
      open={open}
      playMoney={numbers.playMoney}
      pot={numbers.key}
      problemAction="check-in"
      returnFocus={returnFocus}
      testId="checkin-dialog"
      title="Check in"
      wallet={ready.wallet}
    >
      <p className="text-sm" data-testid="checkin-last">
        {view.last}
      </p>
      <p className="text-sm" data-testid="checkin-after">
        {view.after}
      </p>
    </PotDialog>
  );
}
