/**
 * Back this project, on its page: one amount and one button, then the dialog that shows exactly what happens. A record
 * that names contracts this build does not know offers no Back; otherwise the gate says what is missing before a press
 * (`PotGate`), and an amount under the smallest says what the smallest is. Nothing is sent from here: the dialog's press
 * sends. The card draws this only for an open project whose door the record says is open.
 */

import { recordFitsBuild } from "@creaton/core/pot/build-fit.ts";
import type { ProjectNumbers } from "@creaton/core/pot/record/numbers.ts";
import { useId, useRef, useState } from "react";

import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";

import { backAmount } from "../lib/back-view";
import { amountHint, WRONG_CONTRACTS } from "../lib/back-words";
import { potNetwork } from "../lib/pot-network";
import { BackDialog } from "./BackDialog";
import { PlayDollars, usePlayDollars } from "./PlayDollars";
import { PotGate, type PotReady } from "./PotGate";

function BackForm({
  numbers,
  ready,
  playDollars,
}: {
  numbers: ProjectNumbers;
  ready: PotReady;
  /** What the account could still take as play dollars here; null when it cannot. */
  playDollars: bigint | null;
}) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [amount, setAmount] = useState<bigint | null>(null);
  const press = useRef<HTMLButtonElement>(null);
  const id = useId();
  const min = numbers.limits.minJoin;
  return (
    <>
      <form
        className="flex items-start gap-3"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          const typed = backAmount(text, min);
          if (!typed.ok) return setProblem(typed.problem);
          setProblem(null);
          setAmount(typed.amount);
        }}
      >
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <label className="text-sm font-medium" htmlFor={`${id}-amount`}>
            How many dollars?
          </label>
          <Input
            aria-describedby={`${id}-hint${problem ? ` ${id}-problem` : ""}`}
            aria-invalid={problem ? true : undefined}
            autoComplete="off"
            data-testid="back-amount"
            id={`${id}-amount`}
            inputMode="decimal"
            onChange={(event) => setText(event.target.value)}
            placeholder="For example: 25"
            value={text}
          />
          <p className="text-sm text-muted-foreground" id={`${id}-hint`}>
            {amountHint(min)}
          </p>
          {problem ? (
            <p
              className="text-sm text-destructive"
              data-testid="back-amount-problem"
              id={`${id}-problem`}
              role="alert"
            >
              {problem}
            </p>
          ) : null}
        </div>
        {/* Level with the box: the height of the label above it. */}
        <div className="shrink-0 pt-6">
          <Button data-testid="back-review" ref={press} type="submit">
            Back
          </Button>
        </div>
      </form>
      <BackDialog
        amount={amount}
        numbers={numbers}
        onClose={() => setAmount(null)}
        playDollars={playDollars}
        ready={ready}
        returnFocus={press}
      />
    </>
  );
}

/** What the box holds once the person can send: their play dollars (on a play-money record), then the form. */
function BackReady({
  numbers,
  ready,
}: {
  numbers: ProjectNumbers;
  ready: PotReady;
}) {
  const play = usePlayDollars(numbers, ready.address);
  return (
    <>
      <PlayDollars numbers={numbers} ready={ready} state={play} />
      <BackForm
        numbers={numbers}
        playDollars={play.view.kind === "offered" ? play.view.amount : null}
        ready={ready}
      />
    </>
  );
}

/** The Back box on a project's Money card. */
export function BackBox({ numbers }: { numbers: ProjectNumbers }) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className="mt-4 flex flex-col gap-2 border-t border-border pt-4"
      data-testid="back-box"
    >
      <h3 className="text-sm font-semibold" id={titleId}>
        Back this project
      </h3>
      {!recordFitsBuild(potNetwork(), numbers) ? (
        <p className="text-sm" data-testid="back-wrong-contracts">
          {WRONG_CONTRACTS}
        </p>
      ) : (
        <PotGate chainId={numbers.chainId} what="back this project">
          {(ready) => <BackReady numbers={numbers} ready={ready} />}
        </PotGate>
      )}
    </section>
  );
}
