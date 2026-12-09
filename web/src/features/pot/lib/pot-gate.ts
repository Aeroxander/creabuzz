/**
 * What stands in front of a money press on a project's page: the one thing still missing before the person can send a
 * step, said in plain words, with the one press that fixes it when there is one. The order is the phone app's
 * (`app/src/features/pot/use-pot.tsx`, `WalletGate`): this build's network, a wallet in this browser, an account it shares,
 * the wallet's network, and while that is not known yet, nothing to press.
 *
 * Until web has passkey accounts for the pot, the sender is the wallet in this browser only.
 *
 * Pure and alias-free on purpose: `pot-gate.test.mjs` drives it under `node --test`, and `ui/PotGate.tsx` only draws its
 * answer.
 */

import { buildFits } from "@creaton/core/pot/build-fit.ts";
import type { PotNetwork } from "@creaton/core/pot/network.ts";

/** What the gate reads. */
export interface PotGateInput {
  /** The pot's network this build names (`potNetwork()`), or null when it names none. */
  network: PotNetwork | null;
  /** The network the project's record lives on. */
  chainId: number;
  /** A wallet is injected in this browser. */
  walletPresent: boolean;
  /** The account the wallet shares with this page without asking, or null until the person connects. */
  address: string | null;
  /** True on the project's network, false on another, undefined while not known. */
  onChain: boolean | undefined;
  /** What the press is for, said after "to": "back this project". */
  what: string;
}

/** The press a gate offers: its words, and its words while the wallet has not answered. */
interface GateButton {
  action: "connect" | "switch";
  label: string;
  busyLabel: string;
}

/** Where the person stands: ready to send, or the one sentence (and maybe one press) in front of the screen. */
export type PotGateState =
  | { kind: "ready" }
  | {
      kind:
        | "no-network"
        | "other-network"
        | "no-wallet"
        | "connect"
        | "wrong-network"
        | "checking";
      sentence: string;
      button: GateButton | null;
    };

const WAITING = "Waiting for your wallet…";

/** The sentence for a build that cannot take part in this project's money, by why. */
export const BUILD_WORDS = {
  "no-network":
    "Money steps are not switched on in this version of the app, so nothing can be sent from here.",
  "other-network":
    "This version of the app is for a different test network than this project, so nothing can be sent from here.",
} as const;

/** The one thing missing before a press, or ready. */
export function potGate(input: PotGateInput): PotGateState {
  const fits = buildFits(input.network, input.chainId);
  if (fits === "no-network")
    return {
      kind: "no-network",
      sentence: BUILD_WORDS["no-network"],
      button: null,
    };
  if (fits === "other")
    return {
      kind: "other-network",
      sentence: BUILD_WORDS["other-network"],
      button: null,
    };
  if (!input.walletPresent)
    return {
      kind: "no-wallet",
      sentence: `Open this page in a browser with a wallet to ${input.what}.`,
      button: null,
    };
  if (!input.address)
    return {
      kind: "connect",
      sentence: `Connect your wallet to ${input.what}.`,
      button: {
        action: "connect",
        label: "Connect your wallet",
        busyLabel: WAITING,
      },
    };
  if (input.onChain === false)
    return {
      kind: "wrong-network",
      sentence: `Your wallet is on another network. Switch it to this project's test network to ${input.what}.`,
      button: { action: "switch", label: "Switch network", busyLabel: WAITING },
    };
  // Not known yet: nothing to press. A press now could be sent on whatever network the wallet is on.
  if (input.onChain === undefined)
    return {
      kind: "checking",
      sentence: "Checking your wallet's network…",
      button: null,
    };
  return { kind: "ready" };
}
