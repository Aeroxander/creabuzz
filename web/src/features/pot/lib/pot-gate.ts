/**
 * What stands in front of a money press on a project's page: the one thing still missing before the person can send a
 * step, said in plain words, with the one press that fixes it when there is one. The order is the phone app's
 * (`app/src/features/pot/use-pot.tsx`, `WalletGate`): this build's network, a wallet in this browser, an account it shares,
 * the wallet's network, and while that is not known yet, nothing to press.
 *
 * When the person's passkey account is the sender (web's acting-account choice, `use-pot-wallet.ts`), the wallet steps are
 * not in front of it: its own are, in the phone app's order (`PasskeyGate`): its network, finding its account, and an
 * account the network gives another address for.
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
  /**
   * Where the passkey account stands when it is the sender; left out for the browser wallet. "other-network": it lives on
   * another network than the project; "reading": its address is being worked out; "unreadable": it could not be;
   * "mismatch": the network gives another address for it than its passkey makes; "ok": `address` is its address.
   */
  passkey?: PasskeyRead;
  /**
   * While the passkey account is the sender: a wallet is in this browser too, so the person can send from it instead (the
   * pot's sender line offers that press, `ui/PotGate.tsx`). A sentence then never asks for a browser with a wallet.
   */
  walletToo?: boolean;
}

/** Where a passkey account stands (see `PotGateInput.passkey`). */
export type PasskeyRead =
  | "other-network"
  | "reading"
  | "unreadable"
  | "mismatch"
  | "ok";

/** The press a gate offers: its words, and its words while the wallet has not answered. */
interface GateButton {
  action: "connect" | "switch" | "retry";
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
        | "checking"
        | "account-other-network"
        | "account-reading"
        | "account-unreadable"
        | "account-mismatch";
      sentence: string;
      button: GateButton | null;
    };

const WAITING = "Waiting for your wallet…";

const FINDING = "Finding your account…";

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
  if (input.passkey !== undefined) return passkeyGate(input.passkey, input);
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

/** The passkey account's own steps in front of a press (the wallet's do not apply to it). */
function passkeyGate(read: PasskeyRead, input: PotGateInput): PotGateState {
  const walletToo = input.walletToo === true;
  if (read === "other-network")
    return {
      kind: "account-other-network",
      sentence: `Your passkey account is on a different network than this project, so nothing can be sent from it. ${walletToo ? "Use your browser wallet instead" : "Open this page in a browser with a wallet"} to ${input.what}.`,
      button: null,
    };
  if (read === "mismatch")
    return {
      kind: "account-mismatch",
      sentence: `The network gave a different address for your account than the one your passkey makes, so nothing is sent from it. ${walletToo ? "Use your browser wallet instead, or try again later." : "Try again later, or open this page in a browser with a wallet."}`,
      button: null,
    };
  if (read === "unreadable" || (read === "ok" && !input.address))
    return {
      kind: "account-unreadable",
      sentence: `Your account could not be found just now, so nothing can be sent from it. ${walletToo ? "Try again in a moment, or use your browser wallet instead." : "Try again in a moment."}`,
      button: { action: "retry", label: "Try again", busyLabel: FINDING },
    };
  if (read === "reading")
    return { kind: "account-reading", sentence: FINDING, button: null };
  return { kind: "ready" };
}

/** What a dialog says when the wallet changed under it, by what is missing now; any other state says its own sentence. */
const HELD_WORDS: Partial<
  Record<Exclude<PotGateState["kind"], "ready">, string>
> = {
  connect:
    "Your wallet is no longer connected to this page, so nothing can be sent from it. Connect it again to go on, or close this.",
  "wrong-network":
    "Your wallet moved to another network, so nothing can be sent from it. Switch it back to this project's test network to go on, or close this.",
};

/** What a dialog left open says when the gate in front of it is no longer ready, and the one press that fixes it. */
export interface GateHeld {
  sentence: string;
  button: GateButton | null;
}

/**
 * Whether a gate that stopped being ready keeps what it drew: only while a dialog opened under it is still open, so the
 * dialog (and what the person was reading in it) is not taken from under them, and only when it was ready before. The
 * dialog then says what changed, with the press that fixes it; once it closes, the gate says what is missing as usual.
 */
export function gateHeld({
  state,
  dialogsOpen,
  wasReady,
}: {
  state: PotGateState;
  /** How many dialogs opened under this gate are open now. */
  dialogsOpen: number;
  /** The gate was ready before, so there is an account the dialog was opened for. */
  wasReady: boolean;
}): GateHeld | null {
  if (state.kind === "ready" || dialogsOpen === 0 || !wasReady) return null;
  return {
    sentence: HELD_WORDS[state.kind] ?? state.sentence,
    button: state.button,
  };
}
