/**
 * The person's wallet in this browser (an injected EIP-1193 provider, `window.ethereum`), behind the small sender shape
 * the launchpad flows use (`getAddress`, `sendCalls`, `isAvailable`), plus a read and a no-prompt address lookup.
 *
 * Calls are sent one at a time, and each one must land before the next is sent: the round can only take dollars the
 * approval before it allowed. Waiting is bounded; a call that has not landed in time is reported as such, never as done
 * and never as failed. Each call is reported the moment it has a hash (`onSent`), so the caller can remember it before
 * the wait begins.
 *
 * The wallet's yes is not taken on trust. A switch of network is read back before anything is sent, the network is read
 * again before every call (a call may wait two minutes, and the person can change network meanwhile), each call names
 * its network so the wallet itself refuses another, and the calls go out from the account they were built for or not at
 * all.
 *
 * The other sender is the person's passkey account (sponsored fees); each client picks between the two.
 */
import { walletError } from "../../launchpad/wallet-errors.ts";
import { addNetworkRequest, type PotNetwork } from "../network.ts";
import {
  type ChainLog,
  type Eip1193Provider,
  type MoneyWallet,
  WalletStepError,
} from "./wallet-types.ts";

/** How long a call may take to land: about two minutes, polled every 1.5 seconds. */
const RECEIPT_POLLS = 80;
const RECEIPT_POLL_MS = 1_500;

/** How long a wallet that said yes to a switch is given to show the new network: five reads, 200 ms apart. */
const SETTLE_READS = 5;
const SETTLE_MS = 200;

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The wallet this browser injected (`window.ethereum`), or undefined when there is none. */
export function browserProvider(): Eip1193Provider | undefined {
  if (typeof window === "undefined") return undefined;
  const injected = (window as { ethereum?: unknown }).ethereum;
  return injected && typeof (injected as Eip1193Provider).request === "function"
    ? (injected as Eip1193Provider)
    : undefined;
}

/** Whether a wallet's refusal to switch says "I do not know this network" (EIP-3085's code, bare or inside what a wallet wraps it in). */
function unknownNetwork(error: unknown): boolean {
  const code = (value: unknown): unknown =>
    value && typeof value === "object"
      ? (value as { code?: unknown }).code
      : undefined;
  const inner = (value: unknown): unknown =>
    value && typeof value === "object"
      ? (value as { data?: { originalError?: unknown } }).data?.originalError
      : undefined;
  return code(error) === 4902 || code(inner(error)) === 4902;
}

/**
 * The wallet in this browser as a sender. `network` gives the network this build is for (or null when it names none): a
 * wallet that has never heard of that network is offered it by name. Each client passes its own; there is no default,
 * so a client cannot send on a network it did not name.
 */
