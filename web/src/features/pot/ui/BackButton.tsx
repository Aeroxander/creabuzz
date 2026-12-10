/**
 * Back a project from a row (Home, a list of projects): one press opens the Back dialog on the person's last amount in
 * this browser, or the project's smallest, and one press in it confirms. The dialog reads the price afresh and shows
 * what will be sent before that press, as it does on the project's page.
 *
 * The button is there only where the project's page would offer its Back box (`backingOpen`: a record less than a day
 * old, an open project and an open door, on a build and server that take backing, with contracts this build knows) and
 * only once the person can send: the gate is quiet here, so rows never repeat "Connect your wallet". Where a row has no
 * button, the project's page says what is missing.
 */

import { recordFitsBuild } from "@creaton/core/pot/build-fit.ts";
import type { ProjectNumbers } from "@creaton/core/pot/record/numbers.ts";
import { useRef, useState } from "react";

import { Button } from "@/shared/ui/button";

import { backPrefill, lastBackAmount } from "../lib/last-amount";
import { backingOpen, backOffered, potSwitches } from "../lib/pot-offered";
import { potNetwork } from "../lib/pot-network";
import { BackDialog, browserStore } from "./BackDialog";
import { PotGate, type PotReady } from "./PotGate";

function RowBack({
  numbers,
  name,
  ready,
  amount,
  setAmount,
}: {
  numbers: ProjectNumbers;
  name: string;
  ready: PotReady;
  amount: bigint | null;
  setAmount: (amount: bigint | null) => void;
}) {
  const press = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button
        className="shrink-0"
        data-testid="row-back"
        onClick={() =>
          setAmount(
            backPrefill(
              lastBackAmount(browserStore(), ready.address),
              numbers.limits.minJoin,
            ),
          )
        }
        ref={press}
        size="sm"
        type="button"
        variant="outline"
      >
        Back<span className="sr-only"> {name}</span>
      </Button>
      <BackDialog
        amount={amount}
        away
        numbers={numbers}
        onClose={() => setAmount(null)}
        name={name}
        playDollars={null}
        ready={ready}
        returnFocus={press}
      />
    </>
  );
}

/** The Back button for the project `name`, whose record is `numbers`; nothing where backing is not open. */
export function BackButton({
  numbers,
  name,
}: {
  numbers: ProjectNumbers;
  name: string;
}) {
  // The amount the dialog is open on; null while it is shut.
  const [amount, setAmount] = useState<bigint | null>(null);
  const open =
    backingOpen(numbers, Math.floor(Date.now() / 1000)) &&
    backOffered(potSwitches()) &&
    recordFitsBuild(potNetwork(), numbers);
  // A dialog already open stays: a newer record read under it must not pull it away mid-step. Its own read says the rest.
  if (!open && amount === null) return null;
  return (
    <PotGate chainId={numbers.chainId} quiet what="back this project">
      {(ready) => (
        <RowBack
          amount={amount}
          name={name}
          numbers={numbers}
          ready={ready}
          setAmount={setAmount}
        />
      )}
    </PotGate>
  );
}
