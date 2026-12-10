// How likely a stored file is to survive a year, as whole copies and as an erasure-coded group, and which group is the
// cheapest that is safe enough. Pure arithmetic: no network, no randomness, no clock.
//
// THE MODEL (read these before trusting a number):
//  1. A group of n pieces (k data and m parity, n = k + m) is kept by n operators, one piece each. Whole copies are the
//     same thing with k = 1: c copies is n = c, m = c - 1. The file is lost when more than m pieces are missing at the
//     same moment (fewer than k remain, so nothing can rebuild it).
//  2. A piece goes missing when its operator loses it for good (a dead disk, a vanished operator, a seat given up and
//     slashed). `lossRate` is the chance one operator loses its piece within a year, 0 < p < 1. Over time this is a
//     constant rate: lambda = -ln(1 - p) per year, so the chance of loss in exactly one year is p.
//  3. Operators fail INDEPENDENTLY. This is the big assumption and the one most likely to be wrong in practice: operators
//     that share a data centre, a cloud account, a software bug or a country fail together, and then the numbers here
//     are too good. GROUPS ARE HURT MORE THAN COPIES: 10+5 survives losing 5 of 15 parts (a third), 28+4 only 4 of 32
//     (an eighth), 3 copies survive 2 of 3 (two thirds). `sharedHitLoss` puts a number on one shared event. Pick
//     operators so the assumption is nearly true (at most one part of a group per operator, cloud account and place),
//     and read results with a safety margin.
//  4. A missing piece is replaced `repairDays` days after it goes missing, on average. The wait is memoryless (an
//     exponential time with that mean), which is pessimistic compared with a fixed deadline: some repairs are slow. All
//     missing pieces are repaired in parallel. Repair works whenever at least k pieces are alive; the new operator is
//     assumed to keep its piece as reliably as any other. `Infinity` means pieces are never replaced. EVERY FIGURE
//     DEPENDS ON REPAIR HAPPENING: with no repair at all a group is WORSE than plain copies (10+5 about 2 times at a 10%
//     yearly loss rate), and a slow repair of a group can lose to a quick repair of copies.
//  5. Repair costs are not in the loss figure: rebuilding a piece reads k pieces (`repairReadMultiple`), where a lost
//     whole copy is rebuilt by reading one; callers who think that makes erasure repair slower pass it a longer delay.
//  6. Cost is storage only: (k + m) / k times the file's size, against c times for c copies. Deal prices, gas and the
//     proving work of more, smaller deals are not counted.
//
// THE MATHS: the number of missing pieces is a chain on 0 .. m, plus "lost" once it passes m. From j missing it goes up
// at (n - j) * lambda and down at j / repair time. The chance of having reached "lost" within the horizon is worked out
// by uniformisation: split time into steps short enough that e^(-x) cannot underflow, and in each step add up terms
// that are all positive (Poisson weights times the chain's own transition probabilities), so a very small loss
// probability is accumulated, never found as 1 minus something close to 1. The truncation error is under 1e-25 per step,
// so figures down to about 1e-20 are right to many digits; ask for less than `MIN_TARGET` and it refuses.
//
// BOUNDS: at most 255 pieces. The work is about 3 * uniformisation rate * years * m, kept under `MAX_WORK` steps by
// refusing inputs that would take longer (a repair delay of minutes with hundreds of pieces); `cheapestGroup` looks at
// groups of at most `MAX_SEARCH_PIECES` pieces.

import { checkShape } from "./rs-code.ts";

/** The shortest repair delay accepted, in days: an hour. Anything quicker is not a repair, it is a mirror. */
export const MIN_REPAIR_DAYS = 1 / 24;
/** The longest repair delay accepted, in days: ten years. Use `Infinity` for no repair at all. */
export const MAX_REPAIR_DAYS = 3650;
/** The longest horizon accepted, in years. */
export const MAX_YEARS = 100;
/** The smallest loss probability `cheapestGroup` aims for. */
export const MIN_TARGET = 1e-15;
/** The most pieces `cheapestGroup` considers. */
export const MAX_SEARCH_PIECES = 64;
/** The most steps one calculation may take (rate times years times states). */
export const MAX_WORK = 5e7;

const DAYS_PER_YEAR = 365;
// Poisson mean per step: e^-100 is about 4e-44, far from underflow.
const STEP_MEAN = 100;

