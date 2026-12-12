/**
 * One project's subscription in "My library" (docs/next-version/ACCESS-AND-PAYMENTS.md 4.3): where it stands (renews on, ends
 * on, ended), the notice of a price that rose past what the person agreed to, and the presses that fit: Stop renewing, Keep my
 * subscription, Renew now, Let it renew, Subscribe again. Each press is one step in the shared money dialog, checked again
 * right before it is sent. What it says is `lib/library-view.ts` and `lib/buy-words.ts`; what it sends is `lib/library-send.ts`.
 */

import type { LibraryPlan } from "@creaton/core/storage/access-library-read.ts";
import { type RefObject, useMemo, useRef, useState } from "react";

import { PotDialog } from "@/features/pot/ui/PotDialog";
import type { PotReady } from "@/features/pot/ui/PotGate";
import { Button } from "@/shared/ui/button";

import * as words from "../lib/buy-words";
import {
  type CardStep,
  cancelStep,
  keepStep,
  type LibraryEnv,
  renewNowStep,
  topUpStep,
} from "../lib/library-send";
import { type SubscriptionAction, subscriptionView } from "../lib/library-view";
import { explainSale } from "../lib/selling-send";
import { STEP_LOOK } from "../lib/selling-words";
import { useKeepFocus } from "./use-keep-focus";

type Pressed = Exclude<SubscriptionAction, "subscribe-again">;

const LABEL: Record<SubscriptionAction, string> = {
  cancel: words.CANCEL_BUTTON,
  keep: words.KEEP_BUTTON,
  renew: words.RENEW_BUTTON,
  "top-up": words.TOP_UP_BUTTON,
  "subscribe-again": words.SUBSCRIBE_AGAIN,
};

export function SubscriptionCard({
  ready,
  chainId,
  env,
  plan,
  name,
  allowance,
  now,
  onChanged,
  readKey,
  onSubscribeAgain,
}: {
  ready: PotReady;
  chainId: number;
  env: LibraryEnv;
  plan: LibraryPlan;
  /** The project's name as people know it. */
  name: string;
  /** What the person has already let the shop take (for a press that raises it). */
  allowance: bigint;
  now: number;
  /** A press landed: the library reads again. */
  onChanged: () => void;
  /** The query key of that read, so focus is kept until it has been drawn. */
  readKey: readonly unknown[];
  /** "Subscribe again" opens the buy sheet for this project. */
  onSubscribeAgain: (opener: HTMLElement | null) => void;
}) {
  const view = subscriptionView(plan, now);
  const [pressed, setPressed] = useState<Pressed | null>(null);
  const [open, setOpen] = useState(false);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  const step: CardStep | null = useMemo(() => {
    switch (pressed) {
      case "cancel":
        return cancelStep(env);
      case "keep":
        return keepStep(env, {
          price: view.keepPrice,
          renewing: plan.subscription.renewing,
          allowance,
        });
      case "renew":
        return renewNowStep(env, { paidUntil: plan.subscription.paidUntil });
      case "top-up":
        return topUpStep(env, { price: view.keepPrice, allowance });
      default:
        return null;
    }
  }, [pressed, env, view.keepPrice, plan.subscription, allowance]);

  // What was pressed may be gone once the step landed and the library read again (Stop renewing becomes Keep my subscription):
  // when focus is lost with it, whether at once or after that read is drawn, it goes to the card's own heading.
  const keepFocus = useKeepFocus([readKey], () => heading.current);

  if (view.state === "none") return null;

  const copy = {
    cancel: [
      words.CANCEL_DIALOG_TITLE,
      words.CANCEL_DESCRIPTION,
      words.CANCEL_DONE,
    ],
    keep: [
      words.KEEP_DIALOG_TITLE,
      words.keepDescription(view.keepPrice),
      words.KEEP_DONE,
    ],
    renew: [
      words.RENEW_DIALOG_TITLE,
      words.RENEW_DESCRIPTION,
      words.RENEW_DONE,
    ],
    "top-up": [
      words.TOP_UP_DIALOG_TITLE,
      words.topUpDescription(view.keepPrice),
      words.TOP_UP_DONE,
    ],
  } as const;
  const text = pressed ? copy[pressed] : null;

  const press = (action: SubscriptionAction) => {
    opener.current = buttons.current.get(action) ?? null;
    if (action === "subscribe-again") {
      onSubscribeAgain(opener.current);
      return;
    }
    setPressed(action);
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    keepFocus();
  };
  const returnFocus: RefObject<HTMLElement | null> = opener;

  return (
    <section
      aria-labelledby={`sub-${plan.plan}`}
      className="flex flex-col gap-2 rounded-md border border-border p-3"
      data-testid="subscription-card"
    >
      <h4
        className="text-sm font-semibold outline-none"
        id={`sub-${plan.plan}`}
        ref={heading}
        tabIndex={-1}
      >
        {words.SUBSCRIPTION_TITLE}: {name}
      </h4>
      {view.line ? (
        <p className="text-sm" data-testid="subscription-line">
          {view.line}
        </p>
      ) : null}
      {view.rise ? (
        <p className="text-sm" data-testid="subscription-rise" role="status">
          {view.rise}
        </p>
      ) : null}
      {view.problem ? (
        <p className="text-sm" data-testid="subscription-problem" role="status">
          {view.problem}
        </p>
      ) : null}
      {view.actions.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {view.actions.map((action) => (
            <Button
              data-testid={`subscription-${action}`}
              key={action}
              onClick={() => press(action)}
              ref={(el) => {
                if (el) buttons.current.set(action, el);
                else buttons.current.delete(action);
              }}
              type="button"
              variant={action === "keep" ? "default" : "outline"}
            >
              {LABEL[action]}
            </Button>
          ))}
        </div>
      ) : null}
      {pressed && text ? (
        <PotDialog
          account={ready.address}
          action={step?.action ?? `subscription:idle:${plan.plan}`}
          calls={step?.calls ?? null}
          chainId={chainId}
          confirmLabel={LABEL[pressed]}
          description={text[1]}
          detail={step?.detail}
          done={text[2]}
          explain={explainSale}
          landed={step?.landed}
          lookLabel={STEP_LOOK}
          onClose={close}
          onLanded={onChanged}
          open={open}
          playMoney
          problemAction="subscription"
          recheck={step?.recheck}
          returnFocus={returnFocus}
          testId={`subscription-${pressed}-dialog`}
          title={text[0]}
          verify={step?.verify}
          wallet={ready.wallet}
        >
          <p className="text-sm">{view.line}</p>
        </PotDialog>
      ) : null}
    </section>
  );
}
