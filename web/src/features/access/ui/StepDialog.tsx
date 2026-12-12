/**
 * One press of the Selling card in the shared money dialog (`pot/ui/PotDialog.tsx`): the step built in `lib/selling-send.ts`
 * (the call, the check made again right before sending, the look for an earlier try, the read after it), the title and the
 * words of this step, and whatever the step shows or asks above the press. Used for every step that has no form of its own
 * (the backers switch, sending earnings, making or cancelling a change that waits) and by the dialogs that do.
 */

import type { ReactNode, RefObject } from "react";

import { PotDialog } from "@/features/pot/ui/PotDialog";

import type { SellCtx } from "../lib/selling-ctx";
import { explainSale, type SellingStep } from "../lib/selling-send";
import { STEP_LOOK } from "../lib/selling-words";

export function StepDialog({
  ctx,
  step,
  open,
  onClose,
  returnFocus,
  title,
  description,
  confirm,
  done,
  testId,
  movesPot = false,
  children,
}: {
  ctx: SellCtx;
  /** The step; null while the form is not right (the press is off). */
  step: SellingStep | null;
  open: boolean;
  onClose: () => void;
  returnFocus: RefObject<HTMLElement | null>;
  title: string;
  description: string;
  confirm: string;
  done: string;
  testId: string;
  /** The step moves the project's pot (the Money card is told to ask the server again). */
  movesPot?: boolean;
  children: ReactNode;
}) {
  return (
    <PotDialog
      account={ctx.ready.address}
      action={step?.action ?? `sell:idle:${ctx.env.plan}`}
      calls={step?.calls ?? null}
      chainId={ctx.numbers.chainId}
      confirmLabel={confirm}
      description={description}
      detail={step?.detail}
      done={done}
      explain={explainSale}
      landed={step?.landed}
      lookLabel={STEP_LOOK}
      onClose={onClose}
      open={open}
      playMoney={ctx.target.playMoney}
      pot={movesPot ? ctx.numbers.key : undefined}
      problemAction="sell"
      recheck={step?.recheck}
      returnFocus={returnFocus}
      testId={testId}
      title={title}
      verify={step?.verify}
      wallet={ctx.ready.wallet}
    >
      {children}
    </PotDialog>
  );
}
