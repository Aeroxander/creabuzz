/**
 * The one dialog every money press on web goes through: the numbers it is about (children), the calls those numbers
 * made, and one press. What the press does is `lib/pot-press.ts` (through `use-pot-send.ts`); what the dialog says is
 * `lib/pot-dialog-words.ts`. It never sends twice, says what happened when a step stops and keeps the press so the person
 * can try again, and always carries the unaudited, play-money and take-out lines. Escape and Close always close it (even
 * while a wallet has not answered), and focus goes back to what opened it.
 */

import type { MoneyCall } from "@creaton/core/pot/send/amount.ts";
import {
  type MoneyWallet,
  senderKind,
} from "@creaton/core/pot/send/wallet-types.ts";
import type { PotAction } from "@creaton/core/pot/words/pot-copy.ts";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/shared/ui/alert-dialog";
import { Button } from "@/shared/ui/button";

import {
  dialogDescription,
  doneNote,
  EARLIER_WAITING,
  pressLabel,
  senderLine,
  standingLines,
} from "../lib/pot-dialog-words";
import type { PotPress } from "../use-pot-send";
import { usePotSend } from "../use-pot-send";
import { type PressBuild, pressSource } from "../lib/pot-press";
import { focusLost } from "../lib/read-failure";
import { pressable } from "../use-read-retry";
import { usePotGateLink } from "./PotGate";

export interface PotDialogProps {
  open: boolean;
  onClose: () => void;
  /** Where focus goes when the dialog closes: what opened it. */
  returnFocus: RefObject<HTMLElement | null>;
  title: string;
  /** Said under the title, before "Nothing is sent until…". */
  description?: string;
  testId: string;
  wallet: MoneyWallet;
  /** The account the dialog's numbers were read for: the press is refused if the wallet shows another by then. */
  account: string;
  /** Names the step: one runs at a time under it, and a call that went out is remembered under it. */
  action: string;
  /**
   * The project's pot (the key of the server's record), for a step that moves its figures: its Money card is told when
   * the step landed. Left out for a step that does not (play dollars).
   */
  pot?: string;
  chainId: number;
  problemAction: PotAction;
  /**
   * The calls the dialog's numbers made; null while they are being read or must not be sent: the press is off. Left out
   * for a step that makes its calls at press time (`build`): the two are exclusive, and a dialog given both sends nothing.
   */
  calls?: readonly MoneyCall[] | null;
  /** Makes the calls at press time, for a step whose calls go stale (a signed message): see `lib/pot-press.ts`. */
  build?: PressBuild | null;
  /** A sentence for a step's own failure that the shared words do not know, or null for the shared words. */
  explain?: (error: unknown) => string | null;
  detail?: string;
  landed?: PotPress["landed"];
  /** Read again right before sending: a sentence stops the press (nothing is sent), null lets it go on. */
  recheck?: PotPress["recheck"];
  /** Read once the step went through: a sentence when it did not take effect (the note of success is then not shown). */
  verify?: PotPress["verify"];
  confirmLabel: string;
  /** The dialog's press, for a dialog that moves focus to it. */
  confirmRef?: RefObject<HTMLButtonElement | null>;
  /** What a press says while an earlier send of the step is out: it looks that one up instead of sending. */
  lookLabel: string;
  /** The note once the step landed; a function of where the money is ("your wallet" or "your account") when it says. */
  done: string | ((own: string) => string);
  /** The note when what landed was an earlier press of the step, with what was chosen then (a general one otherwise). */
  doneEarlier?: string;
  /** Told when a press stopped, with the sentence it stopped with: what the dialog stands on may have moved. */
  onStopped?: (problem: string) => void;
  /** Told once the step landed: its transaction and what it was for (an earlier press's detail when that one was found). */
  onLanded?: (txHash: string, landedDetail: string | undefined) => void;
  /** The record's own flag for play money (the line is said all the same until real money is switched on). */
  playMoney: boolean | null | undefined;
  children: ReactNode;
}

