/**
 * The two ways out that never wait on the history: taking back every grant, and taking money out of the wallet to the
 * founder's own account. Neither needs the list of grants to be read, so a history that failed never hides them. Taking money
 * out says it cannot go back into the project's allowance.
 */

import { useId, useRef, useState } from "react";

import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";

import { pqProblem } from "../lib/pq-problem";
import { PotDialog } from "../../pot/ui/PotDialog";
import type { PotReady } from "../../pot/ui/PotGate";
import { outView } from "../lib/card-view";
import { NOT_READY_WORDS, SECTION, TAKE_WORDS } from "../lib/pq-card-words";
import { revokeAllBuild, withdrawBuild } from "../lib/pq-steps";
import type { AgentCtx } from "../use-agent-wallet";
import { FieldProblem, firstFocusable } from "./ui-bits";

export function TakeSection({
  ctx,
  ready,
  account,
  held,
  epoch,
  ownerNonce,
}: {
  ctx: AgentCtx;
  ready: PotReady;
  account: string;
  held: bigint;
  /** The wallet's epoch and the owner's next nonce now: what a step was offered against. */
  epoch: number;
  ownerNonce: bigint;
}) {
  const { pq, numbers, deps } = ctx;
  const id = useId();
  const [all, setAll] = useState(false);
  const [out, setOut] = useState(false);
  const [text, setText] = useState("");
  const allButton = useRef<HTMLButtonElement>(null);
  const outButton = useRef<HTMLButtonElement>(null);
  const outField = useRef<HTMLInputElement>(null);
  // The money-out press is off again, or gone (nothing left to take), once its step landed: focus goes on to the next place.
  const outBack = firstFocusable(outButton, outField, allButton);
  const view = outView({ held, text });
  const stepWallet = ctx.stepWalletFor(account);
  const allBuild =
    all && deps && stepWallet ? revokeAllBuild(deps, stepWallet, epoch) : null;
  const outBuild =
    out && deps && stepWallet && view.amount !== null
      ? withdrawBuild(deps, stepWallet, {
          dollar: numbers.contracts.dollar,
          to: ready.address,
          amount: view.amount,
          sinceNonce: ownerNonce,
        })
      : null;
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-2"
      data-testid="agent-take"
    >
      <h4 className="text-sm font-semibold" id={`${id}-title`}>
        {SECTION.takeBack}
      </h4>
      {ctx.keyHeld ? null : (
        <p className="text-sm" data-testid="agent-take-no-key">
          {NOT_READY_WORDS.noKeyHere}
        </p>
      )}
      <Button
        className="self-start"
        data-testid="agent-take-back-all"
        onClick={() => setAll(true)}
        ref={allButton}
        size="sm"
        type="button"
        variant="outline"
      >
        {TAKE_WORDS.allConfirm}
      </Button>
      <h5 className="text-sm font-medium">{TAKE_WORDS.outTitle}</h5>
      {view.nothing ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="agent-out-nothing"
        >
          {view.nothing}
        </p>
      ) : (
        <div className="flex flex-col gap-1">
          <label className="text-sm" htmlFor={`${id}-out`}>
            {TAKE_WORDS.outAmount}
          </label>
          <Input
            aria-describedby={`${id}-out-note${view.problem ? ` ${id}-out-problem` : ""}`}
            aria-invalid={view.problem ? true : undefined}
            autoComplete="off"
            data-testid="agent-out-amount"
            id={`${id}-out`}
            inputMode="decimal"
            onChange={(event) => setText(event.target.value)}
            ref={outField}
            value={text}
          />
          <FieldProblem
            id={`${id}-out-problem`}
            testId="agent-out-problem"
            words={view.problem ?? undefined}
          />
          <p
            className="text-sm text-muted-foreground"
            data-testid="agent-out-note"
            id={`${id}-out-note`}
          >
            {view.note}
          </p>
          <Button
            className="self-start"
            data-testid="agent-out-press"
            disabled={view.amount === null}
            onClick={() => setOut(true)}
            ref={outButton}
            size="sm"
            type="button"
            variant="outline"
          >
            {TAKE_WORDS.outPress}
          </Button>
        </div>
      )}
      <PotDialog
        account={ready.address}
        action={`pq-revoke-all:${pq.chainId}:${account}`}
        build={allBuild}
        chainId={pq.chainId}
        confirmLabel={TAKE_WORDS.allConfirm}
        done={TAKE_WORDS.doneAll}
        lookLabel={TAKE_WORDS.lookLabel}
        onClose={() => setAll(false)}
        open={all}
        playMoney={numbers.playMoney}
        explain={pqProblem}
        problemAction="pair"
        returnFocus={allButton}
        testId="agent-take-all-dialog"
        title={TAKE_WORDS.allTitle}
        wallet={ready.wallet}
      >
        <p className="text-sm" data-testid="agent-take-all-sentence">
          {TAKE_WORDS.allSentence}
        </p>
      </PotDialog>
      <PotDialog
        account={ready.address}
        action={`pq-withdraw:${pq.chainId}:${account}`}
        build={outBuild}
        chainId={pq.chainId}
        confirmLabel={view.confirm}
        done={TAKE_WORDS.outDone}
        lookLabel={TAKE_WORDS.lookLabel}
        onClose={() => setOut(false)}
        onLanded={() => setText("")}
        open={out}
        playMoney={numbers.playMoney}
        explain={pqProblem}
        problemAction="pair"
        returnFocus={outBack}
        testId="agent-out-dialog"
        title={TAKE_WORDS.outTitle}
        wallet={ready.wallet}
      >
        <p className="text-sm" data-testid="agent-out-sentence">
          {view.note}
        </p>
      </PotDialog>
    </section>
  );
}
