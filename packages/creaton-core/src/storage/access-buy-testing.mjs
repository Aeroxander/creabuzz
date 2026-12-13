// A stateful stand-in for the buyer's side of `AccessSales` and the dollar it takes, for the tests of the buy sheet, the
// library and their sends. It decodes every call with the generated ABIs, answers the reads from a table it keeps, and applies
// the calls a buyer sends the way the contract's own rules change that table: the ceilings (`PriceAboveMax`, `CutAboveMax`),
// `AlreadyOwned`, `NotForSale`, `NotOffered`, `Paused`, the dollars and allowance checks, the window of a renewal, the end of
// paid time (the later of now and the end, plus 30 days, never more than a year ahead). A refusal throws an Error whose
// message is "execution reverted: Name()", as a node's is, and leaves the table as it was.
//
// This is a model for tests, not the contract: the contract's own tests (`contracts/seal/test/`) are the authority. Where it
// simplifies, it says so: `why` answers only free, bought, pass and subscription (not backing or the seller), and nothing is
// paid out, only taken from the buyer. `publishItem` is applied with its two refusals that need no roles (`WrongNumber`,
// `NoLock`) and stores the item's lock hashes for `lockOf`; who may publish (`NotSeller`) is not modelled.
import { encodeParameters } from "../launchpad/evmAbi.ts";
import { abiTypeOf, decodeCall, functionOf } from "../pot/abi-codec.ts";
import { PLAY_DOLLAR_ABI } from "../pot/abis.generated.ts";
import { ACCESS_SALES_ABI } from "./access-sales-abi.generated.ts";

const DAY = 86_400;
const MONTH = 30 * DAY;
const YEAR = 365 * DAY;
const SCOPES = ["soFarAt", "yearAt", "foreverAt"];
const ZERO_WORD = `0x${"0".repeat(64)}`;
const ZERO_ADDRESS = `0x${"0".repeat(40)}`;

class Revert extends Error {
  constructor(name) {
    super(`execution reverted: ${name}()`);
    this.refusal = name;
  }
}

/**
 * @param {{access: string, dollar: string, plan: string, now?: number}} where the contract, the dollar and the plan are
 * @param {object} [start] the table to start from (any of the fields of `state`)
 */