export function injectedWallet(
  network: () => PotNetwork | null,
  provider: Eip1193Provider | undefined = browserProvider(),
  timing: { polls?: number; pollMs?: number; settleMs?: number } = {},
): MoneyWallet {
  const polls = timing.polls ?? RECEIPT_POLLS;
  const pollMs = timing.pollMs ?? RECEIPT_POLL_MS;
  const settleMs = timing.settleMs ?? SETTLE_MS;

  const need = (): Eip1193Provider => {
    if (!provider) throw new WalletStepError("no-wallet", 0);
    return provider;
  };

  const ask = async (method: string, params?: unknown[]) => {
    try {
      return await need().request({ method, params });
    } catch (error) {
      if (error instanceof WalletStepError) throw error;
      throw walletError(error);
    }
  };

  const firstAccount = (accounts: unknown): string | null =>
    Array.isArray(accounts) && typeof accounts[0] === "string"
      ? accounts[0].toLowerCase()
      : null;

  /** Whether the wallet says, asked without a prompt, that it is on `chainId` now. */
  async function isOn(chainId: number): Promise<boolean> {
    const now = await ask("eth_chainId");
    return typeof now === "string" && Number.parseInt(now, 16) === chainId;
  }

  async function onChain(chainId: number) {
    if (await isOn(chainId)) return;
    const target = [{ chainId: `0x${chainId.toString(16)}` }];
    try {
      // Asked raw: the wallet's own error keeps its code, which says whether it knows the network at all.
      await need().request({
        method: "wallet_switchEthereumChain",
        params: target,
      });
    } catch (error) {
      if (error instanceof WalletStepError) throw error;
      // A wallet that has never heard of the network is offered it, with its name, node address and currency from the app's
      // own settings; the person says yes or no in the wallet. Anything else (a no, a busy wallet) is a wrong network.
      const known = network();
      const request =
        unknownNetwork(error) && known?.chainId === chainId
          ? addNetworkRequest(known)
          : null;
      if (!request) throw new WalletStepError("wrong-network", 0, error);
      try {
        await ask("wallet_addEthereumChain", [request]);
        // Most wallets move to a network they were just given; one that does not is asked to switch now that it knows it.
        const after = await ask("eth_chainId");
        if (typeof after !== "string" || Number.parseInt(after, 16) !== chainId)
          await ask("wallet_switchEthereumChain", target);
      } catch (added) {
        throw new WalletStepError("wrong-network", 0, added);
      }
    }
    // The wallet said yes; that is not yet the network. Some wallets answer before they have moved and a few answer yes
    // and stay, so the network is read back, a bounded number of times, and a wallet still elsewhere is a wrong network.
    for (let read = 0; read < SETTLE_READS; read += 1) {
      if (read > 0) await sleep(settleMs);
      if (await maybe(() => isOn(chainId))) return;
    }
    throw new WalletStepError("wrong-network", 0);
  }

  /** A hex quantity as a number, or null. */
  const quantity = (value: unknown): number | null => {
    if (typeof value !== "string" || !/^0x[0-9a-fA-F]{1,13}$/.test(value))
      return null;
    return Number.parseInt(value, 16);
  };

  /** How many calls `from` has sent, as of `tag`; throws when the network does not say. */
  async function callCount(from: string, tag: "latest" | "pending") {
    const count = quantity(await ask("eth_getTransactionCount", [from, tag]));
    if (count === null) throw new Error("The network did not give a count.");
    return count;
  }

  /** Best effort: a lookup that fails gives null, never a failed step. */
  async function maybe<T>(lookup: () => Promise<T>): Promise<T | null> {
    try {
      return await lookup();
    } catch {
      return null;
    }
  }

  /** A sent call's nonce, from the network's copy of it, or null. */
  async function nonceOf(hash: string): Promise<number | null> {
    const tx = await maybe(() => ask("eth_getTransactionByHash", [hash]));
    return tx && typeof tx === "object"
      ? quantity((tx as { nonce?: unknown }).nonce)
      : null;
  }

  /** The receipt's status ("0x1" landed, anything else reverted), or null while there is none. */
  async function receiptStatus(hash: string): Promise<string | null> {
    const receipt = (await ask("eth_getTransactionReceipt", [hash])) as {
      status?: string;
    } | null;
    return receipt && typeof receipt.status === "string"
      ? receipt.status
      : null;
  }

  /**
   * Wait, bounded, for a sent call to land. A lookup that fails (a rate limit, a dropped connection, a wallet browser
   * sent to the background) is one more poll, never a failure: the call was sent, so its outcome is unknown, not "no".
   */
  /**
   * Why a call that landed reverted: the same call asked again as a read, whose refusal carries the contract's reason (a
   * wallet that sent without asking first, or a state that changed in between, gives only "reverted"). Best effort.
   */
  async function whyReverted(tx: {
    from: string;
    to: string;
    data: string;
  }): Promise<unknown> {
    try {
      await need().request({
        method: "eth_call",
        params: [{ ...tx, value: "0x0" }, "latest"],
      });
      return undefined;
    } catch (error) {
      return error;
    }
  }

  async function landed(
    hash: string,
    index: number,
    tx: { from: string; to: string; data: string },
  ) {
    for (let poll = 0; poll < polls; poll += 1) {
      let status: string | null = null;
      try {
        status = await receiptStatus(hash);
      } catch {
        status = null;
      }
      if (status !== null) {
        if (status === "0x1") return;
        throw new WalletStepError(
          "reverted",
          index,
          await whyReverted(tx),
          hash,
        );
      }
      await sleep(pollMs);
    }
    throw new WalletStepError("pending", index, undefined, hash);
  }

  return {
    kind: "wallet",
    availability: () =>
      provider !== undefined
        ? { ok: true }
        : { ok: false, reason: "no-wallet" },
    capabilities: {
      signsMessages: true,
      atomicBatch: false,
      feeSponsored: false,
    },
    isAvailable: () => provider !== undefined,
    async connectedAddress() {
      if (!provider) return null;
      try {
        return firstAccount(await provider.request({ method: "eth_accounts" }));
      } catch {
        return null;
      }
    },
    async getAddress() {
      const address = firstAccount(await ask("eth_requestAccounts"));
      if (!address) throw new Error("No account was chosen in the wallet.");
      return address;
    },
    async sendCalls(calls, chainId, options) {
      if (calls.length === 0) throw new WalletStepError("failed", 0);
      const from = options?.from?.toLowerCase() ?? (await this.getAddress());
      await onChain(chainId);
      // Read after the switch, which is a prompt in the wallet where a person can also change account: the calls were
      // built for `from`, so they go out from it or not at all.
      if ((await this.getAddress()) !== from)
        throw new WalletStepError("account-changed", 0);
      const chain = `0x${chainId.toString(16)}`;
      let last = "";
      for (const [index, call] of calls.entries()) {
        // Asked again before every call, without a prompt: the call before may have waited two minutes, and a call sent
        // on another network would land there as nothing and be reported as done.
        let there: boolean;
        try {
          there = await isOn(chainId);
        } catch (error) {
          throw new WalletStepError("wrong-network", index, error);
        }
        if (!there) throw new WalletStepError("wrong-network", index);
        // The account's next nonce before sending: the call takes it or a later one, so it is never too high to say
        // "replaced" (the safe answer) when the network gives the call's own nonce no more.
        const before = await maybe(() => callCount(from, "pending"));
        let hash: unknown;
        try {
          // The provider's own error is kept whole: a refusal by the contract carries its reason in it.
          // The call names its network, so a wallet that moved in between refuses it rather than send it elsewhere.
          hash = await need().request({
            method: "eth_sendTransaction",
            params: [
              {
                from,
                to: call.to,
                value: call.value,
                data: call.data,
                chainId: chain,
              },
            ],
          });
        } catch (error) {
          throw new WalletStepError("failed", index, error);
        }
        if (typeof hash !== "string")
          throw new WalletStepError("failed", index);
        // Out from here: said before the wait, so a page closed or reloaded while it waits has it written down. The
        // count read before sending is never above the call's own nonce, which keeps a later lookup on the safe side.
        options?.onSent?.({ hash, from, nonce: before }, index);
        try {
          await landed(hash, index, { from, to: call.to, data: call.data });
        } catch (error) {
          // Once a hash exists the call is out: anything but a known revert is "not landed yet", never "nothing sent".
          if (error instanceof WalletStepError && error.reason === "reverted")
            throw error;
          const nonce = (await nonceOf(hash)) ?? before;
          throw new WalletStepError(
            "pending",
            index,
            error instanceof WalletStepError ? error.cause : error,
            hash,
            { from, nonce },
          );
        }
        last = hash;
      }
      return { txHash: last, status: "confirmed" };
    },
    async readCall(to, data) {
      const answer = await ask("eth_call", [{ to, data }, "latest"]);
      if (typeof answer !== "string") throw new Error("No answer.");
      return answer;
    },
    async blockNumber() {
      const block = quantity(await ask("eth_blockNumber"));
      if (block === null) throw new Error("The network did not give a block.");
      return block;
    },
    async blockTime(block) {
      const tag = block === "latest" ? "latest" : `0x${block.toString(16)}`;
      const found = await ask("eth_getBlockByNumber", [tag, false]);
      const time = quantity(
        found && typeof found === "object"
          ? (found as { timestamp?: unknown }).timestamp
          : null,
      );
      if (time === null) throw new Error("The network did not give a time.");
      return time;
    },
    async chainId() {
      const chain = quantity(await ask("eth_chainId"));
      if (chain === null)
        throw new Error("The wallet did not say its network.");
      return chain;
    },
    async signTypedData(from, typedData) {
      const signature = await ask("eth_signTypedData_v4", [
        from,
        JSON.stringify(typedData),
      ]);
      if (typeof signature !== "string" || !/^0x[0-9a-fA-F]+$/.test(signature))
        throw new Error("The wallet gave no signature.");
      return signature;
    },
    async signMessage(from, message) {
      // The text goes as hex of its UTF-8 bytes, which every wallet reads as the same text.
      const bytes = new TextEncoder().encode(message);
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0"));
      const signature = await ask("personal_sign", [`0x${hex.join("")}`, from]);
      if (typeof signature !== "string" || !/^0x[0-9a-fA-F]+$/.test(signature))
        throw new Error("The wallet gave no signature.");
      return signature;
    },
    async getLogs(filter) {
      const logs = await ask("eth_getLogs", [
        {
          address: filter.address,
          topics: filter.topics,
          fromBlock: `0x${filter.from.toString(16)}`,
          toBlock: `0x${filter.to.toString(16)}`,
        },
      ]);
      if (!Array.isArray(logs)) throw new Error("The network gave no logs.");
      return logs.filter(isLog);
    },
    ensureChain: onChain,
    async outcomeOf(sent) {
      const status = await receiptStatus(sent.hash);
      if (status !== null) return status === "0x1" ? "landed" : "reverted";
      const known = await ask("eth_getTransactionByHash", [sent.hash]);
      if (known) return "waiting";
      // Gone under this hash. Its nonce says whether another call took its place (sped up or cancelled in the wallet).
      if (sent.nonce === null) return "replaced";
      if ((await callCount(sent.from, "latest")) > sent.nonce)
        return "replaced";
      if ((await callCount(sent.from, "pending")) > sent.nonce)
        return "waiting";
      return "unknown";
    },
  };
}

function isLog(value: unknown): value is ChainLog {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.address === "string" &&
    typeof v.data === "string" &&
    typeof v.blockNumber === "string" &&
    Array.isArray(v.topics) &&
    v.topics.every((t) => typeof t === "string")
  );
}