/** The assumptions a figure rests on. */
export type Model = {
  /** The chance one operator loses its piece within a year, more than 0 and less than 1. */
  lossRate: number;
  /** Days from a piece going missing to its replacement, on average; `Infinity` for never. */
  repairDays: number;
  /** The horizon in years; 1 when left out. */
  years?: number;
};

function checkModel(model: Model): {
  lambda: number;
  mu: number;
  years: number;
} {
  const { lossRate, repairDays } = model;
  const years = model.years ?? 1;
  if (!(Number.isFinite(lossRate) && lossRate > 0 && lossRate < 1)) {
    throw new RangeError("the yearly loss rate is more than 0 and less than 1");
  }
  if (
    !(
      repairDays === Number.POSITIVE_INFINITY ||
      (Number.isFinite(repairDays) &&
        repairDays >= MIN_REPAIR_DAYS &&
        repairDays <= MAX_REPAIR_DAYS)
    )
  ) {
    throw new RangeError(
      `the repair delay is between an hour and ${MAX_REPAIR_DAYS} days, or Infinity for no repair`,
    );
  }
  if (!(Number.isFinite(years) && years > 0 && years <= MAX_YEARS)) {
    throw new RangeError(
      `the horizon is more than 0 and at most ${MAX_YEARS} years`,
    );
  }
  return {
    lambda: -Math.log1p(-lossRate),
    mu: Number.isFinite(repairDays) ? DAYS_PER_YEAR / repairDays : 0,
    years,
  };
}

/**
 * The chance that a file kept as `pieces` pieces, of which any `pieces - tolerate` are enough, is lost within the
 * model's horizon: more than `tolerate` pieces are missing at one moment.
 */
export function lossProbability(
  pieces: number,
  tolerate: number,
  model: Model,
): number {
  checkShape(pieces - tolerate, tolerate);
  const { lambda, mu, years } = checkModel(model);
  const n = pieces;
  const lost = tolerate + 1;
  const up = new Float64Array(lost);
  const down = new Float64Array(lost);
  let rate = 0;
  for (let j = 0; j < lost; j++) {
    up[j] = (n - j) * lambda;
    down[j] = j * mu;
    rate = Math.max(rate, (up[j] as number) + (down[j] as number));
  }
  const span = rate * years;
  if (span * (lost + 1) > MAX_WORK) {
    throw new RangeError(
      "this many pieces repaired this fast is too much to work out; use fewer pieces or a longer repair delay",
    );
  }
  const steps = Math.max(1, Math.ceil(span / STEP_MEAN));
  const x = span / steps;
  // One uniformised move: stay with what is left of the rate, go up or down with their share of it.
  const stay = Float64Array.from({ length: lost }, (_, j) =>
    Math.max(0, 1 - ((up[j] as number) + (down[j] as number)) / rate),
  );
  let state: Float64Array = new Float64Array(lost + 1);
  state[0] = 1;
  const advance = (from: Float64Array): Float64Array<ArrayBuffer> => {
    const next = new Float64Array(lost + 1);
    for (let j = 0; j < lost; j++) {
      const here = from[j] as number;
      if (here === 0) continue;
      next[j] = (next[j] as number) + here * (stay[j] as number);
      next[j + 1] = (next[j + 1] as number) + (here * (up[j] as number)) / rate;
      if (j > 0) {
        next[j - 1] =
          (next[j - 1] as number) + (here * (down[j] as number)) / rate;
      }
    }
    next[lost] = (next[lost] as number) + (from[lost] as number);
    return next;
  };
  for (let step = 0; step < steps; step++) {
    const sum = new Float64Array(lost + 1);
    let current: Float64Array = state;
    let weight = Math.exp(-x);
    for (let i = 0; ; i++) {
      for (let j = 0; j <= lost; j++) {
        sum[j] = (sum[j] as number) + weight * (current[j] as number);
      }
      if (i >= x && weight < 1e-30) break;
      weight *= x / (i + 1);
      current = advance(current);
    }
    state = sum;
  }
  return Math.min(1, state[lost] as number);
}

/** The chance a group of k data and m parity pieces is lost within the horizon. */
export function groupLoss(k: number, m: number, model: Model): number {
  checkShape(k, m);
  return lossProbability(k + m, m, model);
}

/** The chance a file kept as `copies` whole copies is lost within the horizon. */
export function copiesLoss(copies: number, model: Model): number {
  return groupLoss(1, copies - 1, model);
}

