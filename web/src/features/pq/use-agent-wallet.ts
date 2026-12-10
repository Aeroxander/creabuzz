/**
 * Everything the Agent wallet card reads, in one hook: the check of the network's contracts (once a session), this browser's
 * record of the wallet and whether its key is kept here, the wallet itself (its code, its keys' state, what it holds), the
 * project's allowance, and the history of grants and payments. Each read is its own query, so a history that cannot be
 * read never hides the places to take grants back or take money out. A failed read stays a failure (`useReadRetry`): it is
 * never turned into "nothing", and its Try again asks again.
 *
 * Only the card's own chunk imports this file: the heavy cryptography stays out of the project page's first load.
 */

import type { ProjectNumbers } from "@creaton/core/pot/record/numbers.ts";
import { drawableNow } from "@creaton/core/pot/runner/allowance-plan.ts";
import {
  type AccountState,
  accountExists,
  checkAccountCode,
  type PqParts,
  readAccount,
  readBalance,
} from "@creaton/core/pq/pq-reads.ts";
import {
  type GrantRow,
  listGrants,
  type Payment,
  paymentsOf,
  readPqLog,
} from "@creaton/core/pq/pq-logs.ts";
import type { PqNetwork } from "@creaton/core/pq/pq-network.ts";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";

import { potRead } from "../pot/lib/pot-read";
import { readRunner } from "../pot/lib/runner-view";
import { useReadRetry } from "../pot/use-read-retry";
import { browserKeyDeps } from "./lib/browser-deps";
import { stageOf } from "./lib/card-view";
import { PAYMENTS_SHOWN } from "./lib/grant-view";
import { hasOwnerKey } from "./lib/owner-key-store";
import { pinsState, sessionPins } from "./lib/pq-pins";
import { chainNow, pqChain, pqLogs } from "./lib/pq-read";
import type { StepDeps, StepWallet } from "./lib/pq-steps";
import { readGrantNames, readWallet } from "./lib/wallet-store";

/** What was read of the wallet itself. */
export type WalletRead =
  | { exists: false; now: number }
  | { exists: true; ok: false; words: string; now: number }
  | {
      exists: true;
      ok: true;
      account: AccountState;
      held: bigint;
      now: number;
    };

/** A wallet that was read and is the code this build knows. */
type ReadyWallet = Extract<WalletRead, { ok: true }>;

/** What was read of the wallet's history. */
export interface HistoryRead {
  rows: GrantRow[];
  payments: Payment[];
  complete: boolean;
  /** The time of each of the newest payments' blocks, where the node gave it. */
  times: Map<number, number>;
}

/** What the card needs of the page and the person. */
export interface AgentInput {
  numbers: ProjectNumbers;
  pq: PqNetwork;
  /** The account the wallet shows (the one that runs the project). */
  account: string;
}

