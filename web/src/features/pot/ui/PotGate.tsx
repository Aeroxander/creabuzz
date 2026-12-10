/**
 * Stands in front of a money press on a project's page: when the person cannot send yet it says, in one sentence, what is
 * missing, with the one press that fixes it when there is one; when they can, it draws its children with the sender and
 * the account. What it says is decided by `lib/pot-gate.ts`; this only draws it. When this browser has both a wallet and a
 * passkey account, the gate that speaks also says which one acts, with the press to the other (`lib/pot-sender.ts`).
 */

import type { MoneyWallet } from "@creaton/core/pot/send/wallet-types.ts";
import { moneyProblem } from "@creaton/core/pot/words/money-copy.ts";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

import { Button } from "@/shared/ui/button";

import { passkeyChainId } from "@/features/launchpad/lib/acting-account";

import { gateHeld, potGate } from "../lib/pot-gate";
import { potNetwork } from "../lib/pot-network";
import { senderSwitch } from "../lib/pot-sender";
import { usePotWallet } from "../use-pot-wallet";

/** What the gate hands its children once the person can send. */
export interface PotReady {
  /** The account that acts (the wallet's, or the passkey account): the numbers are read for it and the step is sent from it. */
  address: string;
  wallet: MoneyWallet;
}

/** What a dialog left open says when the wallet changed under it, and the press that fixes it. */
interface PotGateHeld {
  sentence: string;
  /** The press's words (while the wallet has not answered too), or null when there is nothing to press. */
  label: string | null;
  busy: boolean;
  /** Why the last press did not work, or null. */
  problem: string | null;
  press: () => void;
}

interface PotGateLink {
  /** A dialog under the gate opened: the gate keeps it while it is open. Returns the call that lets go. */
  hold: () => () => void;
  held: PotGateHeld | null;
}

const GateLink = createContext<PotGateLink | null>(null);

/** The gate a dialog is drawn under (null outside one): hold it while open, and say what it says when it is held. */
export function usePotGateLink(): PotGateLink | null {
  return useContext(GateLink);
}

export function PotGate({
  chainId,
  what,
  quiet = false,
  children,
}: {
  /** The network the project's record lives on. */
  chainId: number;
  /** What the press is for, said after "to": "back this project". */
  what: string;
  /**
   * Draw nothing until the person can send: for a second gate on the same card, so the one that speaks (the Back box's) is
   * the only owner of "Connect your wallet" and the like.
   */
  quiet?: boolean;
  children: (ready: PotReady) => ReactNode;
}) {
  const pot = usePotWallet(chainId);
  const [problem, setProblem] = useState<string | null>(null);
  // Dialogs opened under the gate and still open, and what the gate last handed them.
  const [dialogsOpen, setDialogsOpen] = useState(0);
  const last = useRef<PotReady | null>(null);
  const hold = useCallback(() => {
    setDialogsOpen((n) => n + 1);
    return () => setDialogsOpen((n) => n - 1);
  }, []);
  const state = potGate({
    network: potNetwork(),
    chainId,
    walletPresent: pot.present,
    address: pot.address,
    onChain: pot.onChain,
    what,
    ...(pot.passkey === undefined
      ? {}
      : { passkey: pot.passkey, walletToo: pot.walletPresent }),
  });
  const readyAddress = state.kind === "ready" ? pot.address : null;
  if (readyAddress)
    last.current = { address: readyAddress, wallet: pot.wallet };
  const held = gateHeld({
    state,
    dialogsOpen,
    wasReady: last.current !== null,
  });
  const button = state.kind === "ready" ? null : state.button;
  const mutation =
    button?.action === "switch"
      ? pot.switchNetwork
      : button?.action === "retry"
        ? pot.retry
        : pot.connect;
  const busy = mutation.isPending;
  const press = () => {
    // Kept focusable while the wallet has not answered, so a keyboard does not lose its place; a second press does nothing.
    if (busy) return;
    setProblem(null);
    mutation.mutate(undefined, {
      // A Try again that found nothing says so in the gate's own sentence, which stays: no second sentence.
      onError: (error) =>
        setProblem(
          button?.action === "retry" ? null : moneyProblem(error, "connect"),
        ),
    });
  };

  // The dialog that was held closed: what it was opened from is gone with it, so focus goes to the gate's press (or its
  // sentence) instead of falling to the page.
  const gatePress = useRef<HTMLButtonElement>(null);
  const gateSentence = useRef<HTMLParagraphElement>(null);
  const wasHeld = useRef(false);
  const shown = held !== null;
  useEffect(() => {
    const was = wasHeld.current;
    wasHeld.current = shown;
    const lost =
      document.activeElement === document.body ||
      document.activeElement === null;
    if (was && !shown && lost)
      (gatePress.current ?? gateSentence.current)?.focus();
  }, [shown]);

  // Which account acts, with the press to the other when this browser has both: said by the gate that speaks (never a
  // quiet one, so the press has one owner), first in every state, so the press keeps its place when the gate changes.
  const choice = quiet ? null : senderSwitch(pot.sender, passkeyChainId());
  const switcher = choice ? (
    <p
      className="mt-3 text-sm text-muted-foreground"
      data-sender={pot.sender.kind ?? ""}
      data-testid="pot-sender"
    >
      {choice.line}{" "}
      <button
        className="underline"
        data-testid="pot-sender-switch"
        onClick={() => pot.chooseSender(choice.to)}
        type="button"
      >
        {choice.label}
      </button>
    </p>
  ) : null;

  if (readyAddress)
    return (
      <>
        {switcher}
        <GateLink.Provider value={{ hold, held: null }}>
          {children({ address: readyAddress, wallet: pot.wallet })}
        </GateLink.Provider>
      </>
    );
  if (held && last.current)
    return (
      <>
        {switcher}
        <GateLink.Provider
          value={{
            hold,
            held: {
              sentence: held.sentence,
              label: held.button
                ? busy
                  ? held.button.busyLabel
                  : held.button.label
                : null,
              busy,
              problem,
              press,
            },
          }}
        >
          {children(last.current)}
        </GateLink.Provider>
      </>
    );
  if (state.kind === "ready" || quiet) return switcher;

  return (
    <>
      {switcher}
      <div
        className="mt-3 flex flex-col gap-2"
        data-state={state.kind}
        data-testid="pot-gate"
      >
        <p
          className="text-sm text-muted-foreground"
          ref={gateSentence}
          role="status"
          tabIndex={-1}
        >
          {state.sentence}
        </p>
        {problem ? (
          <p className="text-sm text-destructive" role="alert">
            {problem}
          </p>
        ) : null}
        {button ? (
          <Button
            aria-disabled={busy}
            className="self-start"
            data-testid="pot-gate-button"
            onClick={press}
            ref={gatePress}
            size="sm"
            type="button"
            variant="outline"
          >
            {busy ? button.busyLabel : button.label}
          </Button>
        ) : null}
      </div>
    </>
  );
}
