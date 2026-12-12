/**
 * What sends a person's money steps, as every screen and every sender sees it: the sender shape (`MoneyWallet`), why a step
 * stopped (`WalletStepError`), and the small readers a screen uses before it offers a press.
 *
 * Two senders have this shape: the wallet in the browser (`injected-wallet.ts`) and the person's passkey account. The
 * phone app and the web app share this file, so a step is guarded the same way in both.
 */
import type { MoneyCall } from "./amount.ts";

/** A log as the network returns it (`eth_getLogs`). */
export interface ChainLog {
  address: string;
  topics: string[];
  data: string;
  blockNumber: string;
  /** The transaction the log came from (the network gives it with every log). */
  transactionHash?: string;
}

export interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
}

/**
 * A call that went out: its hash, the account that sent it, and its nonce (its place in that account's order of calls),
 * or null when the network did not say. A wallet that speeds a call up or cancels it sends another call with the same
 * nonce under a new hash, so the nonce is what tells "replaced" from "never seen".
 */
export interface SentCall {
  hash: string;
  from: string;
  nonce: number | null;
}

/** The two ways a step can be sent: the wallet in this browser, or the person's own passkey account. */
export type SenderKind = "wallet" | "passkey";

/**
 * Whether a sender can send now, and when it cannot, why: nothing injected in this browser (`no-wallet`), the server
 * has not switched passkey sending on (`not-set-up`), or this browser holds no passkey that can own an account
 * (`no-passkey`).
 */
export type SenderAvailability =
  | { ok: true }
  | { ok: false; reason: "no-wallet" | "not-set-up" | "no-passkey" };

/** What a send is doing now, for a sender that has more than one stage to show. */
export type SendPhase =
  | "preparing"
  | "checking"
  | "signing"
  | "sending"
  | "confirming";

interface SendOptions {
  onPhase?: (phase: SendPhase) => void;
  /**
   * Called as soon as something is out, before the sender knows whether the network took it: from here it may land
   * without the sender ever hearing, so a caller that must not send it twice records it here. A sender that sends the
   * whole step as one operation (`capabilities.atomicBatch`) calls it once, when the operation is signed. A sender that
   * sends call by call calls it once per call, the moment that call has a hash, with `index`: the call's place among
   * the calls it was given.
   */
  onSent?: (sent: SentCall, index?: number) => void;
  /**
   * The account the calls were built for. A sender that can show another account (a browser wallet, where the person
   * changes it) sends from this one only, and stops with "account-changed" before anything goes out when the wallet
   * shows another.
   */
  from?: string;
}

/** What a sender can and cannot do, so a screen asks before it offers a press. */
export interface SenderCapabilities {
  /** Can sign a message (typed data) for the account. */
  signsMessages: boolean;
  /** Sends all calls of a step as one all-or-nothing operation. */
  atomicBatch: boolean;
  /** The network fee is paid by the server, not the account. */
  feeSponsored: boolean;
}

/** Why a wallet step stopped. `landed` counts the calls of the batch that did land before it. */
export class WalletStepError extends Error {
  readonly reason:
    | "no-wallet"
    | "not-set-up"
    | "no-passkey"
    | "account-mismatch"
    | "account-changed"
    | "not-known"
    | "wrong-network"
    | "reverted"
    | "pending"
    | "replaced"
    | "failed";
  readonly landed: number;
  readonly cause?: unknown;
  /** The hash of the call that was sent but whose outcome is not known yet ("pending" only). */
  readonly hash?: string;
  /** Who sent that call and its nonce ("pending" from `sendCalls` only). */
  readonly sent?: Omit<SentCall, "hash">;

  // Fields are set by hand, not as constructor parameter properties: this file is also run as it is by node's tests,
  // which strip types and cannot turn a parameter property into an assignment.
  constructor(
    reason: WalletStepError["reason"],
    landed: number,
    cause?: unknown,
    hash?: string,
    sent?: Omit<SentCall, "hash">,
  ) {
    super(reason);
    this.name = "WalletStepError";
    this.reason = reason;
    this.landed = landed;
    this.cause = cause;
    this.hash = hash;
    this.sent = sent;
  }

  /** Which sender stopped the step, set by the money send so the words fit it; absent from a sender's own error. */
  sender?: SenderKind;
}

/** Whether `error` is a passkey account's refusal because the server's address for it is not the one worked out on this phone. */
export function isAccountMismatch(error: unknown): boolean {
  return (
    error instanceof WalletStepError && error.reason === "account-mismatch"
  );
}

/**
 * What sends a person's money steps: the injected wallet or the passkey account (each client picks). The three members
 * marked optional are always given by the two real senders and may be left out by a stand-in in a test; read them with
 * `senderKind`, `senderAvailability` and `senderCapabilities`.
 */
