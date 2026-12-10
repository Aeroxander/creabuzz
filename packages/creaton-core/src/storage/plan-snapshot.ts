/**
 * The snapshots `operatorPlan` and `watcherPlan` take, read from the chain in one place: an operator program, a watcher
 * program and the local end-to-end run all build them here, so they cannot drift apart. Reads only: every call goes
 * through the injected `ReadCall`, nothing is sent.
 *
 * Both walk the deals from a cursor (`walkDeals`, at most `MAX_PLAN_DEALS` a call) and return the cursor to start from
 * next time: null once the walk reached the last deal. A deal whose answer does not fit is left out and listed in
 * `unreadable`, so one such deal never stops the plan for all the others. A watcher's claims are read from their own
 * cursor, at most `MAX_PLAN_CLAIMS` a call.
 */
import type { DealFit } from "./deal.ts";
import { TREASURY_ABI } from "../pot/abis.generated.ts";
import { asBigint, ask, type ReadCall } from "../pot/pot-reads.ts";
import {
  claimCount,
  claimOf,
  committed,
  minStake,
  type NetworkTerms,
  needed,
  type PlanDeal,
  periodNow,
  planDealOf,
  type SlashClaim,
  seedOf,
  UnreadableAnswer,
  walkDeals,
  weightOf,
} from "./network-reads.ts";
import {
  MAX_HELD_PER_PLAN,
  MAX_PLAN_CLAIMS,
  MAX_PLAN_DEALS,
  type OperatorFigures,
  type OperatorSnapshot,
  type WatcherSnapshot,
} from "./operator-plan.ts";

const ZERO_ADDRESS = `0x${"0".repeat(40)}`;

/** What one whole CREATE pays if taken out of the pot now, in dollar units (the Treasury's `leaveValue`). */
export async function createPaysOf(
  read: ReadCall,
  treasury: string,
): Promise<bigint> {
  const [value] = await ask(read, TREASURY_ABI, treasury, "leaveValue", []);
  return asBigint(value);
}

/** Deals a snapshot left out because their answer did not fit, with why. */
export type Unreadable = { id: bigint; reason: string }[];

/** What one operator snapshot reads: the deals the operator sits on that it names, and whether the walk reads a page. */
export interface SnapshotSlice {
  /** The deals the operator sits on to read, at most `MAX_HELD_PER_PLAN`. */
  held: readonly bigint[];
  /** Whether the walk over all deals reads a page in this snapshot, in the room the held deals leave. */
  walk: boolean;
}

/** The least room a walk page keeps in a snapshot: a walk of fewer deals than this gets a snapshot of its own. */
const MIN_WALK_ROOM = MAX_PLAN_DEALS / 2;

/**
 * How an operator reads the deals it sits on, in snapshots a plan can take: the ids without repeats, newest first, in
 * pages of at most `MAX_HELD_PER_PLAN`, so no seat is ever left out of a plan. Newest first because a node starting again
 * knows only the ids its logs name, closed deals included, and the seats still live are mostly the newest deals: the pages
 * that matter are read, and proven from, before the pages of dead deals. The last page also carries the walk over all
 * deals when it leaves the walk room for at least half a plan's deals; otherwise the walk gets a snapshot of its own,
 * so a walk is never cut down to a few deals a round. An operator with no seat gets one snapshot, of the walk.
 * Send every snapshot's proofs before anything else; only the snapshot with the walk can take a seat.
 */
export function operatorSlices(held: Iterable<bigint>): SnapshotSlice[] {
  const ids = [...new Set(held)].sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
  const slices: SnapshotSlice[] = [];
  for (let i = 0; i < ids.length; i += MAX_HELD_PER_PLAN)
    slices.push({ held: ids.slice(i, i + MAX_HELD_PER_PLAN), walk: false });
  const last = slices[slices.length - 1];
  if (last && MAX_PLAN_DEALS - last.held.length >= MIN_WALK_ROOM)
    last.walk = true;
  else slices.push({ held: [], walk: true });
  return slices;
}

/** An operator's snapshot, and where the next one starts. */
export interface OperatorSnapshotRead {
  snapshot: OperatorSnapshot;
  /** The deal to start the next walk from; null when this walk reached the last deal. `from` when no walk was read. */
  next: bigint | null;
  unreadable: Unreadable;
}

/**
 * What `operatorPlan` takes for `operator`, from deal `from` on. `fits` is what `fileFitsDeal` said of each deal's
 * fetched file (a deal missing there was not fetched); `payFloor` is the operator's own floor; `createPays` comes from
 * `createPaysOf`. `terms` are the network's fixed terms (`networkTerms`).
 *
 * `held` names the deals the operator sits on: they are read every time, wherever the walk is, and come first, so a
 * seat far from the walk's page is still proven every period (the walk only finds deals to take). The walk reads fewer
 * deals to leave them room, so a plan still looks at no more than `MAX_PLAN_DEALS`, and moves on by at least one.
 * `held` may name at most `MAX_HELD_PER_PLAN` deals (none beyond what a plan may carry is ever dropped: more is refused;
 * split them with `operatorSlices`). With `walk: false` no page of the walk is read at all.
 */