/**
 * The chance a group of k data and m parity pieces is lost when something SHARED hits it: each piece goes missing at
 * once with chance `hit` (a provider outage, a bad release, a rush of operators leaving), independently of the others
 * and with no time to repair. A plain binomial tail: the file is lost when more than m of the k + m pieces go. This is
 * the number that shows groups tolerate a smaller share of simultaneous losses than whole copies do (a group survives
 * m of k + m, 3 copies survive 2 of 3). It is not the yearly loss of `groupLoss`; it is a what-if for one bad event.
 */
export function sharedHitLoss(k: number, m: number, hit: number): number {
  checkShape(k, m);
  if (!(hit >= 0 && hit <= 1)) {
    throw new RangeError("a hit chance is from 0 to 1");
  }
  const n = k + m;
  // Terms C(n, j) * hit^j * (1 - hit)^(n - j), all positive, built from the log of the binomial coefficient.
  let logChoose = 0;
  let total = 0;
  for (let j = 0; j <= n; j++) {
    if (j > 0) logChoose += Math.log(n - j + 1) - Math.log(j);
    if (j <= m) continue;
    if (hit === 1) total += 1;
    else if (hit > 0)
      total += Math.exp(
        logChoose + j * Math.log(hit) + (n - j) * Math.log1p(-hit),
      );
  }
  return Math.min(1, total);
}

/** How many times the file's size is stored: (k + m) / k. */
export function costMultiple(k: number, m: number): number {
  checkShape(k, m);
  return (k + m) / k;
}

/** How many bytes are read to rebuild one byte of a lost piece: k (one for a lost whole copy). */
export function repairReadMultiple(k: number): number {
  checkShape(k, 0);
  return k;
}

/** The number of nines in a loss probability: 1e-9 is 9. Zero loss is `Infinity`. */
export function nines(loss: number): number {
  if (!(loss >= 0 && loss <= 1))
    throw new RangeError("a probability is from 0 to 1");
  return loss === 0 ? Number.POSITIVE_INFINITY : 0 - Math.log10(loss);
}

/** The group `cheapestGroup` chose. */
export type GroupChoice = {
  k: number;
  m: number;
  /** (k + m) / k. */
  cost: number;
  /** Its chance of loss within the horizon. */
  loss: number;
};

/**
 * The group with the lowest cost multiple whose chance of loss within the horizon is at most `target`, among groups of
 * at most `maxPieces` pieces (32 when left out, at most `MAX_SEARCH_PIECES`). Equal costs go to the group with fewer
 * pieces, then fewer data pieces. Returns null when none is safe enough. k = 1 is whole copies, so the answer may
 * be copies when that is the cheapest way.
 */
export function cheapestGroup(
  input: Model & { target: number; maxPieces?: number },
): GroupChoice | null {
  const { target } = input;
  const maxPieces = input.maxPieces ?? 32;
  if (!(Number.isFinite(target) && target >= MIN_TARGET && target < 1)) {
    throw new RangeError(
      `the target loss chance is from ${MIN_TARGET} up to, not including, 1`,
    );
  }
  if (
    !Number.isInteger(maxPieces) ||
    maxPieces < 1 ||
    maxPieces > MAX_SEARCH_PIECES
  ) {
    throw new RangeError(`the search covers 1 to ${MAX_SEARCH_PIECES} pieces`);
  }
  const model: Model = {
    lossRate: input.lossRate,
    repairDays: input.repairDays,
    years: input.years,
  };
  checkModel(model);
  let best: GroupChoice | null = null;
  const cheaper = (k: number, m: number): boolean => {
    if (best === null) return true;
    // Strictly cheaper only. Groups of equal cost are met smallest first (k rises through the loop, and at one cost
    // a larger k means more pieces), so the first of them found is the one with fewer pieces and stays the answer.
    return (k + m) * best.k < (best.k + best.m) * k;
  };
  for (let k = 1; k <= maxPieces; k++) {
    // Loss only falls as parity grows, so the smallest safe m is found by halving; groups that cannot beat the best
    // so far are not looked at.
    let hi = maxPieces - k;
    while (hi >= 0 && !cheaper(k, hi)) hi--;
    if (hi < 0 || groupLoss(k, hi, model) > target) continue;
    let lo = 0;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (groupLoss(k, mid, model) <= target) hi = mid;
      else lo = mid + 1;
    }
    if (cheaper(k, hi)) {
      best = { k, m: hi, cost: (k + hi) / k, loss: groupLoss(k, hi, model) };
    }
  }
  return best;
}
