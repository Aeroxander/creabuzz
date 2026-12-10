/**
 * What a storage operator and a watcher should do next, as pure rules over one snapshot of the storage network
 * (`contracts/stake/src/StorageNetwork.sol`). Nothing here reads the chain or sends anything: the caller reads the
 * snapshot with `network-reads.ts`, asks the plan, and sends the calls `network-calls.ts` builds for the actions it
 * gives. Every action carries its reason in plain words.
 *
 * Each rule mirrors a condition of the contract, named in a comment beside it; the two that are the operator's own
 * choice (the file it fetched fits the deal, a proof pays more than its floor) say so. The plan never proposes a call
 * the contract would refuse in the state the snapshot shows, sent in the order given. The chain moves on between the
 * read and the send, so a call can still be refused by then: read again and ask again.
 *
 * Amounts are whole units of the pot's dollar (a millionth of a dollar) or of CREATE (1e-18), as bigints, rounded as
 * the contract rounds them (`deal.ts`). Addresses are compared without regard to case.
 *
 * The work is bounded: a plan looks at no more than `MAX_PLAN_DEALS` deals (and a watcher's plan at no more than
 * `MAX_PLAN_CLAIMS` claims) and says when it left some for a later call. An operator's plan never leaves out a deal it
 * holds a seat on: those are looked at first, and a snapshot with more of them than one plan may look at is refused
 * (`MAX_HELD_PER_PLAN`), so an operator with many seats plans them in pages (`operatorSlices` in `plan-snapshot.ts`)
 * and every seat is still proven, missed or released in its period.
 */
import { createForSeat, type DealFit, proofPay, stakeCover } from "./deal.ts";
import { drawnChunk } from "./chunk-tree.ts";
import type {
  Deal,
  NetworkTerms,
  PlanDeal,
  Seat,
  SlashClaim,
} from "./network-reads.ts";

export type { PlanDeal } from "./network-reads.ts";

/** The most deals one plan looks at; the rest are left for a later call (`cutShort`). */
export const MAX_PLAN_DEALS = 200;
/** The most claims one watcher's plan looks at; the rest are left for a later call (`cutShort`). */
export const MAX_PLAN_CLAIMS = 200;
/**
 * The most deals an operator holds a seat on that one plan may carry: one less than the plan's bound, so the walk over
 * the other deals always has room for at least one. More seats are planned in pages (`operatorSlices`).
 */
export const MAX_HELD_PER_PLAN = MAX_PLAN_DEALS - 1;

const SHARE = 10n ** 18n;
const ZERO_ADDRESS = `0x${"0".repeat(40)}`;
const ZERO_HASH = `0x${"0".repeat(64)}`;

/** Where a plan stopped when it had more to look at than it may in one call. */
export interface CutShort {
  /** The id of the first deal it did not look at; null when every deal was looked at. */
  nextDeal: bigint | null;
  /** The id of the first claim it did not look at; null when every claim was looked at (or for an operator). */
  nextClaim: bigint | null;
  /** In plain words. */
  reason: string;
}

// --- Operator -------------------------------------------------------------------------------------------------------

/** What an operator's plan is made from. */
export interface OperatorSnapshot {
  /** The network's fixed terms; only the fee and the prover's part are used. */
  terms: Pick<NetworkTerms, "feeBps" | "proverBps">;
  /** The period now (`periodNow`). */
  now: number;
  /** The seed of the period now (`seedOf(now)`); the zero hash while nobody has fixed it. */
  seed: string;
  /** The operator's address. */
  operator: string;
  /** The operator's live stake in CREATE (`weightOf`). */
  weight: bigint;
  /** The penalties of the seats it holds, in dollars (`committed`). */
  committed: bigint;
  /** The CREATE its seats set aside (`needed`). */
  needed: bigint;
  /** The least live stake an operator may hold, in CREATE (`CreateStake.minStake`). */
  minStake: bigint;
  /** What one whole CREATE pays if taken out now, in dollar units (the pot's `leaveValue`). */
  createPays: bigint;
  /** For each deal whose file the operator fetched, what `fileFitsDeal` said of it; a deal missing here was not. */
  fits: ReadonlyMap<bigint, DealFit>;
  /** The operator's floor: a seat is only taken when one proof pays more than this, after the pot's part. */
  payFloor: bigint;
  /** The deals to look at, in the order to look at them. */
  deals: readonly PlanDeal[];
}

