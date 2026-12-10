import {
  type AbiValue,
  encodeParameters,
} from "@creaton/core/launchpad/evmAbi.ts";
import { decodeCall } from "@creaton/core/pot/abi-codec.ts";
import { PLAY_DOLLAR_ABI } from "@creaton/core/pot/abis.generated.ts";
import {
  CREATE_STAKE_ABI,
  STORAGE_NETWORK_ABI,
} from "@creaton/core/storage/abis.generated.ts";
import { dealRoot } from "@creaton/core/storage/chunk-tree.ts";
import {
  MISSED_TOPIC,
  OPENED_TOPIC,
} from "@creaton/core/storage/deal-finder.ts";
import { type DealOpening, dealCost } from "@creaton/core/storage/deal.ts";
import { seatPrice } from "@creaton/core/storage/keep-plan.ts";
import type { Page } from "@playwright/test";

import {
  type FakePotChain,
  installFakePotChain,
  refuse,
  type SentTx,
} from "./fake-pot-chain";

/**
 * A stand-in for the storage network (`contracts/stake`'s StorageNetwork) in the web specs, layered on the pot's
 * stand-in (`fake-pot-chain.ts`): the same node and wallet, with the network's deals kept in memory. It answers what the
 * keep dialog and the line under a post read (the network's terms, the period now, deals and their seats, the dollar's
 * balance and allowance), and an `open` the wallet sends lands as the contract lands it: a new deal with no seats taken,
 * its `Opened` log, and its cost taken from the payer's dollars, which it must have approved first.
 *
 * It holds no proof logic. A spec moves the network on by hand: operators take seats (`fillSeats`), a seat is lost with
 * its `Missed` log (`loseSeat`), periods pass (`advance`), and someone else opens a deal (`openElsewhere`).
 */

/** The storage network the pot build names (`scripts/web-pot-mock-e2e.sh`). */
export const STORAGE_NETWORK = "0x57042a6e00000000000000000000000000000001";
/** The network's stake contract, as the stand-in names it. */
export const STAKE = "0x57042a6e00000000000000000000000000000002";
/** $500 per GiB-month per copy, in dollar units: the pot build's `VITE_CREATON_STORAGE_RATE` (web-pot-mock-e2e.sh). */
export const BUILD_RATE = 500_000_000n;
/** The dollar the pot build names (the example record's), which the network's deals are paid in. */
const EXAMPLE_DOLLAR = "0x5fbdb2315678afecb367f032d93f642f64180aa3";
const ZERO = `0x${"0".repeat(40)}`;
const DOLLAR = 1_000_000n;

/** A deal as the fake network keeps it. */
export interface FakeDeal {
  payer: string;
  file: string;
  root: string;
  size: number;
  first: number;
  periods: number;
  replicas: number;
  price: bigint;
  penalty: bigint;
  left: bigint;
  closed: boolean;
  stopped: boolean;
  seats: { operator: string; next: number }[];
}

/** An `open` the wallet sent, decoded. */
export interface SentOpen {
  from: string;
  file: string;
  tree: string;
  size: number;
  seats: number;
  periods: number;
  price: bigint;
}

export interface FakeStorageChain extends FakePotChain {
  network: string;
  dollar: string;
  /** The network's fixed terms. */
  terms: {
    period: number;
    genesis: number;
    feeBps: number;
    penaltyX: number;
    proverBps: number;
  };
  /** Every deal, by id. */
  deals: FakeDeal[];
  /** Operators (lowercase addresses) the stake contract shows with live stake; none to begin with. */
  staked: Set<string>;
  /** The period the network is in now. */
  periodNow: () => number;
  /** The wallet's dollars now. */
  balance: () => bigint;
  /** The `open` calls the wallet sent, in order. */
  opens: () => SentOpen[];
  /** Operators take the first `n` seats of deal `dealId`. */
  fillSeats: (dealId: number, n: number) => void;
  /** Seat `seat` of deal `dealId` missed a proof: it is emptied, with the network's `Missed` log. */
  loseSeat: (dealId: number, seat: number) => void;
  /** `periods` periods pass. */
  advance: (periods: number) => void;
  /** Someone else opens a deal for a file (another device, another payer): its deal and log, nothing in this wallet. */
  openElsewhere: (
    opening: DealOpening,
    terms?: {
      payer?: string;
      seats?: number;
      periods?: number;
      /** Per seat per period; by default what the build charges for the file. */
      price?: bigint;
    },
  ) => number;
  /** Called after each sent call lands, with its decoded call (after the network has moved). */
  whenLanded:
    | ((call: { name: string; args: readonly unknown[] }, tx: SentTx) => void)
    | null;
}

const word = (value: bigint | string) =>
  `0x${(typeof value === "bigint" ? value.toString(16) : value.replace(/^0x/, "")).padStart(64, "0").toLowerCase()}`;

/**
 * Install the pot's stand-in with the storage network on it. `periodNow` defaults to 100 periods after `genesis`, which
 * defaults to the start of the period 100 periods before now, so the dates the page shows are near today.
 */
