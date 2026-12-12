import { decodeCall } from "@creaton/core/pot/abi-codec.ts";
import { ACCESS_SALES_ABI } from "@creaton/core/storage/access-sales-abi.generated.ts";
import type { Page } from "@playwright/test";

import {
  type FakePotChain,
  installFakePotChain,
  type SentTx,
} from "./fake-pot-chain";

/**
 * A stand-in for the sales contract beside the pot's stand-in (`fake-pot-chain.ts`), for the Selling card's specs. Like it,
 * it holds almost no contract logic: a table of what the contract would answer, changed by the calls that land the way the
 * contract's own rules change it, so a spec reads the card after a step and sees what the chain would show.
 *
 * What it does follow, because the card's whole point is to show it: a runner's own change applies at once, a Pair signer's
 * loosening change is queued for 14 days (`queueMode`), a monthly price above the one in force waits 14 days, and a payout
 * change waits 7 days.
 */

/** The address the stand-in answers as the sales contract (`scripts/web-pot-mock-e2e.sh` builds with it). */
export const SALES = "0x5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a";

const DAY = 86_400;
const ZERO = `0x${"0".repeat(40)}`;
const now = () => Math.floor(Date.now() / 1000);

/** A post as the contract holds it. */
export interface FakeItem {
  publishedAt: number;
  price: bigint;
  flags: number;
}

/** What the contract holds for the one plan under test. */
export interface SalesState {
  items: FakeItem[];
  passes: { soFar: bigint; soFarPlusYear: bigint; forever: bigint };
  subscription: { price: bigint; pending: bigint; pendingAt: number };
  backersFree: boolean;
  /** Earned, not yet claimed. */
  owed: bigint;
  payout: { to: string; setBy: string; counts: boolean };
  pendingPayout: { to: string; by: string; effectiveAt: number } | null;
  split: { platform: number; key: number; storage: number };
  pendingSplitAt: number;
  paused: boolean;
  /** The runner seat's number (`Treasury.agentEpoch`). */
  epoch: bigint;
  /** A change a Pair signer queued: kind 1 post, 2 passes, 3 subscription. */
  queued: null | {
    due: number;
    seat: bigint;
    target: number;
    kind: number;
    a: bigint;
    b: bigint;
    c: bigint;
  };
  /** Changes of the account sending are queued for 14 days, as a Pair signer's are. */
  queueMode: boolean;
}

/** A plan that has sold a little: two posts, a monthly price, and four dollars earned. */
export function newSalesState(patch?: Partial<SalesState>): SalesState {
  const D = 1_000_000n;
  return {
    items: [
      { publishedAt: now() - 9 * DAY, price: 4n * D, flags: 0 },
      { publishedAt: now() - 3 * DAY, price: 0n, flags: 2 },
    ],
    passes: { soFar: 20n * D, soFarPlusYear: 0n, forever: 0n },
    subscription: { price: 5n * D, pending: 0n, pendingAt: 0 },
    backersFree: true,
    owed: 4n * D,
    payout: { to: ZERO, setBy: ZERO, counts: true },
    pendingPayout: null,
    split: { platform: 500, key: 0, storage: 0 },
    pendingSplitAt: 0,
    paused: false,
    epoch: 1n,
    queued: null,
    queueMode: false,
    ...patch,
  };
}

/**
 * The sales answers, and what a landed call does to them. `answers` is the pot stand-in's table: the names the two contracts
 * share (`paused`) answer by the contract the call went to.
 */