/** Why an operator does not take a seat on a deal it does not sit on. */
export type SkipWhy =
  /** `accept`: DealOver. */
  | "closed"
  /** `accept`: FileDenied. */
  | "stopped"
  /** `accept`: DealOver, the next period to prove is past the deal's last. */
  | "no-period-left"
  /** `accept`: NoFreeSeat. */
  | "full"
  /** The operator has not fetched the deal's file. */
  | "not-fetched"
  /** `fileFitsDeal` said something other than "fits". */
  | "file-does-not-fit"
  /** One proof pays no more than the operator's floor. */
  | "pays-too-little"
  /** `accept` divides by what CREATE pays: it is refused while CREATE pays nothing. */
  | "create-pays-nothing"
  /** `accept`: NotCovered. */
  | "not-covered"
  /** `accept`: NotEnoughStake. */
  | "not-enough-stake";

/** One thing for an operator to do, or not to do. */
export type OperatorAction =
  | {
      /**
       * Stake `amount` more CREATE (`stakeCalls`), before anything else: live stake is below what the seats it keeps
       * set aside, so anyone can evict each of them now, and each eviction slashes up to that seat's set-aside.
       */
      do: "restake";
      /** At least what is missing, and enough that live stake reaches the minimum (`stake`: BelowMinStake). */
      amount: bigint;
      reason: string;
    }
  | {
      /** Send `prove` for this seat this period (after `poke` when `pokeFirst`). */
      do: "prove";
      dealId: bigint;
      seat: number;
      period: number;
      /** The period has no seed yet: send `poke` first, then work out the chunk. */
      pokeFirst: boolean;
      /** The chunk to show (`drawnChunk`); null until the period has a seed. */
      chunk: number | null;
      reason: string;
    }
  | {
      /** Nothing to send for this seat this period. */
      do: "wait";
      dealId: bigint;
      seat: number;
      /** The period the seat must prove next. */
      next: number;
      reason: string;
    }
  | {
      /**
       * The seat let a period pass: it can no longer prove it and will be slashed. The operator sends the call that
       * slashes it itself: whoever sends it is paid the prover's part, and the seat's stake is freed at once.
       */
      do: "missed";
      dealId: bigint;
      seat: number;
      /** The period it missed. */
      period: number;
      /**
       * The call to send: `miss` while the deal still runs, `close` once its last period is over (`miss` is then
       * refused for the last period, and `close` slashes the missed seat and settles the rest of the deal in one call).
       */
      send: "miss" | "close";
      reason: string;
    }
  | {
      /** Send `release` for this seat: its deal was stopped. */
      do: "release";
      dealId: bigint;
      seat: number;
      reason: string;
    }
  | {
      /** Send `accept` for this deal; the network gives it this seat. */
      do: "take";
      dealId: bigint;
      seat: number;
      /** The first period the seat must prove. */
      from: number;
      /** What one proof pays after the pot's part. */
      pay: bigint;
      /** The CREATE this seat sets aside (`createForSeat`). */
      needs: bigint;
      /**
       * True when live stake, less the largest seat's set-aside, would be under the minimum with this seat: one slash
       * of that seat would put all the rest into the wait (`CreateStake.slash`), and every other seat could be evicted.
       */
      thin: boolean;
      reason: string;
    }
  | {
      /** Do not take a seat on this deal. */
      do: "skip";
      dealId: bigint;
      why: SkipWhy;
      reason: string;
    };

