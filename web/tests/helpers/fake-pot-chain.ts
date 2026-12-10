import {
  type AbiValue,
  encodeParameters,
  selectorOf,
} from "@creaton/core/launchpad/evmAbi.ts";
import {
  type Abi,
  abiTypeOf,
  decodeCall,
  functionOf,
  signatureOf,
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
import {
  CREATE_STAKE_ABI,
  SLASH_PAYOUT_ABI,
  STORAGE_NETWORK_ABI,
} from "@creaton/core/storage/abis.generated.ts";
import type { Page } from "@playwright/test";

import { personalSign, signTypedData, type TypedData } from "./key-wallet";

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
 * (`neverLands`), a sent call reverts with a contract refusal (`revertWith` once, `refuseSend` by the contract's rule),
 * a view refuses with a contract error and its data (`refuse`), a node that gives no logs (`logsDown`), and a wallet
 * that does not know the network.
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

/** Every contract's errors, the storage network's too, for a refusal by name (`revertWith("BadDeal")`). */
const ERROR_ABIS: readonly Abi[] = [
  ...ABIS,
  STORAGE_NETWORK_ABI,
  CREATE_STAKE_ABI,
  SLASH_PAYOUT_ABI,
];

/** A view that refuses with one of the contracts' own errors (`refuse`). */
interface Refusal {
  refuse: string;
}

/**
 * The values a view returns, or a function of the call's arguments and the contract it was sent to (which may refuse,
 * `refuse(name)`). `REVERTS` is a contract that has no such function: the node answers "execution reverted", as a real
 * one does.
 */
type Answer =
  | AbiValue[]
  | ((args: readonly unknown[], to: string) => AbiValue[] | Refusal)
  | typeof REVERTS;

/** The answer of a contract that has no such function. */
export const REVERTS = "reverts";

/**
 * A view's refusal with the contract's own error `name` (no arguments), answered as a node answers it: "execution
 * reverted" with the error's selector as the revert `data` (the Launcher's `projectByKey` refuses an unknown key so).
 */
export function refuse(name: string): Refusal {
  return { refuse: name };
}

/** The revert `data` of the contracts' own error `name`, with no arguments (`more`: the ABIs a sibling stand-in added). */
function errorData(name: string, more: readonly Abi[]): string {
  for (const abi of [...ERROR_ABIS, ...more]) {
    const item = abi.find((i) => i.type === "error" && i.name === name);
    if (item) return selectorOf(signatureOf(item));
  }
  throw new Error(`no contract has an error named ${name}`);
}

/** A node's answer to a call that reverted with the contracts' own error `name`. */
const refusedBy = (
  name: string,
  more: readonly Abi[],
  message = "execution reverted",
): Reply => ({
  error: { code: 3, message, data: errorData(name, more) },
});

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
  /**
   * More contracts' ABIs, which a sibling stand-in adds (the agent wallet's): a read is decoded with the pot's own ABIs
   * first and with these after them, and a refusal by one of their errors can be named (`revertWith`, `refuseSend`).
   */
  abis: Abi[];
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
  /**
   * Asked of each sent call before it lands: the contract error it reverts with (`ProjectExists`), as the contract
   * itself would refuse it, or null to let it land.
   */
  refuseSend: ((tx: SentTx) => string | null) | null;
  /** Move the wallet to another network, as a person does in the wallet: the page is told. */
  setWalletChain: (chainId: number) => Promise<void>;
  /** Show another account in the wallet: the page is told, unless `tell` is false (it has not heard yet). */
  setAccount: (account: string, tell?: boolean) => Promise<void>;
  /** The wallet stops sharing its account with the page: the page is told, unless `tell` is false (it has not heard yet). */
  disconnect: (tell?: boolean) => Promise<void>;
  /** The network the wallet is on now. */
  walletChain: () => number;
  /**
   * The node's logs, answered to `eth_getLogs` by address, topics and block range (empty by default). The node's newest
   * block is `head` (`HEAD_BLOCK` by default), its time is now, and each block before it is 12 seconds earlier.
   */
  logs: NodeLog[];
  /** While true, the node refuses every `eth_getLogs`, as a node that does not keep old logs does. */
  logsDown: boolean;
  /** How many `eth_getLogs` reached the node, counting those held (`logAsks` counts the answered). */
  logArrivals: number;
  /** While set, the node holds every `eth_getLogs` until this promise settles (a slow node: a read stays in flight). */
  holdLogs: Promise<void> | null;
  /** The node's newest block (`HEAD_BLOCK` unless the spec moves it). */
  head: number;
  /** The most blocks one `eth_getLogs` may span; a wider ask is refused, as many nodes refuse it (null: any). */
  logsRange: number | null;
  /** How many times the node was asked for logs. */
  logAsks: number;
  /**
   * Asked first of every node request: an answer to give instead of the table's, or undefined to go on. A stand-in for
   * something else on the same node (a passkey account's contracts) answers here.
   */
  nodeHook: ((method: string, params: unknown[]) => Reply | undefined) | null;
  /**
   * Land one call as the chain would, as if `from` sent it: listed in `sent`, refused by `refuseSend` or `revertWith`, held
   * by `neverLands`, else landed (`onSend`). Returns its hash. A passkey account's operation lands its calls through this.
   */
  take: (tx: Omit<SentTx, "hash">) => string;
  /** A taken call's receipt status: "0x1" landed, "0x0" reverted, null still waiting, undefined unknown. */
  statusOf: (hash: string) => string | null | undefined;
}

/** A log the node holds. */
export interface NodeLog {
  address: string;
  topics: string[];
  data: string;
  /** The block it is in. */
  block: number;
  /** The transaction it came from (default: one made up from the block, which no sent call has). */
  tx?: string;
}

/** The node's newest block. */
export const HEAD_BLOCK = 1000;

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
  /**
   * The account's private key (hex), for a spec where the wallet signs messages and typed data (a wallet link). The
   * account must be this key's address. Without it the wallet refuses to sign.
   */
  privateKey?: string;
}

