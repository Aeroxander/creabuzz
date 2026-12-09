/**
 * The runner's sheets for the allowance: draw to an address, change the rate (lower at once, or announce a raise and apply
 * it after the wait), apply an announced raise, open or close the door. Each shows what it does in plain words and the
 * numbers it read from the chain when it opened, and the call it sends is made from exactly what is on the sheet. With a
 * Pair as runner each is a proposal the other signer confirms.
 */
import { setDoorCall } from "@creaton/core/pot/pot-calls.ts";
import {
  type AllowanceState,
  readAllowanceState,
} from "@creaton/core/pot/pot-state.ts";
import {
  applyPlan,
  drawPlan,
  drawRecheck,
  ratePlan,
} from "@creaton/core/pot/runner/allowance-plan.ts";
import {
  ALLOWANCE_UNREAD_SEND_WORDS,
  doorWords,
  drawBoxWords,
  drawTermsWords,
  NO_RAISE_WORDS,
  raiseReadyWords,
  raiseWaitingWords,
  rateNowWords,
  rateTermsWords,
} from "@creaton/core/pot/runner/runner-words.ts";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "../../ui/button";
import { Card } from "../../ui/card";
import { Field } from "../../ui/field";
import type { ProjectNumbers } from "../money/numbers";
import { TeamPauseLine } from "../pause/TeamPauseLine";
import { useTeamPause } from "../pause/use-team-pause";
import { PotSheet } from "./PotSheet";
import { PAIR_WORDS, doneWords, runnerSend } from "./runner-calls";
import { rateWords, smallDollarsText } from "./pot-words";
import type { Ready } from "./use-pot";

/** The allowance as the chain has it now, read when a sheet opens. */
export function useAllowanceState(
  numbers: ProjectNumbers,
  ready: Ready,
  enabled: boolean,
) {
  return useQuery<AllowanceState>({
    queryKey: ["pot", "allowance", numbers.contracts.treasury],
    enabled,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: () => readAllowanceState(ready.read, numbers.contracts.treasury),
  });
}

type Sheet = "draw" | "rate" | "door" | "apply";

interface Props {
  numbers: ProjectNumbers;
  ready: Ready;
  sheet: Sheet | null;
  onClose: () => void;
  now: number;
}

function Failed({ retry }: { retry: () => void }) {
  return (
    <div className="flex flex-col gap-2" data-testid="allowance-read-failed">
      <p className="text-sm">{ALLOWANCE_UNREAD_SEND_WORDS}</p>
      <Button onClick={retry} variant="secondary">
        Try again
      </Button>
    </div>
  );
}

function DrawSheet({ numbers, ready, sheet, onClose }: Props) {
  const open = sheet === "draw";
  const pause = useTeamPause(numbers, ready.read, open);
  const paused = pause?.stage === "paused";
  const [to, setTo] = useState("");
  const [text, setText] = useState("");
  const state = useAllowanceState(numbers, ready, open);
  const plan = drawPlan({
    numbers,
    me: ready.address,
    state: state.data,
    to,
    amount: text,
    paused,
  });
  const { box, send, target } = plan;
  const amount = send ? plan.amount : null;
  return (
    <PotSheet
      account={ready.address}
      action={`draw:${numbers.chainId}:${numbers.contracts.treasury}`}
      blocked={plan.blocked}
      calls={send?.calls ?? null}
      chainId={numbers.chainId}
      confirmLabel={
        amount !== null ? `Draw ${smallDollarsText(amount)} dollars` : "Draw"
      }
      description="Take money from the allowance box"
      done={doneWords(
        send?.through ?? "alone",
        "Drawn from the allowance box.",
      )}
      lookLabel="Look for your draw"
      onOpenChange={(next) => {
        if (!next) {
          setTo("");
          setText("");
          onClose();
        }
      }}
      open={open}
      playMoney={numbers.playMoney}
      problemAction="draw"
      recheck={async () =>
        amount === null
          ? null
          : drawRecheck(
              numbers,
              amount,
              await readAllowanceState(ready.read, numbers.contracts.treasury),
            )
      }
      testId="draw-sheet"
      title="Draw from the allowance box"
    >
      {state.isPending ? (
        <Card className="h-20 animate-pulse" />
      ) : state.isError ? (
        <Failed retry={() => void state.refetch()} />
      ) : (
        <>
          <TeamPauseLine pause={pause} />
          <p className="text-sm" data-testid="draw-box">
            {drawBoxWords(box)}
          </p>
          <Field
            autoComplete="off"
            data-testid="draw-to"
            hint="The account that gets the dollars."
            label="Draw to which account?"
            onChange={(e) => setTo(e.target.value)}
            placeholder="0x…"
            problem={plan.toProblem}
            value={to}
          />
          <Field
            autoComplete="off"
            data-testid="draw-amount"
            inputMode="decimal"
            label="How many dollars?"
            onChange={(e) => setText(e.target.value)}
            placeholder="For example: 25"
            problem={plan.amountProblem}
            value={text}
          />
          {amount !== null ? (
            <p className="text-sm" data-testid="draw-terms">
              {drawTermsWords(amount, target)}
            </p>
          ) : null}
          {send?.through === "pair" ? (
            <p className="text-sm text-muted">{PAIR_WORDS}</p>
          ) : null}
        </>
      )}
    </PotSheet>
  );
}