/** An operator's plan. */
export interface OperatorPlan {
  actions: OperatorAction[];
  /** Null when every deal was looked at. */
  cutShort: CutShort | null;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const free = (seat: Seat) => same(seat.operator, ZERO_ADDRESS);
/** The deal's last period to prove (`_last`). */
const lastOf = (deal: Deal) => deal.first + deal.periods - 1;

function checkedDeals(deals: readonly PlanDeal[]): void {
  for (const { id, deal, seats } of deals) {
    if (seats.length !== deal.replicas)
      throw new Error(
        `Deal ${id} has ${deal.replicas} seats but the snapshot has ${seats.length}.`,
      );
  }
}

function cutDeals(deals: readonly PlanDeal[]): {
  looked: readonly PlanDeal[];
  nextDeal: bigint | null;
} {
  return {
    looked: deals.slice(0, MAX_PLAN_DEALS),
    nextDeal: deals[MAX_PLAN_DEALS]?.id ?? null,
  };
}

/**
 * The deals an operator's plan looks at: every deal it holds a seat on, then the others in the order given, at most
 * `MAX_PLAN_DEALS` in all. A seat is never left out, because a seat that is not looked at is a proof not sent: more
 * held deals than a plan may look at is refused, and the caller pages them.
 */
function cutOperatorDeals(
  deals: readonly PlanDeal[],
  operator: string,
): { looked: readonly PlanDeal[]; nextDeal: bigint | null } {
  const mine = (d: PlanDeal) => d.seats.some((s) => same(s.operator, operator));
  const held = deals.filter(mine).length;
  if (held > MAX_PLAN_DEALS)
    throw new Error(
      `The operator holds seats on ${held} deals, more than one plan looks at (${MAX_PLAN_DEALS}): plan them in pages.`,
    );
  let room = MAX_PLAN_DEALS - held;
  let nextDeal: bigint | null = null;
  const looked: PlanDeal[] = [];
  for (const d of deals) {
    if (mine(d) || room-- > 0) looked.push(d);
    else nextDeal ??= d.id;
  }
  return { looked, nextDeal };
}

/** What an operator does with a seat it holds. */
function seatAction(
  snap: OperatorSnapshot,
  { id, deal, stopped }: PlanDeal,
  seat: number,
  held: Seat,
): OperatorAction | null {
  // close: a closed deal's seats are all cleared; nothing is left to do
  if (deal.closed) return null;
  // release: anyone may clear a seat on a stopped deal (prove refuses it with FileDenied)
  if (stopped)
    return {
      do: "release",
      dealId: id,
      seat,
      reason:
        "The deal was stopped because its file was taken down: clear the seat to free the stake behind it. Nobody is paid or slashed for it any more.",
    };
  const last = lastOf(deal);
  // prove: s.next == current && current <= _last(d), else NotDue
  if (held.next === snap.now && snap.now <= last) {
    const seeded = snap.seed.toLowerCase() !== ZERO_HASH;
    const chunk = seeded
      ? drawnChunk({
          seed: snap.seed,
          dealId: id,
          operator: snap.operator,
          size: deal.size,
        })
      : null;
    const lastWord =
      snap.now === last
        ? " It is the deal's last: this proof frees the seat."
        : "";
    return {
      do: "prove",
      dealId: id,
      seat,
      period: snap.now,
      pokeFirst: !seeded,
      chunk,
      reason: seeded
        ? `Period ${snap.now} is due: show chunk ${chunk} with its path.${lastWord}`
        : `Period ${snap.now} is due but has no seed yet: send poke first, then show the chunk it draws.${lastWord}`,
    };
  }
  // prove: a seat whose next period is after now has nothing to prove yet
  if (held.next > snap.now)
    return {
      do: "wait",
      dealId: id,
      seat,
      next: held.next,
      reason: `Nothing to prove now: the seat's next proof is due in period ${held.next}.`,
    };
  // prove refuses a period that is over (NotDue); miss or close slashes the seat for it, and pays its caller the
  // prover's part (_punish passes msg.sender as the prover), so the operator sends it itself rather than wait for a
  // watcher.
  // close: !d.closed (DealOver), and periodNow() > _last(d) (else DealNotOver); it punishes a seat with s.next <= _last
  if (snap.now > last)
    return {
      do: "missed",
      dealId: id,
      seat,
      period: held.next,
      send: "close",
      reason: `The deal's last period (${last}) is over and period ${held.next} was missed. Send close yourself: it slashes the missed seat, you get back the prover's part, and the stake behind the seat is freed now.`,
    };
  // miss: !d.closed (DealOver), !_stopped(d) (FileDenied), s.next < periodNow() && s.next <= _last(d) (else
  // NothingMissed); held.next < snap.now <= last here
  return {
    do: "missed",
    dealId: id,
    seat,
    period: held.next,
    send: "miss",
    reason: `Period ${held.next} passed without a proof and can no longer be proven. Send miss for it yourself: you get back the prover's part of the slash, and the stake behind the seat is freed now instead of when a watcher reports it.`,
  };
}

/** Whether an operator takes a seat on a deal it does not sit on, and why not. */
function takeAction(
  snap: OperatorSnapshot,
  { id, deal, stopped, seats }: PlanDeal,
  stake: StakeSoFar,
): OperatorAction {
  const skip = (why: SkipWhy, reason: string): OperatorAction => ({
    do: "skip",
    dealId: id,
    why,
    reason,
  });
  // accept: if (d.closed) revert DealOver
  if (deal.closed) return skip("closed", "The deal is closed.");
  // accept: if (_stopped(d)) revert FileDenied
  if (stopped)
    return skip("stopped", "The deal was stopped: its file was taken down.");
  // accept: from = max(periodNow() + 1, d.first); if (from > _last(d)) revert DealOver
  const from = Math.max(snap.now + 1, deal.first);
  const last = lastOf(deal);
  if (from > last)
    return skip(
      "no-period-left",
      `No period is left to prove: a seat taken now would start in period ${from} and the deal's last is ${last}.`,
    );
  // accept: the first free seat, else NoFreeSeat
  const seat = seats.findIndex(free);
  if (seat < 0) return skip("full", "Every seat of the deal is taken.");
  // not the contract's: a seat on a file the operator cannot prove is slashed, so only "fits" is taken
  const fit = snap.fits.get(id);
  if (fit === undefined)
    return skip("not-fetched", "The operator has not fetched the deal's file.");
  if (fit !== "fits")
    return skip(
      "file-does-not-fit",
      `The file fetched for the deal is not the one it names (${fit}): its seat could not be proven.`,
    );
  // not the contract's: the operator's own floor
  const pay = proofPay(deal.price, snap.terms.feeBps);
  if (pay <= snap.payFloor)
    return skip(
      "pays-too-little",
      `One proof pays ${pay} after the pot's part, not more than the floor of ${snap.payFloor}.`,
    );
  // accept: treasury.leaveValue() divides the seat's cover; nothing can be valued while CREATE pays nothing
  const needs = createForSeat(
    deal.penalty,
    snap.terms.proverBps,
    snap.createPays,
  );
  if (needs === null)
    return skip(
      "create-pays-nothing",
      "CREATE pays nothing if taken out now, so the network cannot value the stake behind a seat.",
    );
  // accept: value = weight * leaveValue / SHARE >= _cover(committed + d.penalty), else NotCovered
  const value = (snap.weight * snap.createPays) / SHARE;
  const cover = stakeCover(
    stake.committed + deal.penalty,
    snap.terms.proverBps,
  );
  if (value < cover)
    return skip(
      "not-covered",
      `Live stake is worth ${value} if taken out now; with this seat it must cover ${cover}: every seat's penalty and the prover's part.`,
    );
  // accept: weight >= needed + needs, else NotEnoughStake
  const inCreate = stake.needed + needs;
  if (snap.weight < inCreate)
    return skip(
      "not-enough-stake",
      `Live stake is ${snap.weight} CREATE; with this seat the seats set aside ${inCreate}.`,
    );
  // CreateStake.slash: a slash that leaves live stake above none but under minStake puts all of it into the wait, and
  // then every other seat can be evicted (evict: weightOf(op) < needed[op])
  const largest = needs > stake.largest ? needs : stake.largest;
  const thin =
    stake.kept + needs > largest && snap.weight - largest < snap.minStake;
  return {
    do: "take",
    dealId: id,
    seat,
    from,
    pay,
    needs,
    thin,
    reason: `Seat ${seat} is free, the file fits, a proof pays ${pay} and the stake covers this seat too: take it and prove from period ${from}.${
      thin
        ? ` Thin: live stake less the largest seat's set-aside (${largest} CREATE) would be under the minimum of ${snap.minStake}, so one slash of that seat would put all the rest into the wait and let anyone evict every other seat. Stake more first to keep that margin.`
        : ""
    }`,
  };
}

/** What the operator's seats set aside, as the plan goes on. */
interface StakeSoFar {
  /** The penalties of every seat it holds (`committed`), with the seats this plan takes. */
  committed: bigint;
  /** What every seat it holds set aside (`needed`), with the seats this plan takes. */
  needed: bigint;
  /** What the seats it keeps set aside: `needed` less the seats on stopped or closed deals, which are cleared. */
  kept: bigint;
  /** The most one seat it keeps set aside, at most: a seat past the plan's cut may set aside all the rest. */
  largest: bigint;
}

/** What the operator's seats set aside, from the deals the plan looks at and `needed` for the rest. */
function stakeSoFar(
  snap: OperatorSnapshot,
  looked: readonly PlanDeal[],
): StakeSoFar {
  let seen = 0n;
  let cleared = 0n;
  let largest = 0n;
  for (const { deal, stopped, seats } of looked)
    for (const held of seats) {
      if (!same(held.operator, snap.operator)) continue;
      seen += held.needs;
      // release and close clear these; evict refuses them (FileDenied, DealOver)
      if (deal.closed || stopped) cleared += held.needs;
      else if (held.needs > largest) largest = held.needs;
    }
  const unseen = snap.needed > seen ? snap.needed - seen : 0n;
  return {
    committed: snap.committed,
    needed: snap.needed,
    kept: snap.needed > cleared ? snap.needed - cleared : 0n,
    largest: unseen > largest ? unseen : largest,
  };
}

/**
 * Stake more first when live stake is below what the seats the operator keeps set aside: evict accepts exactly then
 * (evict: weightOf(op) < needed[op], else NotLeaving). Seats on stopped deals are left out, because the plan releases
 * them. The amount is what is missing, and at least enough that live stake reaches the minimum (stake: BelowMinStake).
 */
function restakeAction(
  snap: OperatorSnapshot,
  kept: bigint,
  missed: boolean,
): OperatorAction | null {
  if (snap.weight >= kept) return null;
  const short = kept - snap.weight;
  const toMinimum = snap.minStake - snap.weight;
  const amount = toMinimum > short ? toMinimum : short;
  return {
    do: "restake",
    amount,
    reason: `Live stake is ${snap.weight} CREATE, under the ${kept} the seats you keep set aside: anyone can evict each of them now, and each eviction slashes up to what that seat set aside. Stake ${amount} more CREATE first.${
      missed
        ? " A missed seat's slash also comes out of live stake, so this is an estimate: read again once the miss lands."
        : ""
    }`,
  };
}

/**
 * What an operator does now: first, stake more when live stake is below what its seats set aside (anyone could evict
 * them); then for each seat it holds, prove, wait, release, or send miss or close itself for a period it missed (the
 * caller is paid the prover's part); for each deal it does not sit on, take a
 * seat or skip it, with which condition failed. Seats it takes in this plan count against its stake for the next
 * deal, as they will once the network has them.
 *
 * A plan is one page of an operator's seats (`MAX_HELD_PER_PLAN` at most, `operatorSlices`). Seats the plan was not
 * given still count in `needed`, so the stake figures stay on the safe side: what they set aside counts as kept (never
 * as freed) and as a possible largest seat, so a restake can ask for more than the seats on this page alone need, and a
 * take is never planned on stake another page's seats set aside.
 */
export function operatorPlan(snap: OperatorSnapshot): OperatorPlan {
  checkedDeals(snap.deals);
  const { looked, nextDeal } = cutOperatorDeals(snap.deals, snap.operator);
  const stake = stakeSoFar(snap, looked);
  const restake = restakeAction(
    snap,
    stake.kept,
    looked.some(({ deal, stopped, seats }) =>
      seats.some(
        (held) =>
          same(held.operator, snap.operator) &&
          !deal.closed &&
          !stopped &&
          held.next < snap.now,
      ),
    ),
  );
  const actions: OperatorAction[] = restake ? [restake] : [];
  for (const planDeal of looked) {
    // accept: AlreadySeated when the operator holds any seat of the deal
    const mine = planDeal.seats.findIndex((s) =>
      same(s.operator, snap.operator),
    );
    if (mine >= 0) {
      const action = seatAction(
        snap,
        planDeal,
        mine,
        planDeal.seats[mine] as Seat,
      );
      if (action) actions.push(action);
      continue;
    }
    const action = takeAction(snap, planDeal, stake);
    if (action.do === "take") {
      // accept: committed += d.penalty; needed += needs
      stake.committed += planDeal.deal.penalty;
      stake.needed += action.needs;
      stake.kept += action.needs;
      if (action.needs > stake.largest) stake.largest = action.needs;
    }
    actions.push(action);
  }
  return {
    actions,
    cutShort:
      nextDeal === null
        ? null
        : {
            nextDeal,
            nextClaim: null,
            reason: `Only the first ${MAX_PLAN_DEALS} deals were looked at: ask again from deal ${nextDeal}.`,
          },
  };
}

// --- Watcher --------------------------------------------------------------------------------------------------------

/** An operator's stake figures, for a watcher. */
export interface OperatorFigures {
  /** Live stake in CREATE (`weightOf`). */
  weight: bigint;
  /** The CREATE its seats set aside (`needed`). */
  needed: bigint;
}

/** What a watcher's plan is made from. */
export interface WatcherSnapshot {
  /** The period now (`periodNow`). */
  now: number;
  /** The deals to look at, in the order to look at them. */
  deals: readonly PlanDeal[];
  /** The stake figures of every operator that holds a seat on those deals, by address. */
  operators: ReadonlyMap<string, OperatorFigures>;
  /** The claims to look at (`claimOf`), with their ids. */
  claims: readonly { id: bigint; claim: SlashClaim }[];
  /** What one whole CREATE pays if taken out now, in dollar units (the pot's `leaveValue`). */
  createPays: bigint;
}

/** One call for a watcher to send. Send them in the order given. */
export type WatcherAction =
  | {
      do: "evict";
      dealId: bigint;
      seat: number;
      operator: string;
      reason: string;
    }
  | {
      do: "miss";
      dealId: bigint;
      seat: number;
      operator: string;
      /** The period it missed. */
      period: number;
      reason: string;
    }
  | {
      do: "release";
      dealId: bigint;
      seat: number;
      operator: string;
      reason: string;
    }
  | { do: "close"; dealId: bigint; reason: string }
  | { do: "payOut"; claimId: bigint; reason: string };

/** A watcher's plan. */
export interface WatcherPlan {
  actions: WatcherAction[];
  /** Null when every deal and claim was looked at. */
  cutShort: CutShort | null;
}

/**
 * What a watcher sends now, in this order: evictions, misses, releases, closes, pay-outs. The order keeps every call
 * acceptable after the ones before it land: an eviction depends on the operator's stake, which the others change, and
 * a close clears the seats a miss or a release would name. A seat gets one call at most, and an operator one eviction
 * per plan, because its slash changes the stake the next eviction is judged on: read again for the next.
 */
export function watcherPlan(snap: WatcherSnapshot): WatcherPlan {
  checkedDeals(snap.deals);
  const { looked, nextDeal } = cutDeals(snap.deals);
  const claimsLooked = snap.claims.slice(0, MAX_PLAN_CLAIMS);
  const nextClaim = snap.claims[MAX_PLAN_CLAIMS]?.id ?? null;
  const figures = (operator: string): OperatorFigures => {
    const found = snap.operators.get(operator.toLowerCase());
    if (!found)
      throw new Error(
        `The snapshot has no stake figures for operator ${operator}.`,
      );
    return found;
  };

  const evicts: WatcherAction[] = [];
  const misses: WatcherAction[] = [];
  const releases: WatcherAction[] = [];
  const closes: WatcherAction[] = [];
  const evicted = new Set<string>();
  for (const { id, deal, stopped, seats } of looked) {
    const last = lastOf(deal);
    seats.forEach((held, seat) => {
      if (free(held)) return;
      const operator = held.operator.toLowerCase();
      // release: _stopped(d), and the seat is held (else SeatEmpty)
      if (stopped) {
        releases.push({
          do: "release",
          dealId: id,
          seat,
          operator,
          reason:
            "The deal was stopped because its file was taken down: clearing the seat frees the stake behind it.",
        });
        return;
      }
      // miss and evict: !d.closed (DealOver) and !_stopped(d) (FileDenied)
      if (deal.closed) return;
      // miss: s.next < periodNow() && s.next <= _last(d), else NothingMissed
      if (held.next < snap.now && held.next <= last) {
        misses.push({
          do: "miss",
          dealId: id,
          seat,
          operator,
          period: held.next,
          reason: `Period ${held.next} passed without a proof: the seat is slashed its penalty for the payer, and the caller gets the prover's part.`,
        });
        return;
      }
      // evict: weightOf(op) < needed[op], else NotLeaving
      const { weight, needed } = figures(operator);
      if (weight < needed && !evicted.has(operator)) {
        evicted.add(operator);
        evicts.push({
          do: "evict",
          dealId: id,
          seat,
          operator,
          reason: `The operator's live stake (${weight} CREATE) is below what its seats set aside (${needed}): the seat is slashed like a miss, and the caller gets the prover's part.`,
        });
      }
    });
    // close: !d.closed (DealOver), and _stopped(d) || periodNow() > _last(d) (else DealNotOver)
    if (!deal.closed && (stopped || snap.now > last))
      closes.push({
        do: "close",
        dealId: id,
        reason: stopped
          ? "The deal was stopped: closing it clears its seats and pays back what is left to the payer."
          : `The deal's last period (${last}) is over: closing it slashes seats that missed, clears the rest and pays back what is left to the payer.`,
      });
  }

  const payOuts: WatcherAction[] = [];
  for (const { id, claim } of claimsLooked) {
    // payOut: AlreadyPaid
    if (claim.paid) continue;
    // payOut: the pot's leave refuses a take-out that pays nothing (NothingToPay). It rounds each of its two parts
    // down, so a claim worth at least two dollar units at leaveValue always pays something.
    const worth = (claim.amount * snap.createPays) / SHARE;
    if (worth < 2n) continue;
    payOuts.push({
      do: "payOut",
      claimId: id,
      reason: `The slash is not paid out yet and its CREATE pays about ${worth} now: paying it out pays the payer, and the prover its part.`,
    });
  }

  const cut = nextDeal !== null || nextClaim !== null;
  return {
    actions: [...evicts, ...misses, ...releases, ...closes, ...payOuts],
    cutShort: cut
      ? {
          nextDeal,
          nextClaim,
          reason: [
            nextDeal === null
              ? ""
              : `Only the first ${MAX_PLAN_DEALS} deals were looked at: ask again from deal ${nextDeal}.`,
            nextClaim === null
              ? ""
              : `Only the first ${MAX_PLAN_CLAIMS} claims were looked at: ask again from claim ${nextClaim}.`,
          ]
            .filter(Boolean)
            .join(" "),
        }
      : null,
  };
}