export function salesModel(where, start = {}) {
  const access = where.access.toLowerCase();
  const dollar = where.dollar.toLowerCase();
  const state = {
    now: where.now ?? 1_800_000_000,
    items: [{ publishedAt: 1_799_000_000, price: 4_000_000n, flags: 0 }],
    /** The lock of each item by number: `{lockHash, listHash}` as `0x` words; an item with none answers two zero words. */
    locks: new Map(),
    owned: new Map(),
    prices: { soFar: 20_000_000n, soFarPlusYear: 0n, forever: 60_000_000n },
    held: new Map(),
    terms: { price: 8_000_000n, pending: 0n, pendingAt: 0 },
    subs: new Map(),
    split: { platformBps: 500, keyBps: 0, storageBps: 0 },
    /** A split change that waits for its day: `{ platformBps, keyBps, storageBps, at }` (seconds), or null when none waits. */
    splitPending: null,
    payout: {
      to: "0x0000000000000000000000000000000000000000",
      setBy: "0x0000000000000000000000000000000000000000",
      counts: false,
    },
    paused: false,
    balances: new Map(),
    allowances: new Map(),
    owed: 0n,
    landed: [],
    reads: [],
    dollar: where.dollar,
    ...start,
  };
  const key = (a) => a.toLowerCase();
  const balance = (a) => state.balances.get(key(a)) ?? 0n;
  const allowance = (a) => state.allowances.get(key(a)) ?? 0n;
  const pass = (a) =>
    state.held.get(key(a)) ?? { soFarAt: 0, yearAt: 0, foreverAt: 0 };
  const sub = (a) =>
    state.subs.get(key(a)) ?? { paidUntil: 0, maxPrice: 0n, renewing: false };
  const cutBps = () =>
    state.split.platformBps + state.split.keyBps + state.split.storageBps;
  const covers = (p, t) =>
    p.foreverAt !== 0 ||
    (p.yearAt !== 0 && t <= p.yearAt + YEAR) ||
    (p.soFarAt !== 0 && t <= p.soFarAt);
  const newest = () => state.items.at(-1)?.publishedAt ?? 0;
  const adds = (scope, p) => {
    if (p.foreverAt !== 0) return false;
    if (scope === 2) return true;
    if (scope === 0) return state.items.length !== 0 && !covers(p, newest());
    return p.yearAt === 0 || newest() > p.yearAt + YEAR;
  };
  const owns = (_plan, user, number) =>
    state.owned.get(key(user))?.has(number) ?? false;
  const effective = () => {
    const t = state.terms;
    return t.pendingAt !== 0 && t.pendingAt <= state.now
      ? { price: t.pending, pending: 0n, pendingAt: 0 }
      : t;
  };
  const checkCeilings = (price, maxPrice, maxCut) => {
    if (price > maxPrice) throw new Revert("PriceAboveMax");
    if (cutBps() > Number(maxCut)) throw new Revert("CutAboveMax");
  };
  const take = (from, amount) => {
    if (balance(from) < amount) throw new Revert("BalanceTooLow");
    if (allowance(from) < amount) throw new Revert("AllowanceTooLow");
    state.balances.set(key(from), balance(from) - amount);
    state.allowances.set(key(from), allowance(from) - amount);
    state.owed += amount;
  };
  const extend = (paidUntil, months) => {
    const base = Math.max(paidUntil, state.now);
    const end = base + months * MONTH;
    if (end > state.now + YEAR) throw new Revert("TooFarAhead");
    return end;
  };
  const renewState = (user) => {
    const s = sub(user);
    if (state.paused) return [1, 0n];
    if (s.paidUntil === 0) return [2, 0n];
    if (!s.renewing) return [3, 0n];
    if (state.now + 3 * DAY < s.paidUntil) return [4, 0n];
    if (state.now > s.paidUntil + 7 * DAY) return [5, 0n];
    const price = effective().price;
    if (price === 0n) return [6, 0n];
    if (price > s.maxPrice) return [7, price];
    if (balance(user) < price) return [8, price];
    if (allowance(user) < price) return [9, price];
    return [0, price];
  };

  const answers = {
    itemCount: () => [BigInt(state.items.length)],
    itemOf: (_plan, n) => {
      const it = state.items[Number(n)];
      return it
        ? [BigInt(it.publishedAt), it.price, BigInt(it.flags)]
        : [0n, 0n, 0n];
    },
    lockOf: (_plan, n) => {
      const lock = state.locks.get(Number(n));
      return lock ? [lock.lockHash, lock.listHash] : [ZERO_WORD, ZERO_WORD];
    },
    owns: (plan, user, n) => [owns(plan, user, Number(n))],
    why: (user, id) => {
      const hex = String(id).slice(2);
      const tail = Number.parseInt(hex.slice(64, 72), 16);
      const n = tail - 0x8000_0000;
      const it = state.items[n];
      if (!it) return [0n];
      if (it.flags & 1) return [1n];
      if (owns(null, user, n)) return [2n];
      if (covers(pass(user), it.publishedAt)) return [3n];
      if (sub(user).paidUntil > state.now) return [4n];
      return [0n];
    },
    passOf: (_plan, user) => {
      const p = pass(user);
      return [BigInt(p.soFarAt), BigInt(p.yearAt), BigInt(p.foreverAt)];
    },
    passPricesOf: () => [
      state.prices.soFar,
      state.prices.soFarPlusYear,
      state.prices.forever,
    ],
    subscriptionOf: (_plan, user) => {
      const s = sub(user);
      return [BigInt(s.paidUntil), s.maxPrice, s.renewing];
    },
    effectivePrice: () => {
      const t = effective();
      return [t.price, t.pending, BigInt(t.pendingAt)];
    },
    renewable: (_plan, user) => {
      const [code] = renewState(user);
      return [code === 0, BigInt(code)];
    },
    currentSplit: () => [
      [
        BigInt(state.split.platformBps),
        BigInt(state.split.keyBps),
        BigInt(state.split.storageBps),
      ],
      state.splitPending
        ? [
            BigInt(state.splitPending.platformBps),
            BigInt(state.splitPending.keyBps),
            BigInt(state.splitPending.storageBps),
          ]
        : [0n, 0n, 0n],
      BigInt(state.splitPending?.at ?? 0),
    ],
    splitOf: (price) => {
      const platform = (price * BigInt(state.split.platformBps)) / 10_000n;
      const keys = (price * BigInt(state.split.keyBps)) / 10_000n;
      const storage = (price * BigInt(state.split.storageBps)) / 10_000n;
      return [price - platform - keys - storage, platform, keys, storage];
    },
    payoutOf: () => [state.payout.to, state.payout.setBy, state.payout.counts],
    owedOf: () => [state.owed],
    // No payout change waits in this model: the zero address, no seat, no date.
    pendingPayoutOf: () => [ZERO_ADDRESS, ZERO_ADDRESS, 0n, 0n],
    paused: () => [state.paused],
    quote: () => [state.dollar],
  };
  const dollarAnswers = {
    balanceOf: (who) => [balance(who)],
    allowance: (owner) => [allowance(owner)],
  };

  /** A read as the node answers it, at once (a browser stand-in cannot wait on a promise). */
  const readNow = (to, data) => {
    const isDollar = to.toLowerCase() === dollar;
    const call = decodeCall(
      isDollar ? PLAY_DOLLAR_ABI : ACCESS_SALES_ABI,
      data,
    );
    if (!call) throw new Error("execution reverted: unknown call");
    state.reads.push(call.name);
    const table = isDollar ? dollarAnswers : answers;
    const answer = table[call.name];
    if (!answer)
      throw new Error(`execution reverted: no answer for ${call.name}`);
    const values = answer(...call.args);
    const fn = functionOf(
      isDollar ? PLAY_DOLLAR_ABI : ACCESS_SALES_ABI,
      call.name,
      call.args.length,
    );
    return encodeParameters((fn.outputs ?? []).map(abiTypeOf), values);
  };
  const read = async (to, data) => readNow(to, data);

  /** One call as `from` sent it. Throws a `Revert` and changes nothing when the contract would refuse it. */
  const land = (call, from) => {
    const isDollar = call.to.toLowerCase() === dollar;
    const decoded = decodeCall(
      isDollar ? PLAY_DOLLAR_ABI : ACCESS_SALES_ABI,
      call.data,
    );
    if (!decoded) throw new Error("execution reverted: unknown call");
    const a = decoded.args;
    if (isDollar) {
      if (decoded.name !== "approve")
        throw new Error("this model only approves");
      state.allowances.set(key(from), a[1]);
      state.landed.push({ name: "approve", args: a, from });
      return;
    }
    if (call.to.toLowerCase() !== access)
      throw new Error("not the sales contract");
    const live = () => {
      if (state.paused) throw new Revert("Paused");
    };
    switch (decoded.name) {
      case "publishItem": {
        live();
        const [, expected, price, flags, lockHash, listHash] = a;
        if (Number(expected) !== state.items.length)
          throw new Revert("WrongNumber");
        if (lockHash === ZERO_WORD || listHash === ZERO_WORD)
          throw new Revert("NoLock");
        state.locks.set(state.items.length, { lockHash, listHash });
        state.items.push({
          publishedAt: state.now,
          price,
          flags: Number(flags),
        });
        break;
      }
      case "buyItem": {
        live();
        const [, number, to, maxPrice, maxCut] = a;
        const n = Number(number);
        if (n >= state.items.length) throw new Revert("UnknownItem");
        const it = state.items[n];
        if (
          it.flags & 1 ||
          owns(null, to, n) ||
          covers(pass(to), it.publishedAt)
        )
          throw new Revert("AlreadyOwned");
        if (it.price === 0n || it.flags & 4) throw new Revert("NotForSale");
        checkCeilings(it.price, maxPrice, maxCut);
        take(from, it.price);
        const set = state.owned.get(key(to)) ?? new Set();
        set.add(n);
        state.owned.set(key(to), set);
        break;
      }
      case "buyPass": {
        live();
        const [, scope, to, maxPrice, maxCut] = a;
        const s = Number(scope);
        const p = { ...pass(to) };
        if (!adds(s, p)) throw new Revert("AlreadyOwned");
        const price = [
          state.prices.soFar,
          state.prices.soFarPlusYear,
          state.prices.forever,
        ][s];
        if (price === 0n) throw new Revert("NotOffered");
        checkCeilings(price, maxPrice, maxCut);
        take(from, price);
        p[SCOPES[s]] = state.now;
        state.held.set(key(to), p);
        break;
      }
      case "subscribe": {
        live();
        const [, maxPrice, maxCut] = a;
        const price = effective().price;
        if (price === 0n) throw new Revert("NotOffered");
        checkCeilings(price, maxPrice, maxCut);
        const s = { ...sub(from) };
        s.paidUntil = extend(s.paidUntil, 1);
        take(from, price);
        s.maxPrice =
          maxPrice > 0xffff_ffff_ffff_ffffn ? 0xffff_ffff_ffff_ffffn : maxPrice;
        s.renewing = true;
        state.subs.set(key(from), s);
        break;
      }
      case "giftMonths": {
        live();
        const [, to, months, maxPerMonth, maxCut] = a;
        const m = Number(months);
        if (m === 0 || m > 12) throw new Revert("BadMonths");
        const price = effective().price;
        if (price === 0n) throw new Revert("NotOffered");
        checkCeilings(price, maxPerMonth, maxCut);
        const s = { ...sub(to) };
        s.paidUntil = extend(s.paidUntil, m);
        take(from, price * BigInt(m));
        state.subs.set(key(to), s);
        break;
      }
      case "resume": {
        const s = { ...sub(from) };
        if (s.paidUntil === 0) throw new Revert("NoSubscription");
        if (s.paidUntil <= state.now) throw new Revert("TooLate");
        if (s.renewing) throw new Revert("AlreadyRenewing");
        s.renewing = true;
        s.maxPrice = a[1];
        state.subs.set(key(from), s);
        break;
      }
      case "setMaxPrice": {
        const s = { ...sub(from) };
        if (s.paidUntil === 0) throw new Revert("NoSubscription");
        s.maxPrice = a[1];
        state.subs.set(key(from), s);
        break;
      }
      case "cancel": {
        const s = { ...sub(from) };
        if (s.paidUntil === 0) throw new Revert("NoSubscription");
        if (!s.renewing) throw new Revert("NotRenewing");
        s.renewing = false;
        state.subs.set(key(from), s);
        break;
      }
      case "renew": {
        const who = a[1];
        const [code, price] = renewState(who);
        if (code !== 0) {
          const names = [
            null,
            "Paused",
            "NoSubscription",
            "NotRenewing",
            "TooEarly",
            "TooLate",
            "NotOffered",
            "PriceAboveMax",
            "BalanceTooLow",
            "AllowanceTooLow",
          ];
          throw new Revert(names[code]);
        }
        const s = { ...sub(who) };
        s.paidUntil = extend(s.paidUntil, 1);
        take(who, price);
        state.subs.set(key(who), s);
        break;
      }
      default:
        throw new Error(`this model does not apply ${decoded.name}`);
    }
    state.landed.push({ name: decoded.name, args: a, from });
  };

  /** The calls of a step as `from` sent them, in order, each landing before the next; the first refusal stops the rest. */
  const send = (calls, from) => {
    for (const call of calls) land(call, from);
  };

  return { state, read, readNow, send, land, access, dollar, plan: where.plan };
}
