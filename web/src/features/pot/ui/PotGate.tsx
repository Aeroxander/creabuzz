/**
 * Stands in front of a money press on a project's page: when the person cannot send yet it says, in one sentence, what is
 * missing, with the one press that fixes it when there is one; when they can, it draws its children with the sender and
 * the account. What it says is decided by `lib/pot-gate.ts`; this only draws it.
 */

import type { MoneyWallet } from "@creaton/core/pot/send/wallet-types.ts";
import { moneyProblem } from "@creaton/core/pot/words/money-copy.ts";
import { type ReactNode, useState } from "react";

import { Button } from "@/shared/ui/button";

import { potGate } from "../lib/pot-gate";
import { potNetwork } from "../lib/pot-network";
import { usePotWallet } from "../use-pot-wallet";

/** What the gate hands its children once the person can send. */
export interface PotReady {
  /** The account the wallet shares with this page: the numbers are read for it and the step is sent from it. */
  address: string;
  wallet: MoneyWallet;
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
  const state = potGate({
    network: potNetwork(),
    chainId,
    walletPresent: pot.present,
    address: pot.address,
    onChain: pot.onChain,
    what,
  });
  if (state.kind === "ready" && pot.address)
    return <>{children({ address: pot.address, wallet: pot.wallet })}</>;
  if (state.kind === "ready" || quiet) return null;

  const { button } = state;
  const mutation =
    button?.action === "switch" ? pot.switchNetwork : pot.connect;
  const busy = mutation.isPending;
  const press = () => {
    // Kept focusable while the wallet has not answered, so a keyboard does not lose its place; a second press does nothing.
    if (busy) return;
    setProblem(null);
    mutation.mutate(undefined, {
      onError: (error) => setProblem(moneyProblem(error, "connect")),
    });
  };
  return (
    <div
      className="mt-3 flex flex-col gap-2"
      data-state={state.kind}
      data-testid="pot-gate"
    >
      <p className="text-sm text-muted-foreground" role="status">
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
          size="sm"
          type="button"
          variant="outline"
        >
          {busy ? button.busyLabel : button.label}
        </Button>
      ) : null}
    </div>
  );
}
