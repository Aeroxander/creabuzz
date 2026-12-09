/**
 * When the project's money is read again. A record that is not there yet is looked for soon, then less often, then not
 * at all until someone asks. A record that is there is read again about as often as the server rebuilds it, so the page
 * never keeps showing figures the server has since replaced, and never asks more than a few times a minute. After a step
 * of the person's own landed, a record that does not count it yet is asked for every few seconds for a few minutes, then
 * the card says so and waits to be asked.
 */

/** How long to wait before asking again for a record that is not there yet; false once it is time to stop. */
export function lookAgainEvery(waitedMs: number): number | false {
  if (waitedMs < 30_000) return 5_000;
  if (waitedMs < 120_000) return 15_000;
  return false;
}

const SOONEST_MS = 15_000;
const LATEST_MS = 5 * 60_000;

/** How long to wait before reading a found record again: the server's own refresh period, kept between 15 seconds and 5 minutes. */
export function readAgainEvery(refreshEverySecs: number): number {
  const asked = Number.isFinite(refreshEverySecs)
    ? refreshEverySecs * 1000
    : LATEST_MS;
  return Math.min(LATEST_MS, Math.max(SOONEST_MS, asked));
}

/**
 * A money step that landed from this page (a Back, a Take out): the network's newest block once it landed (null when
 * the network did not say), the time it landed in unix seconds, and when this page heard of it (milliseconds, this
 * browser's clock). Kept in the query client under `landedStepKey` of the project's pot by `features/pot/use-pot-send.ts`.
 */
export interface LandedStep {
  block: number | null;
  at: number;
  landedAtMs: number;
}

/** Where the landed step of the pot `pot` is kept for the project's Money card. */
export function landedStepKey(pot: string) {
  return ["launchpad", "pot-step", pot] as const;
}

/** How often a record that does not count a step yet is asked for again, and for how long at most after the step. */
const STEP_LOOK_EVERY_MS = 5_000;
export const STEP_WAIT_MS = 5 * 60_000;

/**
 * Whether a record read as of `asOf` counts the step: it was read at the step's block or later. When the network did
 * not give the block, a record read at a block no older than the step counts it.
 */
export function stepCounted(
  asOf: { block: number; time: number },
  step: LandedStep,
): boolean {
  return step.block === null ? asOf.time >= step.at : asOf.block >= step.block;
}

/**
 * What the card does about a landed step, given the record it holds (`asOf`, null when the server has signed none yet):
 * - `none`: there is no step, or the record already counts it;
 * - `waiting`: ask again in `every` milliseconds, never later than the end of the wait;
 * - `ended`: the wait is over and the record still does not count it; nothing more is asked for the step.
 */
export type StepWait =
  | { kind: "none" }
  | { kind: "waiting"; every: number }
  | { kind: "ended" };

export function stepWait(
  step: LandedStep | null | undefined,
  asOf: { block: number; time: number } | null,
  nowMs: number,
): StepWait {
  if (!step) return { kind: "none" };
  if (asOf && stepCounted(asOf, step)) return { kind: "none" };
  const left = step.landedAtMs + STEP_WAIT_MS - nowMs;
  // No time left is the end, never an ask with no delay.
  if (!(left > 0)) return { kind: "ended" };
  return { kind: "waiting", every: Math.min(STEP_LOOK_EVERY_MS, left) };
}

/** Where landed steps are kept (the query client, on the page). */
export interface StepStore {
  get(key: ReturnType<typeof landedStepKey>): LandedStep | null | undefined;
  set(key: ReturnType<typeof landedStepKey>, step: LandedStep): void;
}

/**
 * Leave a step that landed on `pot` for its Money card: at once with its time, then with the network's newest block once
 * `newestBlock` says it. A later step left meanwhile is never overwritten by this one's block; no block leaves the time.
 *
 * The step is found again by what it holds, never by being the same object: the page's store (the query client) keeps a
 * copy of what it is given whenever the key already held an earlier step.
 */
export async function leaveStep(
  store: StepStore,
  pot: string,
  newestBlock: () => Promise<number>,
  nowMs: number,
): Promise<void> {
  const key = landedStepKey(pot);
  const step: LandedStep = {
    block: null,
    at: Math.floor(nowMs / 1000),
    landedAtMs: nowMs,
  };
  store.set(key, step);
  let block: number;
  try {
    block = await newestBlock();
  } catch {
    return;
  }
  const now = store.get(key);
  if (
    now?.block === null &&
    now.landedAtMs === step.landedAtMs &&
    now.at === step.at
  )
    store.set(key, { ...step, block });
}