interface LogFilter {
  address?: string;
  topics?: (string | string[] | null)[];
  fromBlock?: string;
  toBlock?: string;
}

export type Reply =
  | { result: unknown; emit?: [string, unknown] }
  | { error: { code: number; message: string; data?: string } };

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
    /** Contracts whose reads are decoded with their own ABI first (the Launcher's, the storage network's). */
    prefer?: readonly { address: string; abi: Abi }[];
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
    abis: [],
    rejectNextSend: () => {
      state.reject = true;
    },
    neverLands: false,
    revertWith: (name) => {
      state.revert = name;
    },
    onSend: null,
    refuseSend: null,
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
    disconnect: async (tell = true) => {
      state.connected = false;
      if (tell) await emit("accountsChanged", []);
    },
    walletChain: () => state.chain,
    logs: [],
    logsDown: false,
    holdLogs: null,
    logArrivals: 0,
    logAsks: 0,
    head: HEAD_BLOCK,
    logsRange: null,
    nodeHook: null,
    take: (tx) => take(tx),
    statusOf: (hash) => state.receipts.get(hash),
  };

  function take(tx: Omit<SentTx, "hash">): string {
    const hash = `0x${(chain.sent.length + 1).toString(16).padStart(64, "0")}`;
    const sent: SentTx = { ...tx, hash };
    chain.sent.push(sent);
    // Once, by hand (`revertWith`), or by the contract's own rule (`refuseSend`).
    const refusal = state.revert ?? chain.refuseSend?.(sent) ?? null;
    if (chain.neverLands) state.receipts.set(hash, null);
    else if (refusal) {
      state.refusals.set(hash, refusal);
      state.revert = null;
      state.receipts.set(hash, "0x0");
    } else {
      state.receipts.set(hash, "0x1");
      chain.onSend?.(sent);
    }
    return hash;
  }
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
    if (tx.from && reverted) {
      const name = state.refusals.get(reverted.hash) ?? "";
      return refusedBy(name, chain.abis, `execution reverted: ${name}()`);
    }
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
    const own = options.prefer?.find((p) => p.address.toLowerCase() === to);
    const order = own
      ? [own.abi, ...ABIS, ...chain.abis]
      : [...ABIS, ...chain.abis];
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
      if (!Array.isArray(values)) return refusedBy(values.refuse, chain.abis);
      const fn = functionOf(abi, decoded.name, decoded.args.length);
      return {
        result: encodeParameters((fn.outputs ?? []).map(abiTypeOf), values),
      };
    }
    return { error: { code: -32603, message: "unknown call" } };
  }

  /** What the node answers (the page's reads of the pot's network). */
  function node(method: string, params: unknown[]): Reply {
    const hooked = chain.nodeHook?.(method, params);
    if (hooked) return hooked;
    if (method === "eth_chainId") return { result: hex(nodeChain) };
    if (method === "eth_blockNumber") return { result: hex(chain.head) };
    if (method === "eth_getBlockByNumber") {
      const tag = String(params[0]);
      const block = tag === "latest" ? chain.head : Number.parseInt(tag, 16);
      return {
        result: {
          number: hex(block),
          timestamp: hex(
            Math.floor(Date.now() / 1000) - (chain.head - block) * 12,
          ),
        },
      };
    }
    if (method === "eth_getLogs") {
      chain.logAsks += 1;
      if (chain.logsDown)
        return { error: { code: -32000, message: "header not found" } };
      const filter = params[0] as LogFilter;
      if (chain.logsRange !== null && spanOf(filter) > chain.logsRange)
        return {
          error: {
            code: -32005,
            message: "query returned more than 10000 results",
          },
        };
      return { result: logsFor(filter) };
    }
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

  /** The blocks a filter spans. */
  function spanOf(filter: LogFilter): number {
    const from = Number.parseInt(filter.fromBlock ?? "0x0", 16);
    const to =
      filter.toBlock === undefined || filter.toBlock === "latest"
        ? chain.head
        : Number.parseInt(filter.toBlock, 16);
    return to - from + 1;
  }

  /** The node's logs that match a filter: the address, each topic (null is any, a list is any of it) and the range. */
  function logsFor(filter: LogFilter) {
    const from = Number.parseInt(filter.fromBlock ?? "0x0", 16);
    const to =
      filter.toBlock === undefined || filter.toBlock === "latest"
        ? chain.head
        : Number.parseInt(filter.toBlock, 16);
    return chain.logs
      .filter(
        (log) =>
          log.block >= from &&
          log.block <= to &&
          log.address.toLowerCase() === filter.address?.toLowerCase() &&
          (filter.topics ?? []).every((want, i) => {
            const got = log.topics[i]?.toLowerCase();
            if (want === null) return true;
            return Array.isArray(want)
              ? want.some((w) => w.toLowerCase() === got)
              : want.toLowerCase() === got;
          }),
      )
      .map((log, i) => ({
        address: log.address,
        topics: log.topics,
        data: log.data,
        blockNumber: hex(log.block),
        transactionHash:
          log.tx ??
          `0x${(log.block * 1000 + i).toString(16).padStart(64, "0")}`,
        logIndex: hex(i),
      }));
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
    if (method === "personal_sign" || method === "eth_signTypedData_v4") {
      if (!wallet?.privateKey)
        return { error: { code: 4001, message: "User rejected the request." } };
      const key = Uint8Array.from(Buffer.from(wallet.privateKey, "hex"));
      if (method === "personal_sign") {
        const [first, second] = params as string[];
        const isAddress = (v: string) => /^0x[0-9a-f]{40}$/i.test(v);
        return {
          result: personalSign(
            key,
            isAddress(first) && !isAddress(second) ? second : first,
          ),
        };
      }
      const raw = params[1];
      return {
        result: signTypedData(
          key,
          (typeof raw === "string" ? JSON.parse(raw) : raw) as TypedData,
        ),
      };
    }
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
      return {
        result: take({
          from: tx.from.toLowerCase(),
          to: tx.to.toLowerCase(),
          data: tx.data,
          value: tx.value ?? "0x0",
          chainId: tx.chainId ?? null,
        }),
      };
    }
    return node(method, params);
  }

  await page.route(`${NODE_URL}/**`, async (route) => {
    const body = JSON.parse(route.request().postData() ?? "{}") as {
      id?: number;
      method: string;
      params?: unknown[];
    };
    if (body.method === "eth_getLogs") {
      chain.logArrivals += 1;
      if (chain.holdLogs) await chain.holdLogs.catch(() => undefined);
    }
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
            | { error: { code: number; message: string; data?: string } }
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

/** A node that does not answer some reads for a moment, as the spec says. */
export interface FailingReads {
  /** While true, the reads picked fail as a node that did not answer does ("header not found"); a held read checks again. */
  down: boolean;
  /** From now on each failing read waits until `release()` before it fails: the spec sees the page while it is out. */
  hold: () => void;
  release: () => void;
  /** How many failing reads are waiting now. */
  waiting: number;
}

/** The function a read calls, by the first ABI that knows it; undefined for one none can decode (`supportsInterface`). */
function nameOf(data: string): string | undefined {
  for (const abi of ABIS) {
    try {
      const decoded = decodeCall(abi, data);
      if (decoded) return decoded.name;
    } catch {
      // An argument type the shared decoder does not know (bytes4): not a read a spec picks.
    }
  }
  return undefined;
}

/** Make the node fail the reads `pick` chooses (by function name and the contract asked), until `down` is set false. */
export async function failReads(
  page: Page,
  pick: (name: string, to: string) => boolean,
): Promise<FailingReads> {
  let gate: Promise<void> | null = null;
  let open = () => {};
  const trouble: FailingReads = {
    down: true,
    waiting: 0,
    hold: () => {
      gate = new Promise<void>((resolve) => {
        open = resolve;
      });
    },
    release: () => {
      gate = null;
      open();
    },
  };
  await page.route(`${NODE_URL}/**`, async (route) => {
    const body = JSON.parse(route.request().postData() ?? "{}") as {
      id?: number;
      method?: string;
      params?: { data?: string; to?: string }[];
    };
    const tx = body.params?.[0];
    const name =
      body.method === "eth_call" && typeof tx?.data === "string"
        ? nameOf(tx.data)
        : undefined;
    if (!trouble.down || !name || !pick(name, tx?.to?.toLowerCase() ?? ""))
      return route.fallback();
    const waitFor = gate;
    if (waitFor) {
      trouble.waiting += 1;
      await waitFor;
      trouble.waiting -= 1;
      // The node came back while the read waited: it answers.
      if (!trouble.down) return route.fallback();
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: body.id ?? 1,
        error: { code: -32000, message: "header not found" },
      }),
    });
  });
  return trouble;
}