export async function operatorSnapshot(input: {
  read: ReadCall;
  network: string;
  terms: NetworkTerms;
  operator: string;
  fits: ReadonlyMap<bigint, DealFit>;
  payFloor: bigint;
  createPays: bigint;
  from?: bigint;
  held?: Iterable<bigint>;
  walk?: boolean;
}): Promise<OperatorSnapshotRead> {
  const { read, network, terms } = input;
  const operator = input.operator.toLowerCase();
  const held = [...new Set(input.held ?? [])].sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  if (held.length > MAX_HELD_PER_PLAN)
    throw new Error(
      `A snapshot carries at most ${MAX_HELD_PER_PLAN} held deals, not ${held.length}: read them in pages (operatorSlices).`,
    );
  const from = input.from ?? 0n;
  const walk =
    input.walk === false
      ? { deals: [], unreadable: [], next: from }
      : await walkDeals(
          read,
          network,
          from,
          Math.max(1, MAX_PLAN_DEALS - held.length),
        );
  const walked = new Set(walk.deals.map((d) => d.id));
  const heldDeals: PlanDeal[] = [];
  const unreadable = [...walk.unreadable];
  for (const id of held) {
    if (walked.has(id) || unreadable.some((u) => u.id === id)) continue;
    try {
      heldDeals.push(await planDealOf(read, network, id));
    } catch (error) {
      if (!(error instanceof UnreadableAnswer)) throw error;
      unreadable.push({ id, reason: error.message });
    }
  }
  const now = await periodNow(read, network);
  const [seed, weight, holds, sets, least] = await Promise.all([
    seedOf(read, network, now),
    weightOf(read, terms.stake, operator),
    committed(read, network, operator),
    needed(read, network, operator),
    minStake(read, terms.stake),
  ]);
  return {
    snapshot: {
      terms,
      now,
      seed,
      operator,
      weight,
      committed: holds,
      needed: sets,
      minStake: least,
      createPays: input.createPays,
      fits: input.fits,
      payFloor: input.payFloor,
      deals: [...heldDeals, ...walk.deals],
    },
    next: walk.next,
    unreadable,
  };
}

/** A watcher's snapshot, and where the next one starts. */
export interface WatcherSnapshotRead {
  snapshot: WatcherSnapshot;
  /** The deal to start the next walk from; null when this walk reached the last deal. */
  next: bigint | null;
  /** The claim to start the next read from; null when this read reached the last claim. */
  nextClaim: bigint | null;
  unreadable: Unreadable;
}

/**
 * What `watcherPlan` takes: the deals from `from` on, the stake figures of every operator seated on them, and at most
 * `MAX_PLAN_CLAIMS` claims from `claimsFrom` on (claim ids start at 1). `payout` is the stake's SlashPayout.
 */
export async function watcherSnapshot(input: {
  read: ReadCall;
  network: string;
  terms: NetworkTerms;
  payout: string;
  createPays: bigint;
  from?: bigint;
  claimsFrom?: bigint;
}): Promise<WatcherSnapshotRead> {
  const { read, network, terms, payout } = input;
  const walk = await walkDeals(read, network, input.from ?? 0n, MAX_PLAN_DEALS);
  const operators = new Map<string, OperatorFigures>();
  for (const { seats } of walk.deals)
    for (const seat of seats) {
      const who = seat.operator.toLowerCase();
      if (who === ZERO_ADDRESS || operators.has(who)) continue;
      const [weight, sets] = await Promise.all([
        weightOf(read, terms.stake, who),
        needed(read, network, who),
      ]);
      operators.set(who, { weight, needed: sets });
    }
  const count = BigInt(await claimCount(read, payout));
  const first =
    input.claimsFrom !== undefined && input.claimsFrom > 1n
      ? input.claimsFrom
      : 1n;
  const last =
    first + BigInt(MAX_PLAN_CLAIMS) - 1n < count
      ? first + BigInt(MAX_PLAN_CLAIMS) - 1n
      : count;
  const claims: { id: bigint; claim: SlashClaim }[] = [];
  for (let id = first; id <= last; id += 1n)
    claims.push({ id, claim: await claimOf(read, payout, id) });
  return {
    snapshot: {
      now: await periodNow(read, network),
      deals: walk.deals,
      operators,
      claims,
      createPays: input.createPays,
    },
    next: walk.next,
    nextClaim: last < count ? last + 1n : null,
    unreadable: walk.unreadable,
  };
}