export interface MoneyWallet {
  readonly kind?: SenderKind;
  availability?(): SenderAvailability;
  readonly capabilities?: SenderCapabilities;
  isAvailable(): boolean;
  /** The account the wallet already shares with this site, without asking; null when it shares none. */
  connectedAddress(): Promise<string | null>;
  /** The account to send from; the wallet may ask the person to connect. */
  getAddress(): Promise<string>;
  /** Send `calls` in order on chain `chainId`, each landing before the next. */
  sendCalls(
    calls: readonly MoneyCall[],
    chainId: number,
    options?: SendOptions,
  ): Promise<{ txHash: string; status: "confirmed"; userOpHash?: string }>;
  /** A read-only call's raw answer. */
  readCall(to: string, data: string): Promise<string>;
  /** The network's newest block number. */
  blockNumber(): Promise<number>;
  /**
   * The time (unix seconds) of block `block` or the newest one, as the network keeps it. Optional: a sender that cannot say
   * leaves it out and a caller falls back to the browser's clock.
   */
  blockTime?(block: number | "latest"): Promise<number>;
  /** The network the wallet is on now. */
  chainId(): Promise<number>;
  /** Ask the wallet to sign typed data (EIP-712) as `from`; its signature. Never a transfer. */
  signTypedData(from: string, typedData: unknown): Promise<string>;
  /**
   * Ask the wallet to sign a line of text as `from` (`personal_sign`); its signature. Never a transfer. Optional: the
   * passkey account cannot sign this kind of text yet, so a caller that needs it asks `typeof sender.signMessage`.
   */
  signMessage?(from: string, message: string): Promise<string>;
  /** Logs of `address` with `topics`, from block `from` to `to` (both included). Callers keep the range small. */
  getLogs(filter: {
    address: string;
    topics: (string | null)[];
    from: number;
    to: number;
  }): Promise<ChainLog[]>;
  /** Make sure the wallet is on chain `chainId`, asking it to switch when it is not. */
  ensureChain(chainId: number): Promise<void>;
  /**
   * What became of a call sent earlier: landed, reverted, still waiting (it, or another call in its place), replaced
   * (its hash is gone but its nonce was used: the wallet sped it up or cancelled it, so it may have landed under another
   * hash; also said when its nonce is not known), or unknown to the network (dropped, never mined, nothing in its
   * place). Call `ensureChain` first: on another network every hash is unknown, so a caller that would send again on
   * "unknown" or "replaced" checks `chainId()` after the answer (`send-step.ts` does).
   */
  outcomeOf(
    sent: SentCall,
  ): Promise<"landed" | "reverted" | "waiting" | "replaced" | "unknown">;
}

/** Which kind of sender this is (a stand-in without one is a wallet). */
export function senderKind(sender: MoneyWallet): SenderKind {
  return sender.kind ?? "wallet";
}

/** Whether `sender` can send now, and why not. */
export function senderAvailability(sender: MoneyWallet): SenderAvailability {
  return (
    sender.availability?.() ??
    (sender.isAvailable() ? { ok: true } : { ok: false, reason: "no-wallet" })
  );
}

/** What `sender` can do (a stand-in without a list is a plain wallet). */
export function senderCapabilities(sender: MoneyWallet): SenderCapabilities {
  return (
    sender.capabilities ?? {
      signsMessages: true,
      atomicBatch: false,
      feeSponsored: false,
    }
  );
}

/**
 * Logs over a window that may be wider than a wallet's node allows in one ask: read in pieces of `chunk` blocks, newest
 * piece first, at most `pieces` of them (bounded; what lies before is not read and the caller is told so).
 */
export async function readLogsBack(
  wallet: Pick<MoneyWallet, "getLogs">,
  filter: { address: string; topics: (string | null)[] },
  window: { from: number; to: number; chunk?: number; pieces?: number },
): Promise<{ logs: ChainLog[]; complete: boolean }> {
  const chunk = window.chunk ?? 10_000;
  const pieces = window.pieces ?? 5;
  const logs: ChainLog[] = [];
  let to = window.to;
  for (let piece = 0; piece < pieces; piece += 1) {
    if (to < window.from) return { logs, complete: true };
    const from = Math.max(window.from, to - chunk + 1);
    logs.unshift(...(await wallet.getLogs({ ...filter, from, to })));
    to = from - 1;
  }
  return { logs, complete: to < window.from };
}

/** An address from a 32-byte call answer, or null. */
export function addressFromWord(word: string): string | null {
  const hex = word.replace(/^0x/, "");
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) return null;
  return `0x${hex.slice(24).toLowerCase()}`;
}
