import {
  type AbiValue,
  encodeParameters,
} from "@creaton/core/launchpad/evmAbi.ts";
import {
  type Abi,
  abiTypeOf,
  decodeCall,
  functionOf,
} from "@creaton/core/pot/abi-codec.ts";
import {
  EARLIER_GRANTS_ABI,
  HOLDER_PAUSE_ABI,
  LAUNCHER_ABI,
  PAIR_ABI,
  PLAY_DOLLAR_ABI,
  SHARE_TOKEN_ABI,
  TASK_BOOK_ABI,
  TREASURY_ABI,
  VESTER_ABI,
} from "@creaton/core/pot/abis.generated.ts";
import type { Page } from "@playwright/test";

/**
 * A stand-in for the pot's network in the web specs: the node the build reads the pot from (`VITE_CREATON_RPC_URL`,
 * served here at `NODE_URL`) and the wallet in the page (`window.ethereum`), both answered from one table the spec holds.
 *
 * It holds no contract logic, as the phone app's stand-in does not (`app/tests/helpers/pot-chain.ts`, whose decoding it
 * follows): a read is decoded with the generated ABIs and its function's name looked up in `answers`, which a spec can
 * change between steps; every call the wallet is asked to send is listed in `sent`, and nothing else happens unless the
 * spec says so (`onSend`). The wallet's side runs here too (the page's `window.ethereum` asks through a binding), so a
 * spec can change account or network as a person would in their wallet, and the page hears it.
 *
 * Ways it can go wrong on purpose: the person says no to the next send (`rejectNextSend`), a sent call never lands
 * (`neverLands`), a sent call reverts with a contract refusal (`revertWith`), and a wallet that does not know the network.
 */

/** The node the pot build reads from (`scripts/web-pot-mock-e2e.sh` builds with it). */
export const NODE_URL = "http://127.0.0.1:8545";

// The Pair and the Launcher go last: a name they share with the Treasury (`checkIn`, `platform`) is the Treasury's.
const ABIS: readonly Abi[] = [
  TREASURY_ABI,
  TASK_BOOK_ABI,
  VESTER_ABI,
  SHARE_TOKEN_ABI,
  PLAY_DOLLAR_ABI,
  PAIR_ABI,
  LAUNCHER_ABI,
  HOLDER_PAUSE_ABI,
  EARLIER_GRANTS_ABI,
];

/**
 * The values a view returns, or a function of the call's arguments and the contract it was sent to. `REVERTS` is a
 * contract that has no such function: the node answers "execution reverted", as a real one does.
 */
type Answer =
  | AbiValue[]
  | ((args: readonly unknown[], to: string) => AbiValue[])
  | typeof REVERTS;

/** The answer of a contract that has no such function. */
export const REVERTS = "reverts";

/** A call the wallet sent. */
export interface SentTx {
  from: string;
  to: string;
  data: string;
  value: string;
  /** The network the call named (the shared sender names it on every call). */
  chainId: string | null;
  hash: string;
}

export interface FakePotChain {
  /** Every call the wallet was asked to send, in order. */
  sent: SentTx[];
  /** Every read answered, by function name and arguments. */
  reads: { name: string; args: readonly unknown[]; to: string }[];
  /** Every wallet method the page asked, in order. */
  asked: string[];
  /** The answers by function name; a spec changes them between steps. */
  answers: Record<string, Answer>;
  /** The person says no to the next send in their wallet (once). */
  rejectNextSend: () => void;
  /** While true, sent calls never land (no receipt). */
  neverLands: boolean;
  /** The next sent call lands as reverted, with this contract refusal (`DoorShut`): once. */
  revertWith: (name: string) => void;
  /** Every sent call still waiting (`neverLands`) lands now, as the chain would land it late. */
  landWaiting: () => void;
  /** Called after each sent call lands, to change the answers the way the chain would. */
  onSend: ((tx: SentTx) => void) | null;
  /** Move the wallet to another network, as a person does in the wallet: the page is told. */
  setWalletChain: (chainId: number) => Promise<void>;
  /** Show another account in the wallet: the page is told, unless `tell` is false (it has not heard yet). */
  setAccount: (account: string, tell?: boolean) => Promise<void>;
  /** The network the wallet is on now. */
  walletChain: () => number;
}

interface WalletOptions {
  account: string;
  /** The wallet already shares the account with this page (default: no, the person connects). */
  connected?: boolean;
  /** The network the wallet is on (default: the node's). */
  chainId?: number;
  /** The networks the wallet knows; a switch to any other is refused as unknown (default: the node's and 1). */
  knows?: number[];
  /** The person says no when asked to connect. */
  refuseConnect?: boolean;
}

type Reply =
  | { result: unknown; emit?: [string, unknown] }
  | { error: { code: number; message: string } };

const hex = (n: number) => `0x${n.toString(16)}`;

