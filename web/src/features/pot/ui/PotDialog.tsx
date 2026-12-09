/**
 * The one dialog every money press on web goes through: the numbers it is about (children), the calls those numbers
 * made, and one press. What the press does is `lib/pot-press.ts` (through `use-pot-send.ts`); what the dialog says is
 * `lib/pot-dialog-words.ts`. It never sends twice, says what happened when a step stops and keeps the press so the person
 * can try again, and always carries the unaudited, play-money and take-out lines. Escape and Close always close it (even
 * while a wallet has not answered), and focus goes back to what opened it.
 */

import type { MoneyCall } from "@creaton/core/pot/send/amount.ts";
import type { MoneyWallet } from "@creaton/core/pot/send/wallet-types.ts";
import type { PotAction } from "@creaton/core/pot/words/pot-copy.ts";
import { type ReactNode, type RefObject, useState } from "react";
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
  standingLines,
} from "../lib/pot-dialog-words";
import type { PotPress } from "../use-pot-send";
import { usePotSend } from "../use-pot-send";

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
  chainId: number;
  problemAction: PotAction;
  /** The calls the dialog's numbers made; null while they are being read or must not be sent: the press is off. */
  calls: readonly MoneyCall[] | null;
  detail?: string;
  landed?: PotPress["landed"];
  /** Read again right before sending: a sentence stops the press (nothing is sent), null lets it go on. */
  recheck?: PotPress["recheck"];
  confirmLabel: string;
  /** What a press says while an earlier send of the step is out: it looks that one up instead of sending. */
  lookLabel: string;
  /** The note once the step landed. */
  done: string;
  /** The record's own flag for play money (the line is said all the same until real money is switched on). */
  playMoney: boolean | null | undefined;
  children: ReactNode;
}

export function PotDialog(props: PotDialogProps) {
  const { open, onClose, calls } = props;
  const send = usePotSend({
    wallet: props.wallet,
    account: props.account,
    action: props.action,
  });
  const [problem, setProblem] = useState<string | null>(null);
  const off = !calls || calls.length === 0;

  const press = async () => {
    if (off || send.busy) return;
    setProblem(null);
    const outcome = await send.press({
      problemAction: props.problemAction,
      chainId: props.chainId,
      calls,
      ...(props.detail === undefined ? {} : { detail: props.detail }),
      ...(props.landed ? { landed: props.landed } : {}),
      ...(props.recheck ? { recheck: props.recheck } : {}),
    });
    // Null: a press was already running, and this one did nothing.
    if (!outcome) return;
    if (!outcome.ok) return setProblem(outcome.problem);
    toast.success(
      doneNote({
        landedDetail: outcome.result.detail,
        detail: props.detail,
        done: props.done,
      }),
    );
    onClose();
  };

  // A step sent earlier and not found yet may be for something else than what is on this dialog: say so.
  const earlierOther =
    send.earlier !== null && send.earlier.detail !== props.detail;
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
            {dialogDescription(props.description)}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {/* What is shown is what is signed: nothing in it can be changed while the press runs. */}
        <fieldset
          className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0"
          disabled={send.busy}
        >
          {props.children}
        </fieldset>
        {standingLines(props.playMoney).map((line) => (
          <p
            className="text-sm text-muted-foreground"
            data-testid={`pot-dialog-${line.key}`}
            key={line.key}
          >
            {line.text}
          </p>
        ))}
        {earlierOther ? (
          <p className="text-sm" data-testid="pot-dialog-earlier">
            {EARLIER_WAITING}
          </p>
        ) : null}
        {problem ? (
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
            type="button"
          >
            {pressLabel({
              busy: send.busy,
              earlierOut: send.earlier !== null,
              confirmLabel: props.confirmLabel,
              lookLabel: props.lookLabel,
            })}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