export function PotDialog(props: PotDialogProps) {
  const { open, onClose } = props;
  const source = pressSource({ calls: props.calls, build: props.build });
  // Which sender acts: its words say where the person says yes, and where their money is.
  const sender = senderKind(props.wallet);
  const line = senderLine(
    sender,
    source?.kind === "calls" ? source.calls.length : 0,
  );
  const send = usePotSend({
    wallet: props.wallet,
    account: props.account,
    action: props.action,
    ...(props.pot === undefined ? {} : { pot: props.pot }),
  });
  const [problem, setProblem] = useState<string | null>(null);
  // What a step made at press time is doing now ("Saving your key (1 of 3)").
  const [progress, setProgress] = useState<string | null>(null);
  // The gate in front of the dialog keeps it while it is open: a wallet that stops sharing its account, or moves network,
  // then has the dialog say so with the press that fixes it, instead of taking the dialog away.
  const gate = usePotGateLink();
  const hold = gate?.hold;
  useEffect(() => {
    if (open && hold) return hold();
  }, [open, hold]);
  const held = gate?.held ?? null;
  const off = source === null || held !== null;
  const ownConfirm = useRef<HTMLButtonElement>(null);
  const confirm = props.confirmRef ?? ownConfirm;
  const heldPress = useRef<HTMLButtonElement>(null);
  const isHeld = held !== null;
  const wasHeld = useRef(isHeld);
  useEffect(() => {
    const was = wasHeld.current;
    wasHeld.current = isHeld;
    if (isHeld && !was) {
      // What happened is said, and focus goes to the press that fixes it; the sentence of the stop before it is stale.
      setProblem(null);
      heldPress.current?.focus();
    } else if (was && !isHeld) {
      // Fixed: the press that fixed it is gone, so focus goes to the dialog's own press when it can be pressed.
      if (focusLost(document.activeElement, document.body))
        pressable(confirm)?.focus();
    }
  }, [isHeld, confirm]);

  const press = async () => {
    if (source === null || held !== null || send.busy) return;
    setProblem(null);
    const outcome = await send.press({
      problemAction: props.problemAction,
      chainId: props.chainId,
      ...(source.kind === "calls"
        ? { calls: source.calls }
        : { build: source.build, progress: setProgress }),
      ...(props.explain ? { explain: props.explain } : {}),
      ...(props.detail === undefined ? {} : { detail: props.detail }),
      ...(props.landed ? { landed: props.landed } : {}),
      ...(props.recheck ? { recheck: props.recheck } : {}),
      ...(props.verify ? { verify: props.verify } : {}),
    });
    // Null: a press was already running, and this one did nothing.
    if (!outcome) return;
    if (!outcome.ok) {
      setProblem(outcome.problem);
      props.onStopped?.(outcome.problem);
      return;
    }
    props.onLanded?.(outcome.result.txHash, outcome.result.detail);
    toast.success(
      doneNote({
        landedDetail: outcome.result.detail,
        detail: outcome.detail,
        done: props.done,
        sender,
        ...(props.doneEarlier === undefined
          ? {}
          : { doneEarlier: props.doneEarlier }),
      }),
    );
    onClose();
  };

  // A step sent earlier and not found yet may be for something else than what is on this dialog: say so.
  const earlierOther =
    source?.kind === "calls" &&
    send.earlier !== null &&
    send.earlier.detail !== props.detail;
  return (
    <AlertDialog
      onOpenChange={(next) => {
        // A wallet that never answers must not lock the dialog. A step that went out is not abandoned by closing: it
        // is looked up (never sent twice) on the next press.
        if (!next) {
          setProblem(null);
          onClose();
        }
      }}
      open={open}
    >
      <AlertDialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
        data-testid={props.testId}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          props.returnFocus.current?.focus();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{props.title}</AlertDialogTitle>
          <AlertDialogDescription>
            {dialogDescription(props.description, sender)}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {/* What is shown is what is signed: nothing in it can be changed while the press runs. */}
        <fieldset
          className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0"
          disabled={send.busy}
        >
          {props.children}
        </fieldset>
        {line ? (
          <p className="text-sm" data-testid="pot-dialog-sender">
            {line}
          </p>
        ) : null}
        {standingLines(props.playMoney).map((standing) => (
          <p
            className="text-sm text-muted-foreground"
            data-testid={`pot-dialog-${standing.key}`}
            key={standing.key}
          >
            {standing.text}
          </p>
        ))}
        {send.busy && progress ? (
          <p
            aria-live="polite"
            className="text-sm"
            data-testid="pot-dialog-progress"
            role="status"
          >
            {progress}
          </p>
        ) : null}
        {earlierOther ? (
          <p className="text-sm" data-testid="pot-dialog-earlier">
            {EARLIER_WAITING}
          </p>
        ) : null}
        {held ? (
          <div className="flex flex-col gap-2" data-testid="pot-dialog-held">
            <p className="text-sm" role="alert">
              {held.sentence}
            </p>
            {held.problem ? (
              <p className="text-sm text-destructive" role="alert">
                {held.problem}
              </p>
            ) : null}
            {held.label ? (
              <Button
                aria-disabled={held.busy}
                className="self-start"
                data-testid="pot-dialog-held-button"
                onClick={held.press}
                ref={heldPress}
                size="sm"
                type="button"
                variant="outline"
              >
                {held.label}
              </Button>
            ) : null}
          </div>
        ) : null}
        {/* While held, the held sentence says what is true now: a stop said before it is stale. */}
        {problem && !held ? (
          <p
            className="text-sm text-destructive"
            data-testid="pot-dialog-problem"
            role="alert"
          >
            {problem}
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel data-testid="pot-dialog-close">
            Close
          </AlertDialogCancel>
          <Button
            // Kept focusable while the wallet has not answered, so a keyboard does not lose its place.
            aria-disabled={send.busy}
            data-testid="pot-dialog-confirm"
            disabled={off}
            onClick={() => void press()}
            ref={confirm}
            type="button"
          >
            {pressLabel({
              busy: send.busy,
              earlierOut: send.earlier !== null,
              confirmLabel: props.confirmLabel,
              lookLabel: props.lookLabel,
              sender,
            })}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