/**
 * Install the stand-in on `page` before it loads. `wallet: null` leaves the page with no wallet at all. `chainId` is the
 * node's network (the pot's).
 */
export async function installFakePotChain(
  page: Page,
  options: {
    wallet: WalletOptions | null;
    chainId?: number;
    answers?: Record<string, Answer>;
    /** The Launcher's address: reads sent to it use its ABI first. */
    launcher?: string;
  },
): Promise<FakePotChain> {
  const nodeChain = options.chainId ?? 31337;
  const wallet = options.wallet;
  const state = {
    account: wallet?.account.toLowerCase() ?? "",
    connected: wallet?.connected ?? false,
    chain: wallet?.chainId ?? nodeChain,
    knows: new Set(wallet?.knows ?? [nodeChain, 1]),
    reject: false,
    revert: null as string | null,
    receipts: new Map<string, string | null>(),
    /** The refusal each reverted call was sent back with, by hash. */
    refusals: new Map<string, string>(),
  };
  const chain: FakePotChain = {
    sent: [],
    reads: [],
    asked: [],
    answers: options.answers ?? {},
    rejectNextSend: () => {
      state.reject = true;
    },
    neverLands: false,
    revertWith: (name) => {
      state.revert = name;
    },
    onSend: null,
    landWaiting: () => {
      for (const sent of chain.sent)
        if (state.receipts.get(sent.hash) === null) {
          state.receipts.set(sent.hash, "0x1");
          chain.onSend?.(sent);
        }
    },
    setWalletChain: async (chainId) => {
      state.chain = chainId;
      await emit("chainChanged", hex(chainId));
    },
    setAccount: async (account, tell = true) => {
      state.account = account.toLowerCase();
      if (tell) await emit("accountsChanged", [state.account]);
    },
    walletChain: () => state.chain,
  };
  const emit = (event: string, value: unknown) =>
    page.evaluate(
      ([e, v]) =>
        (
          window as unknown as { __potEmit?: (e: string, v: unknown) => void }
        ).__potEmit?.(e, v),
      [event, value] as const,
    );

  /** A read, answered from the table. */
  function call(tx: { to: string; data: string; from?: string }): Reply {
    const to = tx.to.toLowerCase();
    // The sender asks a reverted call again as a read to learn why: it is refused with the contract's reason.
    const reverted = chain.sent.find(
      (s) => s.data === tx.data && state.refusals.has(s.hash),
    );
    if (tx.from && reverted)
      return {
        error: {
          code: 3,
          message: `execution reverted: ${state.refusals.get(reverted.hash)}()`,
        },
      };
    // supportsInterface(bytes4): the shared encoder has no bytes4, so it is answered here by hand (as the core stand-in
    // does). Without an answer it is refused, which a dollar's check reads as "no".
    if (tx.data.startsWith("0x01ffc9a7")) {
      chain.reads.push({ name: "supportsInterface", args: [], to });
      const answer = chain.answers.supportsInterface;
      if (
        answer === undefined ||
        answer === REVERTS ||
        typeof answer === "function"
      )
        return { error: { code: 3, message: "execution reverted" } };
      return { result: encodeParameters(["bool"], [answer[0]]) };
    }
    const order =
      options.launcher && to === options.launcher.toLowerCase()
        ? [LAUNCHER_ABI, ...ABIS]
        : ABIS;
    for (const abi of order) {
      const decoded = decodeCall(abi, tx.data);
      if (!decoded) continue;
      chain.reads.push({ name: decoded.name, args: decoded.args, to });
      const answer = chain.answers[decoded.name];
      if (answer === undefined)
        return {
          error: { code: -32603, message: `no answer for ${decoded.name}` },
        };
      if (answer === REVERTS)
        return { error: { code: 3, message: "execution reverted" } };
      const values =
        typeof answer === "function" ? answer(decoded.args, to) : answer;
      const fn = functionOf(abi, decoded.name, decoded.args.length);
      return {
        result: encodeParameters((fn.outputs ?? []).map(abiTypeOf), values),
      };
    }
    return { error: { code: -32603, message: "unknown call" } };
  }

  /** What the node answers (the page's reads of the pot's network). */
  function node(method: string, params: unknown[]): Reply {
    if (method === "eth_chainId") return { result: hex(nodeChain) };
    if (method === "eth_blockNumber") return { result: "0x3e8" };
    if (method === "eth_getBlockByNumber")
      return {
        result: { timestamp: hex(Math.floor(Date.now() / 1000)) },
      };
    if (method === "eth_getLogs") return { result: [] };
    if (method === "eth_call")
      return call(params[0] as { to: string; data: string; from?: string });
    if (method === "eth_getTransactionReceipt") {
      const status = state.receipts.get(String(params[0]));
      return {
        result: status ? { status, blockNumber: "0x3e8", logs: [] } : null,
      };
    }
    if (method === "eth_getTransactionByHash") {
      const index = chain.sent.findIndex((s) => s.hash === params[0]);
      return { result: index < 0 ? null : { nonce: hex(index) } };
    }
    if (method === "eth_getTransactionCount")
      return { result: hex(chain.sent.length) };
    return { error: { code: -32601, message: `${method} is not answered` } };
  }

  /** What the wallet answers; anything that is not the wallet's own is asked of the node, as a wallet does. */
  function walletAnswer(method: string, params: unknown[]): Reply {
    chain.asked.push(method);
    if (method === "eth_accounts")
      return { result: state.connected ? [state.account] : [] };
    if (method === "eth_requestAccounts") {
      if (wallet?.refuseConnect)
        return { error: { code: 4001, message: "User rejected the request." } };
      state.connected = true;
      return {
        result: [state.account],
        emit: ["accountsChanged", [state.account]],
      };
    }
    if (method === "eth_chainId") return { result: hex(state.chain) };
    if (method === "wallet_switchEthereumChain") {
      const target = Number.parseInt(
        (params[0] as { chainId: string }).chainId,
        16,
      );
      if (!state.knows.has(target))
        return {
          error: { code: 4902, message: "Unrecognized chain ID." },
        };
      state.chain = target;
      return { result: null, emit: ["chainChanged", hex(target)] };
    }
    if (method === "wallet_addEthereumChain") {
      const target = Number.parseInt(
        (params[0] as { chainId: string }).chainId,
        16,
      );
      state.knows.add(target);
      state.chain = target;
      return { result: null, emit: ["chainChanged", hex(target)] };
    }
    if (method === "eth_sendTransaction") {
      if (state.reject) {
        state.reject = false;
        return { error: { code: 4001, message: "User rejected the request." } };
      }
      const tx = params[0] as {
        from: string;
        to: string;
        data: string;
        value?: string;
        chainId?: string;
      };
      // A wallet refuses a call that names another network than the one it is on.
      if (tx.chainId && Number.parseInt(tx.chainId, 16) !== state.chain)
        return {
          error: { code: -32000, message: "The call names another network." },
        };
      const hash = `0x${(chain.sent.length + 1).toString(16).padStart(64, "0")}`;
      const sent: SentTx = {
        from: tx.from.toLowerCase(),
        to: tx.to.toLowerCase(),
        data: tx.data,
        value: tx.value ?? "0x0",
        chainId: tx.chainId ?? null,
        hash,
      };
      chain.sent.push(sent);
      if (chain.neverLands) state.receipts.set(hash, null);
      else if (state.revert) {
        state.refusals.set(hash, state.revert);
        state.revert = null;
        state.receipts.set(hash, "0x0");
      } else {
        state.receipts.set(hash, "0x1");
        chain.onSend?.(sent);
      }
      return { result: hash };
    }
    return node(method, params);
  }

  await page.route(`${NODE_URL}/**`, async (route) => {
    const body = JSON.parse(route.request().postData() ?? "{}") as {
      id?: number;
      method: string;
      params?: unknown[];
    };
    const reply = node(body.method, body.params ?? []);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ jsonrpc: "2.0", id: body.id ?? 1, ...reply }),
    });
  });

  if (wallet) {
    await page.exposeFunction(
      "__potWallet",
      (method: string, params: unknown[]): Reply =>
        walletAnswer(method, params ?? []),
    );
    await page.addInitScript(() => {
      type Listener = (value: unknown) => void;
      const listeners = new Map<string, Set<Listener>>();
      const ask = (
        window as unknown as {
          __potWallet: (
            method: string,
            params: unknown[],
          ) => Promise<
            | { result: unknown; emit?: [string, unknown] }
            | { error: { code: number; message: string } }
          >;
        }
      ).__potWallet;
      const emit = (event: string, value: unknown) => {
        for (const listener of listeners.get(event) ?? []) listener(value);
      };
      (
        window as unknown as { __potEmit: (e: string, v: unknown) => void }
      ).__potEmit = emit;
      Object.defineProperty(window, "ethereum", {
        configurable: true,
        value: {
          async request({
            method,
            params,
          }: {
            method: string;
            params?: unknown[];
          }) {
            const reply = await ask(method, params ?? []);
            // A wallet's refusal is an object with a code, as a real provider gives it.
            if ("error" in reply) throw reply.error;
            const told = reply.emit;
            if (told) setTimeout(() => emit(told[0], told[1]), 0);
            return reply.result;
          },
          on(event: string, listener: Listener) {
            if (!listeners.has(event)) listeners.set(event, new Set());
            listeners.get(event)?.add(listener);
          },
          removeListener(event: string, listener: Listener) {
            listeners.get(event)?.delete(listener);
          },
        },
      });
    });
  }
  return chain;
}