export function salesAnswers(state: SalesState, potPaused: () => boolean) {
  return {
    itemCount: () => [BigInt(state.items.length)],
    itemOf: (args: readonly unknown[]) => {
      const item = state.items[Number(args[1])];
      return item
        ? [BigInt(item.publishedAt), item.price, BigInt(item.flags)]
        : [0n, 0n, 0n];
    },
    passPricesOf: () => [
      state.passes.soFar,
      state.passes.soFarPlusYear,
      state.passes.forever,
    ],
    effectivePrice: () => [
      state.subscription.price,
      state.subscription.pending,
      BigInt(state.subscription.pendingAt),
    ],
    periodBackersFree: () => [state.backersFree],
    owedOf: () => [state.owed],
    payoutOf: () => [state.payout.to, state.payout.setBy, state.payout.counts],
    pendingPayoutOf: () =>
      state.pendingPayout
        ? [
            state.pendingPayout.to,
            state.pendingPayout.by,
            state.epoch,
            BigInt(state.pendingPayout.effectiveAt),
          ]
        : [ZERO, ZERO, 0n, 0n],
    currentSplit: () => [
      [
        BigInt(state.split.platform),
        BigInt(state.split.key),
        BigInt(state.split.storage),
      ],
      [0n, 0n, 0n],
      BigInt(state.pendingSplitAt),
    ],
    agentEpoch: () => [state.epoch],
    queued: () => {
      const q = state.queued;
      return q
        ? [
            BigInt(q.due),
            q.seat,
            BigInt(q.target),
            BigInt(q.kind),
            q.a,
            q.b,
            q.c,
          ]
        : [0n, 0n, 0n, 0n, 0n, 0n, 0n];
    },
    paused: (_args: readonly unknown[], to: string) => [
      to.toLowerCase() === SALES ? state.paused : potPaused(),
    ],
  };
}

const KEEP = 0xffff_ffff_ffff_ffffn;

/** What a landed call to the sales contract does to the table. */
export function landSale(state: SalesState, tx: SentTx): void {
  if (tx.to.toLowerCase() !== SALES) return;
  const call = decodeCall(ACCESS_SALES_ABI, tx.data);
  if (!call) return;
  const [, a, b, c] = call.args as [string, ...unknown[]];
  const at = now();
  const queue = (
    kind: number,
    target: number,
    x: bigint,
    y: bigint,
    z: bigint,
  ) => {
    state.queued = {
      due: at + 14 * DAY,
      seat: state.epoch,
      target,
      kind,
      a: x,
      b: y,
      c: z,
    };
  };
  switch (call.name) {
    case "setItem": {
      const number = Number(a);
      if (state.queueMode)
        queue(1, number, b as bigint, BigInt(c as number | bigint), 0n);
      else
        state.items[number] = {
          ...state.items[number],
          price: b as bigint,
          flags: Number(c),
        };
      break;
    }
    case "setPassPrices":
      if (state.queueMode) queue(2, 0, a as bigint, b as bigint, c as bigint);
      else
        state.passes = {
          soFar: a as bigint,
          soFarPlusYear: b as bigint,
          forever: c as bigint,
        };
      break;
    case "setSubscription": {
      const price = a as bigint;
      const now0 = state.subscription.price;
      if (state.queueMode) queue(3, 0, price, KEEP, KEEP);
      else if (now0 === 0n || price <= now0)
        state.subscription = { price, pending: 0n, pendingAt: 0 };
      else
        state.subscription = {
          ...state.subscription,
          pending: price,
          pendingAt: at + 14 * DAY,
        };
      break;
    }
    case "setPeriodBackersFree":
      state.backersFree = a as boolean;
      break;
    case "proposePayout":
      state.pendingPayout = {
        to: String(a).toLowerCase(),
        by: tx.from.toLowerCase(),
        effectiveAt: at + 7 * DAY,
      };
      break;
    case "applyPayout":
      if (state.pendingPayout)
        state.payout = {
          to: state.pendingPayout.to,
          setBy: state.pendingPayout.by,
          counts: true,
        };
      state.pendingPayout = null;
      break;
    case "claim":
      state.owed = 0n;
      break;
    case "cancelPending":
      state.queued = null;
      state.subscription = { ...state.subscription, pending: 0n, pendingAt: 0 };
      break;
    case "applyQueued":
      state.queued = null;
      break;
  }
}

/** The pot stand-in with the sales contract beside it. `answers` are the pot's own. */
export async function installSalesChain(
  page: Page,
  options: {
    account: string;
    state: SalesState;
    answers: Parameters<typeof installFakePotChain>[1]["answers"];
    potPaused?: () => boolean;
  },
): Promise<FakePotChain> {
  const chain = await installFakePotChain(page, {
    wallet: { account: options.account, connected: true },
    answers: {
      ...options.answers,
      ...salesAnswers(options.state, options.potPaused ?? (() => false)),
    },
    prefer: [{ address: SALES, abi: ACCESS_SALES_ABI }],
  });
  const potLand = chain.onSend;
  chain.onSend = (tx) => {
    potLand?.(tx);
    landSale(options.state, tx);
  };
  return chain;
}