export async function installFakeStorageChain(
  page: Page,
  options: {
    wallet: Parameters<typeof installFakePotChain>[1]["wallet"];
    network?: string;
    period?: number;
    genesis?: number;
    periodNow?: number;
    /** The wallet's dollars, in dollar units (default 10,000 dollars). */
    balance?: bigint;
    dollar?: string;
    /** The node's newest block (the pot stand-in's `head`). */
    head?: number;
  },
): Promise<FakeStorageChain> {
  const network = (options.network ?? STORAGE_NETWORK).toLowerCase();
  const dollar = (options.dollar ?? EXAMPLE_DOLLAR).toLowerCase();
  const period = options.period ?? 86_400;
  const genesis =
    options.genesis ??
    Math.floor(Date.now() / 1000 / period) * period - 100 * period;
  const state = {
    periodNow: options.periodNow ?? 100,
    balance: options.balance ?? 10_000n * DOLLAR,
    allowance: new Map<string, bigint>(),
  };
  const terms = { period, genesis, feeBps: 200, penaltyX: 2, proverBps: 1_000 };
  const deals: FakeDeal[] = [];
  const pot = await installFakePotChain(page, {
    wallet: options.wallet,
    prefer: [
      { address: network, abi: STORAGE_NETWORK_ABI },
      { address: STAKE, abi: CREATE_STAKE_ABI },
    ],
  });
  if (options.head !== undefined) pot.head = options.head;

  const dealAt = (args: readonly unknown[]) => deals[Number(args[0] as bigint)];
  /** The network's own answers; anything asked of another contract by the same name falls to the pot's answer. */
  const networkAnswers: Record<
    string,
    (args: readonly unknown[]) => AbiValue[] | ReturnType<typeof refuse>
  > = {
    period: () => [BigInt(period)],
    genesis: () => [BigInt(genesis)],
    feeBps: () => [BigInt(terms.feeBps)],
    penaltyX: () => [BigInt(terms.penaltyX)],
    proverBps: () => [BigInt(terms.proverBps)],
    stake: () => [STAKE],
    dollar: () => [dollar],
    treasury: () => ["0x75537828f2ce51be7289709686a69cbfdbb714f1"],
    moderator: () => ["0x57042a6e00000000000000000000000000000003"],
    periodNow: () => [BigInt(state.periodNow)],
    dealCount: () => [BigInt(deals.length)],
    dealOf: (args) => {
      const deal = dealAt(args);
      if (!deal) return refuse("NoSuchDeal");
      return [
        [
          deal.payer,
          deal.file,
          deal.root,
          BigInt(deal.size),
          BigInt(deal.first),
          BigInt(deal.periods),
          BigInt(deal.replicas),
          0n,
          deal.price,
          deal.penalty,
          deal.left,
          deal.closed,
        ],
      ];
    },
    seatOf: (args) => {
      const deal = dealAt(args);
      const seat = deal?.seats[Number(args[1] as bigint)];
      if (!deal || !seat) return refuse("NoSuchDeal");
      return [[seat.operator, BigInt(seat.next), 0n]];
    },
    stopped: (args) => {
      const deal = dealAt(args);
      return deal ? [deal.stopped] : refuse("NoSuchDeal");
    },
  };
  const dollarAnswers: Record<
    string,
    (args: readonly unknown[]) => AbiValue[]
  > = {
    balanceOf: () => [state.balance],
    allowance: (args) => [
      state.allowance.get(String(args[0]).toLowerCase()) ?? 0n,
    ],
  };
  const staked = new Set<string>();
  const stakeAnswers: Record<string, (args: readonly unknown[]) => AbiValue[]> =
    {
      weightOf: (args) => [
        staked.has(String(args[0]).toLowerCase()) ? 10n ** 18n : 0n,
      ],
    };
  /** `name` asked of `address` is answered by `mine`; asked of any other contract, as the pot's table answers it. */
  const answerAt = (
    name: string,
    address: string,
    mine: (args: readonly unknown[]) => AbiValue[] | ReturnType<typeof refuse>,
  ) => {
    const before = pot.answers[name];
    pot.answers[name] = (args, to) => {
      if (to === address) return mine(args);
      if (typeof before === "function") return before(args, to);
      if (Array.isArray(before)) return before;
      // A contract this stand-in does not know.
      return refuse("BadSetup");
    };
  };
  for (const [name, mine] of Object.entries(networkAnswers))
    answerAt(name, network, mine);
  for (const [name, mine] of Object.entries(dollarAnswers))
    answerAt(name, dollar, mine);
  for (const [name, mine] of Object.entries(stakeAnswers))
    answerAt(name, STAKE, mine);

  /** A new deal, as `open` makes it, with its log. */
  function openDeal(
    payer: string,
    opening: DealOpening,
    dealTerms: { seats: number; periods: number; price: bigint },
  ): number {
    const id = deals.length;
    const root = dealRoot(opening.tree, opening.size);
    const cost = dealCost(dealTerms);
    const deal: FakeDeal = {
      payer: payer.toLowerCase(),
      file: opening.file.toLowerCase(),
      root,
      size: opening.size,
      first: state.periodNow + 1,
      periods: dealTerms.periods,
      replicas: dealTerms.seats,
      price: dealTerms.price,
      penalty:
        dealTerms.price * BigInt(dealTerms.periods) * BigInt(terms.penaltyX),
      left: cost,
      closed: false,
      stopped: false,
      seats: Array.from({ length: dealTerms.seats }, () => ({
        operator: ZERO,
        next: 0,
      })),
    };
    deals.push(deal);
    pot.logs.push({
      address: network,
      topics: [
        OPENED_TOPIC,
        word(BigInt(id)),
        word(deal.payer),
        word(deal.file),
      ],
      data: encodeParameters(
        [
          "bytes32",
          "uint64",
          "uint64",
          "uint32",
          "uint16",
          "uint128",
          "uint128",
        ],
        [
          root,
          BigInt(deal.size),
          BigInt(deal.first),
          BigInt(deal.periods),
          BigInt(deal.replicas),
          deal.price,
          deal.penalty,
        ],
      ),
      block: pot.head,
    });
    return id;
  }

  const decode = (tx: SentTx) =>
    tx.to === dollar
      ? decodeCall(PLAY_DOLLAR_ABI, tx.data)
      : tx.to === network
        ? decodeCall(STORAGE_NETWORK_ABI, tx.data)
        : null;
  const openOf = (tx: SentTx, args: readonly unknown[]): SentOpen => ({
    from: tx.from,
    file: String(args[0]).toLowerCase(),
    tree: String(args[1]).toLowerCase(),
    size: Number(args[2] as bigint),
    seats: Number(args[3] as bigint),
    periods: Number(args[4] as bigint),
    price: args[5] as bigint,
  });
  const costOf = (open: SentOpen) =>
    dealCost({ seats: open.seats, periods: open.periods, price: open.price });

  // The dollar's own rule: `open` takes its cost with the payer's approval, so too little of either refuses it.
  pot.refuseSend = (tx) => {
    const call = decode(tx);
    if (call?.name !== "open") return null;
    const cost = costOf(openOf(tx, call.args));
    if ((state.allowance.get(tx.from) ?? 0n) < cost)
      return "ERC20InsufficientAllowance";
    if (state.balance < cost) return "ERC20InsufficientBalance";
    return null;
  };
  const chain = Object.assign(pot, {
    network,
    dollar,
    terms,
    deals,
    staked,
    whenLanded: null,
    periodNow: () => state.periodNow,
    balance: () => state.balance,
    opens: () =>
      pot.sent.flatMap((tx) => {
        const call = decode(tx);
        return call?.name === "open" ? [openOf(tx, call.args)] : [];
      }),
    fillSeats: (dealId: number, n: number) => {
      const deal = deals[dealId];
      for (let seat = 0; seat < n; seat += 1)
        deal.seats[seat] = {
          operator: `0x${"0e".repeat(19)}${(seat + 1).toString(16).padStart(2, "0")}`,
          next: deal.first,
        };
    },
    loseSeat: (dealId: number, seat: number) => {
      const deal = deals[dealId];
      const operator = deal.seats[seat].operator;
      deal.seats[seat] = { operator: ZERO, next: 0 };
      pot.logs.push({
        address: network,
        topics: [MISSED_TOPIC, word(BigInt(dealId)), word(operator)],
        data: encodeParameters(
          ["uint256", "uint64", "uint256", "uint256"],
          [BigInt(seat), BigInt(state.periodNow), deal.penalty, 1n],
        ),
        block: pot.head,
      });
    },
    advance: (periods: number) => {
      state.periodNow += periods;
    },
    openElsewhere: (
      opening: DealOpening,
      dealTerms: {
        payer?: string;
        seats?: number;
        periods?: number;
        price?: bigint;
      } = {},
    ) =>
      openDeal(
        dealTerms.payer ?? "0x90f79bf6eb2c4f870365e785982e1f101e93b906",
        opening,
        {
          seats: dealTerms.seats ?? 2,
          periods: dealTerms.periods ?? 200,
          price: dealTerms.price ?? seatPrice(opening.size, period, BUILD_RATE),
        },
      ),
  }) as FakeStorageChain;

  pot.onSend = (tx) => {
    const call = decode(tx);
    if (!call) return;
    if (call.name === "approve" && tx.to === dollar) {
      if (String(call.args[0]).toLowerCase() === network)
        state.allowance.set(tx.from, call.args[1] as bigint);
    } else if (call.name === "open") {
      const open = openOf(tx, call.args);
      const cost = costOf(open);
      state.allowance.set(tx.from, (state.allowance.get(tx.from) ?? 0n) - cost);
      state.balance -= cost;
      openDeal(tx.from, open, open);
    }
    chain.whenLanded?.(call, tx);
  };
  return chain;
}
