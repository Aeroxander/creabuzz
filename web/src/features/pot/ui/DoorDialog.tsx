/**
 * The door dialog of the "Run the money" block: close the door to new backing, or open it again. It says what the step
 * does and that people who hold Shares can still take their money out whatever the door says, and sends the one call.
 * What it says and sends is `lib/runner-view.ts`; the press is the shared money dialog's (`PotDialog`).
 */

import type { ProjectNumbers } from "@creaton/core/pot/record/numbers.ts";
import type { RefObject } from "react";

import { doorAction, doorView, type RunnerRead } from "../lib/runner-view";
import { PotDialog } from "./PotDialog";
import type { PotReady } from "./PotGate";

export function DoorDialog({
  numbers,
  ready,
  read,
  open,
  onClose,
  returnFocus,
}: {
  numbers: ProjectNumbers;
  ready: PotReady;
  /** What the block read from the chain: the door as it stands, and the check-in clock. */
  read: RunnerRead;
  open: boolean;
  onClose: () => void;
  returnFocus: RefObject<HTMLElement | null>;
}) {
  const view = doorView({
    numbers,
    account: ready.address,
    read,
    now: Math.floor(Date.now() / 1000),
  });
  return (
    <PotDialog
      account={ready.address}
      action={doorAction(numbers.chainId, numbers.contracts.treasury)}
      calls={view.calls}
      chainId={numbers.chainId}
      confirmLabel={view.confirm}
      description="The door to new backing"
      done={view.done}
      lookLabel="Look for your change"
      onClose={onClose}
      open={open}
      playMoney={numbers.playMoney}
      pot={numbers.key}
      problemAction="door"
      returnFocus={returnFocus}
      testId="door-dialog"
      title={view.title}
      wallet={ready.wallet}
    >
      {view.words.map((line) => (
        <p className="text-sm" data-testid="door-words" key={line}>
          {line}
        </p>
      ))}
    </PotDialog>
  );
}
