/**
 * Showing your backs: the one-press offer after a Back lands ("Show this on your profile"), and the switch on your own
 * profile that hides them or shows them again. What is offered and said comes from `lib/show-backs.ts`; the presses
 * from `use-show-backs.ts`.
 */

import {
  type MoneyWallet,
  senderKind,
} from "@creaton/core/pot/send/wallet-types.ts";
import { type RefObject, useId, useRef, useState } from "react";

import { walletAvailable } from "@/features/identity/lib/siwe";
import { Button } from "@/shared/ui/button";

import {
  backsSwitch,
  HIDDEN_NOW,
  offerText,
  SHOWN_NOW,
  showOffer,
} from "../lib/show-backs";
import { pressable, useFocusAfterRetry } from "../use-read-retry";
import { useShowBacks } from "../use-show-backs";

/**
 * After a Back from `account` landed: one press links that account so the profile lists what it backs, and nothing is
 * signed when the wallet shows another account by then. Nothing for someone signed out, a sender that is not this
 * browser's wallet, an account already shown, or a person who hid their backs (their own profile turns them back on).
 *
 * Drawn under a row's Back button too: every part takes the row's full width, so its sentences wrap on a phone.
 */
export function ShowBacksOffer({
  account,
  wallet,
  returnFocus,
}: {
  account: string;
  wallet: MoneyWallet;
  /** Where focus goes once the offer is gone (the Back button). */
  returnFocus: RefObject<HTMLElement | null>;
}) {
  const backs = useShowBacks();
  const [dismissed, setDismissed] = useState(false);
  if (!backs.me || senderKind(wallet) !== "wallet" || !walletAvailable())
    return null;
  if (backs.done === "shown")
    return (
      <p
        className="w-full min-w-0 text-sm"
        data-testid="show-backs-done"
        role="status"
      >
        {SHOWN_NOW}
      </p>
    );
  if (dismissed || !backs.showing) return null;
  const offer = showOffer(backs.showing, account);
  const text = offerText(offer);
  if (!text) return null;
  return (
    <div
      className="flex w-full min-w-0 flex-col gap-2 rounded-lg border border-border p-3"
      data-testid="show-backs-offer"
    >
      <p className="text-sm" role="status">
        {text}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          aria-disabled={backs.busy}
          onClick={async () => {
            if (backs.busy) return;
            await backs.show(account);
            // The offer's buttons are gone once it worked: focus goes back to where the Back started.
            returnFocus.current?.focus();
          }}
          size="sm"
          type="button"
        >
          {backs.busy
            ? "Waiting for your wallet…"
            : "Show this on your profile"}
        </Button>
        <Button
          onClick={() => {
            setDismissed(true);
            returnFocus.current?.focus();
          }}
          size="sm"
          type="button"
          variant="ghost"
        >
          Not now
        </Button>
      </div>
      {backs.problem ? (
        <p
          className="text-sm text-destructive"
          data-testid="show-backs-problem"
          role="alert"
        >
          {backs.problem}
        </p>
      ) : null}
    </div>
  );
}

/** On your own profile: whether your backs show, and one press to hide them or show them again. */
export function ShowBacksSwitch() {
  const backs = useShowBacks();
  const textId = useId();
  const switchRef = useRef<HTMLButtonElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  // Try again found the answer and its button is gone: focus goes to the switch (or, when it cannot be pressed, to
  // the block holding it) instead of falling to the page.
  useFocusAfterRetry(
    backs.failed,
    backs.reading,
    () => pressable(switchRef) ?? wrapRef.current,
  );
  if (!backs.me) return null;
  if (backs.failed)
    return (
      <div className="mt-2 flex flex-col gap-2" data-testid="show-backs-failed">
        <p className="text-sm">
          Whether your backs show could not be read just now.
        </p>
        <Button
          className="self-start"
          onClick={backs.reading.retry}
          size="sm"
          type="button"
          variant="outline"
        >
          Try again
        </Button>
      </div>
    );
  if (!backs.showing) return null;
  const state = backsSwitch(backs.showing, walletAvailable());
  return (
    <div className="mt-2 flex flex-col gap-1" ref={wrapRef} tabIndex={-1}>
      <Button
        aria-checked={state.checked}
        aria-describedby={textId}
        aria-disabled={backs.busy}
        className="self-start"
        data-testid="show-backs-switch"
        disabled={state.press === null}
        onClick={() => {
          if (backs.busy) return;
          void (state.press === "hide" ? backs.hide() : backs.show());
        }}
        ref={switchRef}
        role="switch"
        size="sm"
        type="button"
        variant={state.checked ? "outline" : "default"}
      >
        Show my backs on my profile
        <span aria-hidden className="ml-2 text-xs font-semibold">
          {state.checked ? "On" : "Off"}
        </span>
      </Button>
      <p className="text-xs text-muted-foreground" id={textId}>
        {state.text}
      </p>
      {backs.done ? (
        <p className="text-sm" data-testid="show-backs-done" role="status">
          {backs.done === "shown" ? SHOWN_NOW : HIDDEN_NOW}
        </p>
      ) : null}
      {backs.problem ? (
        <p
          className="text-sm text-destructive"
          data-testid="show-backs-problem"
          role="alert"
        >
          {backs.problem}
        </p>
      ) : null}
    </div>
  );
}
