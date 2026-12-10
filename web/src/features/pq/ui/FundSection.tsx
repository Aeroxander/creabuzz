/**
 * Moving money into the agent wallet: one draw of the project's allowance to the wallet (the pot's own draw), never more than
 * the allowance box holds. The box and the pause are read once more right before the press sends anything. What it offers is
 * `lib/card-view.ts` (`fundView`); the amount's rule is core's `FUNDING_RULE`.
 */

import { useId, useRef, useState } from "react";

import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";

import { potRead } from "../../pot/lib/pot-read";
import { pqProblem } from "../lib/pq-problem";
import { PotDialog } from "../../pot/ui/PotDialog";
import type { PotReady } from "../../pot/ui/PotGate";
import { fundAction, fundRecheckBy, fundView } from "../lib/card-view";
import { FUND_WORDS, NOT_READY_WORDS, SECTION } from "../lib/pq-card-words";
import type { AgentCtx } from "../use-agent-wallet";
import { FieldProblem, firstFocusable, ReadFailed } from "./ui-bits";

export function FundSection({
  ctx,
  ready,
  held,
  account,
}: {
  ctx: AgentCtx;
  ready: PotReady;
  held: bigint;
  /** The wallet's address. */
  account: string;
}) {
  const { numbers, pq } = ctx;
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  // The press is off again once the money moved in (the amount is cleared): focus then goes to the amount.
  const back = firstFocusable(button, field);
  const read = ctx.runnerRead;
  const view = fundView({
    numbers,
    me: ready.address,
    state: read?.allowance,
    wallet: account,
    held,
    amount: text,
    paused: read?.pause?.paused ?? false,
  });
  const amount = view.amount;
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-2"
      data-testid="agent-fund"
    >
      <h4 className="text-sm font-semibold" id={`${id}-title`}>
        {SECTION.fund}
      </h4>
      <p className="text-sm" data-testid="agent-held">
        {view.heldText}
      </p>
      {ctx.runnerFailed ? (
        <ReadFailed
          retry={ctx.runnerRetry}
          testId="agent-fund-read-failed"
          words={NOT_READY_WORDS.readFailed}
        />
      ) : read === null ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="agent-fund-reading"
          role="status"
        >
          {NOT_READY_WORDS.reading}
        </p>
      ) : (
        <>
          <p className="text-sm" data-testid="agent-free">
            {view.freeText}
          </p>
          <p className="text-sm text-muted-foreground">{view.rule}</p>
          {view.notOffered ? (
            <p className="text-sm" data-testid="agent-fund-not-offered">
              {view.notOffered}
            </p>
          ) : (
            <div className="flex flex-col gap-1">
              <label className="text-sm font-medium" htmlFor={`${id}-amount`}>
                {FUND_WORDS.amountLabel}
              </label>
              <Input
                aria-describedby={view.problem ? `${id}-problem` : undefined}
                aria-invalid={view.problem ? true : undefined}
                autoComplete="off"
                data-testid="agent-fund-amount"
                id={`${id}-amount`}
                inputMode="decimal"
                onChange={(event) => setText(event.target.value)}
                ref={field}
                value={text}
              />
              <FieldProblem
                id={`${id}-problem`}
                testId="agent-fund-problem"
                words={view.problem ?? undefined}
              />
              <Button
                className="self-start"
                data-testid="agent-fund-press"
                disabled={view.calls === null}
                onClick={() => setOpen(true)}
                ref={button}
                type="button"
              >
                {FUND_WORDS.press}
              </Button>
            </div>
          )}
        </>
      )}
      <PotDialog
        account={ready.address}
        action={fundAction(pq.chainId, numbers.contracts.treasury)}
        calls={view.calls}
        chainId={pq.chainId}
        confirmLabel={view.confirm}
        description={FUND_WORDS.dialogDescription}
        detail={amount === null ? undefined : `fund ${amount} to ${account}`}
        done={FUND_WORDS.done}
        lookLabel={FUND_WORDS.lookLabel}
        onClose={() => setOpen(false)}
        onLanded={() => setText("")}
        open={open}
        playMoney={numbers.playMoney}
        pot={numbers.key}
        explain={(error) => pqProblem(error, "draw")}
        problemAction="draw"
        recheck={
          amount !== null
            ? fundRecheckBy(potRead(), numbers, amount)
            : undefined
        }
        returnFocus={back}
        testId="agent-fund-dialog"
        title={FUND_WORDS.dialogTitle}
        wallet={ready.wallet}
      >
        {view.terms ? (
          <p className="text-sm" data-testid="agent-fund-terms">
            {view.terms}
          </p>
        ) : null}
      </PotDialog>
    </section>
  );
}