function RateSheet({ numbers, ready, sheet, onClose }: Props) {
  const open = sheet === "rate";
  const [text, setText] = useState("");
  const state = useAllowanceState(numbers, ready, open);
  const { ppm, max, current, raise, problem, send } = ratePlan({
    numbers,
    me: ready.address,
    state: state.data,
    text,
  });
  return (
    <PotSheet
      account={ready.address}
      action={`rate:${numbers.chainId}:${numbers.contracts.treasury}`}
      blocked={!send}
      calls={send?.calls ?? null}
      chainId={numbers.chainId}
      confirmLabel={
        ppm === null
          ? "Change the allowance"
          : raise
            ? `Announce ${rateWords(ppm)} a day`
            : `Lower it to ${rateWords(ppm)} a day`
      }
      description="Change the daily allowance"
      done={doneWords(
        send?.through ?? "alone",
        raise
          ? "Announced. You can apply it after the wait."
          : "The allowance is lowered.",
      )}
      lookLabel="Look for your change"
      onOpenChange={(next) => {
        if (!next) {
          setText("");
          onClose();
        }
      }}
      open={open}
      playMoney={numbers.playMoney}
      problemAction="rate"
      testId="rate-sheet"
      title="Change the daily allowance"
    >
      {state.isPending ? (
        <Card className="h-20 animate-pulse" />
      ) : state.isError ? (
        <Failed retry={() => void state.refetch()} />
      ) : (
        <>
          <p className="text-sm" data-testid="rate-now">
            {rateNowWords(current, max)}
          </p>
          <Field
            autoComplete="off"
            data-testid="rate-new"
            hint="Percent of the project's money a day, like 0.10."
            inputMode="decimal"
            label="New rate"
            onChange={(e) => setText(e.target.value)}
            placeholder="For example: 0.05"
            problem={problem}
            value={text}
          />
          {ppm !== null && !problem ? (
            <p className="text-sm" data-testid="rate-terms">
              {rateTermsWords(raise, numbers.unit)}
            </p>
          ) : null}
          {send?.through === "pair" ? (
            <p className="text-sm text-muted">{PAIR_WORDS}</p>
          ) : null}
        </>
      )}
    </PotSheet>
  );
}

function ApplySheet({ numbers, ready, sheet, onClose, now }: Props) {
  const open = sheet === "apply";
  const state = useAllowanceState(numbers, ready, open);
  const { pending, due, send } = applyPlan({
    numbers,
    me: ready.address,
    state: state.data,
    now,
  });
  return (
    <PotSheet
      account={ready.address}
      action={`apply-rate:${numbers.chainId}:${numbers.contracts.treasury}`}
      blocked={!send}
      calls={send?.calls ?? null}
      chainId={numbers.chainId}
      confirmLabel={
        pending ? `Apply ${rateWords(pending.ratePpm)} a day` : "Apply"
      }
      description="Apply the announced allowance"
      done={doneWords(
        send?.through ?? "alone",
        "The new allowance is in place.",
      )}
      lookLabel="Look for your change"
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      open={open}
      playMoney={numbers.playMoney}
      problemAction="rate"
      testId="apply-sheet"
      title="Apply the announced allowance"
    >
      {state.isPending ? (
        <Card className="h-20 animate-pulse" />
      ) : state.isError ? (
        <Failed retry={() => void state.refetch()} />
      ) : pending === null ? (
        <p className="text-sm" data-testid="apply-none">
          {NO_RAISE_WORDS}
        </p>
      ) : due ? (
        <p className="text-sm" data-testid="apply-ready">
          {raiseReadyWords(pending.ratePpm)}
        </p>
      ) : (
        <p className="text-sm" data-testid="apply-wait">
          {raiseWaitingWords(pending.ratePpm, pending.applicableAt)}
        </p>
      )}
    </PotSheet>
  );
}

function DoorSheet({ numbers, ready, sheet, onClose }: Props) {
  const open = sheet === "door";
  const shutting = numbers.door.switchOn;
  const send = runnerSend(
    numbers,
    ready.address,
    setDoorCall(numbers.contracts.treasury, !shutting),
  );
  return (
    <PotSheet
      account={ready.address}
      action={`door:${numbers.chainId}:${numbers.contracts.treasury}`}
      calls={send?.calls ?? null}
      chainId={numbers.chainId}
      confirmLabel={shutting ? "Close the door" : "Open the door"}
      description="The door to new backing"
      done={doneWords(
        send?.through ?? "alone",
        shutting ? "The door is closed." : "The door is open.",
      )}
      lookLabel="Look for your change"
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      open={open}
      playMoney={numbers.playMoney}
      problemAction="door"
      testId="door-sheet"
      title={
        shutting
          ? "Close the door to new backing?"
          : "Open the door to new backing?"
      }
    >
      <p className="text-sm" data-testid="door-words">
        {doorWords(shutting, numbers.clock.activeUntil)}
      </p>
      {send?.through === "pair" ? (
        <p className="text-sm text-muted">{PAIR_WORDS}</p>
      ) : null}
    </PotSheet>
  );
}

/** All four sheets; the one named by `sheet` is open. */
export function AllowanceSheets(props: Props) {
  return (
    <>
      <DrawSheet {...props} />
      <RateSheet {...props} />
      <ApplySheet {...props} />
      <DoorSheet {...props} />
    </>
  );
}