export function useAgentWallet({ numbers, pq, account }: AgentInput) {
  const chain = useMemo(() => pqChain(), []);
  const logs = useMemo(() => pqLogs(), []);
  const keys = useMemo(browserKeyDeps, []);
  // Bumped after every press: what this browser keeps (the record, the key, the names) is read again.
  const [stamp, setStamp] = useState(0);
  const reload = useCallback(() => setStamp((n) => n + 1), []);
  const project = numbers.key;

  // --- the network's contracts, checked once a session -----------------------------------------------------------------
  const pinsKey = ["pq", "pins", pq.chainId, pq.factory];
  const pinsQuery = useQuery({
    queryKey: pinsKey,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: () => sessionPins.check(chain, pq.factory),
  });
  const pinned = pinsQuery.data;
  const pins = pinsState({ data: pinned, failed: pinsQuery.isError });
  const pinsRetry = useReadRetry(
    {
      isError: pins.canRetry,
      error: pinsQuery.error ?? pins.refusal,
      isFetching: pinsQuery.isFetching,
      refetch: pinsQuery.refetch,
    },
    pinsKey,
  );
  const parts: PqParts | null = pins.parts;

  // --- this browser's record and key -----------------------------------------------------------------------------------
  // biome-ignore lint/correctness/useExhaustiveDependencies: `stamp` is what makes the browser's record be read again.
  const stored = useMemo(
    () =>
      keys
        ? readWallet(keys.storage, pq.chainId, project)
        : ({ kind: "unreadable" } as const),
    [keys, pq.chainId, project, stamp],
  );
  const record = stored.kind === "record" ? stored.record : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: as above.
  const keyHeld = useMemo(
    () =>
      keys && record ? hasOwnerKey(keys, pq.chainId, record.account) : false,
    [keys, record, pq.chainId, stamp],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: as above.
  const names = useMemo(
    () =>
      keys && record
        ? readGrantNames(keys.storage, pq.chainId, record.account)
        : [],
    [keys, record, pq.chainId, stamp],
  );

  // --- the wallet itself -----------------------------------------------------------------------------------------------
  const walletKey = [
    "pot",
    "pq",
    "wallet",
    pq.chainId,
    record?.account ?? null,
  ];
  const walletQuery = useQuery({
    queryKey: walletKey,
    enabled: parts !== null && record !== null,
    staleTime: 10_000,
    retry: false,
    // A recovery that is waiting is read again now and then, so Finish turns on once its wait is over.
    refetchInterval: (query) =>
      query.state.data?.exists && query.state.data.ok
        ? query.state.data.account.pendingRecovery
          ? 30_000
          : false
        : false,
    queryFn: async (): Promise<WalletRead> => {
      if (!parts || !record) throw new Error("not ready");
      const now = await chainNow(logs);
      if (!(await accountExists(chain.readCode, record.account)))
        return { exists: false, now };
      const code = await checkAccountCode(
        chain.readCode,
        record.account,
        parts,
      );
      if (!code.ok) return { exists: true, ok: false, words: code.words, now };
      const [state, held] = await Promise.all([
        readAccount(chain.read, record.account),
        readBalance(chain.read, numbers.contracts.dollar, record.account),
      ]);
      return { exists: true, ok: true, account: state, held, now };
    },
  });
  const walletRetry = useReadRetry(walletQuery, walletKey);
  const wallet = walletQuery.data ?? null;
  const ready: ReadyWallet | null = wallet?.exists && wallet.ok ? wallet : null;

  // --- the project's allowance ------------------------------------------------------------------------------------------
  const runnerKey = ["pot", "runner", numbers.contracts.treasury];
  const runnerQuery = useQuery({
    queryKey: runnerKey,
    enabled: ready !== null,
    staleTime: 10_000,
    retry: false,
    queryFn: () => readRunner(potRead(), numbers.contracts.treasury),
  });
  const runnerRetry = useReadRetry(runnerQuery, runnerKey);
  const allowance = runnerQuery.data?.allowance;
  const freeToday = allowance ? drawableNow(numbers, allowance) : null;

  // --- the history: separate, so a failure of it never hides the way to take things back -------------------------------------
  const historyKey = [
    "pot",
    "pq",
    "history",
    pq.chainId,
    record?.account ?? null,
  ];
  const historyQuery = useQuery({
    queryKey: historyKey,
    enabled: ready !== null && record !== null,
    staleTime: 10_000,
    retry: false,
    queryFn: async (): Promise<HistoryRead> => {
      if (!record) throw new Error("not ready");
      const look = await readPqLog({
        logs,
        account: record.account,
        fromBlock: pq.fromBlock,
      });
      const state = await readAccount(chain.read, record.account);
      const now = await chainNow(logs);
      const list = await listGrants({
        read: chain.read,
        account: record.account,
        look,
        epoch: state.epoch,
        now,
      });
      const payments = paymentsOf(look.events);
      // The newest payments' times; a block whose time the node does not give is shown by its number, never guessed.
      const times = new Map<number, number>();
      const blocks = [
        ...new Set(payments.slice(-PAYMENTS_SHOWN).map((p) => p.block)),
      ];
      for (const block of blocks) {
        try {
          times.set(block, await logs.blockTime(block));
        } catch {
          // left out on purpose
        }
      }
      return {
        rows: list.rows,
        payments,
        complete: list.complete,
        times,
      };
    },
  });
  const historyRetry = useReadRetry(historyQuery, historyKey);

  const stage = stageOf({
    stored,
    onChain: wallet ? wallet.exists : null,
    keyHeld,
  });
  const deps: StepDeps | null = keys
    ? { chain, keys, storage: keys.storage, now: () => chainNow(logs) }
    : null;
  /** Where a step is sent, for the wallet at `account` (a wallet that is about to be made has none in `record` yet). */
  const stepWalletFor = (account: string): StepWallet | null =>
    parts ? { chainId: pq.chainId, parts, project, account } : null;

  return {
    pq,
    numbers,
    /** The account that runs the project, which the wallet shows. */
    account,
    chain,
    logs,
    keys,
    deps,
    stepWalletFor,
    pins: { ...pins, retry: pinsRetry },
    stage,
    record,
    keyHeld,
    names,
    reload,
    wallet,
    ready,
    walletQuery,
    walletRetry,
    runnerRead: runnerQuery.data ?? null,
    runnerFailed: runnerRetry.error !== null,
    runnerRetry,
    freeToday,
    history: historyQuery.data ?? null,
    historyFailed: historyRetry.error !== null,
    historyRetry,
  };
}

/** Everything the card's sections are given. */
export type AgentCtx = ReturnType<typeof useAgentWallet>;
